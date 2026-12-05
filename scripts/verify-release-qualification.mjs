// Fail closed: accept only successful runs for this exact main commit.
import {appendFile} from 'node:fs/promises';
export const required=[
  "audit-verification.yml",
  "browser-smoke.yml",
  "games-layout.yml",
  "guest-room-connect.yml",
  "mkv-audio-compat.yml",
  "settings-layout.yml",
  "rapid-ui.yml",
  "full-room-media.yml",
  "keyboard-shortcuts.yml",
  "subdl-browser.yml",
  "subtitle-search-regression.yml",
  "verify-fullbleed-icon.yml"
];
export function evaluateRuns(rows){
 const passed=rows.filter(x=>x.run?.status==='completed'&&x.run.conclusion==='success');
 const failed=rows.filter(x=>x.run?.status==='completed'&&x.run.conclusion!=='success');
 return {passed:passed.length,failed:failed.map(x=>x.name),complete:rows.length===required.length&&passed.length===required.length&&required.every(name=>passed.some(x=>x.name===name))};
}
async function main(){
 const {GITHUB_REPOSITORY:repo,GITHUB_TOKEN:token,GITHUB_SHA:sha,GITHUB_STEP_SUMMARY:summary}=process.env;
 if(!repo||!token||!/^[a-f0-9]{40}$/.test(sha||''))throw Error('Missing release qualification identity');
 const deadline=Date.now()+48*60*1000;
 const sleep=ms=>new Promise(r=>setTimeout(r,ms));
 async function runs(name){
  const url='https://api.github.com/repos/'+repo+'/actions/workflows/'+name+'/runs?event=push&branch=main&head_sha='+sha+'&per_page=100';
  const response=await fetch(url,{headers:{Authorization:'Bearer '+token,Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'},signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw Error(name+' HTTP '+response.status);
  const data=await response.json();
  return data.workflow_runs.filter(r=>r.head_sha===sha&&r.event==='push'&&r.head_branch==='main').sort((a,b)=>b.id-a.id)[0];
 }
 let last=[],transient=0;
 while(Date.now()<deadline){
  try{last=await Promise.all(required.map(async name=>({name,run:await runs(name)})));transient=0;}
  catch(e){if(++transient>=5)throw e;console.error('Temporary Actions API error:',e.message);await sleep(30000);continue;}
  const result=evaluateRuns(last);
  console.log('Qualification '+result.passed+'/'+required.length, last.map(x=>x.name+':'+(x.run?.conclusion||x.run?.status||'missing')).join(' '));
  if(result.failed.length||result.complete){
   if(summary)await appendFile(summary,'## Exact-commit release qualification\n\nCommit: `'+sha+'`\n\n'+last.map(x=>'- '+x.name+': '+(x.run?.conclusion||x.run?.status||'missing')+(x.run?' — '+x.run.html_url:'')).join('\n')+'\n');
   if(result.failed.length)throw Error('Release blocked: '+result.failed.join(', '));
   console.log('All required workflows passed');return;
  }
  await sleep(30000);
 }
 throw Error('Release blocked: missing or incomplete qualification for '+sha);
}
if(process.argv[1]&&import.meta.url===new URL('file:'+process.argv[1]).href)await main();
