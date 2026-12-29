/* Existing-room Internet Sync. No additional Peer instance or invitation format. */
(()=>{'use strict';
const $=id=>document.getElementById(id);
let api,source=null,local=null,remote=null,seq=0,version='',gen=0,busy=false,stream=null,mirrorRequest=0,adapter=null,pending=new Map(),queue=Promise.resolve(),pendingSource=null,keepAttachment=false,mirrorBaseMuted=false,nativeAttached=false,nativeSelected=null,nativeMirror=null,autoPhase='idle',extensionSelected=null,externalAttached=false,kickPending=false,selectionHandoff=null,initialHandoff=null;
const origin=v=>{try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&u.href.length<=4096?u.origin:'';}catch{return '';}};
function parse(v){
 if(!origin(v))return null;
 const u=new URL(v);
 if([...u.searchParams.keys()].some(k=>/token|signature|credential|password|auth|key/i.test(k)))return null;
 let id='';
 const privacyHost=['youtube-nocookie.com','www.youtube-nocookie.com'].includes(u.hostname)&&!u.port;
 if(privacyHost&&u.pathname.startsWith('/embed/'))id=u.pathname.split('/')[2];
 else if(u.hostname==='youtu.be'&&!u.port)id=u.pathname.split('/')[1];
 else if(['youtube.com','www.youtube.com','m.youtube.com'].includes(u.hostname)&&!u.port)id=u.pathname==='/watch'?u.searchParams.get('v')||'':(/^\/(shorts|embed|live)\//.test(u.pathname)?u.pathname.split('/')[2]:'');
 if(/^[\w-]{11}$/.test(id))return {kind:'youtube',url:privacyHost?'https://www.youtube-nocookie.com/embed/'+id:'https://www.youtube.com/watch?v='+id,id,privacyHost};
 // Only public numeric Vimeo links: unlisted hashes, passwords and private
 // links are deliberately not normalized into shareable room URLs.
 const vimeoId=!u.port&&u.searchParams.size===0&&!u.hash&&(['vimeo.com','www.vimeo.com'].includes(u.hostname)?u.pathname.match(/^\/([1-9][0-9]{0,11})\/?$/):u.hostname==='player.vimeo.com'?u.pathname.match(/^\/video\/([1-9][0-9]{0,11})\/?$/):null);
 if(vimeoId)return {kind:'vimeo',url:'https://vimeo.com/'+vimeoId[1],id:vimeoId[1]};
 if(/\.(mp4|webm|ogv|m4v)$/i.test(u.pathname))return {kind:'direct',url:u.href};
 return {kind:'external',url:u.href};
}
const valid=s=>!!(s&&Number.isFinite(s.time)&&s.time>=0&&s.time<=1e8&&typeof s.playing==='boolean'&&Number.isFinite(s.rate)&&s.rate>=.25&&s.rate<=4);
function updateActions(){const actions=$('internetActions');if(actions)actions.hidden=Array.from(actions.children).every(el=>el.hidden);}
function note(s){const notice=$('internetNotice');notice.textContent=s;notice.hidden=!s;updateActions();}
// Automatic attachment owns its own status. Control polling must not replace
// the connection result or cause a successful mirror to appear disconnected.
const unsupportedMessage='Independent playback is unavailable for this website. Choose an embeddable YouTube or Vimeo video, or an authorized public MP4 / WebM / Ogg URL.';
function phase(next){autoPhase=next;updateActions();if(source)renderTransport();}
function controlError(e){if(autoPhase==='idle')note(String(e?.message||e));}
function selectedPost(selection,data){
 if(selection.native){const message={minternetMarmalade:1,...data};window.chrome?.webview?.postMessage(selection.protocol===2?JSON.stringify(message):message);}
 else window.postMessage({source:'marmalade-sync-page',...data},location.origin);
}
function bridge(action,time,rate,selection=null){return new Promise((resolve,reject)=>{
 const native=selection?selection.native:nativeAttached,id=crypto.randomUUID(),expected=native?'minternet-marmalade':'marmalade-sync-extension';
 const timer=setTimeout(()=>{pending.delete(id);reject(Error(native?'Minternet did not respond to the playback-control request.':'The extension did not respond to the playback-control request.'));},3000);
 pending.set(id,{resolve,reject,timer,expected});
 const data={id,action,time,rate,expectedUrl:selection?.url||source?.url||''};
 if(selection)selectedPost(selection,data);else if(nativeAttached&&window.chrome?.webview?.postMessage){nativePost(data);}else window.postMessage({source:'marmalade-sync-page',...data},location.origin);
});}
function stopMirror(){mirrorRequest++;const old=nativeMirror;nativeMirror=null;old?.close();if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}const v=$('internetLocalMirror');if(v){v.srcObject=null;v.remove();}updateActions();}
// A delayed discovery/ack for the exact attachment the user stopped must
// not reopen the video. A new explicit toolbar action has a fresh selection id.
const stoppedSelections=new Set();
function markStopped(){const keys=[nativeSelected?.session&&'minternet-marmalade:'+nativeSelected.session,extensionSelected&&'marmalade-sync-extension:'+extensionSelected,selectionHandoff?.key];for(const key of keys){if(key)stoppedSelections.add(key);}while(stoppedSelections.size>32)stoppedSelections.delete(stoppedSelections.values().next().value);}
function reset(){if(source?.kind==='external'&&externalAttached&&!keepAttachment)void bridge('detach').catch(()=>{});gen++;stopMirror();adapter?.destroy?.();if(!keepAttachment){nativeAttached=false;nativeSelected=null;}adapter=null;source=null;autoPhase='idle';extensionSelected=null;externalAttached=false;local=null;remote=null;seq=0;version='';busy=false;kickPending=false;initialHandoff=null;queue=Promise.resolve();$('internetSurface').hidden=true;$('dropZone').classList.remove('internet-active');$('internetVideo').replaceChildren();for(const p of pending.values()){clearTimeout(p.timer);p.reject(Error('Video changed'));}pending.clear();}
function nativePost(data){if(!window.chrome?.webview?.postMessage)throw Error('Minternet local mirror bridge is unavailable.');const message={minternetMarmalade:1,...data};window.chrome.webview.postMessage(nativeSelected?.protocol===2||data.action==='discover'?JSON.stringify(message):message);}
async function decoded(v){if(v.readyState>=2&&v.videoWidth>0)return;await new Promise((resolve,reject)=>{const done=()=>{if(v.readyState>=2&&v.videoWidth>0){cleanup();resolve();}};const cleanup=()=>{clearTimeout(timer);v.removeEventListener('loadeddata',done);v.removeEventListener('resize',done);};const timer=setTimeout(()=>{cleanup();reject(Error('No decoded picture from the selected source.'));},8000);v.addEventListener('loadeddata',done);v.addEventListener('resize',done);done();});}
async function mirror(acquire,tabCapture=false,native=false){
 if(source?.kind!=='external')return;
 stopMirror();const request=mirrorRequest,g=gen;let next;
 phase('connecting');note('Connecting local video and audio…');
 try{
  next=await acquire();
  if(request!==mirrorRequest||gen!==g){next.getTracks().forEach(t=>t.stop());return;}
  const track=next.getVideoTracks()[0];if(!track||!tabCapture&&track.getSettings().displaySurface!=='browser')throw Error('Select the original browser tab.');
  stream=next;const v=document.createElement('video');v.id='internetLocalMirror';v.playsInline=true;v.autoplay=true;
  const audio=next.getAudioTracks()[0];mirrorBaseMuted=native||!audio||(!tabCapture&&audio.getSettings().suppressLocalAudioPlayback!==true);v.muted=mirrorBaseMuted||!!api?.state.soundMuted;
  $('internetVideo').replaceChildren(v);v.srcObject=next;updateActions();
  track.addEventListener('ended',()=>{if(stream===next){stopMirror();phase('failed');note('Mirror ended · original site remains available.');}},{once:true});
  // A stream object alone does not prove that the browser delivered a picture.
  const playback=v.play();await decoded(v);await playback;
  if(request!==mirrorRequest||gen!==g)return;
  phase('playing');
  if(native){
   const ctl=nativeMirror;
   // Only move the sound once the receiver has actually started. If autoplay
   // blocks sound or the source is muted, keep the source audio unchanged.
   if(ctl&&!ctl.sourceMuted&&audio&&!audio.muted){
    try{v.muted=!!api?.state.soundMuted;await v.play();await new Promise(r=>setTimeout(r,150));if(v.paused)throw Error('Autoplay blocked');if(ctl===nativeMirror&&request===mirrorRequest){mirrorBaseMuted=false;ctl.audio();note('');return;}}
    catch{v.muted=true;void v.play().catch(()=>{});}
   }
   note('');return;
  }
  note('');
 }catch(e){if(next&&next!==stream)next.getTracks().forEach(t=>t.stop());if(request===mirrorRequest){stopMirror();phase('failed');note(String(e?.message||e)+' · Watch on the original website.');}}
}
function startNativeMirror(selection){
 if(!selection?.session||source?.kind!=='external'||source.url!==selection.url)return;
 if(nativeMirror?.session===selection.session)return;
 if(!window.MarmaladeLocalMirror){phase('failed');note('Update Marmaladeum to enable the local media bridge.');return;}
 nativeSelected=selection;
 void mirror(()=>{
   const ctl=window.MarmaladeLocalMirror.receiver({session:selection.session,url:selection.url,send:nativePost,onFailure:message=>{if(nativeMirror===ctl){stopMirror();phase('failed');note(message+' · Watch on the original website.');}}});
   nativeMirror=ctl;return ctl.ready;
 },true,true);
}
let ytAPI;
function youtube(){if(window.YT?.Player)return Promise.resolve(window.YT);if(!ytAPI)ytAPI=new Promise((res,rej)=>{const t=setTimeout(()=>rej(Error('YouTube API unavailable')),15000);window.onYouTubeIframeAPIReady=()=>{clearTimeout(t);res(window.YT);};const script=document.createElement('script');script.src='https://www.youtube.com/iframe_api';script.onerror=()=>{clearTimeout(t);rej(Error('YouTube API unavailable'));};document.head.append(script);}).catch(e=>{ytAPI=null;throw e;});return ytAPI;}
let vimeoAPI;
function vimeo(){if(window.Vimeo?.Player)return Promise.resolve(window.Vimeo);if(!vimeoAPI)vimeoAPI=new Promise((resolve,reject)=>{
 const script=document.createElement('script');script.src='https://player.vimeo.com/api/player.js';
 const fail=()=>{clearTimeout(timer);script.remove();reject(Error('Vimeo player API unavailable.'));};
 const timer=setTimeout(fail,15000);script.onload=()=>{if(!window.Vimeo?.Player)return fail();clearTimeout(timer);resolve(window.Vimeo);};script.onerror=fail;document.head.append(script);
 }).catch(e=>{vimeoAPI=null;throw e;});return vimeoAPI;}
function bounded(p,ms=5000){let t;return Promise.race([Promise.resolve(p),new Promise((_,reject)=>{t=setTimeout(()=>reject(Error('Vimeo player did not respond.')),ms);})]).finally(()=>clearTimeout(t));}
function vimeoError(e){return ['PrivacyError','PasswordError'].includes(e?.name)?'The Vimeo video owner restricts playback or embedding. Choose another video.':'Vimeo playback is unavailable here. Check that this public video permits embedding.';}
function buildVimeo(s,g){
 void vimeo().then(async V=>{
  if(g!==gen)return;
  const frame=document.createElement('iframe');frame.src='https://player.vimeo.com/video/'+s.id;frame.title='Vimeo video player';frame.allow='autoplay; fullscreen; picture-in-picture; encrypted-media';frame.allowFullscreen=true;$('internetVideo').append(frame);
  const player=new V.Player(frame);let ready=false,failed=false,buffering=false,seeking=false;
  const fail=e=>{if(g===gen){failed=true;local=null;renderTransport();note(vimeoError(e));}};
  const changed=()=>{if(g===gen&&ready&&!failed)requestTick();};
  adapter={read:async()=>{if(!ready||failed)return null;const [time,paused,ended,rate,duration]=await bounded(Promise.all([player.getCurrentTime(),player.getPaused(),player.getEnded(),player.getPlaybackRate(),player.getDuration()]));return {time,playing:!paused&&!ended,buffering,seeking,rate,duration:Number.isFinite(duration)?duration:0};},apply:async c=>{if(!ready||failed)return;try{await bounded(c.action==='seek'?player.setCurrentTime(c.time):c.action==='rate'?player.setPlaybackRate(c.rate):c.action==='play'?player.play():player.pause());}catch(e){if(['PrivacyError','PasswordError'].includes(e?.name))fail(e);throw Error(vimeoError(e));}},destroy:()=>{ready=false;void Promise.resolve(player.destroy()).catch(()=>{});}};
  for(const e of ['play','playing','pause','ended','playbackratechange','durationchange'])player.on(e,changed);
  player.on('bufferstart',()=>{buffering=true;changed();});player.on('bufferend',()=>{buffering=false;changed();});
  player.on('seeking',()=>{seeking=true;changed();});player.on('seeked',()=>{seeking=false;changed();});
  player.on('error',e=>{if(['PasswordError','PrivacyError'].includes(e?.name))fail(e);});
  try{await bounded(player.ready(),15000);if(g===gen&&!failed){ready=true;note('');requestTick();}}catch(e){fail(e);}
 }).catch(e=>{if(g===gen)note(vimeoError(e));});
}
function build(s){const g=gen;note('');
 if(s.kind==='external'){adapter={read:()=>externalAttached?bridge('read'):null,apply:c=>externalAttached?bridge(c.action,c.time,c.rate):Promise.resolve()};note(unsupportedMessage);return;}
 if(s.kind==='direct'){const v=document.createElement('video');v.src=s.url;v.preload='metadata';v.playsInline=true;v.controls=false;$('internetVideo').append(v);adapter={read:()=>v.readyState?{time:v.currentTime,playing:!v.paused&&!v.ended,rate:v.playbackRate,duration:Number.isFinite(v.duration)?v.duration:0,buffering:!v.paused&&v.readyState<3}:null,apply:async c=>{if(c.action==='seek')v.currentTime=c.time;else if(c.action==='rate')v.playbackRate=c.rate;else if(c.action==='play')await v.play();else v.pause();},destroy:()=>{v.pause();v.removeAttribute('src');v.load();}};v.addEventListener('error',()=>{if(g===gen){local=null;renderTransport();note('This video URL could not be played here. Check access at the original website.');}});for(const e of ['loadedmetadata','play','pause','seeked','ratechange','ended','waiting','playing'])v.addEventListener(e,()=>{if(g===gen)requestTick();});note('');return;}
 if(s.kind==='vimeo'){buildVimeo(s,g);return;}
 void youtube().then(YT=>{if(g!==gen)return;const mount=document.createElement(s.privacyHost?'iframe':'div');if(s.privacyHost){const params=new URLSearchParams({enablejsapi:'1',playsinline:'1',origin:location.origin,...(initialHandoff?.clock.time>0?{start:String(Math.floor(initialHandoff.clock.time))}:{})});mount.src='https://www.youtube-nocookie.com/embed/'+s.id+'?'+params;mount.title='YouTube video player';mount.allow='autoplay; encrypted-media; picture-in-picture';mount.allowFullscreen=true;}$('internetVideo').append(mount);const y=new YT.Player(mount,{videoId:s.id,playerVars:{playsinline:1,origin:location.origin,...(initialHandoff?.clock.time>0?{start:Math.floor(initialHandoff.clock.time)}:{})},events:{onReady:()=>{if(g===gen){note('');requestTick();}},onStateChange:()=>{if(g===gen&&api.state.role==='host')requestTick();},onPlaybackRateChange:()=>{if(g===gen&&api.state.role==='host')requestTick();},onError:e=>{if(g===gen){local=null;renderTransport();if([101,150].includes(e?.data))note('The video owner does not permit embedding. Choose another video to watch together.');else if(e?.data===100)note('This YouTube video is private, removed or unavailable. Choose another video.');else note('YouTube playback is unavailable in this player. Check that the video allows embedding.');}}}});adapter={read:()=>{const n=y.getCurrentTime?.(),st=y.getPlayerState?.();return Number.isFinite(n)?{time:n,playing:st===1||st===3,buffering:st===3,rate:y.getPlaybackRate?.()||1,duration:y.getDuration?.()||0}:null;},apply:async c=>{if(c.action==='seek')y.seekTo(c.time,true);else if(c.action==='rate')y.setPlaybackRate(c.rate);else if(c.action==='play')y.playVideo();else y.pauseVideo();},destroy:()=>y.destroy()};}).catch(e=>{if(g===gen)note(e.message);});
}
function activate(s,host,vid,attached=false,resume=null){const a=api;if(!a)return;if(host&&a.state.role!=='host')a.selectRole('host');keepAttachment=attached;try{a.removeMedia({preserveGuestAudio:!host});}finally{keepAttachment=false;}source=s;version=vid||crypto.randomUUID();initialHandoff=resume;a.state.source='internet';a.state.fileReady=true;a.state.hostStreamLive=false;a.state.remoteFileName=new URL(s.url).hostname;a.el.fileName.textContent=a.state.remoteFileName;$('internetSurface').hidden=false;$('dropZone').classList.add('internet-active');a.showStage(true);build(s);if(attached&&s.kind==='external'){phase('connecting');note('Connecting selected video automatically…');}a.updateRoomPanel();renderTransport();if(host&&!a.state.peer&&!a.state.connecting)void a.createRoom();if(host)a.syncState();}
function choose(v,attached=false){const s=parse(v);if(!s){api?.notify('Use a public HTTPS video page without private credentials or signed tokens.');return;}if(attached){s.kind='external';s.url=new URL(v).href;delete s.id;}if(api.state.role==='guest'&&(api.state.guestConn?.open||api.state.connecting)){if(source?.kind==='external'&&origin(source.url)===origin(s.url)&&new URL(source.url).pathname===new URL(s.url).pathname&&new URL(source.url).search===new URL(s.url).search){note('Video connected');return;}api.notify('Open the host’s video to connect this room.');return;}if(attached&&source?.kind==='external'&&source.url===s.url){note('Video connected');return;}activate(s,true,undefined,attached);}
function clock(){return api?.state.role==='guest'?remote:local;}
function packet(){
 // Independently loaded media is inexpensive to sample synchronously. Do not publish an old clock with a fresh sequence number.
 if((source?.kind==='direct'||source?.kind==='youtube')&&api?.state.role==='host'){try{const current=adapter?.read();if(valid(current))local=current;}catch{}}
 return {type:'state',mediaKind:'internet',internet:{url:source?.url||'',kind:source?.kind||'',id:version},name:source?new URL(source.url).hostname:'Internet video',playing:!!local?.playing,time:local?.time||0,duration:local?.duration||0,playbackRate:local?.rate||1,live:false,clock:local&&{...local,seq:++seq}};}
function receive(data){if(!api||api.state.role!=='guest')return;const i=data.internet,s=parse(i?.url);if(!s||typeof i.id!=='string'||i.id.length>128)return;if(i.kind==='external'){s.kind='external';s.url=new URL(i.url).href;delete s.id;}if(s.kind!==i.kind)return;if(!source||version!==i.id){activate(s,false,i.id);api.refreshGuestWelcome();}if(valid(data.clock)&&Number.isSafeInteger(data.clock.seq)&&(!remote||data.clock.seq>remote.seq)){const prior=remote,gotAt=performance.now();remote={...data.clock,at:gotAt};api.state.sharedTime=remote.time;api.state.sharedAt=performance.now();api.state.sharedDuration=Number.isFinite(remote.duration)&&remote.duration>0?remote.duration:0;api.state.hostPlaying=remote.playing;renderTransport();api.refreshGuestWelcome();
 const urgent=!prior||prior.playing!==remote.playing||prior.buffering!==remote.buffering||Math.abs(prior.rate-remote.rate)>.025||Math.abs(remote.time-(prior.time+(prior.playing&&!prior.buffering?(gotAt-prior.at)/1000*prior.rate:0)))>.5;
 if(source.kind!=='external'||(externalAttached&&urgent))requestTick();}}
// Do not claim a room is broadcasting. Independently loaded internet video
// and a local-only capture have distinct semantics, but both use the blue
// website-playback indicator when actual local playback is active.
function playbackIndicator(){if(!source)return '';if(source.kind==='external'){const v=$('internetLocalMirror');return autoPhase==='playing'&&v&&v.readyState>=2&&!v.paused&&(!local||local.playing&&!local.buffering)?'local':'';}return local?.playing&&!local.buffering?'shared':'';}
function renderTransport(){if(!source||!api)return false;const a=api,c=clock(),d=Number(c?.duration)||0,t=Number(c?.time)||0,playing=!!c?.playing;const enabled=!!c&&(source.kind!=='external'||externalAttached)&&(a.state.role==='host'||a.state.guestConn?.open);a.updateBroadcastIndicator();const canStop=(source.kind!=='external'||externalAttached)&&(a.state.role==='host'||a.state.guestConn?.open);a.el.play.disabled=!enabled&&!canStop;a.el.back.disabled=a.el.forward.disabled=a.el.seek.disabled=!enabled||d<=0;if(!a.state.seeking){a.el.seek.value=String(d>0?Math.round(Math.min(1,t/d)*1000):0);a.el.current.textContent=a.timeString(t);}a.el.duration.textContent=a.timeString(d);a.el.playIcon.innerHTML=playing?a.PAUSE_PATH:a.PLAY_PATH;$('timestampToggle').disabled=!enabled||d<=0;const v=$('internetLocalMirror')||$('internetVideo').querySelector('video');if(v){v.volume=Math.max(0,Math.min(1,(a.state.volumePercent??100)/100));v.muted=!!a.state.soundMuted||(v.id==='internetLocalMirror'&&mirrorBaseMuted);}return true;}
function translate(action,value){const c=clock();if(!c)return null;if(action==='toggle')action=c.playing?'pause':'play';if(action==='skip'){action='seek';value=c.time+Math.max(-60,Math.min(60,Number(value)||0));}if(action==='seek'){if(!Number.isFinite(Number(value)))return null;return {action,time:Math.max(0,Math.min(c.duration||1e8,Number(value)))};}return ['play','pause'].includes(action)?{action}:null;}
function perform(c){const p=adapter,g=gen;if(!p||!c)return;queue=queue.catch(()=>{}).then(async()=>{if(p!==adapter||g!==gen)return;await p.apply(c);const n=await p.read();if(g===gen&&valid(n)){local=n;renderTransport();api.syncState();}}).catch(e=>{if(g===gen)note(e.message);});}
function command(action,value){if(source?.kind==='external'&&!externalAttached)return;
 // When browser autoplay was denied, a guest gesture starts only their local player.
 // It must not pause a host already playing the same independent video.
 const v=source?.kind==='direct'&&$('internetVideo').querySelector('video');
 if(api?.state.role==='guest'&&remote?.playing&&(action==='toggle'||action==='play')&&v?.paused){void v.play().then(()=>{note('');requestTick();}).catch(e=>note(e.message));return;}
 const c=translate(action,value);if(!c)return;if(api.state.role==='host'&&initialHandoff)initialHandoff=null;if(api.state.role==='guest')api.send(api.state.guestConn,{type:'internet-command',id:version,action:c.action,time:c.time});else perform(c);}
function hostCommand(d){if(d.id!==version||!['play','pause','seek'].includes(d.action))return;const c=translate(d.action,d.time);if(c){initialHandoff=null;perform(c);}}
function detachSelection(selection){
 if(selectionHandoff!==selection)return;
 // Native detach is session-scoped by the host. The extension's pending
 // selection acknowledgement must remain visible until its attach loop
 // completes; its unused association is cleaned when the original closes.
 if(selection.native)selectedPost(selection,{action:'detach',id:crypto.randomUUID(),expectedUrl:selection.url,session:selection.id});
}
async function resumeIndependent(p,n,g){
 const handoff=initialHandoff;if(!handoff||handoff.done)return n;
 const c=handoff.clock;
 if(!handoff.started){
  // Wait for the independent player metadata before comparing durations
  // or applying the original clock. No source credentials or media bytes
  // are imported; each participant plays the same public supported URL.
  if(c.duration>0&&!(n.duration>0)){
   if(source?.kind==='youtube'&&c.playing&&!handoff.wakeRequested){handoff.wakeRequested=true;try{await p.apply({action:'play'});}catch{}}
   return n;
  }
  if(c.duration>0&&n.duration>0&&Math.abs(c.duration-n.duration)>Math.max(5,c.duration*.03)){initialHandoff=null;note('The independent video does not match the original duration.');return n;}
  handoff.started=true;
  try{
   if(n.duration>0)await p.apply({action:'seek',time:Math.max(0,Math.min(n.duration,c.time))});
   if(gen!==g||initialHandoff!==handoff)return n;
   if(Math.abs(n.rate-c.rate)>.025)await p.apply({action:'rate',rate:c.rate});
   if(gen!==g||initialHandoff!==handoff)return n;
   if(c.playing)await p.apply({action:'play'});
   if(gen!==g||initialHandoff!==handoff)return n;
   const latest=await p.read();if(valid(latest))n=latest;
  }catch(e){if(gen===g){initialHandoff=null;note(String(e?.message||e)+' · Press Play to continue.');}return n;}
 }
 // Stop the original only after this independent player has confirmed
 // playback, never simply because a selection was acknowledged.
 if((!c.playing||n.playing&&!n.buffering)&&gen===g&&initialHandoff===handoff){
  handoff.done=true;initialHandoff=null;
  if(c.playing&&selectionHandoff===handoff.selection){
   void bridge('pause',undefined,undefined,handoff.selection).then(state=>{
    if(!state?.playing&&gen===g)detachSelection(handoff.selection);
    else if(gen===g)note('Independent playback started. The original player may still be playing.');
   }).catch(()=>{if(gen===g)note('Independent playback started. You can close the original tab.');});
  }else detachSelection(handoff.selection);
 }
 return n;
}
function requestTick(){if(busy){kickPending=true;return;}void tick();}
async function tick(){
 if(!api||api.state.source!=='internet'||!adapter||busy)return;
 const g=gen,p=adapter;busy=true;
 try{
  let n=await p.read();if(gen!==g||!valid(n))return;
  if(api.state.role==='host'&&initialHandoff){n=await resumeIndependent(p,n,g);if(gen!==g)return;}local=n;
  if(api.state.role==='host'){renderTransport();api.syncState();return;}
  const r=remote;
  if(!r||!api.state.guestWelcomeConfirmed||r.ad||n.ad||performance.now()-r.at>12000)return;
  if(r.duration>0&&n.duration>0&&Math.abs(r.duration-n.duration)>Math.max(5,r.duration*.03)){note('Different video duration · check the title.');return;}
  const current=()=>gen===g&&remote===r;
  const targetPlaying=r.playing&&!r.buffering;
  // Pause first, even if the guest is decoding or seeking; never wait on
  // a seek or a periodic timer to obey a host's confirmed pause.
  if(!targetPlaying&&n.playing){await p.apply({action:'pause'});if(!current())return;}
  if(n.seeking||(n.buffering&&targetPlaying))return;
  const t=r.time+(targetPlaying?Math.min(3,(performance.now()-r.at)/1000)*r.rate:0);
  if(Math.abs(n.time-t)>(source?.kind==='direct' ? .25 : (r.playing?1.1:.35))){
   await p.apply({action:'seek',time:Math.min(n.duration||1e8,t)});if(!current())return;
  }
  if(targetPlaying){
   // Resume immediately on receipt, before any optional rate adjustment.
   if(!n.playing){await p.apply({action:'play'});if(!current())return;}
   if(Math.abs(n.rate-r.rate)>.025)await p.apply({action:'rate',rate:r.rate});
  }
  if(current()){if(targetPlaying!==n.playing){const confirmed=await p.read();if(current()&&valid(confirmed))local=confirmed;}if(current())renderTransport();}
 }catch(e){if(gen===g){if(e?.name==='NotAllowedError'&&source?.kind==='direct'&&api.state.role==='guest')note('Tap the video to start playback and synchronize with the host.');else controlError(e);}}
 finally{if(gen===g){busy=false;if(kickPending){kickPending=false;queueMicrotask(()=>{if(gen===g)requestTick();});}}}
}
function open(){if(!source)return;if(source.kind!=='external'){if(api.state.role==='guest'){
 // Preserve the join button's user activation rather than waiting for the next timer to request playback.
 const v=source.kind==='direct'&&$('internetVideo').querySelector('video');if(v&&remote?.playing&&!remote.buffering&&v.paused)void v.play().then(()=>void tick()).catch(e=>{if(e?.name==='NotAllowedError')note('Tap the video to start playback and synchronize with the host.');});else void tick();}return;}// A third-party page is not an independently playable source. Never
 // open another tab when joining a room or entering an unsupported URL.
 if(!externalAttached){note(unsupportedMessage);return;}requestTick();}
function acceptIndependentSelection(d,s){
 const native=d.source==='minternet-marmalade',id=native?d.session:d.selectionId;
 if(typeof id!=='string'||!id||id.length>128||native&&!/^[a-f0-9]{32}$/.test(id))return false;
 const selection={key:d.source+':'+id,native,protocol:d.protocol,url:new URL(d.url).href,id};
 if(selectionHandoff?.key===selection.key)return true;
 // A joined guest already receives the host's independent URL/clock;
 // attaching a tab must not replace another participant's movie.
 if(api.state.role==='guest'&&(api.state.guestConn?.open||api.state.connecting))return true;
 selectionHandoff=selection;const g=gen;
 void(async()=>{
  let snapshot=null;
  try{const current=await bridge('read',undefined,undefined,selection);if(valid(current)&&!current.ad)snapshot=current;}catch{}
  if(gen!==g||selectionHandoff!==selection)return;
  activate(s,true,undefined,false,snapshot?{clock:snapshot,selection,started:false,done:false}:null);
  if(native)selectedPost(selection,{action:'ack-selection',session:id,expectedUrl:selection.url});
  else selectedPost(selection,{action:'ack-selection',selectionId:id,independent:true});
  if(!snapshot)note('Original playback position unavailable. Press Play to start.');
  requestTick();
 })();
 return true;
}
function acceptSelection(d){
 if(!api){if(!pendingSource||pendingSource.source!=='minternet-marmalade'||d.source==='minternet-marmalade')pendingSource=d;return;}
 const key=d.source+':'+(d.source==='minternet-marmalade'?d.session:d.selectionId);
 if(stoppedSelections.has(key))return;
 const recognized=parse(d.url);
 if(d.source!=='minternet-marmalade'&&selectionHandoff?.native&&selectionHandoff.url===new URL(d.url).href&&source?.url===recognized?.url)return;
 if(recognized&&recognized.kind!=='external'&&acceptIndependentSelection(d,recognized))return;
 // Native toolbar attachment takes priority over an old extension discovery
 // for the same page. Do not switch its control channel halfway through capture.
 if(d.source!=='minternet-marmalade'&&nativeAttached&&nativeSelected&&source?.url===new URL(d.url).href)return;
 if(d.source==='minternet-marmalade')nativeAttached=true;
 else nativeAttached=false;
 choose(d.url,true);
 // A guest may reject an unrelated title; never acknowledge that as attached.
 const s=parse(d.url);if(!s||source?.kind!=='external'||source.url!==new URL(d.url).href)return;
 externalAttached=true;renderTransport();
 if(d.source==='minternet-marmalade'){nativeAttached=true;if(typeof d.session==='string'&&/^[a-f0-9]{32}$/.test(d.session)){const duplicate=nativeSelected?.session===d.session&&nativeSelected?.url===source.url;const selection=duplicate?nativeSelected:{session:d.session,url:source.url,protocol:d.protocol===2?2:1,ready:false};nativeSelected=selection;if(!duplicate){phase('connecting');note('Original Minternet tab connected. Confirming local video connection…');}nativePost({action:'ack-selection',session:d.session,expectedUrl:source.url});if(!duplicate&&selection.protocol===1){startNativeMirror(selection);}else if(!duplicate){let attempt=0;const retry=()=>{if(nativeSelected!==selection||selection.ready)return;if(++attempt>=12){phase('failed');note('Minternet did not confirm the native connection. Update Minternet or reopen the source tab.');return;}nativePost({action:'ack-selection',session:selection.session,expectedUrl:selection.url});setTimeout(retry,650);};setTimeout(retry,650);}}else{phase('failed');note('Update Minternet to build 1490 or newer for automatic video and audio mirroring.');}}
 else if(d.selectionId){const duplicate=extensionSelected===d.selectionId;extensionSelected=d.selectionId;window.postMessage({source:'marmalade-sync-page',action:'ack-selection',selectionId:d.selectionId},location.origin);if(!duplicate){phase('connecting');note('Connecting selected video automatically…');const selectedId=d.selectionId;setTimeout(()=>{if(extensionSelected===selectedId&&autoPhase==='connecting'&&!stream){phase('failed');note('The browser did not provide a local capture. Open the original video if capture is unavailable.');}},22000);}}
 void tick();
}
function install(a){api=a;$('internetSource').onclick=()=>{if(a.state.role==='guest'&&(a.state.guestConn?.open||a.state.connecting)){if(source){open();}else a.notify('The host chooses the video.');return;}const v=window.prompt('Embeddable YouTube / Vimeo or authorized public video URL (shared with your room):');if(v){choose(v);if(source?.kind==='external')open();}};if(pendingSource){const p=pendingSource;pendingSource=null;acceptSelection(p);}window.postMessage({source:'marmalade-sync-page',action:'discover'},location.origin);
 if(window.chrome?.webview?.postMessage){let tries=0;const discover=()=>{if(api!==a||nativeSelected||tries++>=8)return;try{nativePost({action:'discover'});if(tries===2)window.chrome.webview.postMessage({minternetMarmalade:1,action:'discover'});}catch{}setTimeout(discover,700);};discover();}
 const prefix='#internet-video=';if(location.hash.startsWith(prefix)){let value='';try{value=decodeURIComponent(location.hash.slice(prefix.length));history.replaceState(history.state,'',location.pathname+location.search);}catch{}if(parse(value)&&a.state.role==='host'){const yes=window.confirm('Watch this online video in your Marmaladeum room? The video link is shared with room members.');if(yes){choose(value);if(source?.kind==='external')note(unsupportedMessage);}}}}
window.addEventListener('message',e=>{if(e.source!==window||e.origin!==location.origin||!['marmalade-sync-extension','minternet-marmalade'].includes(e.data?.source))return;const d=e.data;
 if(d.source==='minternet-marmalade'&&d.type==='selection-ready'){const selection=nativeSelected;if(selection?.session===d.session&&selection.url===d.url&&selection.protocol===2&&!selection.ready){selection.ready=true;startNativeMirror(selection);}return;}
 if(d.source==='minternet-marmalade'&&(d.type==='mirror-answer'||d.type==='mirror-error')){void nativeMirror?.receive(d);return;}
 if(d.type==='sync-bridge-ready'){window.postMessage({source:'marmalade-sync-page',action:'discover'},location.origin);return;}
 if((d.source==='minternet-marmalade'&&d.type==='selected'||d.type==='sync-selected-source')&&origin(d.url)){acceptSelection(d);return;}if(d.type==='sync-mirror-stop'){if(!nativeAttached){if(source?.kind==='external'){externalAttached=false;extensionSelected=null;}stopMirror();phase('idle');if(source?.kind==='external')note(unsupportedMessage);}return;}if(d.type==='sync-mirror-error'&&!nativeAttached){if(source?.kind==='external'&&externalAttached){phase('failed');note(String(d.error||'Browser capture unavailable')+' · Watch on the original website.');}return;}if(!nativeAttached&&externalAttached&&d.type==='sync-mirror-start'&&source?.kind==='external'&&d.topOrigin===origin(source.url)&&typeof d.token==='string'){const id=d.token;void mirror(()=>navigator.mediaDevices.getUserMedia({audio:{mandatory:{chromeMediaSource:'tab',chromeMediaSourceId:id}},video:{mandatory:{chromeMediaSource:'tab',chromeMediaSourceId:id}}}),true);return;}const p=pending.get(d.id);if(!p||d.source!==p.expected)return;pending.delete(d.id);clearTimeout(p.timer);d.ok?p.resolve(d.result):p.reject(Error(d.error||'Extension unavailable'));});
setInterval(tick,800);window.addEventListener('pagehide',stopMirror);
window.MarmaladeInternet={install,reset,markStopped,clock,packet,receive,renderTransport,playbackIndicator,command,hostCommand,open};
})();