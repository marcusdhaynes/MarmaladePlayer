import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html=readFileSync(process.env.MARMALADE_QUALITY_HTML||new URL('../index.html',import.meta.url),'utf8');
const take=(name,next)=>{
 const start=html.indexOf(name),end=html.indexOf(next,start+1);
 assert.ok(start>=0&&end>start,'video policy must be present in the app');
 return html.slice(start,end);
};
const tuneSource=take('  async function tuneGuest(entry)', '  function refreshCaptureWork()');
const level={height:1080,id:'1080',bitrate:8_000_000,fps:24};
const track=(id,height)=>({id,kind:'video',readyState:'live',getSettings:()=>({width:Math.round(height*16/9),height})});
function senderFixture({rejectHints=false,rejectScale=false,rejectNative=false,adapted=false,standby=false,forceCanvas=false,otherFullHD=false}={}){
 const native=track('native',1080),canvas=track('canvas',1080),attempts=[],reports=[],canvases=[];
 let encoder={};
 const sender={
  track:rejectNative?canvas:native,
  async replaceTrack(replacement){if(rejectNative&&replacement===native)throw Error('Native capture rejected');this.track=replacement;},
  getParameters(){return {encodings:[{...encoder}]};},
  async setParameters(params){
    const first=params.encodings[0];attempts.push({...first,hint:params.degradationPreference});
    if(rejectHints&&(first.priority||first.networkPriority||params.degradationPreference))throw Error('Optional hint rejected');
    if(rejectScale&&Object.hasOwn(first,'scaleResolutionDownBy'))throw Error('Scaling rejected');
    encoder={...first};
  }
 };
 const pc={getSenders:()=>[sender],getTransceivers:()=>[],signalingState:'stable'};
 const entry={call:{peerConnection:pc},conn:{open:true},phoneOnCopy:standby,captureRescue:forceCanvas,qualityStepsDown:adapted?1:0};
 const state={connections:new Map([['guest',entry]]),lowCompatCaptures:new Map(),nativeCapture:{getVideoTracks:()=>[native]},source:'file'};
 if(otherFullHD)state.connections.set('other',{call:{},conn:{open:true},qualityStepsDown:0});
 const getLowCompatCapture=height=>{
  canvases.push(height);
  const exact=track('compat-'+height,height);
  state.lowCompatCaptures.set(height,{track:exact,...exact.getSettings()});
  return exact;
 };
 const args={STREAM_HEIGHT:540,STREAM_WIDTH:960,state,media:{videoWidth:1920},sourceHeight:()=>1080,
  levelForGuest:()=>level,sendLevelForGuest:e=>e.qualityStepsDown?{height:720,id:'720',bitrate:4_000_000}:level,
  getHighVideoTrack:(_,forceCanvas)=>forceCanvas?canvas:native,getLowCompatCapture,
  getCompatCanvasTrack:height=>getLowCompatCapture(height),applyContentHint:()=>{},
  requestedVideoBitrate:e=>e.phoneOnCopy?300_000:adapted?4_000_000:8_000_000,
  budgetForGuest:(_,rate)=>rate,applyVideoCodecPreferences:()=>{},refreshCaptureWork:()=>{},send:(_,report)=>reports.push(report)};
 const tune=new Function(...Object.keys(args),tuneSource+'\nreturn tuneGuest;')(...Object.values(args));
 return {entry,sender,attempts,reports,canvases,run:()=>tune(entry)};
}

test('hint rejection retains RTP scaling and does not allocate a fallback canvas',async()=>{
 const f=senderFixture({rejectHints:true,adapted:true});
 await f.run();
 assert.equal(f.sender.track.id,'native');
 assert.deepEqual(f.canvases,[]);
 assert.equal(f.attempts[1].scaleResolutionDownBy,1.5);
 assert.equal(f.attempts[1].maxBitrate,4_000_000);
 assert.equal(f.reports.at(-1).height,720);
});

