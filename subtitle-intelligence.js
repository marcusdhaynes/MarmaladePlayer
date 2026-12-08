/* Personal language routing and conservative reference-based cue retiming. */
(() => {
  'use strict';
  const w=typeof window==='object'?window:globalThis;
  // ISO 639-2 registration authority (Library of Congress), both columns
  // mapped to ISO 639-1 where one exists. Kept local; no runtime lookup.
  // https://www.loc.gov/standards/iso639-2/ISO-639-2_utf-8.txt
  const alias=Object.fromEntries((`
    aar:aa abk:ab afr:af aka:ak alb:sq sqi:sq amh:am ara:ar arg:an arm:hy hye:hy asm:as ava:av ave:ae
    aym:ay aze:az bak:ba bam:bm baq:eu eus:eu bel:be ben:bn bis:bi bos:bs bre:br bul:bg bur:my mya:my
    cat:ca cha:ch che:ce chi:zh zho:zh chu:cu chv:cv cor:kw cos:co cre:cr cze:cs ces:cs dan:da div:dv
    dut:nl nld:nl dzo:dz eng:en epo:eo est:et ewe:ee fao:fo fij:fj fin:fi fre:fr fra:fr fry:fy ful:ff
    geo:ka kat:ka ger:de deu:de gla:gd gle:ga glg:gl glv:gv gre:el ell:el grn:gn guj:gu hat:ht hau:ha
    heb:he her:hz hin:hi hmo:ho hrv:hr hun:hu ibo:ig ice:is isl:is ido:io iii:ii iku:iu ile:ie ina:ia
    ind:id ipk:ik ita:it jav:jv jpn:ja kal:kl kan:kn kas:ks kau:kr kaz:kk khm:km kik:ki kin:rw kir:ky
    kom:kv kon:kg kor:ko kua:kj kur:ku lao:lo lat:la lav:lv lim:li lin:ln lit:lt ltz:lb lub:lu lug:lg
    mac:mk mkd:mk mah:mh mal:ml mao:mi mri:mi mar:mr may:ms msa:ms mlg:mg mlt:mt mon:mn nau:na nav:nv
    nbl:nr nde:nd ndo:ng nep:ne nno:nn nob:nb nor:no nya:ny oci:oc oji:oj ori:or orm:om oss:os pan:pa
    per:fa fas:fa pli:pi pol:pl por:pt pus:ps que:qu roh:rm rum:ro ron:ro run:rn rus:ru sag:sg san:sa
    sin:si slo:sk slk:sk slv:sl sme:se smo:sm sna:sn snd:sd som:so sot:st spa:es srd:sc srp:sr ssw:ss
    sun:su swa:sw swe:sv tah:ty tam:ta tat:tt tel:te tgk:tg tgl:tl tha:th tib:bo bod:bo tir:ti ton:to
    tsn:tn tso:ts tuk:tk tur:tr twi:tw uig:ug ukr:uk urd:ur uzb:uz ven:ve vie:vi vol:vo wel:cy cym:cy
    wln:wa wol:wo xho:xh yid:yi yor:yo zha:za zul:zu cmn:zh
  `).trim().split(/\s+/).map(pair=>pair.split(':')));
  const bareFileCodes=new Set('eng fra fre deu ger spa por fas per ara ind jpn zho chi cmn kor rus tur ita hin urd ben ukr nld dut vie tha swe pol heb'.split(' '));
  const region={IR:'fa',SA:'ar',ID:'id',JP:'ja',BR:'pt-BR'};
  function normalize(value){
    if(typeof value!=='string'||value.length>80)return '';
    const parts=value.trim().replace(/_/g,'-').split('-');
    const base=parts[0].toLowerCase();
    parts[0]=Object.prototype.hasOwnProperty.call(alias,base)?alias[base]:base;
    if(!/^[a-z]{2,8}$/.test(parts[0])||['und','mul','zxx'].includes(parts[0]))return '';
    try{
      const tag=Intl.getCanonicalLocales(parts.join('-'))[0]||'';
      // Unicode, transform, and private-use locale settings affect formatting,
      // not which subtitle track matches this language/script/region.
      return tag.split(/-[0-9a-z]-/i,1)[0];
    }catch{return '';}
  }
  function names(language){
    const normalized=normalize(language),parts=normalized.split('-');
    const script=parts.slice(1).find(part=>/^[A-Z][a-z]{3}$/.test(part))||'';
    const region=parts.slice(1).find(part=>/^(?:[A-Z]{2}|\d{3})$/.test(part))||'';
    let likelyScript=script;
    if(normalized&&!likelyScript){
      try{likelyScript=new Intl.Locale(normalized).maximize().script||'';}catch{}
    }
    return {normalized,base:parts[0],script,region,likelyScript};
  }
  function filenameLanguage(filename){
    let stem=String(filename||'').replace(/\.[^.]+$/,'').trim();
    // Caption qualifiers are not locale metadata. In particular, uppercase
    // [HI] commonly means hearing-impaired; explicit [hi] remains Hindi.
    for(let i=0;i<3;i++){
      const trimmed=stem.replace(/(?:[.\s]*(?:\[(?:sdh|cc)\]|\((?:sdh|cc)\))|[.\s]+(?:sdh|cc))$/i,'')
        .replace(/[.\s]*(?:\[HI\]|\(HI\))$/,'').trim();
      if(trimmed===stem)break;
      stem=trimmed;
    }
    const annotated=stem.match(/(?:\[([a-z]{2,3}(?:[-_][a-z0-9]{2,4}){0,2})\]|\(([a-z]{2,3}(?:[-_][a-z0-9]{2,4}){0,2})\))$/i);
    const suffix=annotated?.[1]||annotated?.[2]||stem.split(/[.\s]+/).at(-1)||'';
    const regional=/^[a-z]{2,3}[-_](?:[a-z]{4}[-_])?(?:[a-z]{2}|\d{3})$/i.test(suffix);
    const scripted=/^[a-z]{2,3}[-_][a-z]{4}$/i.test(suffix);
    // Do not infer a language merely because a title ends in a short word
    // (including three-letter titles such as Cat, May, or Run).
    return annotated||regional||scripted||bareFileCodes.has(suffix.toLowerCase())?normalize(suffix):'';
  }
  function choose(tracks,preferences){
    const choices=tracks.map(track=>({...track,...names(track.language)})).filter(track=>track.normalized&&!track.forced);
    for(const locale of preferences.filter(Boolean)){
      const want=names(locale);if(!want.normalized)continue;
      const script=want.script||(want.region?want.likelyScript:'');
      let best=null;
      for(const track of choices){
        if(want.base!==track.base||(script&&track.likelyScript&&script!==track.likelyScript))continue;
        // An inferred script is compatibility evidence, not a reason for a
        // different named dialect to outrank an unqualified language track.
        const rank=track.normalized===want.normalized?5:
          want.region&&track.region===want.region?4:
          !track.region&&script&&track.script===script?3:
          track.normalized===want.base?2:1;
        const quality=Number(track.quality);
        const score=Number.isFinite(quality)?quality:0;
        if(!best||rank>best.rank||(rank===best.rank&&score>best.score))best={track,rank,score};
      }
      if(best)return best.track;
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
        map.set(key,map.has(key)?null:cue);
      }
      return map;
    };
    const dst=unique(reference),out=[];
    for(const [key,x] of unique(cues)){
      const y=dst.get(key);
      if(x&&y&&x.start>=0&&y.start>=0)out.push({x:x.start,y:y.start,src:x,dst:y});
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
      const projected=projectCue(cue,segment);
      return projected?[projected]:[];
    }).sort((a,b)=>a.start-b.start);
  }
  function projectCue(cue,segment){
    const start=Math.max(0,segment.slope*cue.start+segment.offset),end=segment.slope*cue.end+segment.offset;
    if(!(end>start&&end-start<=Math.max(15,(cue.end-cue.start)*1.26)))return null;
    const projected={...cue,start,end};
    // WebVTT inline markers are absolute timestamps on the cue timeline.
    if(Array.isArray(cue.markers)){
      projected.markers=cue.markers.map(marker=>({...marker,start:segment.slope*marker.start+segment.offset}))
        .filter(marker=>Number.isFinite(marker.start)&&marker.start>start&&marker.start<end);
    }
    return projected;
  }
  const presentationTolerance=.12; // about three 24 fps presentation frames
  function referenceFit(points){
    const deltas=points.slice(1).map((p,i)=>p.x-points[i].x);
    if(deltas.some(n=>!(n>0))||points.some((p,i)=>i&&p.y<=points[i-1].y))return [];
    const maxGap=Math.max(18,med(deltas)*5);
    const groups=[[]];
    for(const p of points){
      const before=groups.at(-1).at(-1);
      if(before){
        const dx=p.x-before.x,dy=p.y-before.y;
        // No huge extrapolation through sparsely evidenced parts of the cut.
        if(dx>maxGap||dy>maxGap*1.26)return [];
        if(Math.abs(dy-dx)>Math.max(1.65,dx*.22))groups.push([]);
      }
      groups.at(-1).push(p);
    }
    if(groups.length>24)return [];
    const segments=[];
    for(const group of groups){
      // Freeze an interleaved validation set before estimating slope or
      // intercept. The split is based on ordered timeline discontinuities;
      // withheld points never take part in within-segment regression.
      const train=group.filter((_,i)=>i%4!==2),holdout=group.filter((_,i)=>i%4===2);
      if(!holdout.length)return [];
      const model=line(train);
      if(!model)return [];
      const project=x=>model.slope*x+model.offset;
      const near=p=>Math.abs(project(p.x)-p.y)<=.24;
      if(!holdout.every(near)||!train.every(near))return [];
      const last=group.at(-1),first=group[0];
      if(!Number.isFinite(last.src.end)||!Number.isFinite(last.dst.end)||
        last.src.end<=last.x||last.dst.end<=last.y)return [];
      // A confirmed final cue earns only its evidenced duration, never a
      // fixed extra second into a removed scene. Its end can be slightly
      // different between subtitle sources without implying a different cut.
      // A subtitle author may consistently hold phrases longer than the
      // native track. Learn a small, bounded allowance from earlier matching
      // cue durations, never from the boundary cue being tested.
      const durationDelta=group.slice(0,-1).map(p=>(p.src.end-p.x)*model.slope-(p.dst.end-p.y));
      const authorTail=Math.min(.65,Math.max(0,med(durationDelta)));
      const end=Math.min(last.src.end,(last.dst.end+presentationTolerance+authorTail-model.offset)/model.slope);
      const prev=segments.at(-1);
      if(end<=last.x||(prev&&(prev.end>first.x||prev.end*prev.slope+prev.offset>project(first.x))))return [];
      segments.push({...model,lo:first.x,hi:last.x,end,count:group.length});
    }
    return segments;
  }
  function applyReferenceMap(cues,segments,anchors){
    const mapped=[];
    const first=segments[0],last=segments.at(-1);
    // Leading/trailing captions have no two-sided cut evidence. Do not
    // guess at missing material or silently erase those captions.
    if(cues[0].start<first.lo||cues.at(-1).start>last.hi)return null;
    let i=0;
    for(const cue of cues){
      while(i+1<segments.length&&cue.start>=segments[i+1].lo)i++;
      const segment=segments[i];
      if(cue.start<segment.lo||cue.start>segment.hi||cue.end>segment.end+1e-6){
        if(anchors.has(cue))return null; // don't silently destroy a known matching cue
        continue;
      }
      const adjusted=projectCue(cue,segment);
      if(!adjusted||adjusted.start<(mapped.at(-1)?.start??0))return null;
      mapped.push(adjusted);
    }
    return mapped;
  }
  function correct(cues,reference){
    const original={cues,segments:[]};
    if(cues.length<5||reference.length<5)return original;
    const valid=(c,i,list)=>Number.isFinite(c.start)&&Number.isFinite(c.end)&&
      c.start>=0&&c.end>c.start&&(!i||c.start>=list[i-1].start);
    if(!cues.every(valid)||!reference.every(valid))return original;
    const points=anchors(cues,reference);
    const coverage=cues.at(-1).start-cues[0].start;
    const referenceCoverage=reference.at(-1).start-reference[0].start;
    const minimum=Math.max(5,Math.ceil(Math.max(cues.length,reference.length)*.35));
    if(points.length<minimum||
      points.at(-1).x-points[0].x<Math.max(8,coverage*.62)||
      points.at(-1).y-points[0].y<Math.max(8,referenceCoverage*.62))return original;
    if(points.every(p=>Math.abs(p.y-p.x)<=presentationTolerance))return original;
    const segments=referenceFit(points);
    if(!segments.length)return original;
    if(segments.length===1&&cues.every(c=>Math.abs(c.start*segments[0].slope+segments[0].offset-c.start)<=presentationTolerance&&
      Math.abs(c.end*segments[0].slope+segments[0].offset-c.end)<=presentationTolerance))return original;
    const mapped=applyReferenceMap(cues,segments,new Set(points.map(p=>p.src)));
    // Lack of a cut is not evidence that a cue can be dropped. Require
    // complete coverage unless both sides of a real edit were validated.
    if(!mapped||mapped.length<cues.length*(segments.length===1?1:.70))return original;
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
