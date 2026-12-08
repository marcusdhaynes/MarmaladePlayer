/* Account-specific portable settings. Leave all other Storage keys unchanged. */
(()=>{
 'use strict';
 const keys=new Set(["marmalade:background-theme","marmalade:cosmic-background","marmalade:window-theme","marmalade:reduce-transparency","marmalade:reduce-motion","marmalade:mobile:match-video-aspect","marmalade:fullscreen-orientation","marmalade:guest-quality","marmalade:adaptive-video-brightness:v1","marmalade:skip-interval-seconds","marmalade:control-fade-seconds","marmalade:tap-video-playback","marmalade:volume-increment","marmalade:volume-maximum","marmalade:volume-snap","marmalade:volume-level","marmalade:audio-peak-protection","marmalade:audio-night-mode","marmalade:audio-dialogue","marmalade:audio-normalize","marmalade:personal-audio-delay","marmalade:preferred-audio-language","marmalade:audio-eq-preset","marmalade:audio-eq-bands","marmalade:preferred-subtitle-language","marmalade:stability-mode","marmalade:strict-sync","marmalade:original-file-buffer","marmalade:peer-assist","marmalade:media-library:visible","marmalade:media-library:auto-next","marmalade:media-library:auto-posters","marmalade:media-library:poster-columns","marmalade:media-library:list","marmalade:games:visible:v1","marmalade:mini-player-fade","marmalade:playback-diagnostics","marmalade:remember-last-room","marmalade:auto-update-checks","marmalade:resume-playback","marmalade:guest-rejoin-minutes","marmalade:show-player-status","marmalade:show-player-rotate","marmalade:show-player-fps","marmalade:show-player-buffer","marmalade-subtitle-style-v1"]);
 const marker='marmalade:preference-account:v1',scope='marmalade:account-pref:v1:';
 const uuid=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v||'');
 let store,session;try{store=localStorage;session=sessionStorage;}catch{return;}
 const p=Storage.prototype,get=p.getItem,set=p.setItem,remove=p.removeItem;
 let owner=get.call(session,marker);if(!uuid(owner))owner=null;
 let ready=false,verified=false,frozen=false;
 const keyFor=(id,k)=>scope+id+':'+k;
 const dirtyFor=(id,k)=>scope+id+':dirty:'+k;
 const read=(id,k)=>get.call(store,keyFor(id,k));
 const write=(id,k,v)=>v===null?remove.call(store,keyFor(id,k)):set.call(store,keyFor(id,k),v);
 const dirty=(id,k)=>get.call(store,dirtyFor(id,k))==='1';
 const mark=(id,k)=>set.call(store,dirtyFor(id,k),'1');
 const initial=new Map(owner?[...keys].map(k=>[k,read(owner,k)]):[]);
 p.getItem=function(k){k=String(k);return this===store&&owner&&keys.has(k)?read(owner,k):get.call(this,k);};
 p.setItem=function(k,v){k=String(k);v=String(v);if(this!==store||!owner||!keys.has(k))return set.call(this,k,v);if(frozen)return;if(read(owner,k)===v)return;write(owner,k,v);if(verified)mark(owner,k);};
 p.removeItem=function(k){k=String(k);if(this!==store||!owner||!keys.has(k))return remove.call(this,k);if(frozen)return;write(owner,k,null);if(verified)mark(owner,k);};
 const label=t=>{const n=document.getElementById('settingsSaveState');if(n)n.textContent=t;};
 let desired=owner,reloadPending=false,loading=false,lastAttempt=0;
 function canReload(){const s=window.MarmaladeAddonBridge?.state;return !!s&&!s.source&&!s.connecting&&!s.peer&&!s.guestConn&&!s.broadcasting&&!document.querySelector('dialog[open]');}
 function reloadWhenIdle(){if(reloadPending&&canReload()){reloadPending=false;location.reload();}}
 setInterval(reloadWhenIdle,2000);
 function switchTo(id){desired=id;if(id)set.call(session,marker,id);else remove.call(session,marker);if(owner!==id){frozen=!!owner;reloadPending=true;label('Account settings apply after leaving the current session');reloadWhenIdle();}}
 async function connect(id,rest){
  if(!uuid(id)||loading)return;desired=id;if(owner===id)verified=true;lastAttempt=Date.now();
  const api=window.MarmaladePortablePreferences;if(!api)return;
  loading=true;
  try{
   const rows=await rest('marmalade_account_preferences','user_id=eq.'+encodeURIComponent(id)+'&select=preference_key,preference_value');
   if(desired!==id)return;
   let changed=false;
   for(const row of rows){const k=row.preference_key,v=row.preference_value;if(!keys.has(k)||!api.valid(k,v)||dirty(id,k))continue;if(owner===id&&initial.get(k)===v)continue;if(read(id,k)!==v){write(id,k,v);changed=true;}}
   // One-time adoption of the existing device's portable settings by the first
   // authenticated account only. Never copy one signed-in user's preferences.
   if(!owner&&!rows.length&&!get.call(store,scope+'legacy-adopted')&&![...keys].some(k=>read(id,k)!==null)){
    for(const [k,v] of Object.entries(api.export()))if(keys.has(k)&&api.valid(k,v)){write(id,k,v);mark(id,k);}
    set.call(store,scope+'legacy-adopted',id);
   }
   if(owner!==id){switchTo(id);return;}
   ready=true;label('Saved to Somniel Account');
   if(changed){reloadPending=true;label('Synced settings apply after leaving the current session');reloadWhenIdle();}
  }catch(e){if(desired===id){if(owner!==id)switchTo(id);else ready=false;label('Saved locally · sync unavailable');}throw e;}
  finally{loading=false;}
 }
 let saving=false;
 async function flush(id,rest){
  if(!ready&&owner===id&&desired===id&&!loading&&Date.now()-lastAttempt>=30000)await connect(id,rest);
  if(!ready||frozen||owner!==id||desired!==id||saving||reloadPending)return;
  const api=window.MarmaladePortablePreferences;if(!api)return;
  const snapshot=api.export(),items=[];
  for(const k of keys)if(dirty(id,k)){const v=read(id,k),clean=v===null?null:snapshot[k];if(clean===undefined||!api.valid(k,clean))continue;items.push({user_id:id,preference_key:k,preference_value:clean,raw:v});}
  if(!items.length)return;
  saving=true;
  try{await rest('marmalade_account_preferences','on_conflict=user_id,preference_key','POST',items.map(({raw,...item})=>item),'resolution=merge-duplicates,return=minimal');for(const item of items)if(read(id,item.preference_key)===item.raw)remove.call(store,dirtyFor(id,item.preference_key));if(desired===id)label('Saved to Somniel Account');}
  catch(e){if(desired===id)label('Saved locally · sync pending');throw e;}finally{saving=false;}
 }
 window.MarmaladeAccountPreferences={connect,flush,signOut(){switchTo(null);ready=false;verified=false;},owner:()=>owner,verifiedOwner:()=>verified&&desired===owner&&!frozen?owner:null};
})();
