// Read-only checkpoint/live comparison. Retry only transport/rate-limit failures.
// The deployed application and its existing release-stamping script are unchanged.
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
export async function fetchChecked(url,{fetcher=fetch,sleep=ms=>new Promise(r=>setTimeout(r,ms)),random=Math.random,now=Date.now}={}){
  for(let attempt=0;attempt<4;attempt++){
    let response,error;
    try{response=await fetcher(url,{cache:'no-store',signal:AbortSignal.timeout(15000)});}
    catch(e){error=e;}
    if(response?.ok)return Buffer.from(await response.arrayBuffer());
    const transient=error||[429,502,503,504].includes(response?.status);
    if(!transient||attempt===3)throw error??Error('HTTP '+response.status+' '+url.pathname);
    const header=response?.headers.get('retry-after');
    const seconds=header==null?0:/^\d+$/.test(header)?Number(header):Math.max(0,(Date.parse(header)-now())/1000)||0;
    // A server asking for a longer delay is not retried prematurely.
    if(seconds>60)throw Error('Retry-After exceeds bounded verification window: '+seconds+'s');
    const delay=Math.max(seconds*1000,2000*2**attempt)+Math.floor(random()*1000);
    console.log('Transient live verification response',response?.status??'network', 'retry in',delay,'ms');
    await sleep(delay);
  }
}
export async function verifyLive(root,raw){
  const base=new URL(raw.endsWith('/')?raw:raw+'/');
  if(base.protocol!=='https:'||base.username||base.password)throw Error('HTTPS endpoint required');
  const local=JSON.parse(await readFile(resolve(root,'build-info.json'),'utf8'));
  if(!/^[a-f0-9]{40}$/.test(local.commit)||!local.files?.['index.html']||!local.files?.['sw.js'])throw Error('Invalid local release manifest');
  const asset=async(path,version)=>{const u=new URL(path,base);u.searchParams.set('v',version);return fetchChecked(u);};
  const remote=JSON.parse((await asset('build-info.json',local.commit)).toString('utf8'));
  if(remote.commit!==local.commit||JSON.stringify(remote.files)!==JSON.stringify(local.files))throw Error('Live manifest differs from verified checkpoint');
  for(const [path,digest] of Object.entries(local.files)){
    if(!/^[a-zA-Z0-9_./-]+$/.test(path)||path.split('/').includes('..')||path.startsWith('/')||! /^[a-f0-9]{64}$/.test(digest))throw Error('Invalid manifest entry');
    const version=path==='index.html'||path==='sw.js'?local.commit:digest.slice(0,16);
    if(createHash('sha256').update(await asset(path,version)).digest('hex')!==digest)throw Error('Live asset mismatch: '+path);
  }
  console.log('Verified '+local.commit+' and '+Object.keys(local.files).length+' live asset hashes at '+base.href);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await verifyLive(process.argv[2],process.argv[3]);
