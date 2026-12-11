/* Standalone video-only system PiP. No Document PiP window or application chrome.
 * The source player owns sound, timing, seek and room synchronization. */
(()=>{
'use strict';
const $=id=>document.getElementById(id);
const media=$('player'),monitor=$('hostMonitor'),subtitles=$('subtitleOverlay'),bitmapSubtitles=$('pgsSubtitleOverlay');
if(!media)return;
const canvas=document.createElement('canvas');
const ctx=canvas.getContext('2d',{alpha:false});
const captionCanvas=document.createElement('canvas');
const captionCtx=captionCanvas.getContext('2d',{alpha:true});
if(!ctx||!canvas.captureStream)return;
const pip=document.createElement('video');
pip.id='marmaladeStandalonePipVideo';
pip.muted=true;pip.autoplay=true;pip.playsInline=true;
pip.setAttribute('aria-hidden','true');
// Keep the stream video on-screen for browser frame scheduling, but imperceptible.
pip.style.cssText='position:fixed;left:0;top:0;width:320px;height:180px;object-fit:contain;object-position:center;opacity:.01;pointer-events:none;z-index:-1';
document.body.appendChild(pip);
let stream=null,loop=0,prewarmTimer=0,active=false,starting=false;
let frameSource=null,frameCallback=null,lastFrameAt=0,lastMediaTime=NaN,manualCapture=false;
let captionKey='',captionVisible=false,lastCaptionRefresh=0;
let worker=null,workerTrack=null,workerInput=null,workerSource=null,workerFailed=false,workerFrames=0;
let windowRatio=0,pipWindow=null,resizeHandler=null,captionSerial=0;
let pictureWidth=0,pictureHeight=0,lastBitmapFrame=null;
const segmenter=typeof Intl.Segmenter==='function'?new Intl.Segmenter(undefined,{granularity:'word'}):null;
const piPControls=['play','pause','previoustrack','nexttrack','seekbackward','seekforward','seekto'];
let width=0,height=0,frame=0,notified=false;
const source=()=>{
 const cover=$('guestLiveCover');
 if(cover&&!cover.hidden&&cover.readyState>=2&&cover.videoWidth>0)return cover;
 return document.querySelector('.stage.host-monitor-active')&&monitor?.readyState>=2&&monitor.videoWidth>0?monitor:media;
};
const gamma=()=>window.MarmaladeAdaptiveBrightness?.getLevel?.()?
  Math.max(.43,Math.min(1,Number(window.MarmaladeAdaptiveBrightness?.getGamma?.())||1)):1;
function ensureDimensions(){
 const video=source();
 const w=video?.videoWidth||640,h=video?.videoHeight||360;
 const scale=Math.min(1,960/w,540/h);
 const pw=Math.max(2,Math.round(w*scale/2)*2),ph=Math.max(2,Math.round(h*scale/2)*2);
 const ratio=windowRatio||pw/ph;
 // Match the system viewport if it refuses the source ratio, using black
 // padding rather than stretching the picture or any of its lettering.
 // A portrait or unusually wide OS window must not inflate the compositor
 // beyond its 960×540 budget. Scale the padded rectangle, then fit the
 // original picture inside it without cropping or distorting the source.
 const paddedW=Math.max(pw,ph*ratio),paddedH=Math.max(ph,pw/ratio);
 const budget=Math.min(1,960/paddedW,540/paddedH);
 const nextW=Math.max(2,Math.floor(paddedW*budget/2+1e-8)*2);
 const nextH=Math.max(2,Math.floor(paddedH*budget/2+1e-8)*2);
 const fit=Math.min(1,nextW/w,nextH/h);
 const nextPictureW=Math.max(2,Math.floor(w*fit/2+1e-8)*2);
 const nextPictureH=Math.max(2,Math.floor(h*fit/2+1e-8)*2);
 if(width!==nextW||height!==nextH||pictureWidth!==nextPictureW||pictureHeight!==nextPictureH){
   width=nextW;height=nextH;pictureWidth=nextPictureW;pictureHeight=nextPictureH;
   canvas.width=width;canvas.height=height;captionCanvas.width=width;captionCanvas.height=height;captionKey='';
   pip.style.width=Math.round(180*width/height)+'px';pip.style.height='180px';
   pip.style.aspectRatio=width+' / '+height;
   pip.setAttribute('width',String(width));pip.setAttribute('height',String(height));
   worker?.postMessage({type:'geometry',width,height,pictureWidth,pictureHeight});
 }
}
function trackWindowGeometry(win){
 if(!win?.addEventListener)return;
 pipWindow=win;
 resizeHandler=()=>{
   const r=Number(win.width)/Number(win.height);
   const video=source(),sourceRatio=video.videoWidth/video.videoHeight;
   if(!Number.isFinite(r)||r<.3||r>4||!Number.isFinite(sourceRatio))return;
   // Only compensate when the OS actually imposes a different rectangle.
   const next=Math.abs(r/sourceRatio-1)>.035?r:0;
   if(Math.abs(next-windowRatio)<.01)return;
   windowRatio=next;ensureDimensions();paintSubtitles();publishWorkerState();
   if(!worker)draw();
 };
 win.addEventListener('resize',resizeHandler);resizeHandler();
}
function publishWorkerState(){
 if(!worker)return;
 worker.postMessage({type:'gamma',gamma:gamma()});
}
function publishCaption(){
 if(!worker)return;
 const target=worker,serial=++captionSerial;
 if(!captionVisible){target.postMessage({type:'caption',bitmap:null});return;}
 if(typeof createImageBitmap!=='function')return;
 createImageBitmap(captionCanvas).then(bitmap=>{
   if(worker!==target||serial!==captionSerial){bitmap.close();return;}
   target.postMessage({type:'caption',bitmap},[bitmap]);
 }).catch(()=>{});
}
// The worker receives decoded frames from a real media track. No page
// animation callback, interval, canvas capture or per-frame message drives it.
function mediaWorker(){
 let geometry=null,caption=null,gamma=1,count=0,enabled=false;
 const canvas=new OffscreenCanvas(2,2),ctx=canvas.getContext('2d',{alpha:false});
 self.onmessage=async event=>{
   const m=event.data;
   if(m.type==='geometry'){geometry=m;return;}
   if(m.type==='active'){enabled=!!m.value;return;}
   if(m.type==='gamma'){gamma=m.gamma;return;}
   if(m.type==='caption'){caption?.close();caption=m.bitmap;return;}
   if(m.type!=='start')return;
   try{
     await m.readable.pipeThrough(new TransformStream({transform(frame,controller){
       try{
         if(!enabled&&count>0)return; // warm one frame, then idle until PiP opens
         const sw=frame.displayWidth,sh=frame.displayHeight;
         const g=geometry||{width:sw,height:sh,pictureWidth:sw,pictureHeight:sh};
         if(canvas.width!==g.width||canvas.height!==g.height){canvas.width=g.width;canvas.height=g.height;}
         const scale=Math.min(g.pictureWidth/sw,g.pictureHeight/sh),dw=sw*scale,dh=sh*scale;
         ctx.fillStyle='#000';ctx.fillRect(0,0,g.width,g.height);
         if('filter' in ctx)ctx.filter=gamma<.999?'brightness('+Math.pow(.5,gamma-1).toFixed(3)+')':'none';
         ctx.drawImage(frame,(g.width-dw)/2,(g.height-dh)/2,dw,dh);
         if('filter' in ctx)ctx.filter='none';
         if(caption)ctx.drawImage(caption,0,0,g.width,g.height);
         controller.enqueue(new VideoFrame(canvas,{timestamp:frame.timestamp,duration:frame.duration??undefined}));
         if(++count===1||count%60===0)self.postMessage({type:'frames',count});
       }finally{frame.close();}
     }})).pipeTo(m.writable);
   }catch(error){self.postMessage({type:'error',message:String(error)});}
 };
}
function stopWorker(){
 if(worker){worker.terminate();worker=null;}
 workerTrack?.stop();workerInput?.stop();
 workerTrack=null;workerInput=null;workerSource=null;workerFrames=0;captionSerial++;
}
function startWorker(video){
 // The canvas follows guest live/file handoffs without replacing the PiP track.
 if(window.MarmaladeAddonBridge?.state.role==='guest')return false;
 if(workerFailed||typeof Worker!=='function'||typeof OffscreenCanvas!=='function'||
    typeof MediaStreamTrackProcessor!=='function'||typeof MediaStreamTrackGenerator!=='function'||
    typeof VideoFrame!=='function'||typeof createImageBitmap!=='function')return false;
 if(worker&&workerSource===video)return true;
 if(active&&worker)return true;
 let captured=null,owned=null,generator=null,url=null;
 try{
   // Clone only the picture track; main video keeps exclusive sound/transport.
   const direct=video.srcObject?.getVideoTracks?.()[0];
   if(direct)owned=direct.clone();
   else{
     const capture=video.captureStream||video.mozCaptureStream;
     if(!capture)return false;
     captured=capture.call(video);
     owned=captured.getVideoTracks()[0];
     for(const audio of captured.getAudioTracks())audio.stop();
   }
   if(!owned)return false;
   stopWorker();
   const processor=new MediaStreamTrackProcessor({track:owned,maxBufferSize:1});
   generator=new MediaStreamTrackGenerator({kind:'video'});
   url=URL.createObjectURL(new Blob(['('+mediaWorker.toString()+')()'],{type:'text/javascript'}));
   const next=new Worker(url);URL.revokeObjectURL(url);url=null;
   worker=next;workerInput=owned;workerTrack=generator;workerSource=video;workerFrames=0;
   const failed=()=>{
     if(worker!==next)return;
     workerFailed=true;stopWorker();
     // Retain the established canvas path on unsupported or failing engines.
     if(active){if(document.pictureInPictureElement===pip)void document.exitPictureInPicture().catch(()=>{});}
     else{stream=null;prepare();}
   };
   next.onerror=failed;
   next.onmessage=e=>{if(e.data.type==='error')failed();else if(e.data.type==='frames')workerFrames=e.data.count;};
   next.postMessage({type:'start',readable:processor.readable,writable:generator.writable},[processor.readable,generator.writable]);
   if(stream)stream.getVideoTracks().forEach(t=>t.stop?.());
   stream=new MediaStream([generator]);pip.srcObject=stream;
   captionKey='';ensureDimensions();
   next.postMessage({type:'geometry',width,height,pictureWidth,pictureHeight});
   paintSubtitles();publishWorkerState();
   if(pip.paused)void pip.play().catch(()=>{});
   return true;
 }catch(error){
   if(url)URL.revokeObjectURL(url);
   owned?.stop();generator?.stop();stopWorker();workerFailed=true;return false;
 }
}
function videoFilter(){
 const g=gamma();
 if(g>=.999)return 'none';
 // Canvas filter lets the browser composite the gamma effect without
 // synchronously copying every video pixel to JavaScript and back.
 const svg='url(#adaptiveBrightnessGamma)';
 if('filter' in ctx){
   ctx.filter=svg;
   if(ctx.filter!=='none')return svg;
   return 'brightness('+Math.pow(.5,g-1).toFixed(3)+')';
 }
 return 'none';
}
function paintSubtitles(){
 if(!captionCtx||!subtitles)return;
 const now=performance.now();
 if(now-lastCaptionRefresh>=65){lastCaptionRefresh=now;window.MarmaladeSubtitleRefresh?.();}
 const text=subtitles.hidden?'':subtitles.textContent||'';
 // Only reflow and rasterize on actual cue/style/size changes.
 const bitmap=bitmapSubtitles&&!bitmapSubtitles.hidden&&bitmapSubtitles.width>0?bitmapSubtitles:null;
 const bitmapFrame=bitmap?bitmap._pgsFrame||bitmap:null;
 const key=width+'x'+height+'|'+text+'|'+subtitles.style.cssText;
 if(key===captionKey&&bitmapFrame===lastBitmapFrame)return;
 lastBitmapFrame=bitmapFrame;
 captionKey=key;
 captionCtx.clearRect(0,0,width,height);
 captionVisible=!!text.trim()||!!bitmap;
 if(bitmap)captionCtx.drawImage(bitmap,(width-pictureWidth)/2,(height-pictureHeight)/2,pictureWidth,pictureHeight);
 if(!text.trim()){publishCaption();return;}
 const style=getComputedStyle(subtitles),lines=text.split('\n');
 const userSize=Math.max(12,Math.min(64,Number(window.MarmaladeSubtitleFontSize?.())||24));
 // 10% of picture height at the normal 24px setting: ~20px on a
 // 200px-tall mini-player. Keep relative proportions as the OS resizes it.
 const px=Math.max(18,Math.min(pictureHeight*.19,pictureHeight*.105*(userSize/24)));
 const maxWidth=pictureWidth*.92,c=captionCtx;
 const fontAt=n=>`${style.fontWeight||'500'} ${n}px ${style.fontFamily||'sans-serif'}`;
 c.save();
 try{
   c.font=fontAt(px);c.textAlign='center';c.textBaseline='bottom';
   if('fontKerning' in c)c.fontKerning='normal';
   if('letterSpacing' in c)c.letterSpacing='0px';
   if('wordSpacing' in c)c.wordSpacing='0px';
   const output=[];
   for(const line of lines){
     const segments=segmenter?[...segmenter.segment(line)].map(x=>x.segment):line.match(/\S+|\s+/gu)||[];
     let piece='';
     for(const token of segments){
       const test=piece+token;
       if(piece.trim()&&token.trim()&&c.measureText(test.trimEnd()).width>maxWidth){
         output.push(piece.trimEnd());piece=token.trimStart();
       }else piece=test;
     }
     output.push(piece.trimEnd());
   }
   const size=Math.min(px,pictureHeight*.78/Math.max(1,output.length*1.35));
   const lineHeight=size*1.35,bottom=(height-pictureHeight)/2+Math.max(4,pictureHeight*.07);
   output.forEach((line,i,arr)=>{
     if(!line)return;
     const y=height-bottom-(arr.length-1-i)*lineHeight;
     const first=[...line].find(ch=>/\p{L}/u.test(ch))||'';
     c.direction=/[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u.test(first)?'rtl':'ltr';
     c.font=fontAt(size);
     const measured=c.measureText(line).width;
     const fit=measured>maxWidth?size*maxWidth/measured:size;
     c.font=fontAt(fit);
     c.lineJoin='round';c.lineWidth=Math.max(1,fit*.11);
     c.strokeStyle='rgba(0,0,0,.9)';c.strokeText(line,width/2,y);
     c.fillStyle=style.color||'#fff';c.fillText(line,width/2,y);
   });
 }finally{c.restore();}
 publishCaption();
}

function draw(){
 const video=source();
 if(!video||video.readyState<2||!video.videoWidth)return false;
 ensureDimensions();
 if(worker){paintSubtitles();publishWorkerState();return true;}
 try{
   ctx.fillStyle='#000';ctx.fillRect?.(0,0,width,height);
   if('filter' in ctx)ctx.filter=videoFilter();
   const scale=Math.min(pictureWidth/video.videoWidth,pictureHeight/video.videoHeight);
   const dw=video.videoWidth*scale,dh=video.videoHeight*scale;
   ctx.drawImage(video,(width-dw)/2,(height-dh)/2,dw,dh);
   if('filter' in ctx)ctx.filter='none';
   paintSubtitles();
   if(captionVisible)ctx.drawImage(captionCanvas,0,0);
   if(manualCapture)stream?.getVideoTracks()[0]?.requestFrame?.();
   lastFrameAt=performance.now();lastMediaTime=video.currentTime;frame++;return true;
 }
 catch(error){if(!notified){console.debug('PiP frame compositor unavailable',error);notified=true;}return false;}
}
function cancelFrameCallback(){
 if(frameSource&&frameCallback!==null)frameSource.cancelVideoFrameCallback?.(frameCallback);
 frameSource=null;frameCallback=null;
}
function scheduleFrame(){
 const video=source();
 if(frameSource!==video)cancelFrameCallback();
 if(!active||frameCallback!==null||typeof video?.requestVideoFrameCallback!=='function')return;
 frameSource=video;
 frameCallback=video.requestVideoFrameCallback(()=>{
   frameCallback=null;
   if(!active)return;
   if(source()===video)draw();
   scheduleFrame();
 });
}
function startLoop(){
 if(loop)return;
 if(worker){draw();return;}
 draw();scheduleFrame();
 // Old engines, hidden tabs and paused seeks may stop frame callbacks.
 // A lightweight watchdog only paints if the source clock has advanced
 // and decoded-frame callbacks have stalled, never on every idle tick.
 loop=setInterval(()=>{
   if(!active)return;
   scheduleFrame();
   const video=source();
   if(video&&!video.paused&&performance.now()-lastFrameAt>48&&video.currentTime!==lastMediaTime)draw();
 },16);
}
function stopLoop(){if(loop){clearInterval(loop);loop=0;}cancelFrameCallback();}
// Canvas capture must start BEFORE painting the first frame. The previous
// implementation captured an untouched canvas and waited for PiP to be active
// before drawing again, which left its source with no decodable first frame.
function prepare(){
 const video=source();
 if(!video||video.readyState<2||!video.videoWidth)return false;
 if(worker&&!active&&workerSource!==video){stopWorker();stream=null;}
 if(!stream&&startWorker(video))return true;
 if(worker){draw();return true;}
 if(!stream){
   ensureDimensions();
   stream=canvas.captureStream(0);
   manualCapture=typeof stream.getVideoTracks()[0]?.requestFrame==='function';
   if(!manualCapture){stream.getTracks().forEach(track=>track.stop());stream=canvas.captureStream(60);}
   pip.srcObject=stream;
 }
 const painted=draw();
 if(painted){
   try{stream.getVideoTracks()[0]?.requestFrame?.();}catch{}
 }
 if(pip.paused)void pip.play().catch(error=>console.debug('PiP video prewarm',error));
 if(pip.readyState<2 && !prewarmTimer){
   prewarmTimer=setInterval(()=>{
     if(pip.readyState>=2){clearInterval(prewarmTimer);prewarmTimer=0;return;}
     if(draw())try{stream?.getVideoTracks()[0]?.requestFrame?.();}catch{}
   },120);
 }
 return painted;
}
function press(id){
 const control=$(id);
 if(control && !control.disabled)control.click();
}
function seekTo(time){
 const seek=$('seek');
 if(!seek||seek.disabled||!Number.isFinite(media.duration)||media.duration<=0)return;
 seek.value=String(Math.max(0,Math.min(1000,1000*time/media.duration)));
 seek.dispatchEvent(new Event('change',{bubbles:true}));
}
function positionState(){
 if(!active || !navigator.mediaSession)return;
 const session=navigator.mediaSession;
 session.playbackState=media.paused?'paused':'playing';
 if(Number.isFinite(media.duration)&&media.duration>0){
   try{session.setPositionState?.({
     duration:media.duration,playbackRate:media.playbackRate||1,
     position:Math.min(media.duration,Math.max(0,media.currentTime||0))
   });}catch{}
 }
}
function installControls(){
 const session=navigator.mediaSession;
 if(!session?.setActionHandler)return;
 const controls={
   play:()=>{if(media.paused)press('playPause');},
   pause:()=>{if(!media.paused)press('playPause');},
   previoustrack:()=>press('skipBack'),
   nexttrack:()=>press('skipForward'),
   seekbackward:()=>press('skipBack'),
   seekforward:()=>press('skipForward'),
   seekto:details=>{if(Number.isFinite(details.seekTime))seekTo(details.seekTime);}
 };
 for(const action of piPControls){
   try{session.setActionHandler(action,controls[action]);}catch{}
 }
 positionState();
}
function clean(){
 active=false;starting=false;stopLoop();
 if(pipWindow&&resizeHandler)pipWindow.removeEventListener?.('resize',resizeHandler);
 pipWindow=null;resizeHandler=null;windowRatio=0;
 if(worker){stopWorker();stream=null;pip.srcObject=null;}
 else if(stream){stream.getVideoTracks().forEach(t=>t.stop?.());stream=null;pip.srcObject=null;}
 captionKey='';
 if(prewarmTimer){clearInterval(prewarmTimer);prewarmTimer=0;}
 if(navigator.mediaSession?.setActionHandler){
   for(const action of piPControls){
     try{navigator.mediaSession.setActionHandler(action,null);}catch{}
   }
 }
 window.MarmaladeAdaptiveBrightness?.setExternalPlayback?.(false);
}
pip.addEventListener('leavepictureinpicture',clean);
pip.addEventListener('webkitpresentationmodechanged',()=>{if(pip.webkitPresentationMode!=='picture-in-picture'&&active)clean();});
// Native PiP buttons must use the same transport events as the main player,
// so host and guest playback stay synchronized.
pip.addEventListener('pause',()=>{
 if(active&&document.pictureInPictureElement===pip&&!media.paused)press('playPause');
});
pip.addEventListener('play',()=>{
 if(active&&document.pictureInPictureElement===pip&&media.paused)press('playPause');
});
media.addEventListener('loadeddata',prepare);
media.addEventListener('canplay',prepare);
for(const video of [media,monitor].filter(Boolean))video.addEventListener('resize',()=>{if(active){draw();scheduleFrame();}});
// Font loading can change glyph metrics without changing the caption text.
document.fonts?.addEventListener?.('loadingdone',()=>{captionKey='';if(active)draw();});
media.addEventListener('playing',()=>{
 prepare();
 if(active){
   if(pip.paused)void pip.play().catch(()=>{});
   draw();positionState();
 }
});
media.addEventListener('seeked',()=>{if(active){draw();positionState();}});
for(const video of [media,monitor].filter(Boolean))video.addEventListener('timeupdate',()=>{if(video===media)positionState();if(worker&&source()===video){paintSubtitles();publishWorkerState();}},{passive:true});
if(typeof MutationObserver==='function'&&subtitles)new MutationObserver(()=>{if(worker)paintSubtitles();}).observe(subtitles,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['hidden','style']});
media.addEventListener('ratechange',positionState,{passive:true});
media.addEventListener('pause',()=>{
 if(active){
   draw();
   if(!pip.paused)pip.pause();
   positionState();
 }
});
window.addEventListener('pagehide',clean);
async function exit(){
 if(document.pictureInPictureElement===pip)await document.exitPictureInPicture();
 else if(pip.webkitPresentationMode==='picture-in-picture')pip.webkitSetPresentationMode('inline');
 else clean();
}
async function enter(){
 if(starting)return false;
 if(active||document.pictureInPictureElement===pip){await exit();return true;}
 const standard=!!(document.pictureInPictureEnabled&&pip.requestPictureInPicture);
 const webkit=typeof pip.webkitSetPresentationMode==='function';
 if(!standard&&!webkit)throw new Error('This browser does not support standalone system Picture-in-Picture.');
 if(media.readyState<2)throw new Error('Load a movie first.');
 if(!prepare()||!stream)throw new Error('The video could not be rendered for the mini-player.');
 starting=true;
 // Register before opening PiP so Chromium knows which native controls to show.
 installControls();
 try{
   worker?.postMessage({type:'active',value:true});
   draw(); // Movie, subtitles and adaptive gamma composited BEFORE native PiP.
   if(pip.readyState<2){
     // A short readiness wait permits the first click and reopening after exit.
     // It is bounded to avoid exhausting the browser's transient user gesture.
     await new Promise((resolve,reject)=>{
       const ready=()=>{if(pip.readyState>=2){clearTimeout(timer);pip.removeEventListener('loadeddata',ready);resolve();}};
       const timer=setTimeout(()=>{pip.removeEventListener('loadeddata',ready);reject(Error('Video-only feed is not ready. Try Pop-Out again.'));},750);
       pip.addEventListener('loadeddata',ready);ready();
     });
   }
   let win;
   if(standard)win=await pip.requestPictureInPicture();
   else{
     if(pip.webkitSupportsPresentationMode&&!pip.webkitSupportsPresentationMode('picture-in-picture'))throw Error('Video-only PiP unsupported for this stream');
     pip.webkitSetPresentationMode('picture-in-picture');
     if(pip.webkitPresentationMode!=='picture-in-picture')throw Error('Native video PiP did not open');
   }
   active=true;trackWindowGeometry(win);window.MarmaladeAdaptiveBrightness?.setExternalPlayback?.(true);
   positionState();
   startLoop();
   return true;
 }catch(error){clean();throw error;}
 finally{starting=false;}
}
window.MarmaladeStandalonePiP={enter,exit,isActive:()=>active,draw,getFrames:()=>worker?workerFrames:frame,
  hasVideoOnlySurface:()=>!!pip.srcObject,stop:clean,
  getDiagnostics:()=>({frames:worker?workerFrames:frame,pipeline:worker?'media-worker':'canvas-fallback',pictureWidth,pictureHeight,windowRatio,sourceReady:source()?.readyState||0,
    pipReady:pip.readyState,canvasWidth:width,canvasHeight:height,active})};
})();