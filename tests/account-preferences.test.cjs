const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync('account-preferences.js','utf8');
const a='f4000000-0000-4000-8000-000000000001',b='f4000000-0000-4000-8000-000000000002',key='marmalade:show-player-fps',marker='marmalade:preference-account:v1',scope='marmalade:account-pref:v1:';
function fixture(owner,values={}){
 class Storage{constructor(data){this.data=new Map(Object.entries(data));}getItem(k){return this.data.get(k)??null;}setItem(k,v){this.data.set(k,String(v));}removeItem(k){this.data.delete(k);}}
 const localStorage=new Storage(values),sessionStorage=new Storage(owner?{[marker]:owner}:{});
 let reloads=0;const window={MarmaladeAddonBridge:{state:{}},MarmaladePortablePreferences:{valid:(k,v)=>k===key&&(v===null||['true','false'].includes(v)),export:()=>{const v=localStorage.getItem(key);return v===null?{}:{[key]:v};}}};
 vm.runInNewContext(src,{window,localStorage,sessionStorage,Storage,document:{getElementById:()=>null,querySelector:()=>null},location:{reload:()=>reloads++},setInterval:()=>{},Date});
 return {window,localStorage,sessionStorage,api:window.MarmaladeAccountPreferences,reloads:()=>reloads};
}
test('guest and two account namespaces remain isolated; room identifiers never scoped',()=>{
 const values={[key]:'true',[scope+a+':'+key]:'false',[scope+b+':'+key]:'true','marmalade:host-room-id':'room'};
 const fa=fixture(a,values),fb=fixture(b,values),guest=fixture(null,values);
 assert.equal(fa.localStorage.getItem(key),'false');assert.equal(fb.localStorage.getItem(key),'true');assert.equal(guest.localStorage.getItem(key),'true');
 fa.localStorage.setItem(key,'true');assert.equal(fa.localStorage.data.get(key),'true');assert.equal(fa.localStorage.data.get(scope+a+':'+key),'true');assert.equal(fa.localStorage.getItem('marmalade:host-room-id'),'room');
});
test('remote reset does not cause repeated reload when startup initializes a default',async()=>{
 const f=fixture(a);f.localStorage.setItem(key,'false');
 await f.api.connect(a,async()=>[{preference_key:key,preference_value:null}]);assert.equal(f.reloads(),0);
});
test('saves changed preferences to the verified owner only',async()=>{
 const f=fixture(a,{[scope+a+':'+key]:'false'});let sent;
 await f.api.connect(a,async()=>[]);f.localStorage.setItem(key,'true');
 await f.api.flush(b,async()=>{throw Error('Wrong owner called');});
 await f.api.flush(a,async(t,q,m,body)=>{sent=body;return [];});
 assert.equal(sent.length,1);assert.equal(sent[0].user_id,a);assert.equal(sent[0].preference_value,'true');
});
test('account change defers reload during playback and never writes to old account',async()=>{
 const f=fixture(a,{[scope+a+':'+key]:'false'});f.window.MarmaladeAddonBridge.state.source='remote';
 await f.api.connect(b,async()=>[{preference_key:key,preference_value:'true'}]);
 assert.equal(f.reloads(),0);assert.equal(f.sessionStorage.getItem(marker),b);f.localStorage.setItem(key,'true');assert.equal(f.localStorage.data.get(scope+a+':'+key),'false');
});

test('network opt-in may use only an authenticated, still-current account scope',async()=>{
 const f=fixture(a,{[scope+a+':'+key]:'false'});
 assert.equal(f.api.verifiedOwner(),null,'cached account marker is not verification');
 await f.api.connect(a,async()=>[]);
 assert.equal(f.api.verifiedOwner(),a);
 f.window.MarmaladeAddonBridge.state.source='remote';
 await f.api.connect(b,async()=>[]);
 assert.equal(f.api.verifiedOwner(),null,'switch pending during playback must not retain old account scope');
 f.api.signOut();assert.equal(f.api.verifiedOwner(),null);
});
