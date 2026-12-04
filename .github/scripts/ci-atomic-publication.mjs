// CI-only local publication primitive; do not invoke on a production document root.
import {lstat,readFile,realpath,rename,symlink,unlink} from 'node:fs/promises';
import {resolve,dirname,sep} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
export async function verifyRelease(directory,expected){
  if(!/^[a-f0-9]{40}$/.test(expected))throw Error('Invalid expected revision');
  const root=await realpath(directory);
  const manifest=JSON.parse(await readFile(resolve(root,'build-info.json'),'utf8'));
  if(manifest.commit!==expected||!manifest.files?.['index.html']||!manifest.files?.['sw.js'])throw Error('Invalid release manifest');
  for(const [name,digest] of Object.entries(manifest.files)){
    if(!/^[a-zA-Z0-9_./-]+$/.test(name)||! /^[a-f0-9]{64}$/.test(digest))throw Error('Invalid asset entry');
    const file=resolve(root,name);
    if(!file.startsWith(root+sep)||await realpath(file)!==file||!(await lstat(file)).isFile())throw Error('Unsafe release asset');
    if(createHash('sha256').update(await readFile(file)).digest('hex')!==digest)throw Error('Release asset hash mismatch: '+name);
  }
  return manifest;
}
export async function activateLocalRelease(root,slot,expected){
  // Staging and live pointer are on the same filesystem. Only direct-child slots
  // are accepted, and a real pre-existing directory is never replaced.
  if(!/^release-[A-Za-z0-9_-]+$/.test(slot))throw Error('Invalid release slot');
  root=await realpath(root);
  const stage=resolve(root,slot),current=resolve(root,'current');
  if(await realpath(stage)!==stage||!(await lstat(stage)).isDirectory())throw Error('Invalid staging directory');
  await verifyRelease(stage,expected);
  try{if(!(await lstat(current)).isSymbolicLink())throw Error('Refusing to replace non-symlink document root');}
  catch(e){if(e.code!=='ENOENT')throw e;}
  const temporary=resolve(root,'.publication-'+randomUUID());
  try{await symlink(slot,temporary,'dir');await rename(temporary,current);}
  finally{await unlink(temporary).catch(e=>{if(e.code!=='ENOENT')throw e;});}
}
