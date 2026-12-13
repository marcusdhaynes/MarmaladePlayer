import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const h=readFileSync(process.env.MARMALADE_QUALITY_HTML||new URL('../index.html',import.meta.url),'utf8');
const a=h.indexOf('  function openVideoCanvasStream('),b=h.indexOf('  // Base capture remains',a);
assert.ok(a>=0&&b>a);
const app=new Function(h.slice(a,b)+'\nreturn {openVideoCanvasStream,videoCanvasPaintDue};')();
const gecko='Mozilla/5.0 Firefox/142.0';
function capture(manual){
 const calls=[],stops=[];
 const canvas={captureStream(...args){calls.push(args);const track={stop:()=>stops.push(args)};
   if(manual)track.requestFrame=()=>{};
   return {getVideoTracks:()=>[track]};
 }};
 return {canvas,calls,stops};
}
test('Firefox with no requestFrame uses just the bounded paint clock',()=>{
 const f=capture(false);
 assert.equal(app.openVideoCanvasStream(f.canvas,24,gecko).paintPaced,true);
 assert.deepEqual(f.calls,[[0],[]]);assert.deepEqual(f.stops,[[0]]);
});
test('when requestFrame is supported or the engine differs, preserve previous behavior',()=>{
 const f=capture(true);
 assert.equal(app.openVideoCanvasStream(f.canvas,24,gecko).manual,true);
 assert.deepEqual(f.calls,[[0]]);
 for(const browser of ['Safari/605.1', 'FxiOS/140.0', 'Chrome/159.0']){
  const other=capture(false);
  assert.equal(app.openVideoCanvasStream(other.canvas,24,browser).paintPaced,false);
  assert.deepEqual(other.calls,[[0],[24]]);
 }
});
test('paint scheduling holds a 24 fps budget on fast sources and never bursts after a delay',()=>{
 const fromHz=hz=>{const c={next:null};let n=0;for(let i=0;i<hz*5;i++)if(app.videoCanvasPaintDue(c,i*1000/hz,24))n++;return n;};
 assert.equal(fromHz(24),120);assert.equal(fromHz(60),120);
 const c={next:null};assert.equal(app.videoCanvasPaintDue(c,0,24),true);
 assert.equal(app.videoCanvasPaintDue(c,5000,24),true);
 assert.equal(app.videoCanvasPaintDue(c,5003,24),false);
});
