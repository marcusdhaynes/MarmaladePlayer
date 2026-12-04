const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mkdtempSync,writeFileSync,rmSync}=require('node:fs');
const {tmpdir}=require('node:os');
const {join,resolve}=require('node:path');
const {spawnSync}=require('node:child_process');
const sha='a'.repeat(40),other='b'.repeat(40);
const guard=resolve(__dirname,'../.github/scripts/ci-publication-guard.sh');
test('publication guard accepts only verified current main and fails closed',()=>{
  const dir=mkdtempSync(join(tmpdir(),'marmalade-publication-'));
  try{
    writeFileSync(join(dir,'gh'), '#!/usr/bin/env bash\n[[ "$*" == "api repos/example/project/git/ref/heads/main --jq .object.sha" ]] || exit 88\n[[ "${MOCK_FAIL:-0}" != 1 ]] || exit 17\nprintf "%s\\n" "$MOCK_SHA"\n',{mode:0o755});
    const base={...process.env,PATH:dir+':'+process.env.PATH,GITHUB_REF:'refs/heads/main',GITHUB_REPOSITORY:'example/project',GITHUB_SHA:sha,MOCK_SHA:sha,MOCK_FAIL:'0'};
    function run(overrides){const r=spawnSync('bash',[guard],{env:{...base,...overrides},encoding:'utf8',timeout:5000});assert.ifError(r.error);return r;}
    assert.equal(run({}).status,0,'current main accepted');
    for(const overrides of [{MOCK_SHA:other},{MOCK_SHA:''},{MOCK_SHA:'not-a-sha'},{MOCK_FAIL:'1'},{GITHUB_REF:'refs/heads/ci/unsafe'},{GITHUB_SHA:''},{GITHUB_REPOSITORY:'bad repo'}]){
      const r=run(overrides);
      assert.notEqual(r.status,0,JSON.stringify(overrides));
      assert.match(r.stderr,/Refusing publication/);
    }
  }finally{rmSync(dir,{recursive:true,force:true});}
});
