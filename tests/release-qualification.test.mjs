import test from 'node:test';
import assert from 'node:assert/strict';
import {required,evaluateRuns} from '../scripts/verify-release-qualification.mjs';
const all=()=>required.map(name=>({name,run:{status:'completed',conclusion:'success'}}));
test('all exact-commit required workflow successes qualify',()=>assert.equal(evaluateRuns(all()).complete,true));
for(const conclusion of ['failure','cancelled','skipped','timed_out','neutral']){
 test(conclusion+' must block release',()=>{const rows=all();rows[0].run.conclusion=conclusion;const result=evaluateRuns(rows);assert.equal(result.complete,false);assert.deepEqual(result.failed,[rows[0].name]);});
}
test('missing, queued or duplicated suite cannot qualify',()=>{
 assert.equal(evaluateRuns(all().slice(1)).complete,false);
 const rows=all();rows[0].run={status:'queued'};assert.equal(evaluateRuns(rows).complete,false);
 const duplicate=all();duplicate[0]=duplicate[1];assert.equal(evaluateRuns(duplicate).complete,false);
});