test('scale rejection sends a true 720p adapted picture instead of unscaled 1080p',async()=>{
 const f=senderFixture({rejectScale:true,adapted:true});
 await f.run();
 assert.equal(f.sender.track.getSettings().height,720);
 assert.equal(f.reports.at(-1).height,720);
 assert.equal(f.attempts.at(-1).maxFramerate,30);
});

test('standby cap survives scale rejection and releases on return to live',async()=>{
 const f=senderFixture({rejectScale:true,standby:true});
 await f.run();
 assert.equal(f.sender.track.getSettings().height,360);
 assert.equal(f.attempts.at(-1).maxBitrate,300_000);
 assert.equal(f.reports.at(-1).bitrate,300_000);
 f.entry.phoneOnCopy=false;
 await f.run();
 assert.equal(f.sender.track.getSettings().height,1080);
 assert.equal(f.attempts.at(-1).maxBitrate,8_000_000);
});

test('a rejected native track does not double-scale the replacement canvas',async()=>{
 const f=senderFixture({rejectNative:true,adapted:true});
 await f.run();
 assert.equal(f.sender.track.getSettings().height,720);
 assert.equal(f.attempts.at(-1).scaleResolutionDownBy,1);
 assert.equal(f.reports.at(-1).height,720);
});

const phaseBudget=take('  function budgetForGuest(', '  // Share an exact-size');
const demandStart=html.indexOf('  function requestedVideoBitrate(');
function sharingFixture(guests,budget=24_000_000) {
 const current={height:1080,bitrate:14_000_000};
 const encodeBudget=new Function('state','MAX_TOTAL_VIDEO_BPS','STREAM_HEIGHT','levelForGuest','sendLevelForGuest',
  (demandStart>=0?html.slice(demandStart,html.indexOf('  function budgetForGuest(')):'')+phaseBudget+'\nreturn budgetForGuest;')(
  {connections:new Map(guests.map((e,i)=>[i,e]))},budget,540,()=>current,
  e=>e.adapted?{height:720,bitrate:8_000_000}:current);
 return (e,demand)=>encodeBudget(e,demand);
}
const guest=props=>({conn:{open:true},call:{},...props});
test('adapted and video-standby guests do not reserve an unused HD video budget',()=>{
 const full=guest(),adapted=guest({adapted:true}),standby=guest({phoneOnCopy:true});
 const budget=sharingFixture([full,adapted,standby]);
 assert.deepEqual([budget(full,14_000_000),budget(adapted,8_000_000),budget(standby,300_000)],
   [14_000_000,8_000_000,300_000]);
});
test('two full-HD video senders still share the hard host limit',()=>{
 const first=guest(),second=guest();
 const budget=sharingFixture([first,second]);
 assert.equal(budget(first,14_000_000),12_000_000);
 assert.equal(budget(second,14_000_000),12_000_000);
});
test('a local mirror makes no claim on internet upload',()=>{
 const full=guest(),mirror=guest({localMirror:true});
 assert.equal(sharingFixture([full,mirror])(full,14_000_000),14_000_000);
});

test('RTP replacement resets adaptation evidence; a genuine zero-frame window is still a valid sample',()=>{
 const encoderWindow=new Function(take('  function encoderWindow(', '  async function reportHostEncoder(')+'\nreturn encoderWindow;')();
 const pc={},entry={lowFpsWindows:1,congestedWindows:1,cpuWindows:2};
 const stats={id:'rtp-original',ssrc:44,codecId:'vp9',framesEncoded:240,bytesSent:480000,totalEncodeTime:2,qpSum:5000};
 assert.equal(encoderWindow(entry,stats,1000,pc),null);
 assert.equal(entry.lowFpsWindows,0);
 entry.lowFpsWindows=1;entry.cpuWindows=2;
 const switched={...stats,id:'rtp-new',ssrc:45,codecId:'h264',framesEncoded:10,bytesSent:24000,totalEncodeTime:.1,qpSum:200};
 assert.equal(encoderWindow(entry,switched,3000,pc),null);
 assert.equal(entry.lowFpsWindows,0);assert.equal(entry.cpuWindows,0);
 const genuine=encoderWindow(entry,switched,5000,pc);
 assert.equal(genuine.fps,0);assert.equal(genuine.qp,null);
 const recovered=encoderWindow(entry,{...switched,framesEncoded:58,bytesSent:274000,qpSum:1400},7000,pc);
 assert.equal(recovered.fps,24);assert.equal(recovered.upload,1_000_000);assert.equal(recovered.qp,25);
});

