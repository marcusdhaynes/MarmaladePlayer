import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
const scope={};
runInNewContext(readFileSync(new URL('../subtitle-intelligence.js',import.meta.url),'utf8'),scope);
const a=scope.MarmaladeSubtitleIntelligence;
const cue=(start,text)=>({start,end:start+1,text});

test('ordered locale, region, ISO aliases, and accessibility filters',()=>{
  const tracks=[{id:'br',language:'por-BR',quality:5},{id:'pt',language:'pt',quality:20},{id:'ar',language:'ara',quality:12},
    {id:'fa',language:'per',quality:10},{id:'forced',language:'fa-IR',quality:100,forced:true},
    {id:'hant',language:'zh-Hant',quality:5}];
  assert.equal(a.choose(tracks,a.prefs({deviceLanguages:['pt-BR','ar'],country:'IR'})).id,'br');
  assert.equal(a.choose(tracks,a.prefs({manualLanguage:'fa',deviceLanguages:['ar']})).id,'fa');
  assert.equal(a.choose(tracks,a.prefs({deviceLanguages:['xx','ar'],country:'IR'})).id,'ar');
  assert.equal(a.choose(tracks,a.prefs({deviceLanguages:['xx'],country:'IR'})).id,'fa');
  assert.equal(a.choose(tracks,['zh-Hans']),null);
  assert.equal(a.filenameLanguage('movie.fas.srt'),'fa');
  assert.equal(a.filenameLanguage('movie.pt-BR.vtt'),'pt-BR');
  assert.equal(a.filenameLanguage('Do not do it.vtt'),'');
});

test('piecewise drift, scene cuts, and removal: no giant flash across the edit gap',()=>{
  const x=Array.from({length:14},(_,i)=>cue(i*10,'Perfectly unique caption number '+i));
  const y=x.filter((_,i)=>i!==6&&i!==7).map((c,i)=>cue(c.start*1.04+(i<6?1:-14),c.text));
  const result=a.correct(x,y);
  assert.equal(result.segments.length,2);
  assert.ok(Math.abs(result.cues.find(c=>c.text===x[12].text).start-110.8)<.05);
  assert.ok(!result.cues.some(c=>c.text===x[6].text||c.text===x[7].text));
  assert.ok(result.cues.every(c=>c.end-c.start<1.25));
  assert.equal(x[12].start,120);
});

test('ambiguous or missing reference returns original cues',()=>{
  const x=Array.from({length:12},(_,i)=>cue(i*10,'Same words in every caption'));
  assert.equal(a.correct(x,x).cues,x);
  const distinct=x.map((c,i)=>cue(c.start,c.text+' '+i));
  assert.equal(a.correct(distinct,distinct.slice(0,3)).cues,distinct);
  assert.equal(a.correct(distinct,distinct.map(c=>cue(c.start*2,c.text))).cues,distinct);
});
