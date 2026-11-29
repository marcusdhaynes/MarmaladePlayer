// Several minutes of a real host and guest, including the default original-file
// buffer, on a direct path and through the public TURN relay. Short clips hide
// the freeze that shows up once the first few seconds of buffer run out.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync, mkdtempSync, rmSync, statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, extname, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {PeerServer} from 'peer';

const root = fileURLToPath(new URL('..', import.meta.url));
const WEB_PORT = 38891, PEER_PORT = 38892;
const SAMPLE_MS = Number(process.env.MARMALADE_LONG_MS || 90000);
const CLIP_S = Number(process.env.MARMALADE_CLIP_S || 150);
const dir = mkdtempSync(join(tmpdir(), 'marmalade-long-'));
const video = join(dir, 'feature.webm');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
  '-t', String(CLIP_S), '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1',
  '-b:v', '4M', '-maxrate', '5M', '-bufsize', '8M', '-g', '48', '-pix_fmt', 'yuv420p',
  '-c:a', 'libopus', '-b:a', '96k', '-y', video], {timeout: 180000});
const bytes = readFileSync(video);
console.log('Encoded feature bytes', bytes.length, 'about', (bytes.length * 8 / CLIP_S / 1e6).toFixed(2), 'Mbps');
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

function summarize(name, rows) {
  let stall = 0, stalls = 0, worst = 0, backward = 0, worstBack = 0;
  const origin = rows[0]?.t || 0;
  let prev = rows[0];
  for (const row of rows.slice(1)) {
    if (row.t - origin < 2000) { prev = row; continue; }
    const wall = (row.t - prev.t) / 1000;
    const moved = row.time - prev.time;
    if (row.cover !== prev.cover || Math.abs(moved) > 3) {
      if (stall >= .5) { stalls++; worst = Math.max(worst, stall); }
      stall = 0; prev = row; continue;
    }
    if (moved < -1) { backward++; worstBack = Math.min(worstBack, moved); }
    if (moved < Math.min(.08, wall * .3)) stall += wall;
    else { if (stall >= .5) { stalls++; worst = Math.max(worst, stall); } stall = 0; }
    prev = row;
  }
  if (stall >= .5) { stalls++; worst = Math.max(worst, stall); }
  const heights = {};
  for (const row of rows) heights[row.h] = (heights[row.h] || 0) + 1;
  const bitrates = rows.map(row => row.bitrate).filter(v => v > 0);
  const bitrate = bitrates.length ? bitrates.reduce((a, b) => a + b, 0) / bitrates.length : 0;
  const last = rows.at(-1);
  const advanced = last.time - rows[0].time;
  const seconds = (last.t - rows[0].t) / 1000;
  const coverSeconds = rows.filter(row => row.cover).length * (seconds / rows.length);
  const summary = {
    name, seconds: Number(seconds.toFixed(1)), advanced: Number(advanced.toFixed(2)),
    stalls, worstStall: Number(worst.toFixed(2)), backward, worstBack: Number(worstBack.toFixed(2)),
    heights, endHeight: last.h, endWidth: last.w,
    bitrate: Math.round(bitrate), coverSeconds: Number(coverSeconds.toFixed(1)),
    route: last.route, source: last.source, paused: last.paused
  };
  console.log('LONG PLAYBACK', JSON.stringify(summary));
  return summary;
}

