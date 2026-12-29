import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,sep,extname} from 'node:path';
import {execFileSync} from 'node:child_process';
const script=readFileSync('local-mirror.js','utf8'),root=resolve('.');
const MIME={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png'};
const dir=mkdtempSync(join(tmpdir(),'marmalade-mirror-')),movie=join(dir,'test.webm');
execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=640x360:rate=24','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','20','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-b:v','500k','-c:a','libopus','-y',movie],{timeout:60000});
const sourceUrl='https://licensed.fixture/video',roomUrl='https://room.fixture/';
const browser=await chromium.launch({headless:true,...(process.env.MARMALADE_TEST_CHROMIUM?{executablePath:process.env.MARMALADE_TEST_CHROMIUM}:{}),args:['--autoplay-policy=no-user-gesture-required']});
const errors=[];
try{
 const context=await browser.newContext({serviceWorkers:'block'});
 const source=await context.newPage(),room=await context.newPage();
 for(const p of [source,room])p.on('pageerror',e=>errors.push(e.message));
 await source.route('https://licensed.fixture/**',r=>r.request().url().endsWith('.webm')?r.fulfill({path:movie,contentType:'video/webm'}):r.fulfill({contentType:'text/html',body:'<!doctype html><video id="source" width="640" height="360" src="/test.webm" loop></video>'}));
 // Exercise the actual player UI and its hold-to-stop control, not a fake stop button.
 await room.route('**/*',r=>{
  const url=r.request().url();
  if(url.includes('peerjs@'))return r.fulfill({contentType:'application/javascript',body:'window.rooms=0;window.Peer=class {constructor(id){this.id=id;this.open=false;this.handlers={};window.rooms++;setTimeout(()=>{this.open=true;this.handlers.open?.(id);},10);} on(e,fn){this.handlers[e]=fn;} destroy(){this.destroyed=true;this.open=false;}};'});
  if(!url.startsWith(roomUrl))return r.abort();
  if(url===roomUrl+'relay-config.json')return r.fulfill({contentType:'application/json',body:JSON.stringify({iceServers:[{urls:'turn:fixture.invalid:3478',username:'fixture',credential:'fixture'}]})});
  const path=resolve(root,new URL(url).pathname.slice(1)||'index.html');if(!path.startsWith(root+sep))return r.abort();
  try{return r.fulfill({contentType:MIME[extname(path)]||'application/octet-stream',body:readFileSync(path)});}catch{return r.abort();}
 });
 const queue=[];
 await room.exposeFunction('nativeOut',m=>queue.push(typeof m==='string'?JSON.parse(m):m));
 await source.exposeFunction('nativeIn',m=>queue.push({response:m}));
 await room.addInitScript(()=>{window.chrome=window.chrome||{};window.chrome.webview={postMessage:m=>void window.nativeOut(m)};});
 await source.goto(sourceUrl);await room.goto(roomUrl);
 await source.addScriptTag({content:script});await room.waitForFunction(()=>!!window.MarmaladeAddonBridge);
 await source.locator('#source').evaluate(v=>v.play());
 await source.waitForFunction(()=>document.querySelector('#source').readyState>=2);

 const ack=new Set();let running=true;const seen=[];let stallReadsUntil=0;
 const pump=(async()=>{while(running){const m=queue.shift();if(!m){await new Promise(r=>setTimeout(r,10));continue;}if(m.response){await room.evaluate(d=>window.postMessage({source:'minternet-marmalade',...d},location.origin),m.response);continue;}seen.push(m.action);if(m.action==='ack-selection'){ack.add(m.session);await room.evaluate(d=>window.postMessage({source:'minternet-marmalade',type:'selection-ready',...d},location.origin),{session:m.session,url:sourceUrl});}if(['mirror-offer','mirror-stop','mirror-audio'].includes(m.action)){if(m.action==='mirror-offer')assert(ack.has(m.session),'room must accept before capture');await source.evaluate(r=>{void window.MarmaladeLocalMirror.sender(r,d=>void window.nativeIn(d));},{...m,url:sourceUrl});continue;}if(m.action==='read'){if(Date.now()<stallReadsUntil)continue;const result=await source.locator('#source').evaluate(v=>({time:v.currentTime,playing:!v.paused,buffering:false,seeking:false,ad:false,duration:v.duration,rate:v.playbackRate}));await room.evaluate(d=>window.postMessage({source:'minternet-marmalade',...d},location.origin),{id:m.id,ok:true,result});}}})();
 try{
  for(let pass=1;pass<=3;pass++){
   const session=String(pass).padStart(32,'0');stallReadsUntil=Date.now()+4000;
   await room.evaluate(d=>window.postMessage({source:'minternet-marmalade',type:'selected',...d},location.origin),{url:sourceUrl,session,protocol:2});
   await room.waitForFunction(()=>!document.querySelector('#internetOpen')&&!document.querySelector('#internetMirror'),null,{timeout:5000});
   await room.evaluate(d=>window.postMessage({source:'marmalade-sync-extension',type:'sync-selected-source',url:d,selectionId:'stale-extension-selection'},location.origin),sourceUrl);
   await room.waitForFunction(()=>document.querySelector('#internetLocalMirror')?.videoWidth>=640,null,{timeout:30000});
   assert.equal(await room.locator('#internetOpen').count(),0);
   assert.equal(await room.locator('#internetMirror').count(),0);
   const sample=await room.locator('#internetLocalMirror').evaluate(async v=>{const c=document.createElement('canvas');c.width=64;c.height=36;const cx=c.getContext('2d');const frame=()=>{cx.drawImage(v,0,0,64,36);return [...cx.getImageData(0,0,64,36).data];};const a=frame();await new Promise(r=>setTimeout(r,450));const b=frame();return {w:v.videoWidth,h:v.videoHeight,changed:a.filter((x,i)=>Math.abs(x-b[i])>12).length,audio:v.srcObject.getAudioTracks().length};});
   assert(sample.changed>100,'decoded video must move, not just have a stream object');assert.equal(sample.audio,1);
   await source.waitForFunction(()=>document.querySelector('#source').muted,null,{timeout:10000});
   const rms=await room.locator('#internetLocalMirror').evaluate(async v=>{const ctx=new AudioContext(),a=ctx.createAnalyser();ctx.createMediaStreamSource(v.srcObject).connect(a);await ctx.resume();const data=new Float32Array(a.fftSize);await new Promise(r=>setTimeout(r,300));a.getFloatTimeDomainData(data);const rms=Math.sqrt(data.reduce((n,x)=>n+x*x,0)/data.length);await ctx.close();return rms;});
   assert(rms>.001,'receiver must have audible audio after original sound is muted');
   assert.equal(await room.locator('#internetStopMirror').count(),0,'no separate stop control');
   await room.waitForFunction(()=>document.querySelector('#internetNotice').hidden&&document.querySelector('#broadcastToggle').dataset.internetPlayback==='local');
   assert.equal(await room.locator('#broadcastToggle').evaluate(b=>getComputedStyle(b).color),'rgb(145, 210, 255)');
   assert.equal(await room.locator('#playPause').isEnabled(),true,'hold-to-stop is available even while the read clock is stalled');
   await room.evaluate(()=>{window.stoppedTracks=document.querySelector('#internetLocalMirror').srcObject.getTracks();});
   await room.waitForFunction(()=>window.MarmaladeAddonBridge.state.peer?.open);
   const button=room.locator('#playPause');
   // Reproduce an untouched/faded control band before a real pointer hold.
   // The video layer must not intercept the button's first gesture.
   await room.mouse.move(0,0);
   await room.evaluate(()=>document.querySelector('#dropZone').classList.remove('controls-visible'));
   await button.scrollIntoViewIfNeeded();
   const hitTest=await button.evaluate(b=>{const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2),parent=b.closest('.theater-controls'),stage=b.closest('#dropZone');return {ok:hit===b||b.contains(hit),hit:hit?.id||hit?.tagName,button:getComputedStyle(b).pointerEvents,parent:getComputedStyle(parent).pointerEvents,stage:stage.className,box:{x:r.x,y:r.y,w:r.width,h:r.height}};});
   assert(hitTest.ok,'A faded internet control remains hit-testable above the playback surface: '+JSON.stringify(hitTest));
   if(pass===3){await button.focus();await room.keyboard.down(' ');await room.waitForTimeout(700);await room.keyboard.up(' ');}
   else{await button.hover();await room.mouse.down();await room.waitForTimeout(700);await room.mouse.up();}
   await source.waitForFunction(()=>!document.querySelector('#source').muted,null,{timeout:10000});
   assert.equal(await room.locator('#internetLocalMirror').count(),0);
   await room.waitForFunction(()=>window.MarmaladeAddonBridge.state.source===null&&window.stoppedTracks.every(t=>t.readyState==='ended'));
   assert.equal(await room.evaluate(()=>window.MarmaladeAddonBridge.state.peer),null,'full Stop tears down the room');
   assert.equal(await room.evaluate(()=>window.rooms),pass,'exactly one room per explicit new playback');
   // Discovery replies may arrive after a long press. The stopped id cannot
   // reconnect a mirror, but the next explicit selection uses a fresh id.
   await room.evaluate(d=>window.postMessage({source:'minternet-marmalade',type:'selected',...d},location.origin),{url:sourceUrl,session,protocol:2});
   await room.waitForTimeout(180);
   assert.equal(await room.evaluate(()=>window.MarmaladeAddonBridge.state.source),null,'late stopped attachment never reopens playback');
   console.log('PASS actual moving video, audio, hidden redundant label, blue status, hold Stop and original sound restore, pass',pass,JSON.stringify(sample),rms);
  }
  assert.equal(seen.filter(x=>x==='mirror-offer').length,3);
  assert.deepEqual(errors,[]);
 }finally{running=false;await pump;}
}finally{await browser.close();rmSync(dir,{recursive:true,force:true});}
