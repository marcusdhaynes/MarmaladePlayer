// The host room id is permanent for the session. Signaling loss, a reload,
// a frozen tab, and an unavailable-id from PeerJS must not mint a new code
// or restart the page. A long soak also checks that memory stays bounded.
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
const WEB_PORT = 39011;
const PEER_PORT = 39012;
const SOAK_MS = Number(process.env.MARMALADE_SOAK_MS || 1200000);
const HIDDEN_MS = Number(process.env.MARMALADE_HIDDEN_MS || 300000);
const SIGNAL_MS = Number(process.env.MARMALADE_SIGNAL_MS || 120000);
const dir = mkdtempSync(join(tmpdir(), 'marmalade-stable-'));
const movie = process.env.MARMALADE_REAL_MOVIE || join(dir, 'movie.webm');
if (!process.env.MARMALADE_REAL_MOVIE) {
  const master = join(dir, 'master.webm');
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24',
    '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
    '-t', '8', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
    '-b:v', '1M', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '64k', '-y', master],
    {timeout: 120000});
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-stream_loop', '40',
    '-i', master, '-c', 'copy', '-y', movie], {timeout: 120000});
}

const peerLib = readFileSync(new URL('../node_modules/peerjs/dist/peerjs.min.js', import.meta.url), 'utf8');
const shim = [
  '(function(){const Actual=window.Peer;',
  'window.Peer=function(idOrOptions,options){',
  "const local={host:'127.0.0.1',port:" + PEER_PORT + ",path:'/',secure:false};",
  'const args=typeof idOrOptions==="string"?[idOrOptions,{...options,...local}]:[{...idOrOptions,...local}];',
  'const peer=new Actual(...args);',
  'const denyUntil=window.__denyHostIdUntil||0;',
  'if(Date.now()<denyUntil){setTimeout(()=>peer.emit("error",{type:"unavailable-id"}),30);}',
  'return peer;};})();'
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

async function heap(page) {
  return page.evaluate(() => performance.memory?.usedJSHeapSize || 0);
}

function openSignaling() {
  const server = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
  server.on('error', () => {});
  return server;
}
function closeSignaling(server) {
  if (!server) return Promise.resolve();
  return new Promise(resolve => {
    const done = () => resolve();
    try { server.close(done); } catch { resolve(); }
    setTimeout(done, 500);
  });
}
const web = await startWeb();
let signaling = openSignaling();
const browser = await launch();
try {
  const host = await browser.newPage();
  const guest = await browser.newPage();
  let hostNavigations = 0;
  for (const page of [host, guest]) {
    await page.route('**/npm/peerjs@*/**', route => route.fulfill({
      status: 200, contentType: 'application/javascript', body: peerLib + shim}));
    await page.route('**/mediainfo.js@*', route => route.fulfill({
      status: 200, contentType: 'application/javascript',
      body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
  }
  await host.goto('http://127.0.0.1:' + WEB_PORT + '/');
  host.on('framenavigated', frame => { if (frame === host.mainFrame()) hostNavigations++; });
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(() => !document.querySelector('#playPause').disabled &&
    !document.querySelector('#hostActive').hidden, null, {timeout: 45000});
  await host.locator('#playPause').click({force: true});
  const room = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  const urlHasHost = await host.evaluate(() => new URL(location.href).searchParams.get('host'));
  assert.equal(urlHasHost, room, 'Host URL must carry the room id');
  await guest.goto('http://127.0.0.1:' + WEB_PORT + '/?room=' + room);
  await guest.locator('#guestWelcomeJoin').click();
  await guest.waitForFunction(() => {
    const state = window.MarmaladeAddonBridge.state;
    const video = document.querySelector('#player');
    return state.source === 'buffered-guest' && video && !video.paused && video.currentTime > 0.4;
  }, null, {timeout: 60000});

  await closeSignaling(signaling);
  signaling = null;
  await host.evaluate(() => {
    const peer = window.MarmaladeAddonBridge.state.peer;
    try { peer.disconnect(); } catch {}
  });
  const signalStarted = Date.now();
  let guestMoved = 0;
  let guestAt = await guest.evaluate(() => document.querySelector('#player').currentTime);
  while (Date.now() - signalStarted < SIGNAL_MS) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    const now = await guest.evaluate(() => document.querySelector('#player').currentTime);
    guestMoved += Math.max(0, now - guestAt);
    guestAt = now;
    assert.equal(await host.evaluate(() => window.MarmaladeAddonBridge.state.code), room);
  }
  signaling = openSignaling();
  assert(guestMoved > Math.min(5, SIGNAL_MS / 1000 * 0.3), 'Guest playback stopped while signaling was down: ' + guestMoved);
  console.log('SIGNAL OUTAGE guest advanced', guestMoved.toFixed(2));

  await host.evaluate(() => { window.__denyHostIdUntil = Date.now() + 4000; });
  await host.evaluate(() => {
    const state = window.MarmaladeAddonBridge.state;
    try { state.peer.destroy(); } catch {}
  });
  await host.waitForTimeout(5000);
  assert.equal(await host.evaluate(() => window.MarmaladeAddonBridge.state.code), room, 'unavailable-id minted a new room');

  const beforeOwnReload = hostNavigations;
  await host.reload({waitUntil: 'domcontentloaded'});
  await host.waitForFunction(code => window.MarmaladeAddonBridge.state.code === code, room, {timeout: 20000});
  await host.waitForTimeout(300);
  const afterOwnReload = hostNavigations;
  assert(afterOwnReload > beforeOwnReload, 'The test reload did not navigate');
  const log = await host.evaluate(() => JSON.parse(localStorage.getItem('marmalade:room-log') || '[]'));
  assert(log.some(row => row.reason === 'load'), 'Room log missed the reload');
  assert(log.every(row => !row.newId || row.newId === row.oldId || row.reason === 'create' || row.newId === room),
    'Room log recorded a different id');
  console.log('RELOAD kept', room, 'log entries', log.length);

  const hiddenFor = HIDDEN_MS;
  const cdp = await host.context().newCDPSession(host);
  try { await cdp.send('Page.setWebLifecycleState', {state: 'frozen'}); } catch {}
  await new Promise(resolve => setTimeout(resolve, hiddenFor));
  try { await cdp.send('Page.setWebLifecycleState', {state: 'active'}); } catch {}
  assert.equal(await host.evaluate(() => window.MarmaladeAddonBridge.state.code), room);
  assert.equal(hostNavigations, afterOwnReload, 'Host reloaded itself: ' + hostNavigations);

  const early = await heap(host);
  const remain = Math.max(0, SOAK_MS - (Date.now() - signalStarted));
  if (remain) await new Promise(resolve => setTimeout(resolve, remain));
  const late = await heap(host);
  console.log('HEAP', early, late, 'delta', late - early);
  if (early && late) assert(late - early < 80 * 1024 * 1024, 'Host heap grew during the soak');
  console.log('PASS host room stability', room);
} catch (error) {
  console.error('ROOM STABILITY FAILED', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  await closeSignaling(signaling);
  web.close();
  if (!process.env.MARMALADE_REAL_MOVIE) rmSync(dir, {recursive: true, force: true});
  process.exit(process.exitCode || 0);
}
