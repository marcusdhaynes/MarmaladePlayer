import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const panel=read("../somniel-login-template.js");
// Exact presentation source from Somniel canonical 39e38f24 / v1.10.1.
const expected={"PROVIDERS": "cee2f144674206981426c400218dd9fe635d7850770db0655456daec2824663c", "TEMPLATE": "48e29571905d668a028dcb9dfcdcbad457bdaa0d3d0a66071540e933fb38e79f", "CSS": "0a7fcb58c2ffc4314c9f14d17fa86a67a804dec94b57f238143ecf815f861fae", "ART": "2b442f760130a32d2b1c9f61c9354a1c3ce28484f75fef23349c436c9abdcc81", "ADAPTIVE_CSS": "fb5d07da3ac31755367211f5199ce316b6695d04cd9f36e7a4df649a6ca695b6", "ACCOUNT_CSS": "2daad2e3acad2117df66fceff3823997bc16e8056274e4e129159096a7a1a4d3"};
test('bundled visual presentation matches exact current canonical constants',()=>{
 for(const [name,sha] of Object.entries(expected)){
  const source=name==='ACCOUNT_CSS'?panel.match(/^const ACCOUNT_CSS=`[\s\S]*?^`;/m)?.[0]:panel.split('\n').find(l=>l.startsWith('const '+name+'=')||l.startsWith('export const '+name+'='));
  assert.ok(source,name);assert.equal(createHash('sha256').update(source).digest('hex'),sha,name);
 }
 assert.match(panel,/VERSION='1\.10\.1'/);assert.match(panel,/EMAIL_LOGIN_ENABLED=false/);assert.match(panel,/RECOVERY_SNAPSHOT=true/);
 assert.match(panel,/owner\.checked=false;owner\.disabled=true/);
});
test('mobile and desktop explicit local graph closure and installed native origin fails closed',()=>{
 const required=['party-friends.js','owner-consent.mjs','account-manager.mjs','somniel-identity.js','somniel-login-template.js'];
 for(const platform of ['mobile','desktop']){const source=read('../'+platform+'/scripts/prepare-web.mjs');for(const asset of required)assert.ok(source.includes("'"+asset+"'"),platform+' '+asset);}
 const party=read('../party-friends.js');assert.match(party,/if\(nativeShell\)return import\(local\)/);assert.match(party,/nativeShell\?\{\}:providerStatus/);assert.match(party,/nativeShell\|\|panel\.RECOVERY_SNAPSHOT\?null:await ownerConsent/);assert.match(panel,/stay\.checked=false;stay\.disabled=true/);
});
