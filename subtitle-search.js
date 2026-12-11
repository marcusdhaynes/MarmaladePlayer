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
  window.MarmaladeSubtitleFinder={parseFilename,subdlResults,defaultFromFile,findSubdl,findOpenSubtitles,fromOpenSubtitles};
  // Automatic selection is private to this receiver. It never broadcasts
  // settings or competes with an explicit manual selection.
  const intelligence=window.MarmaladeSubtitleIntelligence;
  if(!intelligence)return;
  const settingsSelect=document.getElementById('preferredSubtitleLanguage');
  if(settingsSelect)for(const option of settingsSelect.options)if(!Array.from(lang.options).some(o=>o.value===option.value))lang.add(new Option(option.text,option.value));
  try{const saved=localStorage.getItem(preferredLanguageKey);if(saved!==null){if(!Array.from(lang.options).some(o=>o.value===saved)&&intelligence.language(saved))lang.add(new Option(saved,saved));lang.value=saved;}}catch{}
  const deviceLanguages=()=>[...(navigator.languages||[]),navigator.language,Intl.DateTimeFormat().resolvedOptions().locale];
  const preferred=()=>{try{return localStorage.getItem(preferredLanguageKey)||'';}catch{return '';}};
  if(!preferred()){const inferred=intelligence.preferences('',deviceLanguages())[0];if(inferred){if(!Array.from(lang.options).some(o=>o.value===inferred))lang.add(new Option(inferred,inferred));lang.value=inferred;}}
  const userScope=()=>String(window.MarmaladeAccountPreferences?.owner?.()||'local');
  const offKey=()=> 'marmalade:subtitle-off:v1:'+userScope();
  function offRecords(){try{return JSON.parse(localStorage.getItem(offKey())||'{}')||{};}catch{return {};}}
  function saveOff(key,off){
    if(!key)return;const records=offRecords();if(off)records[key]=Date.now();else delete records[key];
    try{localStorage.setItem(offKey(),JSON.stringify(Object.fromEntries(Object.entries(records).sort((a,b)=>b[1]-a[1]).slice(0,250))));}catch{}
  }
  let generation=0,observedKey='',attempted='',manualKey='',job=null,timer=0,searchAbort=null,manualLoad=false,attempts=0,nextAttempt=0;
  let alignedSource=null,referenceJob=null,remoteReference=null,referenceAttemptAt=0;
  const mediaKey=()=>bridge.subtitleMediaKey?.()||'';
  const invalidate=()=>{generation++;searchAbort?.abort();searchAbort=null;};
  const manual=()=>{const key=mediaKey();manualKey=key;invalidate();manualLoad=true;saveOff(key,false);};
  document.addEventListener('click',event=>{
    const button=event.target.closest?.('button');
    if(!button)return;
    if(button===el.hideSubtitle){manual();manualLoad=false;saveOff(mediaKey(),true);return;}
    if(button===el.loadSubtitle||button.classList.contains('sub-result-use')||
       /^(?:subPlayerTrackLoad|subMkvLoad|subMkvScan|subVobChoose|subVobLoad)$/i.test(button.id))manual();
  },true);
  document.addEventListener('change',event=>{
    if(event.target===el.subtitleFile)manual();
    if(event.target===lang||event.target.id==='preferredSubtitleLanguage'){
      invalidate();if(state.subtitleAutomatic){state.subtitlesEnabled=false;state.subtitleAutomatic=false;window.MarmaladeSubtitleRefresh?.();}
      if(!state.subtitlesEnabled){attempted='';attempts=0;nextAttempt=0;manualKey='';saveOff(mediaKey(),false);schedule();}
    }
  },true);
  window.addEventListener('marmalade:subtitles-loaded',()=>{
    if(manualLoad&&state.subtitleLanguage){
      const code=intelligence.language(state.subtitleLanguage);
      if(code){try{localStorage.setItem(preferredLanguageKey,code);}catch{}
        for(const select of [lang,document.getElementById('preferredSubtitleLanguage')])if(select){
          if(!Array.from(select.options).some(o=>o.value===code))select.add(new Option(code,code));
          select.value=code;
        }
      }
    }
    manualLoad=false;alignedSource=null;alignReference();
  });
  window.addEventListener('marmalade:subtitle-timing-changed',()=>{alignedSource=state.subtitles;if(state.subtitleAlignedCues){state.subtitleAlignedCues=null;state.subtitleAlignmentRevision=(state.subtitleAlignmentRevision||0)+1;window.MarmaladeSubtitleRefresh?.();}});
  // The authoritative reference is a text track on this exact media, not an
  // arbitrary second downloaded file. Existing manual offsets remain additive.
  function alignReference(){
    if(!state.subtitlesEnabled||!state.subtitles?.length||!state.subtitleLanguage||Number(state.subtitleOffsetSeconds||0)!==0||Number(state.subtitleTimingScale||1)!==1||
       /^(?:player-track:|mkv-track:|shared-embedded:)/.test(state.subtitleIdentity||'')||alignedSource===state.subtitles)return;
    const source=state.subtitles,key=mediaKey();
    const refs=(bridge.subtitleNativeReference?.()||[]).filter(ref=>ref.cues.length);
    if(remoteReference?.key===key)refs.push(remoteReference);
    // A reference from the exact movie can be in any language. Try exact
    // same-language anchors first, then independent speech-pattern evidence.
    for(const ref of refs){
      if(!intelligence.match(ref.language,state.subtitleLanguage))continue;
      const fit=intelligence.align(source,ref.cues);
      if(fit){applyEvidence(fit,source);return;}
    }
    for(const ref of refs){
      const fit=intelligence.alignSpeech(source,ref.cues);
      if(fit){applyEvidence(fit,source);return;}
    }
    if(state.role==='guest'&&!state.localVerified&&!remoteReference&&state.guestConn?.open&&!referenceJob&&key&&Date.now()-referenceAttemptAt>15000){
      referenceAttemptAt=Date.now();const epoch=generation;
      const guard=()=>mediaKey()===key&&generation===epoch&&state.subtitles===source&&state.subtitlesEnabled&&Number(state.subtitleOffsetSeconds||0)===0&&Number(state.subtitleTimingScale||1)===1;
      referenceJob=requestShared(key,[state.subtitleLanguage],guard,true).then(result=>{
        if(!result||!guard())return;
        const decoded=window.MarmaladeSubtitleCodec.decode(result.raw,'reference.'+result.format);
        if(decoded.cues.length){remoteReference={key,language:result.language,cues:decoded.cues};alignReference();}
      }).catch(()=>{}).finally(()=>{referenceJob=null;});
      return;
    }
    if(refs.length)alignedSource=source;
  }
  function applyEvidence(fit,source){
    if(source!==state.subtitles||!state.subtitlesEnabled||Number(state.subtitleOffsetSeconds||0)!==0||Number(state.subtitleTimingScale||1)!==1)return;
    state.subtitleAlignedCues=fit.cues;state.subtitleAlignmentRevision=(state.subtitleAlignmentRevision||0)+1;
    alignedSource=source;window.MarmaladeSubtitleRefresh?.();
  }
  // Keep automatic discovery separate from the manual search form and its
  // AbortController. A year/episode mismatch is never silently selected.
  async function automaticExternal(name,prefs,signal){
    const info=parseFilename(name);
    if(!info.title||info.kind==='tv'&&(!info.season||!info.episode))return [];
    const headers={Accept:'application/json'},type=info.kind==='tv'?'series':'movie';
    const term=info.title;
    const lookup=async()=>{
      const catalog=await get('https://v3-cinemeta.strem.io/catalog/'+type+'/top/search='+encodeURIComponent(term)+'.json',{headers},signal);
      const media=matcher.selectCatalogTitle(catalog?.metas,term,info.year,info.kind);if(!media)return [];
      if(!info.year&&(catalog?.metas||[]).filter(x=>matcher.normalizeTitle(x.name)===matcher.normalizeTitle(term)&&x.type===type).length!==1)return [];
      const id=media.id+(type==='series'?':'+Number(info.season)+':'+Number(info.episode):'');
      const data=await get('https://opensubtitles-v3.strem.io/subtitles/'+type+'/'+encodeURIComponent(id)+'.json',{headers},signal);
      return (data?.subtitles||[]).flatMap(sub=>{
        const url=trustedSubtitleUrl(sub.url),filename=String(sub.subtitleFileName||sub.fileName||''),language=sub.lang||sub.language;
        if(!url||!matcher.matchesEpisode(sub,sub,info.kind,info.season,info.episode))return [];
        return [{source:'OpenSubtitles',name:String(sub.movieReleaseName||sub.releaseName||filename||'Subtitle'),filename,url,lang:language}];
      });
    };
    const subdl=async()=>{
      const requested=prefs[0]?.split('-')[0];if(!requested)return [];
      let params=matcher.searchParams({title:term,year:info.year,language:requested,type:info.kind,season:info.season,episode:info.episode});
      let data=await get(proxyUrl+'?'+params,{headers},signal);
      let selected=matcher.selectTitle(data,term,info.year,info.kind);
      if(selected&&selected.index!==0){const p=matcher.lookupParams(params,selected.title);if(!p)return [];data=await get(proxyUrl+'?'+p,{headers},signal);selected=matcher.selectTitle(data,term,info.year,info.kind);}
      if(selected?.index!==0||!selected.title||!info.year&&info.kind!=='tv')return [];
      return (data.subtitles||[]).flatMap(sub=>(sub.unpack_files?.length?sub.unpack_files:[sub]).flatMap(file=>{
        const filename=String(file.name||sub.name||''),name=String(file.release_name||sub.release_name||filename),url=dlUrl(file.url||sub.url);
        if(!url||!matcher.matchesEpisode(file,sub,info.kind,info.season,info.episode))return [];
        if(info.year&&[filename,name].map(v=>matcher.releaseYear(v,term)).some(y=>y&&y!==Number(info.year)))return [];
        return [{source:'SubDL',name,filename,url,lang:file.language||file.lang||sub.language||sub.lang,fps:Number(file.fps||sub.fps)||0}];
      }));
    };
    const outcome=await Promise.allSettled([lookup(),subdl()]);
    const candidates=outcome.flatMap(v=>v.status==='fulfilled'?v.value:[]);
    return intelligence.rank(candidates.filter(t=>!matcher.compareRelease(name,t.name+' '+t.filename).editionMismatch),prefs,t=>matcher.scoreRelease(name,t.name+' '+t.filename));
  }
  async function autoSelect(key,epoch){
    const guard=()=>generation===epoch&&mediaKey()===key&&manualKey!==key&&state.role==='guest'&&el.stage.classList.contains('has-video')&&!offRecords()[key];
    if(!guard()||state.subtitlesEnabled)return;
    // Restoration is authoritative, including uploaded tracks. Avoid racing
    // existing IndexedDB restoration or replacing a saved selection.
    const saved=await bridge.subtitleSaved?.(key);
    if(!guard()||state.subtitlesEnabled)return;
    // A stale or inaccessible cached subtitle must not prevent discovery.
    if(saved&&state.subtitleRestoreKey===key){await new Promise(r=>setTimeout(r,1000));if(!guard()||state.subtitlesEnabled)return;}
    let prefs=intelligence.preferences(preferred(),deviceLanguages());
    // If the device cannot identify a language, use a country hint supplied
    // by the existing origin/CDN. Do not disclose the IP to a new provider.
    if(!prefs.length){try{const response=await fetch(location.href,{method:'HEAD',cache:'no-store',signal:AbortSignal.timeout(2500)});const country=(response.headers.get('cf-ipcountry')||response.headers.get('x-country-code')||'').toUpperCase();const byCountry={US:'en',GB:'en',AU:'en',CA:'en',MX:'es',ES:'es',FR:'fr',DE:'de',BR:'pt-BR',PT:'pt-PT',ID:'id',SA:'ar',YE:'ar',EG:'ar',AE:'ar',IR:'fa',TR:'tr',JP:'ja',KR:'ko',CN:'zh-CN',TW:'zh-TW',IN:'hi',RU:'ru',IT:'it',NL:'nl',PL:'pl',UA:'uk',VN:'vi',TH:'th'};prefs=intelligence.preferences('',[],[byCountry[country]]);}catch{}}
    if(!prefs.length)return;
    prefs=prefs.slice(0,1); // saved or first device language is authoritative; never silently switch to a different language
    const options={guard,automatic:true};
    const native=(window.MarmaladePlayerTextTracks?.list()||[]).map(t=>({...t,source:'embedded'}));
    for(const track of intelligence.rank(native,prefs)){
      if(!guard()||state.subtitlesEnabled)return;
      try{await window.MarmaladePlayerTextTracks.load(track.index,options);return;}catch{}
    }
    if(window.MarmaladeEmbeddedSubtitles?.available()){
      try{
        const tracks=(await window.MarmaladeEmbeddedSubtitles.scan()).map(t=>({...t,source:'embedded'}));
        for(const track of intelligence.rank(tracks,prefs)){
          if(!guard()||state.subtitlesEnabled)return;
          try{await window.MarmaladeEmbeddedSubtitles.load(track.number,undefined,options);return;}catch{}
        }
      }catch{}
    }
    const shared=await requestShared(key,prefs,guard);
    if(shared&&guard()&&!state.subtitlesEnabled){try{await bridge.subtitleLoadShared(shared.raw,shared.language,'shared-embedded:'+shared.track,shared.format,guard);return;}catch{}}
    const name=videoFilename();if(!name||!guard()||state.subtitlesEnabled)return;
    const controller=new AbortController();searchAbort=controller;
    const timeout=setTimeout(()=>controller.abort(),16000);
    try{
      const list=await automaticExternal(name,prefs,controller.signal);
      for(const item of list.slice(0,3)){
        if(!guard()||state.subtitlesEnabled||controller.signal.aborted)return;
        try{await window.MarmaladeSubtitleUseSearchResult(item,options);return;}catch{}
      }
    }finally{clearTimeout(timeout);if(searchAbort===controller)searchAbort=null;}
  }
  // Host extracts each embedded text track once per media; guests choose
  // independently. Rate limits, bounded memory and ordered small chunks.
  let hostKey='',hostScan=null,hostAbort=null,hostTracks=new Map(),hostBytes=0;
  const lastRequest=new WeakMap(),lastReferenceRequest=new WeakMap(),pendingShared=new Map();
  function resetHostCache(key){
    if(key===hostKey)return;
    hostAbort?.abort();hostKey=key;hostAbort=new AbortController();hostScan=null;hostTracks.clear();hostBytes=0;
  }
  function requestShared(key,prefs,guard,reference=false){
    const conn=state.guestConn;if(!conn?.open||!guard())return Promise.resolve(null);
    const id=crypto.randomUUID?.()||String(Date.now())+'-'+Math.random().toString(36).slice(2);
    return new Promise(resolve=>{
      const finish=value=>{clearTimeout(timer);pendingShared.delete(id);resolve(value);};
      const timer=setTimeout(()=>finish(null),12000);
      pendingShared.set(id,{key,guard,finish,chunks:[],length:0,count:0});
      try{conn.send({type:'subtitle-track-request',id,key,langs:prefs.slice(0,8),reference});}catch{finish(null);}
    });
  }
  window.MarmaladeSubtitleSharing={
    async handleRequest(conn,data,send){
      const key=bridge.subtitleHostMedia?.(),id=data.id;
      if(!key||key!==data.key||typeof id!=='string'||id.length>100||!Array.isArray(data.langs)||data.langs.length>8||data.langs.some(x=>typeof x!=='string'||x.length>40))return;
      const requests=data.reference===true?lastReferenceRequest:lastRequest;
      if(Date.now()-(requests.get(conn)||0)<3000)return;requests.set(conn,Date.now());
      resetHostCache(key);const signal=hostAbort.signal,reply=value=>{if(!signal.aborted&&key===bridge.subtitleHostMedia()&&conn.open)send(conn,{type:'subtitle-track-response',id,key,...value});};
      try{
        const file=bridge.subtitleHostFile?.();
        if(!hostScan)hostScan=(async()=>{
          const native=(bridge.subtitleHostTextTracks?.()||[]).map((t,i)=>({index:i,track:t,language:t.language,label:t.label,source:'embedded',supported:!!t.cues?.length}));
          let mkv=[];if(file)try{mkv=(await window.MarmaladeSubtitleCodec.matroskaText(file,{signal})).tracks.filter(t=>t.codec?.startsWith('S_TEXT')).map(t=>({...t,source:'embedded'}));}catch{}
          return [...native,...mkv];
        })().catch(()=>[]);
        const prefs=intelligence.preferences('',data.langs),available=await hostScan;
        const matched=intelligence.rank(available,prefs);
        const tracks=data.reference===true?[...matched,...available.filter(t=>t.supported!==false&&!matched.includes(t)&&!/\bforced\b/i.test(t.label||t.name||''))]:matched;
        for(const t of tracks){
          if(signal.aborted||key!==bridge.subtitleHostMedia())return;
          const track=t.track?'native:'+t.index:'mkv:'+t.number;
          let p=hostTracks.get(track);
          if(!p){
            if(hostTracks.size>=8||hostBytes>=8*1024*1024)break;
            p=(async()=>{
              const result=t.track?{raw:window.MarmaladeSubtitleCodec.snapshotTextTrack(t.track.cues),format:'vtt'}:await window.MarmaladeSubtitleCodec.matroskaText(file,{trackNumber:t.number,signal});
              const raw=result.raw,format=result.format==='ass'?'ass':'vtt';
              if(signal.aborted||typeof raw!=='string'||raw.length>2*1024*1024||hostBytes+raw.length>8*1024*1024||!window.MarmaladeSubtitleCodec.decode(raw,'track.'+format).cues.length)return null;
              hostBytes+=raw.length;return {raw,language:t.language,track,format};
            })().catch(()=>null);
            hostTracks.set(track,p);
          }
          const result=await p;if(!result)continue;
          const size=16000,total=Math.ceil(result.raw.length/size);
          for(let i=0;i<total;i++){
            if(signal.aborted||!conn.open||key!==bridge.subtitleHostMedia())return;
            const until=Date.now()+3000;
            while((conn.dataChannel?.bufferedAmount||0)>128000&&Date.now()<until&&!signal.aborted)await new Promise(r=>setTimeout(r,40));
            if((conn.dataChannel?.bufferedAmount||0)>128000)return;
            reply({track:result.track,language:result.language,format:result.format,index:i,total,part:result.raw.slice(i*size,(i+1)*size)});
          }
          return;
        }
      }catch{}
      reply({empty:true});
    },
    handleResponse(data){
      const p=pendingShared.get(data.id);if(!p||data.key!==p.key||!p.guard())return;
      if(data.empty){p.finish(null);return;}
      if(typeof data.track!=='string'||data.track.length>100||typeof data.language!=='string'||data.language.length>40||!['vtt','ass'].includes(data.format)||!Number.isInteger(data.total)||data.total<1||data.total>132||!Number.isInteger(data.index)||data.index<0||data.index>=data.total||typeof data.part!=='string'||data.part.length>16000){p.finish(null);return;}
      if(p.total!==undefined&&(p.total!==data.total||p.track!==data.track||p.language!==data.language||p.format!==data.format)){p.finish(null);return;}
      p.total=data.total;p.track=data.track;p.language=data.language;p.format=data.format;
      if(p.chunks[data.index]!==undefined)return;
      p.chunks[data.index]=data.part;p.length+=data.part.length;p.count++;
      if(p.length>2*1024*1024){p.finish(null);return;}
      if(p.count===p.total)p.finish({raw:p.chunks.join(''),track:p.track,language:p.language,format:p.format});
    }
  };
  window.addEventListener('marmalade:media-cleared',()=>{resetHostCache('');for(const p of pendingShared.values())p.finish(null);});
  function schedule(){
    const key=mediaKey();
    if(key!==observedKey){observedKey=key;attempted='';attempts=0;nextAttempt=0;manualKey='';manualLoad=false;alignedSource=null;remoteReference=null;referenceAttemptAt=0;invalidate();}
    if(!key||state.role!=='guest'||!el.stage.classList.contains('has-video')||state.subtitlesEnabled||manualKey===key||offRecords()[key]||attempted===key||attempts>=3||Date.now()<nextAttempt||job)return;
    clearTimeout(timer);
    timer=setTimeout(()=>{
      if(mediaKey()!==key||state.subtitlesEnabled||manualKey===key||attempted===key||job)return;
      attempted=key;attempts++;const epoch=generation;
      job=autoSelect(key,epoch).catch(()=>{}).finally(()=>{job=null;if(generation===epoch&&!state.subtitlesEnabled&&manualKey!==key&&!offRecords()[key]){attempted='';nextAttempt=Date.now()+12000;}});
    },750);
  }
  for(const event of ['loadedmetadata','playing','durationchange'])bridge.media.addEventListener(event,schedule);
  for(const event of ['marmalade:room-joined','marmalade:video-selected','marmalade:library-video-selected','marmalade:media-cleared'])window.addEventListener(event,schedule);
  bridge.media.textTracks?.addEventListener?.('addtrack',()=>{alignReference();if(!state.subtitlesEnabled){attempted='';schedule();}});
  // Guest metadata can arrive after the WebRTC stream. Cheap identity polling
  // only while a movie is present, no repeated provider requests per movie.
  setInterval(()=>{schedule();alignReference();},2000);
  schedule();

})();
