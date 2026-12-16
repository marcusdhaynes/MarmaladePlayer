'use strict';
chrome.runtime.sendMessage({type:'sync-register'},()=>{void chrome.runtime.lastError;});
window.addEventListener('message',e=>{
 if(e.source!==window||e.origin!==location.origin||e.data?.source!=='marmalade-sync-page')return;
 const {id,action,time,rate,expectedUrl}=e.data;if(typeof id!=='string'||id.length>64||!['read','play','pause','seek','rate','detach'].includes(action))return;
 chrome.runtime.sendMessage({type:'sync-command',action,time,rate,expectedUrl},r=>{const err=chrome.runtime.lastError;window.postMessage({source:'marmalade-sync-extension',id,...(err?{ok:false,error:err.message}:r||{ok:false,error:'Extension unavailable'})},location.origin);});
});