test('a counter that rolls backwards does not synthesize a slow or blocky window',()=>{
 const encoderWindow=new Function(take('  function encoderWindow(', '  async function reportHostEncoder(')+'\nreturn encoderWindow;')();
 const pc={},entry={};
 const s={id:'same-rtp',ssrc:44,codecId:'vp9',framesEncoded:100,bytesSent:500000,totalEncodeTime:2,qpSum:3000};
 encoderWindow(entry,s,1000,pc);entry.congestedWindows=1;entry.blocky=true;
 assert.equal(encoderWindow(entry,{...s,bytesSent:99},3000,pc),null);
 assert.equal(entry.congestedWindows,0);assert.equal(entry.blocky,false);
});

test('a restarted encoder does not trigger the expensive capture rescue',async()=>{
 const source=take('  async function reportHostEncoder(', demandStart>=0?'  function requestedVideoBitrate(':'  function budgetForGuest(');
 const helpers=html.includes('  function encoderWindow(')?take('  function encoderWindow(', '  async function reportHostEncoder('):'';
 const stats=new Map([['new',{id:'new',type:'outbound-rtp',kind:'video',ssrc:55,codecId:'new-codec',framesEncoded:12,bytesSent:3000,frameHeight:1080}]]);
 const pc={getStats:async()=>stats},entry={conn:{open:true},call:{peerConnection:pc},lastEncoderMeasureAt:0,lowFpsWindows:1,
  previousEncoderStats:{id:'old',pc,ssrc:44,codec:'old-codec',at:1000,frames:240,bytes:60000,seconds:0,qpSum:1000}};
 let retunes=0;const reports=[];
 const args={performance:{now:()=>3100},state:{source:'file',broadcasting:true,demotedCodecs:new Set()},media:{paused:false},
  levelForGuest:()=>level,sendLevelForGuest:()=>level,sourceHeight:()=>1080,STREAM_HEIGHT:540,LEVELS:[level],
  tuneGuest:async()=>retunes++,send:(_,report)=>reports.push(report)};
 const report=new Function(...Object.keys(args),helpers+source+'\nreturn reportHostEncoder;')(...Object.values(args));
 await report(entry);
 assert.equal(retunes,0);
 assert.equal(Boolean(entry.captureRescue),false);
 assert.equal(reports.at(-1)?.type,'encoder-diagnostics');
});

