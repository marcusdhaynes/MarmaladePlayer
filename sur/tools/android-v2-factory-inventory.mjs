#!/usr/bin/env node
// Only from exact APK assets directory, no web source mutations.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const [root,out]=process.argv.slice(2);
if(!root||!out)throw Error('asset directory and inventory output required');
const files=[],seen=new Set();
function walk(dir,rel=''){
 for(const e of fs.readdirSync(dir,{withFileTypes:true})){
   const name=rel?rel+'/'+e.name:e.name;
   if(!/^[A-Za-z0-9_./-]{1,512}$/.test(name)||name.split('/').some(x=>!x||x.startsWith('.')))throw Error('unsafe factory path '+name);
   const full=path.join(dir,e.name);
   if(e.isDirectory())walk(full,name);
   else if(e.isFile()){
     const folded=name.toLowerCase();if(seen.has(folded))throw Error('duplicate factory path');seen.add(folded);
     const data=fs.readFileSync(full);files.push({path:name,sizeBytes:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex')});
   }else throw Error('nonregular factory asset '+name);
 }
}
walk(root);files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
if(files.length<1||files.length>4096||!files.some(x=>x.path==='index.html')||!files.some(x=>x.path==='sur-bridge.js'))throw Error('factory coverage');
const raw=Buffer.from(JSON.stringify({schemaVersion:1,files}));
if(raw.length>256*1024)throw Error('factory inventory too large');
fs.writeFileSync(out,raw);
console.log('Android v2 factory inventory SHA256 '+crypto.createHash('sha256').update(raw).digest('hex')+' files '+files.length);
