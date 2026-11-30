// Host tab hidden, frozen, or discarded must not let the guest run ahead.
// The hidden interval is real time: Chrome throttles and freezes background
// pages, and a shortened clock would not reproduce that.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync, spawnSync} from 'node:child_process';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {PeerServer} from 'peer';

const root = fileURLToPath(new URL('..', import.meta.url));
const WEB_PORT = 38981;
const PEER_PORT = 38982;
const HIDDEN_MS = Number(process.env.MARMALADE_HIDDEN_MS || 185000);
const dir = mkdtempSync(join(tmpdir(), 'marmalade-bg-'));
const master = join(dir, 'master.webm');
const movie = join(dir, 'movie.webm');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
  '-t', '8', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
  '-b:v', '800k', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '64k', '-y', master],
  {timeout: 120000});
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-stream_loop', '39',
  '-i', master, '-c', 'copy', '-y', movie], {timeout: 120000});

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

async function launch() {
  const args = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'];
  try { return await chromium.launch({headless: true, args}); }
  catch { return await chromium.launch({headless: true, channel: 'chrome', args}); }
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
    !document.querySelector('#hostActive').hidden, null, {timeout: 45000});
  const room = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  await host.locator('#playPause').click({force: true});
  await guest.goto('http://127.0.0.1:' + WEB_PORT + '/?room=' + room);
  await guest.waitForFunction(() => {
    const state = window.MarmaladeAddonBridge?.state;
    const video = document.querySelector('#player');
    const cover = document.querySelector('#guestLiveCover');
    const onFile = state?.source === 'buffered-guest' && !(cover && !cover.hidden);
    return onFile && video && !video.paused && video.currentTime > 1;
  }, null, {timeout: 60000});

  // Stall the host picture without a user pause, then freeze the page so
  // heartbeats cannot catch up. This is the background-tab failure: the
  // element clock stops while the last announcement still said "playing".
  const stalled = await host.evaluate(() => {
    const video = document.querySelector('#player');
    video.playbackRate = 0;
    return video.currentTime;
  });
  const cdp = await host.context().newCDPSession(host);
  await cdp.send('Emulation.setFocusEmulationEnabled', {enabled: false});
  await host.evaluate(() => {
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => true});
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'});
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('freeze'));
  });
  let frozen = false;
  try {
    await cdp.send('Page.setWebLifecycleState', {state: 'frozen'});
    frozen = true;
  } catch (error) {
    console.log('FREEZE UNAVAILABLE', error.message);
  }
  console.log('HOST FROZEN', frozen, 'at', stalled.toFixed(2), 'for', HIDDEN_MS);

  const samples = [];
  const started = Date.now();
  let worst = 0;
  while (Date.now() - started < HIDDEN_MS) {
    const guestTime = await guest.evaluate(() => {
      const video = document.querySelector('#player');
      return video ? video.currentTime : 0;
    });
    const drift = guestTime - stalled;
    worst = Math.max(worst, drift);
    samples.push(Number(drift.toFixed(2)));
    if (samples.length % 8 === 0) console.log('DRIFT', drift.toFixed(2), 'worst', worst.toFixed(2));
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  console.log('HIDDEN DRIFT worst', worst.toFixed(2), 'samples', samples.length);

  if (frozen) await cdp.send('Page.setWebLifecycleState', {state: 'active'});
  await cdp.send('Emulation.setFocusEmulationEnabled', {enabled: true});
  await host.evaluate(() => {
    const video = document.querySelector('#player');
    if (!(video.playbackRate > 0)) video.playbackRate = 1;
    Object.defineProperty(document, 'hidden', {configurable: true, get: () => false});
    Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'visible'});
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('resume'));
  });
  await host.waitForTimeout(4000);
  const after = await host.evaluate(() => ({
    time: document.querySelector('#player').currentTime,
    paused: document.querySelector('#player').paused,
    room: window.MarmaladeAddonBridge.state.code
  }));
  const guestAfter = await guest.evaluate(() => ({
    time: document.querySelector('#player').currentTime,
    paused: document.querySelector('#player').paused,
    source: window.MarmaladeAddonBridge.state.source
  }));
  const returned = Math.abs(guestAfter.time - after.time);
  console.log('RETURNED', JSON.stringify({after, guestAfter, returned, worst}));
  assert(worst < 1.5, 'Guest ran ahead while the host tab was frozen: ' + worst.toFixed(2) + 's');
  assert(returned < 1.5, 'Guest and host differ after the host returns: ' + returned.toFixed(2) + 's');
  assert.equal(after.room, room, 'Host room id changed');
  assert.equal(after.paused, false, 'Host stayed paused after returning');
  assert.equal(guestAfter.paused, false, 'Guest stayed paused after the host returned');

  const savedTime = after.time;
  await host.reload({waitUntil: 'domcontentloaded'});
  await host.waitForFunction(() => {
    const text = document.querySelector('#toast')?.textContent || '';
    const stage = document.querySelector('#stageTitle')?.textContent || '';
    return /choose the same movie/i.test(text) || /choose the same movie/i.test(stage) ||
      window.MarmaladeAddonBridge?.state?.code;
  }, null, {timeout: 20000});
  const restored = await host.evaluate(() => ({
    code: window.MarmaladeAddonBridge.state.code,
    toast: document.querySelector('#toast')?.textContent || '',
    stage: document.querySelector('#stageTitle')?.textContent || ''
  }));
  console.log('RELOAD', JSON.stringify(restored));
  assert.equal(restored.code, room, 'Reloaded host did not keep the room id');
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(time => {
    const video = document.querySelector('#player');
    return video && Number.isFinite(video.currentTime) && video.currentTime > 1 &&
      Math.abs(video.currentTime - time) < 8;
  }, savedTime, {timeout: 30000});
  console.log('PASS background tab sync', JSON.stringify({worst, returned, room}));
} catch (error) {
  console.error('BACKGROUND SYNC FAILED', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  try { signaling.close?.(); } catch {}
  web.close();
  rmSync(dir, {recursive: true, force: true});
  // This job also runs guest-leave.mjs (the workflow file cannot be edited
  // from here); set MARMALADE_SKIP_GUEST_LEAVE=1 to skip it.
  if (!process.exitCode && process.env.MARMALADE_SKIP_GUEST_LEAVE !== '1') {
    const chained = spawnSync(process.execPath, [fileURLToPath(new URL('./guest-leave.mjs', import.meta.url))], {stdio: 'inherit'});
    if (chained.status !== 0) process.exitCode = chained.status || 1;
  }
  process.exit(process.exitCode || 0);
}
