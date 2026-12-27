'use strict';
const home='https://marmaladeum.com/';
const origin=url=>{try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password?u.origin:'';}catch{return '';}};
const allowed=url=>{try{const u=new URL(url);return (['https://marmaladeum.com','https://www.marmaladeum.com'].includes(u.origin)&&['/','/index.html'].includes(u.pathname))||(u.origin==='https://marcusdhaynes.github.io'&&['/MarmaladePlayer/','/MarmaladePlayer/index.html'].includes(u.pathname));}catch{return false;}};
const popup=sender=>sender.id===chrome.runtime.id&&sender.url===chrome.runtime.getURL('popup.html');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const badge=async(tabId,text)=>{try{await chrome.action?.setBadgeText?.({tabId,text});}catch{}};
const exact=url=>{try{return new URL(url).href;}catch{return '';}};
function safeSource(url){try{const u=new URL(url);return !!origin(url)&&u.href.length<=4096&&![...u.searchParams.keys()].some(k=>/token|signature|credential|password|auth|key/i.test(k));}catch{return false;}}
async function attach(tabId,frameId,mirror){
 const tab=await chrome.tabs.get(tabId);if(!tab.active||tab.incognito||!safeSource(tab.url)||allowed(tab.url))throw Error('Select the original video tab first.');
 const frame=await chrome.webNavigation.getFrame({tabId,frameId});if(!frame||!origin(frame.url))throw Error('Video frame not accessible.');
 if(frameId!==0&&origin(frame.url)!==origin(tab.url)&&!await chrome.permissions.contains({origins:[origin(frame.url)+'/*']}))throw Error('Approve access to this embedded player first.');
 // Reject empty or unrelated frames before activating a room.
 const probe=await chrome.scripting.executeScript({target:{tabId,frameIds:[frameId]},func:()=>{const roots=[document];for(let i=0;i<roots.length&&i<300;i++){const root=roots[i];for(const v of root.querySelectorAll('video,audio')){const r=v.getBoundingClientRect();if(v.readyState>0&&Number.isFinite(v.currentTime)&&(v.tagName==='AUDIO'||r.width>0&&r.height>0))return true;}for(const el of root.querySelectorAll('*'))if(el.shadowRoot)roots.push(el.shadowRoot);}return false;}});
 if(!probe.some(r=>r.result===true))throw Error('No loaded video in this frame. Start the video or choose the embedded player.');
 const state=await chrome.storage.session.get('partyTab');let party;try{party=state.partyTab?await chrome.tabs.get(state.partyTab):null;}catch{}
 if(!party||party.incognito||party.url&&!allowed(party.url)){const tabs=await chrome.tabs.query({});party=tabs.find(t=>allowed(t.url)&&!t.incognito)||await chrome.tabs.create({url:home,active:false});}
 const key='target:'+party.id;const prior=(await chrome.storage.session.get(key))[key];if(prior){await chrome.tabs.sendMessage(party.id,{type:'sync-mirror-stop'}).catch(()=>{});await badge(prior.tabId,'');}
 await chrome.storage.session.set({partyTab:party.id,[key]:{tabId,frameId,topOrigin:origin(tab.url),frameOrigin:origin(frame.url),documentId:frame.documentId||null,selectedUrl:tab.url,pendingSelection:true,selectionId:crypto.randomUUID()}});
 const selected=(await chrome.storage.session.get(key))[key];await chrome.tabs.sendMessage(party.id,{type:'sync-selected-source',url:tab.url,selectionId:selected.selectionId}).catch(()=>{});
 // Wait for the actual room runtime to acknowledge, not merely the content script.
 let accepted=false,independent=false;
 for(let attempt=0;attempt<48;attempt++){
  const current=(await chrome.storage.session.get(key))[key];
  if(current?.selectionId!==selected.selectionId)throw Error('Video selection changed.');
  if(!current.pendingSelection){accepted=true;independent=current.independent===true;break;}
  await chrome.tabs.sendMessage(party.id,{type:'sync-selected-source',url:tab.url,selectionId:selected.selectionId}).catch(()=>{});
  await sleep(250);
 }
 if(!accepted){await chrome.tabs.update(party.id,{active:true}).catch(()=>{});throw Error('Marmaladeum did not acknowledge the video. Reload the room and verify the website is updated.');}
 if(independent){await badge(tabId,'');await chrome.tabs.update(party.id,{active:true}).catch(()=>{});return {ok:true,independent:true};}
 await badge(tabId,'SYNC');
 if(mirror){try{
  if(!chrome.tabCapture?.getMediaStreamId)throw Error('Local mirroring is unavailable in this browser.');
  const consumer=await chrome.tabs.get(party.id);if(!allowed(consumer.url))throw Error('Open the Sync Party page first.');
  const token=await chrome.tabCapture.getMediaStreamId({targetTabId:tabId,consumerTabId:party.id});
  const response=await chrome.tabs.sendMessage(party.id,{type:'sync-mirror-start',token,topOrigin:origin(tab.url)});
  if(!response?.ok)throw Error('Sync Party page did not accept the mirror request.');
  await chrome.tabs.update(party.id,{active:true}).catch(()=>{});return {ok:true,mirrorRequested:true};
 }catch(e){await chrome.tabs.update(party.id,{active:true}).catch(()=>{});return {ok:true,mirrorError:String(e.message||e).slice(0,200)};}}
 await chrome.tabs.update(party.id,{active:true}).catch(()=>{});return {ok:true};
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(popup(s)&&m?.type==='sync-attach'&&Number.isInteger(m.tabId)&&Number.isInteger(m.frameId)&&m.frameId>=0){attach(m.tabId,m.frameId,m.mirror===true).then(reply,e=>reply({ok:false,error:e.message}));return true;}
 if(s.tab?.id&&allowed(s.url)&&m?.type==='sync-register'){chrome.storage.session.set({partyTab:s.tab.id}).then(()=>reply({ok:true}),()=>reply({ok:false}));return true;}
 if(s.tab?.id&&allowed(s.url)&&m?.type==='sync-discover'){const key='target:'+s.tab.id;chrome.storage.session.get(key).then(async data=>{const t=data[key];if(t?.pendingSelection){reply({ok:true,url:t.selectedUrl,selectionId:t.selectionId});}else reply({ok:true});},()=>reply({ok:false}));return true;}
 if(s.tab?.id&&allowed(s.url)&&m?.type==='sync-ack-selection'){const key='target:'+s.tab.id;chrome.storage.session.get(key).then(async data=>{const t=data[key];if(t?.selectionId===m.selectionId)await chrome.storage.session.set({[key]:{...t,pendingSelection:false,independent:m.independent===true}});reply({ok:true});},()=>reply({ok:false}));return true;}
 if(!s.tab?.id||!allowed(s.url)||m?.type!=='sync-command'||!['read','play','pause','seek','rate','detach'].includes(m.action)||m.action==='seek'&&(!Number.isFinite(m.time)||m.time<0||m.time>1e8)||m.action==='rate'&&(!Number.isFinite(m.rate)||m.rate<.25||m.rate>4))return false;
 (async()=>{try{
 const key='target:'+s.tab.id;const target=(await chrome.storage.session.get(key))[key];if(m.action==='detach'){if(target&&exact(m.expectedUrl)!==exact(target.selectedUrl)){reply({ok:false,error:'Stale detach ignored'});return;}await chrome.storage.session.remove(key);await chrome.tabs.sendMessage(s.tab.id,{type:'sync-mirror-stop'}).catch(()=>{});if(target)await badge(target.tabId,'');reply({ok:true,result:true});return;}
 if(!target)throw Error('Connect the original video tab using the extension.');
 const tab=await chrome.tabs.get(target.tabId), frame=await chrome.webNavigation.getFrame({tabId:target.tabId,frameId:target.frameId});
 if(!safeSource(m.expectedUrl)||exact(m.expectedUrl)!==exact(target.selectedUrl)||exact(tab.url)!==exact(target.selectedUrl)||!frame||origin(frame.url)!==target.frameOrigin||target.documentId&&frame.documentId!==target.documentId)throw Error('Video page changed or is not the selected source. Reconnect the correct tab.');
 const [r]=await chrome.scripting.executeScript({target:{tabId:target.tabId,frameIds:[target.frameId]},func:async(action,time,rate)=>{
 const roots=[document],items=[];for(let i=0;i<roots.length&&i<300;i++){const root=roots[i];items.push(...root.querySelectorAll('video,audio'));for(const el of root.querySelectorAll('*'))if(el.shadowRoot)roots.push(el.shadowRoot);}
 const candidates=items.filter(v=>Number.isFinite(v.currentTime)&&v.readyState>0).map(v=>{const r=v.getBoundingClientRect(),style=getComputedStyle(v),visible=r.width>0&&r.height>0&&style.visibility!=='hidden'&&style.display!=='none';return {v,score:v.tagName==='VIDEO'&&visible?r.width*r.height*(v.paused?1:1.1)+1000000:v.tagName==='AUDIO'?(v.paused?1:2):0};}).filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
 const video=candidates[0]?.v;if(!video)throw Error('No accessible, loaded media in the chosen frame.');
 // Only visible, ordinary provider ad markers; never skip or alter advertisements.
 const ad=[...document.querySelectorAll('.ad-showing,.ad-interrupting,[data-ad-playing="true"],[data-ad-state="playing"]')].some(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(el).visibility!=='hidden';});
 if(!ad){if(action==='play')await video.play();if(action==='pause')video.pause();if(action==='seek'){if(!Number.isFinite(video.duration)&&video.seekable.length===0)throw Error('This live player is not seekable.');video.currentTime=time;}if(action==='rate')video.playbackRate=rate;}
 return {time:video.currentTime,playing:!video.paused&&!video.ended,buffering:!video.paused&&video.readyState<3,seeking:video.seeking,ad,duration:Number.isFinite(video.duration)?video.duration:null,rate:video.playbackRate};
 },args:[m.action,m.time??0,m.rate??1]});if(!r?.result)throw Error('Video frame not accessible. Reconnect it.');reply({ok:true,result:r.result});
 }catch(e){reply({ok:false,error:String(e.message||e).slice(0,200)});}})();return true;
});
chrome.tabs.onRemoved.addListener(async id=>{const data=await chrome.storage.session.get(null);for(const [key,value] of Object.entries(data))if(key==='target:'+id||key.startsWith('target:')&&value?.tabId===id){await chrome.storage.session.remove(key);if(value?.tabId!==id)await badge(value.tabId,'');}if(data.partyTab===id)await chrome.storage.session.remove('partyTab');});

// Capture must never continue after the selected document navigates away.
chrome.webNavigation.onCommitted.addListener(async event=>{const data=await chrome.storage.session.get(null);for(const [key,target] of Object.entries(data)){if(!key.startsWith('target:')||target?.tabId!==event.tabId||!(event.frameId===0||event.frameId===target.frameId))continue;await chrome.storage.session.remove(key);const id=Number(key.slice(7));await chrome.tabs.sendMessage(id,{type:'sync-mirror-stop'}).catch(()=>{});await badge(event.tabId,'');}});
