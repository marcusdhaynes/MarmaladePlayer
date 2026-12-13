// Real WebRTC loopback. Deliberately reject optional sender features, as some
// browsers do, then check what a separate peer actually decodes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {chromium, firefox, webkit} from 'playwright';
const html=readFileSync(process.env.MARMALADE_QUALITY_HTML||new URL('../index.html',import.meta.url),'utf8');
const start=html.indexOf('  async function tuneGuest(entry)');
const source=html.slice(start,html.indexOf('  function refreshCaptureWork()',start));
const captureStart=html.indexOf('  function openVideoCanvasStream(');
assert.ok(captureStart>=0,'qualification must use the app canvas capture helper');
const captureSource=html.slice(captureStart,html.indexOf('  // Base capture remains',captureStart));
async function exercise({source,captureSource,options}){
   const openCanvas=new Function(captureSource+'\nreturn openVideoCanvasStream;')();
   let localPreview=null;
   const delay=ms=>new Promise(r=>setTimeout(r,ms));
   const captures=[];
   const getTrack=height=>{
    const c=document.createElement('canvas');c.width=Math.round(height*16/9);c.height=height;
    c.style.cssText='display:block;width:160px;height:90px';
    document.body.append(c);
    const cx=c.getContext('2d');let f=0,track=null,manual=false;
    const paint=()=>{cx.fillStyle='#d02020';cx.fillRect(0,0,c.width,c.height);cx.fillStyle='white';
      cx.fillRect((f++*12)%(c.width-50),c.height/3,50,c.height/4);
      if(manual)track.requestFrame();
    };
    // Match the app's one-frame-per-paint clock, rather than asking two
    // independent 24 fps timers to align. Keep the paced fallback too.
    paint();
    if(options.captureMode==='automatic'||options.captureMode==='fixed'){
      track=(options.captureMode==='automatic'?c.captureStream():c.captureStream(24)).getVideoTracks()[0];
    }else ({track,manual}=openCanvas(c,24));
    if(!track)throw Error('Canvas delivered no video track at '+height+'p');
    paint();const timer=setInterval(paint,1000/24);
    if('contentHint' in track)track.contentHint='detail';
    captures.push({track,timer,height,width:c.width,c,manual,paints:()=>f});return track;
   };
   const a=new RTCPeerConnection({iceServers:[]}),b=new RTCPeerConnection({iceServers:[]});
   const native=getTrack(1080),nativeSender=a.addTrack(native);
   if(options.preview){
    localPreview=document.createElement('video');localPreview.muted=true;localPreview.playsInline=true;
    localPreview.autoplay=true;localPreview.srcObject=new MediaStream([native]);document.body.append(localPreview);
    void localPreview.play().catch(()=>{});
   }
   const receiver=document.createElement('video');receiver.autoplay=true;receiver.muted=true;receiver.playsInline=true;
   document.body.append(receiver);
   const aCandidates=[],bCandidates=[];
   a.onicecandidate=e=>{if(e.candidate){if(b.remoteDescription)void b.addIceCandidate(e.candidate).catch(()=>{});else aCandidates.push(e.candidate);}};
   b.onicecandidate=e=>{if(e.candidate){if(a.remoteDescription)void a.addIceCandidate(e.candidate).catch(()=>{});else bCandidates.push(e.candidate);}};
   let playError=null;
   b.ontrack=e=>{
    receiver.srcObject=new MediaStream([e.track]);
    const play=()=>{void receiver.play().catch(err=>{playError=String(err);});};
    e.track.addEventListener('unmute',play,{once:true});play();
   };
   const diagnostic=async()=>{
    const summary=async(pc,direction)=>{
     const reports=await pc.getStats();let sample=null;
     reports.forEach(r=>{if(r.type===direction+'-rtp'&&(r.kind==='video'||r.mediaType==='video'))sample={
      codec:reports.get(r.codecId)?.mimeType,encoded:r.framesEncoded,decoded:r.framesDecoded,dropped:r.framesDropped,
      sent:r.packetsSent,received:r.packetsReceived,limit:r.qualityLimitationReason,frameHeight:r.frameHeight
     };});return {ice:pc.iceConnectionState,state:pc.connectionState,sample};
    };
    return {send:await summary(a,'outbound'),receive:await summary(b,'inbound'),playError,ready:receiver.readyState,
      paused:receiver.paused,preview:localPreview&&{height:localPreview.videoHeight,ready:localPreview.readyState,
      presented:localPreview.getVideoPlaybackQuality?.().totalVideoFrames},captures:captures.map(x=>({manual:x.manual,paints:x.paints(),height:x.height}))};
   };
   try{
    await a.setLocalDescription(await a.createOffer());await b.setRemoteDescription(a.localDescription);
    for(const c of aCandidates)await b.addIceCandidate(c);
    await b.setLocalDescription(await b.createAnswer());await a.setRemoteDescription(b.localDescription);
    for(const c of bCandidates)await a.addIceCandidate(c);
    const sender={get track(){return nativeSender.track;},replaceTrack:t=>nativeSender.replaceTrack(t),getParameters:()=>nativeSender.getParameters(),
      async setParameters(p){if(!options.exactFallback&&p.encodings[0].scaleResolutionDownBy>1)throw Error('Sender scaling unavailable (fixture)');await nativeSender.setParameters(p);}};
    const pc={getSenders:()=>[sender],signalingState:'stable',getTransceivers:()=>[]};
    const entry={call:{peerConnection:pc},conn:{open:true},phoneOnCopy:false,qualityStepsDown:0};
    const state={connections:new Map([['guest',entry]]),lowCompatCaptures:new Map(),nativeCapture:{getVideoTracks:()=>[native]},source:'file'};
    const current={height:1080,id:'1080',bitrate:8_000_000,fps:24},reports=[];
    const exact=height=>{const track=getTrack(height);state.lowCompatCaptures.set(height,captures.at(-1));return track;};
    const args={STREAM_HEIGHT:540,STREAM_WIDTH:960,state,media:{videoWidth:1920},sourceHeight:()=>1080,levelForGuest:()=>current,
      sendLevelForGuest:()=>entry.qualityStepsDown?{height:720,id:'720',bitrate:4_000_000}:current,
      getHighVideoTrack:(_,force)=>force?getTrack(1080):native,getLowCompatCapture:exact,getCompatCanvasTrack:exact,
      requestedVideoBitrate:()=>entry.phoneOnCopy?300_000:entry.qualityStepsDown?4_000_000:8_000_000,budgetForGuest:(_,rate)=>rate,
      applyContentHint:()=>{},applyVideoCodecPreferences:()=>{},refreshCaptureWork:()=>{},send:(_,data)=>reports.push(data)};
    const tune=new Function(...Object.keys(args),source+'\nreturn tuneGuest;')(...Object.values(args));
    const waitFor=async height=>{
      const deadline=performance.now()+11000;
      let streak=0;
      while(streak<4&&performance.now()<deadline){
        await delay(100);
        streak=receiver.videoHeight===height?streak+1:0;
      }
      if(streak<4)throw Error('Expected stable '+height+'p; decoded '+receiver.videoHeight+'p '+JSON.stringify(await diagnostic()));
    };
    const measureFps=async()=>{
      if(!receiver.requestVideoFrameCallback)return null;
      let count=0,active=true,tag;
      const tick=()=>{if(active){count++;tag=receiver.requestVideoFrameCallback(tick);}};
      tag=receiver.requestVideoFrameCallback(tick);
      const start=performance.now();
      await delay(2000);active=false;
      receiver.cancelVideoFrameCallback?.(tag);
      return Math.round(count*1000/(performance.now()-start)*10)/10;
    };
    await tune(entry);
    await waitFor(1080);
    const initialFps=await measureFps();
    if(options.diagnose)return {initialFps,diagnostic:await diagnostic()};
    entry.phoneOnCopy=!!options.standby;entry.captureRescue=!!options.exactFallback;entry.qualityStepsDown=options.standby?0:1;entry.applied='';
    await tune(entry);
    await waitFor(options.target);
    const canvas=document.createElement('canvas');canvas.width=canvas.height=8;
    const ctx=canvas.getContext('2d');ctx.drawImage(receiver,0,0,8,8);
    const pixel=[...ctx.getImageData(0,0,1,1).data];
    const capture=captures.find(x=>x.track===nativeSender.track);
    const sample={captureHeight:capture?.height,captureWidth:capture?.width,decodedHeight:receiver.videoHeight,pixel,bitrate:nativeSender.getParameters().encodings[0].maxBitrate,reportedHeight:reports.at(-1)?.height};
    entry.phoneOnCopy=false;entry.captureRescue=false;entry.qualityStepsDown=0;entry.applied='';
    await tune(entry);
    await waitFor(1080);
    return {...sample,recoveredHeight:receiver.videoHeight,initialFps,recoveredFps:await measureFps(),browser:navigator.userAgent,diagnostic:await diagnostic()};
   }finally{localPreview?.remove();receiver.remove();a.close();b.close();for(const {track,timer,c} of captures){clearInterval(timer);track.stop();c.remove();}}
}

