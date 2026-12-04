// Verify the exact current-run Pages artifact before granting publication.
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
export function selectArtifact(payload,runId,sha){
  if(!Array.isArray(payload?.artifacts))throw Error('Invalid artifact API response');
  const matches=payload.artifacts.filter(a=>a.name==='github-pages'&&!a.expired);
  if(matches.length===0)return null;
  if(matches.length!==1)throw Error('Ambiguous Pages artifacts');
  const a=matches[0];
  if(!Number.isSafeInteger(a.id)||a.id<=0||!Number.isSafeInteger(a.size_in_bytes)||a.size_in_bytes<=0||!/^sha256:[a-f0-9]{64}$/.test(a.digest??'')||String(a.workflow_run?.id)!==String(runId)||a.workflow_run?.head_sha!==sha)throw Error('Invalid Pages artifact identity or digest');
  return a;
}
export async function waitArtifact(query,runId,sha,{sleep=ms=>new Promise(r=>setTimeout(r,ms)),random=Math.random}={}){
  for(let attempt=0;attempt<8;attempt++){
    const result=await query();
    if(result!==null){const a=selectArtifact(result,runId,sha);if(a)return a;}
    if(attempt<7)await sleep(Math.min(8000,1000*2**attempt)+Math.floor(random()*500));
  }
  throw Error('Current-run Pages artifact not visible within bounded readiness window');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const {GITHUB_REPOSITORY:repo,GITHUB_RUN_ID:run,GITHUB_SHA:sha}=process.env;
  if(!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo??'')||!/^\d+$/.test(run??'')||! /^[a-f0-9]{40}$/.test(sha??''))throw Error('Invalid run identity');
  const query=()=>{
    try{return JSON.parse(execFileSync('gh',['api','repos/'+repo+'/actions/runs/'+run+'/artifacts?name=github-pages&per_page=100'],{encoding:'utf8',timeout:10000,stdio:['ignore','pipe','pipe']}));}
    catch(e){
      // Only well-identified transient failures are retried. Authentication,
      // permission, invalid JSON and malformed metadata fail immediately.
      const msg=String(e.stderr??'');
      if(e.code==='ETIMEDOUT'||/HTTP (?:429|502|503|504)\b|connection reset|temporary failure/i.test(msg)){console.log('Transient artifact API failure');return null;}
      throw Error('Artifact API query failed: '+(e.code??e.status??'unknown'));
    }
  };
  const a=await waitArtifact(query,run,sha);
  console.log('Verified Pages artifact',a.id,a.size_in_bytes,a.digest,'revision',sha);
}
