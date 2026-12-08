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
    {id:'hant',language:'zh-Hant',quality:5},{id:'hans',language:'zh-Hans',quality:80}];
  assert.equal(a.choose(tracks,a.prefs({deviceLanguages:['pt-BR','ar'],country:'IR'})).id,'br');
  assert.equal(a.choose(tracks,a.prefs({manualLanguage:'fa',deviceLanguages:['ar']})).id,'fa');
  assert.equal(a.choose(tracks,a.prefs({deviceLanguages:['xx','ar'],country:'IR'})).id,'ar');
  assert.equal(a.choose(tracks,a.prefs({deviceLanguages:['xx'],country:'IR'})).id,'fa');
  assert.equal(a.choose(tracks.filter(track=>track.id!=='hans'),['zh-Hans']),null);
  assert.equal(a.choose(tracks,['zh-TW']).id,'hant');
  assert.equal(a.choose(tracks,['zh-Hans']).id,'hans');
  assert.equal(a.filenameLanguage('movie.fas.srt'),'fa');
  assert.equal(a.filenameLanguage('movie.pt-BR.vtt'),'pt-BR');
  assert.equal(a.filenameLanguage('Do not do it.vtt'),'');
});

test('regional preferences choose correct dialect, then neutral language, then another dialect',()=>{
  const portuguese=[
    {id:'lisbon',language:'pt-PT',quality:100},
    {id:'neutral',language:'pt',quality:45},
    {id:'brazil',language:'por_BR',quality:5}
  ];
  assert.equal(a.choose(portuguese,['pt-BR']).id,'brazil');
  assert.equal(a.choose(portuguese.slice(0,2),['pt-BR']).id,'neutral');
  assert.equal(a.choose(portuguese.slice(0,1),['pt-BR']).id,'lisbon');
  const french=[{id:'paris',language:'fr-FR',quality:999},{id:'neutral',language:'fr',quality:1}];
  assert.equal(a.choose(french,['fr-CA-u-nu-latn']).id,'neutral');
  assert.equal(a.choose([{id:'spain',language:'es-ES',quality:99},
    {id:'mexico',language:'spa-MX-u-ca-gregory',quality:1}],['es-MX-u-nu-latn']).id,'mexico');
  assert.equal(a.choose([{id:'one',language:'en',quality:1},{id:'two',language:'eng',quality:2}],['en-US']).id,'two');
  assert.equal(a.choose([{id:'generic',language:'en',quality:1},{id:'other',language:'en-GB',quality:2}],['en-US']).id,'generic');
});

test('script-sensitive preferences never fall back to a known incompatible script',()=>{
  const chinese=[{id:'traditional',language:'zh-TW',quality:1},{id:'simplified',language:'zh-CN',quality:99},
    {id:'traditional-generic',language:'cmn-Hant',quality:10}];
  assert.equal(a.choose(chinese,['zh-HK']).id,'traditional-generic');
  assert.equal(a.choose(chinese,['zh-Hant-TW']).id,'traditional');
  assert.equal(a.choose([chinese[1]],['zh-Hant-HK']),null);
  assert.equal(a.choose([{id:'wrong',language:'sr-Cyrl-RS',quality:99},{id:'right',language:'srp-Latn',quality:1}],
    ['sr-Latn-RS']).id,'right');
  assert.equal(a.choose([{id:'wrong',language:'sr-Cyrl',quality:1}],['sr-Latn']),null);
  assert.equal(a.choose([{id:'wrong',language:'sr-Cyrl',quality:1},{id:'fallback',language:'en',quality:0}],
    ['sr-Latn', 'en']).id,'fallback');
});

