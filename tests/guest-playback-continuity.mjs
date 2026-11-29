// Real host and guest browsers. Measures the live picture the guest actually
// displays: frame order, stalls, resolution and bitrate, on a direct path and
// with TURN forced. A frame-index badge is painted into the movie so a jump
// back to an earlier image is visible even when media timestamps keep rising.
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
const WEB_PORT = 38861, PEER_PORT = 38862;
const dir = mkdtempSync(join(tmpdir(), 'marmalade-continuity-'));
const video = join(dir, 'continuity.webm');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24',
  '-f', 'lavfi', '-i', 'color=c=black:s=96x96:r=24',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
  '-filter_complex', "[1:v]format=rgb24,geq=r='mod(N\\,32)*8':g='floor(N/32)*16':b=160[idx];[0:v][idx]overlay=16:16:shortest=1[v]",
  '-map', '[v]', '-map', '2:a', '-t', '18',
  '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '5', '-crf', '12', '-b:v', '4M', '-g', '48',
  '-c:a', 'libopus', '-b:a', '64k', '-y', video], {timeout: 90000});
const bytes = readFileSync(video);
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
    const url = new URL(req.url, 'http://127.0.0.1');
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

function frameIndex(pixel) {
  if (!pixel || pixel[2] < 120) return null;
  return Math.round(pixel[1] / 16) * 32 + Math.round(pixel[0] / 8);
}

async function watch(page, ms) {
  return page.evaluate(async duration => {
    const video = document.querySelector('#player');
    const pc = window.MarmaladeAddonBridge.state.guestCall?.peerConnection;
    const before = pc ? await pc.getStats() : null;
    const inboundBefore = before ? [...before.values()].find(x => x.type === 'inbound-rtp' && (x.kind === 'video' || x.mediaType === 'video')) : null;
    const read = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 8; canvas.height = 8;
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      ctx.drawImage(video, 48, 48, 32, 32, 0, 0, 8, 8);
      return Array.from(ctx.getImageData(4, 4, 1, 1).data);
    };
    const samples = [];
    const started = performance.now();
    await new Promise(resolve => {
      const take = (now, metadata) => {
        const guard = document.querySelector('#guestPictureGuard');
        samples.push({
          now, mediaTime: Number(metadata?.mediaTime),
          clock: video.currentTime, pixel: read(),
          width: video.videoWidth, height: video.videoHeight,
          guard: !!(guard && !guard.hidden), paused: video.paused
        });
        if (performance.now() - started < duration) video.requestVideoFrameCallback(take);
        else resolve();
      };
      video.requestVideoFrameCallback(take);
    });
    const afterStats = pc ? await pc.getStats() : null;
    const inboundAfter = afterStats ? [...afterStats.values()].find(x => x.type === 'inbound-rtp' && (x.kind === 'video' || x.mediaType === 'video')) : null;
    const pair = afterStats ? [...afterStats.values()].find(x => x.type === 'candidate-pair' && x.state === 'succeeded' && (x.nominated || x.selected)) : null;
    const local = pair ? afterStats.get(pair.localCandidateId) : null;
    const remote = pair ? afterStats.get(pair.remoteCandidateId) : null;
    const seconds = Math.max(.001, (samples.at(-1).now - samples[0].now) / 1000);
    const bytes = inboundAfter && inboundBefore ? Math.max(0, (inboundAfter.bytesReceived || 0) - (inboundBefore.bytesReceived || 0)) : 0;
    return {
      samples, seconds, bitrate: bytes * 8 / seconds,
      route: [local?.candidateType, remote?.candidateType],
      framesDecoded: inboundAfter?.framesDecoded ?? null,
      limitation: null
    };
  }, ms);
}

