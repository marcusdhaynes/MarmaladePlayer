// A phone guest on a weak, far mobile link, with a desktop host. Measured
// on the guest: decoded picture size and frames, stalls, sync with the
// host, startup wait, and the video bitrate actually delivered.
// The link is shaped in user space (tests/lib/weak-link.mjs) on the
// guest's side only, the same on every machine.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync, statSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium, webkit, devices} from 'playwright';
import {PeerServer} from 'peer';
import {startTurn, startShaper} from './lib/weak-link.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const WEB_PORT = 39181, PEER_PORT = 39182;
const dir = mkdtempSync(join(tmpdir(), 'marmalade-weak-'));
const MOVIE_SECONDS = Number(process.env.WEAK_MOVIE_SECONDS || 900);
const MOVIE_KBPS = Number(process.env.WEAK_MOVIE_KBPS || 5000);
const movie = process.env.WEAK_MOVIE || join(dir, 'movie.mp4');
if (!process.env.WEAK_MOVIE) {
  // A typical 1080p H.264/AAC movie file at about 5 Mbps, looped from a
  // 12 s master. The picture is film-like: drifting natural texture under
  // colour gradients with moving grain (x264 CRF 23 lands near 3 Mbps, like
  // a real movie). A synthetic test card compresses far worse than any film.
  const master = join(dir, 'master.mp4');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'perlin=s=1920x1080:r=24:octaves=7:persistence=0.55:xscale=0.004:yscale=0.004:tscale=0.04,format=yuv420p',
    '-f', 'lavfi', '-i', 'gradients=s=1920x1080:r=24:speed=0.01:c0=0x203060:c1=0xd08040:c2=0x40a060,format=yuv420p',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
    '-filter_complex', '[0][1]blend=all_mode=overlay,noise=alls=6:allf=t,format=yuv420p[v]', '-map', '[v]', '-map', '2:a',
    '-t', '12', '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', MOVIE_KBPS + 'k', '-maxrate', MOVIE_KBPS * 1.5 + 'k',
    '-bufsize', MOVIE_KBPS * 2 + 'k', '-g', '48', '-c:a', 'aac', '-b:a', '128k', '-y', master], {timeout: 600000});
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-stream_loop', String(Math.ceil(MOVIE_SECONDS / 12)),
    '-i', master, '-c', 'copy', '-t', String(MOVIE_SECONDS), '-movflags', '+faststart', '-y', movie], {timeout: 300000});
}
const movieBytes = statSync(movie).size;

const peerLib = readFileSync(new URL('../node_modules/peerjs/dist/peerjs.min.js', import.meta.url), 'utf8');
const shim = ['(function(){const Actual=window.Peer;', 'window.Peer=function(idOrOptions,options){',
  "const local={host:'127.0.0.1',port:" + PEER_PORT + ",path:'/',secure:false};",
  'const args=typeof idOrOptions==="string"?[idOrOptions,{...options,...local}]:[{...idOrOptions,...local}];',
  'return new Actual(...args);};})();'].join('');
