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
test('piecewise reference timestamps track drift and discontinuity without mutating source',()=>{
 const source=Array.from({length:12},(_,i)=>({start:i*20,end:i*20+2,text:'Distinct dialogue number '+i}));
 const ref=source.map((c,i)=>({...c,start:c.start*1.04+2+(i>=6?25:0),end:c.end*1.04+2+(i>=6?25:0)}));
 const result=a.align(source,ref);
 assert.equal(result.corrected,12);assert.equal(result.cues[9].start,ref[9].start);assert.equal(source[9].start,180);
 assert.equal(a.align(source,ref.map(c=>({...c,text:'unrelated'}))),null);
});
test('ambiguous repeated dialogue and reversed anchors fail closed',()=>{
 const source=Array.from({length:12},(_,i)=>({start:i*20,end:i*20+2,text:'Repeated dialogue here'}));
 assert.equal(a.align(source,source),null);
 const distinct=source.map((c,i)=>({...c,text:'Unique dialogue number '+i}));
 assert.equal(a.align(distinct,distinct.map((c,i)=>({...c,start:(11-i)*20,end:(11-i)*20+2}))),null);
});