function summarize(name, watched) {
  const rows = watched.samples.map(sample => ({...sample, index: frameIndex(sample.pixel)}))
    .filter(sample => sample.index !== null);
  const backward = [];
  const stalls = [];
  let last = null;
  for (const row of rows) {
    if (last) {
      const wall = (row.now - last.now) / 1000;
      if (Number.isFinite(row.mediaTime) && Number.isFinite(last.mediaTime) && row.mediaTime < last.mediaTime - .08)
        backward.push({media: row.mediaTime - last.mediaTime, wall});
      if (row.index + 2 < last.index) backward.push({frame: row.index - last.index, wall});
      if (wall > .5) stalls.push(wall);
    }
    last = row;
  }
  const heights = [...new Set(rows.map(row => row.height))];
  const fps = rows.length / watched.seconds;
  const pixels = rows[0] ? rows[0].width * rows[0].height : 0;
  const bpp = pixels && fps ? watched.bitrate / (pixels * fps) : 0;
  const summary = {
    name, fps: Number(fps.toFixed(2)), frames: rows.length, seconds: Number(watched.seconds.toFixed(2)),
    backward: backward.length, backwardWorst: backward.reduce((worst, item) => Math.min(worst, item.frame ?? item.media ?? 0), 0),
    stalls: stalls.length, stallWorst: stalls.reduce((worst, gap) => Math.max(worst, gap), 0),
    heights, minHeight: rows.reduce((min, row) => Math.min(min, row.height), Infinity),
    bitrate: Math.round(watched.bitrate), bitsPerPixel: Number(bpp.toFixed(4)),
    guardFrames: rows.filter(row => row.guard).length, route: watched.route, paused: rows.some(row => row.paused)
  };
  console.log('PLAYBACK CONTINUITY', JSON.stringify(summary));
  return summary;
}

