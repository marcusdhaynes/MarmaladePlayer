import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readlink,rm,cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {activateLocalRelease,verifyRelease} from '../.github/scripts/ci-atomic-publication.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
const a='a'.repeat(40),b='b'.repeat(40);
test('local atomic publication preserves old release on corrupt staging and restores exact previous bytes',async()=>{
  const root=await mkdtemp(join(tmpdir(),'marmalade-atomic-'));
  let server;
  try{
    async function stage(slot,commit){
      const directory=join(root,slot);await mkdir(directory);
      const files={'index.html':commit,'sw.js':'cache-'+commit};
      for(const [name,bytes] of Object.entries(files))await writeFile(join(directory,name),bytes);
      await writeFile(join(directory,'build-info.json'),JSON.stringify({commit,files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,hash(bytes)]))}));
    }
    await stage('release-old',a);await stage('release-new',b);
    await activateLocalRelease(root,'release-old',a);
    server=createServer(async(req,res)=>{
      try{if(!['/index.html','/sw.js'].includes(req.url)){res.writeHead(404).end();return;}res.end(await readFile(join(root,'current',req.url.slice(1))));}
      catch{res.writeHead(500).end();}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const read=async name=>{const r=await fetch('http://127.0.0.1:'+server.address().port+'/'+name);assert.equal(r.status,200);return r.text();};
    assert.equal(await read('index.html'),a);
    await writeFile(join(root,'release-new','sw.js'),'corrupt');
    await assert.rejects(activateLocalRelease(root,'release-new',b),/hash mismatch/);
    assert.equal(await readlink(join(root,'current')),'release-old');
    assert.equal(await read('index.html'),a);
    assert.equal(await read('sw.js'),'cache-'+a);
    await writeFile(join(root,'release-new','sw.js'),'cache-'+b);
    await assert.rejects(activateLocalRelease(root,'release-new',a),/manifest/);
    await assert.rejects(activateLocalRelease(root,'../outside',b),/slot/);
    await activateLocalRelease(root,'release-new',b);
    assert.equal(await read('index.html'),b);assert.equal(await read('sw.js'),'cache-'+b);
    await activateLocalRelease(root,'release-old',a);
    assert.equal(await read('index.html'),a);assert.equal(await read('sw.js'),'cache-'+a);
    await verifyRelease(join(root,'current'),a);
    // Optional actual backup snapshot: copy into an isolated slot, verify all hashes
    // and publish it locally; never access the production filesystem.
    if(process.env.CHECKPOINT_WEB){
      const sha='a9d63ff7780f11efa3c8102abb7e60e3acca6527';
      await cp(process.env.CHECKPOINT_WEB,join(root,'release-checkpoint'),{recursive:true});
      await activateLocalRelease(root,'release-checkpoint',sha);
      const manifest=await verifyRelease(join(root,'current'),sha);
      assert.equal(hash(await read('index.html')),manifest.files['index.html']);
      assert.equal(hash(await read('sw.js')),manifest.files['sw.js']);
      console.log('PASS isolated publication of actual restored checkpoint',sha);
    }
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    await rm(root,{recursive:true,force:true});
  }
});
