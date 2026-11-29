// Host and guest open the static app, join through the real PeerJS cloud, and
// exchange a room ping. A second pair forces TURN so a direct route cannot be
// used. This is the published app, not a mocked signaling shim.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync, statSync} from 'node:fs';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm'
};

function startServer() {
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = normalize(join(root, pathname));
    if (file !== root && !file.startsWith(root.endsWith(sep) ? root : root + sep)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if (!statSync(file).isFile()) throw new Error('not a file');
      res.writeHead(200, {
        'content-type': types[extname(file)] || 'application/octet-stream',
        'cache-control': 'no-store'
      });
      res.end(readFileSync(file));
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function diagnostics(page) {
  return page.evaluate(() => ({
    connection: document.querySelector('#connectionText')?.textContent,
    stage: document.querySelector('#stageTitle')?.textContent,
    role: window.MarmaladeAddonBridge?.state.role,
    code: window.MarmaladeAddonBridge?.state.code,
    connecting: window.MarmaladeAddonBridge?.state.connecting,
    peerOpen: !!window.MarmaladeAddonBridge?.state.peer?.open,
    guestOpen: !!window.MarmaladeAddonBridge?.state.guestConn?.open,
    ice: window.MarmaladeAddonBridge?.state.peer?.options?.config?.iceServers,
    policy: window.MarmaladeAddonBridge?.state.peer?.options?.config?.iceTransportPolicy,
    join: window.MarmaladeJoinDiagnostics?.()
  })).catch(error => ({unavailable: String(error)}));
}

async function openHost(page, origin) {
  const started = Date.now();
  await page.goto(origin, {waitUntil: 'domcontentloaded'});
  await page.waitForFunction(() => typeof Peer === 'function', null, {timeout: 20000});
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsTabParty').click();
  await page.locator('#rapidCreateRoom').click();
  try {
    await page.waitForFunction(() => document.querySelector('#connectionText')?.textContent === 'Room is ready', null, {timeout: 35000});
  } catch (error) {
    console.error('Host did not become ready', JSON.stringify(await diagnostics(page)));
    throw error;
  }
  const invite = await page.locator('#inviteLink').inputValue();
  const code = new URL(invite).searchParams.get('room');
  assert.match(code || '', /^[A-Z2-9]{12}$/, 'Host must publish a 12-character room code');
  const urls = await page.evaluate(() => {
    const servers = window.MarmaladeAddonBridge.state.peer?.options?.config?.iceServers || [];
    return servers.flatMap(server => Array.isArray(server.urls) ? server.urls : [server.urls]);
  });
  assert.equal(urls.some(url => String(url).includes('turn.peerjs.com')), false, 'Dead PeerJS TURN servers must not be configured: ' + urls.join(' '));
  assert.equal(urls.some(url => String(url).includes('turn.evan-brass.net')), true, 'A working public relay must be configured after it answers: ' + urls.join(' '));
  console.log('Host ready in', Date.now() - started, 'ms', code);
  return {invite, code, started};
}

async function expectWatching(page, label) {
  try {
    await page.waitForFunction(() => document.querySelector('#connectionText')?.textContent === 'Watching with host', null, {timeout: 35000});
  } catch (error) {
    console.error(label, JSON.stringify(await diagnostics(page)));
    throw error;
  }
}

async function exchangePing(guest) {
  await guest.evaluate(() => {
    const conn = window.MarmaladeAddonBridge.state.guestConn;
    conn.send({type: 'ping', at: performance.now()});
  });
  await guest.waitForFunction(() => /\d+\s+MS RTT/.test(document.querySelector('#networkLabel')?.textContent || ''), null, {timeout: 10000});
  const rtt = await guest.locator('#networkLabel').textContent();
  const hostSawGuest = await guest.evaluate(() => window.MarmaladeAddonBridge.state.guestConn?.open);
  assert.equal(hostSawGuest, true);
  return rtt;
}

async function selectedRoute(guest) {
  return guest.evaluate(async () => {
    const pc = window.MarmaladeAddonBridge.state.guestConn?.peerConnection;
    if (!pc?.getStats) return null;
    const stats = await pc.getStats();
    const transport = [...stats.values()].find(item => item.type === 'transport' && item.selectedCandidatePairId);
    const pair = transport
      ? stats.get(transport.selectedCandidatePairId)
      : [...stats.values()].find(item => item.type === 'candidate-pair' && item.nominated && item.state === 'succeeded');
    return {
      local: stats.get(pair?.localCandidateId)?.candidateType || null,
      remote: stats.get(pair?.remoteCandidateId)?.candidateType || null
    };
  });
}

const server = await startServer();
const origin = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({headless: true, args: ['--no-sandbox']});
const errors = [];
try {
  const hostContext = await browser.newContext();
  const linkContext = await browser.newContext();
  const codeContext = await browser.newContext();
  const host = await hostContext.newPage();
  const linkGuest = await linkContext.newPage();
  const codeGuest = await codeContext.newPage();
  for (const page of [host, linkGuest, codeGuest]) page.on('pageerror', error => errors.push(String(error)));
  const room = await openHost(host, origin);
  assert.equal(new URL(room.invite).origin, new URL(origin).origin, 'Invitation must stay on this app origin');

  const linkStarted = Date.now();
  await linkGuest.goto(room.invite, {waitUntil: 'domcontentloaded'});
  await linkGuest.locator('#guestWelcomeJoin').click();
  await expectWatching(linkGuest, 'Invitation link');
  assert.equal(await linkGuest.locator('#guestWelcome').isVisible(), false, 'Join removes the welcome card');
  const linkRtt = await exchangePing(linkGuest);
  const hostGuests = await host.evaluate(() => [...window.MarmaladeAddonBridge.state.connections.values()].filter(entry => entry.conn?.open).length);
  assert.equal(hostGuests >= 1, true, 'Host must see the guest data connection');
  console.log('PASS invitation link connected and exchanged data in', Date.now() - linkStarted, 'ms', linkRtt);

  const codeStarted = Date.now();
  await codeGuest.goto(origin, {waitUntil: 'domcontentloaded'});
  await codeGuest.locator('#settingsBtn').click();
  await codeGuest.locator('#settingsTabParty').click();
  await codeGuest.locator('#rapidRoleGuest').click();
  await codeGuest.locator('#rapidJoinCode').fill(room.code);
  await codeGuest.locator('#rapidJoinNow').click();
  await codeGuest.locator('#guestWelcomeJoin').click();
  await expectWatching(codeGuest, 'Room code');
  const codeRtt = await exchangePing(codeGuest);
  console.log('PASS room code connected and exchanged data in', Date.now() - codeStarted, 'ms', codeRtt);
  await Promise.all([hostContext.close(), linkContext.close(), codeContext.close()]);

  const relayHostContext = await browser.newContext();
  const relayGuestContext = await browser.newContext();
  await relayHostContext.addInitScript(() => sessionStorage.setItem('marmalade:turn-force-relay', 'true'));
  await relayGuestContext.addInitScript(() => sessionStorage.setItem('marmalade:turn-force-relay', 'true'));
  const relayHost = await relayHostContext.newPage();
  const relayGuest = await relayGuestContext.newPage();
  for (const page of [relayHost, relayGuest]) page.on('pageerror', error => errors.push(String(error)));
  const relayRoom = await openHost(relayHost, origin);
  const policy = await relayHost.evaluate(() => window.MarmaladeAddonBridge.state.peer.options.config.iceTransportPolicy);
  assert.equal(policy, 'relay', 'Forced relay must be used only after a relay address exists');
  const relayStarted = Date.now();
  await relayGuest.goto(relayRoom.invite, {waitUntil: 'domcontentloaded'});
  await relayGuest.locator('#guestWelcomeJoin').click();
  await expectWatching(relayGuest, 'Forced relay invitation');
  const relayRtt = await exchangePing(relayGuest);
  let route = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    route = await selectedRoute(relayGuest);
    if (route?.local === 'relay' && route?.remote === 'relay') break;
    await relayGuest.waitForTimeout(400);
  }
  assert.deepEqual(route, {local: 'relay', remote: 'relay'}, 'Forced relay must carry the room on TURN candidates');
  console.log('PASS relay fallback connected and exchanged data in', Date.now() - relayStarted, 'ms', relayRtt, JSON.stringify(route));
  await Promise.all([relayHostContext.close(), relayGuestContext.close()]);

  // The production failure forced relay on the guest only. The host stays on
  // direct-or-relay, and the guest can still reach it through TURN.
  const mixedHostContext = await browser.newContext();
  const mixedGuestContext = await browser.newContext();
  await mixedGuestContext.addInitScript(() => sessionStorage.setItem('marmalade:turn-force-relay', 'true'));
  const mixedHost = await mixedHostContext.newPage();
  const mixedGuest = await mixedGuestContext.newPage();
  for (const page of [mixedHost, mixedGuest]) page.on('pageerror', error => errors.push(String(error)));
  const mixedRoom = await openHost(mixedHost, origin);
  const mixedStarted = Date.now();
  await mixedGuest.goto(mixedRoom.invite, {waitUntil: 'domcontentloaded'});
  await mixedGuest.locator('#guestWelcomeJoin').click();
  await expectWatching(mixedGuest, 'Guest-only relay invitation');
  const mixedRtt = await exchangePing(mixedGuest);
  let mixedRoute = null;
  for (let attempt = 0; attempt < 10; attempt++) {
    mixedRoute = await selectedRoute(mixedGuest);
    if (mixedRoute?.local === 'relay') break;
    await mixedGuest.waitForTimeout(400);
  }
  assert.equal(mixedRoute?.local, 'relay', 'A guest that cannot use a direct route must send through TURN: ' + JSON.stringify(mixedRoute));
  console.log('PASS guest-only relay connected and exchanged data in', Date.now() - mixedStarted, 'ms', mixedRtt, JSON.stringify(mixedRoute));
  await Promise.all([mixedHostContext.close(), mixedGuestContext.close()]);
  assert.deepEqual(errors, [], 'Unexpected page errors: ' + errors.join('\n'));
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
