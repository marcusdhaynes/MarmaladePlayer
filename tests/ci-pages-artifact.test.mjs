import {test} from 'node:test';
import assert from 'node:assert/strict';
import {selectArtifact,waitArtifact} from '../.github/scripts/ci-pages-artifact.mjs';
const sha='a'.repeat(40),run=123;
const item={name:'github-pages',id:456,expired:false,size_in_bytes:99,digest:'sha256:'+'b'.repeat(64),workflow_run:{id:run,head_sha:sha}};
test('Pages readiness validates exact run, revision, size and digest',async()=>{
  const wrap=(...artifacts)=>({artifacts});
  assert.equal(selectArtifact(wrap(item),run,sha).id,456);
  assert.equal(selectArtifact(wrap({...item,expired:true}),run,sha),null);
  for(const invalid of [{size_in_bytes:0},{digest:''},{workflow_run:{id:999,head_sha:sha}},{workflow_run:{id:run,head_sha:'c'.repeat(40)}}])assert.throws(()=>selectArtifact(wrap({...item,...invalid}),run,sha),/identity or digest/);
  assert.throws(()=>selectArtifact(wrap(item,item),run,sha),/Ambiguous/);
  let calls=0;const waits=[];
  const found=await waitArtifact(async()=>++calls===1?null:calls===2?wrap():wrap(item),run,sha,{sleep:async ms=>waits.push(ms),random:()=>0});
  assert.equal(found.id,456);assert.deepEqual(waits,[1000,2000]);
  calls=0;await assert.rejects(waitArtifact(async()=>{calls++;return wrap();},run,sha,{sleep:async()=>{},random:()=>0}),/not visible/);assert.equal(calls,8);
  calls=0;await assert.rejects(waitArtifact(async()=>{calls++;return wrap({...item,digest:''});},run,sha,{sleep:async()=>assert.fail('deterministic failure retried')}),/identity or digest/);assert.equal(calls,1);
});