const config=process.env.MARMALADE_BROWSER||'chromium';
const server=createServer((req,res)=>res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><title>Video sender qualification</title>'));
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
const url='http://127.0.0.1:'+server.address().port;
let close=async()=>{},evaluate;
try{
 if(config==='safari'){
   const {Builder}=await import('selenium-webdriver');
   const driver=await new Builder().forBrowser('safari').build();
   close=()=>driver.quit();
   await driver.manage().setTimeouts({script:50000});
   await driver.get(url);
   evaluate=async args=>{
     const result=await driver.executeAsyncScript(
       'const [input,done]=arguments;('+exercise.toString()+')(input).then(value=>done({value}),e=>done({error:String(e)}));',args);
     if(result.error)throw Error(result.error);
     return result.value;
   };
 }else if(config==='minternet'){
   const endpoint=process.env.MINTERNET_QUALITY_CDP;
   assert.equal(endpoint,'http://127.0.0.1:19226','Minternet fixture must use its disposable loopback browser');
   const browser=await chromium.connectOverCDP(endpoint,{timeout:30000});
   close=()=>browser.close();
   let page;const until=Date.now()+45000;
   while(!page&&Date.now()<until){
     page=browser.contexts().flatMap(c=>c.pages()).find(p=>p.url().startsWith('https://example.com'));
     if(!page)await new Promise(r=>setTimeout(r,250));
   }
   assert.ok(page,'Minternet did not open its website tab');
   await page.goto(url);
   assert.ok(await page.evaluate(()=>!!window.chrome?.webview),'expected an actual Minternet WebView2 website tab');
   evaluate=args=>page.evaluate(exercise,args);
 }else{
   const engine=config==='firefox'?firefox:config==='webkit'?webkit:chromium;
   const options={headless:true};
   if(['chrome','msedge'].includes(config))options.channel=config;
   if(config==='brave')options.executablePath=process.env.BRAVE_BINARY||'/usr/bin/brave-browser';
   const browser=await engine.launch(options);close=()=>browser.close();
   const page=await browser.newPage();await page.goto(url);
   console.log('Actual browser:',config,browser.version());
   evaluate=args=>page.evaluate(exercise,args);
 }
 if(process.env.MARMALADE_SAFARI_DIAGNOSTICS==='1'){
   assert.equal(config,'safari');
   for(const captureMode of ['app','automatic','fixed']){
     for(const preview of [false,true]){
       try{
         const sample=await evaluate({source,captureSource,options:{captureMode,preview,diagnose:true}});
         console.log('Safari capture diagnostic',JSON.stringify({captureMode,preview,sample}));
       }catch(error){
         console.log('Safari capture diagnostic',JSON.stringify({captureMode,preview,error:error.message}));
       }
     }
   }
 }else for(const options of [
   {name:'1080p to 720p and back',target:720,bps:4_000_000},
   {name:'1080p to standby and back',target:360,bps:300_000,standby:true},
   {name:'Exact-sized 720p canvas fallback',target:720,bps:4_000_000,exactFallback:true}
 ]){
   const sample=await evaluate({source,captureSource,options});
   console.log(config,options.name,JSON.stringify(sample));
   if(options.exactFallback)assert.equal(sample.captureWidth*sample.captureHeight,921600,'fallback should not paint a 1080p source');
   assert.equal(sample.decodedHeight,options.target);
   assert.equal(sample.reportedHeight,options.target);
   assert.equal(sample.bitrate,options.bps);
   assert.equal(sample.recoveredHeight,1080);
   if(sample.recoveredFps!=null)assert.ok(sample.recoveredFps>=16,'recovered 1080p must decode moving video at a usable cadence');
   assert.ok(sample.pixel[0]>100&&sample.pixel[0]>sample.pixel[1]*2,'decoded moving video must not be black');
 }
}finally{try{await close();}finally{server.close();}}
