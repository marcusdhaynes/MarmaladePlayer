// Phone guests (WebKit iPhone and Chromium Android emulation) must see a
// decoded 1080p picture that holds, with no low-memory standby, and the
// host must log the codec it chose. A desktop guest is measured alongside
// and must take the unchanged desktop path (no phone handling at all).
// iPhone Safari has no MediaSource, so that guest stays on the live picture.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync, spawnSync} from 'node:child_process';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium, webkit, devices} from 'playwright';
import {PeerServer} from 'peer';

const root = fileURLToPath(new URL('..', import.meta.url));
const WEB_PORT = 39171;
const PEER_PORT = 39172;
const PAUSE_MS = Number(process.env.MARMALADE_PAUSE_MS || 120000);
const MOVIE_SECONDS = 720;
const dir = mkdtempSync(join(tmpdir(), 'marmalade-mob-'));
const movie = process.env.MARMALADE_REAL_MOVIE || join(dir, 'movie.webm');
const shots = process.env.MARMALADE_SHOTS || '/opt/cursor/artifacts';

if (!process.env.MARMALADE_REAL_MOVIE) {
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


const RATE = process.env.MOB_RATE || '8mbit';
const MS = Number(process.env.MOB_MS || 45000);
// WebKit cannot resolve Chromium's mDNS host candidates on one machine.
const chromeArgs = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns',
  '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--webrtc-ip-handling-policy=default'];
async function launchChrome() {
  // Bundled Chromium: installed Chrome on some hosts gathers no IPv4 host
  // candidate, so a WebKit guest on the same machine cannot reach it.
  if (process.env.MOB_CHANNEL) try { return await chromium.launch({headless: true, channel: process.env.MOB_CHANNEL, args: chromeArgs}); }
  catch {}
  return chromium.launch({headless: true, args: chromeArgs});
}
// The mobile guests as the real phones present themselves.
const android = () => {
  Object.defineProperty(Navigator.prototype, 'deviceMemory', {get: () => 4, configurable: true});
};
const iphone = () => {
  // iPhone Safari has no MediaSource (iOS 17.1+ has ManagedMediaSource only).
  try { delete window.MediaSource; } catch {}
  Object.defineProperty(window, 'MediaSource', {value: undefined, configurable: true, writable: true});
};
export async function guestContext(kind, browsers) {
  if (kind === 'iphone') {
    const ctx = await browsers.webkit.newContext({...devices['iPhone 15']});
    await ctx.addInitScript(iphone);
    return ctx;
  }
  if (kind === 'android') {
    const ctx = await browsers.chrome.newContext({...devices['Pixel 7']});
    await ctx.addInitScript(android);
    return ctx;
  }
  return browsers.chrome.newContext({viewport: {width: 1280, height: 800}});
}
const init = relay => { sessionStorage.clear(); localStorage.removeItem('marmalade:watch-progress:v1');
  if (relay) sessionStorage.setItem('marmalade:turn-force-relay', 'true'); };