const wanLevels=[
 {height:540,id:'540',bitrate:2_500_000},
 {height:720,id:'720',bitrate:8_000_000},
 {height:1080,id:'1080',bitrate:14_000_000},
];
function wanFixture(flags={}){
 const reportSource=take('  function encoderWindow(', '  function requestedVideoBitrate(');
 const levelSource=take('  function sendLevelForGuest(', '  // One 540p track');
 let now=20000,frames=0,bytes=0,qpSum=0,stats,retunes=0;
 const pc={getStats:async()=>stats};
 const entry={conn:{open:true},call:{peerConnection:pc},lastEncoderMeasureAt:0,mediaOfferedAt:1000,...flags};
 const args={Date:{now:()=>now},performance:{now:()=>now},state:{demotedCodecs:new Set()},
  media:{paused:false},LEVELS:wanLevels,STREAM_HEIGHT:540,levelForGuest:()=>wanLevels[2],
  sourceHeight:()=>1080,tuneGuest:async()=>retunes++,send:()=>{}};
 const api=new Function(...Object.keys(args),levelSource+reportSource+'\nreturn {reportHostEncoder,sendLevelForGuest};')(...Object.values(args));
 return {entry,steps:()=>entry.qualityStepsDown||0,retunes:()=>retunes,height:()=>api.sendLevelForGuest(entry).height,
  async sample({capacity=6_000_000,loss=.003,qp=28,fps=24,rtt=.31,reason='bandwidth',codec='video/H264'}={}){
   now+=2000;entry.lastLoss=loss;frames+=fps*2;bytes+=Math.round(Math.min(capacity*.8,5_000_000)/4);qpSum+=fps*2*qp;
   stats=new Map([['video',{id:'video',type:'outbound-rtp',kind:'video',ssrc:1,framesEncoded:frames,
    bytesSent:bytes,qpSum,codecId:'codec',frameHeight:api.sendLevelForGuest(entry).height,qualityLimitationReason:reason}],
   ['codec',{type:'codec',mimeType:codec}],
   ['pair',{type:'candidate-pair',nominated:true,state:'succeeded',currentRoundTripTime:rtt,availableOutgoingBitrate:capacity}]]);
   await api.reportHostEncoder(entry);
  }};
}

test('1080p remains selected over healthy long links even when WebRTC limits a 14 Mbps ceiling',async()=>{
 for(const rtt of [.23,.42]){
  const f=wanFixture();
  for(let i=0;i<7;i++)await f.sample({rtt});
  assert.equal(f.height(),1080);
  assert.equal(f.retunes(),0);
 }
});

test('a weak long link falls to 720p for desktop, phone and a slow original-file transfer',async()=>{
 for(const flags of [{},{holdLive:true},{slowLink:true,fileLink:{linkBps:3_300_000}}]){
  const f=wanFixture(flags);
  for(let i=0;i<8;i++)await f.sample({capacity:3_300_000,qp:37,loss:.012,rtt:.36});
  assert.equal(f.height(),720);
 }
});

test('720p recovers to 1080p when upload returns, even below the configured bitrate ceiling',async()=>{
 for(const flags of [{},{holdLive:true},{slowLink:true,fileLink:{linkBps:7_500_000}}]){
  const f=wanFixture(flags);
  for(let i=0;i<4;i++)await f.sample({capacity:3_200_000,qp:37});
  assert.equal(f.height(),720);
  for(let i=0;i<4;i++)await f.sample({capacity:6_000_000,qp:27});
  assert.equal(f.height(),720,'do not upgrade on a short burst');
  await f.sample({capacity:6_000_000,qp:27});
  assert.equal(f.height(),1080);
  for(let i=0;i<4;i++)await f.sample({capacity:6_000_000,qp:28});
  assert.equal(f.height(),1080);
 }
});

test('720p does not jump to 1080p from isolated bursts or clean low-motion samples on a known weak link',async()=>{
 const f=wanFixture({qualityStepsDown:1});
 await f.sample({capacity:3_400_000,reason:'none',qp:22});
 for(let i=0;i<12;i++)await f.sample({capacity:i%2===0?6_000_000:3_400_000,reason:'none',qp:22});
 assert.equal(f.height(),720);
});

test('the 720p fallback survives moderate loss and short uplink dips after a seek',async()=>{
 const f=wanFixture({qualityStepsDown:1});
 await f.sample({capacity:3_300_000,qp:28});
 for(let i=0;i<3;i++){
  await f.sample({capacity:1_550_000,loss:.055,qp:37,rtt:.31});
  await f.sample({capacity:2_000_000,loss:.045,qp:36,rtt:.31});
  await f.sample({capacity:3_300_000,loss:.013,qp:29,rtt:.31});
 }
 assert.equal(f.height(),720);
 assert.equal(f.retunes(),0);
});

