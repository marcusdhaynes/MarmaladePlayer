'use strict';
const home='https://marmaladeum.com/sync-party.html';
const allowed=url=>{try{const u=new URL(url);return (['https://marmaladeum.com','https://www.marmaladeum.com'].includes(u.origin)&&u.pathname==='/sync-party.html')||(u.origin==='https://marcusdhaynes.github.io'&&u.pathname==='/MarmaladePlayer/sync-party.html');}catch{return false;}};
chrome.action.onClicked.addListener(async tab=>{if(!tab.id||allowed(tab.url)||!/^https:\/\//.test(tab.url||''))return;try{
 const stored=await chrome.storage.session.get('partyTab');let party;try{party=stored.partyTab?await chrome.tabs.get(stored.partyTab):null;}catch{}if(!party||(party.url&&!allowed(party.url)))party=await chrome.tabs.create({url:home,active:false});
 await chrome.storage.session.set({partyTab:party.id,['target:'+party.id]:tab.id});
 await chrome.action.setBadgeText({tabId:tab.id,text:'SYNC'});
}catch(e){console.warn('Could not attach video tab',e);}});
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.tab?.id&&allowed(s.url)&&m?.type==='sync-register'){chrome.storage.session.set({partyTab:s.tab.id}).then(()=>reply({ok:true}),()=>reply({ok:false}));return true;}
 if(!s.tab?.id||!allowed(s.url)||m?.type!=='sync-command'||!['read','play','pause','seek'].includes(m.action)||m.action==='seek'&&(!Number.isFinite(m.time)||m.time<0||m.time>1e8))return false;
 (async()=>{try{
 const key='target:'+s.tab.id;const v=await chrome.storage.session.get(key);if(!v[key])throw Error('Click the extension on the original video tab first.');
 const [r]=await chrome.scripting.executeScript({target:{tabId:v[key]},func:async(action,time)=>{
 const videos=[...document.querySelectorAll('video')].filter(v=>v.getBoundingClientRect().width>0&&v.getBoundingClientRect().height>0&&Number.isFinite(v.currentTime)).sort((a,b)=>{const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return y.width*y.height-x.width*x.height;});
 const video=videos[0];if(!video)throw Error('No accessible video in this tab.');if(action==='play')await video.play();if(action==='pause')video.pause();if(action==='seek')video.currentTime=time;return {time:video.currentTime,playing:!video.paused&&!video.ended&&video.readyState>=3,rate:video.playbackRate};
 },args:[m.action,m.time??0]});if(!r?.result)throw Error('Video tab not accessible. Reconnect it.');reply({ok:true,result:r.result});
 }catch(e){reply({ok:false,error:String(e.message||e).slice(0,200)});}})();return true;
});
chrome.tabs.onRemoved.addListener(id=>{void chrome.storage.session.remove('target:'+id);});
