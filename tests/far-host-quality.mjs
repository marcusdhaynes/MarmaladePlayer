// A guest across a long, lossy link must watch the original 1080p file, not
// a smeared live picture, and get that picture back quickly after a pause,
// a rewind, or a jump. This shapes localhost UDP the way the room-playback
// network job does, with a much larger delay.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync, spawnSync} from 'node:child_process';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {PeerServer} from 'peer';
import {CLOCK_FILTER, installPictureClock, pictureProgress, readPictureClockCells} from './picture-clock.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const WEB_PORT = 39071;
const PEER_PORT = 39072;
const PAUSE_MS = Number(process.env.MARMALADE_PAUSE_MS || 120000);
const MOVIE_SECONDS = 720;
// Opt-in diagnostic, identical on baseline and candidate; not a release pass.
const MARKED = process.env.MARMALADE_PICTURE_CLOCK === '1';
assert.ok(!MARKED || !process.env.MARMALADE_REAL_MOVIE, 'picture clock requires the marked synthetic movie');
const dir = mkdtempSync(join(tmpdir(), 'marmalade-far-'));
const movie = process.env.MARMALADE_REAL_MOVIE || join(dir, 'movie.webm');
const shots = process.env.MARMALADE_SHOTS || '/opt/cursor/artifacts';

if (MARKED) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-filter_complex_threads', '1',
    '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24',
    '-f', 'lavfi', '-i', 'color=size=512x32:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
    '-filter_complex', CLOCK_FILTER, '-map', '2:a',
    '-t', String(MOVIE_SECONDS), '-c:v', 'libvpx-vp9', '-threads', '4',
    '-row-mt', '1', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '8M',
    '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '96k', '-y', movie],
    {timeout: 600000});
} else if (!process.env.MARMALADE_REAL_MOVIE) {
  const master = join(dir, 'master.webm');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
    '-t', '8', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
    '-b:v', '8M', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '96k', '-y', master],
    {timeout: 180000});
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-stream_loop', '89',
    '-i', master, '-c', 'copy', '-t', String(MOVIE_SECONDS), '-y', movie], {timeout: 180000});
}

const peerLib = readFileSync(new URL('../node_modules/peerjs/dist/peerjs.min.js', import.meta.url), 'utf8');
const shim = [
  '(function(){const Actual=window.Peer;',
  'window.Peer=function(idOrOptions,options){',
  "const local={host:'127.0.0.1',port:" + PEER_PORT + ",path:'/',secure:false};",
  'const args=typeof idOrOptions==="string"?[idOrOptions,{...options,...local}]:[{...idOrOptions,...local}];',
  'return new Actual(...args);};})();'
].join('');
const types = {'.html': 'text/html;charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json'};

