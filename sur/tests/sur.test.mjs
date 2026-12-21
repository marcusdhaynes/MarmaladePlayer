import {test} from 'node:test';import assert from 'node:assert';
import crypto from 'node:crypto';import http from 'node:http';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import zlib from 'node:zlib';
import {buildManifest,sign,verify,validate,canonical,sha256,PINNED_B64} from '../shared/sur.mjs';
import {SurEngine} from '../shared/engine.mjs';
const {privateKey,publicKey}=crypto.generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const pubB64=publicKey.export({type:'spki',format:'der'}).toString('base64');
const TRUST={'throwaway-1':pubB64};
function bundle(base,build,app,extra={}){const files=[
 {path:'index.html',data:Buffer.from('<html><script src=app.js></script>'+'x'.repeat(500)+'</html>')},
 {path:'app.js',data:Buffer.from(app)},
 {path:'styles.css',data:Buffer.from('body{color:red}'.repeat(200))},
 ...Object.entries(extra).map(([p,d])=>({path:p,data:Buffer.from(d)}))];
 const{manifest,objects}=buildManifest({appId:'marmaladeum',files,version:'1.0.'+build,buildNumber:build,
  createdAt:'2026-12-21T00:00:00Z',blobBaseUrl:base+'objects/'});
 return{manifest:sign(manifest,privateKey,'throwaway-1'),objects}}
async function serve(){let cur=null,bytesOut=0,reqs=0;
 const srv=http.createServer((req,res)=>{reqs++;
  const send=(buf,type)=>{const gz=zlib.gzipSync(buf);bytesOut+=gz.length;
   res.writeHead(200,{'content-type':type,'content-encoding':'gzip',etag:'"'+sha256(buf).slice(0,16)+'"'});res.end(gz)};
  if(req.url==='/sur/stable.json'){const buf=Buffer.from(JSON.stringify(cur.manifest));
   if(req.headers['if-none-match']==='"'+sha256(buf).slice(0,16)+'"'){res.writeHead(304);return res.end()}
   return send(buf,'application/json')}
  const s=req.url.split('/').pop();const d=cur.objects.get(s);
  if(!d){res.writeHead(404);return res.end()} send(d,'application/octet-stream')});
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${srv.address().port}/sur/`;
 return{srv,base,set:c=>cur=c,stats:()=>({bytesOut,reqs}),reset:()=>{bytesOut=0;reqs=0}}}
const mk=(base,extra={})=>new SurEngine({root:fs.mkdtempSync(path.join(os.tmpdir(),'sur-')),
 manifestUrl:base+'stable.json',trusted:TRUST,allowLoopback:true,...extra});

test('canonical+validate+DER',()=>{assert.equal(canonical({b:1,a:'é'}),'{"a":"é","b":1}');
 assert.throws(()=>canonical(1.5));assert.throws(()=>canonical('\ud800'));
 assert.equal(Buffer.from(PINNED_B64,'base64').length,91)});
test('full lifecycle: install, 304, delta, tamper, rollback, backoff',async()=>{
 const s=await serve();const v1=bundle(s.base,1,'console.log(1)'.repeat(300));s.set(v1);
 const e=mk(s.base);
 let r=await e.check({force:true});assert.equal(r.status,'staged');assert.equal(r.filesDownloaded,3);
 assert.equal(e.boot().provisional,true);assert.equal(e.healthOk().status,'activated');
 console.log('first install wire(gz,server)=',s.stats().bytesOut,'raw manifest=',JSON.stringify(v1.manifest).length);
 // throttled: zero network
 s.reset();assert.equal((await e.check()).status,'throttled');assert.equal(s.stats().reqs,0);
 // 304
 r=await e.check({force:true});assert.equal(r.status,'not-modified');assert.equal(s.stats().bytesOut,0);
 console.log('304 body bytes=0 reqs=',s.stats().reqs);
 // one-file delta
 const v2=bundle(s.base,2,'console.log(2)'.repeat(300));s.set(v2);s.reset();
 r=await e.check({force:true});assert.equal(r.status,'staged');assert.equal(r.filesDownloaded,1);
 console.log('delta: files=1 rawDelta=',r.delta,'wireGzTotal=',s.stats().bytesOut);
 e.boot();e.healthOk();assert.equal(e.state.buildNumber,2);
 // tampered manifest rejected, current untouched
 const v3=bundle(s.base,3,'evil'.repeat(300));v3.manifest.files[0].sizeBytes+=1;v3.manifest.totalSizeBytes+=1;
 s.set(v3);r=await e.check({force:true});assert.equal(r.reason,'bad-signature');assert.equal(e.state.buildNumber,2);
 // persisted backoff blocks non-force, survives new engine on same root
 const e2=new SurEngine({root:e.root,manifestUrl:s.base+'stable.json',trusted:TRUST,allowLoopback:true});
 e2.state.lastCheck=0;e2.save();assert.equal((await e2.check()).status,'backoff');
 // corrupt object rejected
 const v4=bundle(s.base,4,'console.log(4)'.repeat(300));
 const k=[...v4.objects.keys()].find(x=>v4.manifest.files.find(f=>f.sha256===x&&f.path==='app.js'));
 v4.objects.set(k,Buffer.from('X'.repeat(v4.objects.get(k).length)));s.set(v4);
 r=await e.check({force:true});assert.equal(r.reason,'corrupt-object');assert.equal(e.state.buildNumber,2);
 // bad-health rollback + quarantine
 const v5=bundle(s.base,5,'console.log(5)'.repeat(300));s.set(v5);
 r=await e.check({force:true});assert.equal(r.status,'staged');
 const b=e.boot();assert.equal(b.provisional,true);assert.equal(b.healthTimeoutMs,8000);
 const rb=e.rollback();assert.equal(rb.releaseId,v2.manifest.releaseId);
 assert.ok(e.state.quarantine.includes(v5.manifest.releaseId));
 // crash (second provisional boot without health) also rolls back
 const v6=bundle(s.base,6,'console.log(6)'.repeat(300));s.set(v6);
 await e.check({force:true});e.boot();const b2=e.boot();assert.equal(b2.why,'crash-or-timeout');
 // downgrade floor
 s.set(v2);r=await e.check({force:true});assert.match(r.status,/current|gated/);
 s.srv.close()});
test('bundled stamp: no redownload of factory release',async()=>{
 const s=await serve();const v1=bundle(s.base,1,'a'.repeat(1000));s.set(v1);
 const e=mk(s.base,{bundledReleaseId:v1.manifest.releaseId,bundledBuild:1});
 const r=await e.check({force:true});assert.equal(r.status,'current');s.srv.close()});
test('schema1/unknown/unsafe rejected',()=>{const{manifest}=buildManifest({appId:'marmaladeum',
 files:[{path:'index.html',data:Buffer.from('x')}],version:'1.0.0',buildNumber:1,
 createdAt:'2026-12-21T00:00:00Z',blobBaseUrl:'https://x/objects/'});
 const m=sign(manifest,privateKey,'throwaway-1');
 assert.ok(validate(m).ok);
 assert.ok(!validate({...m,schemaVersion:1}).ok);
 assert.ok(!validate({...m,evil:1}).ok);
 assert.ok(!validate({...m,files:[{...m.files[0],path:'../x'}]}).ok)});
