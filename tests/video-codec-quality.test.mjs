import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(process.env.MARMALADE_QUALITY_HTML||new URL('../index.html',import.meta.url),'utf8');
const section=(start,end)=>html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)+1));
const stock=[
 {height:540,id:'540',bitrate:2_500_000},
 {height:720,id:'720',bitrate:8_000_000},
 {height:1080,id:'1080',bitrate:14_000_000}
];
function fixture(mime,{startSteps=0}={}){
 let at=16000,frames=0,qpSum=0,bytes=0,stats;
 const pc={getStats:async()=>stats};
 const e={conn:{open:true},call:{peerConnection:pc},lastEncoderMeasureAt:0,mediaOfferedAt:1,qualityStepsDown:startSteps};
 const env={Date:{now:()=>at},performance:{now:()=>at},state:{demotedCodecs:new Set()},media:{paused:false},
  LEVELS:stock,STREAM_HEIGHT:540,levelForGuest:()=>stock[2],sourceHeight:()=>1080,tuneGuest:async()=>{},send:()=>{}};
 const code=section('  function sendLevelForGuest(', '  // One 540p track')+
  section('  function encoderWindow(', '  function requestedVideoBitrate(');
 const api=new Function(...Object.keys(env),code+'\nreturn {reportHostEncoder,sendLevelForGuest};')(...Object.values(env));
 const height=()=>api.sendLevelForGuest(e).height;
 return {height, async tick(qp,{fps=24,loss=.003}={}){
  at+=2000;frames+=2*fps;qpSum+=2*fps*qp;bytes+=950000;e.lastLoss=loss;
  stats=new Map([['video',{id:'video',type:'outbound-rtp',kind:'video',ssrc:1,codecId:'codec',framesEncoded:frames,
    bytesSent:bytes,qpSum,frameHeight:height(),qualityLimitationReason:'none'}],['codec',{type:'codec',id:'codec',mimeType:mime}],
    ['pair',{type:'candidate-pair',nominated:true,state:'succeeded',currentRoundTripTime:.31,availableOutgoingBitrate:6_000_000}]]);
  await api.reportHostEncoder(e);
 }};
}
test('normal VP9 and VP8 quantizers do not trigger a false 1080p downshift at a lower cadence',async()=>{
 for(const [codec,qp] of [['video/VP9',152],['video/VP8',72]]){
  const f=fixture(codec);for(let i=0;i<5;i++)await f.tick(qp,{fps:16});
  assert.equal(f.height(),1080);
 }
});
test('720p VP9 can return to 1080p once frames, loss, and bandwidth are healthy',async()=>{
 const f=fixture('video/VP9',{startSteps:1});
 for(let i=0;i<5;i++)await f.tick(152);
 assert.equal(f.height(),720);
 await f.tick(152);
 assert.equal(f.height(),1080);
});
test('genuinely heavy quantization still permits adaptive fallback for VP9, VP8 and H264',async()=>{
 for(const [codec,qp] of [['video/VP9',220],['video/VP8',110],['video/H264',38]]){
  const f=fixture(codec);for(let i=0;i<3;i++)await f.tick(qp,{fps:16});
  assert.equal(f.height(),720,codec);
 }
});
test('unknown codec quantizer does not drive quality but real packet loss still does',async()=>{
 const f=fixture('video/AV1');
 for(let i=0;i<5;i++)await f.tick(200,{fps:16});
 assert.equal(f.height(),1080);
 for(let i=0;i<2;i++)await f.tick(200,{loss:.095});
 assert.equal(f.height(),720);
});