async function watch(page, ms) {
  return page.evaluate(async duration => {
    const rows = [];
    const started = performance.now();
    let statsAt = 0, prevBytes = 0, prevStats = started, bitrate = 0, route = [];
    while (performance.now() - started < duration) {
      const state = window.MarmaladeAddonBridge.state;
      const cover = document.querySelector('#guestLiveCover');
      const player = document.querySelector('#player');
      const visible = cover && !cover.hidden && cover.readyState >= 2 ? cover : player;
      const now = performance.now();
      if (now - statsAt > 4000) {
        statsAt = now;
        const pc = state.guestCall?.peerConnection;
        if (pc?.getStats) {
          const stats = await pc.getStats();
          const inbound = [...stats.values()].find(x => x.type === 'inbound-rtp' && (x.kind === 'video' || x.mediaType === 'video'));
          const pair = [...stats.values()].find(x => x.type === 'candidate-pair' && x.state === 'succeeded' && (x.nominated || x.selected));
          if (pair) {
            const local = stats.get(pair.localCandidateId), remote = stats.get(pair.remoteCandidateId);
            route = [local?.candidateType, remote?.candidateType];
          }
          if (inbound) {
            const dt = (now - prevStats) / 1000;
            if (prevBytes && dt > 0) bitrate = Math.max(0, inbound.bytesReceived - prevBytes) * 8 / dt;
            prevBytes = inbound.bytesReceived || 0;
            prevStats = now;
          }
        }
      }
      rows.push({
        t: now, time: visible.currentTime || 0, paused: !!visible.paused,
        w: visible.videoWidth || 0, h: visible.videoHeight || 0,
        cover: !!(cover && !cover.hidden), source: state.source || '',
        bitrate, route
      });
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    return rows;
  }, ms);
}

async function runPath(browser, relay, ms) {
  const host = await browser.newPage();
  const guest = await browser.newPage();
  if (relay) {
    const force = () => sessionStorage.setItem('marmalade:turn-force-relay', 'true');
    await host.addInitScript(force);
    await guest.addInitScript(force);
  }
  for (const page of [host, guest]) {
    await page.route('**/npm/peerjs@*/**', route => route.fulfill({
      status: 200, contentType: 'application/javascript', body: peerLib + shim}));
    await page.route('**/mediainfo.js@*', route => route.fulfill({
      status: 200, contentType: 'application/javascript',
      body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
    page.on('pageerror', error => console.error(relay ? 'TURN' : 'DIRECT', error.message));
    page.on('console', msg => { if (msg.type() === 'error') console.log(relay ? 'TURN' : 'DIRECT', msg.text()); });
    page.on('response', response => { if (response.status() === 404) console.log(relay ? 'TURN' : 'DIRECT', '404', response.url()); });
  }
  try {
    await host.goto('http://127.0.0.1:' + WEB_PORT + '/');
    await host.locator('#fileInput').setInputFiles(video);
    await host.waitForFunction(() => !document.querySelector('#playPause').disabled && !document.querySelector('#hostActive').hidden, null, {timeout: 25000});
    await host.locator('#playPause').click({force: true});
    const invite = await host.locator('#inviteLink').inputValue();
    await guest.goto(invite);
    await guest.waitForFunction(() => {
      const video = document.querySelector('#player');
      const state = window.MarmaladeAddonBridge?.state;
      return state && (state.source === 'remote' || state.source === 'buffered-guest') && video.videoWidth > 0 && !video.paused;
    }, null, {timeout: 40000});
    await guest.waitForTimeout(1500);
    const rows = await watch(guest, ms);
    console.log(relay ? 'TURN' : 'DIRECT', 'buffer', JSON.stringify(await guest.evaluate(() => ({
      source: window.MarmaladeAddonBridge.state.source,
      allow: window.MarmaladeAddonBridge.state.allowOriginalBuffer,
      waiting: window.MarmaladeAddonBridge.state.waitingForBuffer,
      cover: window.MarmaladeAddonBridge.state.bufferShowingLive,
      rolling: window.MarmaladeRollingBuffer?.getStatus?.() || null,
      hint: document.querySelector('#qualityHint')?.textContent || ''
    }))));
    const summary = summarize(relay ? 'turn' : 'direct', rows);
    assert(summary.advanced > summary.seconds * .7, 'Playback did not keep moving: ' + JSON.stringify(summary));
    assert(summary.worstStall < 1, 'Picture froze: ' + JSON.stringify(summary));
    assert.equal(summary.backward, 0, 'Picture jumped backward: ' + JSON.stringify(summary));
    assert.equal(summary.paused, false, 'Playback ended paused');
    if (!relay) {
      assert(summary.endHeight >= 720, 'Direct picture was below 720p: ' + JSON.stringify(summary));
      assert(summary.bitrate >= 2500000, 'Direct picture was under-bitrated: ' + JSON.stringify(summary));
      assert.deepEqual(summary.route, ['host', 'host']);
    } else {
      assert(summary.route.includes('relay'), 'Forced relay was not selected: ' + JSON.stringify(summary));
      const pixels = Math.max(1, summary.endWidth * summary.endHeight);
      const bpp = summary.bitrate / (pixels * 24);
      summary.bitsPerPixel = Number(bpp.toFixed(4));
      console.log('TURN picture budget', JSON.stringify({height: summary.endHeight, mbps: (summary.bitrate / 1e6).toFixed(2), bpp: summary.bitsPerPixel}));
      assert(summary.endHeight >= 360, 'Relay picture collapsed: ' + JSON.stringify(summary));
      assert(bpp >= .035 || summary.endHeight >= 720, 'Relay kept a large blocky picture: ' + JSON.stringify(summary));
    }
    return summary;
  } finally {
    await Promise.allSettled([guest.close(), host.close()]);
  }
}

const web = await startWeb();
const signaling = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
const browser = await chromium.launch({headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required']});
try {
  const only = process.env.MARMALADE_LONG_PATH || 'both';
  const direct = only === 'turn' ? null : await runPath(browser, false, Math.min(SAMPLE_MS, 40000));
  const turn = only === 'direct' ? null : await runPath(browser, true, SAMPLE_MS);
  console.log('PASS long host and guest playback', JSON.stringify({direct, turn}));
} catch (error) {
  console.error('LONG PLAYBACK FAILED', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  try { signaling.close?.(); } catch {}
  web.close();
  rmSync(dir, {recursive: true, force: true});
  process.exit(process.exitCode || 0);
}
