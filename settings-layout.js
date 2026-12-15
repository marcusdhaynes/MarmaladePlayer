/* Marmalade Settings · compact, accessible three-part palette.
   Existing control nodes are MOVED, not recreated: every listener survives. */
(() => {
 'use strict';
 // Install a single delegated, keyboard-accessible tooltip per document.
 // Native titles are suppressed only while our tooltip is visible; dynamic
 // title changes and unmodified controls keep their existing semantics.
 const tooltipDocuments=new WeakSet();
 function installTooltips(doc){
   if(!doc||tooltipDocuments.has(doc))return;
   tooltipDocuments.add(doc);
   const win=doc.defaultView;let active=null,tip=null,timer=0,positioning=false,touchFocus=false;
   const touchOnly=()=>win.matchMedia?.('(hover: none) and (pointer: coarse)').matches===true;
   const selector='button[title],a[title],[role="button"][title]';
   const target=node=>node?.closest?.(selector);
   function hide(){
     win.clearTimeout(timer);timer=0;
     if(active){
       const {node,title,description}=active;
       if(active.pointer&&!node.hasAttribute('title'))node.setAttribute('title',title);
       if(node.getAttribute('aria-describedby')===((description?description+' ':'')+'marmalade-ui-tooltip')){
         if(description)node.setAttribute('aria-describedby',description);else node.removeAttribute('aria-describedby');
       }
     }
     active=null;if(tip)tip.hidden=true;
   }
   function show(node,pointer=false){
     if(positioning)return;
     positioning=true;
     try{
       hide();
       if(!node?.isConnected||node.disabled||!node.getClientRects().length)return;
       const title=node.getAttribute('title')?.trim();if(!title)return;
       const description=node.getAttribute('aria-describedby')||'';
       if(!tip){tip=doc.createElement('div');tip.id='marmalade-ui-tooltip';tip.className='marmalade-ui-tooltip';tip.setAttribute('role','tooltip');}
       const container=doc.fullscreenElement||doc.webkitFullscreenElement||doc.body;
       if(tip.parentNode!==container)container.append(tip);
       active={node,title,description,pointer};tip.textContent=title;tip.hidden=false;
       if(pointer)node.removeAttribute('title');
       node.setAttribute('aria-describedby',(description?description+' ':'')+tip.id);
       const r=node.getBoundingClientRect(),w=tip.offsetWidth,h=tip.offsetHeight;
       const x=Math.max(8,Math.min(win.innerWidth-w-8,r.left+(r.width-w)/2));
       const y=r.top>=h+14?r.top-h-6:Math.max(8,Math.min(win.innerHeight-h-8,r.bottom+6));
       tip.style.left=x+'px';tip.style.top=y+'px';
     }finally{positioning=false;}
   }
   // Move a keyboard tooltip without hiding it. Toggling visibility here
   // makes Firefox cancel the click that opened Settings, and a plain
   // dismiss leaves the 320px tooltip with no box when the footer scrolls.
   function place(node){
     if(!tip||tip.hidden)return;
     const r=node.getBoundingClientRect();
     if(!r.width&&!r.height){hide();return;}
     const w=tip.offsetWidth,h=tip.offsetHeight;
     const x=Math.max(8,Math.min(win.innerWidth-w-8,r.left+(r.width-w)/2));
     const y=r.top>=h+14?r.top-h-6:Math.max(8,Math.min(win.innerHeight-h-8,r.bottom+6));
     tip.style.left=x+'px';tip.style.top=y+'px';
   }
   function followLayout(){
     if(!active||active.pointer||doc.activeElement!==active.node){hide();return;}
     place(active.node);
   }
   doc.addEventListener('pointerover',event=>{
     if(event.pointerType==='touch'||touchFocus||touchOnly())return;
     const node=target(event.target);if(!node||node.contains(event.relatedTarget))return;
     // A keyboard tooltip owns the tip. A pointer that slides under it
     // while focus moves must not replace the focused control's label.
     const focused=target(doc.activeElement);
     if(focused&&doc.activeElement===focused&&!active?.pointer)return;
     hide();timer=win.setTimeout(()=>{if(target(doc.activeElement)===node||!target(doc.activeElement))show(node,true);},350);
   });
   doc.addEventListener('pointerout',event=>{
     // A pointer leaving something does not end a keyboard focus tooltip.
     if(active&&!active.pointer&&doc.activeElement===active.node)return;
     const node=active?.node||target(event.target);
     if(node&&!node.contains(event.relatedTarget))hide();
   });
   doc.addEventListener('focusin',event=>{const node=target(event.target);if(node&&!touchFocus)show(node);else hide();});
   doc.addEventListener('focusout',hide);
   doc.addEventListener('pointerdown',event=>{touchFocus=event.pointerType==='touch'||(event.pointerType!=='mouse'&&touchOnly());hide();},true);
   const dismissTouch=event=>{if(touchFocus||event.pointerType==='touch')hide();};
   doc.addEventListener('pointerup',dismissTouch,true);
   doc.addEventListener('pointercancel',dismissTouch,true);
   doc.addEventListener('click',dismissTouch,true);
   doc.addEventListener('touchstart',()=>{touchFocus=true;hide();},{capture:true,passive:true});
   win.addEventListener('keydown',event=>{if(event.key==='Escape')hide();else if(!event.metaKey&&!event.ctrlKey&&!event.altKey)touchFocus=false;},true);
   win.addEventListener('resize',followLayout);
   doc.addEventListener('scroll',followLayout,true);
   doc.addEventListener('fullscreenchange',hide);
 }
 window.MarmaladeInstallTooltips=installTooltips;installTooltips(document);
 const panel=document.getElementById('settingsPanel');
 if(!panel||panel.querySelector('.settings-tabs'))return;
 const $=id=>document.getElementById(id);
 const heading=panel.querySelector('.popover-heading');
 const title=heading?.querySelector('strong');
 if(title)title.textContent='Settings';
 heading?.classList.add('settings-heading');
 const titleIcon=document.createElement('span');
 titleIcon.className='settings-title-icon';titleIcon.setAttribute('aria-hidden','true');
 titleIcon.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 7h10m4 0h3M3.5 17h3m4 0h10"/><circle cx="15.5" cy="7" r="2"/><circle cx="8.5" cy="17" r="2"/></svg>';
 if(title)title.before(titleIcon);
 const close=$('closeSettingsPanel');
 if(close){
   close.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
 }
 const icons={
  video:'<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m10 9 5 3-5 3V9Z"/>',
  controls:'<path d="M4 7h16M4 12h16M4 17h16"/><circle cx="9" cy="7" r="2" fill="currentColor" stroke="none"/><circle cx="16" cy="17" r="2" fill="currentColor" stroke="none"/>',
  party:'<circle cx="8" cy="9" r="3"/><circle cx="17" cy="10" r="2.5"/><path d="M2.5 20v-2c0-3 2.3-5 5.5-5s5.5 2 5.5 5v2M14.5 15c2.5-.5 6.5 1 6.5 4v1"/>'
 };
 const nav=document.createElement('div');
 nav.className='settings-tabs';nav.setAttribute('role','tablist');
 nav.setAttribute('aria-label','Settings categories');
 const pages=new Map(),buttons=new Map(),tabs=['video','controls','party'];
 for(const [key,label] of [['video','Video'],['controls','Controls'],['party','Party']]){
   const button=document.createElement('button');
   button.type='button';button.className='settings-tab';
   button.id='settingsTab'+key[0].toUpperCase()+key.slice(1);
   button.dataset.settingsTab=key;button.setAttribute('role','tab');
   const pageId='settingsPage'+key[0].toUpperCase()+key.slice(1);
   button.setAttribute('aria-controls',pageId);
   button.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[key]+'</svg><span>'+label+'</span>';
   nav.appendChild(button);buttons.set(key,button);
   const section=document.createElement('section');
   section.id=pageId;section.className='settings-page';
   section.dataset.settingsPage=key;section.setAttribute('role','tabpanel');
   section.setAttribute('aria-labelledby',button.id);
   const stack=document.createElement('div');stack.className='settings-stack';
   section.appendChild(stack);pages.set(key,section);
 }
 heading?.after(nav);
 nav.after(...pages.values());
 function into(id,page,variant=''){
   const element=$(id);
   if(!element)return null;
   let row=element;
   if(element.matches('select'))row=element.closest('label');
   if(element.matches('input[type=checkbox]'))row=element.closest('label');
   if(element.id==='backgroundTheme')row=element.closest('.backgrounds-setting');
   if(!row)return null;
   row.classList.add('settings-row');
   if(variant)row.classList.add(variant);
   pages.get(page).querySelector('.settings-stack').appendChild(row);
   return row;
 }
 into('qualitySelect','video','settings-quality-row');
 // Mobile only: keep the stage 16:9 by default, or follow the actual video's
 // intrinsic aspect ratio when the user opts in. Fullscreen and PiP are never
 // changed by this setting, and desktop remains completely unaffected.
 const aspectRow=document.createElement('label');
 aspectRow.id='mobileAspectSetting';
 aspectRow.className='settings-row settings-toggle-row';
 aspectRow.innerHTML='<span>Match Video Aspect Ratio <small>Mobile · 16:9 by default</small></span>'+
   '<input type="checkbox" id="mobileMatchVideoAspect" aria-label="Match video aspect ratio on mobile">';
 pages.get('video').querySelector('.settings-stack').append(aspectRow);
 const aspectToggle=$('mobileMatchVideoAspect'),stage=$('dropZone');
 const localVideo=$('player'),hostVideo=$('hostMonitor');
 const aspectKey='marmalade:mobile:match-video-aspect';
 try{aspectToggle.checked=localStorage.getItem(aspectKey)==='true';}catch{}
 function syncMobileAspect(){
   if(!stage)return;
   // Match the video actually visible on screen: guests can watch through
   // hostMonitor instead of the normal local player element.
   const visible=stage.classList.contains('host-monitor-active')?hostVideo:localVideo;
   const width=Number(visible?.videoWidth)||0,height=Number(visible?.videoHeight)||0;
   const valid=aspectToggle.checked&&width>0&&height>0;
   stage.style.setProperty('--mobile-stage-aspect',
     valid?String(width)+' / '+String(height):'16 / 9');
 }
 aspectToggle.addEventListener('change',()=>{
   try{localStorage.setItem(aspectKey,String(aspectToggle.checked));}catch{}
   syncMobileAspect();
 });
 for(const video of [localVideo,hostVideo]){
   for(const event of ['loadedmetadata','resize','emptied','loadstart'])
     video?.addEventListener(event,syncMobileAspect);
 }
 if(stage&&typeof MutationObserver==='function')
   new MutationObserver(syncMobileAspect).observe(stage,
     {attributes:true,attributeFilter:['class']});
 syncMobileAspect();
 const displays=document.createElement('div');displays.id='playerDisplaySettings';displays.className='settings-display-grid';
 for(const [key,label] of [['status','Status'],['rotate','Rotate'],['fps','FPS'],['buffer','Buffer']]){
  const row=document.createElement('label');row.className='settings-row settings-toggle-row';
  const span=document.createElement('span');span.textContent=label;
  const input=document.createElement('input');input.type='checkbox';input.id='display'+label;input.setAttribute('aria-label','Show '+label+' on player');
  const pref='marmalade:show-player-'+key;try{input.checked=localStorage.getItem(pref)==='true';}catch{}
  const apply=()=>{stage?.setAttribute('data-show-'+key,String(input.checked));};
  input.addEventListener('change',()=>{try{localStorage.setItem(pref,String(input.checked));}catch{}apply();});apply();
  row.append(span,input);displays.append(row);
 }
 pages.get('video').querySelector('.settings-stack').append(displays);
 const qualityHint=$('qualityHint');
 if(qualityHint){
   qualityHint.classList.add('settings-hint');
   pages.get('video').querySelector('.settings-stack').appendChild(qualityHint);
 }
 const background=into('backgroundTheme','video','settings-background-row');
 background?.querySelector('.backgrounds-heading')?.remove();
 const theme=$('backgroundTheme');
 if(theme){
   const dot=document.createElement('span');dot.className='settings-theme-swatch';
   dot.setAttribute('aria-hidden','true');theme.before(dot);
   const reflect=()=>{panel.dataset.settingsTheme=theme.value;};
   theme.addEventListener('change',reflect);reflect();
 }
 into('windowTheme','video','settings-window-theme-row');
 into('reduceTransparency','video','settings-toggle-row');
 into('reduceMotion','video','settings-toggle-row');
 const subtitleLanguageRow=document.createElement('label');
 subtitleLanguageRow.className='settings-row';
 subtitleLanguageRow.innerHTML='<span>Preferred Subtitle Language <small>Automatically select your subtitle language</small></span><select id="preferredSubtitleLanguage" aria-label="Preferred Subtitle Language"></select>';
 const subtitleLanguage=subtitleLanguageRow.querySelector('select');
 const subtitleLanguages=[['en','English'],['ar','Arabic'],['id','Indonesian'],['es','Spanish'],['fr','French'],['de','German'],['pt','Portuguese'],['it','Italian'],['ru','Russian'],['tr','Turkish'],['fa','Persian'],['hi','Hindi'],['ja','Japanese'],['ko','Korean'],['zh','Chinese'],['','All languages']];
 // Include the full ISO 639-1 set plus common script/region variants.
 const languageCodes='aa ab ae af ak am an ar as av ay az ba be bg bh bi bm bn bo br bs ca ce ch co cr cs cu cv cy da de dv dz ee el en eo es et eu fa ff fi fj fo fr fy ga gd gl gn gu gv ha he hi ho hr ht hu hy hz ia id ie ig ii ik io is it iu ja jv ka kg ki kj kk kl km kn ko kr ks ku kv kw ky la lb lg li ln lo lt lu lv mg mh mi mk ml mn mr ms mt my na nb nd ne ng nl nn no nr nv ny oc oj om or os pa pi pl ps pt qu rm rn ro ru rw sa sc sd se sg si sk sl sm sn so sq sr ss st su sv sw ta te tg th ti tk tl tn to tr ts tt tw ty ug uk ur uz ve vi vo wa wo xh yi yo za zh zu fil pt-BR pt-PT zh-Hans zh-Hant zh-CN zh-TW es-419 en-GB en-US sr-Latn sr-Cyrl'.split(' ');
 let display=null;try{if(typeof Intl.DisplayNames==='function')display=new Intl.DisplayNames([window.MarmaladeSubtitleIntelligence?.language(navigator.language)||'en'],{type:'language',fallback:'code'});}catch{}
 for(const code of languageCodes)if(!subtitleLanguages.some(([v])=>v===code)){let label=code;try{label=display?.of(code)||code;}catch{}subtitleLanguages.push([code,label]);}
 for(const [value,label] of subtitleLanguages)subtitleLanguage.add(new Option(value===''?'Automatic (device language)':label,value));
 subtitleLanguage.value='';
 try{const saved=localStorage.getItem('marmalade:preferred-subtitle-language');if(saved!==null){if(saved&&!subtitleLanguages.some(([value])=>value===saved)&&window.MarmaladeSubtitleIntelligence?.language(saved)){subtitleLanguages.push([saved,saved]);subtitleLanguage.add(new Option(saved,saved));}if(subtitleLanguages.some(([value])=>value===saved))subtitleLanguage.value=saved;}}catch{}
 subtitleLanguage.addEventListener('change',()=>{
   try{localStorage.setItem('marmalade:preferred-subtitle-language',subtitleLanguage.value);}catch{}
   const searchLanguage=$('subSearchLanguage');if(searchLanguage)searchLanguage.value=subtitleLanguage.value;
 });
 pages.get('video').querySelector('.settings-stack').append(subtitleLanguageRow);
 const subtitleLink=document.createElement('button');
 subtitleLink.type='button';subtitleLink.id='settingsSubtitleShortcut';
 subtitleLink.className='settings-action-row';
 subtitleLink.innerHTML='<span>Subtitles</span><span>Find &amp; Style <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></span>';
 subtitleLink.addEventListener('click',()=>$('subtitlesBtn')?.click());
 pages.get('video').querySelector('.settings-stack').appendChild(subtitleLink);
 into('skipInterval','controls');
 pages.get('controls').querySelector('.settings-stack').append($('timelineBookmarks'),$('timelineChapters'));
 into('volumeIncrement','controls');
 into('volumeSnap','controls','settings-toggle-row');
 into('volumeMaximum','controls');
 into('audioProtection','controls','settings-toggle-row');
 into('audioNightMode','controls','settings-toggle-row');
 into('audioDialogue','controls');
 into('audioNormalize','controls','settings-toggle-row');
 into('audioDelay','controls');
 into('audioLanguage','controls');
 into('audioTrack','controls');
 into('audioOutput','controls');
 into('audioOutputChoose','controls');
 into('audioEqPreset','controls');
 pages.get('controls').querySelector('.settings-stack').appendChild($('audioEqEditor'));
 const tapRow=into('tapVideoPlayback','controls','settings-toggle-row');
 if(tapRow){const input=tapRow.querySelector('input');if(input)tapRow.append(input);}
 into('miniPlayerFadeDelay','controls');
 const fadeRow=into('controlFadeDelay','controls');
 if(fadeRow?.firstChild?.nodeType===Node.TEXT_NODE)
   fadeRow.firstChild.textContent='Fade Controls ';
 const keyboard=document.createElement('div');
 keyboard.className='settings-shortcuts';
 keyboard.innerHTML='<span>Keyboard</span><span><kbd>Space</kbd> Play / Pause <em>·</em> <kbd>←</kbd> <kbd>→</kbd> Skip</span>';
 pages.get('controls').appendChild(keyboard);
 into('stabilityMode','party');
 for(const id of ['strictSync','allowOriginalBuffer','peerAssist','hostMatchRow']){
   const row=into(id,'party','settings-toggle-row');
   // Native labels began with their checkbox. Put the title on the left,
   // the compact toggle on the far right without replacing the input.
   const input=row?.querySelector('input[type="checkbox"]');
   if(input)row.appendChild(input);
 }
 const hostStatus=$('hostMatchStatus');
 if(hostStatus){
   hostStatus.classList.add('settings-hint');
   pages.get('party').querySelector('.settings-stack').appendChild(hostStatus);
 }
 const advanced=document.createElement('details');
 advanced.id='settingsAdvanced';advanced.className='settings-advanced';
 const summary=document.createElement('summary');
 summary.innerHTML='Advanced <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
 advanced.appendChild(summary);
 // Detailed host A/V alignment belongs in Advanced, not the everyday Party view.
 const hostSync=$('hostSyncSettings');
 if(hostSync){hostSync.classList.add('settings-monitor');advanced.appendChild(hostSync);}
 const tools=panel.querySelector('.settings-tools')||document.createElement('div');
 tools.classList.add('settings-tools');
 const diagnostics=$('diagnosticsToggle'),info=$('stabilityInfo');
 if(diagnostics)tools.prepend(diagnostics);
 if(info)diagnostics?.after(info);
 advanced.append(tools);
 pages.get('party').appendChild(advanced);
 const footer=document.createElement('div');
 footer.className='settings-footer';
 footer.innerHTML='<span class="settings-saved-dot" aria-hidden="true"></span><span id="settingsSaveState">Saved on this device</span>';
 // Read the identity of this running HTML, not a potentially newer remote manifest.
 const build=document.createElement('small');build.className='settings-hint';build.textContent='Build: local or unverified';
 footer.appendChild(build);
 const nativeCommit=document.querySelector('meta[name="marmalade-native-build"]')?.content||'';
 const runningCommit=nativeCommit||document.querySelector('meta[name="marmalade-build"]')?.content||'';
 if(/^[a-f0-9]{40}$/.test(runningCommit)){build.textContent=(nativeCommit?'Installed Build: ':'Build: ')+runningCommit.slice(0,12);build.title=runningCommit;}
 // Portable preferences only: never export room invitations, credentials,
 // file handles, viewing history, or cached movie/subtitle content.
 const privacy=document.createElement('label');privacy.className='settings-row settings-toggle-row';
 privacy.innerHTML='<span>Remember Last Room <small>Keep the last successful invitation on this device.</small></span><input type="checkbox" id="rememberLastRoom" aria-label="Remember Last Room">';
 const roomRemember=privacy.querySelector('input');
 try{roomRemember.checked=localStorage.getItem('marmalade:remember-last-room')!=='false';}catch{roomRemember.checked=true;}
 roomRemember.addEventListener('change',()=>{
   try{
    localStorage.setItem('marmalade:remember-last-room',String(roomRemember.checked));
    if(!roomRemember.checked)localStorage.removeItem('marmalade:last-joined-room-code');
   }catch{}
   window.dispatchEvent(new Event('marmalade:room-privacy-changed'));
 });
 pages.get('party').querySelector('.settings-stack').append(privacy);
 const resumeRow=document.createElement('label');resumeRow.className='settings-row settings-toggle-row';
 resumeRow.innerHTML='<span>Resume Where I Left Off <small>Start the same movie at the saved position.</small></span><input type="checkbox" id="resumePlayback" aria-label="Resume where I left off">';
 const resumePlayback=resumeRow.querySelector('input');
 try{resumePlayback.checked=localStorage.getItem('marmalade:resume-playback')!=='false';}catch{resumePlayback.checked=true;}
 resumePlayback.addEventListener('change',()=>{try{localStorage.setItem('marmalade:resume-playback',String(resumePlayback.checked));}catch{}});
 pages.get('party').querySelector('.settings-stack').append(resumeRow);
 const clearRoom=document.createElement('button');clearRoom.type='button';clearRoom.id='forgetLastRoom';clearRoom.className='settings-action-row';clearRoom.textContent='Forget Last Room';
 clearRoom.addEventListener('click',()=>{
  try{localStorage.removeItem('marmalade:last-joined-room-code');window.dispatchEvent(new Event('marmalade:room-privacy-changed'));window.MarmaladeAddonBridge?.notify('Saved invitation cleared.');}catch{window.MarmaladeAddonBridge?.notify('Could not clear saved invitation.');}
 });
 pages.get('party').querySelector('.settings-stack').append(clearRoom);
 const updatePreference=document.createElement('label');updatePreference.className='settings-row settings-toggle-row';
 updatePreference.innerHTML='<span>Automatic Update Checks <small>Check for a different deployed build when opening the app.</small></span><input type="checkbox" id="automaticUpdateChecks" aria-label="Automatic Update Checks">';
 const autoUpdate=updatePreference.querySelector('input');
 try{autoUpdate.checked=localStorage.getItem('marmalade:auto-update-checks')!=='false';}catch{autoUpdate.checked=true;}
 autoUpdate.addEventListener('change',()=>{
  try{localStorage.setItem('marmalade:auto-update-checks',String(autoUpdate.checked));}catch{}
  window.dispatchEvent(new Event('marmalade:update-preference-changed'));
 });
 if(/^[a-f0-9]{40}$/.test(nativeCommit))panel.appendChild(updatePreference);
 const backup=document.createElement('details');backup.id='settingsBackup';backup.className='settings-advanced';
 backup.innerHTML='<summary>Settings Backup &amp; Reset</summary><div class="settings-stack"><p class="settings-hint">Personal preferences only. New backups restore saved preferences and defaults; older backups merge supplied preferences. Movie files, credentials, library data and viewing history are not changed.</p><button type="button" id="settingsExport">Export Settings</button><button type="button" id="settingsImport">Import Settings</button><input type="file" accept=".json,application/json" id="settingsImportFile" hidden><label>Reset Category <select id="settingsResetCategory"><option value="video">Video</option><option value="audio">Audio</option><option value="subtitles">Subtitles</option><option value="party">Party</option><option value="buffering">Buffering</option><option value="library">Library</option><option value="games">Games</option><option value="controls">Controls</option><option value="miniPlayer">Mini-Player</option><option value="appearance">Appearance</option><option value="privacy">Privacy</option><option value="performance">Performance</option><option value="updates">Updates</option></select></label><button type="button" id="settingsReset">Reset Selected Category</button><button type="button" id="settingsApplyBackup" hidden>Save Settings</button><p id="settingsBackupStatus" class="settings-hint" role="status"></p></div>';
 panel.appendChild(backup);
 if(!/^[a-f0-9]{40}$/.test(nativeCommit))backup.querySelector('option[value="updates"]')?.remove();
 const backupStatus=$('settingsBackupStatus'),applyBackup=$('settingsApplyBackup');
 const bool=v=>v==='true'||v==='false';
 const choices=(...values)=>v=>values.includes(v);
 const numeric=(min,max)=>v=>v.trim()!==''&&Number.isFinite(Number(v))&&Number(v)>=min&&Number(v)<=max;
 // Subtitle appearance predates the marmalade: namespace. Preserve that
 // storage contract while excluding per-movie timing from portable backups.
 const subtitleStyleKey='marmalade-subtitle-style-v1';
 const subtitleFonts=[
  'Arial, Helvetica, sans-serif','Verdana, Geneva, sans-serif','Tahoma, Geneva, sans-serif',
  'Georgia, serif','Times New Roman, serif','Trebuchet MS, sans-serif','Courier New, monospace',
  'system-ui, sans-serif','Noto Sans, Noto Sans Arabic, Noto Sans Devanagari, Noto Sans Thai, Noto Sans CJK SC, Arial, sans-serif',
  'Noto Naskh Arabic, Noto Sans Arabic, Tahoma, Arial, sans-serif','Noto Sans Arabic, Tahoma, Arial, sans-serif'
 ];
 function portableSubtitleStyle(raw){
  let data;try{data=JSON.parse(raw);}catch{return null;}
  if(!data||typeof data!=='object'||Array.isArray(data))return null;
  const out={};
  for(const [key,value] of Object.entries(data)){
   if(key==='timing')continue;
   if(key==='font'){if(!subtitleFonts.includes(value))return null;}
   else if(key==='position'){if(!/^(top|middle|bottom)-(left|center|right)$/.test(value)||typeof value!=='string')return null;}
   else if(key==='alignment'){if(!['left','center','right','justify'].includes(value))return null;}
   else if(/^(text|outline|glow|shadow)Color$/.test(key)){if(typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value))return null;}
   else if(/^(text|outline|glow|shadow)Alpha$/.test(key)){if(!Number.isInteger(value)||value<0||value>100)return null;}
   else if(/^(text|outline|glow|shadow)Size$/.test(key)){
    const limits={textSize:[12,64],outlineSize:[0,8],glowSize:[0,36],shadowSize:[0,30]}[key];
    if(!Number.isInteger(value)||value<limits[0]||value>limits[1])return null;
   }else return null;
   out[key]=value;
  }
  return JSON.stringify(out);
 }
 const storageKey=key=>key===subtitleStyleKey?key:'marmalade:'+key;
 const schema={
  appearance:{'background-theme':choices('cosmic01','cosmic02','none'),'cosmic-background':bool,'window-theme':choices('classic','glass'),'reduce-transparency':bool,'reduce-motion':bool},
  video:{
   'mobile:match-video-aspect':bool,'fullscreen-orientation':choices('portrait','landscape'),
   'guest-quality':choices('144','240','360','480','540','720','1080'),
   'adaptive-video-brightness:v1':numeric(0,100)
  },
  controls:{
   'skip-interval-seconds':choices('5','10','15','20','30','60'),'control-fade-seconds':choices('2','3','5','8','10','15'),'tap-video-playback':bool
  },
  audio:{
   'volume-increment':choices('1','5','10','25','50'),'volume-maximum':choices('100','200','300','400','500','600'),
   'volume-snap':bool,'volume-level':numeric(0,600),'audio-peak-protection':bool,'audio-night-mode':bool,
   'audio-dialogue':choices('off','mild','strong'),'audio-normalize':bool,
   'personal-audio-delay':choices('0','25','50','75','100','150','200','250','300','400','500'),
   'preferred-audio-language':choices('','en','ar','id','es','fr','de','it','pt','ja','ko','zh','hi','ru','tr'),
   'audio-eq-preset':choices('flat','cinema','speech','music','soft','custom'),
   'audio-eq-bands':v=>{try{const a=JSON.parse(v);return Array.isArray(a)&&a.length===7&&a.every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=12);}catch{return false;}}
  },
  subtitles:{'preferred-subtitle-language':v=>v===''||(typeof v==='string'&&v.length<=40&&!!window.MarmaladeSubtitleIntelligence?.language(v)),[subtitleStyleKey]:v=>portableSubtitleStyle(v)!==null},
  party:{'stability-mode':choices('fast','balanced','smooth'),'strict-sync':bool},
  buffering:{'original-file-buffer':bool,'peer-assist':bool},
  library:{'media-library:visible':bool,'media-library:auto-next':bool,'media-library:auto-posters':bool,'media-library:poster-columns':v=>numeric(1,12)(v)&&Number.isInteger(Number(v)),'media-library:list':bool},
  games:{'games:visible:v1':bool},
  miniPlayer:{'mini-player-fade':choices('follow','2','3','5','8','10','15')},
  performance:{'playback-diagnostics':bool,'show-player-status':bool,'show-player-rotate':bool,'show-player-fps':bool,'show-player-buffer':bool},
  privacy:{'remember-last-room':bool,'resume-playback':bool,'guest-rejoin-minutes':numeric(0,1440)},
  updates:{'auto-update-checks':bool}
 };
 const validators=new Map(Object.values(schema).flatMap(group=>Object.entries(group)).map(([key,validate])=>[storageKey(key),validate]));
 window.MarmaladePortablePreferences={keys:[...validators.keys()],export:()=>exportPreferences().preferences,valid:(key,value)=>validators.has(key)&&(value===null||typeof value==='string'&&value.length<=2048&&!!validators.get(key)?.(value))};
 let pending=null,backupRevision=0;
 function exportPreferences(){
  const preferences=Object.create(null);
  for(const [key,validate] of validators){
   const value=localStorage.getItem(key);
   if(value!==null&&value.length<=2048&&validate(value))preferences[key]=key===subtitleStyleKey?portableSubtitleStyle(value):value;
  }
  return {format:'marmaladeum-settings',version:1,mode:'snapshot',preferences};
 }
 function validateImport(data){
  if(data?.format!=='marmaladeum-settings'||data.version!==1||!data.preferences||typeof data.preferences!=='object'||Array.isArray(data.preferences))throw Error('Unsupported settings backup format.');
  if(data.mode!==undefined&&data.mode!=='snapshot')throw Error('Unsupported settings restore mode.');
  const changes=new Map();
  for(const [key,value] of Object.entries(data.preferences)){
   if(!validators.has(key)||typeof value!=='string'||value.length>2048||!validators.get(key)(value))throw Error('Unknown or invalid preference: '+key.slice(0,100));
   changes.set(key,key===subtitleStyleKey?portableSubtitleStyle(value):value);
  }
  if(data.mode==='snapshot')for(const key of validators.keys())if(!changes.has(key)&&localStorage.getItem(key)!==null)changes.set(key,null);
  return changes;
 }
 function stageChanges(changes,message){
  pending=changes;applyBackup.hidden=!changes.size;
  backupStatus.textContent=changes.size?message+' '+changes.size+' preference(s). Save to keep them for the next time you open Marmalade.':'No preferences to change.';
 }
 $('settingsExport').addEventListener('click',()=>{
  try{
   const blob=new Blob([JSON.stringify(exportPreferences(),null,2)],{type:'application/json'});
   const url=URL.createObjectURL(blob),a=document.createElement('a');
   a.href=url;a.download='Marmaladeum-Settings.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
   backupStatus.textContent='Settings backup created.';
  }catch{backupStatus.textContent='Settings backup unavailable.';}
 });
 $('settingsImport').addEventListener('click',()=>$('settingsImportFile').click());
 $('settingsImportFile').addEventListener('change',async event=>{
  const file=event.target.files?.[0];event.target.value='';
  const revision=++backupRevision;
  pending=null;applyBackup.hidden=true;
  if(!file)return;
  try{
   if(file.size>65536)throw Error('Settings backup exceeds 64 KiB.');
   const text=await file.text();
   if(revision!==backupRevision)return;
   const data=JSON.parse(text);
   stageChanges(validateImport(data),data.mode==='snapshot'?'Validated full restore (missing preferences return to defaults):':'Validated import:');
  }catch(error){if(revision===backupRevision)backupStatus.textContent=String(error.message||error);}
 });
 $('settingsReset').addEventListener('click',()=>{
  ++backupRevision;pending=null;applyBackup.hidden=true;
  try{
   const group=schema[$('settingsResetCategory').value];
   if(!group)return;
   const changes=new Map(Object.keys(group).map(storageKey).filter(key=>localStorage.getItem(key)!==null).map(key=>[key,null]));
   stageChanges(changes,'Reset selected preferences to defaults:');
  }catch{backupStatus.textContent='Settings storage unavailable.';}
 });
 applyBackup.addEventListener('click',()=>{
  if(!pending)return;
  const state=window.MarmaladeAddonBridge?.state;
  if(state?.broadcasting||state?.guestConn?.open||state?.connections?.size||!localVideo?.paused){
   backupStatus.textContent='Leave the room and pause playback before applying settings.';return;
  }
  const before=new Map();
  try{
   for(const key of pending.keys())before.set(key,localStorage.getItem(key));
   for(const [key,value] of pending){if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}
   if(localStorage.getItem('marmalade:remember-last-room')==='false')localStorage.removeItem('marmalade:last-joined-room-code');
  }catch{
   for(const [key,value] of before)try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value);}catch{}
   backupStatus.textContent='Settings could not be saved. Previous values restored where possible.';return;
  }
  ++backupRevision;pending=null;applyBackup.hidden=true;
  backupStatus.textContent='Settings saved on this device. They apply the next time you open Marmalade.';
  window.MarmaladeAddonBridge?.notify('Settings saved. They apply the next time you open Marmalade.');
 });
 panel.appendChild(footer);
 // Compact groups preserve the original nodes and every existing listener.
 function group(page,label,ids,open=false){
   const stack=pages.get(page).querySelector('.settings-stack'),details=document.createElement('details');
   details.className='settings-group';details.open=open;
   const title=document.createElement('summary');title.textContent=label;const content=document.createElement('div');content.className='settings-group-body';details.append(title,content);
   stack.append(details);
   for(const id of ids){const e=$(id);if(!e)continue;const row=e.closest('.settings-row,.settings-action-row')||e;if(row!==details&&stack.contains(row))content.append(row);}
   title.addEventListener('click',()=>{if(!details.open)for(const sibling of stack.children)if(sibling!==details&&sibling.classList.contains('settings-group'))sibling.open=false;});
   details.addEventListener('toggle',()=>{if(details.open)for(const sibling of stack.children)if(sibling!==details&&sibling.classList.contains('settings-group'))sibling.open=false;reposition();});
   return content;
 }
 group('video','Picture & Playback',['qualitySelect','qualityHint','mobileAspectSetting']);
 group('video','Player Displays',['playerDisplaySettings']);
 group('video','Appearance & Accessibility',['backgroundTheme','windowTheme','reduceTransparency','reduceMotion']);
 group('video','Subtitles',['preferredSubtitleLanguage','settingsSubtitleShortcut']);
 const libraryGroup=group('video','Library & Games',[]);
 group('controls','Playback Controls',['skipInterval','tapVideoPlayback','controlFadeDelay','miniPlayerFadeDelay']);
 group('controls','Volume & Sound',['volumeIncrement','volumeSnap','volumeMaximum','audioProtection','audioNightMode','audioDialogue','audioNormalize','audioDelay']);
 group('controls','Audio Tracks & Output',['audioLanguage','audioTrack','audioOutput','audioOutputChoose']);
 group('controls','Equalizer',['audioEqPreset','audioEqEditor']);
 group('controls','Timeline',['timelineBookmarks','timelineChapters']);
 group('party','Streaming & Synchronization',['stabilityMode','strictSync','allowOriginalBuffer','peerAssist','hostMatchRow','hostMatchStatus']);
 group('party','Privacy & Resume',['rememberLastRoom','resumePlayback','forgetLastRoom']);
 if(/^[a-f0-9]{40}$/.test(nativeCommit)){
 const general=document.createElement('details');general.id='settingsUpdates';general.className='settings-group settings-general';
 const generalTitle=document.createElement('summary');generalTitle.textContent='Updates';const generalBody=document.createElement('div');generalBody.id='settingsUpdatesBody';generalBody.className='settings-group-body';general.append(generalTitle,generalBody);generalBody.append(updatePreference,build);footer.before(general);
 }
 const backupGroup=document.createElement('div');backupGroup.className='settings-backup-group';backupGroup.append(backup);footer.before(backupGroup);
 backup.classList.add('settings-group');
 // Keyboard help always follows the last Controls group.
 pages.get('controls').append(keyboard);
 panel.querySelectorAll('details').forEach(details=>details.open=false);
 const resetAccordions=()=>{panel.querySelectorAll('details[open]').forEach(details=>details.open=false);};
 let wasHidden=panel.hidden;
 if(typeof MutationObserver==='function')new MutationObserver(()=>{if(panel.hidden&&!wasHidden)resetAccordions();wasHidden=panel.hidden;}).observe(panel,{attributes:true,attributeFilter:['hidden']});
 function collectLibrary(){const stack=pages.get('video').querySelector('.settings-stack');for(const id of ['mlVisibilityToggle','gamesVisibilityToggle']){const e=$(id);const row=e?.closest('.settings-row,label')||e;if(row&&row.parentElement===stack)libraryGroup.append(row);}}
 collectLibrary();if(typeof MutationObserver==='function')new MutationObserver(collectLibrary).observe(pages.get('video').querySelector('.settings-stack'),{childList:true});
 const save=key=>{try{localStorage.setItem('marmalade:settings-category',key);}catch{}};
 const restore=()=>{try{return localStorage.getItem('marmalade:settings-category')||'video';}catch{return 'video';}};
 let active='video';
 const reposition=()=>{
   if(!panel.hidden)requestAnimationFrame(()=>window.MarmaladeSettingsReposition?.());
 };
 function activate(key,{focus=false,persist=true}={}){
   if(!tabs.includes(key))key='video';
   active=key;
   for(const choice of tabs){
     const selected=choice===key,button=buttons.get(choice),page=pages.get(choice);
     button.setAttribute('aria-selected',String(selected));
     button.tabIndex=selected?0:-1;
     page.hidden=!selected;
   }
   if(persist)save(key);
   if(focus)buttons.get(key)?.focus();
   panel.scrollTop=0;
   reposition();
 }
 for(const [key,button] of buttons)button.addEventListener('click',()=>activate(key));
 // Arrow navigation must preempt document-level left/right media shortcuts.
 window.addEventListener('keydown',event=>{
   if(!event.target?.closest?.('#settingsPanel .settings-tab')||
      !['ArrowRight','ArrowLeft','Home','End'].includes(event.key))return;
   event.preventDefault();event.stopImmediatePropagation();
   const index=tabs.indexOf(active);
   const next=event.key==='Home'?tabs[0]:event.key==='End'?tabs[tabs.length-1]:
     tabs[(index+(event.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
   activate(next,{focus:true});
 },true);
 advanced.addEventListener('toggle',reposition);
 if(typeof ResizeObserver==='function')new ResizeObserver(reposition).observe(panel);
 // Search across every category, including dynamically inserted settings.
 const search=document.createElement('input');search.type='search';search.id='settingsSearch';
 search.className='settings-search';search.placeholder='Search Settings';search.setAttribute('aria-label','Search Settings');
 const results=document.createElement('div');results.className='settings-search-results';results.hidden=true;results.id='settingsSearchResults';
 results.setAttribute('role','region');results.setAttribute('aria-label','Matching settings');
 const status=document.createElement('div');status.className='settings-hint';status.setAttribute('role','status');
 nav.before(search,results);
 // The three compact top-level tabs remain intact. This single dropdown
 // routes directly to every audit category without adding a crowded tab bar.
 const categoryRow=document.createElement('label');categoryRow.className='settings-row settings-category-jump';
 categoryRow.innerHTML='<span>Category</span><select id="settingsCategoryJump" aria-label="Go to Settings Category"></select>';
 const categoryJump=categoryRow.querySelector('select');
 const categories=[
  ['video','Video','video','qualitySelect'],['audio','Audio','controls','volumeIncrement'],
  ['subtitles','Subtitles','video','preferredSubtitleLanguage'],['party','Party','party','stabilityMode'],
  ['buffering','Buffering','party','allowOriginalBuffer'],['library','Library','video','mlVisibilityToggle'],
  ['games','Games','video','gamesVisibilityToggle'],['controls','Controls','controls','skipInterval'],
  ['miniPlayer','Mini-Player','controls','miniPlayerFadeDelay'],['appearance','Appearance','video','backgroundTheme'],
  ['privacy','Privacy','party','rememberLastRoom'],['performance','Performance','party','diagnosticsToggle']
 ];
 if(/^[a-f0-9]{40}$/.test(nativeCommit))categories.push(['updates','Updates',null,'automaticUpdateChecks']);
 categoryJump.add(new Option('Go to Category…',''));
 for(const [key,label] of categories)categoryJump.add(new Option(label,key));
 nav.after(categoryRow);
 function jumpCategory(key){
   const entry=categories.find(item=>item[0]===key);if(!entry)return false;
   const [, ,tab,id]=entry;
   clearSearch();
   if(tab)activate(tab);
   const control=$(id);
   if(!control){categoryJump.value='';return false;}
   const row=control.closest('.settings-row,.settings-action-row')||control;
   for(let parent=row.parentElement;parent&&parent!==panel;parent=parent.parentElement)
     if(parent.tagName==='DETAILS')parent.open=true;
   categoryJump.value=key;
   // Wait for the layout to settle before positioning the actual control.
   requestAnimationFrame(()=>requestAnimationFrame(()=>{
     if(panel.hidden||categoryJump.value!==key)return;
     row.scrollIntoView({block:'nearest',inline:'nearest'});
     // Host-only quality controls can be disabled; focus the labelled row instead.
     const target=control.disabled?row:control;
     if(target===row){row.tabIndex=-1;row.dataset.categoryFocus=id;}
     target.focus({preventScroll:true});
   }));
   return true;
 }
 categoryJump.addEventListener('change',()=>jumpCategory(categoryJump.value));
 for(const button of buttons.values())button.addEventListener('click',()=>{categoryJump.value='';});

 function clearSearch(){search.value='';results.hidden=true;results.replaceChildren();reposition();}
 function searchSettings(){
   const query=search.value.trim().toLocaleLowerCase();
   results.replaceChildren();results.hidden=!query;
   if(!query){reposition();return;}
   const terms=query.split(/\s+/),matches=[];
   for(const [key,page] of pages){
     const candidates=page.querySelectorAll('.settings-row,.settings-action-row,.settings-tools button,.settings-monitor label');
     for(const row of candidates){
       if(row.hidden)continue;
       let ancestor=row.parentElement,hidden=false;
       while(ancestor&&ancestor!==page){if(ancestor.hidden){hidden=true;break;}ancestor=ancestor.parentElement;}
       if(hidden)continue;
       const label=row.cloneNode(true);
       label.querySelectorAll('select,input,svg').forEach(node=>node.remove());
       const title=label.textContent.replace(/\s+/g,' ').trim();
       const control=row.querySelector('input,select,button')||row;
       const haystack=(title+' '+(control.getAttribute('aria-label')||'')+' '+key).toLocaleLowerCase();
       if(title&&terms.every(term=>haystack.includes(term)))matches.push({key,row,control,title});
     }
   }
   // Global sections are not children of the three tab panels.
   for(const id of ['automaticUpdateChecks','settingsExport','settingsImport','settingsReset']){
     const control=$(id);if(!control)continue;
     const row=control.closest('.settings-row')||control;
     const copy=row.cloneNode(true);copy.querySelectorAll('input,select,svg').forEach(n=>n.remove());
     const title=copy.textContent.trim();
     if(title&&terms.every(term=>(title+' '+(control.getAttribute('aria-label')||'')+' updates backup').toLocaleLowerCase().includes(term)))
       matches.push({key:null,row,control,title});
   }
   status.textContent=matches.length?matches.length+' matching settings':'No matching settings';
   results.append(status);
   for(const match of matches.slice(0,12)){
     const button=document.createElement('button');button.type='button';
     button.className='settings-search-result';
     const title=document.createElement('span');title.textContent=match.title;
     const category=document.createElement('small');category.textContent=match.key?buttons.get(match.key).textContent:'General';
     button.append(title,category);
     button.addEventListener('click',()=>{
       clearSearch();if(match.key)activate(match.key);
       for(let ancestor=match.row.parentElement;ancestor&&ancestor!==panel;ancestor=ancestor.parentElement)if(ancestor.tagName==='DETAILS')ancestor.open=true;
       if(match.row.isConnected){
         match.row.scrollIntoView({block:'nearest',inline:'nearest'});
         const target=match.control.disabled?match.row:match.control;
         if(target===match.row)target.tabIndex=-1;
         target.focus({preventScroll:true});
       }
     });
     results.append(button);
   }
   results.scrollTop=0;
   panel.scrollTop=0;
   reposition();
 }
 search.addEventListener('input',searchSettings);
 search.addEventListener('keydown',event=>{
   if(event.key==='Escape'&&search.value){event.preventDefault();event.stopPropagation();clearSearch();}
   if(event.key==='Enter'){event.preventDefault();results.querySelector('button')?.click();}
 });
 for(const button of buttons.values())button.addEventListener('click',clearSearch);
 close?.addEventListener('click',clearSearch);
 activate(restore(),{persist:false});
 window.MarmaladeSettingsLayout={activate,active:()=>active,panes:tabs.slice(),categories:categories.map(([key])=>key),jumpCategory};
})();