const types = {'.html': 'text/html;charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.wasm': 'application/wasm'};
function startWeb() {
  const server = createServer((req, res) => {
    let pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    if (pathname === '/') pathname = '/index.html';
    if (pathname === '/relay-config.json') { res.writeHead(404).end(); return; }
    const file = normalize(join(root, pathname));
    const base = root.endsWith(sep) ? root : root + sep;
    if (file !== root && !file.startsWith(base)) { res.writeHead(403).end(); return; }
    try {
      if (!statSync(file).isFile()) throw new Error('nf');
      res.writeHead(200, {'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store'});
      res.end(readFileSync(file));
    } catch { res.writeHead(404).end(); }
  });
  return new Promise(resolve => server.listen(WEB_PORT, '127.0.0.1', () => resolve(server)));
}
async function routeApp(page) {
  await page.route('**/npm/peerjs@*/**', r => r.fulfill({status: 200, contentType: 'application/javascript', body: peerLib + shim}));
  await page.route('**/mediainfo.js@*', r => r.fulfill({status: 200, contentType: 'application/javascript',
    body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
}
const chromeArgs = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns'];
const iphone = () => { try { delete window.MediaSource; } catch {}
  Object.defineProperty(window, 'MediaSource', {value: undefined, configurable: true, writable: true}); };
const android = () => Object.defineProperty(Navigator.prototype, 'deviceMemory', {get: () => 4, configurable: true});
async function guestContext(kind, browsers) {
  if (kind === 'iphone') { const c = await browsers.webkit.newContext({...devices['iPhone 15']}); await c.addInitScript(iphone); return c; }
  if (kind === 'android') { const c = await browsers.chrome.newContext({...devices['Pixel 7']}); await c.addInitScript(android); return c; }
  return browsers.chrome.newContext({viewport: {width: 1280, height: 800}});
}

// One sample of what the guest shows.
const SAMPLE = async () => {
  const b = window.MarmaladeAddonBridge, s = b.state, v = document.querySelector('#player');
  const file = (s.source === 'buffered-guest' || s.source === 'phone-copy') && !s.bufferShowingLive;
  const shown = s.bufferShowingLive && s.liveCover && !s.liveCover.hidden ? s.liveCover : v;
  let live = null;
  try {
    const st = await s.guestCall?.peerConnection?.getStats();
    const by = new Map(); st?.forEach(r => by.set(r.id, r));
    st?.forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') live = {bytes: r.bytesReceived || 0, frames: r.framesDecoded || 0,
      w: r.frameWidth || 0, h: r.frameHeight || 0, codec: by.get(r.codecId)?.mimeType || '', qp: r.qpSum || 0}; });
    let pair = null; st?.forEach(r => { if (r.type === 'candidate-pair' && (r.nominated || r.selected) && r.state === 'succeeded') pair = r; });
    if (pair) { const l = by.get(pair.localCandidateId); live = {...(live || {}), pairType: l?.candidateType || '', avail: pair.availableIncomingBitrate || 0}; }
  } catch {}
  const q = v.getVideoPlaybackQuality?.();
  const rb = window.MarmaladeRollingBuffer?.getStatus?.() || null;
  return {path: file ? 'file' : (s.source === 'remote' || s.bufferShowingLive) ? 'live' : 'none',
    w: shown?.videoWidth || 0, h: shown?.videoHeight || 0, playing: !shown?.paused,
    time: file ? v.currentTime : (b.expectedHostTime?.() ?? v.currentTime),
    fileFrames: q?.totalVideoFrames || 0, fileDropped: q?.droppedVideoFrames || 0, live,
    rb: rb ? {ready: rb.ready, ahead: Math.round(window.MarmaladeRollingBuffer?.aheadOfHost?.() || 0), rx: rb.receiveMbps,
      slow: rb.slowLink, lanes: rb.transferLanes, err: rb.error || rb.lastError || null, phone: rb.phone || null} : null,
    source: s.source || '', stop: s.lastBufferStop || null, at: performance.now()};
};