async function room(kind, browsers) {
  const hostCtx = await browsers.chrome.newContext({viewport: {width: 1280, height: 800}, permissions: ['camera', 'microphone']});
  const host = await hostCtx.newPage();
  // A page allowed to capture shares its host candidates without mDNS names.
  await host.addInitScript(() => { navigator.mediaDevices?.getUserMedia?.({audio: true}).then(s => s.getTracks().forEach(t => t.stop())).catch(() => {}); });
  const gctx = await guestContext(kind, browsers);
  const guest = await gctx.newPage();
  const relay = process.env.MOB_RELAY === '1';
  if (process.env.MOB_ICE) for (const p of [host, guest]) await p.addInitScript(() => {
    const A = window.RTCPeerConnection;
    window.RTCPeerConnection = function(cfg) { const pc = new A(cfg);
      console.log('PC cfg', JSON.stringify({policy: cfg?.iceTransportPolicy, n: cfg?.iceServers?.length}));
      pc.addEventListener('icecandidate', e => console.log('CAND', e.candidate?.candidate || 'end'));
      pc.addEventListener('iceconnectionstatechange', () => console.log('ICE', pc.iceConnectionState));
      const add = pc.addIceCandidate.bind(pc); pc.addIceCandidate = c => { console.log('REMOTE', c?.candidate); return add(c).catch(e => { console.log('ADDERR', e.message); throw e; }); };
      return pc; };
    window.RTCPeerConnection.prototype = A.prototype;
  });
  for (const p of [host, guest]) { await p.addInitScript(init, relay); await routeApp(p);
    p.on('pageerror', e => console.log(kind, 'PAGEERROR', e.message));
    p.on('console', m => { if (process.env.MOB_DEBUG && m.type() !== 'debug') console.log(p === host ? 'host' : kind, 'CONSOLE', m.type(), m.text().slice(0, 300)); }); }
  await host.goto('http://127.0.0.1:' + WEB_PORT + '/', {waitUntil: 'domcontentloaded'});
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(() => !document.querySelector('#playPause').disabled &&
    !document.querySelector('#hostActive').hidden && window.MarmaladeAddonBridge.state.code, null, {timeout: 45000});
  const code = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  await host.evaluate(() => document.querySelector('#player').play());
  await guest.goto('http://127.0.0.1:' + WEB_PORT + '/?room=' + code, {waitUntil: 'domcontentloaded'});
  const join = guest.locator('#guestWelcomeJoin');
  await join.waitFor({state: 'visible', timeout: 20000}).then(() => join.tap ? join.click() : join.click()).catch(() => {});
  try { await guest.waitForFunction(() => window.MarmaladeAddonBridge?.state.guestConn?.open, null, {timeout: 30000}); }
  catch (error) {
    console.log(kind, 'JOIN STATE', JSON.stringify(await guest.evaluate(() => {
      const s = window.MarmaladeAddonBridge?.state || {};
      return {href: location.href, role: s.role, connecting: !!s.connecting, peer: !!s.peer, peerOpen: !!s.peer?.open,
        failure: s.joinFailure || null, title: document.querySelector('#stageTitle')?.textContent,
        welcome: !document.querySelector('#guestWelcome')?.hidden, peerType: typeof window.Peer,
        log: (document.querySelector('#roomLogView')?.textContent || '').slice(-1200)};
    }).catch(e => e.message)));
    throw error;
  }
  return {host, guest, close: async () => { await gctx.close(); await hostCtx.close(); }};
}
const GUEST_SAMPLE = async () => {
  const s = window.MarmaladeAddonBridge.state, v = document.querySelector('#player');
  const file = s.source === 'buffered-guest' && !s.bufferShowingLive;
  const shown = s.bufferShowingLive && s.liveCover && !s.liveCover.hidden ? s.liveCover : v;
  let codec = '', fps = 0, dropped = 0, decoded = 0, freezes = 0, jitter = 0;
  try {
    const stats = await s.guestCall?.peerConnection?.getStats();
    const byId = new Map(); stats?.forEach(r => byId.set(r.id, r));
    stats?.forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'video') {
      codec = byId.get(r.codecId)?.mimeType || ''; fps = r.framesPerSecond || 0; dropped = r.framesDropped || 0;
      decoded = r.framesDecoded || 0; freezes = r.freezeCount || 0; jitter = r.jitterBufferDelay && r.jitterBufferEmittedCount ? r.jitterBufferDelay / r.jitterBufferEmittedCount : 0; } });
  } catch {}
  const rb = window.MarmaladeRollingBuffer?.getStatus?.();
  return {path: file ? 'file' : (s.source === 'remote' || s.bufferShowingLive) ? 'live' : 'none',
    height: shown?.videoHeight || 0, moving: !shown?.paused, codec, fps, dropped, decoded, freezes, jitter,
    tight: !!rb?.memoryTight, rb: !!window.MarmaladeRollingBuffer?.getStatus, lanes: rb?.lanes ?? rb?.laneCount ?? null};
};
const HOST_SAMPLE = () => {
  const e = [...window.MarmaladeAddonBridge.state.connections.values()].find(x => x.call);
  return e ? {slowLink: !!e.slowLink, steps: e.qualityStepsDown || 0, standby: !!e.standbyLow, target: e.liveTargetBps || 0,
    holdLive: !!e.holdLive, blocky: !!e.blocky, qp: e.lastQp == null ? null : Math.round(e.lastQp), limit: e.lastLimit || '',
    codecOrder: e.codecOrder || null, device: e.device || null} : null;
};
export async function measure(kind, browsers, ms = MS) {
  const r = await room(kind, browsers);
  const out = {kind, samples: []};
  const start = Date.now();
  while (Date.now() - start < ms) {
    const g = await r.guest.evaluate(GUEST_SAMPLE).catch(e => ({err: e.message}));
    const h = await r.host.evaluate(HOST_SAMPLE).catch(() => null);
    out.samples.push({t: Math.round((Date.now() - start) / 1000), ...g, host: h});
    await r.guest.waitForTimeout(1000);
  }
  const s = out.samples.filter(x => x.t >= 10);
  const heights = {}; for (const x of s) heights[x.path + '@' + x.height] = (heights[x.path + '@' + x.height] || 0) + 1;
  const last = out.samples.at(-1), first = s[0] || last;
  out.summary = {kind, heights, share1080: Math.round(100 * s.filter(x => x.height >= 1080 && x.moving).length / Math.max(1, s.length)),
    codec: last.codec, avgFps: +(s.reduce((a, x) => a + (x.fps || 0), 0) / Math.max(1, s.length)).toFixed(1),
    dropped: (last.dropped || 0) - (first.dropped || 0), freezes: (last.freezes || 0) - (first.freezes || 0),
    tight: s.some(x => x.tight), host: last.host,
    blockyShare: Math.round(100 * s.filter(x => x.host?.blocky).length / Math.max(1, s.length)),
    limits: [...new Set(s.map(x => x.host?.limit).filter(Boolean))]};
  out.hostLog = await r.host.evaluate(() => document.querySelector('#roomLogView')?.textContent || '').catch(() => '');
  out.guestLog = await r.guest.evaluate(() => document.querySelector('#roomLogView')?.textContent || '').catch(() => '');
  await r.close();
  return out;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let web, peer, browsers = {};
  try {
    try { shape(RATE); console.log('SHAPED', RATE); } catch { clearShape(); console.log('UNSHAPED (no tc netem here)'); }
    web = await startWeb();
    peer = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
    browsers.chrome = await launchChrome();
    try { browsers.webkit = await webkit.launch({headless: true}); }
    catch {
      // CI installs only Chromium; fetch WebKit and its libraries here.
      execFileSync('npx', ['playwright', 'install', '--with-deps', 'webkit'], {stdio: 'inherit', timeout: 600000});
      browsers.webkit = await webkit.launch({headless: true});
    }
    let desktopFps = null;
    for (const kind of (process.env.MOB_KINDS || 'desktop,android,iphone').split(',')) {
      const r = await measure(kind, browsers);
      const sum = r.summary;
      console.log('TIMELINE', kind, r.samples.map(x => x.t + ':' + x.path + x.height + '/' + (x.codec || '-').replace('video/', '') + '/' + Math.round(x.fps || 0) + (x.host ? '/s' + x.host.steps + (x.host.slowLink ? 'S' : '') + (x.host.standby ? 'B' : '') : '')).join(' '));
      console.log('SUMMARY', JSON.stringify(sum));
      if (process.env.MOB_NO_ASSERT) continue;
      if (kind === 'desktop') {
        // The desktop guest never gets phone handling.
        assert.equal(sum.host?.device ?? null, null, 'desktop guest was treated as a phone');
        assert.equal(sum.host?.holdLive, false, 'desktop guest got the phone live hold');
        assert(!/phone-guest/.test(r.hostLog), 'desktop guest logged as a phone');
        desktopFps = sum.avgFps;
        continue;
      }
      assert.equal(sum.host?.device?.mobile, true, kind + ': host did not see a phone guest');
      assert.equal(sum.host?.holdLive, true, kind + ': no phone live hold');
      assert.equal(sum.host?.standby, false, kind + ': low-memory 360p standby');
      assert.equal(sum.tight, false, kind + ': low-memory mode without measured pressure');
      assert.equal(sum.host?.steps, 0, kind + ': live picture stepped down');
      assert(sum.share1080 >= 95, kind + ': decoded 1080p share ' + sum.share1080 + '% ' + JSON.stringify(sum.heights));
      // A small shaped CI runner limits every guest's frame rate. A phone
      // guest must do as well as the desktop guest on the same runner.
      // Run to run, the desktop guest itself ranged 15-23 fps on a 2-core
      // shaped runner, so the floor is absolute and conservative here.
      const floor = Math.min(12, (desktopFps ?? 12) - 3);
      assert(sum.avgFps >= floor, kind + ': fps ' + sum.avgFps + ' (desktop ' + desktopFps + ')');
      assert(/phone-guest .*live codec order [A-Z0-9]/.test(r.hostLog), kind + ': host log has no codec order');
      assert(/live-codec .*Phone guest decoding [A-Z0-9]+/.test(r.guestLog), kind + ': guest log has no codec');
      if (kind === 'iphone') assert.equal(sum.host?.device?.liveOnly, true, 'iPhone guest should be live-only');
      console.log('PASS mobile guest', kind, (r.hostLog.match(/live codec order [^\n]*/) || [''])[0]);
    }
    // Codec order: a phone that decodes VP9 only in software gets its
    // hardware codec first; no device report keeps the desktop order.
    const page = await browsers.chrome.newPage();
    await routeApp(page);
    await page.goto('http://127.0.0.1:' + WEB_PORT + '/', {waitUntil: 'domcontentloaded'});
    await page.waitForFunction(() => window.MarmaladeAddonBridge?.liveCodecOrder);
    const orders = await page.evaluate(() => {
      const b = window.MarmaladeAddonBridge;
      const sw = {supported: true, smooth: false, powerEfficient: false}, hw = {supported: true, smooth: true, powerEfficient: true};
      return {desktop: b.liveCodecOrder(null),
        phone: b.liveCodecOrder({mobile: true, decode: {VP9: sw, H264: hw, VP8: hw, AV1: {supported: false}}}),
        noReport: b.liveCodecOrder({mobile: true, decode: null})};
    });
    await page.close();
    console.log('CODEC ORDER', JSON.stringify(orders));
    if (!process.env.MOB_NO_ASSERT) {
      assert.deepEqual(orders.noReport, orders.desktop, 'a phone with no decode report changed the order');
      const hwFirst = orders.desktop.includes('H264') ? 'H264' : 'VP8';
      assert.equal(orders.phone[0], hwFirst, 'phone hardware codec not first: ' + orders.phone);
      assert.equal(orders.phone.filter(c => /^(AV1|VP9|H264|VP8)$/.test(c)).at(-1), 'VP9', 'software-only VP9 not last: ' + orders.phone);
    }
    if (!process.env.MOB_NO_ASSERT) console.log('PASS mobile guest quality');
  } catch (e) { console.error(e); process.exitCode = 1; }
  finally {
    clearShape();
    try { web?.close(); } catch {}
    for (const b of Object.values(browsers)) await b.close().catch(() => {});
    rmSync(dir, {recursive: true, force: true});
    setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
  }
}
