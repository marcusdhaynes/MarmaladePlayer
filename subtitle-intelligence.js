/* Confidence-gated subtitle language and piecewise reference alignment. */
(function core(root){
'use strict';
const aliases={eng:'en',ara:'ar',ind:'id',spa:'es',fra:'fr',fre:'fr',deu:'de',ger:'de',por:'pt',ita:'it',rus:'ru',tur:'tr',fas:'fa',per:'fa',hin:'hi',jpn:'ja',kor:'ko',zho:'zh',chi:'zh',nld:'nl',dut:'nl',ces:'cs',cze:'cs',ell:'el',gre:'el',ron:'ro',rum:'ro',pol:'pl',ukr:'uk',vie:'vi',tha:'th',heb:'he',ben:'bn',urd:'ur',msa:'ms',may:'ms',swe:'sv',nor:'no',dan:'da',fin:'fi',hun:'hu',hrv:'hr',srp:'sr',bul:'bg',slk:'sk',slo:'sk',slv:'sl',cat:'ca',tam:'ta',tel:'te',mal:'ml',mar:'mr',swa:'sw',fil:'fil',tgl:'tl',pob:'pt-BR',pbr:'pt-BR'};
function language(value){
 let v=String(value||'').trim().replace(/_/g,'-');if(!v||/^(und|mul|zxx|auto)$/i.test(v))return '';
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
// Exact, unique dialogue anchors. Only correct in locally corroborated regions;
// never stretch a cue across a scene insertion/deletion or extrapolate far.
function align(source,reference){
 if(!Array.isArray(source)||!Array.isArray(reference)||source.length>15000||reference.length>15000)return null;
 const left=unique(source),right=unique(reference),pairs=[];
 for(const [k,c] of left){const r=right.get(k);if(c&&r&&Math.abs(r.start-c.start)<=3600)pairs.push({c,r});}
 pairs.sort((a,b)=>a.c.start-b.c.start);
 if(pairs.length<5)return null;
 const ordered=pairs.filter((p,i)=>{const before=pairs[i-1],after=pairs[i+1];return (!before||before.r.start<p.r.start)&&(!after||p.r.start<after.r.start);});
 if(ordered.length<5||ordered.length/pairs.length<.85||ordered.at(-1).c.start-ordered[0].c.start<30)return null;
 const good=(a,b)=>{if(!a||!b)return false;const x=b.c.start-a.c.start,y=b.r.start-a.r.start;return x>=.2&&x<=180&&y>0&&Math.abs(y-x)<=Math.max(1.1,x*.075);};
 const anchors=ordered.filter((p,i)=>good(ordered[i-1],p)||good(p,ordered[i+1]));
 if(anchors.length<5)return null;
 const exact=new Map(anchors.map(p=>[p.c,p.r]));let cursor=0,corrected=0;
 const cues=source.map(c=>{
  const r=exact.get(c);if(r){corrected++;return {...c,start:r.start,end:r.end};}
  while(cursor<anchors.length&&anchors[cursor].c.start<c.start)cursor++;
  const a=anchors[cursor-1],b=anchors[cursor];
  if(!good(a,b)||c.start<a.c.end||c.end>b.c.start)return c;
  const scale=(b.r.start-a.r.start)/(b.c.start-a.c.start);
  const start=a.r.start+(c.start-a.c.start)*scale,end=a.r.start+(c.end-a.c.start)*scale;
  if(start<a.r.end||end>b.r.start||end<=start)return c;
  corrected++;return {...c,start,end};
 });
 if(corrected<5)return null;
 return {cues:cues.sort((a,b)=>a.start-b.start||a.end-b.end),corrected,anchors:anchors.length,total:source.length};
}
const api={language,preferences,match,rank,align};if(typeof module==='object'&&module.exports)module.exports=api;root.MarmaladeSubtitleIntelligence=api;
})(typeof window!=='undefined'?window:globalThis);
