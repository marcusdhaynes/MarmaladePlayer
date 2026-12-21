#!/usr/bin/env node
// ONE schema-2 bundle, all containers. Src = sur/dist/interface (prepare.sh output).
import fs from 'node:fs';import path from 'node:path';import zlib from 'node:zlib';
import {buildManifest,validate} from '../shared/sur.mjs';
import {signFromEnv} from './sign.mjs';
const a={};for(let i=2;i<process.argv.length;i+=2)a[process.argv[i].replace(/^--/,'')]=process.argv[i+1];
const BAD=/(^|\/)\.env|\.map$|\.pem$|\.p12$|\.keystore$|sw\.js$/;
const SECRET=/(AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{20,}|BEGIN [A-Z ]*PRIVATE KEY|GEMINI_API_KEY\s*[:=]\s*["'][^"']+)/;
function walk(d,base=''){let o=[];for(const e of fs.readdirSync(d,{withFileTypes:true})){const r=base?base+'/'+e.name:e.name;
 if(e.isDirectory())o.push(...walk(path.join(d,e.name),r));else o.push(r)}return o}
let paths=walk(a.src).filter(p=>!BAD.test(p));
if(!paths.includes('index.html'))throw Error('no index.html in interface');
const files=paths.map(p=>({path:p,kind:'interface',data:fs.readFileSync(path.join(a.src,p))}));
for(const f of files) if(f.data.length<5e6 && SECRET.test(f.data.toString('latin1'))) throw Error('SECRET-SHAPED content in '+f.path+' - refusing to bundle');
const {manifest,objects}=buildManifest({appId:'marmaladeum',files,version:a.version,buildNumber:+a.build,
 createdAt:a.created,blobBaseUrl:a['blob-base'],entrypoint:'index.html',
 health:{timeoutMs:8000,requiredChecks:['booted','first-render']}});
fs.mkdirSync(path.join(a.out,'objects'),{recursive:true});
for(const[s,d]of objects)fs.writeFileSync(path.join(a.out,'objects',s),d);
fs.writeFileSync(path.join(a.out,'bundled-release.json'),JSON.stringify({releaseId:manifest.releaseId,buildNumber:manifest.buildNumber},null,2));
const prev=a.previous&&fs.existsSync(a.previous)?JSON.parse(fs.readFileSync(a.previous,'utf8')):null;
const signed=signFromEnv(manifest,prev);
if(signed){const v=validate(signed);if(!v.ok)throw Error(v.errors.join(';'));
 fs.writeFileSync(path.join(a.out,'stable.json'),JSON.stringify(signed));console.log('signed',manifest.releaseId)}
else{fs.writeFileSync(path.join(a.out,'stable.unsigned.json'),JSON.stringify(manifest,null,2));
 console.log('UNSIGNED (no SUR_PRIVATE_KEY_PATH)',manifest.releaseId)}
console.log(JSON.stringify({files:files.length,raw:manifest.totalSizeBytes,
 gzipSum:files.reduce((s,f)=>s+zlib.gzipSync(f.data).length,0),releaseId:manifest.releaseId,
 largest:files.slice().sort((x,y)=>y.data.length-x.data.length).slice(0,5).map(f=>[f.path,f.data.length])}));
