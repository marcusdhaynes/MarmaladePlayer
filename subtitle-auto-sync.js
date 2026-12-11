/* Opt-in timing engine. No original cue, manual offset, or track choice is
 * changed by automatic matching. Only a verified ephemeral rendering map. */
(()=>{
'use strict';
const bridge=window.MarmaladeAddonBridge,engine=window.MarmaladeSubtitleIntelligence;
if(!bridge||!engine)return;
const {state,media}=bridge,key='marmalade:automatic-subtitle-matching:v1';
let enabled=false;try{enabled=localStorage.getItem(key)==='true';}catch{}
let result=null,epoch=0,active=null,attempted=null,message='',timer=0,localWorker=null,localCache=null,remote=null;
const roomKey=()=>bridge.subtitleMediaKey?.()||'';
const notify=msg=>{message=msg;window.dispatchEvent(new Event('marmalade:auto-subtitle-sync'));};
function refresh(){state.subtitleAlignmentRevision=(state.subtitleAlignmentRevision||0)+1;window.MarmaladeSubtitleRefresh?.();}
function cancel(){
 const previous=active;epoch++;active=null;attempted=null;clearTimeout(timer);timer=0;
 if(previous)localWorker?.clients.delete(previous);
 if(remote){try{remote.conn.send({type:'subtitle-evidence-cancel',id:remote.id,key:remote.key});}catch{}remote.finish(null);}
 if(localWorker&&!localWorker.clients.size){localWorker.stop();localWorker=null;}
 result=null;state.subtitleAlignedCues=null;refresh();
}
function setEnabled(value){
 enabled=!!value;try{localStorage.setItem(key,String(enabled));}catch{}
 cancel();notify(enabled?'On · Checking dialogue evidence…':'Off · Original timestamps and manual Sync settings.');
 if(enabled)schedule();
}
function manualChanged(){if(enabled)setEnabled(false);}
function validEvidence(v,duration){
 if(!v||!Array.isArray(v.speech)||!Array.isArray(v.coverage)||v.speech.length<25||v.speech.length>15000||v.coverage.length<4||v.coverage.length>8)return false;
 const valid=c=>Number.isFinite(c?.start)&&Number.isFinite(c?.end)&&c.start>=0&&c.end>c.start&&c.end<=duration+2;
 if(!v.coverage.every(valid)||!v.speech.every(c=>valid(c)&&v.coverage.some(w=>c.start>=w.start-.1&&c.end<=w.end+.1)))return false;
 const sorted=v.coverage.slice().sort((a,b)=>a.start-b.start);
 return sorted.every((w,i)=>!i||w.start>=sorted[i-1].end-.1);
}
function localFile(){const f=bridge.subtitleHostFile?.();return f instanceof Blob?f:null;}
function duration(){return Number(state.role==='guest'&&!state.localVerified?state.sharedDuration:media.duration);}
function trackIdentity(){
 const tracks=Array.from(media.audioTracks||[]);
 return {trackIndex:tracks.findIndex(t=>t.enabled),trackCount:tracks.length};
}
function requestLocal(file,d,client){
 const identity=trackIdentity(),track=identity.trackIndex+'/'+identity.trackCount;
 if(localCache?.file===file&&localCache.track===track)return Promise.resolve(localCache.value);
 if(localWorker&&(localWorker.file!==file||localWorker.track!==track)){localWorker.stop();localWorker=null;}
 if(!localWorker){
  let resolve;const promise=new Promise(r=>resolve=r),clients=new Set();
  let worker,timeout;
  const job={file,track,clients,promise,stop:()=>finish(null)};
  function finish(value){
   clearTimeout(timeout);worker?.terminate();
   if(localWorker===job)localWorker=null;
   if(value)localCache={file,track,value};
   resolve(value);
  }
  localWorker=job;
  try{
   worker=new Worker('./subtitle-speech-worker.js?v=20261211',{type:'module'});
   timeout=setTimeout(()=>finish(null),180000);
   worker.onerror=()=>finish(null);
   worker.onmessage=({data})=>{
    if(data.type==='progress'&&enabled&&active)notify('On · Analyzing movie audio '+data.completed+'/'+data.total+'…');
    if(data.type==='result')finish(validEvidence(data,d)?{speech:data.speech,coverage:data.coverage}:null);
    else if(data.type==='error')finish(null);
   };
   worker.postMessage({file,duration:d,...identity});
  }catch{finish(null);}
  job.clients.add(client);return promise.finally(()=>job.clients.delete(client));
 }
 const job=localWorker;job.clients.add(client);return job.promise.finally(()=>job.clients.delete(client));
}
const hostJobs=new Map(),hostRate=new WeakMap();
async function hostMessage(conn,data,send){
 const k=bridge.subtitleHostMedia?.(),id=data.id;
 if(state.role!=='host'||!conn?.open||!k||data.key!==k||typeof id!=='string'||id.length>100)return;
 if(data.type==='subtitle-evidence-cancel'){
  const h=hostJobs.get(conn);if(h?.id===id){hostJobs.delete(conn);localWorker?.clients.delete(h);if(localWorker&&!localWorker.clients.size){localWorker.stop();localWorker=null;}}return;
 }
 if(hostJobs.has(conn)||Date.now()-(hostRate.get(conn)||0)<10000)return;
 hostRate.set(conn,Date.now());
 const h={id,key:k};hostJobs.set(conn,h);
 const reply=value=>{if(hostJobs.get(conn)===h&&conn.open&&bridge.subtitleHostMedia()===k)send(conn,{type:'subtitle-evidence-response',id,key:k,...value});};
 try{
  const file=localFile(),d=duration();
  const value=file&&Number.isFinite(d)?await requestLocal(file,d,h):null;
  if(!value){reply({empty:true});return;}
  const raw=JSON.stringify(value),size=12000,total=Math.ceil(raw.length/size);
  if(total>100){reply({empty:true});return;}
  for(let i=0;i<total;i++){
   if(hostJobs.get(conn)!==h||!conn.open)return;
   const until=Date.now()+3000;
   while((conn.dataChannel?.bufferedAmount||0)>96000&&Date.now()<until)await new Promise(r=>setTimeout(r,40));
   if((conn.dataChannel?.bufferedAmount||0)>96000)return;
   reply({i,total,part:raw.slice(i*size,(i+1)*size)});
  }
 }finally{if(hostJobs.get(conn)===h)hostJobs.delete(conn);}
}
function requestRemote(k,d){
 const conn=state.guestConn;if(!conn?.open)return Promise.resolve(null);
 const id=crypto.randomUUID?.()||String(Date.now())+'-'+Math.random();
 return new Promise(resolve=>{
  const finish=value=>{clearTimeout(timeout);if(remote?.id===id)remote=null;resolve(value);};
  const timeout=setTimeout(()=>finish(null),190000);
  remote={conn,id,key:k,d,finish,parts:[],size:0,count:0};
  try{conn.send({type:'subtitle-evidence-request',id,key:k});}catch{finish(null);}
 });
}
function guestMessage(data){
 const p=remote;if(!enabled||!p||data.id!==p.id||data.key!==p.key)return;
 if(data.empty){p.finish(null);return;}
 if(!Number.isInteger(data.total)||data.total<1||data.total>100||!Number.isInteger(data.i)||data.i<0||data.i>=data.total||typeof data.part!=='string'||data.part.length>12000||p.total&&p.total!==data.total){p.finish(null);return;}
 p.total=data.total;if(p.parts[data.i]!==undefined)return;
 p.parts[data.i]=data.part;p.count++;p.size+=data.part.length;
 if(p.size>1200000){p.finish(null);return;}
 if(p.count===p.total)try{const value=JSON.parse(p.parts.join(''));p.finish(validEvidence(value,p.d)?value:null);}catch{p.finish(null);}
}
function schedule(){
 if(!enabled||!state.subtitlesEnabled||!state.subtitles?.length||active||attempted===state.subtitles)return;
 // Authored embedded cues are the exact movie's timestamps. No correction.
 if(/^(?:player-track:|mkv-track:|shared-embedded:)/.test(state.subtitleIdentity||'')){attempted=state.subtitles;notify('On · Embedded timing already authoritative.');return;}
 if(Number(state.subtitleOffsetSeconds||0)!==0||Number(state.subtitleTimingScale||1)!==1){attempted=state.subtitles;notify('On · Saved manual timing retained. Reset manual timing and enable matching again to analyze.');return;}
 const k=roomKey(),d=duration();if(!k||!Number.isFinite(d)||d<=0)return;
 const remoteKey=state.remoteFingerprint?'hash:'+state.remoteFingerprint:state.hostedUrl?'hosted:'+state.hostedUrl:'';
 if(state.role==='guest'&&!localFile()&&(!remoteKey||!state.guestConn?.open))return;
 const source=state.subtitles,token=epoch,identity=state.subtitleIdentity;
 const guard=()=>enabled&&epoch===token&&state.subtitlesEnabled&&state.subtitles===source&&state.subtitleIdentity===identity&&roomKey()===k;
 attempted=source;const job={source,k};active=job;
 notify('On · Checking dialogue evidence…');
 void (async()=>{
  let fit=null;
  const refs=bridge.subtitleNativeReference?.()||[];
  for(const ref of refs){
   if(!guard())return;
   if(ref.cues?.length&&(!state.subtitleLanguage||engine.match(ref.language,state.subtitleLanguage)))fit=engine.verifiedReference(source,ref.cues);
   if(fit)break;
  }
  if(!fit){
   const file=localFile();
   notify('On · Analyzing movie speech…');
   const evidence=file?await requestLocal(file,d,job):state.role==='guest'?await requestRemote(remoteKey,d):null;
   if(!guard())return;
   if(evidence)fit=engine.verifiedSpeech(source,evidence.speech,evidence.coverage);
  }
  if(!guard())return;
  if(!fit){notify('On · No reliable correction found. Original timing retained.');return;}
  if(fit.cues.some(c=>c.end>d+Math.max(5,d*.01))){notify('On · Correction exceeds movie duration; original timing retained.');return;}
  result={...fit,source};refresh();
  notify('On · '+fit.method+' · '+(fit.offset>=0?'+':'')+fit.offset.toFixed(2)+' s · '+(fit.scale*100).toFixed(3)+'%');
 })().catch(()=>{if(guard())notify('On · Matching unavailable. Original timing retained.');}).finally(()=>{if(active===job)active=null;});
}
function reset(){cancel();if(enabled){notify('On · Waiting for current subtitles…');timer=setTimeout(schedule,500);}}
window.MarmaladeAutoSubtitleSync={enabled:()=>enabled,status:()=>message||'Off · Original timestamps and manual Sync settings.',setEnabled,manualChanged,cues:source=>engine.selectedCues(enabled,source,result),hostMessage,guestMessage};
for(const event of ['marmalade:subtitles-loaded','marmalade:subtitles-changed','marmalade:media-cleared','marmalade:video-selected'])window.addEventListener(event,reset);
for(const event of ['loadedmetadata','durationchange'])media.addEventListener(event,()=>{if(enabled)schedule();});
media.audioTracks?.addEventListener?.('change',()=>{localCache=null;reset();});
setInterval(()=>{if(enabled)schedule();for(const [conn,h] of hostJobs)if(!conn.open||h.key!==bridge.subtitleHostMedia?.()){hostJobs.delete(conn);localWorker?.clients.delete(h);}if(localWorker&&!localWorker.clients.size){localWorker.stop();localWorker=null;}},2000);
if(enabled)notify('On · Waiting for current subtitles…');
})();