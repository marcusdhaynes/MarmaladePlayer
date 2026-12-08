// Node harness, synthetic only. Pinned Marmaladeum WASM is loaded from local
// checksum-verified files; PCM is extracted per window, no production media.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const [dir] = process.argv.slice(2);
assert(dir);
const read = f => fs.readFileSync(path.join(dir, f));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const loader = read('ffmpeg-core.loader'), wasm = read('ffmpeg-core.wasm');
assert.equal(sha(loader), '67a48f11645f85439f3fde4f2119042c16b374b910206b7a7a24f342e28dcae3');
assert.equal(sha(wasm), '9f57947a5bd530d8f00c5b3f2cb2a3492faa7e5d823315342d6a8656d0a6b7b7');
globalThis.self = globalThis;
globalThis.location = {href:'https://marmaladeum.com/mkv-transcode-worker.js'};
const {default: factory} = await import('data:text/javascript;base64,' + loader.toString('base64'));
const core = await factory({wasmBinary:wasm,locateFile:()=> 'ffmpeg-core.wasm'});
const right = ['the purple lantern shines above the river','leave the silver key beside the window',
  'seven tiny birds are resting on the branches'];
const wrong = ['the garden flowers sway beneath the hillside','place the wooden bowl behind the market',
  'several wild dogs are waiting by the doorway'];
const bareRight = ['purple','silver','seven'];
const bareWrong = ['person','sister','heaven'];

function ff(...args) {
  const r=spawnSync('ffmpeg',['-nostdin','-v','error', ...args, 'pipe:1'],
      {timeout:10_000,maxBuffer:2_000_000});
  assert.equal(r.status,0,r.error?.message||r.stderr.toString());return r.stdout;
}
const suites = {
  right:{words:right,starts:[0.72,1.83,3.2]},
  wrong:{words:wrong,starts:[0.72,1.83,3.2]},
  tone:{words:[null,null,null],starts:[0.72,1.83,3.2]},
  bareRight:{words:bareRight,starts:[0.72,1.83,3.2]},
  bareWrong:{words:bareWrong,starts:[0.72,1.83,3.2]},
  near:{words:right,starts:[0.03,4.7,7.55]},
  music:{words:right,starts:[0.72,1.83,3.2],music:0.065},
  lowMusic:{words:right,starts:[0.72,1.83,3.2],music:0.009},
  prefixTone:{words:right,starts:[0.92,1.83,3.2],prefixTone:true},
};
const truth={};
function timeFixture(label,{words,starts,music,prefixTone}) {
  // Place the very same onset offsets for both dialogue sets. For unvoiced
  // controls use isolated tones, not licensed music or speaker recordings.
  const track = Buffer.alloc(8*3*32000);
  for(const [i,text] of words.entries()) {
    const filter=text ? 'flite=text='+text+':voice=slt' : 'sine=f=440:r=16000:d=0.60';
    const data=ff('-f','lavfi','-i',filter,'-t','3.5','-ar','16000','-ac','1','-f','s16le');
    const start=starts[i];
    const fixture=data.subarray(0, Math.floor((8-start)*16000)*2);
    const offset=8*i*32000+Math.round(start*16000)*2;
    fixture.copy(track,offset);
    // Independent fixture onset: first nonzero speech rather than the
    // synthesized packet start. Measured anchors also report both truths.
    let firstSample = 0;
    while(firstSample<fixture.length/2 && Math.abs(fixture.readInt16LE(firstSample*2))<320) firstSample++;
    (truth[label]??=[]).push({sentence:text, packet:start,audible:start+firstSample/16000});
    if (music) {
      for (let k=0;k<8*16000;k++) {
        const p=8*i*32000+2*k;
        const beat=0.6+0.4*Math.cos(2*Math.PI*k/8000);
        const chord=0.7*Math.sin(2*Math.PI*k*220/16000)+0.3*Math.sin(2*Math.PI*k*329.63/16000);
        const n=track.readInt16LE(p)+Math.round(32767*music*beat*chord);
        track.writeInt16LE(Math.max(-32768,Math.min(32767,n)),p);
      }
    }
    if(prefixTone){
      for (let k=0;k<4800;k++) {
        const p=8*i*32000+2*(7680+k);
        track.writeInt16LE(Math.round(6000*Math.sin(2*Math.PI*k*440/16000)),p);
      }
    }
  }
  // Host-local PCM uses the exact production WASM reader/decoder; the
  // synthetic source is packaged as a 24 s AAC MKV by the native fixture tool.
  core.FS.writeFile('/raw.pcm',new Uint8Array(track));
  run('-f','s16le','-ar','16000','-ac','1','-i','/raw.pcm','-c:a','aac','-f','matroska','/source.mkv');
  core.FS.unlink('/raw.pcm');
  for(let window=0;window<3;window++) {
    run('-ss',String(window*8),'-i','/source.mkv','-t','8','-map','0:a:0',
      '-vn','-sn','-dn','-ar','16000','-ac','1','-c:a','pcm_s16le','-f','wav','/window.wav');
    const wave=core.FS.readFile('/window.wav');
    // 256,000 sample bytes plus WAV header (metadata and encoder padding
    // make a hand-written fixed RIFF header undesirable).
    assert(wave.length >= 256044 && wave.length < 257024, 'incorrect audio window length: '+wave.length);
    fs.writeFileSync(path.join(dir,label+'-'+window+'.wav'),wave);
    core.FS.unlink('/window.wav');
  }
  core.FS.unlink('/source.mkv');
}
function run(...args) {
  const log=[];core.setLogger(({message})=>log.push(message));
  core.exec('-v','error',...args);
  assert.equal(core.ret,0,log.join(' '));
  core.reset();
}
for(const [label,suite] of Object.entries(suites)) timeFixture(label,suite);
fs.writeFileSync(path.join(dir,'expected.json'),JSON.stringify(truth));
console.log('Produced '+Object.keys(suites).length*3+' bounded synthetic WASM-decoded windows.');
