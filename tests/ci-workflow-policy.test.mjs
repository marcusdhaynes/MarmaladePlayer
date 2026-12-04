// Narrow static guard for the explicit deadline and already-qualified action
// identities. Full YAML syntax/semantic validation remains GitHub's responsibility.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
const root=fileURLToPath(new URL('../.github/workflows/',import.meta.url));
const pins={'actions/checkout':'11d5960a326750d5838078e36cf38b85af677262','actions/setup-node':'49933ea5288caeca8642d1e84afbd3f7d6820020','actions/upload-artifact':'ea165f8d65b6e75b540449e92b4886f43607fa02',"actions/setup-java":"cf277c60eb25467037889841efdb72551f06f6c3","android-actions/setup-android":"be39fa834029ff78f1a44aa3bb0819b8fc2bd8fd","reactivecircus/android-emulator-runner":"a421e43855164a8197daf9d8d40fe71c6996bb0d","dtolnay/rust-toolchain":"39008827e6b4319a349e9a42dfc90579dd25f1ca","Swatinem/rust-cache":"d1527c8f67ef9af357290475d4af4b0fab8f12e0","actions/setup-python":"a26af69be951a213d495a4c3e4e4022e16d87065","actions/configure-pages":"983d7736d9b0ae728b81ab479565c72886d7745b","actions/upload-pages-artifact":"56afc609e74202658d3ffba0e8f6dda462b719fa","actions/deploy-pages":"d6db90164ac5ed86f2b6aed7e0febac5b3c0c03e"};
test('every workflow job has an explicit deadline; all audited actions are immutable',()=>{
  const files=readdirSync(root).filter(x=>/\.ya?ml$/.test(x)).sort();
  assert(files.length>=29,'Workflow inventory unexpectedly reduced');
  let jobCount=0,actionCount=0;
  for(const file of files){
    const text=readFileSync(join(root,file),'utf8'),lines=text.split(/\r?\n/);
    const jobs=lines.findIndex(l=>/^jobs:\s*$/.test(l));
    assert(jobs>=0,file+' missing jobs');
    const blocks=[];
    for(const line of lines.slice(jobs+1)){
      if(/^\S/.test(line)&&!line.startsWith('#'))break;
      const m=line.match(/^  ([A-Za-z0-9_-]+):\s*(?:#.*)?$/);
      if(m)blocks.push({name:m[1],lines:[]});
      else if(blocks.length)blocks.at(-1).lines.push(line);
    }
    assert(blocks.length>0,file+' no jobs discovered');
    for(const job of blocks){
      jobCount++;
      assert(job.lines.some(l=>/^    timeout-minutes:\s*[1-9]\d*\s*(?:#.*)?$/.test(l)),file+'/'+job.name+' missing explicit positive job deadline');
    }
    for(const match of text.matchAll(/^\s*(?:-\s*)?uses:\s*([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)@([^\s#]+).*$/gm)){
      actionCount++;
      assert.equal(match[2],pins[match[1]],file+' '+match[1]+' unexpected ref');
    }
  }
  assert(actionCount>0,'No action references discovered');
  console.log('PASS workflow policy: '+files.length+' workflows, '+jobCount+' jobs, '+actionCount+' pinned action references');
});
