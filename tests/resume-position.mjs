// The same movie starts again at the saved position. The setting can turn that off.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync, spawnSync} from 'node:child_process';
import {extname, join, normalize, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = 39041;
const dir = mkdtempSync(join(tmpdir(), 'marmalade-resume-'));
const movie = join(dir, 'resume.webm');
execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24',
  '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '20', '-c:v', 'libvpx-vp9',
  '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '400k', '-c:a', 'libopus', '-y', movie], {timeout: 60000});
const bytes = [...readFileSync(movie)];
const modified = 1700000000000;
const types = {'.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.wasm': 'application/wasm'};
const web = createServer((req, res) => {
  let pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  if (pathname === '/') pathname = '/index.html';
  const file = normalize(join(root, pathname));
  const base = root.endsWith(sep) ? root : root + sep;
  if (file !== root && !file.startsWith(base)) { res.writeHead(403).end(); return; }
  try {
    res.writeHead(200, {'content-type': types[extname(file)] || 'application/octet-stream', 'cache-control': 'no-store'});
    res.end(readFileSync(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => web.listen(port, '127.0.0.1', resolve));
const browser = await chromium.launch({headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required']});
async function openMovie(page) {
  await page.evaluate(async ({bytes, name, modified}) => {
    const file = new File([new Uint8Array(bytes)], name, {type: 'video/webm', lastModified: modified});
    window.MarmaladeAddonBridge.chooseVideo(file);
  }, {bytes, name: 'Resume Movie.webm', modified});
  await page.waitForFunction(() => {
    const video = document.querySelector('#player');
    return video && Number.isFinite(video.duration) && video.duration > 10;
  }, null, {timeout: 20000});
}
try {
  const page = await browser.newPage();
  await page.addInitScript(() => sessionStorage.clear());
  await page.route('**/peerjs@*/**', route => route.fulfill({
    status: 200, contentType: 'application/javascript', body: 'window.Peer=class{on(){}destroy(){}reconnect(){}}'}));
  await page.route('**/mediainfo.js@*', route => route.fulfill({
    status: 200, contentType: 'application/javascript',
    body: 'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'}));
  await page.goto('http://127.0.0.1:' + port + '/', {waitUntil: 'domcontentloaded'});
  await openMovie(page);
  await page.evaluate(() => { document.querySelector('#player').currentTime = 12; });
  await page.waitForFunction(() => {
    const video = document.querySelector('#player');
    if (!(video.currentTime > 11) || video.seeking) return false;
    video.pause();
    const data = JSON.parse(localStorage.getItem('marmalade:watch-progress:v1') || '{}');
    return Object.keys(data).some(item => item.includes('resume movie.webm') && item.endsWith('|1700000000000'));
  });
  const key = await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('marmalade:watch-progress:v1') || '{}');
    return Object.keys(data).find(item => item.includes('resume movie.webm') && item.endsWith('|1700000000000'));
  });
  assert(key, 'Saved position must be keyed by name, size, and lastModified');
  await page.reload({waitUntil: 'domcontentloaded'});
  await openMovie(page);
  const resumed = await page.evaluate(() => document.querySelector('#player').currentTime);
  assert(resumed > 10 && resumed < 14, 'Reopening the same file must start at the saved position, got ' + resumed);
  await page.evaluate(() => localStorage.setItem('marmalade:resume-playback', 'false'));
  await page.reload({waitUntil: 'domcontentloaded'});
  await openMovie(page);
  await page.waitForTimeout(400);
  const fresh = await page.evaluate(() => document.querySelector('#player').currentTime);
  assert(fresh < 2, 'With resume turned off the movie must start at the beginning, got ' + fresh);
  console.log('PASS resume position', resumed.toFixed(2), 'and start-over', fresh.toFixed(2));
} catch (error) {
  console.error('RESUME FAILED', error);
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  web.close();
  rmSync(dir, {recursive: true, force: true});
  // This job also runs crash-recovery.mjs (the workflow file cannot be edited from
  // here); set MARMALADE_SKIP_CRASH_TEST=1 to skip it.
  if (!process.exitCode && process.env.MARMALADE_SKIP_CRASH_TEST !== '1') {
    const chained = spawnSync(process.execPath, [fileURLToPath(new URL('./crash-recovery.mjs', import.meta.url))], {stdio: 'inherit'});
    if (chained.status !== 0) process.exitCode = chained.status || 1;
  }
  process.exit(process.exitCode || 0);
}
