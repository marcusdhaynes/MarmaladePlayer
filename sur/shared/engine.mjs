// Reference SUR update engine — the normative behaviour every container mirrors.
// Node implementation used for local proof; containers implement same state machine
// natively (Android Java / Rust / Swift / SW) because crypto+fs differ per platform.
// Zero background work: caller invokes check() on launch/resume only.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import {validate,verify,gates,sha256} from './sur.mjs';
const THROTTLE=6*3600e3, METERED_MAX=2*1024*1024, HARD_MAX=25*1024*1024;
export class SurEngine{
 constructor({root,manifestUrl,trusted,bundledReleaseId=null,bundledBuild=0,allowLoopback=false,now=()=>Date.now(),fetchFn=fetch}){
  Object.assign(this,{root,manifestUrl,trusted,bundledReleaseId,allowLoopback,now,fetchFn});
  fs.mkdirSync(path.join(root,'objects'),{recursive:true}); fs.mkdirSync(path.join(root,'slots'),{recursive:true});
  this.statePath=path.join(root,'state.json');
  this.state=fs.existsSync(this.statePath)?JSON.parse(fs.readFileSync(this.statePath,'utf8'))
   :{current:bundledReleaseId,previous:null,provisional:null,buildNumber:bundledBuild,
     installId:crypto.randomUUID(),etag:null,lastCheck:0,backoffUntil:0,failures:0,quarantine:[]};
  this.save()}
 save(){const t=this.statePath+'.tmp';fs.writeFileSync(t,JSON.stringify(this.state));const fd=fs.openSync(t,'r');fs.fsyncSync(fd);fs.closeSync(fd);fs.renameSync(t,this.statePath)}
 async check({metered=false,force=false}={}){
  const now=this.now();
  if(!force&&now-this.state.lastCheck<THROTTLE)return{status:'throttled',bytes:0};
  if(!force&&now<this.state.backoffUntil)return{status:'backoff',bytes:0,until:this.state.backoffUntil};
  let res; try{res=await this.fetchFn(this.manifestUrl,{headers:this.state.etag?{'If-None-Match':this.state.etag}:{}})}
  catch(e){return this.fail('network:'+e.message)}
  if(res.status===304){this.state.lastCheck=now;this.state.failures=0;this.save();return{status:'not-modified',bytes:0}}
  if(!res.ok)return this.fail('http-'+res.status);
  const raw=Buffer.from(await res.arrayBuffer()); let m;
  try{m=JSON.parse(raw)}catch{return this.fail('bad-json')}
  const v=validate(m,{allowLoopback:this.allowLoopback,rawBytes:raw.length});
  if(!v.ok)return this.fail('invalid:'+v.errors.join(';'));
  if(!verify(m,this.trusted))return this.fail('bad-signature'); // signature before trust, always
  const g=gates(m,{installId:this.state.installId,floorBuild:this.state.buildNumber,now});
  if(g){this.state.lastCheck=now;this.save();return{status:'gated:'+g,bytes:raw.length}}
  if(m.releaseId===this.state.current||m.releaseId===this.bundledReleaseId&&!this.state.provisional&&m.buildNumber<=this.state.buildNumber){
    this.state.etag=res.headers.get('etag');this.state.lastCheck=now;this.save();return{status:'current',bytes:raw.length}}
  if(this.state.quarantine.includes(m.releaseId))return{status:'quarantined',bytes:raw.length};
  const missing=m.files.filter(f=>!fs.existsSync(path.join(this.root,'objects',f.sha256)));
  const delta=missing.reduce((a,f)=>a+f.sizeBytes,0);
  if(delta>HARD_MAX)return{status:'too-large-never-silent',bytes:raw.length,delta};
  if(metered&&delta>METERED_MAX)return{status:'deferred-metered',bytes:raw.length,delta};
  let wire=raw.length;
  for(const f of missing){const r=await this.fetchFn(m.blobBaseUrl+f.sha256);
   if(!r.ok)return this.fail('blob-http-'+r.status);
   const data=Buffer.from(await r.arrayBuffer()); wire+=data.length;
   if(data.length!==f.sizeBytes||sha256(data)!==f.sha256)return this.fail('corrupt-object'); // whole release rejected, current untouched
   fs.writeFileSync(path.join(this.root,'objects',f.sha256),data)}
  // Stage slot, .complete last, then atomic state rename
  const slot=path.join(this.root,'slots',m.releaseId); fs.mkdirSync(slot,{recursive:true});
  for(const f of m.files){const dst=path.join(slot,f.path);
   if(!dst.startsWith(slot+path.sep))return this.fail('path-escape');
   fs.mkdirSync(path.dirname(dst),{recursive:true});
   fs.copyFileSync(path.join(this.root,'objects',f.sha256),dst)}
  fs.writeFileSync(path.join(slot,'manifest.json'),raw);
  fs.writeFileSync(path.join(slot,'.complete'),'');
  this.state.previous=this.state.current; this.state.provisional=m.releaseId;
  this.state.pendingBuild=m.buildNumber; this.state.pendingHealth=m.health;
  this.state.etag=res.headers.get('etag'); this.state.lastCheck=now; this.state.failures=0; this.save();
  return{status:'staged',releaseId:m.releaseId,bytes:wire,delta,filesDownloaded:missing.length}}
 fail(reason){this.state.failures++; // persisted exponential backoff 1m..6h, survives relaunch
  this.state.backoffUntil=this.now()+Math.min(6*3600e3,60e3*2**(this.state.failures-1)); this.save();
  return{status:'error',reason,backoffUntil:this.state.backoffUntil}}
 boot(){ // returns release to serve; provisional gets exactly one boot until health passes
  if(this.state.provisional){if(this.state.provisionalBooted)return this.rollback('crash-or-timeout');
   this.state.provisionalBooted=true;this.save();return{releaseId:this.state.provisional,provisional:true,
     healthTimeoutMs:this.state.pendingHealth?.timeoutMs??8000}}
  return{releaseId:this.state.current,provisional:false}}
 healthOk(){if(!this.state.provisional)return{status:'noop'};
  this.state.current=this.state.provisional;this.state.buildNumber=this.state.pendingBuild;
  this.state.provisional=null;this.state.provisionalBooted=false;this.save();return{status:'activated',releaseId:this.state.current}}
 rollback(why='health-failed'){const bad=this.state.provisional;
  if(bad&&!this.state.quarantine.includes(bad))this.state.quarantine.push(bad);
  this.state.provisional=null;this.state.provisionalBooted=false;this.state.etag=null;this.save();
  return{releaseId:this.state.current,rolledBack:bad,why}}
}
export {THROTTLE,METERED_MAX,HARD_MAX};
