// Guest sound starts with the picture.
// Allowed autoplay (no gesture required, the Media Engagement / Allow case):
// an invite link plays unmuted with no click and no Tap-for-sound prompt.
// Strict autoplay (document user activation, Edge-like): the Join click
// unlocks sound, and the prompt still never appears, including after the
// live stream hands off to the original file.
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
const WEB_PORT = 38961;
const PEER_PORT = 38962;
const EDGE_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0';
const dir = mkdtempSync(join(tmpdir(), 'marmalade-audio-'));
const movie = join(dir, 'movie.webm');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
  '-t', '20', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8',
  '-b:v', '1M', '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', '96k', '-y', movie],
  {timeout: 120000});

const peerLib = readFileSync(new URL('../node_modules/peerjs/dist/peerjs.min.js', import.meta.url), 'utf8');
const shim = [
  '(function(){const Actual=window.Peer;',
  'window.Peer=function(idOrOptions,options){',
  "const local={host:'127.0.0.1',port:" + PEER_PORT + ",path:'/',secure:false};",
  "return typeof idOrOptions==='string'",
  '?new Actual(idOrOptions,{...options,...local})',
  ':new Actual({...idOrOptions,...local});};})();'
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

async function launch(policy) {
  const args = ['--no-sandbox', '--autoplay-policy=' + policy];
  try {
    return await chromium.launch({headless: true, args});
  } catch {
    return await chromium.launch({headless: true, channel: 'chrome', args});
  }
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

async function soundState(page) {
  return page.evaluate(() => {
    const state = window.MarmaladeAddonBridge?.state;
    const player = document.querySelector('#player');
    const cover = document.querySelector('#guestLiveCover');
    const button = document.getElementById('guestAudioUnlock');
    const visible = cover && !cover.hidden ? cover : player;
    return {
      policy: navigator.getAutoplayPolicy?.('mediaelement') || 'missing',
      source: state?.source || '',
      paused: !visible || visible.paused,
      muted: !player || player.muted,
      coverMuted: !!(cover && !cover.hidden && cover.muted),
      volume: player ? player.volume : 0,
      audio: state?.guestAudioContext?.state || 'missing',
      prompt: !!window.__soundPrompt || !!(button && !button.hidden),
      gesture: !!state?.guestJoinGesture,
      granted: !!state?.guestAudibleGranted,
      playing: !!(visible && !visible.paused && visible.readyState >= 2)
    };
  });
}

async function watchSound(page, label) {
  const started = Date.now();
  let sawPlayback = false;
  let handedOff = false;
  let last = null;
  while (Date.now() - started < 70000) {
    last = await soundState(page);
    if (last.prompt) assert.fail(label + ' showed Tap for sound: ' + JSON.stringify(last));
    if (last.playing) {
      sawPlayback = true;
      assert.equal(last.muted, false, label + ' video muted: ' + JSON.stringify(last));
      assert.equal(last.coverMuted, false, label + ' live cover muted: ' + JSON.stringify(last));
      assert.equal(last.paused, false, label + ' video paused: ' + JSON.stringify(last));
      assert(last.volume > 0, label + ' volume is 0: ' + JSON.stringify(last));
      assert.equal(last.audio, 'running', label + ' AudioContext: ' + JSON.stringify(last));
      if (last.source === 'buffered-guest') {
        handedOff = true;
        break;
      }
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  assert(sawPlayback, label + ' never started playback: ' + JSON.stringify(last));
  assert(handedOff, label + ' never handed off to the file: ' + JSON.stringify(last));
  const after = await soundState(page);
  assert.equal(after.prompt, false, label + ' prompt after handoff');
  assert.equal(after.muted, false, label + ' muted after handoff');
  assert.equal(after.paused, false, label + ' paused after handoff');
  assert(after.volume > 0, label + ' volume after handoff');
  assert.equal(after.audio, 'running', label + ' AudioContext after handoff');
  assert.equal(after.source, 'buffered-guest', label + ' source after handoff');
  console.log('PASS', label, JSON.stringify(after));
}

async function scenario(policy, clickJoin) {
  const browser = await launch(policy);
  try {
    const context = await browser.newContext({userAgent: EDGE_UA});
    await context.addInitScript(() => {
      window.__soundPrompt = false;
      const mark = () => {
        const button = document.getElementById('guestAudioUnlock');
        if (button && !button.hidden) window.__soundPrompt = true;
      };
      const arm = () => {
        if (!document.documentElement) return;
        new MutationObserver(mark).observe(document.documentElement, {
          subtree: true, childList: true, attributes: true, attributeFilter: ['hidden', 'class', 'style']
        });
        setInterval(mark, 200);
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arm, {once: true});
      else arm();
    });
    const host = await context.newPage();
    const guest = await context.newPage();
    await routeApp(host);
    await routeApp(guest);
    host.on('pageerror', error => console.error('HOST', error.message));
    guest.on('pageerror', error => console.error('GUEST', error.message));
    await host.goto('http://127.0.0.1:' + WEB_PORT + '/');
    await host.locator('#fileInput').setInputFiles(movie);
    await host.waitForFunction(() => !document.querySelector('#playPause').disabled &&
      !document.querySelector('#hostActive').hidden, null, {timeout: 30000});
    const room = await host.evaluate(() => window.MarmaladeAddonBridge.state.code);
    await host.locator('#playPause').click({force: true});
    await guest.goto('http://127.0.0.1:' + WEB_PORT + '/?room=' + room);
    const policyName = await guest.evaluate(() => navigator.getAutoplayPolicy?.('mediaelement') || 'missing');
    console.log(policy, 'getAutoplayPolicy', policyName);
    if (clickJoin) {
      await guest.locator('#stageRetryJoin').waitFor({state: 'visible', timeout: 15000});
      const before = await guest.evaluate(() => ({
        open: !!window.MarmaladeAddonBridge.state.guestConn?.open,
        source: window.MarmaladeAddonBridge.state.source || ''
      }));
      assert.equal(before.open, false, 'strict invite connected before the Join click');
      assert.equal(before.source, '', 'strict invite started video before the Join click');
      await guest.locator('#stageRetryJoin').click();
    } else {
      await guest.waitForFunction(() => {
        const state = window.MarmaladeAddonBridge.state;
        return state.connecting || state.guestConn?.open || state.source;
      }, null, {timeout: 10000});
      assert.equal(await guest.locator('#stageRetryJoin').isVisible(), false,
        'allowed autoplay asked for a Join click');
    }
    await watchSound(guest, clickJoin ? 'strict Join click' : 'allowed autoplay');
    await context.close();
  } finally {
    await browser.close();
  }
}

const web = await startWeb();
const signaling = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
try {
  await scenario('no-user-gesture-required', false);
  await scenario('document-user-activation-required', true);
  console.log('PASS guest join audio');
} catch (error) {
  console.error('GUEST AUDIO FAILED', error);
  process.exitCode = 1;
} finally {
  try { signaling.close?.(); } catch {}
  web.close();
  rmSync(dir, {recursive: true, force: true});
  process.exit(process.exitCode || 0);
}
