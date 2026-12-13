// Real WebRTC loopback. Deliberately reject optional sender features, as some
// browsers do, then check what a separate peer actually decodes.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright';
const html=readFileSync(process.env.MARMALADE_QUALITY_HTML||new URL('../index.html',import.meta.url),'utf8');
const start=html.indexOf('  async function tuneGuest(entry)');
const source=html.slice(start,html.indexOf('  function refreshCaptureWork()',start));
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage();
 for(const options of [{name:'adaptive fallback',target:720,bps:4_000_000},{name:'video standby',target:360,bps:300_000,standby:true}]){
  const sample=await page.evaluate(async({source,options})=>{
   const delay=ms=>new Promise(r=>setTimeout(r,ms));
   const captures=[];
   const getTrack=height=>{
    const c=document.createElement('canvas');c.width=Math.round(height*16/9);c.height=height;
    const cx=c.getContext('2d');let f=0;
    const paint=()=>{cx.fillStyle='#d02020';cx.fillRect(0,0,c.width,c.height);cx.fillStyle='white';
      cx.fillRect((f++*12)%(c.width-50),c.height/3,50,c.height/4);};
    paint();const timer=setInterval(paint,1000/24);
    const track=c.captureStream(24).getVideoTracks()[0];
    captures.push({track,timer,height,width:c.width});return track;
   };
   const a=new RTCPeerConnection({iceServers:[]}),b=new RTCPeerConnection({iceServers:[]});
   const native=getTrack(1080),nativeSender=a.addTrack(native);
   const receiver=document.createElement('video');receiver.autoplay=true;receiver.muted=true;receiver.playsInline=true;
   document.body.append(receiver);
   const aCandidates=[],bCandidates=[];
   a.onicecandidate=e=>{if(e.candidate){if(b.remoteDescription)void b.addIceCandidate(e.candidate).catch(()=>{});else aCandidates.push(e.candidate);}};
   b.onicecandidate=e=>{if(e.candidate){if(a.remoteDescription)void a.addIceCandidate(e.candidate).catch(()=>{});else bCandidates.push(e.candidate);}};
   b.ontrack=e=>{receiver.srcObject=new MediaStream([e.track]);void receiver.play().catch(()=>{});};
   try{
    await a.setLocalDescription(await a.createOffer());await b.setRemoteDescription(a.localDescription);
    for(const c of aCandidates)await b.addIceCandidate(c);
    await b.setLocalDescription(await b.createAnswer());await a.setRemoteDescription(b.localDescription);
    for(const c of bCandidates)await a.addIceCandidate(c);
    const warmup=performance.now()+7000;
    while(!receiver.videoHeight&&performance.now()<warmup)await delay(100);
    if(!receiver.videoHeight)throw Error('No baseline video before applying quality settings: '+a.connectionState+'/'+b.connectionState+', ICE '+a.iceConnectionState+'/'+b.iceConnectionState);
    const sender={get track(){return nativeSender.track;},replaceTrack:t=>nativeSender.replaceTrack(t),getParameters:()=>nativeSender.getParameters(),
      async setParameters(p){if(p.encodings[0].scaleResolutionDownBy>1)throw Error('Sender scaling unavailable (fixture)');await nativeSender.setParameters(p);}};
    const pc={getSenders:()=>[sender],signalingState:'stable',getTransceivers:()=>[]};
    const entry={call:{peerConnection:pc},conn:{open:true},phoneOnCopy:!!options.standby,qualityStepsDown:options.standby?0:1};
    const state={connections:new Map([['guest',entry]]),lowCompatCaptures:new Map(),nativeCapture:{getVideoTracks:()=>[native]}};
    const current={height:1080,id:'1080',bitrate:8_000_000,fps:24},reports=[];
    const exact=height=>{const track=getTrack(height);state.lowCompatCaptures.set(height,captures.at(-1));return track;};
    const args={STREAM_HEIGHT:540,STREAM_WIDTH:960,state,media:{videoWidth:1920},sourceHeight:()=>1080,levelForGuest:()=>current,
      sendLevelForGuest:()=>options.standby?current:{height:720,id:'720',bitrate:4_000_000},
      getHighVideoTrack:(_,force)=>force?getTrack(1080):native,getLowCompatCapture:exact,getCompatCanvasTrack:exact,
      requestedVideoBitrate:()=>options.bps,budgetForGuest:(_,rate)=>rate,
      applyContentHint:()=>{},applyVideoCodecPreferences:()=>{},refreshCaptureWork:()=>{},send:(_,data)=>reports.push(data)};
    const tune=new Function(...Object.keys(args),source+'\nreturn tuneGuest;')(...Object.values(args));
    await tune(entry);
    const deadline=performance.now()+6000;
    while(receiver.videoHeight!==options.target&&performance.now()<deadline)await delay(100);
    const canvas=document.createElement('canvas');canvas.width=canvas.height=8;
    const ctx=canvas.getContext('2d');ctx.drawImage(receiver,0,0,8,8);
    const pixel=[...ctx.getImageData(0,0,1,1).data];
    return {decodedHeight:receiver.videoHeight,pixel,bitrate:nativeSender.getParameters().encodings[0].maxBitrate,reportedHeight:reports.at(-1)?.height};
   }finally{receiver.remove();a.close();b.close();for(const {track,timer} of captures){clearInterval(timer);track.stop();}}
  },{source,options});
  console.log(options.name,JSON.stringify(sample));
  assert.equal(sample.decodedHeight,options.target);
  assert.equal(sample.reportedHeight,options.target);
  assert.equal(sample.bitrate,options.bps);
  assert.ok(sample.pixel[0]>100&&sample.pixel[0]>sample.pixel[1]*2,'decoded moving video must not be black');
 }
}finally{await browser.close();}
