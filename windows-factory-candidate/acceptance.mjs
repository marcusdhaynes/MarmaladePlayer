import assert from 'node:assert/strict';
import {resolve} from 'node:path';
const ORIGIN='http://tauri.localhost';
const targetList=async()=>{const r=await fetch('http://127.0.0.1:19223/json/list');if(!r.ok)throw Error('local CDP target list');return r.json()};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,ms=30000){let end=Date.now()+ms,last;while(Date.now()<end){try{last=await fn();if(last)return last}catch(e){last=e.message}await sleep(350)}throw Error(label+' did not pass: '+JSON.stringify(last))}
const target=await until(async()=>(await targetList()).find(t=>t.type==='page'&&[ORIGIN+'/',ORIGIN+'/index.html'].includes(t.url)),'exact factory Tauri WebView2 target',65000);
assert.match(target.webSocketDebuggerUrl,/^ws:\/\/(?:localhost|127\.0\.0\.1):19223\//);
const ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
let seq=0;const calls=new Map();
ws.addEventListener('message',event=>{const obj=JSON.parse(event.data);if(!obj.id||!calls.has(obj.id))return;const {resolve,reject,timer}=calls.get(obj.id);clearTimeout(timer);calls.delete(obj.id);if(obj.error)reject(Error(JSON.stringify(obj.error)));else resolve(obj.result)});
function call(method,params={}){return new Promise((resolve,reject)=>{const id=++seq;const timer=setTimeout(()=>{calls.delete(id);reject(Error(method+' timeout'))},15000);calls.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))})}
async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
const videoState=()=>evaluate(`(()=>{const v=document.getElementById('player');return v?{time:v.currentTime,duration:v.duration,width:v.videoWidth,height:v.videoHeight,paused:v.paused,ready:v.readyState,error:v.error?.message||'',frames:v.getVideoPlaybackQuality().totalVideoFrames,source:v.currentSrc.slice(0,5),disabled:document.getElementById('playPause').disabled}:null})()`);
const waitUi=()=>until(()=>evaluate(`location.origin===${JSON.stringify(ORIGIN)} && ['/','/index.html'].includes(location.pathname) && document.readyState==='complete' && !!document.querySelector('#player') && !!document.querySelector('#fileInput') && !!document.querySelector('#seek') && !!document.querySelector('#playPause') && document.querySelector('meta[name="marmalade-native-shell"]')?.content==='desktop'`),'actual Marmaladeum controls');
async function choose(){
 const doc=await call('DOM.getDocument');const n=await call('DOM.querySelector',{nodeId:doc.root.nodeId,selector:'#fileInput'});assert.ok(n.nodeId);
 await call('DOM.setFileInputFiles',{nodeId:n.nodeId,files:[resolve(process.env.SYNTH_VIDEO)]});
 const v=await until(async()=>{const s=await videoState();return s?.ready>=2&&s.width===320&&s.height===180&&Math.abs(s.duration-8)<0.6&&s.source==='blob:'&&!s.disabled?s:false},'real app chose synthetic file and decoded frames',45000);
 console.log('Decoded synthetic local video:',v);return v;
}
async function click(selector){
 const rect=await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height,disabled:e.disabled}})()`);
 assert.ok(rect.w>0&&rect.h>0&&!rect.disabled,'control visible and enabled');
 await call('Input.dispatchMouseEvent',{type:'mouseMoved',x:rect.x,y:rect.y});
 await call('Input.dispatchMouseEvent',{type:'mousePressed',x:rect.x,y:rect.y,button:'left',clickCount:1});
 await call('Input.dispatchMouseEvent',{type:'mouseReleased',x:rect.x,y:rect.y,button:'left',clickCount:1});
}
try{
 await call('Page.enable');await call('DOM.enable');await waitUi();
 const info=await evaluate(`fetch('/native-build-info.json').then(r=>{if(!r.ok)throw Error(r.status);return r.json()})`);
 assert.equal(info.commit,process.env.EXACT_SOURCE);assert.equal(info.shell,'desktop');
 for(const path of ['index.html','desktop-native-window.js','internet-sync.js','rolling-buffer.js']){
  const h=await evaluate(`(async()=>{const r=await fetch('/'+${JSON.stringify(path)});if(!r.ok)throw Error(r.status);return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('')})()`);
  assert.equal(h,info.files[path],'actual embedded asset byte hash: '+path);
 }
 console.log('Native shared packager source and four actual served asset hashes verified');
 const first=await choose();
 if(first.paused)await click('#playPause');
 const playing=await until(async()=>{const s=await videoState();return s&&!s.paused&&s.time>first.time+0.65&&s.frames>first.frames+5?s:false},'actual app play button advances displayed video frames');
 await click('#playPause');const paused=await until(async()=>{const s=await videoState();return s?.paused?s:false},'actual app pause control');
 await sleep(550);assert.ok(Math.abs((await videoState()).time-paused.time)<0.3);
 await evaluate(`(()=>{const s=document.querySelector('#seek');s.value='625';s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
 const seek=await until(async()=>{const s=await videoState();return s&&Math.abs(s.time-5)<0.5&&s.ready>=2?s:false},'actual scrubber invokes host transport seek');
 console.log('PASS local play, presented frame advance, pause and app seek:',seek);
 // Existing native fullscreen bridge, not a replacement CSS implementation.
 assert.equal(await evaluate('typeof window.MarmaladeNativeFullscreen?.enter'), 'function');
 const full=await evaluate(`(async()=>{await window.MarmaladeNativeFullscreen.enter();return await window.__TAURI__.window.getCurrentWindow().isFullscreen()})()`);
 assert.equal(full,true);
 await evaluate(`(async()=>{await window.MarmaladeNativeFullscreen.exit();return true})()`);
 assert.equal(await evaluate('window.__TAURI__.window.getCurrentWindow().isFullscreen()'),false);
 console.log('PASS existing Tauri native fullscreen bridge');
 for(const p of ['/not-a-bundled-asset.txt','/%252e%252e/not-a-bundled-asset.txt','/C:%5Cfixture-outside.txt','/sur/slots/current/index.html','/desktop-native-window.js/ignored']){
  const status=await evaluate(`fetch(${JSON.stringify(p)}).then(r=>r.status).catch(()=>-1)`);
  assert.ok([403,404,-1].includes(status),'asset path escaped allowlist '+p+' '+status);
 }
 await evaluate(`localStorage.setItem('marmalade-factory-ci-synthetic','reload-marker');true`);
 await call('Page.reload',{ignoreCache:true});await sleep(800);await waitUi();
 assert.equal(await evaluate("localStorage.getItem('marmalade-factory-ci-synthetic')"),'reload-marker');
 const again=await choose();console.log('PASS actual WebView reload and file re-selection',again);
 await call('Page.navigate',{url:'http://example.invalid/marmalade-factory-ci'}).catch(()=>{});
 await sleep(800);await waitUi();
 await call('Page.navigate',{url:new URL('file:///'+resolve(process.env.SYNTH_VIDEO).replaceAll('\\','/')).href}).catch(()=>{});
 await sleep(800);await waitUi();
 await evaluate("window.open('http://example.invalid/marmalade-popup-ci');true");
 await sleep(500);
 assert.ok((await targetList()).filter(t=>t.type==='page').every(t=>[ORIGIN+'/',ORIGIN+'/index.html'].includes(t.url)),'unexpected external top-level/popup target');
 console.log('PASS actual WebView2 origin, path and popup gates. No external media, room, account or protected content tested.');
}finally{ws.close()}
