/*
 * On-demand, privacy-preserving MKV audio compatibility.
 *
 * libav-wasm runs FFmpeg's demuxer and audio decoder in a worker. H.264
 * video is STREAM-COPIED, while E-AC-3/AC-3/DTS/TrueHD is encoded to AAC.
 * MSE receives small fragmented-MP4 segments; never read the whole movie.
 * The original file stays on this device and the existing shared timeline,
 * seek bar, subtitle overlay and WebRTC capture continue to use #player.
 *
 * The pinned decoder is self-hosted under vendor/libav-wasm at build time.
 */
(() => {
  'use strict';
  let current = null;
  const bridge = () => window.MarmaladeAddonBridge;
  const supported = () => typeof MediaSource !== 'undefined' &&
    typeof MediaSource.isTypeSupported === 'function';
  function compatibleOutput(header){
    const video=header.info?.output?.videoMimeType||'';
    const audio=header.info?.output?.audioMimeType||'';
    if(!video&&!audio)throw new Error('The decoder did not produce playable tracks for this MKV.');
    const container=header.info?.output?.container||'mp4';
    const mime=codecs=>'video/'+container+'; codecs="'+codecs.filter(Boolean).join(',')+'"';
    const original=mime([video,audio]);
    if(MediaSource.isTypeSupported(original))return {mime:original,data:header.data};
    // Chrome/Edge/Safari can differ on whether hev1 or hvc1 sample entries
    // are accepted. Only retag when the init segment includes the HEVC
    // hvcC configuration inside the same ISO-BMFF video sample entry.
    if(/^hev1(?:\.|$)/i.test(video)){
      const hvc1=mime([video.replace(/^hev1/i,'hvc1'),audio]);
      if(MediaSource.isTypeSupported(hvc1)){
        const bytes=header.data instanceof Uint8Array?
          header.data:new Uint8Array(header.data||[]);
        const rewritten=bytes.slice();
        let changed=0;
        for(let i=4;i+86<rewritten.length;i++){
          if(rewritten[i]!==104||rewritten[i+1]!==101||
             rewritten[i+2]!==118||rewritten[i+3]!==49)continue;
          const start=i-4;
          const size=((rewritten[start]*0x1000000)+
            (rewritten[start+1]<<16)+(rewritten[start+2]<<8)+rewritten[start+3])>>>0;
          if(size<86||start+size>rewritten.length)continue;
          let config=false;
          for(let p=i+4;p+4<start+size;p++){
            if(rewritten[p]===104&&rewritten[p+1]===118&&
               rewritten[p+2]===99&&rewritten[p+3]===67){config=true;break;}
          }
          if(config){rewritten.set([104,118,99,49],i);changed++;}
        }
        if(changed===1)return {mime:hvc1,data:rewritten};
      }
      throw new Error('HEVC/H.265 video is unsupported by the native media pipeline; local video transcoding is required.');
    }
    throw new Error('This browser cannot play the remuxed video format: '+original);
  }

  // Bounded, local H.264/AAC recovery. The worker owns all codec state.
  // Every clip is independently decodable and lives on the original timeline.
  async function makeVideoFallback(session, duration) {
    const worker = new Worker(new URL('./mkv-transcode-worker.js',document.baseURI),{type:'module'});
    let closed=false, pending=null, position=0, first=null, total=Number(duration)||0;
    const stop=error=>{
      if(closed)return;
      closed=true; worker.terminate();
      if(pending){clearTimeout(pending.timer);pending.reject(error);pending=null;}
    };
    const request=(type, payload={})=>new Promise((resolve,reject)=>{
      if(closed||pending){reject(new Error('Transcoder is unavailable or busy'));return;}
      const timer=setTimeout(()=>stop(new Error('Local video transcoder timed out')),120000);
      pending={resolve,reject,timer};
      try{worker.postMessage({type,...payload});}catch(error){stop(error);}
    });
    worker.onmessage=({data})=>{
      if(!pending)return;
      const task=pending;pending=null;clearTimeout(task.timer);
      if(data.error)task.reject(new Error(data.error));else task.resolve(data);
    };
    worker.onerror=event=>stop(new Error(event.message||'Local video worker failed'));
    const step=6;
    let format='mp4', initialized=false;
    const splitClip=bytes=>{
      if(format==='webm'){
        for(let i=4;i+4<bytes.length;i++)if(bytes[i]===0x1f&&bytes[i+1]===0x43&&bytes[i+2]===0xb6&&bytes[i+3]===0x75)return i;
      }else{
        for(let i=0;i+8<=bytes.length;){
          const size=new DataView(bytes.buffer,bytes.byteOffset+i,4).getUint32(0);
          if(size<8||i+size>bytes.length)break;
          if(String.fromCharCode(...bytes.subarray(i+4,i+8))==='moof')return i;
          i+=size;
        }
      }
      throw Error('Transcoder did not produce a valid '+format+' media segment');
    };
    const clip=async start=>{
      const result=await request('clip',{start,seconds:total>0?Math.min(step,total-start):step,format});
      position=start+step;
      return {data:initialized?result.data.slice(splitClip(result.data)):result.data,timestampOffset:start,finished:total>0&&position>=total-.05};
    };
    const api={
      async init(){
        const info=await request('open',{file:session.file,url:session.source.url,length:session.source.length,duration:total});
        total=Number(info.duration)||total;
        if(!(total>0))throw new Error('Could not determine original media duration');
        const errors=[];
        const avc=MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E,mp4a.40.2"')||MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E"');
        for(const candidate of avc?['mp4','webm']:['webm','mp4']){
          format=candidate;
          if(format==='webm'&&!MediaSource.isTypeSupported('video/webm; codecs="vp8,opus"')&&!MediaSource.isTypeSupported('video/webm; codecs="vp8"'))continue;
          try{
            const result=await clip(0),bytes=result.data,split=splitClip(bytes);
            let video='',audio='';
            if(format==='webm'){
              video='vp8';
              const init=bytes.subarray(0,split);
              for(let i=0;i+6<init.length;i++)if(String.fromCharCode(...init.subarray(i,i+6))==='A_OPUS'){audio='opus';break;}
            }else{
              for(let i=4;i+8<split;i++){
                if(bytes[i]===97&&bytes[i+1]===118&&bytes[i+2]===99&&bytes[i+3]===67&&bytes[i+4]===1)
                  video='avc1.'+Array.from(bytes.subarray(i+5,i+8),x=>x.toString(16).padStart(2,'0')).join('');
                if(bytes[i]===109&&bytes[i+1]===112&&bytes[i+2]===52&&bytes[i+3]===97)audio='mp4a.40.2';
              }
            }
            if(!video)throw Error('Transcoder did not produce video configuration');
            const header={data:bytes.slice(0,split),timestampOffset:0,info:{input:{duration:total},output:{container:format,videoMimeType:video,audioMimeType:audio}}};
            compatibleOutput(header); // test actual emitted codec, not assumed support
            first={...result,data:bytes.slice(split)};
            initialized=true;
            return header;
          }catch(error){errors.push(format+': '+String(error.message||error));}
        }
        throw Error('No compatible local transcoding output: '+errors.join(' | '));
      },
      async read(){
        if(first){const value=first;first=null;return value;}
        if(position>=total-.05)return {finished:true};
        return clip(position);
      },
      async seek(time){
        first=null;
        return clip(Math.max(0,Math.min(Math.floor(time/step)*step,Math.max(0,Math.ceil(total/step)*step-step))));
      },
      async destroy(){stop(new Error('Cancelled'));}
    };
    session.remuxer=api; // cleanup can terminate even during worker initialization
    return api;
  }

  const isCurrent = session => {
    const state=bridge()?.state;
    return current===session&&!session.closed&&!!state&&(
      session.kind==='native'
        ? state.source==='native'&&state.nativeStreamUrl===session.inputUrl
        : state.source==='file'&&state.file===session.file
    );
  };

  function cleanup() {
    const session = current;
    current = null;
    if (!session) return;
    session.closed = true;
    clearInterval(session.interval);
    session.video?.removeEventListener('seeking', session.onSeeking);
    session.video?.removeEventListener('timeupdate', session.onTimeUpdate);
    // Stopping must not re-open the file picker. Abort worker IO and its timer.
    try { session.remuxer?.destroy?.().catch(() => {}); } catch {}
    if (session.url) URL.revokeObjectURL(session.url);
  }

  function waitForUpdate(buffer, write) {
    return new Promise((resolve, reject) => {
      const timer=setTimeout(()=>fail(),15000);
      const clear = () => {
        clearTimeout(timer);
        buffer.removeEventListener('updateend', ok);
        buffer.removeEventListener('error', fail);
        buffer.removeEventListener('abort', fail);
      };
      const ok = () => { clear(); resolve(); };
      const fail = () => { clear(); reject(new Error('Media buffer update failed')); };
      buffer.addEventListener('updateend', ok, { once: true });
      buffer.addEventListener('error', fail, { once: true });
      buffer.addEventListener('abort', fail, { once: true });
      try { write(); } catch (error) { clear(); reject(error); }
    });
  }

  async function append(session, data, timestampOffset) {
    if (!isCurrent(session) || !data?.byteLength) return;
    if(Number.isFinite(timestampOffset))session.buffer.timestampOffset=timestampOffset;
    await waitForUpdate(session.buffer, () => session.buffer.appendBuffer(data));
  }

  function bufferedHere(session, time) {
    const ranges = session.buffer?.buffered;
    if (!ranges) return false;
    for (let i = 0; i < ranges.length; i++)
      if (ranges.start(i) <= time + .08 && ranges.end(i) >= time - .08) return true;
    return false;
  }

  function bufferedAhead(session) {
    const ranges = session.buffer?.buffered;
    const time = session.video.currentTime;
    if (!ranges) return 0;
    for (let i = 0; i < ranges.length; i++)
      if (ranges.start(i) <= time + .05 && ranges.end(i) > time)
        return ranges.end(i) - time;
    return 0;
  }

  async function discardOld(session) {
    if (!isCurrent(session) || session.buffer.updating) return;
    const time = session.video.currentTime;
    const ranges = session.buffer.buffered;
    if (!ranges.length) return;
    // Retain 25 seconds behind the playhead for brief rewinds.
    const removeUntil = Math.min(time - 25, ranges.start(0) + 60);
    if (removeUntil > ranges.start(0) + 5)
      await waitForUpdate(session.buffer, () =>
        session.buffer.remove(ranges.start(0), removeUntil));
  }

  async function nextChunk(session) {
    if (!isCurrent(session) || session.running ||
        (session.finished && session.seekTo === null) ||
        !session.buffer || session.buffer.updating ||
        (session.seekTo === null && bufferedAhead(session) > 30)) return;
    session.running = true;
    try {
      if (session.seekTo !== null) {
        const time = session.seekTo;
        session.seekTo = null;
        const chunk = await session.remuxer.seek(time);
        await append(session, chunk?.data, chunk?.timestampOffset);
        session.finished = !!chunk?.finished;
      } else {
        const chunk = await session.remuxer.read();
        await append(session, chunk?.data, chunk?.timestampOffset);
        session.finished = !!chunk?.finished || !chunk?.data?.byteLength;
      }
      if (!isCurrent(session)) return;
      // MediaSource.endOfStream() can RESET duration to the last buffered
      // timestamp. A seek/remux pass can report 'finished' when only the first
      // half of a movie has been appended. Never finalize such a partial range.
      // This must be fixed at the media source; a UI high-water mark alone
      // cannot restore the missing seekable half of a truncated movie.
      const source = session.mediaSource;
      const duration = session.declaredDuration;
      if (source.readyState === 'open' && Number.isFinite(duration) && duration > 0 &&
          Number.isFinite(source.duration) && source.duration < duration - .05) {
        try { source.duration = duration; } catch (error) {
          console.warn('Could not preserve MKV media duration', error);
        }
      }
      let lastBufferedEnd = 0;
      const ranges = session.buffer.buffered;
      for (let i = 0; i < ranges.length; i++)
        lastBufferedEnd = Math.max(lastBufferedEnd, ranges.end(i));
      const atActualEnd = Number.isFinite(duration) && duration > 0 &&
        lastBufferedEnd >= duration - Math.max(1, Math.min(3, duration * .001));
      if (session.finished && session.seekTo === null && atActualEnd &&
          source.readyState === 'open' && !session.buffer.updating) {
        try { source.endOfStream(); } catch (error) {
          console.warn('MKV end-of-stream finalization failed', error);
        }
      } else if (!session.finished) {
        await discardOld(session);
      }
    } catch (error) {
      if (isCurrent(session) && error?.message !== 'Cancelled') {
        console.error('Automatic MKV audio remux failed', error);
        session.finished = true;
        if(session.initializing)throw error;
        bridge()?.notify?.('MKV audio decoding stopped: '+String(error?.message||error));
        bridge()?.el && (bridge().el.fileInfo.textContent += ' · Decoder stopped');
      }
    } finally {
      session.running = false;
      // An intervening rapid seek must not wait for the next 300 ms poll or
      // be lost merely because the previous read reached its own EOF.
      if (isCurrent(session) && session.seekTo !== null)
        void nextChunk(session);
    }
  }

  async function handleSource(source, file=null) {
    cleanup();
    const app=bridge();
    if(!app||!source||app.state.role!=='host')return false;
    if(source.kind==='file'&&app.state.file!==file)return false;
    if(source.kind==='native'&&
       (app.state.source!=='native'||app.state.nativeStreamUrl!==source.url))return false;
    if(!supported()){
      app.notify?.('This device does not expose MediaSource playback, required for MKV audio conversion.');
      return false;
    }
    const session={file,kind:source.kind,inputUrl:source.url||'',source,
      video:app.media,closed:false,url:'',originalSrc:app.media.currentSrc||app.media.src,
      wantedTime:app.media.currentTime||0,
      wasPlaying:source.kind==='native'||!app.media.paused,
      remuxer:null,mediaSource:null,buffer:null,interval:0,
      running:false,finished:false,seekTo:null,declaredDuration:0,
      onSeeking:null,onTimeUpdate:null,stage:'Loading local decoder'};
    current=session;
    try {
      // Dynamic import only after detecting incompatible audio; ordinary
      // videos never download the decoder or incur background CPU overhead.
      // Keep the decoder lazy: ordinary videos do not load WASM at startup.
      // This path is also used for Minternet's HTTP range-backed MKV streams.
      const module = await import('./vendor/libav-wasm/index.js');
      if(typeof module.makeRemuxer!=='function')
        throw new Error('The packaged libav-wasm module has no makeRemuxer export.');
      if (!isCurrent(session)) return false;
      const base = new URL('./vendor/libav-wasm/', document.baseURI).href;
      // libav-wasm bundles a fast JSPI build plus a universal Asyncify build.
      // WebView2 is Chromium-derived, but JSPI can fail on some embedded
      // runtimes. Try Asyncify first in Minternet; if it cannot load, retry
      // the normal upstream worker. The reverse order applies elsewhere.
      const normalWorker=new URL('worker.js',base).href;
      const compatibilityWorker=new URL('./mkv-asyncify-worker.js',document.baseURI).href;
      const preferCompat=source.kind==='native'||!!window.MinternetMediaLibrary;
      const workers=preferCompat?
        [compatibilityWorker,normalWorker]:[normalWorker,compatibilityWorker];
      const failures=[];
      let header=null;
      for(const workerUrl of workers){
        if(!isCurrent(session))return false;
        const mode=workerUrl===compatibilityWorker?'Asyncify compatibility':'JSPI/automatic';
        session.stage='Initializing '+mode+' FFmpeg audio worker';
        try{
          session.remuxer=await module.makeRemuxer({
            publicPath:base,workerUrl,workerOptions:{type:'module'},
            length:source.length,bufferSize:1024*1024,read:source.read
          });
          if(!isCurrent(session)){
            void session.remuxer?.destroy?.().catch(()=>{});
            return false;
          }
          session.stage='Reading MKV tracks with '+mode;
          header=await session.remuxer.init();
          if(!header?.info?.output)throw new Error('Decoder returned no track metadata');
          break;
        }catch(error){
          failures.push(mode+': '+String(error?.message||error));
          try{await session.remuxer?.destroy?.();}catch{}
          session.remuxer=null;
        }
      }
      if(!isCurrent(session))return false;
      let compatible, remuxFailure;
      try{
        if(!header)throw new Error('Both MKV decoding engines failed. '+failures.join(' | '));
        compatible=compatibleOutput(header);
      }catch(error){
        remuxFailure=error;
        session.stage='Preparing local compatible video and audio';
        app.el.fileInfo.textContent=source.name+' · Preparing compatible video locally';
        try{await session.remuxer?.destroy?.();}catch{}
        session.remuxer=null;
        if(!isCurrent(session))return false;
        try{
          const transcoder=await makeVideoFallback(session,header?.info?.input?.duration);
          header=await transcoder.init();
          if(!isCurrent(session))return false;
          compatible=compatibleOutput(header);
          session.videoTranscode=header.info.output.container==='webm'?'VP8/Opus':'H.264/AAC';
        }catch(fallbackError){
          throw new Error(String(remuxFailure.message||remuxFailure)+' | Local video recovery: '+String(fallbackError.message||fallbackError));
        }
      }
      const mime=compatible.mime;

      session.stage='Opening MediaSource stream';
      const mediaSource = new MediaSource();
      session.mediaSource = mediaSource;
      const opened = new Promise((resolve, reject) => {
        const timer=setTimeout(()=>reject(new Error('MediaSource open timed out')),15000);
        mediaSource.addEventListener('sourceopen',()=>{clearTimeout(timer);resolve();}, { once: true });
        mediaSource.addEventListener('sourceclose', () => {clearTimeout(timer);reject(new Error('MediaSource closed'));}, { once: true });
      });
      // The video and audio are in the SAME MSE timeline: host, guests, and
      // subtitles remain synchronized; no separate audio player is necessary.
      app.media.pause();
      app.state.fileReady = false;
      session.url = URL.createObjectURL(mediaSource);
      app.media.src = session.url;
      app.media.load();
      await opened;
      if (!isCurrent(session)) return false;
      session.stage='Opening decoded audio/video buffer';
      session.buffer = mediaSource.addSourceBuffer(mime);
      session.buffer.mode = 'segments';
      session.buffer.timestampOffset = header.timestampOffset || 0;
      const duration = Number(header.info?.input?.duration);
      if (Number.isFinite(duration) && duration > 0) {
        session.declaredDuration = duration;
        mediaSource.duration = duration;
      }

      session.stage='Appending MKV media initialization segment';
      await append(session, compatible.data);
      if (!isCurrent(session)) return false;
      session.stage='Decoding first audio segment';
      session.initializing=true;
      try{await nextChunk(session);}
      finally{session.initializing=false;}

      session.onSeeking = () => {
        if (!isCurrent(session)) return;
        const time = session.video.currentTime;
        if (!bufferedHere(session, time)) {
          session.seekTo = time;
          session.finished = false;
          void nextChunk(session);
        }
      };
      session.onTimeUpdate = () => { if (isCurrent(session)) void nextChunk(session); };
      app.media.addEventListener('seeking', session.onSeeking);
      app.media.addEventListener('timeupdate', session.onTimeUpdate);
      session.interval = setInterval(() => void nextChunk(session), 300);
      // A native stream was already playing when conversion was requested.
      // Retain that intent and timeline after moving to fragmented MP4.
      if(session.wantedTime>0){
        try{app.media.currentTime=session.wantedTime;}catch{}
      }
      if(session.wasPlaying){
        const resume=app.media.play();
        if(resume?.catch)void resume.catch(()=>app.notify?.(
          'Compatible audio is ready. Press Play once to enable sound.'));
      }
      app.el.fileInfo.textContent = source.name + (session.videoTranscode ?
        (session.videoTranscode==='VP8/Opus'?' · Compatible VP8 video / Opus audio (automatic; local FFmpeg)':' · Compatible H.264 video / AAC audio (automatic; local FFmpeg)') :
        ' · Compatible AAC audio (automatic; local FFmpeg)');
      return true;
    } catch (error) {
      console.warn('Automatic MKV audio compatibility failed at '+session.stage,error);
      if (isCurrent(session)) {
        const wasUsingMSE=!!session.url&&app.media.src===session.url;
        const original=session.originalSrc;
        cleanup();
        if(wasUsingMSE&&original){
          try{app.media.src=original;app.media.load();}catch{}
        }
        const reason=String(error?.message||error||'unknown error').slice(0,220);
        const message='MKV playback recovery failed ('+session.stage+'): '+reason;
        app.el.fileInfo.textContent=source.name+' · Playback recovery unavailable';
        app.notify?.(message);
        // Keep the native file or loopback stream playable when the optional
        // decoder fails. Never leave the <video> element on a dead MSE blob.
        if(wasUsingMSE&&session.wasPlaying){
          const resume=app.media.play();
          if(resume?.catch)void resume.catch(()=>{});
        }
      }
      return false;
    }
  }
  async function handle(file){
    try{
      const source=window.MarmaladeMkvIO?.fromFile(file);
      if(!source)throw new Error('MKV decoder source adapter was not bundled.');
      return await handleSource(source,file);
    }catch(error){
      bridge()?.notify?.('MKV audio setup failed: '+String(error?.message||error));
      return false;
    }
  }
  async function handleNative({url,name,size}={}){
    try{
      const source=window.MarmaladeMkvIO?.fromNativeStream({url,name,size});
      if(!source)throw new Error('Minternet MKV media-range adapter was not bundled.');
      return await handleSource(source);
    }catch(error){
      bridge()?.notify?.('Minternet MKV audio setup failed: '+String(error?.message||error));
      return false;
    }
  }

  window.MarmaladeMkvAudio = {
    handle,handleNative,cleanup,
    getDuration: () => current && isCurrent(current) &&
      Number.isFinite(current.declaredDuration) && current.declaredDuration > 0 ?
      current.declaredDuration : 0
  };
  window.addEventListener('marmalade:media-cleared', cleanup);
})();
