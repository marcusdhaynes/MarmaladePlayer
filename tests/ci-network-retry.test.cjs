const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,writeFileSync,readFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {spawnSync}=require('node:child_process');
const helper=resolve(__dirname,'../.github/scripts/ci-network-retry.sh');
test('setup recovery retries only transient errors and never hides terminal failures',()=>{
  const dir=mkdtempSync(join(tmpdir(),'marmalade-network-'));
  try{
    // No APT, sudo, network access or actual delay: only the retry classification is exercised.
    writeFileSync(join(dir,'timeout'),'#!/bin/bash\nshift 2\nexec "$@"\n',{mode:0o755});
    writeFileSync(join(dir,'sleep'),'#!/bin/bash\nprintf "%s\\n" "$1" >> "$DELAYS"\n',{mode:0o755});
    writeFileSync(join(dir,'attempt'),'#!/bin/bash\nprintf "x" >> "$COUNT"\nif [[ $(wc -c < "$COUNT") -eq 1 ]]; then echo "$FIRST_LOG"; exit "$FIRST_RC"; fi\nexit "$SECOND_RC"\n',{mode:0o755});
    const cases=[
      ['success',0,0,'',0,1],
      ['transport recovery',1,0,'Connection reset',0,2],
      ['deadline recovery',124,0,'',0,2],
      ['exhausted',1,17,'HTTP 503',17,2],
      ['trust failure',124,0,'NO_PUBKEY',124,1],
      ['hash mismatch',1,0,'Hash Sum mismatch',1,1],
      ['deterministic',1,0,'unable to locate package',1,1],
      ['unknown failure',3,0,'compile error',3,1]
    ];
    for(const [name,first,second,msg,status,count] of cases){
      const counter=join(dir,'count'),delays=join(dir,'delays');
      writeFileSync(counter,'');writeFileSync(delays,'');
      const r=spawnSync('bash',['-c','set -euo pipefail; source "$1"; retry_network 10 attempt','bash',helper],{encoding:'utf8',timeout:5000,env:{...process.env,PATH:dir+':'+process.env.PATH,COUNT:counter,DELAYS:delays,FIRST_RC:String(first),SECOND_RC:String(second),FIRST_LOG:msg}});
      assert.ifError(r.error);assert.equal(r.status,status,name+' '+r.stdout+r.stderr);assert.equal(readFileSync(counter,'utf8').length,count,name);
      const waits=readFileSync(delays,'utf8').trim();if(count===2)assert.match(waits,/^(?:[5-9]|10)$/);else assert.equal(waits,'');
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
