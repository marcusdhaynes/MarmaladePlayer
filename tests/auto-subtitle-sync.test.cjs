const test=require('node:test'),assert=require('node:assert/strict'),a=require('../subtitle-intelligence.js');
function fixture(seed=17){let t=12;const rand=()=>{seed=seed*48271%2147483647;return seed/2147483647;};return Array.from({length:180},(_,i)=>{t+=.6+rand()*3.8;const start=t;t+=.7+rand()*1.6;return {start,end:t,text:'Distinct dialogue phrase number '+i,words:[{text:'Distinct',start,end:start+.3}],markers:[{index:0,start}]};});}
for(let pass=1;pass<=20;pass++)test('automatic matching regression pass '+pass,()=>{
 const source=fixture(pass*73),snapshot=JSON.stringify(source);
 const scale=pass%3===0?25/24:pass%3===1?1:24/25,offset=(pass%2?1:-1)*(1.2+pass*.22);
 const ref=a.mapTiming(source,scale,offset),fit=a.verifiedReference(source,ref);
 assert.ok(fit);assert.ok(Math.abs(fit.offset-offset)<1e-6);assert.ok(Math.abs(fit.scale-scale)<1e-9);
 assert.equal(JSON.stringify(source),snapshot);assert.equal(a.selectedCues(false,source,{...fit,source}),source);
 assert.equal(a.selectedCues(true,source,{...fit,source}),fit.cues);
 assert.equal(a.selectedCues(true,source.slice(),{...fit,source})[0],source[0]);
 assert.equal(a.verifiedReference(source,source),null);
 assert.equal(a.verifiedReference(source,ref.map((c,i)=>i>90?{...c,start:c.start+18,end:c.end+18}:c)),null);
 assert.equal(a.verifiedReference(source,ref.slice(0,20)),null);
 assert.ok(Math.abs(fit.cues[0].words[0].start-ref[0].words[0].start)<1e-6);
});
test('speech evidence corrects an offset and rejects contradictory cuts',()=>{
 const source=fixture(),ref=a.mapTiming(source,1,4.2),fit=a.verifiedSpeech(source,ref,null);
 assert.ok(fit);assert.ok(Math.abs(fit.offset-4.2)<=.11);
 assert.equal(a.verifiedSpeech(source,ref.map((c,i)=>i>90?{...c,start:c.start+18,end:c.end+18}:c),null),null);
});

test('delayed results cannot affect a different cue array or disabled playback',()=>{
 const original=fixture(),corrected=a.mapTiming(original,1,2.5),result={source:original,cues:corrected};
 for(let pass=0;pass<20;pass++){
  assert.equal(a.selectedCues(false,original,result),original);
  assert.equal(a.selectedCues(true,original,result),corrected);
  const next=fixture(pass+1);assert.equal(a.selectedCues(true,next,result),next);
 }
});
