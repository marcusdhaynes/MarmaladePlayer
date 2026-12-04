// Fast direct path, the way a guest on the same LAN uses Edge: open the app,
// click Join once, and watch a movie larger than 1 GB. The host tab must keep
// the same room and a flat memory curve. The guest must not freeze or need a
// second play click, and must end on the original 1080p file.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync, statSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {PeerServer} from 'peer';

const root = fileURLToPath(new URL('..', import.meta.url));
const WEB_PORT = 38931, PEER_PORT = 38932;
const WATCH_MS = Number(process.env.MARMALADE_REAL_MS || 60000);
const dir = mkdtempSync(join(tmpdir(), 'marmalade-real-'));
const master = join(dir, 'master.webm');
const movie = process.env.MARMALADE_REAL_MOVIE || join(dir, 'movie.webm');
if (!process.env.MARMALADE_REAL_MOVIE) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '8', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1',
    '-b:v', '8M', '-maxrate', '10M', '-bufsize', '16M', '-g', '48', '-pix_fmt', 'yuv420p',
    '-c:a', 'libopus', '-b:a', '128k', '-y', master], {timeout: 120000});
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

function chromeRss() {
  try {
    const out = execFileSync('ps', ['-eo', 'rss=,comm='], {encoding: 'utf8'});
    let bytes = 0;
    for (const line of out.split('\n')) {
      if (!/chrome/i.test(line)) continue;
      bytes += (Number(line.trim().split(/\s+/)[0]) || 0) * 1024;
    }
    return bytes;
  } catch { return null; }
}

async function tabMemory(page) {
  const js = await page.evaluate(() => performance.memory ? {
    used: performance.memory.usedJSHeapSize,
    total: performance.memory.totalJSHeapSize
  } : null).catch(() => null);
  let dom = null, heap = null;
  try {
    const cdp = await page.context().newCDPSession(page);
    dom = await cdp.send('Memory.getDOMCounters');
    const perf = await cdp.send('Performance.getMetrics').catch(() => null);
    heap = perf?.metrics?.find(item => item.name === 'JSHeapUsedSize')?.value ?? null;
    await cdp.detach().catch(() => {});
  } catch (error) {
    dom = {error: error.message};
  }
  return {js, heap, dom, rss: chromeRss()};
}

function summarize(rows) {
  let stall = 0, stalls = 0, worst = 0, firstMinute = 0;
  const origin = rows[0]?.t || 0;
  let prev = rows[0];
  for (const row of rows.slice(1)) {
    const wall = (row.t - prev.t) / 1000;
    const moved = row.time - prev.time;
    if (row.cover !== prev.cover || Math.abs(moved) > 3) {
      if (stall >= .5) { stalls++; worst = Math.max(worst, stall); if (row.t - origin < 60000) firstMinute++; }
      stall = 0; prev = row; continue;
    }
    if (moved < Math.min(.08, wall * .3)) stall += wall;
    else {
      if (stall >= .5) { stalls++; worst = Math.max(worst, stall); if (prev.t - origin < 60000) firstMinute++; }
      stall = 0;
    }
    prev = row;
  }
  if (stall >= .5) { stalls++; worst = Math.max(worst, stall); }
  const heights = {};
  for (const row of rows) if (row.h) heights[row.h] = (heights[row.h] || 0) + 1;
  const last = rows.at(-1);
  return {
    seconds: Number(((last.t - rows[0].t) / 1000).toFixed(1)),
    advanced: Number((last.time - rows[0].time).toFixed(2)),
    stalls, worstStall: Number(worst.toFixed(2)), firstMinuteStalls: firstMinute,
    heights, endHeight: last.h, source: last.source, paused: last.paused,
    muted: last.muted, audio: last.audio, relay: last.relay, unlock: last.unlock
  };
}

