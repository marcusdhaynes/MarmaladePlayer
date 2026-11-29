// The open page must not reload or navigate itself while idle, in a room,
// after an uncaught error, or when an update is available.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync, statSync} from 'node:fs';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = 39031;
const types = {'.html': 'text/html;charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.webp': 'image/webp', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json'};
const stub = `
window.__peers=[];
window.Peer=class Peer{
  constructor(){
    this.open=false; this.destroyed=false; this.disconnected=false; this.handlers={};
    window.__peers.push(this);
    setTimeout(()=>{ this.open=true; this.emit('open'); }, 20);
  }
  on(name,fn){ (this.handlers[name]||(this.handlers[name]=[])).push(fn); return this; }
  emit(name,arg){ for(const fn of this.handlers[name]||[]) fn(arg); }
  reconnect(){ this.disconnected=false; if(!this.destroyed)this.open=true; }
  destroy(){ if(this.destroyed)return; this.destroyed=true; this.open=false; this.emit('close'); }
};`;

function start() {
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
  return new Promise(resolve => server.listen(port, '127.0.0.1', () => resolve(server)));
}

const web = await start();
const browser = await chromium.launch({headless: true, args: ['--no-sandbox']});
try {
  const page = await browser.newPage();
  let frames = 0;
  const urls = [];
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) { frames++; urls.push(frame.url()); }
  });
  await page.addInitScript(() => {
    const key = 'marmalade:nav-probe';
    let calls = [];
    try { calls = JSON.parse(sessionStorage.getItem(key) || '[]'); } catch { calls = []; }
    const note = (name) => {
      calls.push(name);
      try { sessionStorage.setItem(key, JSON.stringify(calls)); } catch {}
    };
    const wrap = (name) => {
      const original = Location.prototype[name];
      Location.prototype[name] = function(...args) {
        note(name);
        return original.apply(this, args);
      };
    };
    wrap('reload'); wrap('assign'); wrap('replace');
    const href = Object.getOwnPropertyDescriptor(Location.prototype, 'href');
    if (href && href.set) {
      Object.defineProperty(Location.prototype, 'href', {
        configurable: true, enumerable: href.enumerable, get: href.get,
        set(value) { note('href'); return href.set.call(this, value); }
      });
    }
    window.__programmaticNavigations = calls;
  });
  await page.route('**/peerjs@*/**', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: stub}));
  await page.route('**/mediainfo.js@*', route => route.fulfill({
    status: 200, contentType: 'application/javascript',
    body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
  await page.goto('http://127.0.0.1:' + port + '/', {waitUntil: 'domcontentloaded'});
  const opened = frames;
  await page.waitForFunction(() => document.getElementById('stageTitle')?.textContent === 'Choose a movie.');
  await page.waitForTimeout(1200);
  assert.equal(frames, opened, 'Idle landing navigated');
  assert.deepEqual(await page.evaluate(() => window.__programmaticNavigations), []);

  await page.evaluate(() => {
    setTimeout(() => { throw new Error('idle boom'); }, 0);
    Promise.reject(new Error('idle rejection'));
  });
  await page.waitForFunction(() => {
    const raw = localStorage.getItem('marmalade:last-error') || '';
    return raw.includes('idle rejection') || raw.includes('idle boom');
  });
  assert.equal(await page.locator('#stageTitle').textContent(), 'Choose a movie.');
  assert.equal(frames, opened, 'An uncaught error reloaded the page');
  assert.deepEqual(await page.evaluate(() => window.__programmaticNavigations), []);

  await page.evaluate(() => window.MuseUpdates.applyUpdate({web: true, version: 'next', tag: 'next', notes: 'newer'}));
  await page.waitForFunction(() => (document.getElementById('toast')?.textContent || '').includes('next time you open'));
  assert.equal(frames, opened, 'The update checker reloaded the page');
  assert.deepEqual(await page.evaluate(() => window.__programmaticNavigations), []);

  await page.evaluate(() => navigator.serviceWorker?.dispatchEvent(new Event('controllerchange')));
  await page.waitForTimeout(200);
  assert.equal(frames, opened, 'A service worker controller change reloaded the page');

  await page.evaluate(() => document.getElementById('createRoom').click());
  await page.waitForFunction(() => window.MarmaladeAddonBridge.state.code && window.MarmaladeAddonBridge.state.peer);
  const room = await page.evaluate(() => window.MarmaladeAddonBridge.state.code);
  await page.evaluate(() => {
    const peer = window.MarmaladeAddonBridge.state.peer;
    peer.emit('error', {type: 'unavailable-id'});
    peer.emit('disconnected');
    peer.emit('error', {type: 'network'});
    peer.emit('error', {type: 'socket-closed'});
  });
  await page.waitForTimeout(800);
  assert.equal(await page.evaluate(() => window.MarmaladeAddonBridge.state.code), room, 'A signaling error changed the room');
  assert.equal(await page.evaluate(() => document.getElementById('stageTitle').textContent), 'Choose a movie.');
  const navType = await page.evaluate(() => performance.getEntriesByType('navigation')[0]?.type || '');
  const calls = await page.evaluate(() => window.__programmaticNavigations);
  assert.equal(navType, 'navigate', 'Signaling changed the navigation type to ' + navType + ' urls ' + urls.join(' | '));
  assert.deepEqual(calls, [], 'Programmatic navigation during signaling: ' + JSON.stringify(calls) + ' urls ' + urls.join(' | '));
  assert.equal(new URL(page.url()).pathname, '/', 'Signaling left the app');
  console.log('PASS no programmatic navigation', room);
} catch (error) {
  console.error('NO SELF NAVIGATION FAILED', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  web.close();
  process.exit(process.exitCode || 0);
}
