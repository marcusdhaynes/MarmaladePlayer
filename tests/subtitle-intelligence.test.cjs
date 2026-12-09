'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const a=require('../subtitle-intelligence.js');
test('saved preference precedes device and country; regional variants are ranked',()=>{
 assert.deepEqual(a.preferences('ar',['en-US','en-US'],['fr']),['ar','en-US','fr']);
 assert.equal(a.language('eng'),'en');assert.equal(a.language('pob'),'pt-BR');
 assert.equal(a.rank([{lang:'pt'},{lang:'pt-BR'}],['pt-BR'])[0].lang,'pt-BR');
});
test('guests independently select highest ranked matching language',()=>{
 const tracks=[{lang:'en',source:'embedded'},{lang:'ar',source:'uploaded'},{lang:'ar',source:'embedded'},{lang:'ar',source:'embedded',label:'Forced'}];
 assert.equal(a.rank(tracks,['ar'])[0],tracks[2]);assert.equal(a.rank(tracks,['en'])[0],tracks[0]);assert.deepEqual(a.rank(tracks,['ja']),[]);
});
test('micro-adjustment preserves cue lengths and order and rejects major drift',()=>{
 const source=Array.from({length:12},(_,i)=>({start:1+i*20,end:3+i*20,text:'Distinct dialogue number '+i}));
 const ref=source.map((c,i)=>({...c,start:c.start+.15+i*.03,end:c.end+.15+i*.03}));
 const result=a.align(source,ref);
 assert.equal(result.corrected,12);
 for(let i=0;i<source.length;i++){assert.ok(Math.abs(result.cues[i].start-source[i].start)<=.85);assert.ok(Math.abs(result.cues[i].end-result.cues[i].start-2)<1e-9);assert.equal(result.cues[i].text,source[i].text);}
 assert.equal(a.align(source,source.map(c=>({...c,start:c.start+25,end:c.end+25}))),null);
 assert.equal(a.align(source,ref.map(c=>({...c,text:'unrelated'}))),null);
 assert.equal(a.language('en-US@posix'),'en-US');
 assert.equal(a.language('pt_BR.UTF-8'),'pt-BR');
});
test('closely adjacent cues never acquire a new overlap',()=>{
 const source=Array.from({length:10},(_,i)=>({start:1+i*2.05,end:3+i*2.05,text:'Distinct close dialogue '+i}));
 const ref=source.map((c,i)=>({...c,start:c.start+(i%2?.1:.3),end:c.end+(i%2?.1:.3)}));
 const result=a.align(source,ref);if(result)for(let i=1;i<result.cues.length;i++)assert.ok(result.cues[i].start>=result.cues[i-1].end-1e-9);
});
test('ambiguous repeated dialogue and reversed anchors fail closed',()=>{
 const source=Array.from({length:12},(_,i)=>({start:i*20,end:i*20+2,text:'Repeated dialogue here'}));
 assert.equal(a.align(source,source),null);
 const distinct=source.map((c,i)=>({...c,text:'Unique dialogue number '+i}));
 assert.equal(a.align(distinct,distinct.map((c,i)=>({...c,start:(11-i)*20,end:(11-i)*20+2}))),null);
});

test('presented frame clock uses calibrated host timestamps and never interpolates a seek',()=>{
 const samples=[
  {at:1000,hostAt:11000,time:20,run:true,rate:1,revision:1},
  {at:1400,hostAt:11400,time:20.4,run:true,rate:1,revision:1},
  {at:1800,hostAt:11800,time:90,run:false,rate:1,revision:2},
  {at:2200,hostAt:12200,time:90,run:false,rate:1,revision:2}
 ];
 assert.ok(Math.abs(a.frameMovieTime(samples,1200,10000)-20.2)<1e-9);
 assert.ok(Math.abs(a.frameMovieTime(samples,1600,10000)-20.6)<1e-9);
 assert.equal(a.frameMovieTime(samples,2000,10000),90);
 assert.equal(a.frameMovieTime(samples,2500,10000),90);
 assert.equal(a.frameMovieTime(samples,900,10000),null);
 assert.equal(a.frameMovieTime(samples,4000,10000),null);
 assert.ok(Math.abs(a.frameMovieTime(samples,1300,10100)-20.4)<1e-9);
});

test('independent speech windows recover a verified global offset without changing duration or text',()=>{
 let t=4,seed=3817;const rand=()=>{seed=(seed*48271)%2147483647;return seed/2147483647;};
 const source=[];for(let i=0;i<160;i++){t+=.7+rand()*3.5;const duration=.6+rand()*1.5;source.push({start:t,end:t+duration,text:'Original caption '+i});t+=duration;}
 const ref=source.map(c=>({start:c.start+4.2,end:c.end+4.2,text:'Translated reference'}));
 const result=a.alignSpeech(source,ref);
 assert.ok(result);assert.ok(Math.abs(result.offset-4.2)<.11);assert.ok(result.evidenceWindows>=4);
 for(let i=0;i<source.length;i++){assert.equal(result.cues[i].text,source[i].text);assert.ok(Math.abs((result.cues[i].end-result.cues[i].start)-(source[i].end-source[i].start))<1e-9);}
 assert.equal(a.alignSpeech(source,source),null,'Already synchronized cues remain unchanged');
 assert.equal(a.alignSpeech(source,ref.map((c,i)=>({...c,start:c.start+(i>80?15:0),end:c.end+(i>80?15:0)}))),null,'Different cuts are not treated as global shifts');
 const periodic=Array.from({length:100},(_,i)=>({start:4+i*4,end:6+i*4,text:'Caption'}));
 assert.equal(a.alignSpeech(periodic,periodic.map(c=>({...c,start:c.start+2,end:c.end+2}))),null,'Ambiguous periodic matches fail closed');
});
