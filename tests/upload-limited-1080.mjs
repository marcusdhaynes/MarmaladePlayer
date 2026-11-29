// A 3 Mbps, 300 ms, 2% loss uplink cannot carry a 7 Mbps 1080p file in real
// time. The room buffers the deficit first, then plays the original picture
// with the host. Direct and local TURN are both shaped on localhost.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync, spawn} from 'node:child_process';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {PeerServer} from 'peer';

const root = fileURLToPath(new URL('..', import.meta.url));
const WEB_PORT = 39081;
const PEER_PORT = 39082;
const TURN_PORT = 3478;
const dir = mkdtempSync(join(tmpdir(), 'marmalade-uplink-'));
const movie = process.env.MARMALADE_REAL_MOVIE || join(dir, 'movie.webm');
const metrics = {};

if (!process.env.MARMALADE_REAL_MOVIE) {
  const master = join(dir, 'master.webm');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', '8', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
    '-b:v', '7M', '-minrate', '6M', '-maxrate', '8M', '-g', '48', '-pix_fmt', 'yuv420p',
    '-c:a', 'libopus', '-b:a', '96k', '-y', master], {timeout: 180000});
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-stream_loop', '90',
    '-i', master, '-c', 'copy', '-t', '720', '-y', movie], {timeout: 180000});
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

