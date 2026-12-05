// Install the pinned, on-demand decoder in every native and web package.
// Only copies the published package's built files; no media is ever uploaded.
import { existsSync, mkdirSync, rmSync, cpSync, readdirSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '..');
const installDir = join(root, '.marmalade-decoder-install');
const destination = join(root, 'vendor', 'libav-wasm');
const version = '0.8.14';
const coreVersion = '0.12.10';

if (existsSync(join(destination, 'index.js')) &&
    existsSync(join(destination, 'worker.js')) &&
    existsSync(join(destination, 'libav.wasm')) &&
    existsSync(join(destination, 'libav-jspi.wasm')) &&
    existsSync(join(destination, 'ffmpeg-core', 'ffmpeg-core.js')) &&
    existsSync(join(destination, 'ffmpeg-core', 'ffmpeg-core.wasm'))) {
  console.log('Using already-installed MKV decoder assets.');
  process.exit(0);
}
rmSync(installDir, { recursive: true, force: true });
mkdirSync(installDir, { recursive: true });
try {
  const args=['install', '--ignore-scripts', '--no-audit', '--no-fund', '--no-save',
      '--prefix', installDir, 'libav-wasm@' + version, '@ffmpeg/core@' + coreVersion];
  // Node's execFile cannot launch Windows .cmd shims without a shell.
  const npmCli=process.platform==='win32' ?
    [process.env.npm_execpath,join(dirname(process.execPath),'node_modules','npm','bin','npm-cli.js')]
      .find(p=>typeof p==='string'&&p.endsWith('.js')&&existsSync(p)) : null;
  if(process.platform==='win32'&&!npmCli)throw new Error('Cannot locate npm-cli.js in the Node installation');
  execFileSync(npmCli?process.execPath:'npm',npmCli?[npmCli,...args]:args,
    {stdio:'inherit',timeout:180000});
  const source = join(installDir, 'node_modules', 'libav-wasm', 'build');
  for (const asset of ['index.js', 'worker.js', 'libav.wasm', 'libav-jspi.wasm']) {
    if (!existsSync(join(source, asset)))
      throw new Error('Pinned decoder package is missing ' + asset);
  }
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(resolve(destination, '..'), { recursive: true });
  cpSync(source, destination, { recursive: true });
  const core=join(installDir,'node_modules','@ffmpeg','core');
  cpSync(join(core,'dist','esm'),join(destination,'ffmpeg-core'),{recursive:true});
  if(existsSync(join(core,'LICENSE')))cpSync(join(core,'LICENSE'),join(destination,'ffmpeg-core','LICENSE'));
  console.log('Installed streaming MKV decoder '+version, readdirSync(destination).join(', '));
} finally {
  rmSync(installDir, { recursive: true, force: true });
}