async function runPath(browser, relay) {
  const host = await browser.newPage();
  const guest = await browser.newPage();
  if (relay) {
    const force = () => sessionStorage.setItem('marmalade:turn-force-relay', 'true');
    await host.addInitScript(force);
    await guest.addInitScript(force);
  }
  await host.route('**/npm/peerjs@*/**', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: peerLib + shim}));
  await guest.route('**/npm/peerjs@*/**', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: peerLib + shim}));
  for (const page of [host, guest]) {
    page.on('pageerror', error => console.error(relay ? 'TURN' : 'DIRECT', 'page error', error.message));
    await page.route('**/mediainfo.js@*', route => route.fulfill({
      status: 200, contentType: 'application/javascript',
      body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
  }
  try {
    await host.goto('http://127.0.0.1:' + WEB_PORT + '/', {waitUntil: 'domcontentloaded'});
    await host.locator('#allowOriginalBuffer').evaluate(el => { el.checked = false; el.dispatchEvent(new Event('change', {bubbles: true})); });
    await host.locator('#fileInput').setInputFiles({name: 'continuity.webm', mimeType: 'video/webm', buffer: bytes});
    await host.waitForFunction(() => !document.querySelector('#hostActive').hidden && !document.querySelector('#playPause').disabled, null, {timeout: 20000});
    await host.locator('#playPause').click({force: true});
    const invite = await host.locator('#inviteLink').inputValue();
    await guest.goto(invite, {waitUntil: 'domcontentloaded'});
    await guest.locator('#guestWelcomeJoin').click();
    await guest.waitForFunction(() => {
      const state = window.MarmaladeAddonBridge?.state;
      const video = document.querySelector('#player');
      return state?.source === 'remote' && !video.paused && video.videoWidth >= 640 && video.readyState >= 2;
    }, null, {timeout: 30000});
    await guest.waitForTimeout(1200);
    const watched = await watch(guest, 8000);
    const summary = summarize(relay ? 'turn' : 'direct', watched);
    assert.equal(summary.backward, 0, 'Guest picture moved backward: ' + JSON.stringify(summary));
    assert.equal(summary.guardFrames, 0, 'A previous still covered the live picture: ' + JSON.stringify(summary));
    assert.equal(summary.paused, false, 'Guest playback paused during the sample');
    if (!relay) {
      assert(summary.fps >= 18, 'Direct playback stuttered: ' + JSON.stringify(summary));
      assert.equal(summary.stalls, 0, 'Direct playback stalled: ' + JSON.stringify(summary));
      assert(summary.minHeight >= 720, 'Direct playback was not 720p: ' + JSON.stringify(summary));
      assert(summary.bitsPerPixel >= .03, 'Direct picture was starved of bits: ' + JSON.stringify(summary));
      assert.deepEqual(summary.route, ['host', 'host']);
    } else {
      assert(summary.route.includes('relay'), 'Forced TURN did not select a relay: ' + JSON.stringify(summary));
      assert(summary.fps >= 12, 'Relay playback stuttered: ' + JSON.stringify(summary));
      assert(summary.stallWorst < 1.2, 'Relay playback froze: ' + JSON.stringify(summary));
      assert(summary.heights.length <= 2, 'Relay resolution flickered: ' + JSON.stringify(summary));
      assert(summary.bitsPerPixel >= .03 || summary.minHeight <= 540,
        'Relay kept a large picture without enough bits: ' + JSON.stringify(summary));
      assert(summary.minHeight >= 144, 'Relay picture collapsed: ' + JSON.stringify(summary));
    }
    return summary;
  } finally {
    await guest.close();
    await host.close();
  }
}

async function clockStability(browser) {
  const page = await browser.newPage();
  await page.route('**/npm/peerjs@*/**', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: peerLib + shim}));
  await page.route('**/mediainfo.js@*', route => route.fulfill({
    status: 200, contentType: 'application/javascript',
    body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
  try {
    await page.goto('http://127.0.0.1:' + WEB_PORT + '/', {waitUntil: 'domcontentloaded'});
    await page.locator('#allowOriginalBuffer').evaluate(el => { el.checked = false; el.dispatchEvent(new Event('change', {bubbles: true})); });
    await page.locator('#fileInput').setInputFiles({name: 'continuity.webm', mimeType: 'video/webm', buffer: bytes});
    await page.waitForFunction(() => document.querySelector('#player').readyState >= 2 && Number.isFinite(document.querySelector('#player').duration), null, {timeout: 20000});
    const result = await page.evaluate(async () => {
      const {state, media} = window.MarmaladeAddonBridge;
      media.pause();
      media.currentTime = 3.2;
      await new Promise(resolve => media.addEventListener('seeked', resolve, {once: true}));
      state.role = 'guest';
      state.bufferedMode = true;
      state.source = 'buffered-guest';
      state.hostPlaying = true;
      state.sharedDuration = media.duration;
      state.observedRtt = 80;
      state.localLastSync = state.hostSyncVersion;
      let seeks = 0, backwardSeeks = 0;
      media.addEventListener('seeked', () => {
        seeks++;
        if (media.currentTime + .3 < beforeSeek) backwardSeeks++;
      });
      let beforeSeek = media.currentTime;
      media.addEventListener('seeking', () => { beforeSeek = media.currentTime; });
      const origin = performance.now();
      const times = [];
      const guards = [];
      // 5.1 sits between the 4s and 6s keyframes. Seeking there used to land
      // on 4s, leave a gap above 0.48s, and seek again on the next clock tick.
      for (let i = 0; i < 25; i++) {
        const elapsed = (performance.now() - origin) / 1000;
        state.sharedTime = 5.1 + elapsed;
        state.sharedAt = performance.now();
        await window.MarmaladeAddonBridge.syncSeekablePlayback(i === 0);
        await new Promise(resolve => setTimeout(resolve, 200));
        const guard = document.querySelector('#guestPictureGuard');
        times.push(media.currentTime);
        guards.push(!!(guard && !guard.hidden));
      }
      let backward = 0, worst = 0;
      for (let i = 1; i < times.length; i++) {
        const delta = times[i] - times[i - 1];
        if (delta < -.15) { backward++; worst = Math.min(worst, delta); }
      }
      return {times: times.map(t => Number(t.toFixed(3))), backward, worst: Number(worst.toFixed(3)),
        advanced: Number((times.at(-1) - times[0]).toFixed(3)), seeks, backwardSeeks,
        guardSamples: guards.filter(Boolean).length, rate: media.playbackRate};
    });
    console.log('CLOCK STABILITY', JSON.stringify(result));
    assert.equal(result.backward, 0, 'Clock correction snapped to an earlier frame: ' + JSON.stringify(result));
    assert(result.seeks <= 2, 'Clock correction kept seeking: ' + JSON.stringify(result));
    assert(result.advanced > 2, 'Playback did not keep moving while the clock caught up: ' + JSON.stringify(result));
    assert(result.guardSamples <= 1, 'A previous still kept covering playback: ' + JSON.stringify(result));
    return result;
  } finally { await page.close(); }
}

const web = await startWeb();
const signaling = PeerServer({port: PEER_PORT, host: '127.0.0.1', path: '/'});
const browser = await chromium.launch({headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required']});
try {
  const direct = await runPath(browser, false);
  const turn = await runPath(browser, true);
  const clock = await clockStability(browser);
  console.log('PASS guest playback continuity', JSON.stringify({direct, turn, clock}));
} catch (error) {
  console.error('GUEST PLAYBACK CONTINUITY FAILED', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  try { signaling.close?.(); } catch {}
  web.close();
  rmSync(dir, {recursive: true, force: true});
  process.exit(process.exitCode || 0);
}