function shape() {
  execFileSync('sudo', ['-n', 'tc', 'qdisc', 'replace', 'dev', 'lo', 'root', 'handle', '1:', 'prio', 'bands', '3',
    'priomap', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0', '0']);
  execFileSync('sudo', ['-n', 'tc', 'qdisc', 'replace', 'dev', 'lo', 'parent', '1:1', 'handle', '10:', 'netem',
    'delay', '150ms', '10ms', 'loss', '2%', 'rate', '3mbit']);
  execFileSync('sudo', ['-n', 'tc', 'filter', 'replace', 'dev', 'lo', 'protocol', 'ip', 'parent', '1:0', 'prio', '1',
    'u32', 'match', 'ip', 'protocol', '17', '0xff', 'flowid', '1:1']);
}
function clearShape() {
  try { execFileSync('sudo', ['-n', 'tc', 'qdisc', 'del', 'dev', 'lo', 'root']); } catch {}
}
function startTurn() {
  const child = spawn('turnserver', ['-n', '--listening-ip=127.0.0.1', '--listening-port=' + TURN_PORT,
    '--lt-cred-mech', '--user=marmalade:testpass', '--realm=marmalade.test', '--no-cli', '--no-tls', '--no-dtls',
    '--fingerprint', '--allow-loopback-peers', '--log-file=stdout'], {stdio: 'ignore'});
  return child;
}

function startWeb() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/peerjs.min.js') {
      res.writeHead(200, {'content-type': 'application/javascript', 'cache-control': 'no-store'});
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

async function launch() {
  const args = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream'];
  try { return await chromium.launch({headless: true, channel: 'chrome', args}); }
  catch { return await chromium.launch({headless: true, args}); }
}

async function openPair(browser, relay) {
  const context = await browser.newContext({viewport: {width: 1280, height: 800}});
  const host = await context.newPage();
  const guest = await context.newPage();
  const init = useRelay => {
    sessionStorage.clear();
    localStorage.removeItem('marmalade:watch-progress:v1');
    if (!useRelay) return;
    sessionStorage.setItem('marmalade:turn-relay-url', 'turn:127.0.0.1:' + 3478);
    sessionStorage.setItem('marmalade:turn-relay-user', 'marmalade');
    sessionStorage.setItem('marmalade:turn-relay-password', 'testpass');
    sessionStorage.setItem('marmalade:turn-force-relay', 'true');
  };
  await host.addInitScript(init, relay);
  await guest.addInitScript(init, relay);
  host.on('pageerror', error => console.log('HOST', error.message));
  guest.on('pageerror', error => console.log('GUEST', error.message));
  for (const page of [host, guest]) {
    await page.route('**/npm/peerjs@*/**', route => route.fulfill({
      status: 200, contentType: 'application/javascript', body: peerLib + shim}));
    await page.route('**/mediainfo.js@*', route => route.fulfill({
      status: 200, contentType: 'application/javascript',
      body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
  }
  await host.goto('http://127.0.0.1:' + WEB_PORT + '/', {waitUntil: 'domcontentloaded'});
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(() => !document.querySelector('#playPause').disabled &&
    window.MarmaladeAddonBridge.state.code, null, {timeout: 45000});
  const code = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  await host.evaluate(() => document.querySelector('#player').play());
  await guest.goto('http://127.0.0.1:' + WEB_PORT + '/?room=' + code, {waitUntil: 'domcontentloaded'});
  const join = guest.locator('#guestWelcomeJoin');
  await join.waitFor({state: 'visible', timeout: 20000});
  await join.click();
  await guest.waitForFunction(() => window.MarmaladeAddonBridge.state.guestConn?.open, null, {timeout: 30000});
  return {context, host, guest};
}

async function sample(page) {
  return page.evaluate(() => {
    const video = document.querySelector('#player');
    const state = window.MarmaladeAddonBridge.state;
    const cover = document.querySelector('#guestLiveCover');
    const note = document.querySelector('#smoothBuffer');
    const paths = window.__filePaths || [];
    return {
      source: state.source, height: video.videoHeight || 0, time: video.currentTime,
      paused: video.paused, hidden: video.style.visibility === 'hidden',
      live: !!(cover && !cover.hidden), sharpening: !!state.sharpening, hold: !!state.smoothHold,
      note: note && !note.hidden ? note.textContent : '',
      paths
    };
  });
}

async function watchProfile(browser, relay, label) {
  const room = await openPair(browser, relay);
  const started = Date.now();
  let countdown = '';
  let countdownAt = 0;
  await room.guest.waitForFunction(() => {
    const note = document.querySelector('#smoothBuffer');
    return note && !note.hidden && /Buffering for smooth 1080p/.test(note.textContent);
  }, null, {timeout: 90000});
  countdown = await room.guest.locator('#smoothBuffer').innerText();
  countdownAt = Date.now() - started;
  const hostNote = await room.host.locator('#smoothBuffer').innerText().catch(() => '');
  await room.guest.waitForFunction(() => {
    const video = document.querySelector('#player');
    const state = window.MarmaladeAddonBridge.state;
    return state.source === 'buffered-guest' && video.videoHeight >= 1080 && !video.paused &&
      !state.smoothHold && video.style.visibility !== 'hidden';
  }, null, {timeout: 1500000});
  const readyMs = Date.now() - started;
  const paths = await room.guest.evaluate(() => window.MarmaladeRollingBuffer.filePaths());
  let blur = 0, stalls = 0, sharp = 0, samples = 0, lastTime = -1, stallMark = 0;
  let drift = 0;
  const until = Date.now() + 40000;
  while (Date.now() < until) {
    const guest = await sample(room.guest);
    const hostTime = await room.host.evaluate(() => document.querySelector('#player').currentTime);
    samples++;
    const blurry = guest.live || guest.sharpening || (guest.height > 0 && guest.height < 1080) ||
      (guest.source === 'buffered-guest' && guest.height < 1080);
    if (blurry) blur++;
    if (guest.height >= 1080 && guest.source === 'buffered-guest' && !guest.live && !guest.sharpening) sharp++;
    if (guest.time > lastTime + 0.2) { lastTime = guest.time; stallMark = Date.now(); }
    else if (!guest.paused && stallMark && Date.now() - stallMark > 2000) {
      stalls++; stallMark = Date.now();
    }
    drift = Math.max(drift, Math.abs(hostTime - guest.time));
    await room.guest.waitForTimeout(500);
  }
  const readout = await room.guest.evaluate(() => {
    document.querySelector('#settingsBtn')?.click();
    document.querySelector('#settingsTabParty')?.click();
    const advanced = document.querySelector('#settingsAdvanced');
    if (advanced) advanced.open = true;
    for (const details of document.querySelectorAll('details')) {
      if ((details.querySelector('summary')?.textContent || '').includes('Room log')) details.open = true;
    }
    return document.querySelector('#roomLinkReadout')?.textContent || '';
  });
  await room.context.close();
  const result = {label, countdown, hostNote, countdownAt, readyMs, blur, stalls, samples,
    sharpPct: samples ? 100 * sharp / samples : 0, drift, paths, readout};
  console.log('UPLINK', JSON.stringify(result));
  assert.match(countdown, /Buffering for smooth 1080p/);
  assert.match(hostNote, /Buffering for smooth 1080p/);
  assert.equal(blur, 0, label + ' blur frames ' + blur);
  assert.ok(stalls <= 1, label + ' stalls ' + stalls);
  assert.ok(result.sharpPct > 98, label + ' 1080p share ' + result.sharpPct);
  assert.ok(drift < 0.5, label + ' drift ' + drift);
  assert.ok(paths.length >= 4 && paths.length <= 8, label + ' channels ' + paths.length);
  const typesWanted = relay ? 'relay' : 'host';
  assert.ok(paths.every(item => item.type === typesWanted), label + ' paths ' + JSON.stringify(paths));
  metrics[label] = result;
}

let browser, web, peer, turn;
try {
  shape();
  turn = startTurn();
  web = await startWeb();
  peer = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
  browser = await launch();
  await watchProfile(browser, false, 'direct-3mbps');
  await watchProfile(browser, true, 'turn-3mbps');
  console.log('PASS upload-limited 1080p', JSON.stringify(metrics));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  clearShape();
  try { turn?.kill(); } catch {}
  try { web?.closeAllConnections?.(); web?.close(); } catch {}
  try { if (typeof peer?.close === 'function') peer.close(); } catch {}
  await Promise.race([browser?.close(), new Promise(resolve => setTimeout(resolve, 3000))]);
  if (!process.env.MARMALADE_REAL_MOVIE) rmSync(dir, {recursive: true, force: true});
  setTimeout(() => process.exit(process.exitCode || 0), 200).unref();
}
