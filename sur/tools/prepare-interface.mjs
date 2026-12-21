#!/usr/bin/env node
/* Build the ONE uniform SUR interface from the shared web app.
 * Replaces the old desktop-stamped prepare (desktop/scripts/prepare-web.mjs
 * injects desktop-native-window.js + stampNativeRuntime('desktop'), which
 * broke the uniform claim for Android/iOS). This neutral prepare:
 *   - copies the union of the mobile + desktop asset lists (same shared
 *     index.html the web/Capacitor/Tauri builds ship), plus every local
 *     src/href the HTML references, plus vendor/libav-wasm whole;
 *   - drops sw.js (a service worker must not outrank the signed slot),
 *     desktop-native-window.js and mobile/native-entry.js;
 *   - injects sur/bridge/sur-bridge.js (PiP/deep-link/media-session/
 *     playback-state surface for every container) and stamps
 *     marmalade-native-shell=sur instead of desktop/mobile;
 *   - neutralizes the SW registration guard in the interface copy only.
 * Web source is read, never written. Run from repo root by sur/prepare.sh. */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '../..');
const dest = resolve(root, 'sur/dist/interface');

// Union of mobile/scripts/prepare-web.mjs and desktop/scripts/prepare-web.mjs.
const assets = ['index.html', 'favicon.svg', 'favicon.ico', 'favicon-32.png',
  'assets/marmalade-icon.webp', 'assets/marmalade-transparent.png',
  'assets/marmalade-maskable.png', 'assets/cosmic-02.svg',
  'assets/apple-touch-icon.png', 'manifest.webmanifest', 'movie-info.css',
  'movie-info.js', 'media-library.css', 'media-library.js', 'games.css',
  'games.js', 'assets/onlyframes-official-poster.png', 'public-movie-info.js',
  'subtitle-codec.js', 'subtitle-archive.js', 'settings-layout.css',
  'settings-layout.js', 'rapid-controls.css', 'rapid-controls.js',
  'adaptive-brightness.js', 'standalone-pip.js', 'subtitle-compact.js',
  'seek-preview.js', 'subtitle-match.js', 'subtitle-intelligence.js',
  'subtitle-search.js', 'relay-config.json', 'watch-sync-subtitles.js',
  'mkv-decoder-io.js', 'mkv-asyncify-worker.js', 'mkv-transcode-worker.js',
  'auto-mkv-audio.js', 'rolling-buffer.js', 'internet-sync.js',
  'internet-sync.css'];
const FORBIDDEN = new Set(['sw.js', 'desktop-native-window.js', 'native-entry.js']);

const sourceHtml = readFileSync(join(root, 'index.html'), 'utf8');
for (const match of sourceHtml.matchAll(/\b(?:src|href)=["']\.\/([^"'?#]+)(?:\?[^"']*)?["']/g)) {
  const name = match[1];
  if (!/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/.test(name) ||
      name.split('/').some((p) => p === '.' || p === '..'))
    throw Error('Invalid shared asset: ' + name);
  if (!assets.includes(name) && !FORBIDDEN.has(name)) assets.push(name);
}

if (!existsSync(join(root, 'vendor/libav-wasm/libav.wasm')))
  execFileSync(process.execPath, [join(root, 'scripts/install-mkv-decoder.mjs')],
    { stdio: 'inherit', cwd: root });

rmSync(dest, { recursive: true, force: true });
mkdirSync(dest, { recursive: true });
let copied = 0;
for (const asset of assets) {
  if (FORBIDDEN.has(asset)) continue;
  const src = join(root, asset);
  if (!existsSync(src)) { console.log('skip missing optional asset', asset); continue; }
  mkdirSync(dirname(join(dest, asset)), { recursive: true });
  copyFileSync(src, join(dest, asset));
  copied++;
}
cpSync(join(root, 'vendor/libav-wasm'), join(dest, 'vendor/libav-wasm'), { recursive: true });
copyFileSync(join(root, 'sur/bridge/sur-bridge.js'), join(dest, 'sur-bridge.js'));

let commit = process.env.GITHUB_SHA || '';
if (!/^[a-f0-9]{40}$/.test(commit)) {
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(); }
  catch { commit = ''; }
}
let html = readFileSync(join(dest, 'index.html'), 'utf8');
html = html.replace(/\n<meta name="marmalade-native-(?:build|shell)" content="[^"]*">\n/g, '\n');
if (!/<head\b[^>]*>/i.test(html)) throw Error('Missing HTML head in interface');
html = html.replace(/<head\b[^>]*>/i, (tag) => tag +
  (commit ? `\n<meta name="marmalade-native-build" content="${commit}">` : '') +
  '\n<meta name="marmalade-native-shell" content="sur">\n' +
  '<script defer src="./sur-bridge.js"></script>');
const swGuard = /if \('serviceWorker' in navigator && location\.protocol === 'https:'\)/;
if (swGuard.test(html))
  html = html.replace(swGuard, "if (false && 'serviceWorker' in navigator)");
else
  console.log('WARNING: SW registration guard pattern not found; bridge unregisters + containers serve empty sw.js');
writeFileSync(join(dest, 'index.html'), html);

for (const bad of FORBIDDEN)
  if (existsSync(join(dest, bad))) throw Error('Forbidden file in uniform interface: ' + bad);
if (!existsSync(join(dest, 'vendor/libav-wasm/libav.wasm')))
  throw Error('Uniform interface missing vendor/libav-wasm/libav.wasm');
console.log(`Uniform SUR interface: ${copied} assets + vendor/libav-wasm + sur-bridge.js, shell=sur, commit=${commit || 'unknown'}`);
