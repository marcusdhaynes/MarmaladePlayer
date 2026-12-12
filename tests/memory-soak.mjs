// Ten minutes of a host and a guest watching a 1080p movie must not grow
// the page heap. Slow-link (the file cannot keep up, so the live picture,
// lanes, hedges and the disk prefetch all run) and a normal link, in
// Chromium; and a Firefox guest on the normal link. Chromium reports
// both uncollected heap usage and retained heap after collection. Firefox
// exposes no comparable page heap reading, so its run asserts that the
// guest kept playing and the page never died.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium, firefox} from 'playwright';
import {PeerServer} from 'peer';

const root = fileURLToPath(new URL('..', import.meta.url));
const WEB_PORT = 39091;
const PEER_PORT = 39092;
const SOAK_MS = Number(process.env.MARMALADE_MEMORY_SOAK_MS || 600000);
const SHAPE = process.env.MARMALADE_MEMORY_SHAPE !== '0';
const FIREFOX = process.env.MARMALADE_MEMORY_FIREFOX !== '0';
// Bounds: retained heap may not sit more than 48 MB above its early heap
// or climb faster than 3 MB a minute over the last two thirds. Uncollected
// and retained heap samples must both stay below 400 MB.
const GROWTH_LIMIT = 48 * 1048576, SLOPE_LIMIT = 3 * 1048576, PEAK_LIMIT = 400 * 1048576;
const dir = mkdtempSync(join(tmpdir(), 'marmalade-soak-'));
const movie = join(dir, 'movie.webm');
const master = join(dir, 'master.webm');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24',
  '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
  '-t', '8', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
  '-b:v', '8M', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '96k', '-y', master],
  {timeout: 180000});
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-stream_loop', '120',
  '-i', master, '-c', 'copy', '-t', String(Math.ceil(SOAK_MS / 1000) + 240), '-y', movie], {timeout: 180000});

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
function shape(rate) {
  execFileSync('sudo', ['-n', 'tc', 'qdisc', 'replace', 'dev', 'lo', 'root', 'handle', '1:', 'prio', 'bands', '3',
    'priomap', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0']);
  execFileSync('sudo', ['-n', 'tc', 'qdisc', 'replace', 'dev', 'lo', 'parent', '1:3', 'handle', '30:', 'netem',
    'limit', '10000', 'delay', '150ms', '10ms', 'loss', '1%', 'rate', rate]);
  execFileSync('sudo', ['-n', 'tc', 'filter', 'add', 'dev', 'lo', 'protocol', 'ip', 'parent', '1:', 'prio', '1',
    'flower', 'ip_proto', 'udp', 'classid', '1:3']);
}
function clearShape() { try { execFileSync('sudo', ['-n', 'tc', 'qdisc', 'del', 'dev', 'lo', 'root'], {stdio: 'ignore'}); } catch {} }
async function routeApp(page, label) {
  await page.route('**/npm/peerjs@*/**', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: peerLib + shim}));
  await page.route('**/mediainfo.js@*', route => route.fulfill({
    status: 200, contentType: 'application/javascript',
    body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
  page.on('pageerror', error => console.log(label, 'PAGEERROR', error.message));
}
const chromeArgs = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'];
async function launchChromium() {
  try { return await chromium.launch({headless: true, channel: 'chrome', args: chromeArgs}); }
  catch { return await chromium.launch({headless: true, args: chromeArgs}); }
}
async function launchFirefox() {
  try { return await firefox.launch({headless: true, firefoxUserPrefs: {'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0}}); }
  catch {
    execFileSync('npx', ['playwright', 'install', '--with-deps', 'firefox'], {stdio: 'inherit', timeout: 300000});
    return firefox.launch({headless: true, firefoxUserPrefs: {'media.autoplay.default': 0, 'media.autoplay.blocking_policy': 0}});
  }
}
const base = 'http://127.0.0.1:' + WEB_PORT + '/';
async function heapOf(page, browser) {
  if (browser.browserType().name() !== 'chromium') return null;
  const cdp = await page.context().newCDPSession(page);
  try {
    const raw = await page.evaluate(() => performance.memory?.usedJSHeapSize ?? null);
    const before = await cdp.send('Runtime.getHeapUsage');
    await cdp.send('HeapProfiler.collectGarbage');
    const after = await cdp.send('Runtime.getHeapUsage');
    assert(Number.isFinite(after.usedSize) && after.usedSize > 0, 'Missing retained heap measurement');
    return {raw: Math.max(raw || 0, before.usedSize, after.usedSize),
      retained: after.usedSize, backing: after.backingStorageSize ?? null};
  } finally {
    await cdp.detach();
  }
}
async function sample(page) {
  return page.evaluate(() => {
    const s = window.MarmaladeAddonBridge.state;
    const media = document.querySelector('#player');
    const cover = document.querySelector('#guestLiveCover');
    const shown = s.bufferShowingLive && cover && !cover.hidden ? cover : media;
    const rb = window.MarmaladeRollingBuffer?.getStatus?.() || {};
    return {t: media.currentTime, h: shown.videoHeight, open: !!s.guestConn?.open, lanes: rb.transferLanes ?? null,
      cacheMB: Math.round((rb.cacheBytes || 0) / 1048576), diskMB: Math.round((rb.diskBytes || 0) / 1048576),
      pendingMB: Math.round((rb.diskPending || 0) / 1048576), hedges: rb.hedges ?? null, tight: !!rb.memoryTight};
  }).catch(() => null);
}
function slope(points) {
  if (points.length < 3) return 0;
  const n = points.length, mx = points.reduce((a, p) => a + p[0], 0) / n, my = points.reduce((a, p) => a + p[1], 0) / n;
  let num = 0, den = 0;
  for (const [x, y] of points) { num += (x - mx) * (y - my); den += (x - mx) ** 2; }
  return den ? num / den : 0;
}
async function runPair(label, hostBrowser, guestBrowser) {
  const hostContext = await hostBrowser.newContext({viewport: {width: 1280, height: 800}});
  const guestContext = await guestBrowser.newContext({viewport: {width: 1280, height: 800}});
  const host = await hostContext.newPage(), guest = await guestContext.newPage();
  let crashed = '';
  host.on('crash', () => { crashed += 'host '; });
  guest.on('crash', () => { crashed += 'guest '; });
  await routeApp(host, label + ' HOST'); await routeApp(guest, label + ' GUEST');
  await host.goto(base, {waitUntil: 'domcontentloaded'});
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(() => !document.querySelector('#playPause').disabled &&
    !document.querySelector('#hostActive').hidden && window.MarmaladeAddonBridge.state.code, null, {timeout: 60000});
  const room = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  await host.evaluate(() => document.querySelector('#player').play());
  await guest.goto(base + '?room=' + room, {waitUntil: 'domcontentloaded'});
  await guest.locator('#guestWelcomeJoin').click({timeout: 30000});
  await guest.waitForFunction(() => window.MarmaladeAddonBridge.state.guestConn?.open, null, {timeout: 60000});
  // Measure the real video presented to the viewer, not a media element's
  // source-relative time (a live MediaStream starts its own clock on handoff).
  // Only successive decoded frame callbacks count; a frozen frame, a stalled
  // player, hidden standby source or a long gap cannot inflate playback time.
  await guest.evaluate(()=>{
    const tracker={seconds:0,frames:0,last:0,sourceSwitches:0,source:null};
    window.__soakPresentation=tracker;
    const armed=new WeakSet();
    const attach=video=>{
      if(!video||armed.has(video)||typeof video.requestVideoFrameCallback!=='function')return;
      armed.add(video);
      const frame=(now,meta)=>{
        const s=window.MarmaladeAddonBridge.state;
        const cover=document.querySelector('#guestLiveCover');
        const shown=s.bufferShowingLive&&cover&&!cover.hidden?cover:document.querySelector('#player');
        if(shown===video&&s.guestConn?.open&&!video.paused&&!video.seeking&&video.videoHeight>0){
          const key=s.source+'|'+String(s.bufferShowingLive)+'|'+video.currentSrc;
          if(tracker.source!==key){if(tracker.source!==null)tracker.sourceSwitches++;tracker.source=key;}
          if(tracker.last>0&&now>tracker.last&&now-tracker.last<=250)tracker.seconds+=(now-tracker.last)/1000;
          tracker.last=now;tracker.frames++;
        }
        video.requestVideoFrameCallback(frame);
      };
      video.requestVideoFrameCallback(frame);
    };
    const discover=()=>{attach(document.querySelector('#player'));attach(document.querySelector('#guestLiveCover'));};
    discover();setInterval(discover,250);
  });
  const started = Date.now();
  const rows = [];
  while (Date.now() - started < SOAK_MS) {
    await new Promise(resolve => setTimeout(resolve, 30000));
    const at = (Date.now() - started) / 60000;
    const [hostHeap, guestHeap] = await Promise.all([heapOf(host,hostBrowser),heapOf(guest,guestBrowser)]);
    const row = {min: at, host: hostHeap?.retained ?? null, guest: guestHeap?.retained ?? null,
      hostRaw: hostHeap?.raw ?? null, guestRaw: guestHeap?.raw ?? null,
      hostBacking: hostHeap?.backing ?? null, guestBacking: guestHeap?.backing ?? null,
      g: await sample(guest)};
    for (const side of ['host','guest']) {
      const raw = row[side+'Raw'];
      if (raw !== null) assert(raw < PEAK_LIMIT, label+' '+side+' raw heap exceeded cap: '+raw);
    }
    if(row.g){
      assert(row.g.cacheMB <= 24, label+' guest memory cache exceeded 24 MB');
      assert(row.g.diskMB <= 256, label+' guest disk cache exceeded 256 MB');
    }
    // Keep the host clock in the log to diagnose unexpected timeline resets.
    row.presentation=await guest.evaluate(()=>({...window.__soakPresentation}));
    row.hostTime=await host.locator('#player').evaluate(v=>v.currentTime);
    rows.push(row);
    const mb = value => value === null ? null : +(value / 1048576).toFixed(1);
    console.log(label, JSON.stringify({min: +row.min.toFixed(2), hostMB: mb(row.host),
      guestMB: mb(row.guest), hostRawMB: mb(row.hostRaw), guestRawMB: mb(row.guestRaw),
      hostBackingMB: mb(row.hostBacking), guestBackingMB: mb(row.guestBacking),
      ...row.g, hostTime:row.hostTime, presentedSeconds:row.presentation.seconds, presentedFrames:row.presentation.frames, sourceSwitches:row.presentation.sourceSwitches}));
  }
  const presentation=await guest.evaluate(()=>({...window.__soakPresentation}));
  const result = {label, room, crashed, guestMoved:presentation.seconds, presentedFrames:presentation.frames, sourceSwitches:presentation.sourceSwitches, wall: (Date.now() - started) / 1000, side: {}};
  for (const side of ['host', 'guest']) {
    const values = rows.map(r => [r.min, r[side]]).filter(p => Number.isFinite(p[1]));
    if (values.length < 4) { result.side[side] = null; continue; }
    const third = Math.max(1, Math.floor(values.length / 3));
    const early = values.slice(0, third).reduce((a, p) => a + p[1], 0) / third;
    const late = values.slice(-third).reduce((a, p) => a + p[1], 0) / third;
    const rawValues = rows.map(r => [r.min,r[side+'Raw']]).filter(p => Number.isFinite(p[1]));
    result.side[side] = {earlyMB: early / 1048576, lateMB: late / 1048576,
      peakMB: Math.max(...rawValues.map(p => p[1])) / 1048576,
      retainedPeakMB: Math.max(...values.map(p => p[1])) / 1048576,
      slopeMBperMin: slope(values.slice(third)) / 1048576,
      rawSlopeMBperMin: slope(rawValues.slice(third)) / 1048576};
  }
  await hostContext.close().catch(() => {}); await guestContext.close().catch(() => {});
  return result;
}
function check(result, needHeap) {
  console.log('SOAK RESULT', JSON.stringify(result));
  assert.equal(result.crashed, '', result.label + ': a page crashed: ' + result.crashed);
  assert(result.presentedFrames>0,result.label+': no actual presented video frames');
  assert(result.guestMoved > result.wall * 0.7, result.label + ': guest only played ' + result.guestMoved.toFixed(0) + ' s of ' + result.wall.toFixed(0));
  for (const side of ['host', 'guest']) {
    const m = result.side[side];
    if (!m) { assert(!needHeap.includes(side), result.label + ' ' + side + ': no heap readings'); continue; }
    assert(m.lateMB - m.earlyMB < GROWTH_LIMIT / 1048576, result.label + ' ' + side + ' heap grew ' + (m.lateMB - m.earlyMB).toFixed(1) + ' MB');
    assert(m.slopeMBperMin < SLOPE_LIMIT / 1048576, result.label + ' ' + side + ' heap trend ' + m.slopeMBperMin + ' MB/min');
    assert(m.peakMB < PEAK_LIMIT / 1048576, result.label + ' ' + side + ' heap peak ' + m.peakMB + ' MB');
  }
}
const web = await startWeb();
const signaling = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
signaling.on('error', () => {});
let chrome = null, fox = null;
try {
  chrome = await launchChromium();
  let shaped = false;
  if (SHAPE) {
    try { shape('6mbit'); shaped = true; } catch (error) { console.log('SLOW LINK shaping unavailable:', error.message); }
  }
  if (shaped) {
    check(await runPair('slow-link chromium', chrome, chrome), ['host', 'guest']);
    clearShape();
  }
  const runs = [runPair('normal chromium', chrome, chrome)];
  if (FIREFOX) { fox = await launchFirefox(); runs.push(runPair('normal firefox-guest', chrome, fox)); }
  const results = await Promise.all(runs);
  check(results[0], ['host', 'guest']);
  if (results[1]) check(results[1], ['host']);
  console.log('PASS memory soak');
} catch (error) {
  console.error('MEMORY SOAK FAILED', error);
  process.exitCode = 1;
} finally {
  clearShape();
  await chrome?.close().catch(() => {});
  await fox?.close().catch(() => {});
  try { signaling.close(); } catch {}
  web.close();
  rmSync(dir, {recursive: true, force: true});
  process.exit(process.exitCode || 0);
}
