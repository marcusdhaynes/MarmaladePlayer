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
const api={language,preferences,match,rank,align,frameMovieTime};if(typeof module==='object'&&module.exports)module.exports=api;root.MarmaladeSubtitleIntelligence=api;
})(typeof window!=='undefined'?window:globalThis);
