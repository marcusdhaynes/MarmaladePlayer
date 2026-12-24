// Keyless Marmaladeum Android passive publisher qualifier. Never called by a production signer yet.
// The hosting adapter must authenticate the exact GitHub run/attempt, immutable archive,
// successful canonical deployment and permanent APK certificate before calling this pure gate.
import {createPublicKey} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {sha256,canonical,validate,verify,PINNED_B64} from '../shared/sur.mjs';
const SHA=/^[0-9a-f]{40}$/, HEX=/^[0-9a-f]{64}$/;
const KEY='marmaladeum-sur-2026-1', APP='marmaladeum';
const BASE='https://marcusdhaynes.github.io/MarmaladePlayer/sur-v2/objects/';
const ALLOWED=['index.html','favicon.svg','favicon.ico','favicon-32.png',
 'assets/marmalade-icon.webp','assets/marmalade-transparent.png','assets/marmalade-maskable.png',
 'assets/cosmic-02.svg','assets/apple-touch-icon.png','manifest.webmanifest','movie-info.css','movie-info.js',
 'media-library.css','media-library.js','games.css','games.js','assets/onlyframes-official-poster.png',
 'public-movie-info.js','subtitle-codec.js','subtitle-archive.js','settings-layout.css','settings-layout.js',
 'rapid-controls.css','rapid-controls.js','adaptive-brightness.js','standalone-pip.js','subtitle-compact.js',
 'seek-preview.js','subtitle-match.js','subtitle-intelligence.js','subtitle-search.js','relay-config.json',
 'watch-sync-subtitles.js','mkv-decoder-io.js','mkv-asyncify-worker.js','mkv-transcode-worker.js',
 'auto-mkv-audio.js','rolling-buffer.js','internet-sync.js','internet-sync.css'];
