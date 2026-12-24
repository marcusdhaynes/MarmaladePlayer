import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';

const ORIGIN='http://tauri.localhost', SIGNAL='http://127.0.0.1:18331', PATH='/fixture/';
const require=createRequire(join(process.env.ROOM_FIXTURE_DEPS,'fixture.cjs'));
const express=require('express'), {ExpressPeerServer}=require('peer');
const app=express(), server=createServer(app);
const peerServer=ExpressPeerServer(server,{path:'/',key:'fixturekey',allow_discovery:false,proxied:false});
app.use('/fixture',peerServer);
const connected=new Set();let ever=0;
peerServer.on('connection',c=>{connected.add(c.getId());ever++;console.log('Disposable local signaling peer connected',connected.size);});
peerServer.on('disconnect',c=>connected.delete(c.getId()));
await new Promise((ok,no)=>{server.once('error',no);server.listen(18331,'127.0.0.1',ok)});
assert.equal(server.address().address,'127.0.0.1');
const original=readFileSync(join(process.env.ROOM_FIXTURE_DEPS,'node_modules','peerjs','dist','peerjs.min.js'));
const pkg=JSON.parse(readFileSync(join(process.env.ROOM_FIXTURE_DEPS,'node_modules','peerjs','package.json'),'utf8'));
assert.equal(pkg.version,'1.5.5');console.log('Pinned PeerJS client (test dependency only)',pkg.version,createHash('sha256').update(original).digest('hex'));

