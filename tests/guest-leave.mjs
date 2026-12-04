// Guest leave paths and a role swap after a movie.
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
const WEB_PORT = 39101;
const PEER_PORT = 39102;
const dir = mkdtempSync(join(tmpdir(), 'marmalade-leave-'));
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

// After a movie, a guest who leaves on purpose must land on the start page
// and be able to host. Only a crash may bring the saved room back.
const base = 'http://127.0.0.1:' + WEB_PORT + '/';
const view = page => page.evaluate(() => {
  const s = window.MarmaladeAddonBridge.state;
  return {role: s.role, open: !!s.guestConn?.open, connecting: !!s.connecting, source: s.source || '',
    code: s.code || '', peerOpen: !!s.peer?.open, joinActive: !document.querySelector('#joinActive').hidden, href: location.href,
    saved: localStorage.getItem('marmalade:guest-room-session'),
    title: document.querySelector('#stageTitle')?.textContent || ''};
});
async function startHost(page, file) {
  await page.goto(base, {waitUntil: 'domcontentloaded'});
  await page.locator('#fileInput').setInputFiles(file);
  await page.waitForFunction(() => !document.querySelector('#playPause').disabled &&
    !document.querySelector('#hostActive').hidden && window.MarmaladeAddonBridge.state.code, null, {timeout: 45000});
  await page.evaluate(() => document.querySelector('#player').play());
  return page.evaluate(() => window.MarmaladeAddonBridge.state.code);
}
async function joinAsGuest(page, room) {
  await page.goto(base + '?room=' + room, {waitUntil: 'domcontentloaded'});
  const join = page.locator('#guestWelcomeJoin');
  await join.waitFor({state: 'visible', timeout: 20000}).then(() => join.click()).catch(() => {});
  await page.waitForFunction(() => {
    const s = window.MarmaladeAddonBridge.state;
    const media = document.querySelector('#player');
    const cover = document.querySelector('#guestLiveCover');
    const shown = s.bufferShowingLive && cover && !cover.hidden ? cover : media;
    return s.guestConn?.open && shown.videoHeight > 0 && !shown.paused;
  }, null, {timeout: 60000});
}
// Wait long enough for any rejoin, recovery timer or watchdog to fire.
async function staysOnStart(page, label, ms = 12000) {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await view(page);
    assert(!v.open && !v.connecting && v.role === 'host' && v.source !== 'remote' && v.source !== 'buffered-guest',
      label + ': reconnected to the old room ' + JSON.stringify(v));
    await page.waitForTimeout(1000);
  }
  assert.equal(v.saved, null, label + ': saved guest room was kept');
  assert(!new URL(v.href).searchParams.get('room'), label + ': address still has ?room=');
  console.log('PASS', label, JSON.stringify({role: v.role, title: v.title}));
}
const web = await startWeb();
const signaling = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
signaling.on('error', () => {});
const browser = await launch();
try {
  const hostContext = await browser.newContext({viewport: {width: 1280, height: 800}});
  const guestContext = await browser.newContext({viewport: {width: 1280, height: 800}});
  const host = await hostContext.newPage();
  let guest = await guestContext.newPage();
  await routeApp(host); await routeApp(guest);
  const room = await startHost(host, movie);

  const leaves = [
    ['Leave room in Settings', () => guest.evaluate(() => document.querySelector('#rapidLeaveRoom').click())],
    ['Host in Settings', () => guest.evaluate(() => document.querySelector('#rapidRoleHost').click())],
    ['Hold to stop', async () => {
      await guest.evaluate(() => document.querySelector('#playPause').dispatchEvent(
        new PointerEvent('pointerdown', {bubbles: true, button: 0, isPrimary: true, pointerId: 7})));
      await guest.waitForTimeout(900);
      await guest.evaluate(() => document.querySelector('#playPause').dispatchEvent(
        new PointerEvent('pointerup', {bubbles: true, button: 0, isPrimary: true, pointerId: 7})));
    }],
    ['Logo', () => Promise.all([guest.waitForEvent('load'), guest.evaluate(() => document.querySelector('a.identity').click())])],
  ];
  for (const [label, act] of leaves) {
    await joinAsGuest(guest, room);
    if (label.startsWith('Leave room in Settings'))
    {
      // The Settings controls refresh while the panel is open, as a guest sees them.
      await guest.evaluate(() => { if (document.querySelector('#settingsPanel').hidden) document.querySelector('#settingsBtn').click(); });
      assert(await guest.waitForFunction(() => !document.querySelector('#rapidLeaveRoom').disabled, null, {timeout: 5000}).then(() => true, () => false),
        'Leave room is not available to the guest');
    }
    await act();
    if(label==='Host in Settings'){
      // Host now deliberately creates a NEW room; connecting as its host is
      // not reconnection to the old guest room. Require a distinct ready room.
      await guest.waitForFunction(old=>{const s=window.MarmaladeAddonBridge.state;return s.role==='host'&&s.peer?.open&&s.code&&s.code!==old&&!s.connecting;},room,{timeout:35000});
      const newCode=(await view(guest)).code;
      assert.match(newCode,/^[A-Z2-9]{12}$/);
      assert.notEqual(newCode,room);
      const deadline=Date.now()+12000;
      while(Date.now()<deadline){
        const v=await view(guest),url=new URL(v.href);
        assert(v.role==='host'&&v.peerOpen&&!v.open&&!v.connecting&&v.code===newCode&&v.source!=='remote'&&v.source!=='buffered-guest',label+': old guest connection or new host instability '+JSON.stringify(v));
        assert.equal(v.saved,null,label+': old guest session retained');
        assert.equal(url.searchParams.get('room'),null,label+': old guest URL retained');
        assert.notEqual(url.searchParams.get('host'),room,label+': old room reused');
        await guest.waitForTimeout(1000);
      }
      console.log('PASS Host in Settings creates independent room',room,'->',newCode);
      await guest.evaluate(()=>document.querySelector('#rapidLeaveRoom').click());
      await staysOnStart(guest,'Leave newly created host room');
    }else await staysOnStart(guest, label);
  }

  // Within the rejoin window a fresh visit rejoins a host that is still there.
  await joinAsGuest(guest, room);
  await guest.goto(base, {waitUntil: 'domcontentloaded'});
  await guest.waitForFunction(code => window.MarmaladeAddonBridge.state.guestConn?.open &&
    document.querySelector('#joinedCode').textContent === code, room, {timeout: 30000});
  console.log('PASS fresh visit inside the window rejoined', room);

  // Past the window (set to 3 s here) a fresh visit lands on the start page.
  await guest.evaluate(() => localStorage.setItem('marmalade:guest-rejoin-minutes', '0.05'));
  await guest.goto('about:blank');
  await guest.waitForTimeout(4500);
  await guest.goto(base, {waitUntil: 'domcontentloaded'});
  await staysOnStart(guest, 'Fresh visit past a 3 s window');
  await guest.evaluate(() => localStorage.removeItem('marmalade:guest-rejoin-minutes'));
  await guest.reload({waitUntil: 'domcontentloaded'});
  assert.equal(await guest.evaluate(() => document.querySelector('#rapidRejoinMinutes').value), '60', 'Default window is not 60 minutes');

  // The host closes the room; a fresh visit inside the window finds nobody.
  await joinAsGuest(guest, room);
  await host.close();
  let lostAt = Date.now();
  await guest.goto(base, {waitUntil: 'domcontentloaded'});
  await guest.waitForFunction(() => {
    const s = window.MarmaladeAddonBridge.state;
    return s.role === 'host' && !s.guestConn && !s.connecting && !localStorage.getItem('marmalade:guest-room-session');
  }, null, {timeout: 60000});
  console.log('Host gone, fresh visit: start page after', Date.now() - lostAt, 'ms');
  await staysOnStart(guest, 'Host left, fresh visit');

  // The host closes the room while the guest's page stays open.
  const host2 = await hostContext.newPage();
  await routeApp(host2);
  const room2 = await startHost(host2, movie);
  await joinAsGuest(guest, room2);
  await host2.close();
  lostAt = Date.now();
  await guest.waitForFunction(() => {
    const s = window.MarmaladeAddonBridge.state;
    return s.role === 'host' && !s.guestConn && !s.connecting && !localStorage.getItem('marmalade:guest-room-session');
  }, null, {timeout: 240000});
  console.log('Host gone, open page: start page after', Date.now() - lostAt, 'ms');
  await staysOnStart(guest, 'Host left, open page');
  await guest.reload({waitUntil: 'domcontentloaded'});
  await staysOnStart(guest, 'Host left, reload');

  // 6. Role swap: the old guest hosts a new movie; the old host joins it.
  const newRoom = await startHost(guest, movie);
  assert.notEqual(newRoom, room, 'The new room reused the old guest room code');
  const oldHost = await hostContext.newPage();
  await routeApp(oldHost);
  await joinAsGuest(oldHost, newRoom);
  const swapped = await oldHost.evaluate(() => {
    const s = window.MarmaladeAddonBridge.state;
    const media = document.querySelector('#player');
    const cover = document.querySelector('#guestLiveCover');
    const shown = s.bufferShowingLive && cover && !cover.hidden ? cover : media;
    return {height: shown.videoHeight, joined: document.querySelector('#joinedCode').textContent};
  });
  assert.equal(swapped.joined, newRoom);
  assert(swapped.height > 0, 'The old host got no picture in the new room');
  console.log('PASS role swap', room, '->', newRoom, JSON.stringify(swapped));
  // The host's room code has no expiry: age every saved record by two days
  // and reload; the same code comes back.
  await guest.evaluate(() => {
    const old = Date.now() - 2 * 24 * 60 * 60 * 1000;
    for (const store of [localStorage, sessionStorage]) {
      for (const key of ['marmalade:host-room-session', 'marmalade:host-room-id']) {
        const raw = JSON.parse(store.getItem(key) || 'null');
        if (raw) store.setItem(key, JSON.stringify({...raw, savedAt: old, seenAt: old}));
      }
    }
  });
  await guest.reload({waitUntil: 'domcontentloaded'});
  await guest.waitForFunction(code => window.MarmaladeAddonBridge?.state.code === code, newRoom, {timeout: 20000});
  console.log('PASS host code kept after records aged two days', newRoom);
  console.log('PASS guest leave');
} catch (error) {
  console.error('GUEST LEAVE FAILED', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  try { signaling.close(); } catch {}
  web.close();
  rmSync(dir, {recursive: true, force: true});
  process.exit(process.exitCode || 0);
}
