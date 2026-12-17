import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
const script=readFileSync('local-mirror.js','utf8'), appScript=readFileSync('internet-sync.js','utf8');
const dir=mkdtempSync(join(tmpdir(),'marmalade-mirror-')),movie=join(dir,'test.webm');
execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','20','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-b:v','500k','-c:a','libopus','-y',movie],{timeout:60000});
const sourceUrl='https://licensed.fixture/video',roomUrl='https://room.fixture/';
const browser=await chromium.launch({headless:true,args:['--autoplay-policy=no-user-gesture-required']});
const errors=[];
try{
 const context=await browser.newContext();
 const source=await context.newPage(),room=await context.newPage();
 for(const p of [source,room])p.on('pageerror',e=>errors.push(e.message));
 await source.route('https://licensed.fixture/**',r=>r.request().url().endsWith('.webm')?r.fulfill({path:movie,contentType:'video/webm'}):r.fulfill({contentType:'text/html',body:'<!doctype html><video id="source" width="640" height="360" src="/test.webm" loop></video>'}));
 await room.route('https://room.fixture/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><div id="dropZone"><div id="internetSurface" hidden><div id="internetVideo"></div><button id="internetOpen"></button><button id="internetMirror"></button><button id="internetStopMirror"></button><span id="internetNotice"></span></div></div><button id="internetSource"></button><button id="timestampToggle"></button>'}));
 const queue=[];
 await room.exposeFunction('nativeOut',m=>queue.push(typeof m==='string'?JSON.parse(m):m));
 await source.exposeFunction('nativeIn',m=>queue.push({response:m}));
 await room.addInitScript(()=>{window.chrome=window.chrome||{};window.chrome.webview={postMessage:m=>void window.nativeOut(m)};});
 await source.goto(sourceUrl);await room.goto(roomUrl);
 await source.addScriptTag({content:script});await room.addScriptTag({content:script});await room.addScriptTag({content:appScript});
 await source.locator('#source').evaluate(v=>v.play());
 await source.waitForFunction(()=>document.querySelector('#source').readyState>=2);
 await room.evaluate(()=>{const state={role:'host',source:null,peer:null,volumePercent:100,soundMuted:false};const el={fileName:{},play:{},back:{},forward:{},seek:{},current:{},duration:{},playIcon:{}};window.rooms=0;window.MarmaladeInternet.install({state,el,removeMedia(){window.MarmaladeInternet.reset();state.source=null;},selectRole(r){state.role=r;},createRoom(){window.rooms++;state.peer={open:true};},updateRoomPanel(){},updateRoomActions(){},updateBroadcastIndicator(){},showStage(){},refreshGuestWelcome(){},notify(){},syncState(){},send(){},connection(){},timeString:String,PLAY_PATH:'play',PAUSE_PATH:'pause'});});
 const ack=new Set();let running=true;const seen=[];let stallReadsUntil=0;
 const pump=(async()=>{while(running){const m=queue.shift();if(!m){await new Promise(r=>setTimeout(r,10));continue;}if(m.response){await room.evaluate(d=>window.postMessage({source:'minternet-marmalade',...d},location.origin),m.response);continue;}seen.push(m.action);if(m.action==='ack-selection'){ack.add(m.session);await room.evaluate(d=>window.postMessage({source:'minternet-marmalade',type:'selection-ready',...d},location.origin),{session:m.session,url:sourceUrl});}if(['mirror-offer','mirror-stop','mirror-audio'].includes(m.action)){if(m.action==='mirror-offer')assert(ack.has(m.session),'room must accept before capture');await source.evaluate(r=>{void window.MarmaladeLocalMirror.sender(r,d=>void window.nativeIn(d));},{...m,url:sourceUrl});continue;}if(m.action==='read'){if(Date.now()<stallReadsUntil)continue;const result=await source.locator('#source').evaluate(v=>({time:v.currentTime,playing:!v.paused,buffering:false,seeking:false,ad:false,duration:v.duration,rate:v.playbackRate}));await room.evaluate(d=>window.postMessage({source:'minternet-marmalade',...d},location.origin),{id:m.id,ok:true,result});}}})();
 try{
  for(let pass=1;pass<=3;pass++){
   const session=String(pass).padStart(32,'0');stallReadsUntil=Date.now()+4000;
   await room.evaluate(d=>window.postMessage({source:'minternet-marmalade',type:'selected',...d},location.origin),{url:sourceUrl,session,protocol:2});
   await room.waitForFunction(()=>document.querySelector('#internetOpen').hidden&&document.querySelector('#internetMirror').hidden,null,{timeout:5000});
   await room.evaluate(d=>window.postMessage({source:'marmalade-sync-extension',type:'sync-selected-source',url:d,selectionId:'stale-extension-selection'},location.origin),sourceUrl);
   await room.waitForFunction(()=>document.querySelector('#internetLocalMirror')?.videoWidth>=640,null,{timeout:30000});
   assert.equal(await room.locator('#internetOpen').isVisible(),false);
   assert.equal(await room.locator('#internetMirror').isVisible(),false);
   const sample=await room.locator('#internetLocalMirror').evaluate(async v=>{const c=document.createElement('canvas');c.width=64;c.height=36;const cx=c.getContext('2d');const frame=()=>{cx.drawImage(v,0,0,64,36);return [...cx.getImageData(0,0,64,36).data];};const a=frame();await new Promise(r=>setTimeout(r,450));const b=frame();return {w:v.videoWidth,h:v.videoHeight,changed:a.filter((x,i)=>Math.abs(x-b[i])>12).length,audio:v.srcObject.getAudioTracks().length};});
   assert(sample.changed>100,'decoded video must move, not just have a stream object');assert.equal(sample.audio,1);
   await source.waitForFunction(()=>document.querySelector('#source').muted,null,{timeout:10000});
   const rms=await room.locator('#internetLocalMirror').evaluate(async v=>{const ctx=new AudioContext(),a=ctx.createAnalyser();ctx.createMediaStreamSource(v.srcObject).connect(a);await ctx.resume();const data=new Float32Array(a.fftSize);await new Promise(r=>setTimeout(r,300));a.getFloatTimeDomainData(data);const rms=Math.sqrt(data.reduce((n,x)=>n+x*x,0)/data.length);await ctx.close();return rms;});
   assert(rms>.001,'receiver must have audible audio after original sound is muted');
   await room.locator('#internetStopMirror').click();await source.waitForFunction(()=>!document.querySelector('#source').muted,null,{timeout:10000});
   assert.equal(await room.locator('#internetLocalMirror').count(),0);
   assert.equal(await room.evaluate(()=>window.rooms),1,'same room across reconnects');
   console.log('PASS actual moving video, audio and original sound restore, pass',pass,JSON.stringify(sample),rms);
  }
  assert.equal(seen.filter(x=>x==='mirror-offer').length,3);
  assert.deepEqual(errors,[]);
 }finally{running=false;await pump;}
}finally{await browser.close();rmSync(dir,{recursive:true,force:true});}