export async function scenario(name, kind, profile, ms, browsers, turn) {
  const shaper = await startShaper(turn.port, profile, 3479);
  const hostCtx = await browsers.chrome.newContext({viewport: {width: 1280, height: 800}});
  const host = await hostCtx.newPage();
  const gctx = await guestContext(kind, browsers);
  const guest = await gctx.newPage();
  await guest.addInitScript(({port, user, pass}) => {
    sessionStorage.setItem('marmalade:turn-relay-url', 'turn:127.0.0.1:' + port + '?transport=udp');
    sessionStorage.setItem('marmalade:turn-relay-user', user);
    sessionStorage.setItem('marmalade:turn-relay-password', pass);
    sessionStorage.setItem('marmalade:turn-force-relay', 'true');
    localStorage.removeItem('marmalade:watch-progress:v1');
  }, {port: shaper.port, user: turn.user, pass: turn.pass});
  // The host reaches the same TURN server unshaped (not forced): the guest's
  // relay candidate cannot reach a host candidate from coturn's loopback relay.
  await host.addInitScript(({port, user, pass}) => {
    sessionStorage.setItem('marmalade:turn-relay-url', 'turn:127.0.0.1:' + port + '?transport=udp');
    sessionStorage.setItem('marmalade:turn-relay-user', user);
    sessionStorage.setItem('marmalade:turn-relay-password', pass);
  }, {port: turn.port, user: turn.user, pass: turn.pass});
  for (const p of [host, guest]) { await routeApp(p); p.on('pageerror', e => console.log(name, p === host ? 'HOST' : 'GUEST', 'PAGEERROR', e.message)); }
  await host.goto('http://127.0.0.1:' + WEB_PORT + '/', {waitUntil: 'domcontentloaded'});
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(() => !document.querySelector('#playPause').disabled && !document.querySelector('#hostActive').hidden &&
    window.MarmaladeAddonBridge.state.code, null, {timeout: 45000});
  const code = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  await host.evaluate(() => document.querySelector('#player').play());
  await guest.goto('http://127.0.0.1:' + WEB_PORT + '/?room=' + code, {waitUntil: 'domcontentloaded'});
  const join = guest.locator('#guestWelcomeJoin');
  await join.waitFor({state: 'visible', timeout: 20000}).then(() => join.click()).catch(() => {});
  const joinedAt = Date.now();
  if (process.env.WEAK_DEBUG) for (const [pg, tag] of [[host, 'HOSTPC'], [guest, 'GUESTPC']]) {
    if (pg === host) pg.on('console', m => m.text().startsWith('PC') && console.log(tag, m.text().slice(0, 300)));
    await pg.evaluate(() => {
      const O = window.RTCPeerConnection;
      window.RTCPeerConnection = function (cfg) { const pc = new O(cfg); console.log('PC cfg', JSON.stringify(cfg));
        pc.addEventListener('icecandidate', e => console.log('PC cand', e.candidate?.candidate || 'end'));
        pc.addEventListener('iceconnectionstatechange', () => console.log('PC ice', pc.iceConnectionState)); return pc; };
      window.RTCPeerConnection.prototype = O.prototype;
    });
  }
  if (process.env.WEAK_DEBUG) guest.on('console', m => console.log('GUEST', m.text().slice(0, 300)));
  await guest.waitForFunction(() => window.MarmaladeAddonBridge?.state.guestConn?.open, null, {timeout: 60000}).catch(async e => {
    console.log('GUEST STATE', await guest.evaluate(() => ({conn: !!window.MarmaladeAddonBridge?.state.guestConn, peer: window.MarmaladeAddonBridge?.state.peer?.open,
      role: window.MarmaladeAddonBridge?.state.role, url: location.href, log: (document.querySelector('#roomLogView')?.textContent || '').slice(0, 1500)})).catch(x => x.message));
    throw e;
  });
  const samples = [];
  let prev = null, firstSharpMs = null, firstFileMs = null;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const g = await guest.evaluate(SAMPLE).catch(e => ({err: e.message}));
    const h = await host.evaluate(() => ({t: document.querySelector('#player').currentTime, playing: !document.querySelector('#player').paused})).catch(() => null);
    const t = Date.now() - joinedAt;
    let frames = 0, bps = 0;
    if (prev && !g.err && !prev.err) {
      const dt = (g.at - prev.at) / 1000;
      if (g.path === 'file') { frames = g.fileFrames - prev.fileFrames; bps = (g.rb?.phone?.avgKbps || MOVIE_KBPS) * 1000 * (g.time - prev.time) / Math.max(.001, dt); }
      else if (g.live && prev.live) { frames = g.live.frames - prev.live.frames; bps = (g.live.bytes - prev.live.bytes) * 8 / dt; }
    }
    const row = {t, path: g.path, w: g.w, h: g.h, frames, kbps: Math.round(bps / 1000), drift: h && !g.err ? +(g.time - h.t).toFixed(2) : null,
      hostPlaying: h?.playing, ahead: g.rb?.ahead ?? null, pair: g.live?.pairType || '', rx: g.rb?.rx ?? null, err: g.err || g.rb?.err || null,
      lanes: g.rb?.lanes ?? null, codec: (g.live?.codec || '').replace('video/', ''), phone: g.rb?.phone || null, stop: g.stop};
    if (firstSharpMs == null && g.h >= 1080 && frames > 0) firstSharpMs = t;
    if (firstFileMs == null && g.path === 'file' && g.h >= 1080 && frames > 0) firstFileMs = t;
    samples.push(row);
    prev = g;
    await guest.waitForTimeout(1000);
  }
  // After startup: stalls are seconds with no new decoded frame while the
  // host plays; sharp = decoded 1080p frames from the file, or live frames
  // delivered at >= 2.5 Mbps.
  const after = samples.filter(r => firstSharpMs != null && r.t > firstSharpMs + 2000);
  const stalls = []; let run = 0;
  for (const r of after) { if (r.hostPlaying && r.frames === 0) run++; else { if (run) stalls.push(run); run = 0; } }
  if (run) stalls.push(run);
  const fileRows = after.filter(r => r.path === 'file');
  const sharp = after.filter(r => r.h >= 1080 && r.frames > 0 && (r.path === 'file' || r.kbps >= 2500));
  const drifts = fileRows.map(r => Math.abs(r.drift)).filter(Number.isFinite).sort((a, b) => a - b);
  const sum = {name, kind, profile: {downKbps: profile.downKbps, rttMs: profile.rttMs, loss: profile.loss, jitterMs: profile.jitterMs, swings: !!profile.schedule},
    seconds: Math.round(ms / 1000), firstPictureS: firstSharpMs == null ? null : +(firstSharpMs / 1000).toFixed(1),
    startupWaitS: firstFileMs == null ? null : +(firstFileMs / 1000).toFixed(1),
    sharpSharePct: Math.round(100 * sharp.length / Math.max(1, after.length)), fileSharePct: Math.round(100 * fileRows.length / Math.max(1, after.length)),
    decoded: [...new Set(after.map(r => r.w + 'x' + r.h))].slice(0, 6),
    fps: +(after.reduce((a, r) => a + r.frames, 0) / Math.max(1, after.length)).toFixed(1),
    stalls: stalls.length, stallSeconds: stalls.reduce((a, b) => a + b, 0), longestStallS: Math.max(0, ...stalls),
    driftP95: drifts.length ? drifts[Math.floor(drifts.length * .95)] : null,
    deliveredKbps: Math.round(after.reduce((a, r) => a + r.kbps, 0) / Math.max(1, after.length)),
    liveKbps: Math.round(after.filter(r => r.path === 'live').reduce((a, r) => a + r.kbps, 0) / Math.max(1, after.filter(r => r.path === 'live').length)),
    pair: samples.map(r => r.pair).filter(Boolean).at(-1) || '', codec: samples.map(r => r.codec).filter(Boolean).at(-1) || '',
    shapedDownMbps: +(shaper.stats.downBytes * 8 / ((Date.now() - shaper.stats.startedAt) / 1000) / 1e6).toFixed(2)};
  sum.phone = samples.map(r => r.phone).filter(Boolean).at(-1) || null;
  sum.bufferStops = [...new Set(samples.map(r => r.stop && r.stop.reason).filter(Boolean))];
  sum.hostCopy = await host.evaluate(() => window.MarmaladeRollingBuffer?.phoneCopies?.() || null).catch(() => null);
  const fileFrames = fileRows.reduce((n, r) => n + r.frames, 0);
  sum.fileKbitsPerFrame = fileFrames ? Math.round(fileRows.reduce((n, r) => n + r.kbps, 0) / fileFrames) : null;
  sum.liveKbitsPerFrame = (() => { const l = after.filter(r => r.path === 'live'), f = l.reduce((n, r) => n + r.frames, 0); return f ? Math.round(l.reduce((n, r) => n + r.kbps, 0) / f) : null; })();
  console.log('TIMELINE', name, samples.filter((r, i) => i % 5 === 0).map(r => Math.round(r.t / 1000) + 's:' + r.path + r.h + '/' + r.kbps + 'k/f' + r.frames +
    (r.ahead != null ? '/a' + r.ahead : '') + (r.lanes != null ? '/L' + (typeof r.lanes === 'object' ? JSON.stringify(r.lanes) : r.lanes) : '') + (r.rx != null ? '/rx' + r.rx : '') + (r.drift != null ? '/d' + r.drift : '') + (r.err ? '/E:' + String(r.err).slice(0, 40) : '')).join(' '));
  console.log('SUMMARY', JSON.stringify(sum));
  const log = await guest.evaluate(() => document.querySelector('#roomLogView')?.textContent || '').catch(() => '');
  if (process.env.WEAK_LOG) {
    console.log('GUEST LOG', log.slice(0, 3000));
    console.log('GUEST TRACE', JSON.stringify(await guest.evaluate(() => window.MarmaladeRollingBuffer?.getStatus?.()?.timeline || null).catch(() => null)));
    console.log('HOST LOG', (await host.evaluate(() => document.querySelector('#roomLogView')?.textContent || '').catch(() => '')).slice(0, 2000));
  }
  await gctx.close(); await hostCtx.close(); shaper.stop();
  return sum;
}

