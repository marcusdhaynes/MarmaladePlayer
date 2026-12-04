import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publishImmutable,validateRelease,assetState} from '../.github/scripts/ci-release-assets.mjs';
const sha='a'.repeat(40),tag='marmalade-backup-'+sha.slice(0,12);
const file={name:'test.zip',path:'test.zip',size:10,sha256:'b'.repeat(64)};
const item={name:file.name,state:'uploaded',size:file.size,digest:'sha256:'+file.sha256};
function fixture(assets=[],exists=true,resolved=sha){
  const state={tag_name:tag,draft:false,prerelease:true,assets:[...assets]};
  let present=exists;
  const writes=[];
  const api={read:async()=>present?state:null,resolve:async()=>resolved,create:async()=>{writes.push('create');present=true;},upload:async()=>{writes.push('upload');state.assets.push(item);}};
  return {state,api,writes};
}
test('release publication never replaces existing bytes or accepts incorrect tags',async()=>{
  let f=fixture([item]);await publishImmutable(f.api,tag,sha,[file]);assert.deepEqual(f.writes,[]);
  f=fixture([]);await publishImmutable(f.api,tag,sha,[file]);assert.deepEqual(f.writes,['upload']);
  f=fixture([],false);await publishImmutable(f.api,tag,sha,[file]);assert.deepEqual(f.writes,['create','upload']);
  for(const a of [{...item,digest:'sha256:'+'c'.repeat(64)},{...item,state:'starter'},{...item,size:0},{...item,digest:null}]){
    f=fixture([a]);await assert.rejects(publishImmutable(f.api,tag,sha,[file]),/overwrite/);assert.deepEqual(f.writes,[]);
  }
  f=fixture([item,item]);await assert.rejects(publishImmutable(f.api,tag,sha,[file]),/Ambiguous/);assert.deepEqual(f.writes,[]);
  f=fixture([],true,'c'.repeat(40));await assert.rejects(publishImmutable(f.api,tag,sha,[file]),/identity/);assert.deepEqual(f.writes,[]);
  f=fixture();await assert.rejects(publishImmutable(f.api,'wrong-tag',sha,[file]),/Unexpected/);assert.deepEqual(f.writes,[]);
  f=fixture();f.api.upload=async()=>{f.state.assets.push(item);throw Error('race');};await publishImmutable(f.api,tag,sha,[file]);
  f=fixture();f.api.upload=async()=>{f.state.assets.push({...item,size:11});throw Error('race');};await assert.rejects(publishImmutable(f.api,tag,sha,[file]),/overwrite/);
  f=fixture();f.api.upload=async()=>{};await assert.rejects(publishImmutable(f.api,tag,sha,[file]),/unavailable/);
  f=fixture([{...item,name:'second.zip',size:99}]);await assert.rejects(publishImmutable(f.api,tag,sha,[file,{...file,name:'second.zip'}]),/overwrite/);assert.deepEqual(f.writes,[]);
});