const web = await startWeb();
const signaling = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
let browser;
try {
  browser = await chromium.launch({
    headless: true, channel: 'chrome',
    args: ['--no-sandbox', '--autoplay-policy=document-user-activation-required', '--enable-precise-memory-info']
  });
} catch {
  browser = await chromium.launch({
    headless: true,
    args: ['--no-sandbox', '--autoplay-policy=document-user-activation-required', '--enable-precise-memory-info']
  });
}
const memory = [];
try {
  const host = await browser.newPage();
  const guest = await browser.newPage();
  let hostReloads = 0, hostCrashed = false;
  host.on('crash', () => { hostCrashed = true; });
  for (const page of [host, guest]) {
    await page.route('**/npm/peerjs@*/**', route => route.fulfill({
      status: 200, contentType: 'application/javascript', body: peerLib + shim}));
    await page.route('**/mediainfo.js@*', route => route.fulfill({
      status: 200, contentType: 'application/javascript',
      body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
    page.on('pageerror', error => console.error(page === host ? 'HOST' : 'GUEST', error.message));
  }
  await host.goto('http://127.0.0.1:' + WEB_PORT + '/');
  host.on('framenavigated', frame => {
    if (frame !== host.mainFrame()) return;
    frame.evaluate(() => performance.getEntriesByType('navigation')[0]?.type || '')
      .then(type => { if (type === 'reload') hostReloads++; })
      .catch(() => {});
  });
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(() => !document.querySelector('#playPause').disabled && !document.querySelector('#hostActive').hidden, null, {timeout: 45000});
  const room = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  await host.locator('#playPause').click({force: true});
  memory.push({at: 0, ...(await tabMemory(host)), room});
  await guest.goto('http://127.0.0.1:' + WEB_PORT + '/');
  await guest.locator('#settingsBtn').click({force: true});
  await guest.locator('#settingsTabParty').click();
  await guest.locator('#rapidRoleGuest').click();
  await guest.locator('#rapidJoinCode').fill(room);
  await guest.locator('#rapidJoinNow').click();
  await guest.locator('#guestWelcomeJoin').click();
  await guest.waitForFunction(() => {
    const state = window.MarmaladeAddonBridge?.state;
    const video = document.querySelector('#player');
    return state && (state.source === 'remote' || state.source === 'buffered-guest') && video && video.videoWidth > 0 && !video.paused;
  }, null, {timeout: 45000});
  const rows = [];
  const startedAt = Date.now();
  const memoryAt = new Set();
  const step = WATCH_MS >= 300000 ? 60 : 45;
  for (let second = 0; second <= Math.round(WATCH_MS / 1000); second += step) memoryAt.add(second);
  while (Date.now() - startedAt < WATCH_MS) {
    const elapsed = Math.round((Date.now() - startedAt) / 1000);
    const row = await guest.evaluate(() => {
      const state = window.MarmaladeAddonBridge?.state;
      const cover = document.querySelector('#guestLiveCover');
      const player = document.querySelector('#player');
      const visible = cover && !cover.hidden && cover.readyState >= 2 ? cover : player;
      return {
        t: performance.now(), time: visible?.currentTime || 0, paused: !!(visible && visible.paused),
        h: visible?.videoHeight || 0, cover: !!(cover && !cover.hidden),
        readyState: visible?.readyState ?? null, playbackRate: visible?.playbackRate ?? null,
        bufferedAhead: visible?.buffered?.length ? Math.max(0,visible.buffered.end(visible.buffered.length-1)-visible.currentTime) : 0,
        source: state?.source || '', muted: !!(player && player.muted),
        audio: state?.guestAudioContext?.state || '', relay: !!state?.guestAudioFallback,
        unlock: !!state?.audioUnlockRequired
      };
    });
    rows.push(row);
    if (memoryAt.has(elapsed)) {
      memoryAt.delete(elapsed);
      const snap = await host.evaluate(() => ({
        room: window.MarmaladeAddonBridge.state.code,
        source: window.MarmaladeAddonBridge.state.source,
        paused: document.querySelector('#player').paused
      }));
      memory.push({at: elapsed, ...snap, ...(await tabMemory(host))});
      console.log('HOST MEMORY', JSON.stringify(memory.at(-1)));
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const summary = summarize(rows);
  if(summary.worstStall >= .5 || summary.firstMinuteStalls > 0){
    // Diagnostic only. Preserve every original sample and assertion.
    // Record the measured wall intervals and media clock deltas around
    // each suspected stall without disclosing room or signaling secrets.
    const spans=[];
    for(let i=1;i<rows.length;i++){
      const a=rows[i-1],b=rows[i],wall=(b.t-a.t)/1000,moved=b.time-a.time;
      if(moved<Math.min(.08,wall*.3)&&a.cover===b.cover&&Math.abs(moved)<=3){
        spans.push({at:Math.round(b.t-rows[0].t),wall,moved,cover:b.cover,source:b.source,paused:b.paused,h:b.h,readyState:b.readyState,bufferedAhead:b.bufferedAhead,playbackRate:b.playbackRate});
      }
    }
    console.log('REALISTIC STALL DIAGNOSTICS',JSON.stringify({count:spans.length,first:spans.slice(0,24),last:spans.slice(-12)}));
  }
  console.log('GUEST', JSON.stringify(summary));
  console.log('MEMORY SERIES', JSON.stringify(memory));
  const endRoom = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  assert.equal(hostCrashed, false, 'Host tab crashed');
  assert.equal(hostReloads, 0, 'Host page reloaded');
  assert.equal(endRoom, room, 'Host room id changed');
  assert(memory.every(sample => sample.room === room), 'Room id changed during the run');
  assert(summary.worstStall < 0.5, 'Guest froze: ' + JSON.stringify(summary));
  assert.equal(summary.firstMinuteStalls, 0, 'Guest froze in the first minute');
  assert.equal(summary.paused, false, 'Guest ended paused');
  assert.equal(summary.source, 'buffered-guest', 'Guest was not on the original file');
  assert(summary.endHeight >= 1080, 'Guest was not at 1080p: ' + JSON.stringify(summary));
  assert(summary.advanced > summary.seconds * 0.9, 'Guest did not keep up: ' + JSON.stringify(summary));
  const audible = summary.audio === 'running' || summary.muted === false;
  assert(audible, 'Join click did not start guest audio: ' + JSON.stringify(summary));
  assert.equal(summary.unlock, false, 'Guest still needed a sound tap');
  if (WATCH_MS >= 300000) {
    const heap = sample => sample.heap || sample.js?.used || 0;
    const mid = memory.find(sample => sample.at >= 290);
    const late = memory.at(-1);
    const early = heap(mid || {});
    const end = heap(late || {});
    console.log('HEAP', JSON.stringify({fiveMin: early, tenMin: end, delta: end - early}));
    if (early > 0 && end > 0) assert(end - early < 80 * 1024 * 1024, 'Host heap grew between 5 and 10 minutes: ' + (end - early));
  }
  console.log('PASS realistic host and guest');
} catch (error) {
  console.error('REALISTIC FAILED', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  try { signaling.close?.(); } catch {}
  web.close();
  if (!process.env.MARMALADE_REAL_MOVIE) rmSync(dir, {recursive: true, force: true});
  process.exit(process.exitCode || 0);
}
