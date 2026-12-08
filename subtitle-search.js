/* Personal subtitle window: file import, multi-source discovery and appearance.
   No quality, encoding, transport, capture or WebRTC changes. */
(() => {
  'use strict';
  const bridge=window.MarmaladeAddonBridge;
  if(!bridge||!document.querySelector('#subtitlePositionGrid'))return;
  const {state,el}=bridge, panel=el.subtitlePanel;
  const appearance=panel.querySelector('.subtitle-style');
  const actions=el.loadSubtitle.closest('.popover-actions');
  panel.classList.add('subtitle-studio');
  panel.querySelector('.popover-heading strong').textContent='My Subtitles';
  el.loadSubtitle.textContent='Load .srt / .vtt / .sub';
  el.hideSubtitle.textContent='Off';
  const css=document.createElement('style');
  css.textContent=[
    '.subtitle-studio{position:fixed!important;z-index:1210!important;top:12px;left:12px;right:auto!important;bottom:auto!important;width:min(344px,calc(100vw - 24px))!important;max-height:calc(100dvh - 24px)!important;overflow-y:auto;overscroll-behavior:contain;box-shadow:0 22px 56px #000b;background:#19191fee}',
    '.subtitle-studio[hidden]{display:none!important}',
    '.subtitle-studio.subtitle-mobile-below{left:50%!important;transform:translateX(-50%)!important;top:var(--subtitle-top,12px)!important;right:auto!important;bottom:auto!important;width:min(460px,calc(100vw - 24px))!important;max-height:var(--subtitle-space,calc(100dvh - 24px))!important}',
    '.subtitle-studio .sub-tabs{display:grid;grid-template-columns:1fr 1fr;gap:5px}',
    '.subtitle-studio .sub-tabs button[aria-selected=true]{border-color:#ffad69;background:#51372c;color:#fff}',
    '.subtitle-studio .sub-view[hidden]{display:none!important}',
    '.subtitle-studio .sub-search{display:flex;flex-direction:column;gap:7px}',
    '.subtitle-studio .sub-search label{display:flex;flex-direction:column;align-items:stretch;gap:3px;font-size:10px}',
    '.subtitle-studio .sub-input{width:100%;min-width:0;background:#252229;border:1px solid #62525b;border-radius:6px;color:#f5e8de;font:inherit;padding:7px}',
    '.subtitle-studio .sub-pair{display:grid;grid-template-columns:1fr 1fr;gap:7px}',
    '.subtitle-studio .sub-actions{display:grid;grid-template-columns:1fr auto;gap:6px}',
    '.subtitle-studio .sub-search details{border-top:1px solid #ffffff22;padding-top:6px}',
    '.subtitle-studio .sub-search summary{font-size:10px;color:#ffd1a2;cursor:pointer}',
    '.subtitle-studio .sub-search details[open]>summary{margin-bottom:7px}',
    '.subtitle-studio .sub-links{display:flex;flex-wrap:wrap;gap:5px}',
    '.subtitle-studio .sub-links a{color:#ffd2a3;border:1px solid #604e49;padding:4px 6px;text-decoration:none;border-radius:5px;font-size:10px}',
    '.subtitle-studio .sub-results{display:flex;flex-direction:column;gap:5px;max-height:220px;overflow-y:auto}',
    '.subtitle-studio .sub-result{display:flex;align-items:center;gap:7px;justify-content:space-between;padding:7px;background:#ffffff0a;border:1px solid #ffffff1a;border-radius:6px}',
    '.subtitle-studio .sub-result div:first-child{flex:1;min-width:0;overflow-wrap:anywhere}',
    '.subtitle-studio .sub-result strong{display:block;font-size:10px}',
    '.subtitle-studio .sub-result small,.subtitle-studio .sub-note{font-size:9px;color:#bfb1b9;line-height:1.4}',
    '.subtitle-studio .sub-result a,.subtitle-studio .sub-result button{font-size:10px;padding:5px 7px;text-decoration:none;border:1px solid #6a5548;border-radius:5px;background:#352c2b;color:#ffdaaa}',
    '.subtitle-studio .subtitle-style{border:0;padding:0;gap:5px}',
    '.subtitle-studio .sub-setting-value{display:inline-block;min-width:32px;text-align:right;font-size:9px;color:#ffd8ac;font-variant-numeric:tabular-nums}',
    '.subtitle-studio .subtitle-style-row{grid-template-columns:minmax(0,1fr) 26px minmax(80px,102px) 45px}',
    '.subtitle-studio input[type=checkbox]{accent-color:#ffa869}',
    '@media(max-width:450px){.subtitle-studio .sub-results{max-height:165px}.subtitle-studio .subtitle-style-row{grid-template-columns:minmax(0,1fr) 24px minmax(70px,92px) 43px;gap:4px}}'
  ].join('\n');
  document.head.append(css);
  const tabs=document.createElement('div');
  tabs.className='sub-tabs';tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Subtitle tools');
  tabs.innerHTML='<button id="subFindTab" type="button" role="tab" aria-selected="true" aria-controls="subFindView">Find Subtitles</button>'+
    '<button id="subStyleTab" type="button" role="tab" aria-selected="false" aria-controls="subStyleView">Appearance</button>';
  actions.insertAdjacentElement('afterend',tabs);
  const find=document.createElement('section'),style=document.createElement('section');
  find.id='subFindView';find.className='sub-view';find.setAttribute('role','tabpanel');
  style.id='subStyleView';style.className='sub-view';style.setAttribute('role','tabpanel');style.hidden=true;
  tabs.insertAdjacentElement('afterend',find);find.insertAdjacentElement('afterend',style);style.append(appearance);
  // Appearance controls create their own single, aligned value outputs.
  // Avoid adding duplicate outputs that shift the slider columns.

  function place(){
    if(panel.hidden)return;
    if(window.MarmaladeDockPlayerPanel?.(panel))return;
    const full=(document.fullscreenElement||document.webkitFullscreenElement)===el.stage;
    const parent=full?el.stage:document.body;
    if(panel.parentElement!==parent)parent.append(panel);
    panel.classList.remove('subtitle-mobile-below');
    panel.style.removeProperty('transform');
    panel.style.removeProperty('--subtitle-top');
    panel.style.removeProperty('--subtitle-space');
    window.MarmaladeAnchorPlayerPanel?.(panel);
  }
  window.MarmaladeSubtitlePanelReposition=place;
  if(typeof ResizeObserver==='function')new ResizeObserver(()=>{if(!panel.hidden)place();}).observe(panel);
  function tab(which){
    find.hidden=which!=='find';style.hidden=which!=='style';
    tabs.querySelector('#subFindTab').setAttribute('aria-selected',String(which==='find'));
    tabs.querySelector('#subStyleTab').setAttribute('aria-selected',String(which==='style'));
    place();
    window.MarmaladeSubtitleRefresh?.();
  }
  tabs.querySelector('#subFindTab').addEventListener('click',()=>tab('find'));
  tabs.querySelector('#subStyleTab').addEventListener('click',()=>tab('style'));
  addEventListener('resize',place,{passive:true});
  addEventListener('orientationchange',place,{passive:true});
  window.visualViewport?.addEventListener('resize',place,{passive:true});
  addEventListener('scroll',place,{passive:true});
  document.addEventListener('fullscreenchange',place);
  document.addEventListener('webkitfullscreenchange',place);
  el.subtitleBtn.setAttribute('aria-controls','subtitlePanel');
  el.subtitleBtn.addEventListener('click',()=>{if(!panel.hidden){defaultFromFile();place();}});

  const form=document.createElement('form');
  form.className='sub-search';form.id='subSearchForm';
  form.innerHTML=
    '<label>Movie / Series Name<input class="sub-input" type="search" id="subSearchTitle" maxlength="160" required placeholder="Auto-Filled From the Video" autocomplete="off"></label>'+
    '<div class="sub-pair"><label>Year<input class="sub-input" type="number" min="1890" max="2100" id="subSearchYear" placeholder="Any"></label>'+
    '<label>Language<select class="sub-input" id="subSearchLanguage">'+
    [['en','English'],['ar','Arabic'],['id','Indonesian'],['es','Spanish'],['fr','French'],['de','German'],['pt','Portuguese'],['it','Italian'],['ru','Russian'],['tr','Turkish'],['fa','Persian'],['hi','Hindi'],['ja','Japanese'],['ko','Korean'],['zh','Chinese'],['','All languages']]
    .map(([v,n])=>'<option value="'+v+'">'+n+'</option>').join('')+'</select></label></div>'+
    '<div class="sub-pair"><label>Quality<select class="sub-input" id="subSearchQuality">'+
    [['','Any'],['480p','480p'],['720p','720p'],['1080p','1080p'],['2160p','4K / 2160p'],['BluRay','BluRay'],['WEB','WEB / WEB-DL']]
    .map(([v,n])=>'<option value="'+v+'">'+n+'</option>').join('')+'</select></label>'+
    '<label>Type<select class="sub-input" id="subSearchType"><option value="movie">Movie</option><option value="tv">TV Series</option></select></label></div>'+
    '<details id="subSearchAdvanced"><summary>Episode Filters</summary><div class="sub-pair">'+
    '<label>Season<input class="sub-input" type="number" id="subSearchSeason" min="1" max="999" placeholder="Any"></label>'+
    '<label>Episode<input class="sub-input" type="number" id="subSearchEpisode" min="1" max="9999" placeholder="Any"></label></div></details>'+
    '<div class="sub-actions"><button id="subSearchSubmit" type="submit">Search Subtitles</button>'+
    '<button id="subSearchReset" type="button">↺ File</button></div>'+
    '<div class="sub-note" id="subSearchStatus" role="status" aria-live="polite">Based on your video filename.</div>'+
    '<div id="subSearchResults" class="sub-results" aria-label="Subtitle results"></div>'+
    '<div id="subSearchCatalogs" class="sub-links" aria-label="SubDL website"></div>'+
    '<div class="sub-note">SubDL + OpenSubtitles · No API key needed</div>';
  find.append(form);
  const $=id=>form.querySelector('#'+id);
  const title=$('subSearchTitle'),year=$('subSearchYear'),lang=$('subSearchLanguage'),
    quality=$('subSearchQuality'),kind=$('subSearchType'),
    season=$('subSearchSeason'),episode=$('subSearchEpisode'),
    progress=$('subSearchStatus'),results=$('subSearchResults'),
    catalogs=$('subSearchCatalogs'),submit=$('subSearchSubmit'),
    proxyUrl='https://marmalade-subdl-proxy-somnielsynchreaua-4637.vercel.app/api/subtitles';
  const preferredLanguageKey='marmalade:preferred-subtitle-language';
  try{
    const saved=localStorage.getItem(preferredLanguageKey);
    if(saved!==null&&Array.from(lang.options).some(option=>option.value===saved))lang.value=saved;
  }catch{}
  lang.addEventListener('change',()=>{
    try{localStorage.setItem(preferredLanguageKey,lang.value);}catch{}
    const setting=document.getElementById('preferredSubtitleLanguage');if(setting)setting.value=lang.value;
  });
  const matcher=window.MarmaladeSubtitleMatch;
  function videoFilename(){
    if(state.role==='host'&&state.file?.name)return state.file.name;
    if(state.role==='guest'&&state.remoteFileName)return state.remoteFileName;
    const v=String(el.fileName.textContent||'');
    return /^(Nothing selected|Hosted stream|Shared player window)$/i.test(v)?'':v;
  }
  function parseFilename(raw){
    const name=String(raw||'').replace(/\.(mkv|mp4|webm|avi|m4v|mov|flv|ts|wmv)$/i,'').replace(/[._]/g,' ')
      .replace(/\[[^\]]*\]/g,' ').replace(/\s+/g,' ').trim();
    const episodeMatch=name.match(/\bS(\d{1,3})E(\d{1,4})\b/i)||name.match(/\b(\d{1,3})x(\d{1,4})\b/i);
    const yearMatch=name.match(/\b(19\d{2}|20\d{2})\b/);
    const release=name.match(/\b(480p|720p|1080p|2160p|4k|BluRay|WEB[- ]?DL|WEBRip|BDRip|x26[45]|HEVC|REMUX)\b/i);
    const cutoff=Math.min(name.length,...[episodeMatch,yearMatch,release].filter(Boolean).map(v=>v.index));
    const q=release?.[1]||'';
    return {title:name.slice(0,cutoff).replace(/[\s(-]+$/,'')||name,year:yearMatch?.[1]||'',
      season:episodeMatch?.[1]||'',episode:episodeMatch?.[2]||'',kind:episodeMatch?'tv':'movie',
      quality:/^(4k|2160p)$/i.test(q)?'2160p':/^web/i.test(q)?'WEB':q};
  }
  let priorName='',edited=false,sequence=0,controller=null;
  function defaultFromFile(force=false){
    const current=videoFilename();
    if(!force&&current===priorName)return;
    priorName=current;
    const info=parseFilename(current);
    title.value=info.title;year.value=info.year;kind.value=info.kind;
    season.value=info.season;episode.value=info.episode;
    quality.value=[...quality.options].some(x=>x.value===info.quality)?info.quality:'';
    edited=false;catalogLinks();
  }
  for(const input of [title,year,lang,quality,kind,season,episode])
    input.addEventListener('input',()=>{edited=true;catalogLinks();});
  $('subSearchReset').addEventListener('click',()=>defaultFromFile(true));
  const a=(label,url)=>{
    const element=document.createElement('a');element.href=url;element.target='_blank';
    element.rel='noopener noreferrer';element.textContent=label;return element;
  };
  function catalogLinks(){
    catalogs.replaceChildren();
    if(!title.value.trim())return;
    catalogs.append(a('Browse SubDL ↗','https://subdl.com/'));
  }
  function matchQuality(name){
    return matcher.matchesQuality(name,quality.value);
  }
  function dlUrl(path){
    try{
      const url=new URL(path,'https://dl.subdl.com');
      if(url.protocol!=='https:'||url.hostname!=='dl.subdl.com'||!url.pathname.startsWith('/subtitle/'))return '';
      // SubDL sometimes embeds the server API key in a returned download URL.
      // Anonymous subtitle downloads must not propagate those credentials.
      for(const key of ['api_key','token','key'])url.searchParams.delete(key);
      return url.href;
    }catch{return '';}
  }
  function subdlResults(raw,{ignoreQuality=false}={}){
    const found=[];
    for(const s of Array.isArray(raw?.subtitles)?raw.subtitles:[]){
      // SubDL v1 returns ZIP packs if unpack_files is absent.
      const files=Array.isArray(s.unpack_files)&&s.unpack_files.length?s.unpack_files:[s];
      for(const file of files){
        const release=String(file.release_name||s.release_name||file.name||s.name||'Subtitle');
        const filename=String(file.name||s.name||'');
        const language=String(file.language||file.lang||s.language||s.lang||'').toLowerCase();
        if((!ignoreQuality&&!matchQuality(release+' '+filename))||
           !matcher.matchesLanguage(language,lang.value)||
           !matcher.matchesEpisode(file,s,kind.value,season.value,episode.value))continue;
        // Validate each unpacked file, even when the upstream title identity
        // is correct. One archive may contain differently labelled releases.
        if(kind.value!=='tv'&&year.value){
          const requested=Number(year.value),searched=title.value.trim();
          const years=[file.name,file.release_name].map(v=>matcher.releaseYear(v,searched)).filter(Boolean);
          if(years.some(y=>y!==requested))continue;
        }
        const url=dlUrl(file.url||s.url);
        if(!url)continue;
        const packaged=file===s||/\.zip(?:$|\?)/i.test(url);
        const displayFile=filename||(/\.zip(?:$|\?)/i.test(url)?'SubDL.zip':'SubDL.srt');
        found.push({source:'SubDL',name:release,lang:language,filename:displayFile,url,
          fps:Number(file.fps||s.fps)||0,
          site:'https://subdl.com/',direct:true,archive:packaged});
      }
    }
    return found;
  }
  function reflectSearchRows(){
    results.querySelectorAll('.sub-result-use').forEach(button=>button.reflectSubtitleState?.());
  }
  window.addEventListener('marmalade:subtitles-changed',reflectSearchRows);
  window.addEventListener('marmalade:media-cleared',reflectSearchRows);
  function row(item){
    const root=document.createElement('div');root.className='sub-result';
    const info=document.createElement('div'),name=document.createElement('strong'),detail=document.createElement('small');
    name.textContent=item.name.slice(0,140);
    const comparison=matcher.compareRelease(videoFilename(),item.name+' '+item.filename);
    const hint=comparison.editionMismatch?'Different Edition':comparison.editionMatch?'Edition Label Matches':
      comparison.sourceMismatch?'Different Source':comparison.sourceMatch?'Source Label Matches':'';
    detail.textContent=[item.source,String(item.lang||'').toUpperCase(),hint].filter(Boolean).join(' · ');
    if(hint)detail.title='Release-name metadata only; subtitle timing is not verified.';
    info.append(name,detail);
    const buttons=document.createElement('div');buttons.className='sub-result-actions';
    if(item.url){
      const use=document.createElement('button');use.type='button';use.className='sub-result-use';
      use.dataset.subtitleUrl=item.url;
      const reflect=()=>{
        const status=window.MarmaladeSubtitleSearchState?.(item)||'new';
        if(use.dataset.loading==='true')return;
        use.textContent=status==='active'?'Active':status==='loaded'?'Select':'Use';
        use.disabled=status==='active';
        use.setAttribute('aria-pressed',String(status==='active'));
      };
      use.reflectSubtitleState=reflect;reflect();
      use.addEventListener('click',async()=>{
        use.dataset.loading='true';use.disabled=true;use.textContent='Loading…';
        try{
          if(typeof window.MarmaladeSubtitleUseSearchResult!=='function')
            throw Error('Subtitle Loader Unavailable');
          const result=await window.MarmaladeSubtitleUseSearchResult(item);
          if(!result?.cues?.length)throw Error('No Readable Subtitle Cues');
          // Reflect all rows from the authoritative active subtitle identity.
        }catch(error){
          use.textContent='Use';
          const reason=String(error?.message||error).slice(0,180);
          progress.textContent='Could Not Load This Subtitle: '+reason+
            '. Download the file to import the ZIP or text subtitle locally.';
        }finally{delete use.dataset.loading;reflectSearchRows();}
      });
      buttons.append(use);
    }
    buttons.append(a(item.url?'Download ↗':'SubDL ↗',item.url||item.site));
    root.append(info,buttons);return root;
  }
  async function get(url,options,signal){
    const r=await fetch(url,{...options,signal});
    if(!r.ok)throw Error(r.status===429?'Too many requests; try again shortly':'Subtitle service HTTP '+r.status);
    return r.json();
  }
  // SubDL currently returns only a subtitles array for its first result.
  // Never assume the upstream year parameter disambiguated similarly named films.
  function selectedSubdlRelease(data) {
    const selected=matcher.selectTitle(data,title.value.trim(),year.value,kind.value);
    if(selected?.index===0){
      const items=subdlResults(data);
      const alternatives=!items.length&&quality.value?subdlResults(data,{ignoreQuality:true}):[];
      return {items:items.length?items:alternatives,media:selected.title,
        qualityFallback:!items.length&&alternatives.length>0};
    }
    const requested=Number(year.value||0);
    if(requested) {
      const identityAvailable=Array.isArray(data?.results)&&data.results.length>0;
      const matching=(Array.isArray(data?.subtitles)?data.subtitles:[]).filter(sub=>{
        const label=[sub.release_name,sub.name,...(sub.unpack_files||[])
          .flatMap(file=>[file.release_name,file.name])].filter(Boolean).join(' ');
        const knownYear=matcher.releaseYear(label,title.value.trim());
        // Existing SubDL proxy strips results[]. Unknown year does not mean
        // a different movie. Explicit mismatched years remain excluded.
        return knownYear===requested||(!identityAvailable&&knownYear===null);
      });
      if(matching.length){
        const items=subdlResults({subtitles:matching});
        const alternatives=!items.length&&quality.value?
          subdlResults({subtitles:matching},{ignoreQuality:true}):[];
        return {items:items.length?items:alternatives,
          media:{name:title.value.trim(),year:requested},
          qualityFallback:!items.length&&alternatives.length>0,
          unverifiedYear:!identityAvailable&&matching.some(sub=>
            !matcher.releaseYear([sub.release_name,sub.name].filter(Boolean).join(' '),title.value.trim()))};
      }
      return {items:[],reason:'SubDL returned a different movie year; excluded mismatched releases.'};
    }
    // No release year was specified: display provider matches as before.
    const items=subdlResults(data);
    const alternatives=!items.length&&quality.value?subdlResults(data,{ignoreQuality:true}):[];
    return {items:items.length?items:alternatives,media:{name:title.value.trim()},
      qualityFallback:!items.length&&alternatives.length>0};
  }
  async function findSubdl(params,signal){
    let data=await get(proxyUrl+'?'+params,{headers:{Accept:'application/json'}},signal);
    if(data?.status===false)throw Error(String(data.error||'SubDL search rejected'));
    const selected=matcher.selectTitle(data,title.value.trim(),year.value,kind.value);
    // API v1 lists matches but returns subtitle files for ONLY the first result.
    if(selected&&selected.index!==0){
      const lookup=matcher.lookupParams(params,selected.title);
      if(lookup){
        const second=await get(proxyUrl+'?'+lookup,{headers:{Accept:'application/json'}},signal);
        if(second?.status!==false)data=second;
      }
    }
    return selectedSubdlRelease(data);
  }
  function trustedSubtitleUrl(raw) {
    try {
      const url=new URL(raw);
      const host=url.hostname.toLowerCase();
      if(url.protocol!=='https:'||(!host.endsWith('.strem.io')&&host!=='strem.io'&&
        !host.endsWith('.opensubtitles.org')&&!host.endsWith('.opensubtitles.com')))return '';
      return url.href;
    }catch{return '';}
  }
  function fromOpenSubtitles(data,ignoreQuality=false) {
    const seen=new Set(),found=[];
    for(const sub of Array.isArray(data?.subtitles)?data.subtitles:[]){
      const language=matcher.canonicalLanguage(sub.lang||sub.language||'');
      const filename=String(sub.subtitleFileName||sub.fileName||'');
      const name=String(sub.movieReleaseName||sub.releaseName||filename||'Subtitle');
      const url=trustedSubtitleUrl(sub.url);
      if(!url||seen.has(url)||!matcher.matchesLanguage(language,lang.value)||
         (!ignoreQuality&&!matchQuality(name+' '+filename))||
         !matcher.matchesEpisode(sub,sub,kind.value,season.value,episode.value))continue;
      seen.add(url);
      found.push({source:'OpenSubtitles',name,filename,lang:language,
        url,site:'https://www.opensubtitles.org/',direct:true});
    }
    return found;
  }
  async function findOpenSubtitles(signal) {
    const series=kind.value==='tv',type=series?'series':'movie',term=title.value.trim();
    const catalog=await get('https://v3-cinemeta.strem.io/catalog/'+type+
      '/top/search='+encodeURIComponent(term)+'.json',{headers:{Accept:'application/json'}},signal);
    const media=matcher.selectCatalogTitle(catalog?.metas,term,year.value,kind.value);
    if(!media)return {items:[],reason:'No exact title/year identity found in the movie catalog.'};
    if(series&&(!season.value||!episode.value))return {items:[],
      reason:'Enter a season and episode for TV subtitle searches.',media};
    const id=String(media.id)+(series?':'+Number(season.value)+':'+Number(episode.value):'');
    const data=await get('https://opensubtitles-v3.strem.io/subtitles/'+type+'/'+
      encodeURIComponent(id)+'.json',{headers:{Accept:'application/json'}},signal);
    const filtered=fromOpenSubtitles(data);
    if(!filtered.length&&quality.value) {
      const relaxed=fromOpenSubtitles(data,true);
      if(relaxed.length)return {items:relaxed,media,qualityFallback:true};
    }
    return {items:filtered,media};
  }
  form.addEventListener('submit',async ev=>{
    ev.preventDefault();
    if(!title.value.trim()||!form.reportValidity())return;
    controller?.abort();
    controller=new AbortController();
    const seq=++sequence,signal=controller.signal;
    results.replaceChildren();
    progress.textContent='Searching and verifying the correct movie edition…';
    submit.disabled=true;
    if(!matcher){
      progress.textContent='Subtitle search module unavailable. Reload the app.';
      submit.disabled=false;return;
    }
    const params=matcher.searchParams({
      title:title.value.trim(),year:year.value,language:lang.value,
      type:kind.value,season:season.value,episode:episode.value
    });
    try{
      const outcome=await Promise.allSettled([findSubdl(params,signal),findOpenSubtitles(signal)]);
      if(seq!==sequence)return;
      const completed=outcome.filter(x=>x.status==='fulfilled').map(x=>x.value);
      const failures=outcome.filter(x=>x.status==='rejected')
        .map(x=>String(x.reason?.message||'Subtitle source unavailable').slice(0,110));
      const combined=[],seen=new Set();
      for(const source of completed)for(const item of source.items||[]){
        const identity=item.source+'|'+item.url;
        if(seen.has(identity))continue;
        seen.add(identity);combined.push(item);
      }
      // Match the actual video filename/release first, not merely the title.
      // Release metadata is only a ranking signal, never guaranteed sync.
      const localName=videoFilename();
      combined.sort((a,b)=>(matcher.scoreRelease(localName,b.name+' '+b.filename)-
        matcher.scoreRelease(localName,a.name+' '+a.filename)));
      const list=combined.slice(0,40);
      results.replaceChildren(...list.map(row));
      const verified=completed.find(x=>x.media)?.media;
      const edition=verified?.year||matcher.resultYear(verified);
      const identity=verified?' · '+String(verified.name||verified.title||title.value).slice(0,70)+
        (edition?' ('+edition+')':''):'';
      const qualityNote=completed.some(x=>x.qualityFallback)?
        ' · No exact quality match; showing alternative releases.':'';
      const identityNote=completed.some(x=>x.unverifiedYear)?
        ' · SubDL did not confirm the release year; verify the match.':'';
      const errors=failures.length?' · '+failures.join(' · '):'';
      progress.textContent=list.length
        ?list.length+' subtitle matches by title / episode'+identity+qualityNote+identityNote+errors
        :['No matching subtitle files found.',
          ...completed.map(x=>x.reason).filter(Boolean),...failures].join(' ');
    }catch(e){
      if(seq!==sequence||e.name==='AbortError')return;
      progress.textContent=String(e.message||'Subtitle search failed').slice(0,180);
    }finally{
      if(seq===sequence)submit.disabled=false;
    }
  });
  defaultFromFile();
  const refreshForSelectedVideo=()=>{
    defaultFromFile();results.replaceChildren();progress.textContent='Based on your selected video.';
  };
  window.addEventListener('marmalade:video-selected',refreshForSelectedVideo);
  window.addEventListener('marmalade:library-video-selected',refreshForSelectedVideo);
  window.setInterval(()=>{if(!panel.hidden){defaultFromFile();place();}},1200);

  async function findConfiguredAutomatic(plan,signal){
    if(!plan||!matcher)return null;
    const ai=window.MarmaladeSubtitleIntelligence;
    // Known web provider; don't inherit request headers/credentials from other requests.
    const params=matcher.searchParams({title:plan.title,year:plan.year,language:plan.language,
      type:plan.kind,season:plan.season,episode:plan.episode});
    params.delete('film_name');params.set('imdb_id',plan.id);
    const target=new URL(proxyUrl);target.search=params.toString();
    const response=await fetch(target.href,{headers:{Accept:'application/json'},credentials:'omit',
      referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal});
    if(!response.ok||!response.body)return null;
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let json='',bytes=0;
    try{
      for(;;){
        const {done,value}=await reader.read();if(done)break;
        if((bytes+=value.byteLength)>1024*1024){await reader.cancel();return null;}
        json+=decoder.decode(value,{stream:true});
      }
      json+=decoder.decode();
    }finally{reader.releaseLock();}
    const data=JSON.parse(json);
    // The configured proxy sometimes strips identity records. Do not silently
    // select a subtitle if the provider cannot verify the public title/edition;
    // existing manual search remains available for those cases.
    const identity=matcher.selectTitle(data,plan.title,plan.year,plan.kind);
    if(!identity||identity.index!==0)return null;
    const year=matcher.resultYear(identity.title);
    if(year!==plan.year)return null;
    const knownId=identity.title?.imdb_id||identity.title?.imdbId;
    if(!knownId||knownId!==plan.id)return null;
    const choices=[];
    for(const item of (Array.isArray(data.subtitles)?data.subtitles.slice(0,40):[])){
      const files=Array.isArray(item.unpack_files)&&item.unpack_files.length?item.unpack_files.slice(0,80):[item];
      for(const file of files){
        const language=String(file.language||file.lang||item.language||item.lang||'');
        const normalized=ai.normalize(language);if(!normalized||normalized.split('-')[0]!==plan.language)continue;
        if(plan.kind==='tv'&&!matcher.matchesEpisode(file,item,plan.kind,plan.season,plan.episode))continue;
        const name=String(file.release_name||item.release_name||file.name||'Subtitle').slice(0,180);
        const filename=String(file.name||item.name||'').slice(0,125);
        if(/\bforced\b/i.test(name+' '+filename))continue;
        const compatibility=matcher.compareRelease(videoFilename(),name+' '+filename);
        if(compatibility.editionMismatch||compatibility.sourceMismatch)continue;
        const foundYear=matcher.releaseYear(name+' '+filename,plan.title);
        if(plan.kind==='movie'&&foundYear&&foundYear!==plan.year)continue;
        const url=dlUrl(file.url||item.url);if(!url)continue;
        choices.push({source:'SubDL',name,filename,url,lang:normalized,
          fps:Number(file.fps||item.fps)||0,quality:matcher.scoreRelease(videoFilename(),name+' '+filename)});
      }
    }
    choices.sort((a,b)=>b.quality-a.quality);
    return choices[0]||null;
  }
  window.MarmaladeSubtitleFinder={findConfiguredAutomatic,parseFilename,subdlResults,defaultFromFile,findSubdl,findOpenSubtitles,fromOpenSubtitles};
})();
