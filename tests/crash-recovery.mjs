// A browser that rebuilds a crashed page loads it fresh: no sessionStorage,
// and maybe without the ?host= or ?room= address. The room must come back
// anyway. This crashes the host's renderer, then the guest's, mid-movie,
// with CDP, and opens a fresh page at the bare address each time.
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
const WEB_PORT = 39081;
const PEER_PORT = 39082;
const dir = mkdtempSync(join(tmpdir(), 'marmalade-crash-'));
const movie = join(dir, 'movie.webm');
const master = join(dir, 'master.webm');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=size=1920x1080:rate=24',
  '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000',
  '-t', '8', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
  '-b:v', '4M', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '96k', '-y', master],
  {timeout: 180000});
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-stream_loop', '30',
  '-i', master, '-c', 'copy', '-t', '240', '-y', movie], {timeout: 180000});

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
async function routeApp(page) {
  await page.route('**/npm/peerjs@*/**', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: peerLib + shim}));
  await page.route('**/mediainfo.js@*', route => route.fulfill({
    status: 200, contentType: 'application/javascript',
    body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
  page.on('pageerror', error => console.log('PAGEERROR', error.message));
}
async function launch() {
  const args = ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'];
  try { return await chromium.launch({headless: true, channel: 'chrome', args}); }
  catch { return await chromium.launch({headless: true, args}); }
}
// Kill the renderer the way an out-of-memory crash does.
async function crash(page) {
  const cdp = await page.context().newCDPSession(page);
  const crashed = new Promise(resolve => page.once('crash', resolve));
  cdp.send('Page.crash').catch(() => {});
  await Promise.race([crashed, new Promise(resolve => setTimeout(resolve, 5000))]);
  await page.close().catch(() => {});
}
const picture = page => page.evaluate(() => {
  const s = window.MarmaladeAddonBridge.state;
  const media = document.querySelector('#player');
  const cover = document.querySelector('#guestLiveCover');
  const shown = s.bufferShowingLive && cover && !cover.hidden ? cover : media;
  // On the live picture the frame shown is the host's own; its movie time
  // is the host's last shared position plus the time since it arrived.
  const live = s.source === 'remote';
  const age = s.sharedAt ? (performance.now() - s.sharedAt) / 1000 : 99;
  const shared = Number(s.sharedTime) + (s.hostPlaying ? Math.min(0.8, age) : 0);
  return {time: live ? shared : media.currentTime, live, clockAge: Math.round(age * 10) / 10, paused: media.paused, height: shown.videoHeight,
    playing: !shown.paused && shown.readyState >= 2, source: s.source,
    open: !!s.guestConn?.open, joined: document.querySelector('#joinedCode')?.textContent || '',
    code: s.code, href: location.href};
});
const base = 'http://127.0.0.1:' + WEB_PORT + '/';
const web = await startWeb();
const signaling = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
signaling.on('error', () => {});
const browser = await launch();
try {
  const hostContext = await browser.newContext({viewport: {width: 1280, height: 800}});
  const guestContext = await browser.newContext({viewport: {width: 1280, height: 800}});
  let host = await hostContext.newPage();
  let guest = await guestContext.newPage();
  await routeApp(host); await routeApp(guest);
  await host.goto(base, {waitUntil: 'domcontentloaded'});
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(() => !document.querySelector('#playPause').disabled &&
    !document.querySelector('#hostActive').hidden && window.MarmaladeAddonBridge.state.code, null, {timeout: 45000});
  const room = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
  await host.evaluate(() => document.querySelector('#player').play());
  await guest.goto(base + '?room=' + room, {waitUntil: 'domcontentloaded'});
  await guest.locator('#guestWelcomeJoin').click({timeout: 20000});
  await guest.waitForFunction(() => {
    const media = document.querySelector('#player');
    const cover = document.querySelector('#guestLiveCover');
    const s = window.MarmaladeAddonBridge.state;
    const shown = s.bufferShowingLive && cover && !cover.hidden ? cover : media;
    return s.guestConn?.open && shown.videoHeight >= 1080 && !shown.paused && media.currentTime + (shown === cover ? 99 : 0) > 3;
  }, null, {timeout: 60000});
  await host.waitForTimeout(12000);

  // Host renderer crash.
  const before = await host.evaluate(() => document.querySelector('#player').currentTime);
  await host.waitForTimeout(2200);
  const hostAtCrash = await host.evaluate(() => document.querySelector('#player').currentTime);
  console.log('HOST before crash', before.toFixed(1), 'at crash', hostAtCrash.toFixed(1));
  await crash(host);
  host = await hostContext.newPage();
  await routeApp(host);
  await host.goto(base, {waitUntil: 'domcontentloaded'});
  await host.waitForFunction(code => window.MarmaladeAddonBridge?.state.code === code &&
    window.MarmaladeAddonBridge.state.peer?.open, room, {timeout: 30000});
  // The consolidated resume control: the stage shows "Resume movie" and the
  // player's resume button offers it.
  await host.waitForFunction(() => document.querySelector('#dropZone')?.classList.contains('host-resume-pending'), null, {timeout: 10000});
  const resumeShown = await host.evaluate(() => {
    const button = document.querySelector('#rapidResumeLast');
    return document.querySelector('#dropZone').classList.contains('host-resume-pending') && !!button && !button.hidden && /^Resume /.test(button.textContent.trim());
  });
  assert(resumeShown, 'The restored host room did not offer "Resume movie": ' + JSON.stringify(await host.evaluate(() => ({
    title: document.querySelector('#stageTitle').textContent, button: document.querySelector('#rapidResumeLast')?.hidden,
    role: window.MarmaladeAddonBridge.state.role}))));
  const hostLog = await host.evaluate(() => JSON.parse(localStorage.getItem('marmalade:room-log') || '[]'));
  const recovered = hostLog.find(row => row.reason === 'recovered-from-crash');
  assert(recovered && /Recovered from a browser crash at/.test(recovered.detail), 'Room log missed the crash');
  console.log('HOST LOG', recovered.detail);
  // The automated browser cannot grant a saved file handle; pick the same file.
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(() => !document.querySelector('#playPause').disabled &&
    document.querySelector('#player').currentTime > 1, null, {timeout: 45000});
  const hostRestored = await host.evaluate(() => document.querySelector('#player').currentTime);
  console.log('HOST restored at', hostRestored.toFixed(1), 'room', await host.evaluate(() => window.MarmaladeAddonBridge.state.code));
  assert.equal(await host.evaluate(() => window.MarmaladeAddonBridge.state.code), room, 'Host room code changed');
  assert(Math.abs(hostRestored - hostAtCrash) <= 2.5, 'Host resumed at ' + hostRestored + ' not ' + hostAtCrash);
  assert(new URL(await host.evaluate(() => location.href)).searchParams.get('host') === room, 'Host URL lost ?host=');
  const t0 = Date.now();
  await guest.waitForFunction(() => {
    const s = window.MarmaladeAddonBridge.state;
    return s.guestConn?.open && s.hostPlaying !== false;
  }, null, {timeout: 30000});
  let synced = null;
  for (let i = 0; i < 90; i++) {
    const g = await picture(guest), h = await host.evaluate(() => document.querySelector('#player').currentTime);
    synced = {guest: g, host: h};
    if (g.open && g.playing && g.clockAge < 3 && g.height >= 1080 && Math.abs(g.time - h) <= 2) break;
    await guest.waitForTimeout(500);
  }
  console.log('AFTER HOST CRASH', JSON.stringify(synced), 'in', Date.now() - t0, 'ms');
  assert(synced.guest.open && synced.guest.clockAge < 3, 'Guest did not rejoin the restored host');
  assert(Math.abs(synced.guest.time - synced.host) <= 2, 'Guest is ' + (synced.guest.time - synced.host).toFixed(2) + ' s from the host');
  assert(synced.guest.height >= 1080, 'Guest picture is ' + synced.guest.height + 'p after the host crash');

  // Guest renderer crash; the fresh page has no ?room= at all.
  await guest.waitForTimeout(4000);
  await crash(guest);
  guest = await guestContext.newPage();
  await routeApp(guest);
  const g0 = Date.now();
  await guest.goto(base, {waitUntil: 'domcontentloaded'});
  let after = null;
  for (let i = 0; i < 120; i++) {
    after = await picture(guest).catch(() => null);
    const h = await host.evaluate(() => document.querySelector('#player').currentTime);
    if (after) after.host = h;
    if (after?.open && after.playing && after.clockAge < 3 && after.height >= 1080 && Math.abs(after.time - h) <= 2) break;
    await guest.waitForTimeout(500);
  }
  console.log('AFTER GUEST CRASH', JSON.stringify(after), 'in', Date.now() - g0, 'ms');
  assert(after?.open && after.joined === room, 'Guest did not rejoin room ' + room);
  assert(Math.abs(after.time - after.host) <= 2, 'Guest rejoined ' + (after.time - after.host).toFixed(2) + ' s from the host');
  assert(after.height >= 1080, 'Guest picture is ' + after.height + 'p after its crash');
  const guestLog = await guest.evaluate(() => JSON.parse(localStorage.getItem('marmalade:room-log') || '[]'));
  assert(guestLog.some(row => row.reason === 'recovered-from-crash'), 'Guest Room log missed the crash');
  assert.equal(new URL(after.href).searchParams.get('room'), room, 'Guest URL lacks ?room=');

  // An explicit Leave forgets the room: a fresh page stays out of it.
  await guest.evaluate(() => document.querySelector('#leaveRoom').click());
  await guest.waitForTimeout(500);
  const left = await guest.evaluate(() => localStorage.getItem('marmalade:guest-room-session'));
  assert.equal(left, null, 'Leave did not forget the room');
  console.log('PASS crash recovery', room);
} catch (error) {
  console.error('CRASH RECOVERY FAILED', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  try { signaling.close(); } catch {}
  web.close();
  rmSync(dir, {recursive: true, force: true});
  process.exit(process.exitCode || 0);
}
