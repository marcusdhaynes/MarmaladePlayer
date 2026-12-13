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
function senderFixture({rejectHints=false,rejectScale=false,rejectNative=false,adapted=false,standby=false}={}){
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
 const entry={call:{peerConnection:pc},conn:{open:true},phoneOnCopy:standby,qualityStepsDown:adapted?1:0};
 const state={connections:new Map([['guest',entry]]),lowCompatCaptures:new Map(),nativeCapture:{getVideoTracks:()=>[native]},source:'file'};
 const getLowCompatCapture=height=>{
  canvases.push(height);
  const exact=track('compat-'+height,height);
  state.lowCompatCaptures.set(height,{track:exact,...exact.getSettings()});
  return exact;
 };
 const args={STREAM_HEIGHT:540,STREAM_WIDTH:960,state,media:{videoWidth:1920},sourceHeight:()=>1080,
  levelForGuest:()=>level,sendLevelForGuest:()=>adapted?{height:720,id:'720',bitrate:4_000_000}:level,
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
