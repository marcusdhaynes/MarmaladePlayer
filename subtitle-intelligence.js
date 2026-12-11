/* Confidence-gated subtitle language and piecewise reference alignment. */
(function core(root){
'use strict';
const aliases={eng:'en',ara:'ar',ind:'id',spa:'es',fra:'fr',fre:'fr',deu:'de',ger:'de',por:'pt',ita:'it',rus:'ru',tur:'tr',fas:'fa',per:'fa',hin:'hi',jpn:'ja',kor:'ko',zho:'zh',chi:'zh',nld:'nl',dut:'nl',ces:'cs',cze:'cs',ell:'el',gre:'el',ron:'ro',rum:'ro',pol:'pl',ukr:'uk',vie:'vi',tha:'th',heb:'he',ben:'bn',urd:'ur',msa:'ms',may:'ms',swe:'sv',nor:'no',dan:'da',fin:'fi',hun:'hu',hrv:'hr',srp:'sr',bul:'bg',slk:'sk',slo:'sk',slv:'sl',cat:'ca',tam:'ta',tel:'te',mal:'ml',mar:'mr',swa:'sw',fil:'fil',tgl:'tl',pob:'pt-BR',pbr:'pt-BR'};
function language(value){
 let v=String(value||'').trim().split('@')[0].split('.')[0].replace(/_/g,'-');if(!v||/^(und|mul|zxx|auto)$/i.test(v))return '';
 const parts=v.split('-');parts[0]=aliases[parts[0].toLowerCase()]||parts[0];v=parts.join('-');
 try{return Intl.getCanonicalLocales(v)[0]||'';}catch{return '';}
}
function preferences(saved,device=[],countryLanguage=[]){return [...new Set([saved,...device,...countryLanguage].map(language).filter(Boolean))];}
function match(a,b){a=language(a);b=language(b);if(!a||!b)return 0;if(a===b)return 2;return a.split('-')[0]===b.split('-')[0]?1:0;}
function rank(tracks,prefs,score=()=>0){
 return tracks.map((track,index)=>{
  const lang=track.language||track.lang;let priority=-1,m=0;
  for(let i=0;i<prefs.length;i++){m=match(lang,prefs[i]);if(m){priority=i;break;}}
  const label=String(track.label||track.name||'');
  const quality=(track.source==='embedded'?80:track.source==='uploaded'?60:0)+(track.codec?.startsWith('S_TEXT')?4:0)-(/\bforced\b/i.test(label)?45:0)-(/\b(?:sdh|hearing impaired)\b/i.test(label)?4:0)+Math.max(-300,Math.min(300,Number(score(track))||0));
  return {track,index,priority,m,quality};
 }).filter(x=>x.priority>=0&&x.track.supported!==false).sort((a,b)=>a.priority-b.priority||b.m-a.m||b.quality-a.quality||a.index-b.index).map(x=>x.track);
}
const normalized=s=>String(s||'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim();
function unique(cues){
 const m=new Map();for(const c of cues.slice(0,15000)){const k=normalized(c.text);if(k.length<12||k.length>500||!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.end<=c.start)continue;m.set(k,m.has(k)?null:c);}return m;
}
// Small local shifts only. Never rewrite subtitle duration, text or order.
const MAX_SHIFT=.85;
function align(source,reference){
 if(!Array.isArray(source)||!Array.isArray(reference)||source.length>15000||reference.length>15000)return null;
 const left=unique(source),right=unique(reference),pairs=[];
 for(const [k,c] of left){const r=right.get(k);if(c&&r)pairs.push({c,r,delta:r.start-c.start});}
 pairs.sort((a,b)=>a.c.start-b.c.start);
 if(pairs.length<5)return null;
 // A different edition or a large drift is not a micro-adjustment.
 const near=pairs.filter(p=>Math.abs(p.delta)<=MAX_SHIFT&&Math.abs((p.r.end-p.r.start)-(p.c.end-p.c.start))<=.8);
 if(near.length<5||near.length/pairs.length<.85)return null;
 const good=(a,b)=>!!a&&!!b&&b.c.start>a.c.start&&b.r.start>a.r.start&&b.c.start-a.c.start<=120&&Math.abs(a.delta-b.delta)<=.35;
 const anchors=near.filter((p,i)=>good(near[i-1],p)||good(p,near[i+1]));
 if(anchors.length<5)return null;
 const exact=new Map(anchors.map(p=>[p.c,p.delta]));let cursor=0,corrected=0;
 const shifts=source.map(c=>{
  if(exact.has(c))return exact.get(c);
  while(cursor<anchors.length&&anchors[cursor].c.start<c.start)cursor++;
  const a=anchors[cursor-1],b=anchors[cursor];
  if(!good(a,b)||c.start<a.c.end||c.end>b.c.start)return 0;
  const fraction=(c.start-a.c.start)/(b.c.start-a.c.start);
  return a.delta+(b.delta-a.delta)*fraction;
 });
 // Do not manufacture overlap or reverse chronological order. If a group
 // cannot move safely, leave that group in its original positions.
 for(let i=0;i<source.length;i++)if(!Number.isFinite(shifts[i])||Math.abs(shifts[i])<.04||Math.abs(shifts[i])>MAX_SHIFT||source[i].start+shifts[i]<0)shifts[i]=0;
 for(let i=1;i<source.length;i++){
  const a=source[i-1],b=source[i];
  if(b.start+shifts[i]<a.start+shifts[i-1]||
     (b.start>=a.end&&b.start+shifts[i]<a.end+shifts[i-1])){
   shifts[i-1]=shifts[i]=0;
  }
 }
 for(let i=source.length-1;i>0;i--){
  const a=source[i-1],b=source[i];
  if(b.start+shifts[i]<a.start+shifts[i-1]||
     (b.start>=a.end&&b.start+shifts[i]<a.end+shifts[i-1]))shifts[i-1]=shifts[i]=0;
 }
 for(let i=1;i<source.length;i++){const a=source[i-1],b=source[i];if(b.start+shifts[i]<a.start+shifts[i-1]||(b.start>=a.end&&b.start+shifts[i]<a.end+shifts[i-1]))return null;}
 const cues=source.map((c,i)=>{
  const d=shifts[i];if(!Number.isFinite(d)||Math.abs(d)<.04||Math.abs(d)>MAX_SHIFT||c.start+d<0)return c;
  corrected++;return {...c,start:c.start+d,end:c.end+d};
 });
 return corrected?{cues,corrected,anchors:anchors.length,total:source.length}:null;
}
// Query the movie clock at the displayed frame's capture time. A new
// transport revision (seek/pause) is a discontinuity, not a speed change.
function frameMovieTime(samples,capture,offset){
 if(!Array.isArray(samples)||!Number.isFinite(capture))return null;
 let before=null,after=null;
 for(const s of samples){
  const at=Number.isFinite(offset)&&Number.isFinite(s.hostAt)?s.hostAt-offset:s.at;
  if(!Number.isFinite(at)||!Number.isFinite(s.time))continue;
  if(at<=capture&&(!before||at>before.at))before={...s,at};
  if(at>capture&&(!after||at<after.at))after={...s,at};
 }
 if(!before||capture-before.at>1600)return null;
 if(!before.run)return before.time;
 const elapsed=(capture-before.at)/1000,rate=Number.isFinite(before.rate)?before.rate:1;
 const projected=before.time+elapsed*rate;
 if(after&&after.revision===before.revision&&after.at-before.at<=1600&&
    Math.abs(after.time-before.time-(after.at-before.at)/1000*rate)<=.25){
   return Math.max(0,before.time+(after.time-before.time)*(capture-before.at)/(after.at-before.at));
 }
 return Math.max(0,projected);
}
// Evidence-first, language-independent timing correlation. The reference is
// either an actual movie's embedded caption intervals or measured speech
// intervals, NEVER a random downloaded subtitle. Original cues stay immutable.
// Inspired by published signal-alignment methods; no third-party code copied.
function alignSpeech(source,reference,coverage=null){
 if(!Array.isArray(source)||!Array.isArray(reference)||source.length<25||reference.length<25||source.length>15000||reference.length>15000)return null;
 const step=.1,limit=300,windowBins=400;
 const valid=c=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&c.start>=0&&c.end>c.start&&c.end<43200;
 const speech=c=>valid(c)&&(!c.text||!/^\s*(?:\[[^\]]+\]|\([^)]*\)|[♪♫]+)\s*$/.test(c.text));
 const src=source.filter(speech),ref=reference.filter(speech);
 if(src.length<25||ref.length<25)return null;
 const first=Math.min(...src.map(c=>c.start)),last=Math.max(...src.map(c=>c.end));
 if(last-first<160)return null;
 const end=Math.max(last,Math.max(...ref.map(c=>c.end)))+35;
 const size=Math.ceil(end/step)+2;
 const raster=rows=>{
  const a=new Uint8Array(size);
  for(const c of rows)a.fill(1,Math.max(0,Math.round(c.start/step)),Math.min(size,Math.round(c.end/step)));
  return a;
 };
 const x=raster(src),y=raster(ref),windows=[];
 // Independently sampled non-overlapping windows, including the ending;
 // reject files whose evidence is confined to a single dense dialogue scene.
 const lo=Math.floor(first/step),hi=Math.floor(last/step)-windowBins;
 const count=Math.min(10,Math.floor((hi-lo)/windowBins)+1);
 const starts=coverage?coverage.flatMap(c=>{
  const start=Math.max(lo,Math.ceil(c.start/step)+limit),end=Math.min(hi,Math.floor(c.end/step)-windowBins-limit);
  return end<start?[]:[Math.round((start+end)/2)];
 }):Array.from({length:count},(_,i)=>Math.round(lo+(hi-lo)*i/(count-1)));
 for(const from of starts){let ones=0,edges=0;
  if(coverage&&!coverage.some(c=>c.start<=Math.max(0,(from-limit)*step)&&c.end>=(from+windowBins+limit)*step))continue;
  for(let j=from;j<from+windowBins;j++){ones+=x[j];if(j>from&&x[j]!==x[j-1])edges++;}
  if(ones>=windowBins*.15&&ones<=windowBins*.85&&edges>=10)windows.push({from,ones});
 }
 if(windows.length<4)return null;
 const score=(w,shift)=>{
  let both=0,yones=0;
  for(let j=w.from;j<w.from+windowBins;j++){
   const v=y[j+shift]||0;yones+=v;both+=x[j]*v;
  }
  const n=windowBins,a=w.ones,b=yones,d=Math.sqrt(a*(n-a)*b*(n-b));
  return d?(n*both-a*b)/d:-1;
 };
 const train=windows.filter((_,i)=>i%2===0),hold=windows.filter((_,i)=>i%2===1);
 const mean=(rows,d)=>rows.reduce((sum,w)=>sum+score(w,d),0)/rows.length;
 const candidates=[];for(let d=-limit;d<=limit;d++)candidates.push({d,s:mean(train,d)});
 candidates.sort((a,b)=>b.s-a.s||Math.abs(a.d)-Math.abs(b.d));
 const best=candidates[0],second=candidates.find(c=>Math.abs(c.d-best.d)>=8);
 if(!best||!second||best.s<.55||best.s-second.s<.10||Math.abs(best.d)<2)return null;
 const zeroTrain=mean(train,0),zeroHold=mean(hold,0),held=mean(hold,best.d);
 if(best.s-zeroTrain<.10||held<.50||held-zeroHold<.08)return null;
 // Reject drift, scene edits, periodic patterns and contradictory sections.
 // Every evidence window must support this particular global shift.
 for(const w of windows){
  const chosen=score(w,best.d),baseline=score(w,0);
  if(chosen<.35||chosen<baseline-.035)return null;
  let peak=-1;for(let d=-limit;d<=limit;d++)peak=Math.max(peak,score(w,d));
  if(peak-chosen>.14)return null;
 }
 const delta=best.d*step;
 if(source.some(c=>!valid(c)||c.start+delta<0))return null;
 return {cues:source.map(c=>({...c,start:c.start+delta,end:c.end+delta})),corrected:source.length,offset:delta,confidence:Math.min(best.s,held),evidenceWindows:windows.length,method:'speech-pattern'};
}
// Independent train/holdout exact dialogue anchors. Do not extrapolate a
// sparse reference, accept an alternate cut, or overwrite authored cues.
function verifiedReference(source,reference){
 if(!Array.isArray(source)||!Array.isArray(reference)||source.length>15000||reference.length>15000)return null;
 const a=unique(source),b=unique(reference),pairs=[];
 for(const [k,c] of a){const r=b.get(k);if(c&&r)pairs.push({x:c.start,y:r.start});}
 pairs.sort((a,b)=>a.x-b.x);
 if(pairs.length<12||pairs.at(-1).x-pairs[0].x<90)return null;
 const span=pairs.at(-1).x-pairs[0].x,train=pairs.filter((_,i)=>i%2===0),hold=pairs.filter((_,i)=>i%2);
 const samples=Array.from({length:Math.min(24,train.length)},(_,i)=>train[Math.round(i*(train.length-1)/(Math.min(24,train.length)-1))]);
 let best=null;
 for(let i=0;i<samples.length;i++)for(let j=i+1;j<samples.length;j++){
  const dx=samples[j].x-samples[i].x;if(dx<60)continue;
  const scale=(samples[j].y-samples[i].y)/dx,offset=samples[i].y-scale*samples[i].x;
  if(scale<.94||scale>1.065||Math.abs(offset)>120)continue;
  const hits=train.filter(p=>Math.abs(p.y-p.x*scale-offset)<=.45);
  const err=hits.reduce((a,p)=>a+Math.abs(p.y-p.x*scale-offset),0);
  if(!best||hits.length>best.hits.length||hits.length===best.hits.length&&err<best.err)best={scale,offset,hits,err};
 }
 if(!best||best.hits.length/train.length<.9)return null;
 const x=best.hits.reduce((a,p)=>a+p.x,0)/best.hits.length,y=best.hits.reduce((a,p)=>a+p.y,0)/best.hits.length;
 const variance=best.hits.reduce((a,p)=>a+(p.x-x)**2,0);
 if(!variance)return null;
 const scale=best.hits.reduce((a,p)=>a+(p.x-x)*(p.y-y),0)/variance,offset=y-x*scale;
 if(scale<.94||scale>1.065||Math.abs(offset)>120)return null;
 const residual=p=>Math.abs(p.y-p.x*scale-offset);
 if(hold.filter(p=>residual(p)<=.45).length/hold.length<.9)return null;
 const first=source[0]?.start,last=source.at(-1)?.end;
 if(!Number.isFinite(first)||!Number.isFinite(last)||last-first<90||span<(last-first)*.75||
    pairs[0].x-first>Math.max(30,(last-first)*.12)||last-pairs.at(-1).x>Math.max(30,(last-first)*.12))return null;
 for(let i=0;i<4;i++){const group=pairs.filter(p=>Math.min(3,Math.floor(4*(p.x-pairs[0].x)/span))===i);
  if(group.length<2||group.filter(p=>residual(p)<=.45).length/group.length<.85)return null;
 }
 const before=hold.reduce((a,p)=>a+Math.abs(p.y-p.x),0)/hold.length,after=hold.reduce((a,p)=>a+residual(p),0)/hold.length;
 if(before-after<.12||after>.30)return null;
 const cues=mapTiming(source,scale,offset);return cues?{cues,scale,offset,confidence:1-after/.45,method:'verified dialogue',evidenceWindows:4}:null;
}
function mapTiming(source,scale,offset){
 if(!Number.isFinite(scale)||scale<=0||!Number.isFinite(offset))return null;
 const move=t=>t*scale+offset;
 if(source.some(c=>!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.end<=c.start||move(c.start)<0))return null;
 // Preserve authored text, formatting and all explicit word timestamps.
 return source.map(c=>({...c,start:move(c.start),end:move(c.end),
  ...(Array.isArray(c.words)?{words:c.words.map(w=>({...w,...(Number.isFinite(w.start)?{start:move(w.start)}:{}),...(Number.isFinite(w.end)?{end:move(w.end)}:{})}))}:{}),
  ...(Array.isArray(c.markers)?{markers:c.markers.map(w=>({...w,...(Number.isFinite(w.start)?{start:move(w.start)}:{})}))}:{})}));
}
// Search common frame-rate conversions independently. Require a unique
// winning fit across rate hypotheses; do not choose the least-bad match.
function verifiedSpeech(source,reference,coverage){
 const fits=[];
 for(const scale of [1,24/25,25/24,24000/1001/25,25/(24000/1001),1000/1001,1001/1000]){
  const mapped=scale===1?source:mapTiming(source,scale,0);if(!mapped)continue;
  const fit=alignSpeech(mapped,reference,coverage);if(fit){
   const cues=mapTiming(source,scale,fit.offset);if(cues)fits.push({...fit,cues,scale,method:'movie audio'});
  }
 }
 fits.sort((a,b)=>b.confidence-a.confidence);
 const best=fits[0],next=fits.find(x=>Math.abs(x.offset-best.offset)+Math.abs(x.scale-best.scale)*(source.at(-1)?.end||0)>.6);
 if(!best||next&&best.confidence-next.confidence<.08)return null;
 return best;
}
function selectedCues(enabled,source,result){return enabled&&result?.source===source&&Array.isArray(result.cues)?result.cues:source;}
const api={language,preferences,match,rank,align,alignSpeech,frameMovieTime,verifiedReference,verifiedSpeech,mapTiming,selectedCues};if(typeof module==='object'&&module.exports)module.exports=api;root.MarmaladeSubtitleIntelligence=api;
})(typeof window!=='undefined'?window:globalThis);