const FORBIDDEN=new Set(['sw.js','desktop-native-window.js','native-entry.js']);
function assert(ok,msg){if(!ok)throw new Error(msg);}
function safe(p){return typeof p==='string'&&/^[A-Za-z0-9_./-]{1,512}$/.test(p)&&p.split('/').every(x=>x&&!x.startsWith('.'));}
function read(map,p){assert(map instanceof Map&&Buffer.isBuffer(map.get(p)), 'missing authenticated bytes '+p);return map.get(p);}
function same(a,b,msg){assert(Buffer.isBuffer(a)&&Buffer.isBuffer(b)&&a.equals(b),msg);}
function sorted(map){return [...map.keys()].sort();}
function verifyInventory(factory,raw,approved){
 assert(Buffer.isBuffer(raw)&&raw.length<=256*1024&&sha256(raw)===approved.factoryInventorySha256,'unapproved factory inventory');
 assert(factory instanceof Map&&factory.size>0&&factory.size<=4096,'factory coverage');
 const folded=new Set();const files=sorted(factory).map(path=>{
  assert(safe(path)&&!folded.has(path.toLowerCase()),'invalid factory path'); folded.add(path.toLowerCase());
  const b=read(factory,path);return {path,sizeBytes:b.length,sha256:sha256(b)};
 });
 same(Buffer.from(JSON.stringify({schemaVersion:1,files})),raw,'factory extraction differs from exact embedded inventory');
 assert(factory.has('index.html')&&factory.has('sur-bridge.js'),'factory privilege boundary absent');
 assert(sha256(read(factory,'sur-bridge.js'))===approved.bridgeSha256,'unapproved native bridge');
}
function nativeHtml(raw,source){
 let html=raw.toString('utf8');
 html=html.replace(/\n<meta name="marmalade-native-(?:build|shell)" content="[^"]*">\n/g,'\n');
 assert(/<head\b[^>]*>/i.test(html),'missing native head');
 html=html.replace(/<head\b[^>]*>/i,tag=>tag+'\n<meta name="marmalade-native-build" content="'+source+'">'+
  '\n<meta name="marmalade-native-shell" content="sur">\n<script defer src="./sur-bridge.js"></script>');
 const swGuard=/if \('serviceWorker' in navigator && location\.protocol === 'https:'\)/;
 // Exact approved generated factory must match, whether or not source has this guard.
 if(swGuard.test(html))html=html.replace(swGuard,"if (false && 'serviceWorker' in navigator)");
 return Buffer.from(html);
}
function assetPath(raw){
 if(!raw||/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(raw))return null;
 const u=new URL(raw,'https://release.invalid/');
 if(u.origin!=='https://release.invalid'||u.hash)return null;
 const p=decodeURIComponent(u.pathname.slice(1));
 if(!/^[a-z0-9_./-]+\.(?:js|css|webmanifest|svg|ico|png|webp|jpg|jpeg)$/i.test(p))return null;
 assert(safe(p),'unsafe stamped asset');return p;
}
function stampHtml(raw,commit,normal){
 let html=raw.toString('utf8'),files={};
 html=html.replace(/\n<meta name="marmalade-build" content="[a-f0-9]{40}">\n/g,'');
 assert(/<head\b[^>]*>/i.test(html),'missing web head');
 html=html.replace(/<head\b[^>]*>/i,m=>m+'\n<meta name="marmalade-build" content="'+commit+'">\n');
 const replacements=new Map();
 for(const m of html.matchAll(/\b(?:src|href)\s*=\s*(['"])([^'"]+)\1/gi)){
  const p=assetPath(m[2]);if(!p)continue;
  const digest=files[p]??=sha256(read(normal,p));
  replacements.set(m[0],m[0].replace(m[2],(m[2].startsWith('./')?'./':'')+p+'?v='+digest.slice(0,16)));
 }
 html=html.replace(/\b(?:src|href)\s*=\s*(['"])([^'"]+)\1/gi,m=>replacements.get(m)||m);
 return {html:Buffer.from(html),files};
}
function projection(raw,normal){
 const paths=[...ALLOWED];
 for(const match of raw.toString('utf8').matchAll(/\b(?:src|href)=["']\.\/([^"'?#]+)(?:\?[^"']*)?["']/g)){
  const p=match[1];assert(/^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+$/.test(p)&&safe(p),'unsafe native asset');
  if(!paths.includes(p)&&!FORBIDDEN.has(p))paths.push(p);
 }
 const chosen=new Set(paths.filter(p=>!FORBIDDEN.has(p)&&normal.has(p)));
 for(const p of sorted(normal))if(p.startsWith('vendor/libav-wasm/')){
  assert(safe(p),'invalid vendor path');chosen.add(p);
 }
 assert(chosen.has('index.html')&&chosen.has('vendor/libav-wasm/libav.wasm'),'native projection incomplete');
 return chosen;
}
// Initial signer policy intentionally narrower than native client: PNG only. JPEG/WebP
// must receive equally strict decoder qualification before widening. Require real PNG
// header, bounded dimensions, complete chunks, IDAT/IEND, no trailing polyglot bytes.
// Native BitmapFactory independently checks MIME/dimensions and exact blob hash.
function crc32(b){let c=0xffffffff;for(const v of b){c^=v;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function checkPng(data){
 assert(data.length>=57&&data.length<=25*1024*1024&&data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),'unsafe PNG bytes');
 let off=8,first=true,idat=false,end=false,n=0,w,h,channels;const compressed=[];
 while(off<data.length){assert(++n<=8192&&off+12<=data.length,'PNG chunk bounds');
  const sz=data.readUInt32BE(off),type=data.toString('ascii',off+4,off+8);
  assert(/^[A-Za-z]{4}$/.test(type)&&sz<=data.length-off-12,'PNG malformed chunk');
  assert(crc32(data.subarray(off+4,off+8+sz))===data.readUInt32BE(off+8+sz),'PNG CRC mismatch');
  if(first){assert(type==='IHDR'&&sz===13,'PNG no first IHDR');
   w=data.readUInt32BE(off+8);h=data.readUInt32BE(off+12);
   const depth=data[off+16],color=data[off+17];channels=({0:1,2:3,4:2,6:4})[color];
   assert(depth===8&&channels&&data[off+18]===0&&data[off+19]===0&&data[off+20]===0,'PNG unsupported format');
   assert(w>0&&h>0&&w<=8192&&h<=8192&&w*h<=32*1024*1024,'PNG dimensions rejected');first=false;
  }else assert(type!=='IHDR','PNG duplicate header');
  if(type==='IDAT'){idat=true;compressed.push(data.subarray(off+8,off+8+sz));}
  if(type==='IEND'){assert(sz===0&&idat&&off+12===data.length,'PNG incomplete/trailing bytes');end=true;break;}
  off+=12+sz;
 }
 assert(end,'PNG missing end');
 const stride=w*channels+1, expected=stride*h;
 assert(expected<=128*1024*1024,'PNG decoded budget');
 const decoded=inflateSync(Buffer.concat(compressed),{maxOutputLength:expected});
 assert(decoded.length===expected,'PNG decoded length');
 for(let p=0;p<decoded.length;p+=stride)assert(decoded[p]<=4,'PNG invalid scanline filter');
}
function verifyLive(normal,live,p){same(read(normal,p),read(live,p),'actual public byte mismatch '+p);}
export function qualifyPassiveRelease({approved,factory,factoryInventory,nativeSourceHtml,currentSourceHtml,currentSourceSw,workflowBytes,normal,live,liveCanonical,sourceSha,runNumber,createdAt,publishedFloor=0,previous=null}){
 assert(approved&&SHA.test(approved.nativeSourceSha)&&HEX.test(approved.nativeApkSha256)&&
  HEX.test(approved.factoryInventorySha256)&&HEX.test(approved.bridgeSha256)&&HEX.test(approved.nativeHtmlSha256)&&
  HEX.test(approved.sourceSwSha256)&&HEX.test(approved.workflowSha256)&&
  Number.isInteger(approved.nativeVersionCode)&&approved.nativeVersionCode>0&&Number.isInteger(approved.nativeBundledBuild)&&approved.nativeBundledBuild>=0&&
  typeof approved.publicSpkiB64==='string'&&approved.publicSpkiB64!==PINNED_B64,'unapproved native baseline');
 const pin=Buffer.from(approved.publicSpkiB64,'base64');
 assert(pin.toString('base64')===approved.publicSpkiB64,'invalid public pin encoding');
 const key=createPublicKey({key:pin,format:'der',type:'spki'});
 assert(key.asymmetricKeyType==='ec'&&key.asymmetricKeyDetails?.namedCurve==='prime256v1','app P-256 pin required');
 assert(SHA.test(sourceSha)&&Number.isInteger(runNumber)&&runNumber>0&&runNumber<=1000000000,'invalid exact source/run');
 const buildNumber=1000000+runNumber;
 assert(buildNumber>approved.nativeBundledBuild,'below native bundled floor');
 assert(Number.isInteger(publishedFloor)&&publishedFloor>=0&&buildNumber>publishedFloor,'nonmonotonic build');
 assert(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(createdAt)&&Number.isFinite(Date.parse(createdAt)),'invalid createdAt');
 assert(Buffer.isBuffer(workflowBytes)&&sha256(workflowBytes)===approved.workflowSha256,'normal workflow digest not approved');
 assert(Buffer.isBuffer(nativeSourceHtml)&&sha256(nativeSourceHtml)===approved.nativeHtmlSha256,'native HTML not independently pinned');
 same(currentSourceHtml,nativeSourceHtml,'native-apk-required: source HTML changed');
 assert(Buffer.isBuffer(currentSourceSw)&&sha256(currentSourceSw)===approved.sourceSwSha256,'native-apk-required: service worker source changed');
 verifyInventory(factory,factoryInventory,approved);
 if(previous===null)assert(publishedFloor===0&&approved.genesisApproved===true,'genesis not approved');
 else{
  assert(validate(previous).ok&&previous.appId===APP&&previous.channel==='stable'&&previous.blobBaseUrl===BASE&&previous.signature?.keyId===KEY&&
   verify(previous,{[KEY]:approved.publicSpkiB64})&&previous.buildNumber===publishedFloor,'previous signed stable not authenticated');
  assert(previous.files.length===factory.size,'previous factory mismatch');
  for(const f of previous.files){const b=read(factory,f.path);assert((sha256(b)===f.sha256&&b.length===f.sizeBytes)||/\.png$/i.test(f.path),'previous privileged content changed');}
 }
 same(nativeHtml(nativeSourceHtml,approved.nativeSourceSha),read(factory,'index.html'),'unapproved native factory transformation');
 const projected=projection(currentSourceHtml,normal);projected.add('sur-bridge.js');
 assert(projected.size===factory.size&&[...projected].every(p=>factory.has(p)),'native-apk-required: native path inventory changed');
 const {html,files}=stampHtml(currentSourceHtml,sourceSha,normal);
 same(html,read(normal,'index.html'),'staged web HTML does not exactly match reviewed stamp transform');
 files['index.html']=sha256(html);
 const sw=Buffer.from(currentSourceSw.toString('utf8').replace(/const CACHE\s*=\s*['"]marmalade-shell-[^'"]+['"]\s*;/,"const CACHE = 'marmalade-shell-"+sourceSha+"';"));
 assert(sw.toString().includes("const CACHE = 'marmalade-shell-"+sourceSha+"';"),'unknown cache declaration');
 same(sw,read(normal,'sw.js'),'staged service worker stamp changed');files['sw.js']=sha256(sw);
 for(const p of ['mkv-transcode-worker.js','vendor/libav-wasm/ffmpeg-core/ffmpeg-core.js','vendor/libav-wasm/ffmpeg-core/ffmpeg-core.wasm'])
  if(html.toString().includes('auto-mkv-audio.js')&&normal.has(p))files[p]=sha256(read(normal,p));
 const expectedInfo=Buffer.from(JSON.stringify({commit:sourceSha,files:Object.fromEntries(Object.entries(files).sort(([a],[b])=>a.localeCompare(b,'en')))},null,2)+'\n');
 same(expectedInfo,read(normal,'build-info.json'),'staged build-info mismatch');
 const required=new Set([...projected].filter(p=>p!=='sur-bridge.js'));required.add('sw.js');required.add('build-info.json');
 for(const p of Object.keys(files))required.add(p);
 for(const p of required){verifyLive(normal,live,p);verifyLive(normal,liveCanonical,p);}
 const changedObjects=new Map(),manifestFiles=[];let delta=0,total=0,changed=0;
 for(const p of sorted(factory)){
  let data=read(factory,p);
  if(p!=='index.html'&&p!=='sur-bridge.js'){
   const next=read(normal,p);
   if(!next.equals(data)){
    assert(/\.png$/i.test(p),'native-apk-required: nonapproved passive or executable change '+p);checkPng(next);
    data=next;const h=sha256(data);if(!changedObjects.has(h)){changedObjects.set(h,data);delta+=data.length;}changed++;
   }
  }
  manifestFiles.push({path:p,kind:'interface',sha256:sha256(data),sizeBytes:data.length});total+=data.length;
 }
 assert(delta<=128*1024*1024,'native-apk-required: delta exceeds hard cap');
 if(previous?canonical(previous.files)===canonical(manifestFiles):!changed)return {status:'unchanged-factory-or-stable',sourceSha,noPublication:true};
 const tree=sha256(Buffer.from(manifestFiles.map(x=>x.path+':'+x.sha256).join('\n'))).slice(0,16);
 const manifest={schemaVersion:2,appId:APP,channel:'stable',releaseId:APP+'-'+tree+'-'+buildNumber,version:'1.0.0',
  buildNumber,createdAt,expiresAt:null,minNativeVersion:'1.0.0',minSurVersion:'0.1.0',bridge:{min:1,max:1},entrypoint:'index.html',
  blobBaseUrl:BASE,files:manifestFiles,totalSizeBytes:total,rollout:{percent:100},health:{timeoutMs:8000,requiredChecks:['booted','first-render']}};
 assert(validate(manifest,{rawBytes:Buffer.byteLength(canonical(manifest))}).ok,'computed manifest rejected');
 return {status:'qualified-passive-only',manifest,objects:changedObjects,changed,delta,descriptorSha256:sha256(Buffer.from(canonical(manifest))),
  proof:{appId:APP,keyId:KEY,sourceSha,nativeSourceSha:approved.nativeSourceSha,nativeApkSha256:approved.nativeApkSha256,
  nativeVersionCode:approved.nativeVersionCode,factoryInventorySha256:approved.factoryInventorySha256,workflowSha256:approved.workflowSha256,
  liveFiles:[...required].sort()}};
}
