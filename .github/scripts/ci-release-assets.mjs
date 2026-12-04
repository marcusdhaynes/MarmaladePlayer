// CI-only immutable release writer. Existing assets are never deleted or replaced.
import {execFileSync} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {lstat,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {basename} from 'node:path';
import {pathToFileURL} from 'node:url';
export function validateTag(tag,sha){
  if(!/^[a-f0-9]{40}$/.test(sha)||![`marmalade-backup-${sha.slice(0,12)}`,`android-preview-${sha.slice(0,10)}`].includes(tag))throw Error('Unexpected release tag or revision');
}
export function validateRelease(release,tag,sha,resolved){
  validateTag(tag,sha);
  if(resolved!==sha||release?.tag_name!==tag||release.draft!==false||release.prerelease!==true||!Array.isArray(release.assets))throw Error('Release identity mismatch');
  return release;
}
export function assetState(release,wanted){
  const matches=release.assets.filter(a=>a.name===wanted.name);
  if(matches.length===0)return 'missing';
  if(matches.length!==1)throw Error('Ambiguous existing asset: '+wanted.name);
  const a=matches[0];
  if(a.state!=='uploaded'||a.size!==wanted.size||a.digest!=='sha256:'+wanted.sha256)throw Error('Refusing to overwrite mismatched existing asset: '+wanted.name);
  return 'identical';
}
export async function publishImmutable(api,tag,sha,files){
  validateTag(tag,sha);
  if(!files.length||new Set(files.map(f=>f.name)).size!==files.length)throw Error('Missing or duplicate local release files');
  for(const f of files)if(!/^[A-Za-z0-9_.-]+$/.test(f.name)||!Number.isSafeInteger(f.size)||f.size<=0||! /^[a-f0-9]{64}$/.test(f.sha256))throw Error('Invalid local release asset');
  let release=await api.read(tag);
  if(!release){
    // A concurrent producer may create the same tag. Only accept the
    // resulting release after independently resolving the actual tag.
    try{await api.create(tag,sha);}catch(error){if(!await api.read(tag))throw error;}
    release=await api.read(tag);
  }
  const check=async()=>validateRelease(await api.read(tag),tag,sha,await api.resolve(tag));
  release=await check();
  // Preflight the entire batch before any upload.
  for(const f of files)assetState(release,f);
  for(const f of files){
    release=await check();
    if(assetState(release,f)==='identical'){console.log('Preserving identical existing asset',f.name);continue;}
    try{await api.upload(tag,f.path);}
    catch(error){
      // An upload race is success only if the winner uploaded identical bytes.
      if(assetState(await check(),f)!=='identical')throw error;
    }
    if(assetState(await check(),f)!=='identical')throw Error('Uploaded asset unavailable: '+f.name);
  }
  release=await check();
  for(const f of files)if(assetState(release,f)!=='identical')throw Error('Incomplete release asset batch');
}
function gh(args){
  return execFileSync('gh',args,{encoding:'utf8',timeout:120000,maxBuffer:8*1024*1024,stdio:['ignore','pipe','pipe']});
}
function client(repo,notes,title){
  return {
    read(tag){
      try{return JSON.parse(gh(['api',`repos/${repo}/releases/tags/${tag}`]));}
      catch(e){if(/HTTP 404\b/.test(String(e.stderr??'')))return null;throw e;}
    },
    resolve(tag){return JSON.parse(gh(['api',`repos/${repo}/commits/${tag}`])).sha;},
    create(tag,sha){gh(['release','create',tag,'--repo',repo,'--target',sha,'--title',title,'--notes',notes,'--prerelease']);},
    upload(tag,path){gh(['release','upload',tag,path,'--repo',repo]);}
  };
}
async function fileInfo(path){
  const st=await lstat(path);
  if(!st.isFile()||st.size<=0)throw Error('Expected regular nonempty release asset: '+path);
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path))hash.update(chunk);
  return {path,name:basename(path),size:st.size,sha256:hash.digest('hex')};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const {GITHUB_REPOSITORY:repo,GITHUB_SHA:sha,GITHUB_REF:ref}=process.env;
  if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo??''))throw Error('Invalid repository');
  if(process.argv[2]==='verify-checkpoint'){
    const f=JSON.parse(await readFile('.github/fixtures/checkpoint-002-release.json','utf8'));
    const api=client(repo,'','');
    const r=validateRelease(await api.read(f.tag),f.tag,f.commit,await api.resolve(f.tag));
    for(const a of f.assets)if(assetState(r,a)!=='identical')throw Error('Missing checkpoint asset '+a.name);
    console.log('PASS read-only immutable release identity and '+f.assets.length+' pinned asset metadata records');
  }else{
    if(ref!=='refs/heads/main')throw Error('Refusing release publication outside main');
    const [tag,...paths]=process.argv.slice(2);
    validateTag(tag,sha);
    const preview=tag.startsWith('android-preview-');
    const api=client(repo,preview?'Installable debug-signed Android preview. WebRTC hosting and local file playback require device testing. Android 8+; not a Play Store-signed release.':'Commit-pinned permanent rollback snapshot. Platform packages are attached independently. Debug/mobile builds are not production-signed.',preview?'MarmaladePlayer Android Preview '+sha.slice(0,10):'Marmaladeum Version Backup '+sha.slice(0,12));
    await publishImmutable(api,tag,sha,await Promise.all(paths.map(fileInfo)));
  }
}
