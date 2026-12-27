'use strict';
chrome.runtime.sendMessage({type:'sync-register'},()=>{void chrome.runtime.lastError;});
// The page and content script can initialize in either order.
window.postMessage({source:'marmalade-sync-extension',type:'sync-bridge-ready'},location.origin);
window.addEventListener('message',e=>{
 if(e.source!==window||e.origin!==location.origin||e.data?.source!=='marmalade-sync-page')return;
 if(e.data.action==='discover'){chrome.runtime.sendMessage({type:'sync-discover'},r=>{if(!chrome.runtime.lastError&&r?.url)window.postMessage({source:'marmalade-sync-extension',type:'sync-selected-source',url:r.url,selectionId:r.selectionId},location.origin);});return;}
 if(e.data.action==='ack-selection'){chrome.runtime.sendMessage({type:'sync-ack-selection',selectionId:e.data.selectionId,independent:e.data.independent===true},()=>{void chrome.runtime.lastError;});return;}
 const {id,action,time,rate,expectedUrl}=e.data;if(typeof id!=='string'||id.length>64||!['read','play','pause','seek','rate','detach'].includes(action))return;
 chrome.runtime.sendMessage({type:'sync-command',action,time,rate,expectedUrl},r=>{const err=chrome.runtime.lastError;window.postMessage({source:'marmalade-sync-extension',id,...(err?{ok:false,error:err.message}:r||{ok:false,error:'Extension unavailable'})},location.origin);});
});

chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.id!==chrome.runtime.id||!['sync-mirror-start','sync-mirror-stop','sync-selected-source'].includes(m?.type))return false;
 if(m.type==='sync-mirror-start'&&(typeof m.token!=='string'||m.token.length>4096||typeof m.topOrigin!=='string'))return false;
 window.postMessage({source:'marmalade-sync-extension',type:m.type,token:m.token,topOrigin:m.topOrigin,url:m.url,selectionId:m.selectionId},location.origin);
 reply({ok:true});return false;
});