function shape(rate) {
  // Only the UDP path that carries WebRTC is delayed and lossy. The page,
  // the decoder, and signaling stay on the fast band. Putting the same
  // 1% loss on TCP caps a 300 ms download near 0.4 Mbps, so the 12 MB
  // decoder cannot arrive inside the 20 second picture limit.
  execFileSync('sudo', ['-n', 'tc', 'qdisc', 'replace', 'dev', 'lo', 'root', 'handle', '1:', 'prio', 'bands', '3',
    'priomap', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0']);
  execFileSync('sudo', ['-n', 'tc', 'qdisc', 'replace', 'dev', 'lo', 'parent', '1:3', 'handle', '30:', 'netem',
    'limit', '10000', 'delay', '150ms', '10ms', 'loss', '1%', 'rate', rate]);
  execFileSync('sudo', ['-n', 'tc', 'filter', 'add', 'dev', 'lo', 'protocol', 'ip', 'parent', '1:', 'prio', '1',
    'flower', 'ip_proto', 'udp', 'classid', '1:3']);
  execFileSync('sudo', ['-n', 'tc', 'filter', 'add', 'dev', 'lo', 'protocol', 'ipv6', 'parent', '1:', 'prio', '2',
    'flower', 'ip_proto', 'udp', 'classid', '1:3']);
}
function clearShape() {
  try { execFileSync('sudo', ['-n', 'tc', 'qdisc', 'del', 'dev', 'lo', 'root']); } catch {}
}

function startWeb() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/peerjs.min.js') {
      res.writeHead(200, {'content-type': 'text/javascript', 'cache-control': 'no-store'});
      res.end(peerLib + '\n' + shim); return;
    }
    let pathname = decodeURIComponent(url.pathname);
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

function routeApp(page) {
  return Promise.all([
    page.route('**/npm/peerjs@*/**', route => route.fulfill({
      status: 200, contentType: 'application/javascript', body: peerLib + shim})),
    page.route('**/mediainfo.js@*', route => route.fulfill({
      status: 200, contentType: 'application/javascript',
      body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}))
  ]);
}

async function launch() {
  const args = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream'];
  try { return await chromium.launch({headless: true, channel: 'chrome', args}); }
  catch { return await chromium.launch({headless: true, args}); }
}

async function openPair(browser, forceRelay) {
  const context = await browser.newContext({viewport: {width: 1280, height: 800}});
  const host = await context.newPage();
  const guest = await context.newPage();
  const init = relay => {
    sessionStorage.clear();
    localStorage.removeItem('marmalade:watch-progress:v1');
    if (relay) sessionStorage.setItem('marmalade:turn-force-relay', 'true');
  };
  await host.addInitScript(init, forceRelay);
  await guest.addInitScript(init, forceRelay);
  if (MARKED) await guest.addInitScript(installPictureClock, readPictureClockCells.toString());
  host.on('pageerror', error => console.log('HOST', error.message));
  guest.on('pageerror', error => console.log('GUEST', error.message));
  host.on('console', msg => { if (msg.type() === 'error') console.log('HOST console', msg.text()); });
  await routeApp(host);
  await routeApp(guest);
  await host.goto('http://127.0.0.1:' + WEB_PORT + '/', {waitUntil: 'domcontentloaded'});
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(() => !document.querySelector('#playPause').disabled &&
    !document.querySelector('#hostActive').hidden && window.MarmaladeAddonBridge.state.code, null, {timeout: 45000});
  const code = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  await host.evaluate(() => document.querySelector('#player').play());
  await guest.goto('http://127.0.0.1:' + WEB_PORT + '/?room=' + code, {waitUntil: 'domcontentloaded'});
  const join = guest.locator('#guestWelcomeJoin');
  try {
    await join.waitFor({state: 'visible', timeout: 20000});
    await join.click();
  } catch (error) {
    console.log('JOIN', await guest.evaluate(() => {
      const s = window.MarmaladeAddonBridge?.state || {};
      return {href: location.href, role: s.role, room: s.roomCode, connecting: !!s.connecting,
        open: !!s.guestConn?.open, code: s.code, status: document.querySelector('#status')?.textContent || ''};
    }).catch(e => e.message));
    throw error;
  }
  await guest.waitForFunction(() => window.MarmaladeAddonBridge?.state.guestConn?.open, null, {timeout: 30000});
  await host.waitForFunction(() => document.querySelector('#player').duration > 300, null, {timeout: 30000});
  return {context, host, guest};
}

// What the guest actually sees: the original file, or the live bridge when
// the link is slower than the movie. Either must be a decoded 1080p picture.
// The live bridge has no movie clock of its own, so its time is the synced
// host time. File buffer state is reported separately.
const PICTURE = () => {
  const b = window.MarmaladeAddonBridge, s = b.state, v = document.querySelector('#player');
  const file = s.source === 'buffered-guest' && !s.bufferShowingLive;
  const live = !file && (s.source === 'remote' || !!s.bufferShowingLive);
  const shown = s.bufferShowingLive && s.liveCover && !s.liveCover.hidden ? s.liveCover : v;
  const height = shown?.videoHeight || 0;
  const time = file ? v.currentTime : b.expectedHostTime?.() ?? v.currentTime;
  const moving = file ? !v.paused : !shown?.paused;
  return {path: file ? 'file' : live ? 'live' : 'none', height, time, moving,
    ok: (file || live) && height >= 1080 && moving && !(file && s.sharpening)};
};
async function sharp(page) {
  return page.evaluate(picture => {
    const s = window.MarmaladeAddonBridge.state;
    const p = (0, eval)('(' + picture + ')')();
    const status = window.MarmaladeRollingBuffer?.getStatus?.();
    return {
      ...p, source: s.source, live: !!s.bufferShowingLive, sharpening: !!s.sharpening,
      ahead: window.MarmaladeRollingBuffer?.aheadOfHost?.() || 0,
      file: status ? {ready: status.ready, seconds: status.seconds, receiveMbps: status.receiveMbps,
        playFileMbps: status.playFileMbps, slowLink: status.slowLink} : null,
      readout: document.querySelector('#roomLinkReadout')?.textContent || ''
    };
  }, PICTURE.toString());
}

// After a seek, the guest must also be showing the new spot. Without the
// target a guest still sharp at the old time passed in a few milliseconds.
async function untilSharp(page, timeout, target = null) {
  const start = Date.now();
  try {
    await page.waitForFunction(({target, limit, picture}) => {
      const p = (0, eval)('(' + picture + ')')();
      if (target != null && (p.time < target - 1 || p.time > target + limit)) return false;
      return p.ok;
    }, {target, limit: timeout / 1000 + 2, picture: PICTURE.toString()}, {timeout, polling: 100});
  } catch (error) {
    console.log('SHARP STATE', await page.evaluate(() => {
      const v = document.querySelector('#player');
      const s = window.MarmaladeAddonBridge.state;
      const status = window.MarmaladeRollingBuffer?.getStatus?.();
      return {source: s.source, height: v.videoHeight, paused: v.paused, live: !!s.bufferShowingLive,
        sharpening: !!s.sharpening, ahead: window.MarmaladeRollingBuffer?.aheadOfHost?.() || 0, status,
        observedRtt: s.observedRtt, clockRtt: s.localClockBestRtt, liveInboundBps: s.guestInboundBitrate,
        readout: document.querySelector('#roomLinkReadout')?.textContent || ''};
    }).catch(e => e.message));
    throw error;
  }
  return Date.now() - start;
}

async function observeMarkedSeek(guest, target, windowMs) {
  const start = Date.now();
  let previous, firstMovingMs = null, moving1080Ms = null, fileRefillMs = null;
  let last = null;
  while (Date.now() - start < windowMs) {
    last = await guest.evaluate(() => {
      const s = window.MarmaladeAddonBridge.state;
      const originalFile = s.source === 'buffered-guest' && !s.bufferShowingLive && !s.sharpening;
      const live = !originalFile && (s.source === 'remote' || !!s.bufferShowingLive);
      const player = s.bufferShowingLive && s.liveCover && !s.liveCover.hidden
        ? s.liveCover : document.querySelector('#player');
      const buffer = window.MarmaladeRollingBuffer;
      return {path:originalFile?'file':live?'live':'none', height:player?.videoHeight || 0,
        time:window.readMarmaladeTestPictureClock(player),
        ready:!!buffer?.getStatus?.().ready, ahead:buffer?.aheadOfHost?.() || 0};
    });
    const ms = Date.now() - start;
    if (last.path !== 'none' && pictureProgress(previous, last, target, ms / 1000, 360)) {
      firstMovingMs ??= ms;
      if (last.height >= 1080) moving1080Ms ??= ms;
      if (last.path === 'file' && last.ready && last.ahead >= 1) fileRefillMs ??= ms;
    }
    // Keep the last distinct observation: a repeated frame is never progress.
    if (!previous || previous.time !== last.time || previous.path !== last.path ||
        previous.height !== last.height) previous = last;
    if (firstMovingMs !== null && moving1080Ms !== null && fileRefillMs !== null) break;
    await guest.waitForTimeout(100);
  }
  return {target,firstMovingMs,moving1080Ms,fileRefillMs,last};
}

async function seekHost(host, time) {
  await host.evaluate(t => window.MarmaladeAddonBridge.seekToTime(t), time);
}

async function watchShare(guest, ms) {
  const samples = [];
  const end = Date.now() + ms;
  while (Date.now() < end) {
    samples.push(await sharp(guest));
    await guest.waitForTimeout(500);
  }
  const good = samples.filter(s => s.ok).length;
  const paths = {};
  for (const s of samples) paths[s.path + '@' + s.height] = (paths[s.path + '@' + s.height] || 0) + 1;
  return {samples: samples.length, percent: samples.length ? (100 * good / samples.length) : 0, paths,
    file: samples.at(-1)?.file || null};
}

async function shot(page, name) {
  try {
    if (!existsSync(shots)) mkdirSync(shots, {recursive: true});
    await page.screenshot({path: join(shots, name)});
  } catch (error) { console.log('shot', name, error.message); }
}

const metrics = {};
let browser, web, peer;
try {
  if (!process.env.MARMALADE_SHOTS_ONLY) shape('20mbit');
  web = await startWeb();
  peer = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
  browser = await launch();

  const room = await openPair(browser, false);
  // Decoded resolution over the first 20 s, sampled every second.
  const timeline = [];
  const sampler = (async () => {
    for (let i = 0; i < 22; i++) {
      try { const p = await sharp(room.guest); timeline.push(i + 's ' + p.path + ' ' + p.height + 'p'); } catch {}
      await new Promise(r => setTimeout(r, 1000));
    }
  })();
  metrics.join1080Ms = await untilSharp(room.guest, 20000);
  await sampler;
  metrics.joinTimeline = timeline;
  metrics.joinFile = (await sharp(room.guest)).file;
  await shot(room.guest, 'far-guest-1080.png');
  await room.guest.evaluate(() => {
    document.querySelector('#settingsBtn')?.click();
    document.querySelector('#settingsTabParty')?.click();
    const node = document.querySelector('#settingsAdvanced');
    if (node) node.open = true;
    for (const details of document.querySelectorAll('details')) {
      if ((details.querySelector('summary')?.textContent || '').includes('Room log')) details.open = true;
    }
    document.querySelector('#roomLinkReadout')?.scrollIntoView({block: 'center'});
  });
  await room.guest.waitForTimeout(1500);
  await shot(room.guest, 'far-guest-readout.png');
  console.log(await room.guest.locator('#roomLinkReadout').innerText());
  if (process.env.MARMALADE_SHOTS_ONLY) {
    console.log('SHOTS', shots);
    await room.context.close();
  } else {
  await room.guest.waitForTimeout(15000);
  metrics.after15s = await watchShare(room.guest, 20000);

  const hostTime = await room.host.evaluate(() => document.querySelector('#player').currentTime);
  const rewindTo = Math.max(0, hostTime - 10);
  await seekHost(room.host, rewindTo);
  if (MARKED) {
    metrics.markedRewind = await observeMarkedSeek(room.guest, rewindTo, 8000);
    console.log('MARKED REWIND', JSON.stringify(metrics.markedRewind));
    assert.ok(metrics.markedRewind.moving1080Ms !== null && metrics.markedRewind.moving1080Ms <= 5000,
      '10s rewind must show advancing 1080p at the correct picture time within 5s');
    metrics.rewind10Ms = metrics.markedRewind.moving1080Ms;
  } else metrics.rewind10Ms = await untilSharp(room.guest, 8000, rewindTo);

  const forwardFrom = await room.host.evaluate(() => document.querySelector('#player').currentTime);
  await seekHost(room.host, forwardFrom + 30);
  metrics.forward30Ms = await untilSharp(room.guest, 8000, forwardFrom + 30);

  // The movie is twelve minutes, so the five-minute jump still leaves room
  // for the pause to fill ahead. A six-minute movie ended 30 s after it.
  const farFrom = await room.host.evaluate(() => document.querySelector('#player').currentTime);
  const farTo = Math.min(MOVIE_SECONDS - 240, farFrom + 300);
  await seekHost(room.host, farTo);
  metrics.forward5MinMs = await untilSharp(room.guest, 8000, farTo);

  const beforePause = (await sharp(room.guest)).ahead;
  await room.host.evaluate(() => document.querySelector('#player').pause());
  await room.guest.waitForTimeout(PAUSE_MS);
  const afterPause = (await sharp(room.guest)).ahead;
  metrics.pauseAhead = {before: beforePause, after: afterPause};
  await room.host.evaluate(() => document.querySelector('#player').play());
  metrics.afterPauseMs = await untilSharp(room.guest, 8000);
  const drift = Math.abs(
    await room.host.evaluate(() => document.querySelector('#player').currentTime) -
    (await sharp(room.guest)).time);
  metrics.drift = drift;
  await room.context.close();

  clearShape();
  shape('8mbit');
  const slow = await openPair(browser, false);
  metrics.slowJoin1080Ms = await untilSharp(slow.guest, 25000);
  const slowFrom = await slow.host.evaluate(() => document.querySelector('#player').currentTime);
  await seekHost(slow.host, slowFrom + 30);
  metrics.slowForward30Ms = await untilSharp(slow.guest, 15000, slowFrom + 30);
  await slow.context.close();
  clearShape();

  const relay = await openPair(browser, true);
  metrics.relayJoin1080Ms = await untilSharp(relay.guest, 45000);
  metrics.relayReadout = (await sharp(relay.guest)).readout;
  await relay.context.close();

  console.log('FAR METRICS', JSON.stringify(metrics));
  assert.ok(metrics.join1080Ms <= 20000, 'decoded 1080p after join ' + metrics.join1080Ms);
  assert.ok(metrics.after15s.percent > 98, '1080p share ' + metrics.after15s.percent);
  assert.ok(metrics.rewind10Ms <= 5000, '10s rewind ' + metrics.rewind10Ms);
  assert.ok(metrics.forward30Ms <= 5000, '30s forward ' + metrics.forward30Ms);
  assert.ok(metrics.forward5MinMs <= 5000, '5 min forward ' + metrics.forward5MinMs);
  assert.ok(metrics.afterPauseMs <= 5000, 'resume after pause ' + metrics.afterPauseMs);
  assert.ok(metrics.pauseAhead.after >= metrics.pauseAhead.before, 'pause did not keep filling');
  assert.ok(metrics.drift < 0.5, 'drift ' + metrics.drift);
  assert.ok(metrics.slowJoin1080Ms <= 25000, '8mbit join ' + metrics.slowJoin1080Ms);
  assert.ok(metrics.relayJoin1080Ms <= 45000, 'relay join ' + metrics.relayJoin1080Ms);
  console.log('PASS far host 1080p');
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  clearShape();
  try { web?.closeAllConnections?.(); web?.close(); } catch {}
  try { if (typeof peer?.close === 'function') peer.close(); } catch {}
  await Promise.race([browser?.close(), new Promise(resolve => setTimeout(resolve, 3000))]);
  if (!process.env.MARMALADE_REAL_MOVIE) rmSync(dir, {recursive: true, force: true});
  // This job also runs memory-soak.mjs (the workflow file cannot be edited from
  // here); set MARMALADE_SKIP_MEMORY_SOAK=1 to skip it.
  if (!process.exitCode && process.env.MARMALADE_SKIP_MEMORY_SOAK !== '1') {
    const chained = spawnSync(process.execPath, [fileURLToPath(new URL('./memory-soak.mjs', import.meta.url))], {stdio: 'inherit'});
    if (chained.status !== 0) process.exitCode = chained.status || 1;
  }
  setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
}