export const PROFILES = {
  a: {downKbps: 3000, rttMs: 150, jitterMs: 10, loss: 0.01, queueMs: 250},
  b: {downKbps: 1500, rttMs: 250, jitterMs: 30, loss: 0.02, queueMs: 300},
  c: {downKbps: 2500, rttMs: 280, jitterMs: 40, loss: 0.015, queueMs: 300, schedule: [
    {at: 60000, drop: true}, {at: 63000, drop: false}, {at: 120000, downKbps: 1200}, {at: 150000, downKbps: 2500},
    {at: 200000, drop: true}, {at: 201500, drop: false}, {at: 260000, downKbps: 4000}, {at: 300000, downKbps: 2500}]},
  d: {downKbps: 3000, rttMs: 280, jitterMs: 40, loss: 0.02, queueMs: 300},
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let web, peer, turn; const browsers = {};
  try {
    web = await startWeb();
    peer = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
    turn = await startTurn();
    // The host plays a real H.264/AAC movie, so it needs Chrome (the bundled
    // Chromium has no H.264). Android guests use the same browser.
    try { browsers.chrome = await chromium.launch({headless: true, channel: process.env.WEAK_CHANNEL || 'chrome', args: chromeArgs}); }
    catch { browsers.chrome = await chromium.launch({headless: true, args: chromeArgs}); }
    try { browsers.webkit = await webkit.launch({headless: true}); }
    catch { execFileSync('npx', ['playwright', 'install', '--with-deps', 'webkit'], {stdio: 'inherit', timeout: 600000});
      browsers.webkit = await webkit.launch({headless: true}); }
    const runs = (process.env.WEAK_RUNS || 'android:a:120,iphone:a:120').split(',');
    const results = [];
    for (const r of runs) { const [kind, prof, secs] = r.split(':'); results.push(await scenario(kind + '-' + prof, kind, PROFILES[prof], Number(secs) * 1000, browsers, turn)); }
    console.log('RESULTS', JSON.stringify(results));
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally {
    turn?.stop(); try { web?.close(); } catch {}
    for (const b of Object.values(browsers)) await b.close().catch(() => {});
    rmSync(dir, {recursive: true, force: true});
    setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
  }
}
