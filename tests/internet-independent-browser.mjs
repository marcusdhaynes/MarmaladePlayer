import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,extname,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';

const dir=mkdtempSync(join(tmpdir(),'marmalade-independent-')),movie=join(dir,'fixture.webm');
execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24','-t','30','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-y',movie]);
const data=readFileSync(movie),root=resolve('.');
const source='https://licensed.fixture/fixture.webm';
const mime={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png'};
const server=createServer((req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html',p=resolve(root,name);
  if(!p.startsWith(root+sep)){res.writeHead(403).end();return;}
  try{res.writeHead(200,{'Content-Type':mime[extname(p)]||'application/octet-stream','Cache-Control':'no-store'});res.end(readFileSync(p));}catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port+'/';
const browser=await chromium.launch({headless:true,...(process.env.MARMALADE_TEST_CHROMIUM?{executablePath:process.env.MARMALADE_TEST_CHROMIUM}:{}),args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
try{
 const h=await browser.newPage({viewport:{width:1280,height:850}}),g=await browser.newPage({viewport:{width:1280,height:850}});
 for(const p of [h,g]){
  await p.route('**/*',async r=>{
   const u=r.request().url();
   if(u===url+'relay-config.json')return r.fulfill({contentType:'application/json',body:JSON.stringify({iceServers:[{urls:'turn:fixture.invalid:3478',username:'fixture',credential:'fixture'}]})});
   if(u.startsWith(url))return r.continue();
   if(u===source){
    const range=r.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/);
    if(range){const start=+range[1],end=Math.min(data.length-1,range[2]?+range[2]:data.length-1);return r.fulfill({status:206,contentType:'video/webm',headers:{'Content-Range':`bytes ${start}-${end}/${data.length}`,'Accept-Ranges':'bytes'},body:data.subarray(start,end+1)});}
    return r.fulfill({contentType:'video/webm',body:data,headers:{'Accept-Ranges':'bytes'}});
   }
   if(u.includes('peerjs@'))return r.fulfill({contentType:'application/javascript',body:'window.roomCreates=0;window.Peer=class {constructor(id){this.id=id;this.open=false;this.handlers={};window.roomCreates++;setTimeout(()=>{this.open=true;this.handlers.open?.(id);},10);} on(e,fn){this.handlers[e]=fn;} destroy(){this.destroyed=true;this.open=false;}};'});
   return r.abort();
  });
  await p.goto(url,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>!!window.MarmaladeAddonBridge);
 }
 for(const width of [1280,390,320]){
  await h.setViewportSize({width,height:850});
  const a=await h.locator('#internetSource').boundingBox(),b=await h.locator('#marmaladeAccount').boundingBox();
  assert(a&&b&&Math.abs(a.width-b.width)<1&&Math.abs(a.height-b.height)<1,'Internet control matches adjacent account button: '+JSON.stringify({width,a,b}));
 }
 await h.setViewportSize({width:1280,height:850});
 h.once('dialog',d=>d.accept(source));
 await h.locator('#internetSource').click();
 const video='#internetVideo>video';
 await h.waitForFunction(()=>document.querySelector('#internetVideo>video')?.readyState>=2);
 await h.waitForFunction(()=>!document.getElementById('playPause').disabled&&window.MarmaladeAddonBridge.state.peer?.open&&!document.getElementById('hostActive').hidden);
 const inviteCode=await h.evaluate(()=>({code:window.MarmaladeAddonBridge.state.code,link:document.querySelector('#inviteLink').value,creates:window.roomCreates}));
 assert.match(inviteCode.code,/^[A-Z2-9]{12}$/);assert.equal(inviteCode.creates,1);assert.equal(new URL(inviteCode.link).searchParams.get('room'),inviteCode.code);
 console.log('PASS supported source automatically registers one existing room and presents its invite URL');
 const stage=await h.locator('#internetVideo').boundingBox();
 assert(stage&&stage.width>100&&stage.height>100);
 await h.mouse.click(stage.x+stage.width/2,stage.y+stage.height/2);
 await h.waitForFunction(()=>!document.querySelector('#internetVideo>video').paused);
 assert.equal(h.context().pages().length,1,'independent host needs no source tab');
 await g.evaluate(()=>{const s=window.MarmaladeAddonBridge.state;s.role='guest';s.guestConn={open:true,send(d){(window.testCommands??=[]).push(d);}};s.guestWelcomeConfirmed=true;});
 async function sync(){const packet=await h.evaluate(()=>window.MarmaladeInternet.packet());await g.evaluate(p=>window.MarmaladeInternet.receive(p),packet);}
 const start=Date.now();
 do{await sync();await g.waitForTimeout(450);}while(Date.now()-start<3500);
 const sample=await Promise.all([h,g].map(p=>p.locator(video).evaluate(v=>({time:v.currentTime,paused:v.paused,w:v.videoWidth,url:v.currentSrc}))));
 for(const s of sample){assert.equal(s.url,source);assert.equal(s.paused,false);assert.equal(s.w,320);}
 assert(Math.abs(sample[0].time-sample[1].time)<.45,'independent video clocks: '+JSON.stringify(sample));
 // Sample multiple fresh packets over time instead of measuring a single lucky moment.
 const drifts=[Math.abs(sample[0].time-sample[1].time)];
 for(let i=0;i<5;i++){await sync();await g.waitForTimeout(450);const times=await Promise.all([h,g].map(p=>p.locator(video).evaluate(v=>v.currentTime)));drifts.push(Math.abs(times[0]-times[1]));}
 assert(Math.max(...drifts)<.45,'sustained independent sync: '+JSON.stringify(drifts));
 assert.equal(g.context().pages().length,1,'independent guest needs no source tab');
 for(const p of [h,g]){await p.waitForFunction(()=>document.querySelector('#broadcastToggle').dataset.internetPlayback==='shared');assert.equal(await p.locator('#broadcastToggle').getAttribute('aria-pressed'),'false');assert.equal(await p.locator('#broadcastToggle').evaluate(b=>getComputedStyle(b).color),'rgb(145, 210, 255)');assert.equal(await p.locator('#internetStopMirror').count(),0);}
 // The app's real host-state and guest-command paths, relayed with a fixed
 // 25 ms one-way delay. Do not call the guest reconcile timer manually.
 for(const page of [h,g]){
  assert.equal(await page.locator('#internetOpen').count(),0);
  assert.equal(await page.locator('#internetActions').isVisible(),false);
  await page.locator(video).evaluate(v=>{window.videoEvents=[];for(const e of ['play','pause'])v.addEventListener(e,()=>window.videoEvents.push({type:e,at:Date.now()}));});
 }
 await h.exposeFunction('deliverState',async d=>{if(d.mediaKind!=='internet')return;await new Promise(r=>setTimeout(r,25));await g.evaluate(p=>window.MarmaladeInternet.receive(p),d);});
 await g.exposeFunction('deliverCommand',async d=>{if(d.type!=='internet-command')return;await new Promise(r=>setTimeout(r,25));await h.evaluate(c=>window.MarmaladeInternet.hostCommand(c),d);});
 await h.evaluate(()=>{window.MarmaladeAddonBridge.state.connections.set('fixture-guest',{conn:{open:true,peer:'fixture-guest',send:d=>void window.deliverState(d)}});});
 await g.evaluate(()=>{window.MarmaladeAddonBridge.state.guestConn.send=d=>{(window.testCommands??=[]).push(d);void window.deliverCommand(d);};});
 async function measureControl(page,action){
  await Promise.all([h,g].map(p=>p.evaluate(()=>{window.videoEvents.length=0;})));
  const clickedAt=await page.evaluate(()=>{const b=document.querySelector('#playPause');const now=Date.now();b.click();return now;});
  await Promise.all([h,g].map(p=>p.waitForFunction(a=>window.videoEvents.some(e=>e.type===a),action,{timeout:4000})));
  const times=await Promise.all([h,g].map(p=>p.evaluate(a=>window.videoEvents.find(e=>e.type===a).at,action)));
  const max=Math.max(...times)-clickedAt;
  assert(max<350,'room control round trip '+action+' '+JSON.stringify({max,times,clickedAt}));
  console.log('PASS shared picture '+action+' via '+(page===h?'host':'guest')+' button in '+max+'ms (25ms simulated one-way relay)');
 }
 await measureControl(h,'pause');
 await Promise.all([h,g].map(p=>p.waitForFunction(()=>document.querySelector('#broadcastToggle').dataset.internetPlayback==='')));
 await measureControl(g,'play');
 await Promise.all([h,g].map(p=>p.waitForFunction(()=>document.querySelector('#broadcastToggle').dataset.internetPlayback==='shared')));
 // Stop synthetic auto-relay before exercising the previous independent
 // picture-click fixture, which explicitly forwards the guest command.
 await h.evaluate(()=>window.MarmaladeAddonBridge.state.connections.delete('fixture-guest'));
 await g.evaluate(()=>{window.testCommands=[];window.MarmaladeAddonBridge.state.guestConn.send=d=>(window.testCommands??=[]).push(d);});

 const guestStage=await g.locator('#internetVideo').boundingBox();
 await g.mouse.click(guestStage.x+guestStage.width/2,guestStage.y+guestStage.height/2);
 await g.waitForFunction(()=>window.testCommands?.some(d=>d.type==='internet-command'&&d.action==='pause'));
 const guestCommand=await g.evaluate(()=>window.testCommands.find(d=>d.type==='internet-command'&&d.action==='pause'));
 await h.evaluate(c=>window.MarmaladeInternet.hostCommand(c),guestCommand);
 await h.waitForFunction(()=>document.querySelector('#internetVideo>video').paused);
 for(let i=0;i<4;i++){await sync();await g.waitForTimeout(350);}
 await g.waitForFunction(()=>document.querySelector('#internetVideo>video').paused);
 await g.evaluate(()=>{window.controlRequests=0;window.addEventListener('message',e=>{if(e.data?.source==='marmalade-sync-page'&&e.data.action==='read')window.controlRequests++;});window.MarmaladeInternet.receive({internet:{url:'https://licensed.fixture/watch',kind:'external',id:'external-no-tab'},clock:{seq:1,time:2,playing:true,rate:1,duration:20}});});
 await g.evaluate(()=>{window.externalPopouts=0;window.open=()=>{window.externalPopouts++;return null;};window.MarmaladeInternet.open();document.getElementById('internetSource').click();window.postMessage({source:'marmalade-sync-extension',type:'sync-mirror-error',error:'Stale capture notice'},location.origin);});
 await g.waitForTimeout(4100);
 assert.equal(await g.evaluate(()=>window.externalPopouts),0,'unattached external guest must not open any tab when joining or clicking internet control');
 assert.equal(await g.locator('#internetMirror').count(),0);
 assert.equal(await g.locator('#internetStopMirror').count(),0);
 assert.equal(await g.evaluate(()=>window.controlRequests),0,'unattached guest must not poll absent extension');
 assert.match(await g.locator('#internetNotice').textContent(),/Independent playback is unavailable/);
 assert.equal(await g.locator('#playPause').isDisabled(),true);
 // Test the supported official provider adapter's asynchronous callbacks without
 // obtaining or playing any third-party movie. Its public API mock delays
 // the confirmation by 60ms, so a stale synchronous read is not enough.
 for(const page of [h,g])await page.evaluate(()=>{
  window.providerEvents=[];
  window.YT={Player:class{
   constructor(m,o){this.state=2;this.time=0;this.since=Date.now();this.rate=1;this.events=o.events;this.timer=null;window.provider=this;setTimeout(()=>o.events.onReady?.({target:this}),30);}
   getCurrentTime(){return this.time+(this.state===1?(Date.now()-this.since)/1000*this.rate:0);}
   getPlayerState(){return this.state;}
   getPlaybackRate(){return this.rate;}
   getDuration(){return 30;}
   seekTo(t){this.time=t;this.since=Date.now();}
   setPlaybackRate(r){this.time=this.getCurrentTime();this.since=Date.now();this.rate=r;this.events.onPlaybackRateChange?.({data:r,target:this});}
   setState(next){if(this.state===next)return;clearTimeout(this.timer);this.timer=setTimeout(()=>{this.time=this.getCurrentTime();this.since=Date.now();this.state=next;window.providerEvents.push({type:next===1?'play':'pause',at:Date.now()});this.events.onStateChange?.({data:next,target:this});},60);}
   playVideo(){this.setState(1);}
   pauseVideo(){this.setState(2);}
   destroy(){clearTimeout(this.timer);}
  }};
 });
 await h.evaluate(()=>window.MarmaladeAddonBridge.state.connections.set('fixture-guest',{conn:{open:true,peer:'fixture-guest',send:d=>void window.deliverState(d)}}));
 await g.evaluate(()=>{window.MarmaladeAddonBridge.state.guestConn.send=d=>void window.deliverCommand(d);});
 h.once('dialog',d=>d.accept('https://www.youtube.com/watch?v=abcdefghijk'));
 await h.locator('#internetSource').click();
 await Promise.all([h,g].map(p=>p.waitForFunction(()=>window.provider&&window.MarmaladeInternet.clock()?.duration===30)));
 for(const p of [h,g])assert.equal(await p.locator('#internetActions').isVisible(),false,'provider success notice hidden');
 async function measureProvider(page,action){
  await Promise.all([h,g].map(p=>p.evaluate(()=>{window.providerEvents.length=0;})));
  const clickedAt=await page.evaluate(()=>{const b=document.querySelector('#playPause');const now=Date.now();b.click();return now;});
  await Promise.all([h,g].map(p=>p.waitForFunction(a=>window.providerEvents.some(e=>e.type===a),action,{timeout:4000})));
  const times=await Promise.all([h,g].map(p=>p.evaluate(a=>window.providerEvents.find(e=>e.type===a).at,action)));
  const max=Math.max(...times)-clickedAt;assert(max<400,'provider command should propagate on confirmed callback '+JSON.stringify({action,max}));
  console.log('PASS official provider API mock '+action+' via '+(page===h?'host':'guest')+' in '+max+'ms');
 }
 await measureProvider(h,'play');
 await measureProvider(g,'pause');
 // A privacy-enhanced official embed is a supported source, retains its
 // provider domain, and is not mistaken for an arbitrary third-party page.
 h.once('dialog',d=>d.accept('https://www.youtube-nocookie.com/embed/abcdefghijk'));
 await h.locator('#internetSource').click();
 await Promise.all([h,g].map(p=>p.waitForFunction(()=>document.querySelector('#internetVideo>iframe')?.src.startsWith('https://www.youtube-nocookie.com/embed/abcdefghijk?')&&window.MarmaladeInternet.packet().internet.kind==='youtube')));
 for(const p of [h,g]){
  assert.equal(await p.locator('#internetNotice').isVisible(),false);
  assert.equal(await p.locator('#internetVideo>iframe').evaluate(f=>new URL(f.src).searchParams.get('enablejsapi')),'1');
  assert.equal(await p.locator('#internetVideo>iframe').evaluate(f=>new URL(f.src).searchParams.get('origin')),new URL(url).origin);
 }
 await measureProvider(h,'play');
 await measureProvider(g,'pause');
 console.log('PASS official privacy-enhanced iframe and synchronized controls with original provider domain preserved');
 await g.evaluate(()=>window.provider.events.onError({data:150,target:window.provider}));
 assert.match(await g.locator('#internetNotice').textContent(),/owner does not permit embedding/);
 assert.equal(await g.context().pages().length,1,'provider restriction never opens another tab');



 // Official Vimeo adapter contract, using an isolated provider API mock.
 // No third-party movie or private credentials are fetched.
 for(const page of [h,g])await page.evaluate(()=>{
  window.providerEvents=[];
  window.Vimeo={Player:class{
   constructor(frame){this.frame=frame;this.time=0;this.paused=true;this.since=Date.now();this.rate=1;this.events={};window.vimeoPlayer=this;}
   on(e,fn){this.events[e]=fn;}
   async ready(){await new Promise(r=>setTimeout(r,30));}
   async getCurrentTime(){return this.time+(!this.paused?(Date.now()-this.since)/1000*this.rate:0);}
   async getPaused(){return this.paused;}
   async getEnded(){return false;}
   async getPlaybackRate(){return this.rate;}
   async getDuration(){return 30;}
   async setCurrentTime(t){this.time=t;this.since=Date.now();return t;}
   async setPlaybackRate(r){this.time=await this.getCurrentTime();this.since=Date.now();this.rate=r;return r;}
   async change(paused){if(this.paused===paused)return;await new Promise(r=>setTimeout(r,60));this.time=await this.getCurrentTime();this.since=Date.now();this.paused=paused;window.providerEvents.push({type:paused?'pause':'play',at:Date.now()});this.events[paused?'pause':'play']?.();}
   play(){return this.change(false);}
   pause(){return this.change(true);}
   async destroy(){this.frame.remove();this.destroyed=true;}
  }};
 });
 h.once('dialog',d=>d.accept('https://vimeo.com/123456'));
 await h.locator('#internetSource').click();
 await Promise.all([h,g].map(p=>p.waitForFunction(()=>window.vimeoPlayer&&window.MarmaladeInternet.clock()?.duration===30&&window.MarmaladeInternet.packet().internet.kind==='vimeo')));
 for(const p of [h,g]){
  assert.equal(await p.locator('#internetVideo>iframe').evaluate(f=>f.src),'https://player.vimeo.com/video/123456');
  assert.equal(await p.locator('#internetNotice').isVisible(),false);
  assert.equal(p.context().pages().length,1);
 }
 await measureProvider(h,'play');
 await measureProvider(g,'pause');
 await h.evaluate(()=>window.MarmaladeInternet.command('seek',12));
 await Promise.all([h,g].map(p=>p.waitForFunction(async()=>Math.abs(await window.vimeoPlayer.getCurrentTime()-12)<.5)));
 await g.evaluate(()=>window.vimeoPlayer.events.error({name:'PrivacyError'}));
 assert.match(await g.locator('#internetNotice').textContent(),/owner restricts playback or embedding/);
 console.log('PASS official Vimeo adapter mock: independent host/guest controls, no source tab, privacy restriction preserved');
  // Simulate a user-selected existing native Watch Together attachment
 // carrying only source URL and permitted playback metadata. The independently
 // decoded generated file, not a mirror, must start near the original time.
 const original=await browser.newPage();
 await original.route(source,r=>{
  const range=r.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/);
  if(range){const start=+range[1],end=Math.min(data.length-1,range[2]?+range[2]:data.length-1);return r.fulfill({status:206,contentType:'video/webm',headers:{'Content-Range':`bytes ${start}-${end}/${data.length}`,'Accept-Ranges':'bytes'},body:data.subarray(start,end+1)});}
  return r.fulfill({contentType:'video/webm',body:data,headers:{'Accept-Ranges':'bytes'}});
 });
 await original.goto(source,{waitUntil:'domcontentloaded'});
 await original.waitForFunction(()=>document.querySelector('video')?.readyState>=2);
 await original.locator('video').evaluate(async v=>{v.currentTime=11;await v.play();});
 await h.exposeFunction('nativeSelectionControl',action=>original.locator('video').evaluate((v,a)=>{if(a==='pause')v.pause();return {time:v.currentTime,playing:!v.paused,rate:v.playbackRate,duration:v.duration,buffering:false,ad:false};},action));
 await h.evaluate(url=>{
  window.selectionMessages=[];window.chrome=window.chrome||{};
  const reply=(d,result)=>setTimeout(()=>window.postMessage({source:'minternet-marmalade',id:d.id,ok:true,result},location.origin),15);
  window.chrome.webview={postMessage(raw){const d=typeof raw==='string'?JSON.parse(raw):raw;window.selectionMessages.push(d);
   if(d.action==='read'||d.action==='pause')void window.nativeSelectionControl(d.action).then(result=>reply(d,result));
  }};
  window.postMessage({source:'minternet-marmalade',type:'selected',url,session:'0123456789abcdef0123456789abcdef',protocol:2},location.origin);
 },source);
 await Promise.all([h,g].map(p=>p.waitForFunction(u=>{const v=document.querySelector('#internetVideo>video');return v?.currentSrc===u&&v.videoWidth===320&&!v.paused&&v.currentTime>=10.8&&v.currentTime<17;},source,{timeout:12000})));
 await h.waitForFunction(()=>window.selectionMessages.some(d=>d.action==='detach'),null,{timeout:5000});
 const msgs=await h.evaluate(()=>window.selectionMessages);
 assert(msgs.some(d=>d.action==='ack-selection'&&d.expectedUrl===source));
 assert(msgs.some(d=>d.action==='pause'&&d.expectedUrl===source));
 assert(!msgs.some(d=>d.action==='mirror-offer'));
 assert.equal(await original.locator('video').evaluate(v=>v.paused),true,'original source actually paused');
 await original.close();
 const beforeClose=await g.locator(video).evaluate(v=>v.currentTime);
 await g.waitForFunction(t=>document.querySelector('#internetVideo>video').currentTime>t+.35,beforeClose,{timeout:3500});
 const selectionRoom=await h.evaluate(()=>window.MarmaladeInternet.packet().internet.id);
 await h.evaluate(url=>window.postMessage({source:'minternet-marmalade',type:'selected',url,session:'0123456789abcdef0123456789abcdef',protocol:2},location.origin),source);
 await h.waitForTimeout(200);
 assert.equal(await h.evaluate(()=>window.MarmaladeInternet.packet().internet.id),selectionRoom,'duplicate native selection must not replace room source');
 console.log('PASS native Watch Together selects independent direct video at original clock, pauses and closes real original source, both room players continue');
 // Legacy or current Chromium extension bridge must likewise use the
 // recognized official URL, and acknowledge independent playback.
 await h.evaluate(()=>{
  window.extensionSelectionMessages=[];
  window.addEventListener('message',e=>{const d=e.data;if(d?.source!=='marmalade-sync-page')return;window.extensionSelectionMessages.push(d);
   if(d.action==='read'||d.action==='pause')setTimeout(()=>window.postMessage({source:'marmalade-sync-extension',id:d.id,ok:true,result:{time:7,playing:d.action==='read',rate:1,duration:30,buffering:false,ad:false}},location.origin),15);
  });
  window.postMessage({source:'marmalade-sync-extension',type:'sync-selected-source',url:'https://youtu.be/abcdefghijk',selectionId:'supported-provider-fixture'},location.origin);
 });
 await Promise.all([h,g].map(p=>p.waitForFunction(()=>window.MarmaladeInternet.clock()?.playing&&window.provider?.getPlayerState()===1&&window.provider.getCurrentTime()>=6.8&&window.provider.getCurrentTime()<13,null,{timeout:12000})));
 await h.waitForFunction(()=>window.extensionSelectionMessages.some(d=>d.action==='pause'),null,{timeout:5000});
 const ext=await h.evaluate(()=>window.extensionSelectionMessages);
 assert(ext.some(d=>d.action==='ack-selection'&&d.independent===true));
 assert.equal(await h.evaluate(()=>window.MarmaladeInternet.packet().internet.url),'https://www.youtube.com/watch?v=abcdefghijk');
 assert.equal(await g.evaluate(()=>window.MarmaladeInternet.clock().playing),true);
 console.log('PASS extension Watch Together selects independent official provider URL and seeds current time without mirroring');
 // A deliberate local attachment can fail on either participant. There is
 // never a second capture button, an automatic popout, or a phantom stop.
 await h.evaluate(()=>window.postMessage({source:'marmalade-sync-extension',type:'sync-selected-source',url:'https://licensed.fixture/failed-capture',selectionId:'failed-host-fixture'},location.origin));
 await g.waitForFunction(()=>window.MarmaladeInternet.packet().internet.url==='https://licensed.fixture/failed-capture');
 await g.evaluate(()=>window.postMessage({source:'marmalade-sync-extension',type:'sync-selected-source',url:'https://licensed.fixture/failed-capture',selectionId:'failed-guest-fixture'},location.origin));
 for(const page of [h,g]){
   await page.waitForFunction(()=>document.querySelector('#internetNotice').textContent.includes('Connecting'));
   await page.evaluate(()=>{window.failurePopouts=0;window.open=()=>{window.failurePopouts++;return null;};window.postMessage({source:'marmalade-sync-extension',type:'sync-mirror-error',error:'Fixture capture denied'},location.origin);});
   await page.waitForFunction(()=>document.querySelector('#internetNotice').textContent.includes('Fixture capture denied'));
   assert.equal(await page.locator('#internetMirror').count(),0);
   assert.equal(await page.locator('#internetStopMirror').count(),0);
   assert.equal(await page.locator('#internetLocalMirror').count(),0);
   assert.equal(await page.evaluate(()=>window.failurePopouts),0);
 }
 console.log('PASS host and guest attached capture failures retain honest status without retry or popout');

 assert.equal(await h.evaluate(()=>window.roomCreates),1,'source handoffs and changes must reuse one signaled room');
 assert.equal(await h.evaluate(()=>window.MarmaladeAddonBridge.state.code),inviteCode.code);
 console.log('PASS responsive button parity, real picture click play/pause, independent two-player video clocks and honest unavailable external source',sample,'sustained drift seconds',drifts);
}finally{await browser.close();server.close();rmSync(dir,{recursive:true,force:true});}
