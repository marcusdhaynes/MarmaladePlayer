import assert from 'node:assert/strict';
// Diagnostic read-only CDP only. No injected scripts, Fetch interception,
// proxy/reroute, file selection, room create/join, network or account actions.
const ORIGIN='http://tauri.localhost',PIN='7604d8c31bec4f134b0d15c2d80b1d095ea18af005354f439f14291fcd7b4168';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,ms=60000){let end=Date.now()+ms,last;while(Date.now()<end){try{last=await fn();if(last)return last}catch(e){last=e.message}await sleep(350)}throw Error(label+' timeout: '+JSON.stringify(last))}
const target=await until(async()=>{const r=await fetch('http://127.0.0.1:19225/json/list');if(!r.ok)return false;return (await r.json()).find(t=>t.type==='page'&&[ORIGIN+'/',ORIGIN+'/index.html'].includes(t.url))},'actual local factory target');
assert.match(target.webSocketDebuggerUrl,/^ws:\/\/(?:localhost|127\.0\.0\.1):19225\//);
const ws=new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok,no)=>{ws.addEventListener('open',ok,{once:true});ws.addEventListener('error',no,{once:true})});
let seq=0;const calls=new Map();
ws.addEventListener('message',e=>{const r=JSON.parse(e.data);if(!calls.has(r.id))return;const c=calls.get(r.id);calls.delete(r.id);clearTimeout(c.timer);r.error?c.reject(Error(JSON.stringify(r.error))):c.resolve(r.result)});
function invoke(method,params){return new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>{calls.delete(id);reject(Error(method+' timeout'))},15000);calls.set(id,{resolve,reject,timer});ws.send(JSON.stringify({id,method,params}))})}
async function read(expression){const r=await invoke('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.text);return r.result.value}
try{
 const ready=await until(()=>read(`document.readyState==='complete'&&location.origin===${JSON.stringify(ORIGIN)}&&typeof window.Peer==='function'&&!!window.MarmaladeAddonBridge&&!!document.getElementById('fileInput')&&!!document.getElementById('player')`),'actual existing UI and vendored library');
 assert.equal(ready,true);
 const observation=await read(`(()=>{const s=window.MarmaladeAddonBridge.state;return {build:document.querySelector('meta[name=marmalade-native-build]').content,scripts:[...document.scripts].filter(e=>e.src.includes('peerjs')).map(e=>e.src),resources:performance.getEntriesByType('resource').filter(e=>e.name.includes('peerjs')).map(e=>e.name),hasPeer:!!s.peer,source:s.source,code:s.code,connecting:s.connecting,fixtureShim:!!window.__fixturePeerReady||!!window.__fixtureTransport,fullscreen:typeof window.MarmaladeNativeFullscreen?.enter}})()`);
 assert.equal(observation.build,process.env.EXACT_SOURCE);assert.deepEqual(observation.scripts,[ORIGIN+'/vendor/peerjs/peerjs.min.js']);assert.equal(observation.fixtureShim,false);assert.equal(observation.hasPeer,false);assert.ok(!observation.source&&!observation.code&&!observation.connecting);assert.equal(observation.fullscreen,'function');
 assert.ok(observation.resources.includes(ORIGIN+'/vendor/peerjs/peerjs.min.js'),'actual native runtime loaded the local PeerJS script');assert.ok(observation.resources.every(u=>u.startsWith(ORIGIN+'/')),'no remote PeerJS script resource');
 const info=await read("fetch('/native-build-info.json').then(r=>r.json())");assert.equal(info.commit,process.env.EXACT_SOURCE);
 for(const rel of ['vendor/peerjs/peerjs.min.js','vendor/peerjs/LICENSE']){
  const hash=await read(`(async()=>{const r=await fetch('/'+${JSON.stringify(rel)});if(!r.ok)throw Error(r.status);return [...new Uint8Array(await crypto.subtle.digest('SHA-256',await r.arrayBuffer()))].map(x=>x.toString(16).padStart(2,'0')).join('')})()`);
  assert.equal(hash,info.files[rel]);if(rel.endsWith('.js'))assert.equal(hash,PIN);
 }
 console.log('PASS actual WebView2 loaded exact bundled PeerJS and MIT license, no injection or external PeerJS import; no room opened',JSON.stringify(observation));
}finally{ws.close()}
