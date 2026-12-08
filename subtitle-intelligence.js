/* Personal language routing and conservative reference-based cue retiming. */
(() => {
  'use strict';
  const w=typeof window==='object'?window:globalThis;
  const alias={eng:'en',fra:'fr',fre:'fr',deu:'de',ger:'de',spa:'es',por:'pt',fas:'fa',per:'fa',ara:'ar',ind:'id',jpn:'ja',zho:'zh',chi:'zh',cmn:'zh',kor:'ko',rus:'ru',tur:'tr',ita:'it',hin:'hi',urd:'ur',ben:'bn',ukr:'uk',nld:'nl',dut:'nl',vie:'vi',tha:'th',swe:'sv',pol:'pl',heb:'he'};
  const region={IR:'fa',SA:'ar',ID:'id',JP:'ja',BR:'pt-BR'};
  function normalize(value){
    if(typeof value!=='string'||value.length>48)return '';
    const parts=value.trim().replace(/_/g,'-').split('-');
    parts[0]=alias[parts[0].toLowerCase()]||parts[0].toLowerCase();
    if(!/^[a-z]{2,8}$/.test(parts[0])||['und','mul','zxx'].includes(parts[0]))return '';
    try{return Intl.getCanonicalLocales(parts.join('-'))[0]||'';}catch{return '';}
  }
  function names(language){
    const normalized=normalize(language),parts=normalized.split('-');
    let script=parts.find(part=>/^[A-Z][a-z]{3}$/.test(part));
    if(!script&&parts.slice(1).some(part=>/^(?:[A-Z]{2}|\d{3})$/.test(part))){
      try{script=new Intl.Locale(normalized).maximize().script||'';}catch{}
    }
    return {normalized,base:parts[0],script};
  }
  function filenameLanguage(filename){
    const tokens=String(filename||'').replace(/\.[^.]+$/,'').split(/[.\s()[\]]+/).filter(Boolean);
    // Accept only a known ISO-639-2 code or explicit regional language at the
    // filename suffix. Ordinary words such as "it" are not reliable metadata.
    const suffix=tokens.at(-1)||'';
    return Object.prototype.hasOwnProperty.call(alias,suffix.toLowerCase())||/^[a-z]{2,3}[-_](?:[a-z]{4}[-_])?[a-z]{2}$/i.test(suffix)?normalize(suffix):'';
  }
  function choose(tracks,preferences){
    const choices=tracks.map(track=>({...track,...names(track.language)})).filter(track=>track.normalized&&!track.forced);
    for(const locale of preferences.filter(Boolean)){
      const want=names(locale);if(!want.normalized)continue;
      const ranked=choices.map((track,index)=>{
        if(want.base!==track.base||(want.script&&track.script&&want.script!==track.script))return null;
        // A generic matched language is preferable to the wrong named dialect.
        const language=track.normalized===want.normalized?5:want.script&&want.script===track.script?4:track.normalized===want.base?3:2;
        return {track,index,language,quality:Number(track.quality)||0};
      }).filter(Boolean).sort((a,b)=>b.language-a.language||b.quality-a.quality||a.index-b.index);
      if(ranked.length)return ranked[0].track;
    }
    return null;
  }
  const prefs=({manualLanguage,accountLanguage,deviceLanguages=[],country}={})=>
    [...new Set([manualLanguage,accountLanguage,...deviceLanguages,region[String(country||'').toUpperCase()]].map(normalize).filter(Boolean))];

  const comparable=cue=>String(cue?.text||'').slice(0,600).normalize('NFKC').toLowerCase()
    .replace(/<[^>]*>/g,' ').replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim();
  function anchors(cues,reference){
    if(cues.length>16000||reference.length>16000)return [];
    const unique=list=>{
      const map=new Map();
      for(const cue of list){
        const key=comparable(cue);
        if(key.length<9||!Number.isFinite(cue.start))continue;
        map.set(key,map.has(key)?null:cue.start);
      }
      return map;
    };
    const dst=unique(reference),out=[];
    for(const [key,x] of unique(cues)){
      const y=dst.get(key);
      if(x!==null&&y!=null&&x>=0&&y>=0)out.push({x,y});
    }
    return out.sort((a,b)=>a.x-b.x);
  }
  const med=values=>{const a=[...values].sort((x,y)=>x-y);return a[Math.floor(a.length/2)];};
  function line(group){
    if(group.length<4||group.at(-1).x-group[0].x<8)return null;
    // Median slopes resist occasional wrong subtitle matches. Sample at most
    // 25 points per segment, keeping the work bounded even for feature films.
    const sample=group.filter((_,i)=>i%Math.ceil(group.length/25)===0);
    const slopes=[];
    for(let i=0;i<sample.length;i++)for(let j=i+1;j<sample.length;j++)
      if(sample[j].x-sample[i].x>=3)slopes.push((sample[j].y-sample[i].y)/(sample[j].x-sample[i].x));
    if(!slopes.length)return null;
    const slope=med(slopes);if(slope<.8||slope>1.25)return null;
    const offset=med(group.map(a=>a.y-a.x*slope));
    const inliers=group.filter(a=>Math.abs(a.y-a.x*slope-offset)<=.55);
    if(inliers.length<4||inliers.length<group.length*.78)return null;
    return {slope,offset,lo:inliers[0].x,hi:inliers.at(-1).x,count:inliers.length};
  }
  function fit(points){
    if(points.length<4)return [];
    // Reject isolated false matches, but deliberately don't smooth over an
    // offset jump supported by multiple anchors on both sides of a cut.
    const filtered=points.filter((a,i)=>{
      const p=points[i-1],n=points[i+1];
      if(!p||!n)return true;
      const s=(n.y-p.y)/(n.x-p.x);
      return !(s>=.8&&s<=1.25&&Math.abs(a.y-(p.y+(a.x-p.x)*s))>2.5);
    });
    const groups=[[]];
    for(const a of filtered){
      const group=groups.at(-1),prev=group.at(-1);
      if(prev){
        const dx=a.x-prev.x,dy=a.y-prev.y;
        if(dx<=0||dy<=0||Math.abs(dy-dx)>Math.max(1.8,dx*.25))groups.push([]);
      }
      groups.at(-1).push(a);
    }
    const segments=groups.map(line).filter(Boolean);
    if(!segments.length||segments.length>24||segments.reduce((n,s)=>n+s.count,0)<points.length*.64)return [];
    for(let i=1;i<segments.length;i++)
      if(segments[i].lo*segments[i].slope+segments[i].offset<=segments[i-1].hi*segments[i-1].slope+segments[i-1].offset)return [];
    return segments;
  }
  function retime(cues,segments){
    if(!segments.length)return cues;
    const first=segments[0],last=segments.at(-1);
    return cues.flatMap(cue=>{
      const segment=segments.find((s,i)=>cue.start>=s.lo-(s===first?5:0)&&cue.end<=s.hi+(s===last?5:1));
      if(!segment){
        // Don't flash cues across an uncertain edit. At unrelated leading or
        // trailing portions retain the original unless it would overlap a
        // segment's mapped time. Interior gaps are uncertain removed scenes.
        if(cue.end<first.lo-5&&cue.end<first.lo*first.slope+first.offset)return [cue];
        if(cue.start>last.hi+5&&cue.start>last.hi*last.slope+last.offset)return [cue];
        return [];
      }
      const start=Math.max(0,segment.slope*cue.start+segment.offset),end=segment.slope*cue.end+segment.offset;
      if(!(end>start&&end-start<=Math.max(15,(cue.end-cue.start)*1.26)))return [];
      const projected={...cue,start,end};
      // WebVTT word markers carry absolute cue-media timestamps. Moving the
      // enclosing cue without moving them breaks the word-alignment editor.
      if(Array.isArray(cue.markers)){
        projected.markers=cue.markers.map(marker=>({...marker,start:segment.slope*marker.start+segment.offset}))
          .filter(marker=>Number.isFinite(marker.start)&&marker.start>start&&marker.start<end);
      }
      return [projected];
    }).sort((a,b)=>a.start-b.start);
  }
  function correct(cues,reference){
    const points=anchors(cues,reference);
    const coverage=cues.length>1?Math.max(0,cues.at(-1).start-cues[0].start):0;
    const minimum=Math.min(24,Math.max(4,Math.ceil(cues.length*.25)));
    if(points.length<minimum||points.at(-1).x-points[0].x<Math.min(1200,Math.max(8,coverage*.45)))
      return {cues,segments:[]};
    const segments=fit(points);
    if(!segments.length)return {cues,segments};
    const mapped=retime(cues,segments);
    if(mapped.length<cues.length*.7)return {cues,segments:[]};
    return {cues:mapped,segments};
  }

  // Language-independent envelope alignment on a timecode-valid *subtitle
  // reference*, never bare loudness. Windows use irregular relative gaps;
  // repetitive rhythmic patterns and non-unique matches cannot vote.
  function envelopeAnchors(cues,reference){
    if(cues.length<12||reference.length<12||cues.length>16000||reference.length>16000)return [];
    const windows=list=>{
      const times=[...new Set(list.map(c=>c.start).filter(x=>Number.isFinite(x)&&x>=0))].sort((a,b)=>a-b);
      const result=[];
      for(let i=0;i+5<times.length;i++){
        const gaps=times.slice(i+1,i+6).map((v,j)=>v-times[i+j]);
        const sum=gaps.reduce((n,d)=>n+d,0);
        if(sum<4||sum>38||Math.min(...gaps)<.4||Math.max(...gaps)<Math.min(...gaps)*1.8)continue;
        result.push({time:times[i+2],span:sum,shape:gaps.map(g=>g/sum)});
      }
      return result;
    };
    const known=windows(reference),source=windows(cues);
    if(known.length<8||source.length<8||known.length>16000)return [];
    // Bound candidate work (~4M comparisons max), but retain all potential
    // reference signatures to detect ambiguity rather than sampling it away.
    const enough=source.filter((_,i)=>i%Math.ceil(source.length/256)===0);
    const projected=[];
    for(const p of enough){
      let best=null,second=Infinity;
      for(const q of known){
        const factor=q.span/p.span;if(factor<.82||factor>1.22)continue;
        let distance=0;for(let i=0;i<5;i++)distance+=Math.abs(p.shape[i]-q.shape[i]);
        if(!best||distance<best.distance){second=best?.distance??Infinity;best={distance,time:q.time};}
        else second=Math.min(second,distance);
      }
      if(best&&best.distance<.052&&second-best.distance>.035)
        projected.push({x:p.time,y:best.time});
    }
    if(projected.length<8||projected.at(-1).x-projected[0].x<45)return [];
    return projected;
  }
  function correctEnvelope(cues,reference){
    const points=envelopeAnchors(cues,reference);
    if(points.length<8)return {cues,segments:[]};
    const segments=fit(points);
    if(!segments.length||segments.some(segment=>segment.count<5||segment.hi-segment.lo<19))return {cues,segments:[]};
    // Anchor center windows exclude the edges; if the map is materially
    // unsupported, keeping source captions beats dropping entire sections.
    const mapped=retime(cues,segments);
    return mapped.length>=cues.length*.85?{cues:mapped,segments}:{cues,segments:[]};
  }

  // Only explicit device/account opt-in plus already established movie
  // information can reach the configured provider. Never send filenames,
  // host/guest identity, room data, IP/geolocation fields, or account tokens.
  function externalPlan(meta,preferences,{enabled=false}={}){
    if(!enabled||!meta||!['movie','tv'].includes(meta.kind)||!/^tt\d{5,12}$/.test(String(meta.imdbId||'')))return null;
    const title=String(meta.title||'').normalize('NFC').trim();
    const year=Number(meta.year);
    if(!title||title.length>120||/[\u0000-\u001f\/\\:@?#]/u.test(title)||
        !Number.isInteger(year)||year<1880||year>2099)return null;
    const season=Number(meta.season),episode=Number(meta.episode);
    if(meta.kind==='tv'&&(!Number.isInteger(season)||season<1||season>999||
        !Number.isInteger(episode)||episode<1||episode>4999))return null;
    // SubDL's search endpoint asks for ISO short language codes.
    const language=preferences.map(normalize).find(x=>/^[a-z]{2}(?:-|$)/.test(x))?.split('-')[0];
    if(!language)return null;
    return Object.freeze({id:meta.imdbId,title,year,kind:meta.kind,language,
      season:meta.kind==='tv'?season:0,episode:meta.kind==='tv'?episode:0});
  }
  w.MarmaladeSubtitleIntelligence=Object.freeze({normalize,filenameLanguage,choose,prefs,anchors,fit,retime,correct,correctEnvelope,externalPlan});
})();
