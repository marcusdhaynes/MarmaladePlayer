import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {randomUUID} from 'node:crypto';
const source=readFileSync(new URL('../extension/sync-background.js',import.meta.url),'utf8');
function fixture({mirror=true,ready=true,loaded=true,incognito=false,independent=false}={}){
 const room='https://marmaladeum.com/',url='https://example.org/video?title=licensed-fixture',frame='https://media.example.org/player',saved={},events=[],handlers=[];
 const tabs=new Map([[1,{id:1,url,active:true,incognito}]]);
 const get=async key=>key===null?{...saved}:Object.hasOwn(saved,key)?{[key]:saved[key]}:{};
 const sender={id:'test',url:room,tab:{id:2}};
 const dispatch=(m,s=sender)=>new Promise(resolve=>{let accepted=false;for(const handler of handlers)if(handler(m,s,resolve)){accepted=true;break;}if(!accepted)resolve(undefined);});
 let deliveries=0,creates=0;
 const chrome={
 runtime:{id:'test',getURL:p=>'chrome-extension://test/'+p,onMessage:{addListener:f=>handlers.push(f)}},
 storage:{session:{get,set:async v=>Object.assign(saved,v),remove:async k=>{delete saved[k];}}},
 tabs:{get:async id=>{if(!tabs.has(id))throw Error('missing tab');return tabs.get(id);},
 query:async()=>[...tabs.values()],create:async({url,active})=>{creates++;const t={id:2,url,active};tabs.set(2,t);events.push('created');return t;},
 update:async(id,v)=>{Object.assign(tabs.get(id),v);events.push('activated');return tabs.get(id);},
 onRemoved:{addListener(){}},sendMessage:async(id,m)=>{assert.equal(id,2);if(m.type==='sync-selected-source'){deliveries++;events.push('delivered');if(ready&&deliveries>=2){const discover=await dispatch({type:'sync-discover'});assert.equal(discover.url,url);assert.equal(saved['target:2'].pendingSelection,true,'discovery cannot consume selection');await dispatch({type:'sync-ack-selection',selectionId:m.selectionId,independent});events.push('ack');}}if(m.type==='sync-mirror-start'){assert.equal(saved['target:2'].pendingSelection,false);events.push('mirror');}return {ok:true};}},
 webNavigation:{getFrame:async()=>({url:frame,documentId:'document'}),onCommitted:{addListener(){}}},
 scripting:{executeScript:async({args})=>[{result:args?{time:12,playing:true,buffering:false,seeking:false,ad:false,duration:100,rate:1}:loaded}]},
 permissions:{contains:async()=>true},
 action:{setBadgeText:async()=>{}},
 tabCapture:mirror?{getMediaStreamId:async({targetTabId,consumerTabId})=>{assert.equal(targetTabId,1);assert.equal(consumerTabId,2);assert(events.includes('ack'));return 'test-token';}}:undefined
 };
 const attach=runInNewContext(source+'\nattach;', {chrome,URL,crypto:{randomUUID},setTimeout:fn=>{queueMicrotask(fn);}});
 return {attach,events,saved,tabs,dispatch,creates:()=>creates,url};
}
test('20 first-attachment passes preserve selection until room readiness and request local mirror only afterwards',async()=>{
 for(let i=0;i<20;i++){
   const f=fixture(),result=await f.attach(1,3,true);
   assert.equal(result.ok,true);assert.equal(result.mirrorRequested,true);
   assert.equal(f.creates(),1);assert(f.events.indexOf('ack')<f.events.indexOf('mirror'));
   assert.equal(f.saved['target:2'].selectedUrl,f.url);
   const state=await f.dispatch({type:'sync-command',action:'read',expectedUrl:f.url});assert.equal(state.ok,true);assert.equal(state.result.time,12);
   const wrong=await f.dispatch({type:'sync-command',action:'detach',expectedUrl:'https://example.org/other'});assert.equal(wrong.ok,false);assert(f.saved['target:2']);
 }
});
test('no mirror support is a visible fallback, not an apparent successful capture',async()=>{const f=fixture({mirror:false});const r=await f.attach(1,3,true);assert.equal(r.ok,true);assert.match(r.mirrorError,/unavailable/);assert(!f.events.includes('mirror'));});
test('old website cannot acknowledge and cannot trigger mirroring',async()=>{const f=fixture({ready:false});await assert.rejects(f.attach(1,3,true),/did not acknowledge/);assert(!f.events.includes('mirror'));});
test('empty media and private tabs never create a room',async()=>{for(const opts of [{loaded:false},{incognito:true}]){const f=fixture(opts);await assert.rejects(f.attach(1,3,true));assert.equal(f.creates(),0);}});

test('independent acknowledged source does not request tab capture',async()=>{const f=fixture({independent:true});const r=await f.attach(1,3,true);assert.equal(r.ok,true);assert.equal(r.independent,true);assert(!f.events.includes('mirror'));assert.equal(f.saved['target:2'].pendingSelection,false);});
