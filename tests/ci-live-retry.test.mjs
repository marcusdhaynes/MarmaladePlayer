import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fetchChecked} from '../.github/scripts/ci-verify-live.mjs';
const url=new URL('https://example.invalid/build-info.json');
test('rate limit honors retry-after and rejects deterministic failures',async()=>{
  let calls=0;const delays=[];
  const result=await fetchChecked(url,{fetcher:async()=>++calls===1?new Response('',{status:429,headers:{'retry-after':'10'}}):new Response('ok'),sleep:async n=>delays.push(n),random:()=>0});
  assert.equal(result.toString(),'ok');assert.deepEqual(delays,[10000]);
  calls=0;await assert.rejects(fetchChecked(url,{fetcher:async()=>{calls++;return new Response('',{status:404});},sleep:async()=>assert.fail('no retry')}),/HTTP 404/);assert.equal(calls,1);
  calls=0;await assert.rejects(fetchChecked(url,{fetcher:async()=>{calls++;return new Response('',{status:503});},sleep:async()=>{},random:()=>0}),/HTTP 503/);assert.equal(calls,4);
  await assert.rejects(fetchChecked(url,{fetcher:async()=>new Response('',{status:429,headers:{'retry-after':'120'}}),sleep:async()=>assert.fail('must not retry early')}),/exceeds bounded/);
});
