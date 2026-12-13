import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(process.env.MARMALADE_QUALITY_HTML||new URL('../index.html',import.meta.url),'utf8');
const take=(name,next)=>{const start=html.indexOf(name),end=html.indexOf(next,start+1); assert.ok(start>=0&&end>start); return html.slice(start,end);};
const demandStart=html.indexOf('  function requestedVideoBitrate(');
const level={height:1080,id:'1080',bitrate:8_000_000,fps:24};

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
