// Exercise the actual pinned browser FFmpeg + Silero model, not mocked
// speech probabilities. Synthesized spoken dialogue is deterministic; this
// remains a prerequisite, not a substitute for real movie corpus testing.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep,extname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),engine=require('../subtitle-intelligence.js');
const root=resolve(import.meta.dirname,'..'),dir=mkdtempSync(join(tmpdir(),'marmalade-speech-'));
const fixture=join(dir,'dialogue.wav'),duration=440,rate=16000;
const phrases=[
 'The door was open when I arrived.',
 'I thought we had agreed to meet tomorrow.',
 'Wait. Listen carefully before you say anything.',
 'Could you tell me where the road leads?',
 'We need to leave before it gets dark.',
 'The rain stopped just before sunrise.',
 'I remember the first time we came here.',
 'There is something important I need to explain.'
];
const pcm=phrases.map((text,i)=>{
 const wav=execFileSync('espeak-ng',['--stdout','-s',String(135+i*9),text],{maxBuffer:2*1024*1024});
 const raw=execFileSync('ffmpeg',['-v','error','-i','pipe:0','-af','silenceremove=start_periods=1:start_duration=0.03:start_threshold=-45dB,areverse,silenceremove=start_periods=1:start_duration=0.03:start_threshold=-45dB,areverse','-ac','1','-ar',String(rate),'-f','s16le','pipe:1'],{input:wav,maxBuffer:2*1024*1024});
 return {raw,seconds:raw.length/(2*rate)};
});
const audio=Buffer.alloc(duration*rate*2),original=[];
let t=5,seed=3621;const rand=()=>{seed=seed*48271%2147483647;return seed/2147483647;};
while(t<duration-12){
 const i=Math.floor(rand()*pcm.length),clip=pcm[i],start=Math.round(t*rate);
 clip.raw.copy(audio,start*2);
 original.push({start:start/rate+3.2,end:start/rate+clip.seconds+3.2,text:phrases[i]});
 t=start/rate+clip.seconds+.65+rand()*3.7;
}
writeFileSync(join(dir,'dialogue.raw'),audio);
execFileSync('ffmpeg',['-v','error','-f','s16le','-ar',String(rate),'-ac','1','-i',join(dir,'dialogue.raw'),'-y',fixture]);
const mime={'.js':'application/javascript','.mjs':'application/javascript','.wasm':'application/wasm','.onnx':'application/octet-stream','.wav':'audio/wav'};
const server=createServer((req,res)=>{
 const pathname=new URL(req.url,'http://localhost').pathname;
 if(pathname==='/'){res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>Speech worker test</title>');return;}
 const path=pathname==='/dialogue.wav'?fixture:resolve(root,decodeURIComponent(pathname.slice(1)));
 if(path!==fixture&&!path.startsWith(root+sep)){res.writeHead(403).end();return;}
 try{res.writeHead(200,{'content-type':mime[extname(path)]||'application/octet-stream'}).end(readFileSync(path));}catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try{
 browser=await chromium.launch({headless:true,args:['--no-sandbox']});
 const page=await browser.newPage();
 await page.goto('http://127.0.0.1:'+server.address().port+'/');
 const result=await page.evaluate(async duration=>{
  const data=await (await fetch('/dialogue.wav')).blob(),file=new File([data],'dialogue.wav');
  return new Promise((resolve,reject)=>{
   const worker=new Worker('/subtitle-speech-worker.js',{type:'module'});
   const timer=setTimeout(()=>{worker.terminate();reject(Error('Speech worker deadline exceeded'));},480000);
   const finish=(fn,value)=>{clearTimeout(timer);worker.terminate();fn(value);};
   worker.onerror=e=>finish(reject,Error(e.message||'Worker failed'));
   worker.onmessage=({data})=>{
    if(data.type==='result')finish(resolve,data);
    else if(data.type==='error')finish(reject,Error(data.message));
   };
   worker.postMessage({file,duration});
  });
 },duration);
 assert.ok(result.coverage.length>=4,'Independent audio windows decoded');
 assert.ok(result.speech.length>=25,'Real model identified spoken dialogue');
 const fit=engine.verifiedSpeech(original,result.speech,result.coverage);
 assert.ok(fit,'Evidence-based alignment must succeed on irregular spoken dialogue');
 assert.ok(Math.abs(fit.offset+3.2)<=.5,'Audio alignment error <= 500 ms, got '+fit.offset);
 assert.ok(fit.cues.every((cue,i)=>cue.text===original[i].text&&Math.abs((cue.end-cue.start)-(original[i].end-original[i].start))<1e-8),'Original cue content and duration preserved');
 console.log('PASS browser FFmpeg + Silero VAD + independent timing fit:',JSON.stringify({expected:-3.2,offset:fit.offset,confidence:fit.confidence,windows:fit.evidenceWindows,segments:result.speech.length}));
}finally{await browser?.close();await new Promise(r=>server.close(r));rmSync(dir,{recursive:true,force:true});}
