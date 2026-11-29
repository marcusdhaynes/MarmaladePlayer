/* Rolling seekable movie buffer. No upload or transcoding of video on the host.
 * A dedicated reliable PeerJS channel carries bounded ranges of the currently
 * shared movie only. The guest's existing libav worker remuxes on demand into MSE.
 */
(function(root){
 'use strict';
 const TARGET=180,LOW=3,BLOCK=1024*1024,PART=16*1024,CACHE_LIMIT=24*BLOCK,QUOTA_RETRY_MS=30000;
 // A slow uplink plans a local cushion for the next twelve minutes, which is
 // long enough that a 1080p movie does not stall, and short of a whole feature.
 const SMOOTH_WINDOW_SEC=720,SMOOTH_HEADROOM=1.2,SMOOTH_DISK_BLOCKS=640;
 const LABEL='marmalade-buffer-v1';
 // One SCTP flow under loss and delay settles well below a 16 Mbit pipe.
 // Extra flows each carry their own window. A fast LAN never opens them.
 const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const bridge=()=>root?.MarmaladeAddonBridge;
 const keys=new WeakMap(),hostChannels=new Set(),hostLaneInfo=new WeakMap();
 const MAX_LANES=8;
 let session=null,failedKey='',retryAt=0;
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
 // Seconds of media that must already be on this device before play starts.
 // Throughput above 1.2x the movie needs no extra cushion. Below the movie
 // bitrate the cushion is the deficit over the planning window. Between the
 // bitrate and 1.2x, the cushion covers that missing safety margin.
 function startupHoldSeconds({bitrateBps=0,throughputBps=0,remainingSec=0,windowSec=SMOOTH_WINDOW_SEC}={}){
   if(!(bitrateBps>0)||!(throughputBps>0)||!(remainingSec>3))return 0;
   if(throughputBps>=bitrateBps*SMOOTH_HEADROOM)return 0;
   const horizon=Math.min(remainingSec,Math.max(3,windowSec));
   if(throughputBps>=bitrateBps)return horizon*(1-throughputBps/(bitrateBps*SMOOTH_HEADROOM));
   return horizon*(1-throughputBps/bitrateBps);
 }
 function startupWaitSeconds({holdSec=0,storedSec=0,bitrateBps=0,throughputBps=0}={}){
   const gap=Math.max(0,holdSec-storedSec);
   if(!(gap>0)||!(bitrateBps>0)||!(throughputBps>0))return 0;
   return gap*bitrateBps/throughputBps;
 }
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
   const entries=new Map();let bytes=0,closed=false,tail=Promise.resolve();
   const url=offset=>new env.URL('/__marmalade_temporary_range__/'+offset,env.location.origin).href;
   const queue=fn=>{const next=tail.then(fn);tail=next.catch(()=>{});return next;};
   return {
     get size(){return bytes;},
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
     put:(offset,data)=>queue(async()=>{
       if(closed||entries.has(offset)||data.byteLength>limit)return false;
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
     }),
     close:()=>{closed=true;return queue(async()=>{entries.clear();bytes=0;key=null;await env.caches.delete(name).catch(()=>{});});}
   };
 }
 // Shared FIFO chunk admission: each busy guest queues at most one chunk.
 // A congested connection waits outside this scheduler, so other guests continue.
 // Charge short chunks as a full part to bound tiny-request abuse too.
 function createTransferScheduler({rate=32*BLOCK,burst=256*1024,maxPending=64,now=Date.now,sleep=delay}={}){
   let tokens=burst,last=now(),running=false;
   const queue=[];
   async function drain(){
     if(running)return;
     running=true;
     try{
       while(queue.length){
         const job=queue[0];
         if(!job.allowed()){queue.shift();job.resolve(false);continue;}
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
         queue.shift();tokens-=job.cost;
         try{job.send();job.resolve(true);}catch(e){job.reject(e);}
       }
     }catch(e){for(const job of queue.splice(0))job.reject(e);}
     finally{running=false;}
   }
   return (bytes,allowed,send)=>{
     const cost=Math.max(PART,bytes);
     if(!Number.isSafeInteger(bytes)||bytes<=0||bytes>PART||cost>burst||queue.length>=maxPending)
       return Promise.reject(Error('Host transfer budget unavailable'));
     return new Promise((resolve,reject)=>{queue.push({cost,allowed,send,resolve,reject});void drain();});
   };
 }
 // Adapt the amount queued per guest, not their chosen video resolution.
 // The shared FIFO scheduler remains the hard aggregate admission bound.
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
   // While a guest is building the 1080p cushion, the file gets the uplink.
   // The live encoder is held to a trickle for that same stretch.
   if([...(state?.connections?.values()||[])].some(entry=>entry.smoothHold))return 32*BLOCK;
   const entries=[...(state?.connections?.values()||[])].filter(e=>e.conn?.open&&e.call&&!e.localMirror);
   const rate=livePriorityBudget(entries.map(e=>e.liveTransferHealth),entries.length>0);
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
 function validOffer(o){return o&&typeof o.id==='string'&&o.id.length<=100&&typeof o.name==='string'&&o.name.length<=512&&Number.isSafeInteger(o.size)&&o.size>0;}
 function hostChannel(conn){
   if(conn.label!==LABEL)return false;
   const a=bridge(),o=offer(),entry=a?.state.connections.get(conn.peer);
   if(!o||!entry?.conn.open||conn.metadata?.id!==o.id){conn.close();return true;}
   const file=hostSource(a.state);
   const lane=conn.metadata?.lane??0;
   if(!Number.isInteger(lane)||lane<0||lane>=MAX_LANES){conn.close();return true;}
   const primary=()=>[...hostChannels].find(c=>c.peer===conn.peer&&c.open&&hostLaneInfo.get(c)?.lane===0&&hostLaneInfo.get(c)?.entry===entry);
   if(lane!==0&&!primary()){conn.close();return true;}
   for(const prior of [...hostChannels]){
     if(prior.peer===conn.peer&&(lane===0||hostLaneInfo.get(prior)?.lane===lane))prior.close();
   }
   // The aggregate channel limit is unchanged; additional lanes are optional.
   if(hostChannels.size>=MAX_BULK_GUESTS){conn.close();return true;}
   hostLaneInfo.set(conn,{lane,entry});hostChannels.add(conn);
   let busy=false,invalid=0,lastId=0,queue=[],serving=0,abortId=0;
   const window=createTransferWindow();
   const authorized=()=>conn.open&&hostChannels.has(conn)&&a.state.connections.get(conn.peer)===entry&&entry.conn.open&&(lane===0||!!primary())&&hostSource(a.state)===file&&offer()?.id===o.id;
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
       if(!await scheduleHostPart(payload.length,authorized,()=>reply({type:'part',id:m.id,offset,bytes:payload})))return false;
     }
     reply({type:'done',id:m.id});
     return true;
   };
   conn.on('data',async m=>{
     if(!authorized()){conn.close();return;}
     if(m?.type!=='read'||!Number.isSafeInteger(m.id)||m.id<=lastId||!validRange(m.offset,m.length,o.size)){
       if(++invalid>=8)conn.close();return;
     }
     invalid=0;
     // The current block, the prefetched next block, and a seek that arrives
     // during both all have to be served. Dropping the seek left the guest
     // waiting out a 30s range timeout, so the refill after a channel
     // replacement never built a three-minute window.
     if(busy){
       const far=Math.abs(m.offset-(queue[0]?.offset??m.offset))>BLOCK;
       if(far){abortId=serving;queue.length=0;queue.push(m);lastId=m.id;return;}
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
           if(!await serve(message)){failQueued();return;}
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
     if(lane===0)for(const c of [...hostChannels])if(c.peer===conn.peer&&hostLaneInfo.get(c)?.entry===entry)try{c.close();}catch{}
   };
   conn.on('close',release);
   conn.on('error',()=>{release();try{conn.close();}catch{}});
   return true;
 }
 function closeHost(){const file=hostSource(bridge()?.state);if(file)keys.delete(file);for(const conn of hostChannels)try{conn.close();}catch{}hostChannels.clear();}
 function current(s){const a=bridge();return session===s&&!s.closed&&a?.state.role==='guest'&&a.state.guestConn===s.control&&!a.state.localVerified;}
 function send(s,m){if(s.control.open)try{s.control.send(m);}catch{}}
 function cancel(s){
   s.closed=true;clearInterval(s.timer);clearTimeout(s.kickTimer);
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
   session=null;cancel(s);
   const a=bridge();
   if(!a)return;
   if(s.attached&&a.state.source==='buffered-guest'){
     a.state.bufferedMode=false;a.state.waitingForBuffer=false;
     a.holdGuestPicture?.();a.media.pause();a.media.removeAttribute('src');a.media.srcObject=null;a.media.load();
     a.state.source=null;
   }
   if(fallback&&a.state.role==='guest'&&a.state.guestConn===s.control&&!a.state.localVerified){
     failedKey=s.offer.id;retryAt=Date.now()+retryBufferDelay(reason,s.ready);
     send(s,{type:'buffered-file-active',id:s.offer.id,active:false});
     if(!a.state.activateGuestLive?.())send(s,{type:'requestmedia',reason:'buffered-file-fallback'});
     a.notify?.('Original-file buffer recovering; live standby used when connected. '+String(reason).slice(0,100));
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
     req.bytes.set(b,req.received);req.received+=b.length;
     s.receivedBytes=(s.receivedBytes||0)+b.length;
     s.lastTransferAt=root?.performance?.now?.()??Date.now();
     noteRate(s);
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
   const min=128*1024,n=Math.max(1,Math.min(lanes,Math.max(1,Math.floor(length/min))));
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
 async function readParallel(offset,length,lanes,request,recover,rates=[]){
   const pieces=splitRange(offset,length,lanes.length,rates),out=new Uint8Array(length);
   const results=await Promise.allSettled(pieces.map((p,i)=>request(p.offset,p.length,lanes[i])));
   for(let i=0;i<pieces.length;i++){
     const p=pieces[i],result=results[i];
     const bytes=new Uint8Array(result.status==='fulfilled'?result.value:await recover(p,result.reason,lanes[i]));
     if(bytes.length!==p.length)throw Error('Incomplete movie range');
     out.set(bytes,p.offset-offset);
   }
   return out.buffer;
 }
 function rejectChannelRequests(s,conn){
   for(const [id,req] of s.requests)if(req.channel===conn){
     clearTimeout(req.timer);s.requests.delete(id);
     req.reject(interruptedRange(Error('Movie transfer disconnected'),req));
   }
 }
 function closeAux(s){
   const channels=[...(s.aux?.values()||[])];s.aux?.clear();
   for(const c of channels){rejectChannelRequests(s,c);try{c.close();}catch{}}
 }
 function linkRttMs(){
   const st=bridge()?.state;
   const samples=[st?.localClockBestRtt,st?.observedRtt].filter(n=>Number.isFinite(n)&&n>=0&&n<30000);
   return samples.length?Math.min(...samples):null;
 }
 function parallelLaneCount(s){
   const rtt=linkRttMs();
   // Extra flows help a 200 ms path. A measured 90 ms link, including the
   // shaped room test, gets slower when six associations share one lossy pipe.
   if(rtt!=null&&rtt<180)return 1;
   if(rtt!=null&&rtt>=180)return 6;
   if(s?.goodputBps>0&&s.goodputBps<12e6)return 6;
   return 1;
 }
 async function ensureParallelLanes(s){
   const now=Date.now();
   if(!current(s)||s.reconnecting||!s.conn?.open)return;
   const cap=Math.min(MAX_LANES,parallelLaneCount(s),Number(s.offer.parallelRanges)||1);
   if(cap<2){
     if(s.aux?.size)closeAux(s);
     return;
   }
   if(now<(s.nextLaneAttempt||0))return;
   if(s.laneSetup)return;
   s.nextLaneAttempt=now+4000;
   const primary=s.conn;
   s.laneSetup=(async()=>{
     await Promise.all(Array.from({length:cap-1},(_,index)=>openChannel(s,index+1).catch(()=>{
       if(s.conn!==primary)return;
       const lane=index+1,c=s.aux?.get(lane);
       s.aux?.delete(lane);
       if(c){rejectChannelRequests(s,c);try{c.close();}catch{}}
     })));
   })().finally(()=>{s.laneSetup=null;});
 }
 async function chooseLanes(s){
   if(!current(s)||s.reconnecting||!s.conn?.open)return [s.conn];
   await ensureParallelLanes(s);
   return [s.conn,...(s.aux?.values()||[])].filter(c=>c?.open);
 }
 function fetchBlock(s,offset,length){
   if(!s.inflight)s.inflight=new Map();
   const pending=s.inflight.get(offset);
   if(pending)return pending;
   const job=(async()=>{
     if(s.reconnectTask)await s.reconnectTask;
     const lanes=await chooseLanes(s),start=root?.performance?.now?.()??Date.now();
     const result=lanes.length<2||length<256*1024?await requestRecoverable(s,offset,length):
       await readParallel(offset,length,lanes,(at,count,c)=>request(s,at,count,c),async(p,error,c)=>{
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
     },lanes.map(c=>s.laneRates?.get(c)));
     recordBlockGoodput(s,length,(root?.performance?.now?.()??Date.now())-start);
     return result;
   })();
   s.inflight.set(offset,job);
   job.finally(()=>{if(s.inflight?.get(offset)===job)s.inflight.delete(offset);}).catch(()=>{});
   return job;
 }
 async function read(s,offset,size){
   if(!Number.isSafeInteger(offset)||!Number.isSafeInteger(size)||offset<0||size<0||size>16*BLOCK)throw Error('Invalid decoder read');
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
         const follow=start+expected;
         if(follow<s.offer.size&&!s.cache.has(follow)&&!s.inflight?.has(follow)){
           const followLength=Math.min(BLOCK,s.offer.size-follow);
           void fetchBlock(s,follow,followLength).then(buf=>{
             if(!current(s)||s.cache.has(follow))return;
             const next=new Uint8Array(buf);
             s.cache.set(follow,next);s.cacheBytes+=next.length;
             while(s.cacheBytes>CACHE_LIMIT){
               const key=s.cache.keys().next().value;
               if(key===follow||key===start)break;
               const evicted=s.cache.get(key);s.cacheBytes-=evicted.length;s.cache.delete(key);
               if(s.disk)void s.disk.put(key,evicted);
             }
           }).catch(()=>{});
         }
         const downloaded=await fetchBlock(s,start,expected);
         const warmed=s.cache.get(start);
         block=warmed instanceof Uint8Array&&warmed.length===expected?warmed:new Uint8Array(downloaded);
       }
       if(!current(s))throw Error('Buffer session cancelled');
       noteLocal(s,start);
       if(s.cache.get(start)!==block){
         s.cache.set(start,block);s.cacheBytes+=block.length;
         while(s.cacheBytes>CACHE_LIMIT){const k=s.cache.keys().next().value,evicted=s.cache.get(k);s.cacheBytes-=evicted.length;s.cache.delete(k);if(s.disk)await s.disk.put(k,evicted);}
       }else{s.cache.delete(start);s.cache.set(start,block);}
     }else{noteLocal(s,start);s.cache.delete(start);s.cache.set(start,block);}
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
 function noteRate(s){
   const now=root?.performance?.now?.()??Date.now();
   if(!s.rateMarks)s.rateMarks=[];
   s.rateMarks.push({at:now,bytes:s.receivedBytes||0});
   const keep=now-10000;
   while(s.rateMarks.length>2&&s.rateMarks[0].at<keep)s.rateMarks.shift();
   const first=s.rateMarks[0],last=s.rateMarks[s.rateMarks.length-1];
   const dt=last.at-first.at;
   if(dt>=800&&last.bytes>first.bytes)s.sustainedBps=(last.bytes-first.bytes)*8000/dt;
 }
 function noteLocal(s,start){
   if(!s.localBlocks)s.localBlocks=new Set();
   s.localBlocks.add(start);
 }
 function storedAheadSec(s){
   const size=s.offer?.size||0,duration=s.duration||0;
   if(!(size>0)||!(duration>0))return 0;
   const origin=Math.floor(timeByte(s,position(s))/BLOCK)*BLOCK;
   let bytes=0;
   for(let start=origin;start<size;start+=BLOCK){
     if(!s.localBlocks?.has(start)&&!s.cache?.has(start))break;
     bytes+=Math.min(BLOCK,size-start);
   }
   return bytes/size*duration;
 }
 function smoothPlan(s){
   const size=s.offer?.size||0,duration=s.duration||0;
   const bitrate=duration>1&&size>0?size*8/duration:0;
   const throughput=s.sustainedBps||0;
   const marks=s.rateMarks;
   const sampleMs=marks?.length>=2?marks[marks.length-1].at-marks[0].at:0;
   const sampleReady=bitrate>0&&(throughput>=bitrate*SMOOTH_HEADROOM?sampleMs>=1000:sampleMs>=3000);
   const remaining=Math.max(0,duration-(s.buffer?position(s):0));
   const diskSec=size>0?SMOOTH_DISK_BLOCKS*BLOCK/size*duration:0;
   const ramSec=size>0?CACHE_LIMIT/size*duration:0;
   const capacitySec=s.disk?diskSec:ramSec;
   let holdSec=sampleReady?startupHoldSeconds({bitrateBps:bitrate,throughputBps:throughput,remainingSec:remaining}):0;
   if(capacitySec>0)holdSec=Math.min(holdSec,capacitySec);
   const storedSec=storedAheadSec(s);
   const waitSec=sampleReady?startupWaitSeconds({holdSec,storedSec,bitrateBps:bitrate,throughputBps:throughput}):0;
   const playing=bridge()?.state?.hostPlaying!==false&&!!s.ready;
   let hold=false;
   if(!sampleReady&&bitrate>0&&sampleMs>0)hold=true;
   else if(holdSec>3&&storedSec+0.75<holdSec&&!playing)hold=true;
   else if(playing&&holdSec>3&&storedSec<8&&throughput>0&&throughput<bitrate*SMOOTH_HEADROOM)hold=true;
   return {bitrate,throughput,sampleMs,sampleReady,holdSec,storedSec,waitSec,hold};
 }
 function publishSmooth(s){
   if(!current(s)||!(s.duration>0))return null;
   const plan=smoothPlan(s);
   s.smoothHold=plan.hold;
   send(s,{type:'buffer-status',ready:!plan.hold&&!!s.ready&&playable(s.buffer?.buffered,position(s),s.duration),
     smoothHold:plan.hold,waitSec:plan.waitSec,storedSec:plan.storedSec,targetSec:plan.holdSec,
     throughput:plan.throughput,bitrate:plan.bitrate,watchingLive:!!bridge()?.state?.bufferShowingLive});
   try{bridge()?.showSmoothBuffer?.(plan);}catch{}
   return plan;
 }
 async function fillSmoothBlock(s){
   if(!current(s)||s.smoothing||!s.offer)return false;
   const plan=smoothPlan(s);
   const time=position(s);
   const end=timeByte(s,time+Math.max(plan.holdSec,plan.sampleReady?0:30));
   const size=s.offer.size;
   s.smoothing=true;
   try{
     for(let start=Math.floor(timeByte(s,time)/BLOCK)*BLOCK;start<Math.min(size,Math.max(end,start+BLOCK))&&current(s);start+=BLOCK){
       const expected=Math.min(BLOCK,size-start);
       if(s.cache?.has(start)||s.localBlocks?.has(start))continue;
       const cached=await s.disk?.get(start);
       if(cached?.length===expected){noteLocal(s,start);return true;}
       const bytes=new Uint8Array(await fetchBlock(s,start,expected));
       if(!current(s))return false;
       let kept=false;
       if(s.disk)kept=await s.disk.put(start,bytes)!==false;
       if(!kept&&!s.cache.has(start)&&s.cacheBytes+bytes.length<=CACHE_LIMIT){
         s.cache.set(start,bytes);s.cacheBytes+=bytes.length;kept=true;
       }
       if(!kept&&!s.cache.has(start))return false;
       noteLocal(s,start);
       return true;
     }
   }catch(e){if(e?.code==='SEEK')return false;}
   finally{s.smoothing=false;}
   return false;
 }
 async function selectedPath(conn){
   const pc=conn?.peerConnection;
   const lane=conn?.metadata?.lane??conn?.options?.metadata?.lane??0;
   if(!pc?.getStats)return {lane,type:'unknown',address:''};
   try{
     const stats=await pc.getStats();
     let pair=null;
     stats.forEach(item=>{
       if(item.type==='candidate-pair'&&item.state==='succeeded'&&(item.nominated||item.selected||item.writable))pair=item;
     });
     let remote=null;
     if(pair)stats.forEach(item=>{if(item.id===pair.remoteCandidateId)remote=item;});
     return {lane,type:remote?.candidateType||'unknown',address:remote?.address||''};
   }catch{return {lane,type:'unknown',address:''};}
 }
 async function filePaths(){
   const conns=session?[session.conn,...(session.aux?.values()||[])]:[...hostChannels];
   const open=conns.filter(conn=>conn?.open);
   return Promise.all(open.map(selectedPath));
 }
 function timeByte(s,time){
   const size=s.offer?.size||0,duration=s.duration||0;
   if(!(size>0)||!(duration>0))return 0;
   return Math.max(0,Math.min(size-1,Math.floor(Math.max(0,time)/duration*size)));
 }
 function evictStaleCache(s){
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
       if(!s.ready&&!s.smoothHold&&playable(ranges,latest,s.duration)){
         s.ready=true;send(s,{type:'buffered-file-active',id:s.offer.id,active:true});
         publishSmooth(s);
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
 function directFileConfig(peer){
   try{if(root?.sessionStorage?.getItem('marmalade:turn-force-relay')==='true')return null;}catch{}
   const saved=peer?.options?.config;
   if(!saved||sAllowRelay(peer))return null;
   const iceServers=(saved.iceServers||[]).filter(server=>{
     const urls=Array.isArray(server?.urls)?server.urls:[server?.urls];
     return !urls.some(url=>typeof url==='string'&&/^turns?:/i.test(url));
   });
   if(iceServers.length===(saved.iceServers||[]).length)return null;
   return {saved,direct:{...saved,iceServers,iceTransportPolicy:'all'}};
 }
 function sAllowRelay(peer){return !!peer?.__marmaladeFileRelay;}
 async function openChannel(s,lane=0){
   const a=bridge(),peer=a.state.peer;
   const swap=directFileConfig(peer);
   if(swap)peer.options.config=swap.direct;
   let conn;
   try{conn=peer.connect(s.control.peer,{label:LABEL,reliable:true,metadata:{id:s.offer.id,lane}});}
   finally{if(swap)peer.options.config=swap.saved;}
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
     conn.on('open',()=>{clearTimeout(timer);resolve();});conn.on('error',e=>{clearTimeout(timer);reject(e);});conn.on('close',()=>{clearTimeout(timer);reject(Error('Media transfer closed'));});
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
 async function prepareInitialBuffer(s,mime,header){
   const v=document.createElement('video');
   v.muted=true;v.playsInline=true;v.preload='auto';
   v.style.cssText='position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:0;top:0;';
   v.setAttribute('aria-hidden','true');v.dataset.marmaladePreflight='true';document.body.append(v);
   const ms=new MediaSource(),url=URL.createObjectURL(ms);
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
       publishSmooth(s);
       if(preflightPlayable(buffer.buffered,time,s.duration))return chunks;
       const reset=cursor===null||rev!==revision;
       const chunk=reset?await s.remuxer.seek(time):await s.remuxer.read();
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
   if(!a?.state.peer||!root.MediaSource||!root.MediaSource.isTypeSupported)return;
   const s={offer:o,control,conn:null,requests:new Map(),sequence:0,cache:new Map(),cacheBytes:0,readTail:Promise.resolve(),closed:false,attached:false,ready:false,running:false,cursor:null,capacity:TARGET+5,emptyReads:0};
   session=s;
   try{
     // Optional storage must never delay room playback or connection setup.
     void openDiskCache(root,SMOOTH_DISK_BLOCKS*BLOCK).then(disk=>{if(current(s))s.disk=disk;else void disk?.close();}).catch(()=>{});
     try{await openChannel(s);}
     catch(error){
       if(!current(s)||a.state.peer?.__marmaladeFileRelay)throw error;
       a.state.peer.__marmaladeFileRelay=true;
       await openChannel(s);
     }
     if(!current(s))return;
     // Extra channels join while the first bytes already move. Waiting for
     // every handshake before the first read kept a far guest on the live picture.
     if(parallelLaneCount(s)>1)void ensureParallelLanes(s);
     const module=await import('./vendor/libav-wasm/index.js');
     const base=new URL('./vendor/libav-wasm/',document.baseURI).href;
     let header=null,lastError;
     for(const workerUrl of [new URL('worker.js',base).href,new URL('./mkv-asyncify-worker.js',document.baseURI).href]){
       if(!current(s))return;
       try{
         s.remuxer=await module.makeRemuxer({publicPath:base,workerUrl,workerOptions:{type:'module'},length:o.size,bufferSize:BLOCK,
           read:(offset,size)=>{const next=s.readTail.then(()=>read(s,offset,size));s.readTail=next.catch(()=>{});return next;}});
         if(!current(s)){await s.remuxer.destroy();return;}
         header=await s.remuxer.init();if(!header?.info?.output)throw Error('No playable tracks');break;
       }catch(e){lastError=e;try{await s.remuxer?.destroy?.();}catch{}s.remuxer=null;}
     }
     if(!current(s))return;
     if(!header)throw lastError||Error('Decoder unavailable');
     const {videoMimeType,audioMimeType}=header.info.output;
     const mime=(videoMimeType?'video':'audio')+'/mp4; codecs="'+[videoMimeType,audioMimeType].filter(Boolean).join(',')+'"';
     if(!audioMimeType||!root.MediaSource.isTypeSupported(mime))throw Error('Source codec unavailable in this browser');
     s.duration=Number(header.info.input?.duration)||a.state.sharedDuration;
     if(!Number.isFinite(s.duration)||s.duration<=0)throw Error('Unknown movie duration');
     s.preparing=true;
     const initial=await prepareInitialBuffer(s,mime,header);
     if(!current(s))return;
     const diskWait=Date.now()+2000;
     while(current(s)&&!s.disk&&Date.now()<diskWait)await delay(50);
     while(current(s)){
       const plan=publishSmooth(s);
       if(plan&&!plan.hold)break;
       const progressed=await fillSmoothBlock(s);
       if(!progressed)await delay(200);
     }
     if(!current(s))return;
     const ms=new MediaSource();s.ms=ms;s.url=URL.createObjectURL(ms);
     const opened=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('MediaSource open timed out')),8000);ms.addEventListener('sourceopen',()=>{clearTimeout(timer);resolve();},{once:true});});
     s.attached=true;a.state.bufferedMode=true;a.state.waitingForBuffer=true;a.state.source='buffered-guest';
     const shown=a.media.currentTime||0;
     // Keep the live picture on top before the element is reloaded, so the
     // visible clock does not jump when the file lands on an earlier keyframe.
     if(a.state.guestLiveStream&&typeof a.liveBridgeBlurry==='function'&&!a.liveBridgeBlurry())a.showLiveDuringBuffer?.();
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
     if(typeof a.seekWithoutSnapBack==='function'){
       if(!a.seekWithoutSnapBack(a.media, at)&&shown>at+0.35&&shown-at<4){
         try{a.media.currentTime=shown;}catch{}
       }
     }else{
       const back=shown-at;
       try{a.media.currentTime=(back>0.35&&back<4)?shown:at;}catch{}
     }
     s.cursor=at+ahead(s.buffer.buffered,at);
     const plan=publishSmooth(s);
     if(preflightPlayable(s.buffer.buffered,at,s.duration)&&!plan?.hold){
       s.ready=true;send(s,{type:'buffered-file-active',id:s.offer.id,active:true});
       publishSmooth(s);
     }
     s.preparing=false;
     if(!s.smoothHold)a.state.waitingForBuffer=false;
     a.recoveryCheck();void a.syncSeekablePlayback();
     if(!s.smoothHold)a.resumeGuestPlayback?.();
     s.timer=setInterval(()=>{
       kick(s);
       if(s.smoothHold||!s.ready)void fillSmoothBlock(s);
       if(Date.now()-(s.lastReport||0)>1000){
         s.lastReport=Date.now();
         const latest=publishSmooth(s);
         if(!s.ready&&latest&&!latest.hold&&s.buffer&&playable(s.buffer.buffered,position(s),s.duration)){
           s.ready=true;send(s,{type:'buffered-file-active',id:s.offer.id,active:true});
           publishSmooth(s);
           bridge()?.resumeGuestPlayback?.();
         }
       }
     },250);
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
   if(session?.offer.id===o.id){kick(session);return;}
   if(session)stop();
   if(failedKey===o.id&&Date.now()<retryAt)return;
   if(s.guestConn?.open)void start(o,s.guestConn);
 }
 function bufferStatus(s,time){
   const remaining=Number.isFinite(s.duration)?Math.max(0,s.duration-time):TARGET;
   const target=Math.min(TARGET,remaining);
   return {target,capacity:s.capacity,ready:s.ready,preparing:!!s.preparing,seconds:s.buffer?ahead(s.buffer.buffered,time):0,
     cacheBytes:s.cacheBytes||0,
     reconnecting:!!s.reconnecting,quotaLimited:s.capacity<Math.min(TARGET+5,remaining),
     diskBytes:s.disk?.size||0,diskAvailable:!!s.disk,transferLanes:(s.conn?.open?1:0)+[...(s.aux?.values()||[])].filter(c=>c.open).length,
     sustainedBps:s.sustainedBps||0,smoothHold:!!s.smoothHold,...transferHealth(s,root?.performance?.now?.()??Date.now())};
 }
 if(typeof module!=='undefined'&&module.exports)module.exports={ahead,changedWindow,goal,playable,validRange,openDiskCache,bufferStatus,createTransferScheduler,createLivePriorityBudget,createTransferWindow,waitTransferCapacity,resumeRange,interruptedRange,transferHealth,splitRange,readParallel,recordBlockGoodput,rejectChannelRequests,retryBufferDelay,preflightPlayable,rangeDeadline,rangeTimeoutError,recoverableRangeFailure,startupHoldSeconds,startupWaitSeconds,SMOOTH_WINDOW_SEC,TARGET};
 if(!root)return;
 root.MarmaladeRollingBuffer={offer,hostChannel,closeHost,observe,stop,rebind,announce,filePaths,kick:()=>{if(session)kick(session);},
   mediaUrl:()=>session&&!session.closed?session.url||'':'',
   aheadOfHost:()=>session?.buffer&&!session.closed&&current(session)?ahead(session.buffer.buffered,position(session)):0,
   hostPosition:()=>session&&!session.closed&&current(session)?position(session):null,
   getStatus:()=>session?bufferStatus(session,session.buffer&&current(session)?position(session):0):null};
 root.addEventListener('marmalade:media-cleared',()=>{stop();closeHost();});
 const media=bridge()?.media;
 for(const event of ['play','pause','seeking','seeked','waiting','stalled','loadeddata','canplay','progress','timeupdate','suspend','ended'])media?.addEventListener(event,()=>{if(session)kick(session);});
 document.addEventListener('visibilitychange',()=>{if(session)kick(session);});
})(typeof window!=='undefined'?window:null);
