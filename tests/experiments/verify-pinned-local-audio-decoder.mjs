// Reproduce decoder-only feasibility with local copies of the pinned public
// WASM and loader and with a host ffmpeg that has FLite. This script opens no
// network connection and accepts no user media.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';

const [jsPath, wasmPath] = process.argv.slice(2);
assert(jsPath && wasmPath, 'Usage: node <script> <ffmpeg-core.js> <ffmpeg-core.wasm>');
const [loader, wasm] = await Promise.all([fs.readFile(jsPath), fs.readFile(wasmPath)]);
const sha256 = input => createHash('sha256').update(input).digest('hex');
assert.equal(sha256(loader), '67a48f11645f85439f3fde4f2119042c16b374b910206b7a7a24f342e28dcae3');
assert.equal(sha256(wasm), '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7');
globalThis.self = globalThis;
globalThis.location = { href: 'https://marmaladeum.com/mkv-transcode-worker.js' };
const {default: makeCore} = await import('data:text/javascript;base64,'+loader.toString('base64'));

function synthetic(...args) {
  const result = spawnSync('ffmpeg', ['-nostdin', '-v', 'error', ...args, 'pipe:1'],
    {timeout: 10_000, maxBuffer: 2_000_000});
  assert.equal(result.status, 0, result.error?.message || result.stderr?.toString());
  assert(result.stdout.length, 'Synthetic fixture was empty');
  return new Uint8Array(result.stdout);
}

async function newCore() {
  const t = performance.now();
  const core = await makeCore({wasmBinary: wasm, locateFile: () => 'ffmpeg-core.wasm'});
  console.log('core init', Math.round(performance.now() - t), 'ms');
  return core;
}

let core = await newCore();
let log = [];
core.setLogger(({message}) => log.push(message));
core.exec('-hide_banner', '-filters');
assert.equal(core.ret, 0);
assert(log.some(line => /\bsilencedetect\s+A->A/.test(line)));
assert(log.some(line => /\bastats\s+A->A/.test(line)));
assert(!log.some(line => /\b(asr|whisper|vad)\s+A->A/.test(line)));

core = await newCore();
log = [];
core.setLogger(({message}) => log.push(message));
const delayed = synthetic('-f', 'lavfi', '-i', 'flite=text=purple:voice=slt',
  '-af', 'adelay=2200,apad=pad_dur=0.5', '-c:a', 'aac', '-f', 'adts');
core.FS.writeFile('/delayed.aac', delayed);
core.exec('-hide_banner', '-i', '/delayed.aac', '-vn', '-af',
  'silencedetect=noise=-38dB:d=0.22', '-f', 'null', '-');
assert.equal(core.ret, 0);
assert(log.some(line => /silence_end: 2\.[34]/.test(line)));
core.FS.unlink('/delayed.aac');

core = await newCore();
log = [];
core.setLogger(({message}) => log.push(message));
const mkv = synthetic('-f', 'lavfi', '-i', 'flite=text=purple:voice=slt',
  '-f', 'lavfi', '-i', 'sine=f=440:r=16000:d=6', '-map', '0:a', '-map', '1:a',
  '-af', 'apad=whole_dur=6', '-c:a', 'aac', '-t', '6', '-f', 'matroska');
core.FS.writeFile('/local.mkv', mkv);
const t = performance.now();
let voice, tone;
for (const [start, track] of [[0,0], [0,1], [3,1]]) {
  log = [];
  core.exec('-v', 'error', '-ss', String(start), '-i', '/local.mkv',
    '-t', '2', '-map', '0:a:'+track, '-vn', '-sn', '-dn', '-ar', '16000',
    '-ac', '1', '-c:a', 'pcm_s16le', '-f', 's16le', '/trial.pcm');
  assert.equal(core.ret, 0, log.join(' '));
  const pcm = core.FS.readFile('/trial.pcm');
  assert.equal(pcm.length, 64_000);
  if (start === 0) { if (track === 0) voice = sha256(pcm); else tone = sha256(pcm); }
  core.reset();
  core.FS.unlink('/trial.pcm');
}
assert.notEqual(voice, tone, 'Explicit track selection returned same output');
console.log('decoded 3 windows, 2 tracks in', Math.round(performance.now() - t), 'ms');
core.FS.unlink('/local.mkv');