test('fallback can still go below 720p when a severe uplink shortage persists',async()=>{
 const f=wanFixture({qualityStepsDown:1});
 await f.sample({capacity:3_300_000,qp:28});
 for(let i=0;i<2;i++)await f.sample({capacity:1_550_000,loss:.09,qp:38,rtt:.31});
 assert.equal(f.height(),720,'two severe samples are not enough to abandon 720p');
 await f.sample({capacity:1_550_000,loss:.09,qp:38,rtt:.31});
 assert.ok(f.height()<720);
 assert.equal(f.retunes(),1);
});

test('a forced-canvas 720p fallback draws 921600 pixels without a second scale and can return to 1080p',async()=>{
 const f=senderFixture({forceCanvas:true,adapted:true});
 await f.run();
 assert.equal(f.sender.track.getSettings().width*f.sender.track.getSettings().height,921600);
 assert.equal(f.attempts.at(-1).scaleResolutionDownBy,1);
 f.entry.qualityStepsDown=0;
 await f.run();
 assert.equal(f.sender.track.getSettings().height,1080);
});

test('another active 1080p viewer keeps fallback on shared full-HD capture',async()=>{
 const f=senderFixture({forceCanvas:true,adapted:true,otherFullHD:true});
 await f.run();
 assert.equal(f.sender.track.id,'canvas');
 assert.deepEqual(f.canvases,[]);
 assert.equal(f.attempts.at(-1).scaleResolutionDownBy,1.5);
});

test('an unneeded 1080p canvas sleeps after the sender switches to exact 720p',()=>{
 const source=take('  function refreshCaptureWork()', '  async function tuneAllGuests()');
 const high=track('high',1080),low=track('low',720);
 const videoSender={track:low},entry={conn:{open:true},call:{peerConnection:{getSenders:()=>[videoSender]}}};
 const state={broadcasting:true,source:'file',highCanvas:{},highTrack:high,connections:new Map([['guest',entry]]),lowCompatCaptures:new Map()};
 const refresh=new Function('state','levelForGuest','STREAM_HEIGHT',source+'\nreturn refreshCaptureWork;')(state,()=>level,540);
 refresh();assert.equal(state.highPaintIdle,true);
 entry.tuning=true;
 refresh();assert.equal(state.highPaintIdle,false);
 entry.tuning=false;videoSender.track=high;
 refresh();assert.equal(state.highPaintIdle,false);
});

test('healthy VP9 encoder q-index does not cause false 1080p downgrade on mobile',async()=>{const f=wanFixture({holdLive:true});for(let i=0;i<8;i++)await f.sample({codec:'video/VP9',qp:148,fps:14,loss:0,rtt:.01,reason:'none'});assert.equal(f.height(),1080);assert.equal(f.entry.blocky,false);});
test('WebKit uses paced canvas capture even when requestFrame is exposed',()=>{const open=new Function(take('  function openVideoCanvasStream(','  function videoCanvasPaintDue(')+'\nreturn openVideoCanvasStream;')();const rates=[];const track={requestFrame(){},stop(){}};const canvas={captureStream(rate){rates.push(rate);return {getVideoTracks:()=>[track]};}};assert.equal(open(canvas,24,'Mozilla/5.0 AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15').manual,false);assert.deepEqual(rates,[24]);assert.equal(open(canvas,24,'Mozilla/5.0 AppleWebKit/537.36 Chrome/140.0').manual,true);});

test('phone live hold tolerates encoder-only pressure but still responds to measured bandwidth loss',async()=>{const f=wanFixture({holdLive:true});for(let i=0;i<8;i++)await f.sample({codec:'video/VP9',qp:190,fps:15,loss:0,rtt:.01,reason:'none'});assert.equal(f.height(),1080);for(let i=0;i<8;i++)await f.sample({codec:'video/VP9',capacity:3_000_000,qp:190,loss:.04,rtt:.25,reason:'bandwidth'});assert.equal(f.height(),720);});
