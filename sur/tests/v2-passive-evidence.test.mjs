import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {qualifyPassiveRelease as qualify} from '../tools/v2-passive-evidence.mjs';
import {sha256,sign,verify,PINNED_B64} from '../shared/sur.mjs';
const N='a'.repeat(40),S='b'.repeat(40),CREATED='2026-12-24T00:00:00Z';
const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
const PIN=publicKey.export({format:'der',type:'spki'}).toString('base64');
const KEY='marmaladeum-sur-2026-1';
const raw=Buffer.from('<html><head></head><body><img src="./assets/a.png"><script src="./movie-info.js"></script></body></html>');
const sw=Buffer.from("const CACHE = 'marmalade-shell-old';\n");
const wf=Buffer.from('reviewed fixture workflow');
const bridge=Buffer.from('/* frozen native bridge */');
function crc32(b){let c=0xffffffff;for(const v of b){c^=v;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function chunk(type,b){const out=Buffer.alloc(b.length+12);out.writeUInt32BE(b.length);out.write(type,4);b.copy(out,8);out.writeUInt32BE(crc32(out.subarray(4,8+b.length)),8+b.length);return out;}
function png(red){const h=Buffer.alloc(13);h.writeUInt32BE(1);h.writeUInt32BE(1,4);h[8]=8;h[9]=6;
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',h),chunk('IDAT',deflateSync(Buffer.from([0,red,20,30,255]))),chunk('IEND',Buffer.alloc(0))]);}
function fixture({next=png(61),run=22}={}){
 const factory=new Map([['index.html',Buffer.from(raw.toString().replace('<head>','<head>\n<meta name="marmalade-native-build" content="'+N+'">\n<meta name="marmalade-native-shell" content="sur">\n<script defer src="./sur-bridge.js"></script>'))],
 ['sur-bridge.js',bridge],['movie-info.js',Buffer.from('// frozen web executable')],['assets/a.png',png(60)],['vendor/libav-wasm/libav.wasm',Buffer.from('fixture wasm')],['assets/marmalade-icon.webp',Buffer.from('frozen fixture webp')]]);
 const factoryInventory=Buffer.from(JSON.stringify({schemaVersion:1,files:[...factory.keys()].sort().map(path=>({path,sizeBytes:factory.get(path).length,sha256:sha256(factory.get(path))}))}));
 const approved={nativeSourceSha:N,nativeApkSha256:'c'.repeat(64),nativeVersionCode:200001,nativeBundledBuild:12,
  factoryInventorySha256:sha256(factoryInventory),bridgeSha256:sha256(bridge),nativeHtmlSha256:sha256(raw),sourceSwSha256:sha256(sw),workflowSha256:sha256(wf),publicSpkiB64:PIN,genesisApproved:true};
 const normal=new Map([...factory].filter(([p])=>p!=='sur-bridge.js'));
 normal.set('assets/a.png',next);
 const refs={'assets/a.png':sha256(next),'movie-info.js':sha256(normal.get('movie-info.js'))};
 const html=Buffer.from(raw.toString().replace('<head>','<head>\n<meta name="marmalade-build" content="'+S+'">\n').replace('./assets/a.png','./assets/a.png?v='+refs['assets/a.png'].slice(0,16)).replace('./movie-info.js','./movie-info.js?v='+refs['movie-info.js'].slice(0,16)));
 normal.set('index.html',html);const stamped=Buffer.from("const CACHE = 'marmalade-shell-"+S+"';\n");normal.set('sw.js',stamped);
 const files={...refs,'index.html':sha256(html),'sw.js':sha256(stamped)};
 normal.set('build-info.json',Buffer.from(JSON.stringify({commit:S,files:Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b,'en')))},null,2)+'\n'));
 return {approved,factory,factoryInventory,nativeSourceHtml:raw,currentSourceHtml:raw,currentSourceSw:sw,workflowBytes:wf,normal,live:new Map(normal),liveCanonical:new Map(normal),sourceSha:S,runNumber:run,createdAt:CREATED};
}
test('exact live raster projection yields only PNG objects and frozen native code',()=>{
 const f=fixture(),q=qualify(f);assert.equal(q.status,'qualified-passive-only');assert.equal(q.objects.size,1);assert.equal(q.changed,1);
 assert.equal(q.manifest.appId,'marmaladeum');assert.equal(q.manifest.files.find(x=>x.path==='index.html').sha256,sha256(f.factory.get('index.html')));
 assert.equal(q.manifest.files.find(x=>x.path==='sur-bridge.js').sha256,sha256(bridge));assert.equal(q.proof.liveFiles.includes('sur-bridge.js'),false);
 assert.equal(q.proof.liveFiles.includes('vendor/libav-wasm/libav.wasm'),true);
 const signed=sign(q.manifest,privateKey,KEY);assert.equal(verify(signed,{[KEY]:PIN}),true);
});
test('already equal stable is a no-op; a real revert publishes monotonic manifest and zero objects',()=>{
 const first=qualify(fixture()),previous=sign(first.manifest,privateKey,KEY),publishedFloor=previous.buildNumber;
 assert.equal(qualify({...fixture({run:23}),previous,publishedFloor}).noPublication,true);
 const revert=qualify({...fixture({next:png(60),run:23}),previous,publishedFloor});
 assert.equal(revert.status,'qualified-passive-only');assert.equal(revert.objects.size,0);assert.equal(revert.manifest.buildNumber,publishedFloor+1);
 assert.equal(qualify(fixture({next:png(60)})).noPublication,true);
});
test('factory mismatch, raw HTML, SW, workflow digest, and public drift fail closed',()=>{
 for(const [message,mutate] of [
 ['native-apk-required: source HTML changed',f=>f.currentSourceHtml=Buffer.concat([raw,Buffer.from('!')])],
 ['native-apk-required: service worker source changed',f=>f.currentSourceSw=Buffer.from('new SW')],
 ['normal workflow digest not approved',f=>f.workflowBytes=Buffer.from('wrong')],
 ['actual public byte mismatch assets/a.png',f=>f.live.set('assets/a.png',png(100))],
 ['actual public byte mismatch assets/a.png',f=>f.liveCanonical.set('assets/a.png',png(100))],
 ['factory extraction differs',f=>f.factory.set('sur-bridge.js',Buffer.from('changed'))],
 ['staged web HTML',f=>f.normal.set('index.html',Buffer.from('wrong'))],
 ['staged build-info',f=>f.normal.set('build-info.json',Buffer.from('{}'))],
 ['native path inventory changed',f=>f.normal.set('vendor/libav-wasm/new.js',Buffer.from('script'))]
 ]){const f=fixture();mutate(f);assert.throws(()=>qualify(f),new RegExp(message));}
});
test('refuse executable or unsupported WebP changes even with byte-identical live and staged payload',()=>{
 const f=fixture();f.normal.set('vendor/libav-wasm/libav.wasm',Buffer.from('changed wasm'));f.live.set('vendor/libav-wasm/libav.wasm',Buffer.from('changed wasm'));f.liveCanonical.set('vendor/libav-wasm/libav.wasm',Buffer.from('changed wasm'));
 assert.throws(()=>qualify(f),/nonapproved passive or executable change/);
 const g=fixture();g.normal.set('assets/marmalade-icon.webp',Buffer.from('changed webp'));g.live.set('assets/marmalade-icon.webp',Buffer.from('changed webp'));g.liveCanonical.set('assets/marmalade-icon.webp',Buffer.from('changed webp'));
 assert.throws(()=>qualify(g),/nonapproved passive or executable change/);
});
test('refuse invalid PNG CRC, trailing bytes, and unsupported dimensions',()=>{
 const bad=png(70);bad[42]^=1;assert.throws(()=>qualify(fixture({next:bad})),/PNG/);
 assert.throws(()=>qualify(fixture({next:Buffer.concat([png(70),Buffer.from('x')])})),/trailing/);
 assert.throws(()=>qualify(fixture({next:Buffer.alloc(90)})),/PNG/);
});
test('reject unknown genesis, legacy pin, invalid prior signature and stale build',()=>{
 let f=fixture();f.approved.genesisApproved=false;assert.throws(()=>qualify(f),/genesis/);
 f=fixture();f.approved.publicSpkiB64=PINNED_B64;assert.throws(()=>qualify(f),/unapproved/);
 const old=sign(qualify(fixture()).manifest,privateKey,'somniel-sur-2026-1');
 assert.throws(()=>qualify({...fixture({run:23}),previous:old,publishedFloor:old.buildNumber}),/previous signed stable/);
 const good=sign(qualify(fixture()).manifest,privateKey,KEY);
 assert.throws(()=>qualify({...fixture(),previous:good,publishedFloor:good.buildNumber}),/nonmonotonic/);
 const forged=structuredClone(good);forged.files[0].sha256='e'.repeat(64);
 assert.throws(()=>qualify({...fixture({run:23}),previous:forged,publishedFloor:forged.buildNumber}),/previous signed stable/);
});