// Inject only in disposable DevTools session. No app source/EXE modifications.
// Keep real WebRTC objects and real PeerJS library; force all signaling/ICE
// endpoints to loopback, no provider or relay, and reject external WebSockets.
const init=`(()=>{
 const nativePC=window.RTCPeerConnection, NativeSocket=window.WebSocket;
 window.__fixtureTransport={pcs:[],signals:0,blockedSockets:0};
 window.RTCPeerConnection=new Proxy(nativePC,{construct(target,args){
  const c=args[0]||{},cfg={...c,iceServers:[],iceTransportPolicy:c.iceTransportPolicy==='relay'?'relay':'all'};
  const pc=Reflect.construct(target,[cfg,...args.slice(1)],target);
  window.__fixtureTransport.pcs.push({pc,probe:cfg.iceTransportPolicy==='relay'});return pc;
 }});
 window.WebSocket=new Proxy(NativeSocket,{construct(target,args){
  const u=new URL(args[0],location.href);
  if(u.protocol!=='ws:'||u.hostname!=='127.0.0.1'||u.port!=='18331'||!u.pathname.startsWith('/fixture/')){
   window.__fixtureTransport.blockedSockets++;throw Error('External fixture WebSocket rejected');
  }
  return Reflect.construct(target,args,target);
 }});
})();`;
const wrap=`\n;(()=>{
 const Real=window.Peer;if(typeof Real!=='function')throw Error('Pinned PeerJS client did not load');
 window.Peer=class LocalFixturePeer extends Real{
  constructor(id,options){
   const hasId=typeof id==='string', src=(hasId?options:id)||{};
   const opts={...src,host:'127.0.0.1',port:18331,path:'/fixture/',key:'fixturekey',secure:false,config:{...(src.config||{}),iceServers:[],iceTransportPolicy:'all'}};
   if(hasId)super(id,opts);else super(opts);
   window.__fixtureTransport.signals++;
  }
 };
 window.__fixturePeerReady=true;
})();`;
const peerBody=Buffer.concat([original,Buffer.from(wrap)]).toString('base64');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn,label,ms=40000){let end=Date.now()+ms,last;while(Date.now()<end){try{last=await fn();if(last)return last}catch(e){last=e.message}await sleep(350)}throw Error(label+' did not pass: '+JSON.stringify(last))}
const expectedPeerUrl='https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js';
class Page {
 constructor(port,label){this.port=port;this.label=label;this.seq=0;this.calls=new Map();this.blocked=0;this.fixturePeerSupplied=0;this.errors=[];}
 async setup(){
  const target=await until(async()=>{const res=await fetch('http://127.0.0.1:'+this.port+'/json/list');if(!res.ok)return false;return (await res.json()).find(t=>t.type==='page'&&[ORIGIN+'/',ORIGIN+'/index.html'].includes(t.url))},this.label+' exact local WebView2 target',65000);
  assert.ok(target.webSocketDebuggerUrl.startsWith('ws://127.0.0.1:'+this.port+'/')||target.webSocketDebuggerUrl.startsWith('ws://localhost:'+this.port+'/'));
  this.ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise((ok,no)=>{this.ws.addEventListener('open',ok,{once:true});this.ws.addEventListener('error',no,{once:true})});
  this.ws.addEventListener('message',event=>{
   const obj=JSON.parse(event.data);
   if(obj.id&&this.calls.has(obj.id)){const c=this.calls.get(obj.id);clearTimeout(c.timer);this.calls.delete(obj.id);obj.error?c.reject(Error(JSON.stringify(obj.error))):c.resolve(obj.result);}
   if(obj.method==='Fetch.requestPaused')void this.intercept(obj.params).catch(e=>{this.errors.push(String(e));});
  });
  await this.call('Page.enable');await this.call('DOM.enable');
  await this.call('Page.addScriptToEvaluateOnNewDocument',{source:init});
  await this.call('Fetch.enable',{patterns:[{urlPattern:'http://*',requestStage:'Request'},{urlPattern:'https://*',requestStage:'Request'}]});
  await this.call('Page.reload',{ignoreCache:true});await sleep(800);
  await until(()=>this.eval(`location.origin===${JSON.stringify(ORIGIN)}&&!!window.MarmaladeAddonBridge&&window.__fixturePeerReady===true&&document.readyState==='complete'`),this.label+' exact app + local-only PeerJS',50000);
  const build=await this.eval("document.querySelector('meta[name=marmalade-native-build]').content");assert.equal(build,process.env.EXACT_SOURCE);assert.ok(this.fixturePeerSupplied>=1);
  console.log(this.label,'actual WebView2 app ready with exact source and loopback-only fixture');
 }
 async intercept(p){
  const id=p.requestId, url=p.request.url;
  if(url===expectedPeerUrl){this.fixturePeerSupplied++;await this.call('Fetch.fulfillRequest',{requestId:id,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/javascript'},{name:'Cache-Control',value:'no-store'},{name:'Access-Control-Allow-Origin',value:'*'}],body:peerBody});return}
  const u=new URL(url);
  if(u.origin===ORIGIN||(u.origin===SIGNAL&&u.pathname.startsWith(PATH))){await this.call('Fetch.continueRequest',{requestId:id});return}
  this.blocked++;await this.call('Fetch.failRequest',{requestId:id,errorReason:'Aborted'});
 }
 call(method,params={}){
  return new Promise((resolve,reject)=>{const id=++this.seq;const timer=setTimeout(()=>{this.calls.delete(id);reject(Error(this.label+' '+method+' timeout'))},18000);this.calls.set(id,{resolve,reject,timer});this.ws.send(JSON.stringify({id,method,params}))});
 }
 async eval(expression){const r=await this.call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
 click(id){return this.eval(`(()=>{const e=document.getElementById(${JSON.stringify(id)});if(!e||e.disabled)return false;e.click();return true})()`)}
 async choose(){
  const root=(await this.call('DOM.getDocument')).root.nodeId;
  const id=(await this.call('DOM.querySelector',{nodeId:root,selector:'#fileInput'})).nodeId;assert.ok(id);
  await this.call('DOM.setFileInputFiles',{nodeId:id,files:[resolve(process.env.SYNTH_VIDEO)]});
 }
 snapshot(){return this.eval(`(()=>{const b=window.MarmaladeAddonBridge,s=b.state,v=b.media;return {role:s.role,source:s.source,code:s.code,peerOpen:!!s.peer?.open,guestOpen:!!s.guestConn?.open,hostCount:s.connections.size,broadcasting:s.broadcasting,fileReady:s.fileReady,hostPlaying:s.hostPlaying,roomWantsPlay:s.roomWantsPlay,sharedTime:s.sharedTime,duration:s.sharedDuration,expected:b.expectedHostTime(),pending:s.pendingTransport?.id||0,ack:s.lastTransportAck?.id||0,time:v.currentTime,width:v.videoWidth,height:v.videoHeight,paused:v.paused,ready:v.readyState,remote:!!v.srcObject,frames:v.getVideoPlaybackQuality().totalVideoFrames,allowBuffer:s.allowOriginalBuffer,guestWelcome:s.guestWelcomeConfirmed,status:document.getElementById('connectionText')?.textContent||'',signalCount:window.__fixtureTransport.signals}})()`)}
 stats(){return this.eval(`(async()=>{const rows=[];for(const {pc,probe} of window.__fixtureTransport.pcs){if(probe)continue;const s=await pc.getStats();for(const r of s.values()){if((r.type==='inbound-rtp'||r.type==='outbound-rtp')&&(r.kind==='video'||r.mediaType==='video'))rows.push({type:r.type,decoded:r.framesDecoded,encoded:r.framesEncoded,packets:r.packetsReceived||r.packetsSent,width:r.frameWidth,height:r.frameHeight,codec:s.get(r.codecId)?.mimeType,ice:pc.iceConnectionState});if(r.type==='transport'&&r.selectedCandidatePairId){const p=s.get(r.selectedCandidatePairId);if(p)rows.push({type:'pair',ice:pc.iceConnectionState,local:s.get(p.localCandidateId)?.candidateType,remote:s.get(p.remoteCandidateId)?.candidateType});}}}return rows})()`)}
 marker(){return this.eval(`(()=>{const v=window.MarmaladeAddonBridge.media;if(v.readyState<2||!v.videoWidth)return null;const c=document.createElement('canvas');c.width=64;c.height=36;const p=c.getContext('2d');p.drawImage(v,0,0,64,36);return [...p.getImageData(5,5,1,1).data].slice(0,3)})()`)}
 seek(frac){return this.eval(`(()=>{const e=document.getElementById('seek');if(e.disabled)return false;e.value=String(${Math.round(frac*1000)});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`)}
 close(){try{this.ws?.close()}catch{}}
}
const host=new Page(19223,'host'),guest=new Page(19224,'guest');
const dominant=(rgb,ch)=>rgb&&rgb[ch]>100&&rgb[ch]>rgb[(ch+1)%3]+50&&rgb[ch]>rgb[(ch+2)%3]+50;
const waitMarker=(page,ch)=>until(async()=>{const rgb=await page.marker();return dominant(rgb,ch)?rgb:false},page.label+' received expected decoded timestamp color '+ch,30000);
async function pausedClock(target){
 return until(async()=>{const h=await host.snapshot(),g=await guest.snapshot();return h.paused&&!h.roomWantsPlay&&!g.hostPlaying&&Math.abs(h.time-target)<1.0&&Math.abs(g.sharedTime-h.time)<1.0?{host:h.time,guest:g.sharedTime,ack:h.ack}:false},'shared paused authoritative clock');
}
try{
 await Promise.all([host.setup(),guest.setup()]);
 await host.eval("(()=>{const e=document.getElementById('allowOriginalBuffer');if(e.checked){e.checked=false;e.dispatchEvent(new Event('change',{bubbles:true}))}return true})()");
 await host.choose();
 const loaded=await until(async()=>{const h=await host.snapshot();return h.fileReady&&h.width===1920&&h.height===1080&&h.ready>=2&&!h.allowBuffer?h:false},'host actual local 1080p source and no original-file buffer');
 assert.equal(loaded.source,'file');
 // Some app flows auto-create on file selection; otherwise use its ordinary
 // Create Room action, never manipulate the app's state machine.
 if(!loaded.peerOpen)await host.click('createRoom');
 const room=await until(async()=>{const h=await host.snapshot();return h.peerOpen&&h.code&&h.signalCount>0?h:false},'actual app opens synthetic host room');
 console.log('Host opened disposable room via real PeerJS library',room.code);
 await guest.click('joinTab');
 await guest.eval(`(()=>{const e=document.getElementById('roomInput');e.value=${JSON.stringify(room.code)};e.dispatchEvent(new Event('input',{bubbles:true}));return true})()`);
 await guest.click('joinRoom');
 await until(async()=>{const h=await host.snapshot(),g=await guest.snapshot();return h.hostCount===1&&g.guestOpen&&g.signalCount>0&&connected.size===2?true:false},'actual PeerJS room data channel',35000);
 console.log('PASS two actual app processes joined disposable room; real data connection');
 await guest.click('guestWelcomeJoin');
 await guest.eval("(()=>{const e=document.getElementById('qualitySelect');const option=[...e.options].find(x=>x.value==='1080'||x.textContent.includes('1080'));if(option){e.value=option.value;e.dispatchEvent(new Event('change',{bubbles:true}))}return !!option})()");
 if(!(await host.snapshot()).broadcasting)await host.click('startBroadcast');
 await until(async()=>{const h=await host.snapshot(),g=await guest.snapshot();return h.broadcasting&&g.source==='remote'&&g.remote?true:false},'actual app WebRTC broadcast and remote media source',40000);
 if(!(await host.snapshot()).roomWantsPlay)await host.click('playPause');
 // Actual 1080p remote frames, not just a stream object/room code.
 const begin=await until(async()=>{const g=await guest.snapshot(),h=await host.snapshot();return h.roomWantsPlay&&g.hostPlaying&&g.ready>=2&&g.width===1920&&g.height===1080&&g.remote&&(!g.paused)?g:false},'guest real decoded 1080p playback',45000);
 const red=await waitMarker(guest,0);await sleep(1800);
 const moving=await guest.snapshot(),metrics=await guest.stats();
 assert.ok(moving.frames>begin.frames+8,'guest must present advancing frames');
 assert.ok(metrics.some(r=>r.type==='inbound-rtp'&&r.decoded>12&&r.height===1080),'real inbound 1080p decoding stats required');
 assert.ok(metrics.some(r=>r.type==='pair'&&['connected','completed'].includes(r.ice)&&r.local==='host'&&r.remote==='host'),'host-only ICE pair required');
 console.log('PASS actual remote 1080p advancing silent video, red source marker',red,JSON.stringify(metrics));
 // Ordinary host pause and exact shared source clock.
 await host.click('playPause');const before=await host.snapshot();
 console.log('PASS host pause',await pausedClock(before.time));
 await host.seek(18/loaded.duration || 18/42);
 // Duration for host is read from actual media, not shared guest duration.
 let h=await host.snapshot();if(Math.abs(h.time-18)>1.5)await host.eval("window.MarmaladeAddonBridge.seekToTime(18);true");
 console.log('PASS actual host seek at 18s',await pausedClock(18));
 await host.click('playPause');await until(async()=>{const g=await guest.snapshot();return g.hostPlaying&&!g.paused&&g.ready>=2},'guest resumes from host control');
 const green=await waitMarker(guest,1);console.log('PASS remote decoded green source marker after host seek',green);
 // Guest uses same transport messages and host acknowledges command.
 await guest.click('playPause');
 const guestPaused=await until(async()=>{const h=await host.snapshot(),g=await guest.snapshot();return h.paused&&!h.roomWantsPlay&&!g.hostPlaying&&h.ack>0&&!g.pending?{host:h.time,guest:g.sharedTime,ack:h.ack}:false},'guest pause reaches host and is acknowledged');
 console.log('PASS guest pause acknowledged',guestPaused);
 await guest.seek(31/42);
 const guestSeek=await until(async()=>{const h=await host.snapshot(),g=await guest.snapshot();return h.paused&&Math.abs(h.time-31)<1.0&&Math.abs(g.sharedTime-h.time)<1.0&&h.ack>guestPaused.ack&&!g.pending?{host:h.time,guest:g.sharedTime,ack:h.ack}:false},'guest scrubber seek reaches host and is acknowledged');
 console.log('PASS guest seek acknowledged',guestSeek);
 await guest.click('playPause');
 await until(async()=>{const h=await host.snapshot(),g=await guest.snapshot();return h.roomWantsPlay&&g.hostPlaying&&h.ack>guestSeek.ack&&!g.pending},'guest play acknowledged by host');
 const blue=await waitMarker(guest,2);console.log('PASS remote decoded blue source marker after guest seek',blue);
 const finalH=await host.snapshot(),finalG=await guest.snapshot();assert.ok(Math.abs(finalH.time-finalG.expected)<1.5,'local shared clock delta');
 // Finish through app controls; no production rooms ever existed.
 await guest.click('leaveRoom');await host.click('endRoom');
 assert.equal(host.errors.length,0);assert.equal(guest.errors.length,0);
 console.log('PASS actual two-WebView2 1080p local room transport, shared clock, bidirectional seek, decoded color markers; blocked external HTTP requests',host.blocked,guest.blocked,'local signaling peers observed',ever);
}finally{
 // Diagnostic state and stats without capturing any real data.
 for(const page of [host,guest]){if(page.ws){try{console.log(page.label,'final fixture diagnostic',JSON.stringify(await page.snapshot()),JSON.stringify(await page.stats()))}catch{}page.close();}}
 server.close();setTimeout(()=>process.exit(process.exitCode||0),200).unref();
}
