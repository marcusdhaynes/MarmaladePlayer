/* Rolling seekable movie buffer. No upload or transcoding of video on the host.
 * A dedicated reliable PeerJS channel carries bounded ranges of the currently
 * shared movie only. The guest's existing libav worker remuxes on demand into MSE.
 */
(function(root){
 'use strict';
 const TARGET=180,LOW=3,BLOCK=1024*1024,PART=16*1024,CACHE_LIMIT=24*BLOCK,QUOTA_RETRY_MS=30000;
 const LABEL='marmalade-buffer-v1';
 // One SCTP flow under loss and delay settles well below a 16 Mbit pipe.
 // Extra flows each carry their own window. A fast LAN never opens them.
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const bridge=()=>root?.MarmaladeAddonBridge;
 const keys=new WeakMap(),hostChannels=new Set(),hostLaneInfo=new WeakMap();
 // A far path needs many more flows than a near one: Chrome's data channel
 // moved about 17 KB per round trip per association in our tests, so 300 ms
 // gives about 0.3-0.5 Mbps per lane. NEAR_LANES matches what main used.
 const MAX_LANES=24,NEAR_LANES=8;
 // Memory pressure: a small device, a JS heap past 60% of its limit, or a
 // forced test switch opens fewer lanes, pauses the slow-link disk prefetch,
 // and asks the host to drop the hidden live picture to a low standby.
 const PRESSURE_LANES=6,DISK_PENDING_LIMIT=8*BLOCK;
 // Phones: Chrome on Android reports deviceMemory 4 for most 6-8 GB phones,
 // so on a phone only a measured heap (or the test switch) counts as
 // pressure. A small phone still opens fewer lanes (smallDevice below).
 function mobileDevice(){
   try{
     const n=root?.navigator;
     if(n?.userAgentData&&typeof n.userAgentData.mobile==='boolean'&&n.userAgentData.mobile)return true;
     return /Android|iPhone|iPad|iPod/i.test(n?.userAgent||'')||!!root?.matchMedia?.('(pointer: coarse)').matches;
   }catch{return false;}
 }
 function smallDevice(){
   try{const dm=Number(root?.navigator?.deviceMemory);return dm>0&&dm<=4;}catch{return false;}
 }
 function memoryTight(){
   try{
     if(root?.localStorage?.getItem('marmalade:memory-pressure')==='1')return true;
     if(smallDevice()&&!mobileDevice())return true;
     const m=root?.performance?.memory;
     if(m&&m.jsHeapSizeLimit>0&&m.usedJSHeapSize>.6*m.jsHeapSizeLimit)return true;
   }catch{}
   return false;
 }
 // Lane count: memory pressure, or a small phone (same cap as before).
 function laneTight(){return memoryTight()||smallDevice()&&mobileDevice();}
 let session=null,failedKey='',retryAt=0;
 let subtitleFault=null;
 function isSubtitleHeaderError(reason){
   return /subtitle\s+type\s+is\s+not\s+header/i.test(String(reason||''));
 }
 function subtitleRecoveryAction(reason,alreadyTried,hasAlternate){
   if(!isSubtitleHeaderError(reason))return 'normal';
   return !alreadyTried&&hasAlternate?'alternate':'live';
 }
 // Phone copy (phone guests only): the host re-encodes its movie into a
 // buffered 1080p H.264 copy sized to this phone's link (phone-copy.js).
 // Its fragments live at addresses in a virtual file, so the same lanes
 // carry them. A desktop guest never asks for it and the host never offers it.
 const PHONE='p:',PHONE_SIZE=2**52,PHONE_COPY_URL='phone-copy.js?v=20261202-phone-copy';
 function phoneMediaSource(){
   const MS=root?.MediaSource||root?.ManagedMediaSource;
   try{return MS&&typeof MS.isTypeSupported==='function'&&MS.isTypeSupported('video/mp4; codecs="avc1.640028,mp4a.40.2"')?MS:null;}catch{return null;}
 }
 function phoneOffer(o){
   const st=bridge()?.state;
   if(!validOffer(o)||st?.phoneCopyHost!==true||!mobileDevice()||st.phoneCopyFailed===o.id||!phoneMediaSource())return o;
   try{if(root.localStorage.getItem('marmalade:phone-copy')==='off')return o;}catch{}
   return {id:PHONE+o.id,name:o.name,size:PHONE_SIZE,parallelRanges:o.parallelRanges,phone:true,of:o.id};
 }
 function ahead(ranges,time){
   for(let i=0;i<(ranges?.length||0);i++)
     if(ranges.start(i)<=time+.08&&ranges.end(i)>time)return ranges.end(i)-time;
   return 0;
 }
 // A host seek can land in an older retained range while a newer segment is
 // in flight. Only reuse the decoder cursor within the same contiguous range.
 function changedWindow(ranges,from,to){
   if(Math.abs(to-from)<=2)return false;
   const end=ahead(ranges,from);
   return !end||!ahead(ranges,to)||Math.abs(from+end-to-ahead(ranges,to))>.08;
 }
 function goal(time,duration){
   const paused=bridge()?.state?.hostPlaying===false;
   return Math.max(0,Math.min((paused?TARGET*2:TARGET)+5,duration-time));
 }
 function playable(ranges,time,duration){return ahead(ranges,time)>=Math.min(LOW,goal(time,duration))-.05;}
 function validRange(offset,length,total){
   return Number.isSafeInteger(offset)&&Number.isSafeInteger(length)&&offset>=0&&length>0&&length<=BLOCK&&offset<total&&length<=total-offset;
 }
 // A second-tier, encrypted temporary range cache. The key is only in RAM:
 // browser crashes cannot leave readable movie data behind. Storage is optional
 // and bounded; MSE playable-buffer quota remains a separate browser limit.
 async function openDiskCache(env,limit=128*BLOCK){
   if(!env?.caches||!env.crypto?.subtle||!env.crypto.randomUUID||!env.Response||!env.URL||!env.location)return null;
   const prefix='marmalade-range-v1-',name=prefix+Date.now()+'-'+env.crypto.randomUUID();
   let cache,key;
   try{
     key=await env.crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
     // Remove abandoned encrypted caches only; do not touch other app caches.
     const stale=Date.now()-24*60*60*1000;
     for(const n of await env.caches.keys()){
       if(n.startsWith(prefix)&&Number(n.slice(prefix.length).split('-')[0])<stale)
         await env.caches.delete(n).catch(()=>{});
     }
     cache=await env.caches.open(name);
   }catch{return null;}
   const entries=new Map();let bytes=0,pending=0,closed=false,tail=Promise.resolve();
   const url=offset=>new env.URL('/__marmalade_temporary_range__/'+offset,env.location.origin).href;
   const queue=fn=>{const next=tail.then(fn);tail=next.catch(()=>{});return next;};
   return {
     get size(){return bytes;},
     get pending(){return pending;},
     get:offset=>queue(async()=>{
       if(closed||!entries.has(offset))return null;
       try{
         const res=await cache.match(url(offset));if(!res)throw Error('Cache entry evicted');
         const data=new Uint8Array(await res.arrayBuffer());
         const clear=await env.crypto.subtle.decrypt({name:'AES-GCM',iv:data.subarray(0,12)},key,data.subarray(12));
         const result=new Uint8Array(clear);
         if(result.length!==entries.get(offset))throw Error('Invalid cached range');
         entries.delete(offset);entries.set(offset,result.length);return result;
       }catch{
         bytes-=entries.get(offset)||0;entries.delete(offset);
         await cache.delete(url(offset)).catch(()=>{});return null;
       }
     }),
     // Each queued write holds its block until it is encrypted. Never let
     // fire-and-forget evictions pile up more than DISK_PENDING_LIMIT.
     put:(offset,data)=>{
       if(closed||entries.has(offset)||data.byteLength>limit)return Promise.resolve(false);
       if(pending+data.byteLength>DISK_PENDING_LIMIT)return Promise.resolve(false);
       pending+=data.byteLength;
       return queue(async()=>{
       try{
         while(entries.size&&bytes+data.byteLength>limit){
           const k=entries.keys().next().value;
           await cache.delete(url(k));bytes-=entries.get(k);entries.delete(k);
         }
         const iv=env.crypto.getRandomValues(new Uint8Array(12));
         const cipher=new Uint8Array(await env.crypto.subtle.encrypt({name:'AES-GCM',iv},key,data));
         if(closed)return false;
         const packed=new Uint8Array(iv.length+cipher.length);packed.set(iv);packed.set(cipher,iv.length);
         await cache.put(url(offset),new env.Response(packed));
         entries.set(offset,data.byteLength);bytes+=data.byteLength;return true;
       }catch{return false;}
       finally{pending-=data.byteLength;}
       });
     },
     close:()=>{closed=true;return queue(async()=>{entries.clear();bytes=0;key=null;await env.caches.delete(name).catch(()=>{});});}
   };
 }
 // Shared chunk admission with round-robin turns across viewers.
 // A congested connection waits outside this scheduler, so other guests continue.
 // Charge short chunks as a full part to bound tiny-request abuse too.
 function createTransferScheduler({rate=32*BLOCK,burst=256*1024,maxPending=64,now=Date.now,sleep=delay}={}){
   let tokens=burst,last=now(),running=false;
   const queue=[];
   let turn=0;
   const lastServed=new Map();
   async function drain(){
     if(running)return;
     running=true;
     try{
       while(queue.length){
         // Rotate between viewers, not individual SCTP lanes. A distant viewer
         // with 24 lanes must not take 24 turns before a one-lane viewer.
         let index=0,oldest=Infinity;
         const pending=new Set();
         for(let i=0;i<queue.length;i++){
           const guest=queue[i].guest;
           if(pending.has(guest))continue;
           pending.add(guest);
           const served=lastServed.get(guest)??0;
           if(served<oldest){index=i;oldest=served;}
         }
         // Keep only pending viewers and the immediately preceding turn. A
         // departing viewer cannot leave unbounded scheduling state behind.
         for(const [guest,served] of lastServed)
           if(served!==turn&&!pending.has(guest))lastServed.delete(guest);
         const job=queue[index];
         if(!job.allowed()){queue.splice(index,1);job.resolve(false);continue;}
         const time=now(),elapsed=Math.max(0,time-last);
         last=Math.max(last,time);
         const currentRate=typeof rate==='function'?rate():rate;
         const safeRate=Math.max(PART,Math.min(32*BLOCK,Number(currentRate)||PART));
         // Bound stored tokens to the current pacing budget, not yesterday's
         // healthy-link burst allowance.
         tokens=Math.min(burst,Math.max(PART,safeRate/16),tokens+elapsed*safeRate/1000);
         if(tokens<job.cost){
           await sleep(Math.min(250,Math.max(1,Math.ceil((job.cost-tokens)*1000/safeRate))));
           continue;
         }
         queue.splice(index,1);tokens-=job.cost;lastServed.set(job.guest,++turn);
         try{job.send();job.resolve(true);}catch(e){job.reject(e);}
       }
     }catch(e){for(const job of queue.splice(0))job.reject(e);}
     finally{running=false;}
   }
   return (bytes,allowed,send,guest=null)=>{
     const cost=Math.max(PART,bytes);
     if(!Number.isSafeInteger(bytes)||bytes<=0||bytes>PART||cost>burst||queue.length>=maxPending)
       return Promise.reject(Error('Host transfer budget unavailable'));
     return new Promise((resolve,reject)=>{queue.push({cost,allowed,send,guest,resolve,reject});void drain();});
   };
 }
 // Adapt the amount queued per guest, not their chosen video resolution.
 // The shared scheduler remains the hard aggregate admission bound.
 function createTransferWindow({min=128*1024,max=512*1024,initial=256*1024}={}){
   let limit=initial,healthy=0;
   return {
     get limit(){return limit;},
     observe(waitMs){
       if(waitMs>=250){limit=Math.max(min,Math.floor(limit*.75/PART)*PART);healthy=0;}
       else if(waitMs===0){if(++healthy>=16){limit=Math.min(max,limit+PART);healthy=0;}}
       else healthy=0;
       return limit;
     }
   };
 }
 function transferCongestionError(){const e=Error('Movie transfer queue stopped draining');e.code='TRANSFER_CONGESTION';return e;}
 function armChannelBackpressure(conn){
   const channel=conn?.dataChannel;
   if(!channel||channel.marmaladeBackpressure)return;
   channel.marmaladeBackpressure=true;
   try{channel.bufferedAmountLowThreshold=256*1024;}catch{}
 }
 async function waitTransferCapacity(conn,window,allowed,{now=Date.now,sleep=delay,idleMs=20000,maxMs=90000}={}){
   armChannelBackpressure(conn);
   const start=now();let progress=start;
   const measure=()=>({bytes:Math.max(0,Number(conn.dataChannel?.bufferedAmount)||0),messages:Math.max(0,Number(conn.bufferSize)||0)});
   let prior=measure();
   while(allowed()){
     const next=measure(),time=now();
     if(next.bytes<=window.limit-PART&&next.messages<32){
       window.observe(Math.max(0,time-start));return true;
     }
     // No new application data is submitted during this wait. Either queue
     // shrinking indicates drain progress, but the hard deadline still caps it.
     if(next.bytes<prior.bytes||next.messages<prior.messages)progress=time;
     prior=next;
     if(time-start>=maxMs||time-progress>=idleMs)throw transferCongestionError();
     await sleep(12);
   }
   return false;
 }
 // Buffer traffic yields to measured RTP quality rather than the reverse.
 // This controller is shared across all bulk lanes/guests, so parallel
 // connections cannot evade the room's live-stream protection.
 function createLivePriorityBudget({now=Date.now,initial=2*BLOCK,min=128*1024,max=32*BLOCK,interval=2000}={}){
   let rate=initial,last=now(),healthy=0;
   return (samples,hasLive)=>{
     if(!hasLive){rate=initial;healthy=0;last=now();return max;}
     const time=now();
     if(time-last<interval)return rate;
     last=time;
     const fresh=samples.filter(s=>s&&time-s.at<=6000&&time>=s.at);
     if(fresh.some(s=>s.pressure)){
       healthy=0;rate=Math.max(min,Math.floor(rate*.5));
     }else if(fresh.length&&fresh.every(s=>s.healthy)){
       // Probe cautiously on real links; fast local links may grow faster.
       healthy++;
       if(healthy>=2)rate=Math.min(max,Math.round(rate*(fresh.every(s=>s.local)?2:1.2)));
     }else{healthy=0;rate=Math.min(rate,initial);}
     return rate;
   };
 }
 const livePriorityBudget=createLivePriorityBudget({now:()=>root?.performance?.now?.()??Date.now()});
 function roomTransferRate(){
   const state=bridge()?.state;
   // A guest that is fetching the original file is switching away from its
   // live picture. Loss on that picture is mostly its own file download, so it
   // must not halve the file it is waiting for: on the far 300 ms link that
   // feedback cut the whole transfer to about 1.8 Mbps and the guest never
   // left the 540p live picture. Other guests' live pictures stay protected.
   const fetching=new Set();
   for(const c of hostChannels)if(c.open)fetching.add(hostLaneInfo.get(c)?.entry);
   const entries=[...(state?.connections?.values()||[])].filter(e=>e.conn?.open&&e.call&&!e.localMirror&&!fetching.has(e));
   let rate=livePriorityBudget(entries.map(e=>e.liveTransferHealth),entries.length>0);
   // Do not cap every viewer's transfer by the slowest viewer's measured
   // leftover. The live-only viewers above retain aggregate protection;
   // each bulk connection still obeys transport backpressure and fair pacing.
   // During initial buffering the host reduces that viewer's competing RTP
   // budget, allowing useful movie bytes to overtake the playhead.
   if(state)state.originalFileRateLimit=rate;
   return rate;
 }
 const scheduleHostPart=createTransferScheduler({rate:roomTransferRate,now:()=>root?.performance?.now?.()??Date.now()});
 const MAX_BULK_GUESTS=32;
 function hostSource(state){
   if(state?.source==='file'&&state.file?.size)return state.file;
   if(state?.source==='native'&&state.nativeBufferSource?.length)return state.nativeBufferSource;
   return null;
 }
 function offer(){
   const a=bridge(),s=a?.state,file=hostSource(s);
   if(!s||s.role!=='host'||!s.broadcasting||!s.fileReady||!file||s.allowOriginalBuffer===false)return null;
   if(!keys.has(file))keys.set(file,crypto.randomUUID?.()||Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join(''));
   return {id:keys.get(file),size:file.size||file.length,name:file.name,parallelRanges:MAX_LANES};
 }
 const phoneCopies=new Map();let phoneSweep=0;
 function closePhone(entry){
   const p=phoneCopies.get(entry);if(!p)return;
   phoneCopies.delete(entry);p.closed=true;void p.ready.then(c=>c.close(),()=>{});
   if(!phoneCopies.size){clearInterval(phoneSweep);phoneSweep=0;}
 }
 function phoneFor(entry,o){
   const a=bridge(),file=hostSource(a?.state);
   let p=phoneCopies.get(entry);
   if(p&&(p.offerId!==o.id||p.file!==file)){closePhone(entry);p=null;}
   if(p)return p;
   p={offerId:o.id,file,copy:null,closed:false,
     read:(offset,count)=>{if(!p.copy)throw Error('Phone copy not ready');return p.copy.read(offset,count);}};
   const log=m=>{try{a.roomLog?.('phone-copy',m);}catch{}};
   p.ready=import(new URL(PHONE_COPY_URL,document.baseURI).href).then(m=>m.createPhoneCopy({source:file,base:document.baseURI,log,
     linkBps:()=>entry.fileLink&&Date.now()-entry.fileLink.at<15000?entry.fileLink.fileBps:0})).then(c=>{
       if(p.closed){void c.close();throw Error('Phone copy closed');}
       p.copy=c;log('Phone copy '+c.width+'x'+c.height+' '+c.codec+' from '+c.status().source+', starting at '+Math.round(c.bitrate/1e3)+' kbps');return c;
     },e=>{log('Phone copy failed: '+String(e?.message||e).slice(0,160));throw e;});
   p.ready.catch(()=>{});
   phoneCopies.set(entry,p);
   if(!phoneSweep)phoneSweep=setInterval(()=>{
     const st=bridge()?.state,o2=offer();
     for(const [e,q] of [...phoneCopies])if(st?.connections?.get(e.conn?.peer)!==e||!e.conn?.open||o2?.id!==q.offerId||hostSource(st)!==q.file)closePhone(e);
   },5000);
   return p;
 }
 async function answerPhone(p,m,reply){
   try{
     const c=await p.ready;let r;
     if(m.op==='init')r=await c.init(Math.max(0,Number(m.time)||0));
     else if(m.op==='seg')r=await c.segment(Number.isSafeInteger(m.after)?{after:m.after}:{time:Math.max(0,Number(m.time)||0)});
     else r={error:'Unknown phone copy request'};
     reply({type:'phone-reply',id:m.id,...r});
   }catch(e){reply({type:'phone-reply',id:m.id,error:String(e?.message||e).slice(0,200)});}
 }
 function validOffer(o){return o&&typeof o.id==='string'&&o.id.length<=100&&typeof o.name==='string'&&o.name.length<=512&&Number.isSafeInteger(o.size)&&o.size>0;}
 function hostChannel(conn){
   if(conn.label!==LABEL)return false;
   const a=bridge(),o=offer(),entry=a?.state.connections.get(conn.peer);
   const phone=!!(o&&entry?.device?.phoneCopyOk&&conn.metadata?.id===PHONE+o.id);
   if(!o||!entry?.conn.open||conn.metadata?.id!==o.id&&!phone){conn.close();return true;}
   const file=phone?phoneFor(entry,o):hostSource(a.state),total=phone?PHONE_SIZE:o.size;
   const lane=conn.metadata?.lane??0;
   if(!Number.isInteger(lane)||lane<0||lane>=MAX_LANES){conn.close();return true;}
   const primary=()=>[...hostChannels].find(c=>c.peer===conn.peer&&c.open&&hostLaneInfo.get(c)?.lane===0&&hostLaneInfo.get(c)?.entry===entry&&!!hostLaneInfo.get(c)?.phone===phone);
   // On a long path the guest's extra lanes can reach the host through
   // signaling before the host side of lane 0 has finished opening. Accept a
   // lane while that lane 0 is still opening; every read still requires an
   // open lane 0 through authorized().
   const primaryRegistered=()=>[...hostChannels].some(c=>c.peer===conn.peer&&hostLaneInfo.get(c)?.lane===0&&hostLaneInfo.get(c)?.entry===entry&&!!hostLaneInfo.get(c)?.phone===phone);
   if(lane!==0&&!primary()&&!primaryRegistered()){conn.close();return true;}
   for(const prior of [...hostChannels]){
     if(prior.peer===conn.peer&&(lane===0||hostLaneInfo.get(prior)?.lane===lane))prior.close();
   }
   // The aggregate channel limit is unchanged; additional lanes are optional.
   if(hostChannels.size>=MAX_BULK_GUESTS){conn.close();return true;}
   hostLaneInfo.set(conn,phone?{lane,entry,phone:true}:{lane,entry});hostChannels.add(conn);
   let busy=false,invalid=0,lastId=0,queue=[],serving=0,abortId=0;
   const window=createTransferWindow();
   const authorized=()=>conn.open&&hostChannels.has(conn)&&a.state.connections.get(conn.peer)===entry&&entry.conn.open&&(lane===0||!!primary())&&offer()?.id===o.id&&
     (phone?phoneCopies.get(entry)===file&&hostSource(a.state)===file.file:hostSource(a.state)===file);
   const reply=m=>{if(authorized())conn.send(m);};
   const serve=async m=>{
     // Read and release one small slice at a time. A multi-gigabyte movie
     // is never copied into one ArrayBuffer, and each slice is droppable
     // as soon as the data channel has accepted it.
     armChannelBackpressure(conn);
     serving=m.id;
     for(let pos=0;pos<m.length;){
       if(abortId===m.id||!authorized())return false;
       if(!await waitTransferCapacity(conn,window,authorized,{now:()=>root?.performance?.now?.()??Date.now()}))return false;
       const count=Math.min(PART,m.length-pos);
       const readAt=m.offset+pos;
       let part=new Uint8Array(await (file.read?file.read(readAt,count):file.slice(readAt,readAt+count).arrayBuffer()));
       if(part.length!==count){part=null;throw Error('Short file read');}
       const payload=part;
       part=null;
       const offset=pos;
       pos+=count;
       const stillWanted=()=>authorized()&&abortId!==m.id;
       if(!await scheduleHostPart(payload.length,stillWanted,()=>reply({type:'part',id:m.id,offset,bytes:payload}),entry))return false;
     }
     reply({type:'done',id:m.id});
     return true;
   };
   conn.on('data',async m=>{
     if(!authorized()){conn.close();return;}
     if(phone&&m?.type==='phone'&&Number.isSafeInteger(m.id)){void answerPhone(file,m,reply);return;}
     if(m?.type!=='read'||!Number.isSafeInteger(m.id)||m.id<=lastId||!validRange(m.offset,m.length,total)){
       if(++invalid>=8)conn.close();return;
     }
     invalid=0;
     // The current block, the prefetched next block, and a seek that arrives
     // during both all have to be served. Dropping the seek left the guest
     // waiting out a 30s range timeout, so the refill after a channel
     // replacement never built a three-minute window.
     if(busy){
       // Phone copy fragments sit 16 MB apart in the virtual file and are
       // fetched several at a time, in order: queue them, never treat one as a seek.
       if(phone){if(queue.length>=12){if(++invalid>=8)conn.close();return;}queue.push(m);lastId=m.id;return;}
       const far=Math.abs(m.offset-(queue[0]?.offset??m.offset))>BLOCK;
       if(far){
         abortId=serving;
         for(const pending of queue.splice(0))reply({type:'failed',id:pending.id});
         queue.push(m);lastId=m.id;return;
       }
       if(queue.length>=2){if(++invalid>=8)conn.close();return;}
       queue.push(m);lastId=m.id;return;
     }
     busy=true;
     const failQueued=()=>{for(const pending of queue.splice(0))try{reply({type:'failed',id:pending.id});}catch{}};
     try{
       let next=m;
       while(next&&authorized()){
         const message=next;
         lastId=Math.max(lastId,message.id);
         try{
           if(!await serve(message)){
             if(abortId===message.id&&authorized()){
               // A replacement seek is already queued. Reject only the old
               // read and continue serving the newest request immediately.
               reply({type:'failed',id:message.id});
             }else{failQueued();return;}
           }
         }catch(e){
           // A stalled transport is recoverable; a file read error is not.
           // Close only the bulk channel so the guest can retry the decoder read.
           if(e?.code==='TRANSFER_CONGESTION'){try{conn.close();}catch{}}
           else try{reply({type:'failed',id:message.id});}catch{}
           failQueued();
           return;
         }
         next=queue.shift();
       }
     }finally{busy=false;}
   });
   const release=()=>{
     hostChannels.delete(conn);
     if(lane===0)for(const c of [...hostChannels])if(c.peer===conn.peer&&hostLaneInfo.get(c)?.entry===entry&&!!hostLaneInfo.get(c)?.phone===phone)try{c.close();}catch{}
   };
   conn.on('close',release);
   conn.on('error',()=>{release();try{conn.close();}catch{}});
   return true;
 }
 function closeHost(){const file=hostSource(bridge()?.state);if(file)keys.delete(file);for(const conn of hostChannels)try{conn.close();}catch{}hostChannels.clear();for(const e of [...phoneCopies.keys()])closePhone(e);}
 function current(s){const a=bridge();return session===s&&!s.closed&&a?.state.role==='guest'&&a.state.guestConn===s.control&&!a.state.localVerified;}
 function send(s,m){if(s.control.open)try{s.control.send(m);}catch{}}
 function cancel(s){
   s.closed=true;clearInterval(s.timer);clearInterval(s.laneTimer);clearTimeout(s.kickTimer);
   for(const req of s.requests.values()){clearTimeout(req.timer);req.reject(Error('Buffer session cancelled'));}
   s.requests.clear();s.cache.clear();
   void s.disk?.close();s.disk=null;
   closeAux(s);try{s.conn?.close();}catch{}
   try{Promise.resolve(s.remuxer?.destroy?.()).catch(()=>{});}catch{}
   if(s.url)URL.revokeObjectURL(s.url);
   if(s.stagingVideo){s.stagingVideo.removeAttribute('src');s.stagingVideo.load();s.stagingVideo.remove();s.stagingVideo=null;}
   if(s.stagingUrl){URL.revokeObjectURL(s.stagingUrl);s.stagingUrl=null;}
 }
 function retryBufferDelay(reason,wasReady){
   if(/codec unavailable|unknown movie duration|decoder unavailable|no playable tracks|no longer available/i.test(String(reason)))return 60000;
   return wasReady?5000:15000;
 }
 function stop(fallback=false,reason=''){
   const s=session;if(!s)return;
   if(fallback)try{bridge().state.lastBufferStop={reason:String(reason).slice(0,160),phone:!!s.phone,at:Date.now()};}catch{}
   const a=bridge();
   // Retain the current picture before the old MediaSource is revoked.
   if(s.attached&&a?.state.source==='buffered-guest')a.holdGuestPicture?.();
   session=null;cancel(s);
   if(!a)return;
   if(s.attached&&a.state.source==='buffered-guest'){
     a.state.bufferedMode=false;a.state.waitingForBuffer=false;
     a.media.pause();a.media.removeAttribute('src');a.media.srcObject=null;a.media.load();
     if(s.remoteOff)a.media.disableRemotePlayback=false;
     a.state.source=null;
   }
   if(fallback&&a.state.role==='guest'&&a.state.guestConn===s.control&&!a.state.localVerified){
     const action=subtitleRecoveryAction(reason,subtitleFault?.id===s.offer.id,!s.phone&&s.workerKind==='standard'&&s.ready);
     failedKey=s.offer.id;retryAt=Date.now()+retryBufferDelay(reason,s.ready);
     if(action!=='normal'){
       subtitleFault={id:s.offer.id,alternate:action==='alternate',blocked:action==='live'};
       if(action==='live')retryAt=Infinity;
     }
     send(s,{type:'buffered-file-active',id:s.offer.id,active:false});
     if(!a.state.activateGuestLive?.())send(s,{type:'requestmedia',reason:'buffered-file-fallback'});
     if(action==='normal')a.notify?.('Original-file buffer recovering; live standby used when connected. '+String(reason).slice(0,100));
     else console.warn('Original-file decoder subtitle metadata fault; preserving live playback',reason);
   }
 }
 // A healthy-looking RTC channel can silently stop delivering data.
 // Reset the idle watchdog on validated progress, never beyond the hard cap.
 const RANGE_IDLE_MS=30000,RANGE_MAX_MS=120000;
 function rangeDeadline(start,last){return Math.min(start+RANGE_MAX_MS,last+RANGE_IDLE_MS);}
 function rangeTimeoutError(){const error=Error('Movie range stopped progressing');error.code='RANGE_TIMEOUT';return error;}
 function recoverableRangeFailure(error,channel,currentChannel,reconnecting){
   return error?.code==='RANGE_TIMEOUT'||channel!==currentChannel||!channel?.open||reconnecting;
 }
 // Preserve validated contiguous bytes across a recoverable range failure.
 function interruptedRange(error,req){
   error.prefix=req.bytes.slice(0,Math.min(req.received,req.bytes.length-1));
   return error;
 }
 async function resumeRange(offset,length,request,canRetry,restore){
   const result=new Uint8Array(length);let written=0;
   for(let attempt=0;;attempt++){
     try{
       const remaining=new Uint8Array(await request(offset+written,length-written));
       if(remaining.length!==length-written)throw Error('Incomplete movie range');
       result.set(remaining,written);return result.buffer;
     }catch(error){
       if(attempt>=2||!canRetry(error))throw error;
       const prefix=error.prefix;
       if(prefix instanceof Uint8Array&&prefix.length<length-written){result.set(prefix,written);written+=prefix.length;}
       await restore();
     }
   }
 }
 function transferHealth(s,time){
   const elapsed=Math.max(0,time-(s.lastTransferAt??time));
   const pending=s.requests?.size||0;
   return {receivedBytes:s.receivedBytes||0,rangeRetries:s.rangeRetries||0,
     pendingRanges:pending,transferIdleMs:pending?elapsed:0,
     goodputBps:pending||elapsed<5000?(s.goodputBps??null):null};
 }
 // Phone guest: ask the host's phone copy for the init segment or the next
 // fragment, then fetch its bytes over the lanes like any file range.
 function phoneAsk(s,m){
   return new Promise((resolve,reject)=>{
     const c=s.conn;if(!current(s)||!c?.open)return reject(Error('Media transfer closed'));
     const id=++s.sequence;if(!s.phoneAsks)s.phoneAsks=new Map();
     const timer=setTimeout(()=>{s.phoneAsks.delete(id);reject(Error('Phone copy did not answer'));},60000);
     s.phoneAsks.set(id,{channel:c,resolve:v=>{clearTimeout(timer);resolve(v);},reject:e=>{clearTimeout(timer);reject(e);}});
     try{c.send({type:'phone',id,...m});}catch(e){clearTimeout(timer);s.phoneAsks.delete(id);reject(e);}
   });
 }
 // The link rate the copy is sized to: bytes over the time at least one
 // fragment was downloading (idle gaps between fragments do not count).
 function phoneRate(s,bytes,start){
   const now=root?.performance?.now?.()??Date.now();
   if(!s.phoneBusy){s.phoneBusy={since:start,bytes:0,active:0};}
   s.phoneBusy.bytes+=bytes;
   const span=now-s.phoneBusy.since;
   if(span>=1500){
     const r=s.phoneBusy.bytes*8000/span;
     s.playFileBps=s.playFileBps==null?r:s.playFileBps*.6+r*.4;
     s.phoneBusy.since=now;s.phoneBusy.bytes=0;
   }
 }
 async function phoneBytes(s,offset,size){
   const start=root?.performance?.now?.()??Date.now();
   if(!s.phoneActive)s.phoneActive=0;
   if(!s.phoneActive++&&s.phoneBusy){s.phoneBusy.since=start;s.phoneBusy.bytes=0;}
   try{
     const out=new Uint8Array(size),parts=[];
     for(let at=0;at<size;at+=BLOCK){const n=Math.min(BLOCK,size-at),k=at;parts.push(fetchBlock(s,offset+k,n).then(b=>out.set(new Uint8Array(b),k)));}
     await Promise.all(parts);
     phoneRate(s,size,start);
     return out.buffer;
   }finally{s.phoneActive--;}
 }
 // Up to PHONE_DEPTH fragments download at once, in order, so round trips
 // and the host's encode never leave the link idle between fragments.
 const PHONE_DEPTH=3;
 function phoneEnqueue(s,from){
   const meta=phoneAsk(s,{op:'seg',...from}).then(r=>{
     if(r.error)throw Error(r.error);
     if(r.stale||r.end)return r;
     if(!Number.isSafeInteger(r.offset)||!Number.isSafeInteger(r.size)||r.size<=0||r.size>64*BLOCK)throw Error('Invalid phone copy fragment');
     return r;
   });
   const item={meta,data:meta.then(r=>r.stale||r.end?null:phoneBytes(s,r.offset,r.size))};
   item.data.catch(()=>{});
   s.phoneQ.push(item);
   return item;
 }
 function phoneFill(s){
   const q=s.phoneQ,last=q.at(-1);
   if(!last||q.length>=PHONE_DEPTH)return;
   void last.meta.then(r=>{if(s.phoneQ===q&&q.at(-1)===last&&r.seq!=null&&!r.finished&&current(s)){phoneEnqueue(s,{after:r.seq});phoneFill(s);}},()=>{});
 }
 async function phoneSegment(s,from){
   if(from||!s.phoneQ?.length){s.phoneQ=[];phoneEnqueue(s,from||(s.phoneLast!=null?{after:s.phoneLast}:{time:position(s)}));}
   phoneFill(s);
   let q=s.phoneQ,item=q.shift(),r=await item.meta;
   // Behind the host (the buffer ran dry and the room moved on): fragments
   // the playhead already passed are skipped and the download restarts a few
   // seconds ahead of the host, so the copy can take over again. Read in
   // order, the copy stayed behind the host for the rest of the weak link test.
   const host=Number(bridge()?.expectedHostTime?.());
   if(!from&&s.phoneQ===q&&Number.isFinite(host)&&r.seq!=null&&Number.isFinite(r.pts)&&r.pts+(r.duration||0)<host+1){
     s.phoneLead=Math.min(40,(s.phoneLead||8)+4);
     trace(s,'phone copy behind host at '+Math.round(host)+' s, restarting '+s.phoneLead+' s ahead');
     s.phoneQ=q=[];phoneEnqueue(s,{time:s.duration>1?Math.min(s.duration-1,host+s.phoneLead):host+s.phoneLead});
     phoneFill(s);item=q.shift();r=await item.meta;
   }
   if(r.stale){s.phoneLast=null;if(s.phoneQ===q)s.phoneQ=[];return {data:new ArrayBuffer(0)};}
   if(r.end){if(s.phoneQ===q)s.phoneQ=[];return {data:new ArrayBuffer(0),finished:true};}
   const data=await item.data;
   s.phoneLast=r.seq;s.phoneKbps=r.kbps;
   if(r.duration>0){s.phoneBytes=(s.phoneBytes||0)+r.size;s.phoneSeconds=(s.phoneSeconds||0)+r.duration;}
   if(s.phoneQ===q)phoneFill(s);
   return {data,pts:r.pts,duration:r.duration,finished:!!r.finished};
 }
 function phoneRemote(s){
   return {
     async init(){
       const r=await phoneAsk(s,{op:'init',time:Math.max(0,bridge()?.expectedHostTime?.()||0)});
       if(r.error)throw Error(r.error);
       if(!Number.isSafeInteger(r.size)||r.size<=0||r.size>BLOCK)throw Error('Invalid phone copy header');
       const data=await phoneBytes(s,r.offset||0,r.size);
       s.phoneInfo={width:r.width,height:r.height,video:r.video};
       // The live picture drops to a small standby while the copy loads.
       send(s,{type:'phone-copy-loading',id:s.offer.id});
       trace(s,'phone copy '+r.width+'x'+r.height+' '+r.video);
       return {data,timestampOffset:Number(r.timestampOffset)||0,info:{input:{duration:r.duration},output:{videoMimeType:r.video,audioMimeType:r.audio}}};
     },
     seek:t=>phoneSegment(s,{time:t}),
     read:()=>phoneSegment(s,null),
     destroy(){}
   };
 }
 function request(s,offset,length,channel=s.conn){
   if(!current(s)||!channel?.open||!validRange(offset,length,s.offer.size))return Promise.reject(Error('Invalid or disconnected range'));
   return new Promise((resolve,reject)=>{
     const now=()=>root?.performance?.now?.()??Date.now();
     const id=++s.sequence,req={bytes:new Uint8Array(length),received:0,resolve,reject,timer:0,started:now(),channel,offset};
     s.lastTransferAt=req.started;
     req.arm=()=>{
       clearTimeout(req.timer);
       const deadline=rangeDeadline(req.started,now());
       req.timer=setTimeout(()=>{
         if(s.requests.get(id)!==req)return;
         s.requests.delete(id);reject(interruptedRange(rangeTimeoutError(),req));
       },Math.max(0,deadline-now()));
     };
     req.arm();
     s.requests.set(id,req);
     try{channel.send({type:'read',id,offset,length});}catch(e){clearTimeout(req.timer);s.requests.delete(id);reject(e);}
   });
 }
 function receive(s,m,channel){
   if(m?.type==='phone-reply'){const q=s.phoneAsks?.get(m.id);if(q&&q.channel===channel){s.phoneAsks.delete(m.id);q.resolve(m);}return;}
   const req=s.requests.get(m?.id);if(!req||req.channel!==channel)return;
   const finish=(error)=>{
     clearTimeout(req.timer);s.requests.delete(m.id);
     if(error){req.reject(error);return;}
     const elapsed=Math.max(1,(root?.performance?.now?.()??Date.now())-req.started);
     if(!s.laneRates)s.laneRates=new WeakMap();
     const rate=req.received*8000/elapsed,prior=s.laneRates.get(channel);
     s.laneRates.set(channel,prior==null?rate:prior*.65+rate*.35);
     req.resolve(req.bytes.buffer);
   };
   if(m.type==='part'){
     const b=m.bytes instanceof ArrayBuffer?new Uint8Array(m.bytes):ArrayBuffer.isView(m.bytes)?new Uint8Array(m.bytes.buffer,m.bytes.byteOffset,m.bytes.byteLength):null;
     if(!b||!b.length||b.length>PART||m.offset!==req.received||req.received+b.length>req.bytes.length){finish(Error('Invalid movie range'));return;}
     if(!req.received){
       const wait=(root?.performance?.now?.()??Date.now())-req.started;
       s.firstPartMs=s.firstPartMs==null?wait:Math.min(s.firstPartMs,wait);
     }
     req.bytes.set(b,req.received);req.received+=b.length;
     s.receivedBytes=(s.receivedBytes||0)+b.length;noteReceived(s,b.length);
     s.lastTransferAt=root?.performance?.now?.()??Date.now();
     req.arm();
   }else if(m.type==='done'){finish(req.received===req.bytes.length?null:Error('Incomplete movie range'));}
   else if(m.type==='failed')finish(Error('Host could not read movie range'));
 }
 // Keep an in-flight decoder read alive while its transport is replaced.
 // Rejecting a read here can permanently fault the worker even if MSE survived.
 async function requestRecoverable(s,offset,length){
   let channel;
   return resumeRange(offset,length,(at,count)=>{
     if(!current(s))throw Error('Buffer session cancelled');
     channel=s.conn;return request(s,at,count);
   },error=>current(s)&&recoverableRangeFailure(error,channel,s.conn,s.reconnecting),async()=>{
     s.rangeRetries=(s.rangeRetries||0)+1;await reconnect(s);
   });
 }
 // Assign more bytes to a faster lane, while leaving a bounded probe on
 // each slower lane. Avoid a single slow transport holding an equal third.
 function splitRange(offset,length,lanes,rates=[]){
   // More than eight lanes only exist on a far path; give each a smaller
   // piece so a 1 MB block spreads across all of them.
   const min=lanes>8?32*1024:128*1024,n=Math.max(1,Math.min(lanes,Math.max(1,Math.floor(length/min))));
   const known=rates.slice(0,n).filter(x=>Number.isFinite(x)&&x>0);
   const baseline=known.length?Math.min(...known):1;
   const weights=Array.from({length:n},(_,i)=>Math.max(1,Math.min(4,(Number.isFinite(rates[i])&&rates[i]>0?rates[i]:baseline)/baseline)));
   const total=weights.reduce((sum,x)=>sum+x,0),reserve=Math.min(min,length),extra=length-reserve*n;
   const parts=[];let pos=0,allocated=0;
   for(let i=0;i<n;i++){
     allocated+=weights[i];
     const end=i===n-1?length:reserve*(i+1)+Math.floor(extra*allocated/total);
     parts.push({offset:offset+pos,length:end-pos});pos=end;
   }
   return parts;
 }
 function recordBlockGoodput(s,length,elapsed){
   if(length<=0||!Number.isFinite(elapsed)||elapsed<=0)return;
   const rate=length*8000/Math.max(1,elapsed);
   s.goodputBps=s.goodputBps==null?rate:s.goodputBps*.65+rate*.35;
 }
 // A block is only usable once its slowest piece lands. When half the pieces
 // are in and a piece is still out after twice the median time (at least
 // 750 ms), ask an idle lane for the same piece too and keep whichever copy
 // arrives first, so one slow lane cannot hold up the in-order prefix.
 async function readParallel(offset,length,lanes,request,recover,rates=[],hedge=null,clock=()=>root?.performance?.now?.()??Date.now()){
   const pieces=splitRange(offset,length,lanes.length,rates),out=new Uint8Array(length);
   const t0=clock(),times=[];
   const slots=pieces.map((p,i)=>{
     const slot={resolved:false,hedged:false,pending:0};
     slot.promise=new Promise((resolve,reject)=>{
       slot.add=q=>{slot.pending++;Promise.resolve(q).then(v=>{if(!slot.resolved){slot.resolved=true;times.push(clock()-t0);slot.at=clock()-t0;resolve(v);}},e=>{if(--slot.pending===0&&!slot.resolved)reject(e);});};
     });
     slot.add(request(p.offset,p.length,lanes[i]));
     return slot;
   });
   let timer=null;
   if(typeof hedge==='function'&&pieces.length>=4){
     timer=setInterval(()=>{
       if(times.length<Math.ceil(pieces.length/2)||times.length===pieces.length)return;
       const sorted=[...times].sort((a,b)=>a-b),median=sorted[sorted.length>>1];
       if(clock()-t0<Math.max(750,2*median))return;
       slots.forEach((slot,i)=>{
         if(slot.resolved||slot.hedged)return;
         let q=null;try{q=hedge(pieces[i],lanes[i]);}catch{}
         if(q){slot.hedged=true;slot.add(q);}
       });
     },150);
   }
   let results;
   try{results=await Promise.allSettled(slots.map(x=>x.promise));}finally{if(timer)clearInterval(timer);}
   readParallel.lastSlowestMs=Math.max(0,...slots.map(x=>x.at||0));
   readParallel.lastHedges=slots.filter(x=>x.hedged).length;
   for(let i=0;i<pieces.length;i++){
     const p=pieces[i],result=results[i];
     const bytes=new Uint8Array(result.status==='fulfilled'?result.value:await recover(p,result.reason,lanes[i]));
     if(bytes.length!==p.length)throw Error('Incomplete movie range');
     out.set(bytes,p.offset-offset);
   }
   return out.buffer;
 }
 function rejectChannelRequests(s,conn){
   for(const [id,q] of [...(s.phoneAsks||[])])if(q.channel===conn){s.phoneAsks.delete(id);q.reject(Error('Media transfer closed'));}
   for(const [id,req] of s.requests)if(req.channel===conn){
     clearTimeout(req.timer);s.requests.delete(id);
     req.reject(interruptedRange(Error('Movie transfer disconnected'),req));
   }
 }
 function closeAux(s){
   const channels=[...(s.aux?.values()||[])];s.aux?.clear();
   for(const c of channels){rejectChannelRequests(s,c);try{c.close();}catch{}}
 }
 // A short join timeline for the room readout and CI diagnostics.
 function trace(s,ev){
   if(!s)return;if(!s.timeline)s.timeline=[];
   const t=Math.round((root?.performance?.now?.()??Date.now())-(s.t0||0));
   s.timeline.push(t+' '+ev);if(s.timeline.length>60)s.timeline.splice(10,1);
 }
 // The file lanes' own selected candidate pair is the path that matters.
 // Room-wide samples are a fallback, and are ignored when they are
 // implausibly small next to the first reply the lanes actually waited for
 // (CI reported 1 ms on a 300 ms path while lanes moved 0.25 Mbps each).
 function linkRttMs(s){
   if(Number.isFinite(s?.laneRttMs)&&s.laneRttMs>=1&&s.laneRttMs<30000)return s.laneRttMs;
   const st=bridge()?.state,floor=Number.isFinite(s?.firstPartMs)?s.firstPartMs/4:0;
   const samples=[st?.localClockBestRtt,st?.observedRtt].filter(n=>Number.isFinite(n)&&n>0&&n<30000&&n>=floor);
   return samples.length?Math.min(...samples):null;
 }
 async function sampleLaneRtt(s){
   const pc=s?.conn?.peerConnection;
   if(!pc?.getStats||s.rttSampling)return;
   s.rttSampling=true;
   try{
     const stats=await pc.getStats();let selected=null,pair=null;
     stats.forEach(x=>{if(x.type==='transport'&&x.selectedCandidatePairId)selected=x.selectedCandidatePairId;});
     stats.forEach(x=>{if(x.type==='candidate-pair'&&(selected?x.id===selected:x.state==='succeeded'&&x.nominated))pair=x;});
     const rtt=Number(pair?.currentRoundTripTime)*1000;
     if(Number.isFinite(rtt)&&rtt>0)s.laneRttMs=Math.round(rtt);
   }catch{}finally{s.rttSampling=false;}
 }
 function movieBps(s){
   if(s.phone)return 0;
   const d=s.duration||bridge()?.state?.sharedDuration||0;
   return d>0&&s.offer?.size>0?s.offer.size*8/d:0;
 }
 // Tell the host how fast the original file really arrives while the movie
 // plays (only while ranges are moving), and whether this guest is on it.
 function reportFileLink(s){
   const a=bridge(),now=root?.performance?.now?.()??Date.now();
   if(now-(s.t0||0)<3000)return;
   if(!s.phone&&a?.state?.hostPlaying!==false&&s.requests?.size){
     const r=receiveMbps(s)*1e6;
     if(r>0)s.playFileBps=s.playFileBps==null?r:s.playFileBps*.6+r*.4;
   }
   if(s.playFileBps==null)return;
   const onFile=!!(s.ready&&s.attached&&!a.state.bufferShowingLive);
   send(s,{type:'file-link',fileBps:Math.round(s.playFileBps),liveBps:Math.round(a.state.guestInboundBitrate||0),movieBps:Math.round(movieBps(s)),onFile,memoryTight:memoryTight()});
 }
 // Honest receive rate: bytes that actually arrived in the last 4 s.
 function noteReceived(s,bytes){
   const t=root?.performance?.now?.()??Date.now();
   if(!s.recv)s.recv=[];
   s.recv.push([t,bytes]);
   while(s.recv.length&&t-s.recv[0][0]>4000)s.recv.shift();
 }
 function receiveMbps(s){
   const t=root?.performance?.now?.()??Date.now(),list=(s.recv||[]).filter(x=>t-x[0]<=4000);
   if(!list.length)return 0;
   const span=Math.max(1000,t-Math.min(list[0][0],t-1000));
   return Math.round(list.reduce((n,x)=>n+x[1],0)*8/span/10)/100;
 }
 function parallelLaneCount(s){
   // The first-byte wait of a range includes one round trip, so it stands in
   // until the WebRTC stats report one.
   const rtt=linkRttMs(s)??(s?.firstPartMs!=null?s.firstPartMs:null);
   // Each SCTP association keeps its own loss-limited window, so N lanes carry
   // roughly N times one lane on a lossy or distant path. A 200 ms+ path opens
   // them at once. Any other path opens them only after a measured slow block,
   // which includes the shaped 90 ms room test (one lane there moved about
   // 1.3 Mbps, eight lanes about 5 Mbps). A fast LAN stays on one lane.
   const tight=laneTight();
   // A phone copy is only offered to phone guests, whose links are the weak
   // ones; one lane carried about 1.2 Mbps of a 3 Mbps lossy link (weak link
   // test), so the copy opens its lanes at once.
   if(s?.phone)return tight?PRESSURE_LANES:NEAR_LANES;
   if(rtt!=null&&rtt>=180)return tight?PRESSURE_LANES:MAX_LANES;
   if((s?.receivedBytes||0)>=256*1024&&s?.goodputBps>0&&s.goodputBps<8e6)return tight?PRESSURE_LANES:NEAR_LANES;
   return 1;
 }
 async function ensureParallelLanes(s){
   const now=Date.now();
   if(!current(s)||s.reconnecting||!s.conn?.open)return;
   const cap=Math.min(MAX_LANES,parallelLaneCount(s),Number(s.offer.parallelRanges)||1);
   // Lanes that are already open stay open; closing them on a lower sample
   // threw away the throughput they had just measured.
   if(cap<2)return;
   if(now<(s.nextLaneAttempt||0))return;
   if(s.laneSetup)return;
   s.nextLaneAttempt=now+4000;
   const primary=s.conn;
   // Open only the lanes that are missing. Re-opening every lane on each
   // attempt replaced open, working lanes with new unopened ones, so a read
   // never saw more than the first lane, and on a 300 ms path the new lanes
   // were replaced again before their handshake finished.
   const missing=[];
   for(let lane=1;lane<cap;lane++){
     const c=s.aux?.get(lane);
     if(c?.open||c&&Date.now()-(c.marmaladeStartedAt||0)<10000)continue;
     missing.push(lane);
   }
   if(!missing.length)return;
   s.laneSetup=(async()=>{
     await Promise.all(missing.map(lane=>openChannel(s,lane).catch(error=>{
       s.laneFailures=(s.laneFailures||0)+1;s.laneError=String(error?.message||error).slice(0,80);
       if(s.conn!==primary)return;
       const c=s.aux?.get(lane);
       s.aux?.delete(lane);
       if(c){rejectChannelRequests(s,c);try{c.close();}catch{}}
     })));
   })().finally(()=>{s.laneSetup=null;});
 }
 async function chooseLanes(s,length=0){
   if(!current(s)||s.reconnecting||!s.conn?.open)return [s.conn];
   await ensureParallelLanes(s);
   const open=()=>[s.conn,...(s.aux?.values()||[])].filter(c=>c?.open);
   // A large read waits up to 3 s for lanes that are still opening. On a
   // 300 ms path that is shorter than one 256 KB step on a single lane.
   if(length>=256*1024&&s.laneSetup&&open().length<2&&parallelLaneCount(s)>1){
     await Promise.race([s.laneSetup.catch(()=>{}),delay(3000)]);
     if(!current(s)||s.reconnecting||!s.conn?.open)return [s.conn];
   }
   // Under memory pressure fewer slices are in flight at once.
   return laneTight()?open().slice(0,PRESSURE_LANES):open();
 }
 function mayBeFar(s){
   const rtt=linkRttMs(s)??s?.firstPartMs??null;
   return rtt==null||rtt>=50;
 }
 function parallelRange(s,offset,length,lanes){
   return readParallel(offset,length,lanes,(at,count,c)=>request(s,at,count,c),async(p,error,c)=>{
     if(!current(s)||!recoverableRangeFailure(error,c,c===s.conn?s.conn:(c.open?c:null),s.reconnecting))throw error;
     if(c===s.conn&&error.code==='RANGE_TIMEOUT'){await reconnect(s);}
     else if(c!==s.conn){try{c.close();}catch{}}
     if(s.reconnectTask)await s.reconnectTask;
     s.rangeRetries=(s.rangeRetries||0)+1;
     const prefix=error.prefix instanceof Uint8Array?error.prefix:new Uint8Array(0);
     const result=new Uint8Array(p.length),used=Math.min(prefix.length,p.length-1);
     result.set(prefix.subarray(0,used));
     result.set(new Uint8Array(await requestRecoverable(s,p.offset+used,p.length-used)),used);
     return result.buffer;
   },lanes.map(c=>s.laneRates?.get(c)),(p,slow)=>{
     // Only a lane with nothing queued: the host treats a read more than
     // 1 MB from its queue head as a seek and drops that queue.
     if(memoryTight())return null;
     const busy=new Map();
     for(const req of s.requests.values())busy.set(req.channel,(busy.get(req.channel)||0)+1);
     const idle=[s.conn,...(s.aux?.values()||[])].filter(c=>c?.open&&c!==slow&&(busy.get(c)||0)===0)
       .sort((x,y)=>(s.laneRates?.get(y)||0)-(s.laneRates?.get(x)||0))[0];
     if(!idle)return null;
     s.hedges=(s.hedges||0)+1;
     return request(s,p.offset,p.length,idle);
   }).then(buf=>{
     if(!s.ready)trace(s,'block '+Math.round(offset/1024)+'K slowest '+Math.round(readParallel.lastSlowestMs)+'ms hedged '+readParallel.lastHedges);
     return buf;
   });
 }
 function fetchBlock(s,offset,length){
   if(!s.inflight)s.inflight=new Map();
   const pending=s.inflight.get(offset);
   if(pending)return pending;
   const job=(async()=>{
     if(s.reconnectTask)await s.reconnectTask;
     const start=root?.performance?.now?.()??Date.now();
     let lanes=await chooseLanes(s,length);
     let result;
     if(lanes.length<2&&length>=512*1024&&mayBeFar(s)){
       // On a path that may be far, read a single-lane block in 256 KB steps
       // and switch the rest to all lanes as soon as they open. One 1 MB read
       // on one 300 ms lane took about 15 s and held the guest on the live
       // picture through the whole join.
       const out=new Uint8Array(length);let done=0;
       while(done<length){
         if(done&&length-done>=256*1024)lanes=await chooseLanes(s,length-done);
         if(lanes.length>=2&&length-done>=256*1024){
           const rest=parallelRange(s,offset+done,length-done,lanes);prefetchTail(s,offset);
           out.set(new Uint8Array(await rest),done);done=length;break;
         }
         // The first step is small: lanes usually finish opening during it
         // (CI: 0.9 s), and a 256 KB step on one 0.25 Mbps lane took 8 s.
         const n=Math.min(done?256*1024:64*1024,length-done);
         // If that step is slow once other lanes are open, fetch the whole
         // remainder over them instead. CI (9feffc4): lane 0 began on a fast
         // path, its first step then sat 19 s at 0.4 Mbps after the path
         // changed, while 23 open lanes idled behind it.
         let stepDone=false;
         const step=requestRecoverable(s,offset+done,n).then(b=>({b}),e=>({e}));
         const others=(async()=>{
           const t=Date.now();
           for(;;){
             await delay(250);
             if(stepDone||!current(s))return null;
             const open=[...(s.aux?.values()||[])].filter(c=>c?.open);
             if(open.length>=2&&Date.now()-t>Math.max(1500,3*(linkRttMs(s)||300)))return open;
           }
         })();
         const first=await Promise.race([step,others]);stepDone=true;
         if(first&&first.e)throw first.e;
         if(first&&first.b){out.set(new Uint8Array(first.b),done);done+=n;continue;}
         if(!first)throw Error('Buffer session cancelled');
         s.stepSwitches=(s.stepSwitches||0)+1;trace(s,'step '+Math.round((offset+done)/1024)+'K slow, '+first.length+' lanes take over');
         out.set(new Uint8Array(await parallelRange(s,offset+done,length-done,first)),done);done=length;
       }
       result=out.buffer;
     }else if(lanes.length<2||length<256*1024)result=await requestRecoverable(s,offset,length);
     else{const whole=parallelRange(s,offset,length,lanes);prefetchTail(s,offset);result=await whole;}
     recordBlockGoodput(s,length,(root?.performance?.now?.()??Date.now())-start);
     return result;
   })();
   s.inflight.set(offset,job);
   job.finally(()=>{if(s.inflight?.get(offset)===job)s.inflight.delete(offset);}).catch(()=>{});
   return job;
 }
 // Before the decoder starts it reads the header, then the index at the end
 // of the file (WebM cues), and only then the playhead. Fetch the tail right
 // after the header's slices are sent, so each lane holds one header slice
 // and one tail slice (the host treats a far read behind a queued one as a
 // seek and drops its queue, so nothing else is queued here).
 function prefetchTail(s,offset){
   if(s.phone)return;
   if(offset!==0||s.ready||!(s.offer.size>2*BLOCK))return;
   prefetchBlock(s,Math.floor((s.offer.size-1)/BLOCK)*BLOCK,0);
 }
 function prefetchBlock(s,at,keep){
   if(!(at>=0)||at>=s.offer.size||s.cache.has(at)||s.inflight?.has(at))return;
   void fetchBlock(s,at,Math.min(BLOCK,s.offer.size-at)).then(buf=>{
     if(!current(s)||s.cache.has(at))return;
     const next=new Uint8Array(buf);
     s.cache.set(at,next);s.cacheBytes+=next.length;
     while(s.cacheBytes>CACHE_LIMIT){
       const key=s.cache.keys().next().value;
       if(key===at||key===keep)break;
       const evicted=s.cache.get(key);s.cacheBytes-=evicted.length;s.cache.delete(key);
       if(s.disk)void s.disk.put(key,evicted);
     }
   }).catch(()=>{});
 }
 async function read(s,offset,size){
   if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(size)||offset<0||size<0||size>16*BLOCK)throw Error('Invalid decoder read');
   if(!s.ready)trace(s,'read '+Math.round(offset/1024)+'K+'+Math.round(size/1024)+'K');
   const out=await readRange(s,offset,size);
   if(!s.ready)trace(s,'got '+Math.round(offset/1024)+'K');
   return out;
 }
 async function readRange(s,offset,size){
   evictStaleCache(s);
   const length=Math.max(0,Math.min(size,s.offer.size-offset));
   const out=new Uint8Array(length);let written=0;
   // Serialize decoder requests; each admitted lane permits one outstanding range.
   while(written<length){
     if(!current(s))throw Error('Buffer session cancelled');
     const pos=offset+written,start=Math.floor(pos/BLOCK)*BLOCK;
     let block=s.cache.get(start);
     if(!block){
       const expected=Math.min(BLOCK,s.offer.size-start);
       block=await s.disk?.get(start);
       if(!block||block.length!==expected){
         if(!current(s))throw Error('Buffer session cancelled');
         // On a far path with one lane, a prefetched next block shares that
         // lane and doubles the wait for the block the decoder needs now. CI
         // join: the header block took 15 s while its follower used the lane.
         const lanesOpen=[s.conn,...(s.aux?.values()||[])].filter(c=>c?.open).length;
         // The header block fetches the file's tail instead (see fetchBlock).
         if((lanesOpen>=2||!mayBeFar(s))&&!(start===0&&!s.ready))prefetchBlock(s,start+expected,start);
         const downloaded=await fetchBlock(s,start,expected);
         const warmed=s.cache.get(start);
         block=warmed instanceof Uint8Array&&warmed.length===expected?warmed:new Uint8Array(downloaded);
       }
       if(!current(s))throw Error('Buffer session cancelled');
       if(s.cache.get(start)!==block){
         s.cache.set(start,block);s.cacheBytes+=block.length;
         while(s.cacheBytes>CACHE_LIMIT){const k=s.cache.keys().next().value,evicted=s.cache.get(k);s.cacheBytes-=evicted.length;s.cache.delete(k);if(s.disk)await s.disk.put(k,evicted);}
       }else{s.cache.delete(start);s.cache.set(start,block);}
     }else{s.cache.delete(start);s.cache.set(start,block);}
     const count=Math.min(length-written,block.length-(pos-start));
     out.set(block.subarray(pos-start,pos-start+count),written);written+=count;
   }
   return out.buffer;
 }
 function update(buffer,fn){
   return new Promise((resolve,reject)=>{
     const clear=()=>{buffer.removeEventListener('updateend',ok);buffer.removeEventListener('error',bad);buffer.removeEventListener('abort',bad);clearTimeout(timer);};
     const ok=()=>{clear();resolve();},bad=()=>{clear();reject(Error('Media buffer update failed'));};
     const timer=setTimeout(bad,12000);
     buffer.addEventListener('updateend',ok);buffer.addEventListener('error',bad);buffer.addEventListener('abort',bad);
     try{fn();}catch(e){clear();reject(e);}
   });
 }
 function timeByte(s,time){
   const size=s.offer?.size||0,duration=s.duration||0;
   if(!(size>0)||!(duration>0))return 0;
   return Math.max(0,Math.min(size-1,Math.floor(Math.max(0,time)/duration*size)));
 }
 function evictStaleCache(s){
   if(s.phone)return;
   const duration=s.duration||0,size=s.offer?.size||0;
   if(!(duration>1)||!(size>0)||!s.cache?.size)return;
   const playByte=timeByte(s,position(s));
   const keepFrom=Math.max(0,playByte-Math.floor(45/duration*size));
   for(const key of [...s.cache.keys()]){
     if(key+BLOCK<keepFrom){
       const evicted=s.cache.get(key);
       s.cacheBytes-=evicted?.length||0;
       s.cache.delete(key);
       if(evicted&&s.disk)void s.disk.put(key,evicted);
     }
   }
 }
 function cancelFarReads(s,time){
   if(s.phone)return;
   const focus=timeByte(s,time);
   for(const [id,req] of s.requests){
     if(Math.abs((req.offset||0)-focus)<=2*BLOCK)continue;
     clearTimeout(req.timer);s.requests.delete(id);
     const error=Error('Seek superseded');error.code='SEEK';
     req.reject(error);
   }
   if(s.inflight){
     for(const key of [...s.inflight.keys()])if(Math.abs(key-focus)>2*BLOCK)s.inflight.delete(key);
   }
 }
 async function warmIdle(s){
   if(s.phone)return;
   if(!current(s)||s.warming||!s.offer)return;
   const playing=bridge()?.state?.hostPlaying!==false;
   const time=position(s);
   const cushion=ahead(s.buffer?.buffered,time);
   if(playing&&cushion<20)return;
   if(!playing&&cushion<6)return;
   s.warming=true;
   try{
     const targets=[time-30,time-10,time+10,time+30];
     if(!playing)targets.push(time+120,time+300,time+600);
     const chapters=bridge()?.state?.chapterStarts;
     if(Array.isArray(chapters)){
       for(const start of chapters){
         if(Math.abs(start-time)>8&&Math.abs(start-time)<900)targets.push(start);
       }
     }
     for(const target of targets){
       if(!current(s)||target<1||target>=s.duration-1)continue;
       const start=Math.floor(timeByte(s,target)/BLOCK)*BLOCK;
       if(s.cache.has(start)||s.inflight?.has(start))continue;
       const expected=Math.min(BLOCK,s.offer.size-start);
       const cached=await s.disk?.get(start);
       if(cached?.length===expected)continue;
       const bytes=new Uint8Array(await fetchBlock(s,start,expected));
       if(!current(s))return;
       if(s.disk)await s.disk.put(start,bytes);
       else if(!s.cache.has(start)&&s.cacheBytes+bytes.length<=CACHE_LIMIT){
         s.cache.set(start,bytes);s.cacheBytes+=bytes.length;
       }
     }
   }catch{}
   finally{s.warming=false;}
 }
 async function prune(s,time,aggressive=false){
   const ranges=s.buffer.buffered,remove=[];
   // Keep about 30s behind the playhead and one target window ahead.
   // A few extra seconds absorb a keyframe that starts just inside the window.
   const paused=bridge()?.state?.hostPlaying===false;
   const back=Math.max(0,time-(aggressive?2:paused?90:45)),end=time+(paused?TARGET*2:TARGET)+8;
   for(let i=0;i<ranges.length;i++){
     const a=ranges.start(i),b=ranges.end(i);
     if(a<back-.5)remove.push([a,Math.min(b,back)]);
     if(b>end+.5)remove.push([Math.max(a,end),b]);
   }
   for(const [a,b] of remove)if(current(s)&&b>a)await update(s.buffer,()=>s.buffer.remove(a,b));
 }
 function kick(s,ms=0){
   if(!current(s)||!s.buffer||s.preparing)return;
   clearTimeout(s.kickTimer);s.kickTimer=setTimeout(()=>void pump(s),ms);
 }
 function position(s){return Math.max(0,Math.min(Math.max(0,s.duration-.02),bridge().expectedHostTime()));}
 async function pump(s){
   if(!current(s)||!s.buffer||s.running||s.buffer.updating||s.reconnecting)return;
   evictStaleCache(s);
   const a=bridge(),v=a.media,time=position(s);
   const available=ahead(s.buffer.buffered,time);
    // Recover the target gradually after a browser quota event; do not permanently lock a room to the first observed limit.
    if(s.capacity<TARGET+5&&Date.now()>=(s.quotaRetryAt||0)){
      s.capacity=Math.min(TARGET+5,Math.max(LOW,s.capacity+5));s.quotaRetryAt=Date.now()+QUOTA_RETRY_MS;
    }
    if(a.state.hostPlaying===false)s.capacity=Math.max(s.capacity,Math.min(TARGET*2+5,goal(time,s.duration)));
    const wanted=Math.min(s.capacity,goal(time,s.duration));
   if(available>=wanted-.15){void warmIdle(s);kick(s,200);return;}
   s.running=true;
   try{
     if(s.seenRevision!=null&&s.seenRevision!==a.state.hostSyncVersion)cancelFarReads(s,time);
     s.seenRevision=a.state.hostSyncVersion;
     await prune(s,time);
     if(!current(s))return;
     // A seek outside the downloaded window starts at the new playhead;
     // a seek within it reuses the existing segments. Refill even while paused.
     const reset=s.cursor===null||(!available&&Math.abs(time-s.cursor)>2)||
       (available>0&&Math.abs(time+available-s.cursor)>8);
     const revision=a.state.hostSyncVersion;
     const chunk=reset?await s.remuxer.seek(available?time+available:time):await s.remuxer.read();
     if(!current(s))return;
     const latest=position(s);
     if(revision!==a.state.hostSyncVersion&&changedWindow(s.buffer.buffered,time,latest)){
       s.cursor=null;kick(s);return;
     }
     if(chunk?.data?.byteLength){
       try{await update(s.buffer,()=>s.buffer.appendBuffer(chunk.data));}
       catch(e){
         if(e.name!=='QuotaExceededError')throw e;
         await prune(s,latest,true);
         try{await update(s.buffer,()=>s.buffer.appendBuffer(chunk.data));}
         catch(e2){
           if(e2.name!=='QuotaExceededError')throw e2;
           // Device MSE quota is a hard limit; report actual buffered seconds.
           s.capacity=Math.max(LOW,ahead(s.buffer.buffered,latest)-.25);s.quotaRetryAt=Date.now()+QUOTA_RETRY_MS;
           s.cursor=null;kick(s,500);return;
         }
       }
       if(!current(s))return;
       const ranges=s.buffer.buffered;
       if(revision!==a.state.hostSyncVersion&&changedWindow(ranges,time,position(s))){
         s.cursor=null;kick(s);return;
       }
       const covered=ahead(ranges,latest);
       if(covered>0)s.cursor=latest+covered;
       else {
         // Keep reading forward from a keyframe just behind the playhead.
         // Seeking again emits another one-second fragment and never closes the hole.
         let follow=false;
         for(let i=0;i<ranges.length;i++){
           const end=ranges.end(i);
           if(end<=latest+.25&&latest-end<20)follow=true;
         }
         s.cursor=follow?latest:null;
       }
       s.emptyReads=0;
       if(!s.ready&&playable(ranges,latest,s.duration)){
         s.ready=true;send(s,{type:'buffered-file-active',id:s.offer.id,active:true});
         send(s,{type:'buffer-status',ready:playable(ranges,latest,s.duration)});
         // Keep live media transport connected without a second audio sink.
       }
       a.updateBufferDisplay();a.recoveryCheck();a.updateQualityHint?.();void a.syncSeekablePlayback();
     }else if(++s.emptyReads>6&&goal(latest,s.duration)>.5&&ahead(s.buffer.buffered,latest)<.1){
       throw Error('No playable segments at requested time');
     }
     if(chunk?.finished&&ahead(s.buffer.buffered,latest)<wanted-.5)s.cursor=null;
     kick(s,chunk?.data?.byteLength?0:300);
   }catch(e){if(current(s)){if(e?.code==='SEEK'){s.cursor=null;kick(s);}else if(s.reconnecting||!s.conn?.open){s.cursor=null;void reconnect(s);}else stop(true,e.message);}}
   finally{s.running=false;}
 }
 async function openChannel(s,lane=0){
   const a=bridge(),conn=a.state.peer.connect(s.control.peer,{label:LABEL,reliable:true,metadata:{id:s.offer.id,lane}});
   conn.marmaladeStartedAt=Date.now();
   if(lane===0)s.conn=conn;
   else{if(!s.aux)s.aux=new Map();s.aux.set(lane,conn);}
   const active=()=>lane===0?s.conn===conn:s.aux?.get(lane)===conn;
   conn.on('data',m=>{if(active())receive(s,m,conn);});
   const lost=()=>{
     if(!current(s)||!active())return;
     rejectChannelRequests(s,conn);
     if(lane!==0){s.aux.delete(lane);return;}
     if(s.buffer)void reconnect(s);
   };
   conn.on('close',lost);conn.on('error',lost);
   await new Promise((resolve,reject)=>{
     const timer=setTimeout(()=>reject(Error('Media transfer connection timed out')),10000);
     conn.on('open',()=>{clearTimeout(timer);if(lane<2||lane%8===0)trace(s,'lane'+lane+' open');resolve();});conn.on('error',e=>{clearTimeout(timer);reject(e);});conn.on('close',()=>{clearTimeout(timer);reject(Error('Media transfer closed'));});
   });
 }
 function reconnect(s){
   if(!current(s))return;
   if(!s.reconnectTask){
     s.reconnectTask=restoreChannel(s).finally(()=>{s.reconnectTask=null;});
   }
   return s.reconnectTask;
 }
 async function restoreChannel(s){
   s.reconnecting=true;
   // Keep already appended A/V available while the bulk channel reconnects.
   // A data interruption does not discard the guest's downloaded window.
   const deadline=Date.now()+150000;
   for(let attempt=0;attempt<5&&current(s);attempt++){
     try{
       closeAux(s);const old=s.conn;s.conn=null;
       if(old){rejectChannelRequests(s,old);try{old.close();}catch{}}
       await delay(attempt?Math.min(3000,400*2**attempt):0);
       if(!current(s))return;
       // Do not spend attempts while signaling or room registration is down.
       const roomReady=()=>s.control.open&&bridge()?.state.peer?.open&&!bridge()?.state.peer?.disconnected&&root.navigator?.onLine!==false;
       while(current(s)&&!roomReady()&&Date.now()<deadline)await delay(150);
       if(!current(s))return;
       if(!roomReady()||Date.now()>=deadline)break;
       await openChannel(s);
       if(!current(s))return;
       s.cursor=null;s.reconnecting=false;kick(s);return;
     }catch{}
   }
   if(current(s))stop(true,'Media transfer could not reconnect');
 }
 // Prepare real MSE ranges on a detached-output element before replacing
 // the visible player. Keep the bounded remuxed chunks to initialize its
 // permanent MediaSource; never move a MediaSource between video elements.
 function preflightPlayable(ranges,time,duration){
   // More runway than the ordinary 3-second resume floor prevents
   // repeated source changes as soon as the first playable chunk arrives.
   return ahead(ranges,time)>=Math.max(0,Math.min(3,duration-time)-.05);
 }
 // When the file arrives slower than the movie plays (fraction f of real
 // time), switching now would stall. Pick a later switch point T so that the
 // bytes from T, fetched while the live bridge plays up to T, outlast the
 // rest of the movie: f*(T-now) >= (1-f)*(D-T) + cushion, i.e.
 // T = (1-f)*D + f*now + cushion. Fill from T into the disk cache (pauses
 // fill at full speed), then switch when the playhead reaches T with enough
 // covered. If that cannot fit in storage, stay on the sharp live bridge.
 function slowLinkCushion(){
   const v=Number(root?.localStorage?.getItem?.('marmalade:slow-link-cushion-seconds'));
   return Number.isFinite(v)&&v>=0&&v<=600?v:10;
 }
 function coveredFrom(s,start){
   let k=Math.floor(start/BLOCK)*BLOCK,bytes=0;
   while(k<s.offer.size&&(s.filled?.has(k)||s.cache.has(k))){bytes+=Math.min(BLOCK,s.offer.size-k);k+=BLOCK;}
   return {bytes,next:k};
 }
 async function slowLinkGate(s){
   if(!s.filled)s.filled=new Set();
   const settle=Date.now()+4000;
   while(current(s)&&s.playFileBps==null&&Date.now()<settle)await delay(250);
   let plan=null;
   while(current(s)){
     const movie=movieBps(s),f=movie>0&&s.playFileBps>0?Math.min(1,s.playFileBps/movie):1;
     s.slowLink=f<0.98?{fraction:Math.round(f*100)/100}:null;
     if(f>=0.98){trace(s,'file keeps up');return;}
     const D=s.duration,now=position(s),c=slowLinkCushion();
     if(!plan||now>plan.start+1||Math.abs(plan.f-f)>0.15){
       const start=Math.min(D-1,(1-f)*D+f*now+c);
       plan={f,start,startByte:Math.floor(timeByte(s,start)/BLOCK)*BLOCK};
       trace(s,'slow link '+Math.round(f*100)+'%: switch at '+Math.round(start)+' s');
     }
     const need=((1-f)*(D-plan.start)+c)*movie/8;
     const room=s.disk?200*BLOCK:CACHE_LIMIT-2*BLOCK;
     Object.assign(s.slowLink,{switchAt:Math.round(plan.start),needMB:Math.round(need/1e5)/10});
     const cov=coveredFrom(s,plan.startByte);
     s.slowLink.coveredMB=Math.round(cov.bytes/1e5)/10;
     if(cov.bytes>=need&&now>=plan.start-0.5){trace(s,'slow link cushion ready');return;}
     if(memoryTight()){s.slowLink.pausedForMemory=true;await delay(2000);continue;}
     s.slowLink.pausedForMemory=false;
     if(need>room||cov.bytes>=need||cov.next>=s.offer.size){await delay(1000);continue;}
     const len=Math.min(BLOCK,s.offer.size-cov.next);
     try{
       const bytes=new Uint8Array(await fetchBlock(s,cov.next,len));
       if(!current(s))return;
       if(s.disk){await s.disk.put(cov.next,bytes);s.filled.add(cov.next);}
       else if(s.cacheBytes+bytes.length<=CACHE_LIMIT){s.cache.set(cov.next,bytes);s.cacheBytes+=bytes.length;}
       else await delay(1000);
     }catch{await delay(1000);}
   }
 }
 async function prepareInitialBuffer(s,mime,header){
   const v=document.createElement('video');
   v.muted=true;v.playsInline=true;v.preload='auto';
   v.style.cssText='position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:0;top:0;';
   v.setAttribute('aria-hidden','true');v.dataset.marmaladePreflight='true';document.body.append(v);
   const MS=s.MS||root.MediaSource;
   if(MS!==root.MediaSource)v.disableRemotePlayback=true;
   const ms=new MS(),url=URL.createObjectURL(ms);
   s.stagingVideo=v;s.stagingUrl=url;
   try{
     const opened=new Promise((resolve,reject)=>{
       const timer=setTimeout(()=>reject(Error('Preflight MediaSource open timed out')),8000);
       ms.addEventListener('sourceopen',()=>{clearTimeout(timer);resolve();},{once:true});
     });
     v.src=url;await opened;
     if(!current(s))throw Error('Buffer session cancelled');
     const buffer=ms.addSourceBuffer(mime);buffer.mode='segments';buffer.timestampOffset=header.timestampOffset||0;ms.duration=s.duration;
     await update(buffer,()=>buffer.appendBuffer(header.data));
     const chunks=[];let bytes=0,empty=0,cursor=null,revision=-1;
     const deadline=Date.now()+90000;
     while(current(s)&&Date.now()<deadline){
       const a=bridge(),time=position(s),rev=a.state.hostSyncVersion;
       if(preflightPlayable(buffer.buffered,time,s.duration))return chunks;
       // A phone copy starts a few seconds ahead of the host, so the
       // download can overtake the playhead on a link barely above the copy's
       // bitrate. If the playhead passes the downloaded part, jump further ahead.
       if(s.phone&&cursor!==null&&buffer.buffered.length&&!ahead(buffer.buffered,time)&&buffer.buffered.end(buffer.buffered.length-1)<time+1){
         cursor=null;s.phoneLead=Math.min(40,(s.phoneLead||8)+8);
       }
       const reset=cursor===null||rev!==revision;
       const chunk=reset?await s.remuxer.seek(s.phone?Math.min(s.duration-1,time+(s.phoneLead||8)):time):await s.remuxer.read();
       if(!current(s))throw Error('Buffer session cancelled');
       if(chunk?.data?.byteLength){
         bytes+=chunk.data.byteLength;
         if(bytes>48*BLOCK)throw Error('Preflight media memory limit');
         // Keep an independent copy: worker output may reuse its buffer.
         const data=new Uint8Array(chunk.data).slice();
         await update(buffer,()=>buffer.appendBuffer(data));
         chunks.push(data);empty=0;cursor=time;revision=rev;
       }else if(++empty>6)throw Error('No playable segments during preflight');
       else await delay(100);
     }
     throw Error('Original-file preflight timed out');
   }finally{
     if(s.stagingVideo===v){v.removeAttribute('src');v.load();v.remove();s.stagingVideo=null;}
     if(s.stagingUrl===url){URL.revokeObjectURL(url);s.stagingUrl=null;}
   }
 }
 async function start(o,control){
   const a=bridge();
   const MS=o.phone?phoneMediaSource():root.MediaSource;
   if(!a?.state.peer||!MS||!MS.isTypeSupported)return;
   const s={MS,phone:!!o.phone,offer:o,control,conn:null,requests:new Map(),sequence:0,cache:new Map(),cacheBytes:0,readTail:Promise.resolve(),closed:false,attached:false,ready:false,running:false,cursor:null,capacity:TARGET+5,emptyReads:0,t0:root?.performance?.now?.()??Date.now()};
   session=s;
   try{
     // Optional storage must never delay room playback or connection setup.
     void openDiskCache(root,256*BLOCK).then(disk=>{if(current(s))s.disk=disk;else void disk?.close();}).catch(()=>{});
     await openChannel(s);
     if(!current(s))return;
     // Extra channels join while the first bytes already move. Waiting for
     // every handshake before the first read kept a far guest on the live picture.
     if(parallelLaneCount(s)>1)void ensureParallelLanes(s);
     // The round trip is often unknown when the first read starts. Check
     // again while reads run, so a far path opens its lanes in time.
     s.laneTimer=setInterval(()=>{if(!current(s))return;if(++s.laneTicks%4===1)void sampleLaneRtt(s);if(s.laneTicks%4===3)reportFileLink(s);if(parallelLaneCount(s)>1)void ensureParallelLanes(s);},500);s.laneTicks=0;
     let header=null,lastError;
     if(s.phone){
       s.remuxer=phoneRemote(s);
       try{header=await s.remuxer.init();}
       catch(e){
         // A host that cannot decode this movie: use the original file (or live) from now on.
         if(/cannot (decode|encode)|needs one video|No playable tracks|Decoder unavailable/i.test(String(e?.message)))a.state.phoneCopyFailed=o.of;
         throw e;
       }
     }
     const module=s.phone?null:await import('./vendor/libav-wasm/index.js');
     const base=new URL('./vendor/libav-wasm/',document.baseURI).href;
     const standardWorker=new URL('worker.js',base).href;
     const alternateWorker=new URL('./mkv-asyncify-worker.js',document.baseURI).href;
     const alternateOnly=subtitleFault?.id===o.id&&subtitleFault.alternate;
     for(const workerUrl of s.phone?[]:alternateOnly?[alternateWorker]:[standardWorker,alternateWorker]){
       if(!current(s))return;
       try{
         s.remuxer=await module.makeRemuxer({publicPath:base,workerUrl,workerOptions:{type:'module'},length:o.size,bufferSize:BLOCK,
           read:(offset,size)=>{const next=s.readTail.then(()=>read(s,offset,size));s.readTail=next.catch(()=>{});return next;}});
         if(!current(s)){await s.remuxer.destroy();return;}
         const candidate=await s.remuxer.init();
         if(!candidate?.info?.output)throw Error('No playable tracks');
         header=candidate;s.workerKind=workerUrl===standardWorker?'standard':'alternate';
         trace(s,'init done');break;
       }catch(e){lastError=e;try{await s.remuxer?.destroy?.();}catch{}s.remuxer=null;}
     }
     if(!current(s))return;
     if(!header)throw lastError||Error('Decoder unavailable');
     const {videoMimeType,audioMimeType}=header.info.output;
     const mime=(videoMimeType?'video':'audio')+'/mp4; codecs="'+[videoMimeType,audioMimeType].filter(Boolean).join(',')+'"';
     if(!audioMimeType||!MS.isTypeSupported(mime))throw Error('Source codec unavailable in this browser');
     s.duration=Number(header.info.input?.duration)||a.state.sharedDuration;
     if(!Number.isFinite(s.duration)||s.duration<=0)throw Error('Unknown movie duration');
     if(!s.phone)await slowLinkGate(s);
     if(!current(s))return;
     s.preparing=true;
     const initial=await prepareInitialBuffer(s,mime,header);trace(s,'initial ready');
     if(!current(s))return;
     const ms=new MS();s.ms=ms;s.url=URL.createObjectURL(ms);
     // ManagedMediaSource (iPhone) opens only with remote playback off.
     if(MS!==root.MediaSource){a.media.disableRemotePlayback=true;s.remoteOff=true;}
     const opened=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('MediaSource open timed out')),8000);ms.addEventListener('sourceopen',()=>{clearTimeout(timer);resolve();},{once:true});});
     s.attached=true;a.state.bufferedMode=true;a.state.waitingForBuffer=true;a.state.source='buffered-guest';
     // MediaStream time is source-relative, not the shared movie position.
     // Keep the live picture on top before the element is reloaded, so the
     // visible clock does not jump when the file lands on an earlier keyframe.
     if(a.state.guestLiveStream)a.showLiveDuringBuffer?.();
     a.holdGuestPicture?.();a.stopGuestAudioRelay(false);a.media.pause();a.media.srcObject=null;a.media.src=s.url;a.media.preload='auto';a.media.load();a.applyVolume();
     a.armGuestPictureRelease?.();
     a.showStage(true);a.badge('BUFFERED MOVIE');
     clearTimeout(a.state.streamWaitTimer);a.state.streamWaitTimer=null;
     await opened;if(!current(s))return;
     s.buffer=ms.addSourceBuffer(mime);s.buffer.mode='segments';s.buffer.timestampOffset=header.timestampOffset||0;ms.duration=s.duration;
     await update(s.buffer,()=>s.buffer.appendBuffer(header.data));
     for(const data of initial){if(!current(s))return;await update(s.buffer,()=>s.buffer.appendBuffer(data));}
     if(!current(s))return;
     const at=position(s);
     if(preflightPlayable(s.buffer.buffered,at,s.duration)){
       try{a.media.currentTime=at;}catch{}
     }
     s.cursor=at+ahead(s.buffer.buffered,at);
     if(preflightPlayable(s.buffer.buffered,at,s.duration)){
       s.ready=true;send(s,{type:'buffered-file-active',id:s.offer.id,active:true});
       send(s,{type:'buffer-status',ready:true});
     }
     s.preparing=false;a.state.waitingForBuffer=!s.ready;
     a.recoveryCheck();void a.syncSeekablePlayback();
     if(s.ready&&!a.state.bufferShowingLive)a.resumeGuestPlayback?.();
     s.timer=setInterval(()=>{kick(s);if(s.ready&&Date.now()-(s.lastReport||0)>1000){s.lastReport=Date.now();const t=position(s);send(s,{type:'buffer-status',ready:playable(s.buffer.buffered,t,s.duration),watchingLive:!!bridge()?.state.bufferShowingLive});}},250);
     kick(s);
   }catch(e){if(current(s))stop(true,e.message);}
 }
 function rebind(control){
   const s=session;if(!s?.ready||s.closed)return false;
   s.control=control;
   if(s.conn?.open&&!s.reconnecting){try{s.conn.close();}catch{}void reconnect(s);}
   else void reconnect(s);
   return true;
 }
 function announce(){
   const s=session;if(s?.ready&&current(s)){send(s,{type:'buffered-file-active',id:s.offer.id,active:true});kick(s);}
 }
 function observe(o){
   const a=bridge(),s=a?.state;
   if(!s||s.role!=='guest'||s.localVerified){stop();return;}
   if(!validOffer(o)){if(session)stop(true,'Original-file buffering no longer available');return;}
   // A phone still waiting for the host's phone-copy answer does not start
   // fetching the original file yet (at most a few seconds).
   if(s.phoneCopyHost==='asking'&&mobileDevice())return;
   o=phoneOffer(o);
   if(subtitleFault&&subtitleFault.id!==o.id){subtitleFault=null;failedKey='';retryAt=0;}
   if(session?.offer.id===o.id){kick(session);return;}
   if(session)stop();
   if(subtitleFault?.id===o.id&&subtitleFault.blocked)return;
   if(failedKey===o.id&&Date.now()<retryAt)return;
   if(s.guestConn?.open)void start(o,s.guestConn);
 }
 function bufferStatus(s,time){
   const remaining=Number.isFinite(s.duration)?Math.max(0,s.duration-time):TARGET;
   const target=Math.min(TARGET,remaining);
   return {target,capacity:s.capacity,ready:s.ready,preparing:!!s.preparing,seconds:s.buffer?ahead(s.buffer.buffered,time):0,
     phone:s.phone?{kbps:s.phoneKbps||null,avgKbps:s.phoneSeconds>0?Math.round(s.phoneBytes*8/s.phoneSeconds/1e3):null,
       width:s.phoneInfo?.width||null,height:s.phoneInfo?.height||null,codec:s.phoneInfo?.video||null,managed:s.MS!==root.MediaSource}:null,
     cacheBytes:s.cacheBytes||0,
     reconnecting:!!s.reconnecting,quotaLimited:s.capacity<Math.min(TARGET+5,remaining),
     diskBytes:s.disk?.size||0,diskAvailable:!!s.disk,transferLanes:(s.conn?.open?1:0)+[...(s.aux?.values()||[])].filter(c=>c.open).length,linkRttMs:linkRttMs(s),laneRttMs:s.laneRttMs??null,firstPartMs:s.firstPartMs??null,receiveMbps:receiveMbps(s),wantedLanes:parallelLaneCount(s),laneFailures:s.laneFailures||0,laneError:s.laneError||'',
     memoryTight:memoryTight(),diskPending:s.disk?.pending||0,
     hedges:s.hedges||0,stepSwitches:s.stepSwitches||0,slowLink:s.slowLink||null,playFileMbps:s.playFileBps!=null?Math.round(s.playFileBps/1e4)/100:null,laneMbps:[s.conn,...(s.aux?.values()||[])].filter(c=>c?.open).map(c=>Math.round((s.laneRates?.get(c)||0)/1e4)/100),timeline:(s.timeline||[]).slice(-40),...transferHealth(s,root?.performance?.now?.()??Date.now())};
 }
 if(typeof module!=='undefined'&&module.exports)module.exports={memoryTight,ahead,changedWindow,goal,playable,validRange,openDiskCache,bufferStatus,createTransferScheduler,createLivePriorityBudget,createTransferWindow,waitTransferCapacity,resumeRange,interruptedRange,transferHealth,splitRange,readParallel,recordBlockGoodput,rejectChannelRequests,retryBufferDelay,isSubtitleHeaderError,subtitleRecoveryAction,preflightPlayable,rangeDeadline,rangeTimeoutError,recoverableRangeFailure,TARGET};
 if(!root)return;
 root.MarmaladeRollingBuffer={offer,hostChannel,closeHost,observe,stop,rebind,announce,kick:()=>{if(session)kick(session);},
   mediaUrl:()=>session&&!session.closed?session.url||'':'',
   aheadOfHost:()=>session?.buffer&&!session.closed&&current(session)?ahead(session.buffer.buffered,position(session)):0,
   hostPosition:()=>session&&!session.closed&&current(session)?position(session):null,
   getStatus:()=>session?bufferStatus(session,session.buffer&&current(session)?position(session):0):null,
   phoneCopies:()=>[...phoneCopies.values()].map(p=>p.copy?.status()||{error:p.closed?'closed':null,pending:true})};
 root.addEventListener('marmalade:media-cleared',()=>{stop();closeHost();subtitleFault=null;failedKey='';retryAt=0;});
 const media=bridge()?.media;
 for(const event of ['play','pause','seeking','seeked','waiting','stalled','loadeddata','canplay','progress','timeupdate','suspend','ended'])media?.addEventListener(event,()=>{if(session)kick(session);});
 document.addEventListener('visibilitychange',()=>{if(session)kick(session);});
})(typeof window!=='undefined'?window:null);