test('registration-authority ISO aliases normalize without treating titles as language tags',()=>{
  for(const [bibliographic,terminological,canonical] of [
    ['baq','eus','eu'],['gre','ell','el'],['wel','cym','cy'],['ice','isl','is'],['rum','ron','ro']]){
    assert.equal(a.normalize(bibliographic),canonical);
    assert.equal(a.normalize(terminological),canonical);
  }
  assert.equal(a.normalize('srp-Latn-RS-u-nu-latn'),'sr-Latn-RS');
  assert.equal(a.filenameLanguage('Movie [ell].vtt'),'el');
  assert.equal(a.filenameLanguage('Movie [sr-Latn-RS].vtt'),'sr-Latn-RS');
  assert.equal(a.filenameLanguage('The Cat.srt'),'');
  assert.equal(a.filenameLanguage('Run.vtt'),'');
  assert.equal(a.filenameLanguage('Film [HI].vtt'),'');
  assert.equal(a.filenameLanguage('Film [hi].vtt'),'hi');
  assert.equal(a.filenameLanguage('Film [SDH].vtt'),'');
  assert.equal(a.filenameLanguage('Film.fas.[SDH].[CC].vtt'),'fa');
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

test('cross-language cue envelope needs unique irregular patterns and a coherent reference',()=>{
  const gaps=[1.2,2.3,5.6,4.2,3.5,1.1,7.3,2.5,1.8,3.7,6.8,4.4,1.4,2.7,3.2,5.5,1.5,6.3,2.9,3.8,5.1,1.7,4.5,6.9,2.1,3.4,1.9,6.1,4.6,7.2];
  let position=0;
  const source=gaps.map((gap,i)=>cue(position+=gap,'Dialogue line '+i));
  const sameEdit=source.map((c,i)=>cue(c.start*1.04+1.2,'ترجمة مختلفة '+i));
  const match=a.correctEnvelope(source,sameEdit);
  assert.ok(match.segments.length);
  const tenth=match.cues.find(c=>c.text===source[10].text);
  assert.ok(Math.abs(tenth.start-sameEdit[10].start)<.08);
  const repeated=source.map((c,i)=>cue(i*3.5,'Repeated musical beat '+i));
  assert.equal(a.correctEnvelope(source,repeated).cues,source);
  const differentCut=sameEdit.filter((_,i)=>i%3===0).map((c,i)=>cue(c.start+i*12,c.text));
  assert.equal(a.correctEnvelope(source,differentCut).cues,source);
  const highlyRepetitive=Array.from({length:30},(_,i)=>cue(18*Math.floor(i/5)+[0,2,5,7,10][i%5],'Sound beat '+i));
  assert.equal(a.correctEnvelope(highlyRepetitive,highlyRepetitive).cues,highlyRepetitive);
});

test('automatic path cannot overwrite different dialogue even at identical shared rhythm',()=>{
  let x=0;
  const words=[2,3,5,2,6,4,2,7,4,5,1,9,6,2,3,8,3,3,5,2,8,3];
  const source=words.map((gap,i)=>cue(x+=gap,'Independently known source line '+i));
  const unrelated=source.map((cueValue,i)=>cue(cueValue.start+4,'Different dialogue line '+i));
  assert.equal(a.correct(source,unrelated).cues,source);
  // correctEnvelope is a separate opt-in research method, never supplied to
  // the automatic path. Timing alone cannot verify dialogue identity.
});

test('online plan limits opted-in requests to a valid public metadata identity',()=>{
  const media={title:'Synthetic Fixture',kind:'movie',year:'2025',imdbId:'tt1234567',
    localPath:'/private/video.mkv',lan:'10.1.1.2',accessToken:'SHOULD NEVER LEAVE DEVICE'};
  assert.equal(a.externalPlan(media,['fa-IR']),null);
  const plan=a.externalPlan(media,['fa-IR'],{enabled:true});
  assert.deepEqual(JSON.parse(JSON.stringify(plan)),{id:'tt1234567',title:'Synthetic Fixture',year:2025,
    kind:'movie',language:'fa',season:0,episode:0});
  assert.equal(a.externalPlan({...media,imdbId:''},['fa'],{enabled:true}),null);
  assert.equal(a.externalPlan({...media,title:'C:/private/video'},['fa'],{enabled:true}),null);
  assert.equal(a.externalPlan({...media,kind:'tv',season:1},['fa'],{enabled:true}),null);
  assert.equal(a.externalPlan({...media,kind:'tv',season:1,episode:4},['fa'],{enabled:true}).episode,4);
});

test('movie-length alignment stays bounded and repeated unknown cues remain unchanged',()=>{
  const source=Array.from({length:3200},(_,i)=>cue(i*2.6,'Verified unique dialogue '+i));
  const ref=source.map(c=>cue(c.start*1.04+1,c.text));
  const times=[];
  for(let i=0;i<5;i++){
    const start=performance.now(),result=a.correct(source,ref);
    times.push(performance.now()-start);
    assert.ok(result.segments.length);
    assert.ok(Math.abs(result.cues[3000].start-ref[3000].start)<.05);
  }
  times.sort((a,b)=>a-b);
  assert.ok(times[2]<2000);
  console.log('3200-cue alignment median ms: '+times[2].toFixed(1));
});

test('trusted mapping also retimes exact WebVTT inline markers without mutating original cue',()=>{
  const source=Array.from({length:15},(_,i)=>({...cue(i*5+2,'A carefully mapped caption '+i),markers:[{index:2,start:i*5+2.45}]}));
  const ref=source.map(c=>cue(c.start*1.04-1,c.text));
  const result=a.correct(source,ref);
  assert.ok(result.segments.length);
  for(let i=0;i<source.length;i++){
    assert.equal(result.cues[i].markers[0].index,2);
    assert.ok(Math.abs(result.cues[i].markers[0].start-(source[i].markers[0].start*1.04-1))<.03);
    assert.ok(result.cues[i].markers[0].start>result.cues[i].start);
    assert.ok(result.cues[i].markers[0].start<result.cues[i].end);
  }
  assert.equal(source[0].markers[0].start,2.45);
});

test('already-aligned timestamps and marker objects stay byte-for-byte unchanged',()=>{
  const x=Array.from({length:15},(_,i)=>({...cue(i*3+.5,'Contiguous trusted subtitle line '+i),
    markers:[{index:6,start:i*3+.9}]}));
  const y=x.map((c,i)=>cue(c.start+(i%2===0?.111:-.089),c.text));
  const result=a.correct(x,y);
  assert.equal(result.cues,x);
  assert.equal(result.cues[6].markers,x[6].markers);
  assert.equal(result.segments.length,0);
});

test('verified 24/25 drift with irregular anchor gaps keeps calibrated word markers',()=>{
  const gaps=[3,4,2,6,9,2,5,4,3,7,6,2,8,4,6,11,9,3,7,4,6,7,3,5];
  let t=.4;
  const x=gaps.map((gap,i)=>({...cue(t+=gap,'An independently matched line '+i),markers:[{index:3,start:t+.4}]}));
  const y=x.map((c,i)=>cue(c.start*24/25+.73+(i%4===0?.07:0),c.text));
  const result=a.correct(x,y);
  assert.equal(result.segments.length,1);
  assert.ok(result.cues.every((c,i)=>Math.abs(c.start-(x[i].start*24/25+.73))<.09));
  assert.ok(result.cues.every((c,i)=>Math.abs(c.markers[0].start-(x[i].markers[0].start*24/25+.73))<.09));
  assert.ok(result.cues.every((c,i)=>!i||c.start>=result.cues[i-1].start));
});

test('removed-scene slivers at both cut edges never survive or become flashes',()=>{
  const spoken=Array.from({length:14},(_,i)=>cue(i*4+2+(i>=7?12:0),'A known line from this exact movie '+i));
  const inner=[{start:26.52,end:26.64,text:'Removed opening sliver'},
    {start:40.8,end:42.25,text:'Removed tail crossing good dialogue'},
    {start:27,end:44,text:'Ghost spanning the cut'}];
  const x=[...spoken,...inner].sort((a,b)=>a.start-b.start);
  const y=spoken.map((c,i)=>cue(c.start+(i<7?1:-11),c.text));
  const result=a.correct(x,y);
  assert.equal(result.segments.length,2);
  assert.equal(result.cues.length,spoken.length);
  assert.ok(result.cues.every((c,i)=>c.text===spoken[i].text&&Math.abs(c.start-y[i].start)<.03));
});

test('plausible held-out mismatch, sparse glue and unsorted edits preserve original cues',()=>{
  const x=Array.from({length:35},(_,i)=>cue(i*4+2,'Known source dialogue phrase '+i));
  const wrong=x.map((c,i)=>cue(c.start+2+(i%4===2?.44:0),c.text));
  assert.equal(a.correct(x,wrong).cues,x);
  const sparse=x.filter((_,i)=>i%3===0||i===34).map(c=>cue(c.start+2,c.text));
  // Good overall span and more than a dozen persuasive matches is still
  // insufficient when a key stretch lacks independent coverage.
  const splitGaps=sparse.filter(c=>c.start<40||c.start>95);
  assert.equal(a.correct(x,splitGaps).cues,x);
  const widelySeparated=x.filter((_,i)=>i<9||i>25).map(c=>cue(c.start+2,c.text));
  assert.equal(a.correct(x,widelySeparated).cues,x); // high ratio but a huge unobserved middle
  const misordered=wrong.map((c,i)=>i===12?{...c,start:10,end:11}:c);
  assert.equal(a.correct(x,misordered).cues,x);
  const good=x.map(c=>cue(c.start+2,c.text));
  assert.equal(a.correct(x,good.slice(1,-1)).cues,x);
  const conflicting=good.map((c,i)=>i===10?{...c,text:good[11].text}:
    i===11?{...c,text:good[10].text}:c);
  assert.equal(a.correct(x,conflicting).cues,x);
});

test('evidence of a matched cue straddling a cut fails closed as one edit',()=>{
  const x=Array.from({length:14},(_,i)=>cue(i*4+2+(i>=7?12:0),'A distinctive cue matched twice '+i));
  x[6]={...x[6],end:45};
  const y=x.map((c,i)=>cue(c.start+(i<7?1:-11),c.text));
  assert.equal(a.correct(x,y).cues,x);
});

test('normal author-specific cue length difference does not look like a cut overhang',()=>{
  const x=Array.from({length:10},(_,i)=>({...cue(i*3+2.5+(i>=5?10:0),'Verified exact author wording '+i),
    end:i*3+4.5+(i>=5?10:0)}));
  const y=Array.from({length:10},(_,i)=>({...cue(i*3+.5,'Verified exact author wording '+i),end:i*3+2}));
  const result=a.correct(x,y);
  assert.equal(result.segments.length,2);
  assert.equal(result.cues.length,10);
  assert.ok(result.cues.every((c,i)=>Math.abs(c.start-y[i].start)<.025));
  assert.ok(result.cues.every(c=>Math.abs(c.end-c.start-2)<.025));
});