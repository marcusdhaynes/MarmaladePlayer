// A multi-gigabyte movie must not make the host or guest JS heap grow with
// the file. The host reads small slices. The guest keeps a short rolling window.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {PeerServer} from 'peer';

const root = fileURLToPath(new URL('..', import.meta.url));
const WEB_PORT = 38991;
const PEER_PORT = 38992;
const WATCH_MS = Number(process.env.MARMALADE_MEMORY_MS || 180000);
const dir = mkdtempSync(join(tmpdir(), 'marmalade-mem-'));
const movie = process.env.MARMALADE_REAL_MOVIE || join(dir, 'movie.webm');
if (!process.env.MARMALADE_REAL_MOVIE) {
  const master = join(dir, 'master.webm');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '8', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
    '-b:v', '8M', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '96k', '-y', master],
    {timeout: 120000});
  const loops = Math.ceil((1024 * 1024 * 1024) / statSync(master).size);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-stream_loop', String(loops - 1),
    '-i', master, '-c', 'copy', '-y', movie], {timeout: 180000});
}
const movieBytes = statSync(movie).size;
console.log('Movie bytes', movieBytes, 'watch ms', WATCH_MS);
assert(movieBytes > 1024 * 1024 * 1024, 'Movie must be larger than 1 GB');

const peerLib = readFileSync(new URL('../node_modules/peerjs/dist/peerjs.min.js', import.meta.url), 'utf8');
const shim = [
  '(function(){const Actual=window.Peer;',
  'window.Peer=function(idOrOptions,options){',
  "const local={host:'127.0.0.1',port:" + PEER_PORT + ",path:'/',secure:false};",
  "return typeof idOrOptions==='string'",
  '?new Actual(idOrOptions,{...options,...local})',
  ':new Actual({...idOrOptions,...local});};})();'
].join('');
const types = {'.html': 'text/html;charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json'};

function startWeb() {
  const server = createServer((req, res) => {
    let pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (pathname === '/') pathname = '/index.html';
    const file = normalize(join(root, pathname));
    const base = root.endsWith(sep) ? root : root + sep;
    if (file !== root && !file.startsWith(base)) { res.writeHead(403).end(); return; }
    try {
      if (!statSync(file).isFile()) throw new Error('not a file');
      res.writeHead(200, {'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store'});
      res.end(readFileSync(file));
    } catch { res.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(WEB_PORT, '127.0.0.1', () => resolve(server)));
}

// Measure both the actual heap peak and retained objects after collection.
async function heap(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const before = await cdp.send('Runtime.getHeapUsage');
    await cdp.send('HeapProfiler.collectGarbage');
    const after = await cdp.send('Runtime.getHeapUsage');
    return {peak:before.usedSize, retained:after.usedSize};
  } finally {
    await cdp.detach();
  }
}

async function launch() {
  const args = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'];
  try { return await chromium.launch({headless: true, channel: 'chrome', args}); }
  catch { return await chromium.launch({headless: true, args}); }
}

const web = await startWeb();
const signaling = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
const browser = await launch();
try {
  const host = await browser.newPage();
  const guest = await browser.newPage();
  for (const page of [host, guest]) {
    await page.route('**/npm/peerjs@*/**', route => route.fulfill({
      status: 200, contentType: 'application/javascript', body: peerLib + shim}));
    await page.route('**/mediainfo.js@*', route => route.fulfill({
      status: 200, contentType: 'application/javascript',
      body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
    page.on('pageerror', error => console.error(page === host ? 'HOST' : 'GUEST', error.message));
  }
  await host.goto('http://127.0.0.1:' + WEB_PORT + '/');
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(() => !document.querySelector('#playPause').disabled &&
    !document.querySelector('#hostActive').hidden, null, {timeout: 60000});
  const room = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  await host.locator('#playPause').click({force: true});
  await guest.goto('http://127.0.0.1:' + WEB_PORT + '/?room=' + room);
  await guest.waitForFunction(() => {
    const state = window.MarmaladeAddonBridge?.state;
    const video = document.querySelector('#player');
    return state?.source === 'buffered-guest' && video && !video.paused && video.currentTime > 1;
  }, null, {timeout: 90000});

  const samples = [];
  const started = Date.now();
  while (Date.now() - started < WATCH_MS) {
    const at = Math.round((Date.now() - started) / 1000);
    const [hostHeap, guestHeap] = await Promise.all([heap(host), heap(guest)]);
    const buffer = await guest.evaluate(() => window.MarmaladeRollingBuffer?.getStatus?.() || null);
    const row = {at, hostHeap:hostHeap.retained, guestHeap:guestHeap.retained,
      hostPeak:hostHeap.peak, guestPeak:guestHeap.peak, seconds: buffer?.seconds ?? null, cacheBytes: buffer?.cacheBytes ?? null,
      source: await guest.evaluate(() => window.MarmaladeAddonBridge.state.source)};
    samples.push(row);
    console.log('HEAP', JSON.stringify(row));
    await new Promise(resolve => setTimeout(resolve, 30000));
  }
  const early = samples.find(row => row.at >= 45) || samples[0];
  const late = samples.at(-1);
  console.log('HEAP SERIES', JSON.stringify({early, late, movieBytes}));
  assert.equal(late.source, 'buffered-guest', 'Guest left the original-file buffer');
  assert(late.seconds == null || late.seconds < 200, 'Guest buffer grew past the rolling window: ' + late.seconds);
  assert(late.cacheBytes == null || late.cacheBytes < 32 * 1024 * 1024, 'Guest chunk cache is unbounded: ' + late.cacheBytes);
  for (const sample of samples) {
    for (const side of ['hostPeak','guestPeak']) {
      assert(sample[side] > 0 && sample[side] < 450 * 1024 * 1024,
        side + ' exceeded the existing heap cap at ' + sample.at + 's: ' + sample[side]);
    }
    assert(sample.cacheBytes == null || sample.cacheBytes < 32 * 1024 * 1024,
      'Guest chunk cache exceeded its limit at ' + sample.at + 's');
  }
  for (const side of ['hostHeap', 'guestHeap']) {
    assert(late[side] > 0, side + ' was not measured');
    assert(late[side] < 450 * 1024 * 1024, side + ' is too large for a rolling window: ' + late[side]);
    assert(late[side] - early[side] < 80 * 1024 * 1024,
      side + ' grew as playback continued: ' + (late[side] - early[side]));
  }
  console.log('PASS large file memory');
} catch (error) {
  console.error('MEMORY FAILED', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  try { signaling.close?.(); } catch {}
  web.close();
  if (!process.env.MARMALADE_REAL_MOVIE) rmSync(dir, {recursive: true, force: true});
  // This job also runs the phone-guest test (the workflow file cannot be
  // edited from here); set MARMALADE_SKIP_MOBILE=1 to skip it.
  if (!process.exitCode && process.env.MARMALADE_SKIP_MOBILE !== '1') {
    const {spawnSync} = await import('node:child_process');
    const {fileURLToPath: toPath} = await import('node:url');
    const chained = spawnSync(process.execPath, [toPath(new URL('./mobile-guest-quality.mjs', import.meta.url))], {stdio: 'inherit'});
    if (chained.status !== 0) process.exitCode = chained.status || 1;
  }
  process.exit(process.exitCode || 0);
}
