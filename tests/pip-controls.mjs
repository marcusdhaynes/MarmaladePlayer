import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {extname,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const mime={'.html':'text/html','.js':'application/javascript',
  '.css':'text/css','.json':'application/json','.svg':'image/svg+xml'};
const server=createServer((request,response)=>{
  const relative=new URL(request.url,'http://localhost').pathname.slice(1)||'index.html';
  const path=resolve(root,decodeURIComponent(relative));
  if(path!==root&&!path.startsWith(root+sep)){
    response.writeHead(403);response.end();return;
  }
  try{
    const data=readFileSync(path);
    response.writeHead(200,{'content-type':mime[extname(path)]||'application/octet-stream'});
    response.end(data);
  }catch{response.writeHead(404);response.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,
  args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
try{
  const page=await browser.newPage({viewport:{width:900,height:680}});
  await page.addInitScript(()=>{
    // Even when Document PiP is advertised, the button must only request
    // native video PiP. Fail loudly if the app ever opens a document window.
    window.__documentPipRequests=0;
    Object.defineProperty(window,'documentPictureInPicture',{configurable:true,writable:true,value:{
      async requestWindow(){window.__documentPipRequests++;throw Error('Document PiP is forbidden');}
    }});
    let nativePip=null;
    window.__nativePipRequests=0;
    window.__pipSubtitlePaints=[];
    const pipWindow=new EventTarget();
    pipWindow.width=640;pipWindow.height=360;
    window.__pipTestWindow=pipWindow;
    Object.defineProperty(document,'pictureInPictureEnabled',
      {configurable:true,get:()=>true});
    Object.defineProperty(document,'pictureInPictureElement',
      {configurable:true,get:()=>nativePip});
    HTMLVideoElement.prototype.requestPictureInPicture=async function(){
      nativePip=this;
      window.__nativePipRequests++;
      this.dispatchEvent(new Event('enterpictureinpicture'));
      return pipWindow;
    };
    document.exitPictureInPicture=async()=>{
      const old=nativePip;nativePip=null;
      old?.dispatchEvent(new Event('leavepictureinpicture'));
    };
    const originalFillText=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(text,...args){
      // Captions may be word-wrapped into multiple fillText calls. Keep
      // the actual rasterization text rather than expecting one full line.
      window.__pipSubtitlePaints.push(String(text));
      if(window.__pipSubtitlePaints.length>100)
        window.__pipSubtitlePaints.shift();
      return originalFillText.call(this,text,...args);
    };
  });
  await page.route('**/peerjs@*/**',route=>route.fulfill({
    status:200,contentType:'application/javascript',
    body:'window.Peer=class {on(){} destroy(){}};'
  }));
  await page.route('https://unpkg.com/**',route=>route.fulfill({
    status:200,contentType:'application/javascript',
    body:'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'
  }));
  await page.goto('http://127.0.0.1:'+server.address().port+'/',
    {waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>Boolean(window.MarmaladeAddonBridge &&
    window.MarmaladeAdaptiveBrightness && window.MarmaladeStandalonePiP));
  await page.evaluate(async()=>{
    const bridge=window.MarmaladeAddonBridge;
    const video=bridge.media,canvas=document.createElement('canvas');
    canvas.width=640;canvas.height=360;
    const ctx=canvas.getContext('2d');
    let frame=0;
    const paint=()=>{
      ctx.fillStyle='#c12026';ctx.fillRect(0,0,640,360);
      ctx.fillStyle='#ffc844';ctx.fillRect(20+(frame++%120),25,95,70);
    };
    paint();
    window.__testVideoTimer=setInterval(paint,42);
    video.muted=true;
    video.srcObject=canvas.captureStream(24);
    video.playsInline=true;
    await video.play();
    bridge.state.role='host';
    bridge.state.source='file';
    bridge.el.stage.classList.add('has-video','controls-visible');
    bridge.el.empty.hidden=true;
    bridge.state.subtitlesEnabled=true;
    bridge.state.subtitles=[{
      start:0,end:120,text:'CAPTIONS IN PICTURE-IN-PICTURE'
    }];
    window.MarmaladeAdaptiveBrightness.setLevel(72);
    window.MarmaladeSubtitleRefresh();
  });
  await page.waitForFunction(()=>{
    const diag=window.MarmaladeStandalonePiP.getDiagnostics();
    return diag.sourceReady>=2 && diag.pipReady>=2 &&
      diag.canvasWidth>=320 && diag.frames>0;
  },null,{timeout:15000});
  await page.locator('#popoutBtn').click({force:true});
  await page.waitForFunction(()=>window.MarmaladeStandalonePiP.isActive(),null,
    {timeout:10000});
  await page.waitForFunction(()=>window.__pipSubtitlePaints.join('').replace(/\s+/g,'').includes('CAPTIONSINPICTURE-IN-PICTURE'),null,{timeout:10000});
  const active=await page.evaluate(()=>{
    const diag=window.MarmaladeStandalonePiP.getDiagnostics();
    const pip=document.pictureInPictureElement;
    return {diag,requests:window.__nativePipRequests,documentRequests:window.__documentPipRequests,mainPlaying:!document.getElementById('player').paused,
      separateVideo:pip?.id==='marmaladeStandalonePipVideo',
      muted:pip?.muted,hasStream:!!pip?.srcObject?.getVideoTracks().length,
      stageStillOwned:!!document.getElementById('dropZone'),
      controlsStillOwned:!!document.getElementById('theaterControls'),
      subtitles:document.getElementById('subtitleOverlay').textContent,
      subtitlePaints:window.__pipSubtitlePaints,
      external:window.MarmaladeAdaptiveBrightness.isExternalPlayback()};
  });
  assert.equal(active.requests,1,'Pop-Out must use native system PiP');
  assert.equal(active.documentRequests,0,'Never request Document PiP even when available');
  assert.equal(active.mainPlaying,true,'Keep original video playing in the web app');
  assert.equal(active.separateVideo,true,'PiP has a standalone video-only surface');
  assert.equal(active.muted,true,'PiP composition must not duplicate audio output');
  assert.equal(active.hasStream,true,'PiP must have an actual canvas video track');
  assert.equal(active.stageStillOwned,true,'Keep application controls in the main window');
  assert.equal(active.controlsStillOwned,true,'Never move the app chrome into a popup');
  assert.equal(active.external,true,'Adaptive brightness must track external playback');
  assert.match(active.subtitles,/CAPTIONS IN PICTURE-IN-PICTURE/);
  assert.match(active.subtitlePaints.join('').replace(/\s+/g,''),/CAPTIONSINPICTURE-IN-PICTURE/,
    'All timed caption words must be rasterized, including wrapped captions');
  assert(active.diag.frames>0,'PiP video compositor must render frames');
  assert(active.diag.canvasWidth<=960 && active.diag.canvasHeight<=540,
    'PiP video compositor must stay within its lightweight resolution budget');
  for(const [w,h] of [[300,1000],[1000,250],[640,360]]){
    const geometry=await page.evaluate(([w,h])=>{
      const win=window.__pipTestWindow;
      win.width=w;win.height=h;win.dispatchEvent(new Event('resize'));
      return window.MarmaladeStandalonePiP.getDiagnostics();
    },[w,h]);
    assert(geometry.canvasWidth<=960 && geometry.canvasHeight<=540,
      'Resized PiP must remain within the compositor budget');
    assert(geometry.pictureWidth<=geometry.canvasWidth && geometry.pictureHeight<=geometry.canvasHeight,
      'Picture must fit inside the canvas');
    assert(Math.abs(geometry.pictureWidth/geometry.pictureHeight-640/360)<.05,
      'The original movie aspect ratio must be preserved');
    assert(Math.abs(geometry.canvasWidth/geometry.canvasHeight-w/h)<.05,
      'Letterboxed canvas must follow the system window aspect ratio');
  }
  await page.locator('#popoutBtn').click({force:true});
  await page.waitForFunction(()=>!window.MarmaladeStandalonePiP.isActive(),null,
    {timeout:10000});
  assert.equal(await page.evaluate(()=>
    window.MarmaladeAdaptiveBrightness.isExternalPlayback()),false,
    'Returning from PiP must restore the original brightness state');
  // Reopening after closing must create another standalone video surface,
  // not a document popup or a fallback to the application stage.
  await page.locator('#popoutBtn').click();
  await page.waitForFunction(()=>window.MarmaladeStandalonePiP.isActive(),null,{timeout:10000});
  assert.deepEqual(await page.evaluate(()=>({
    requests:window.__nativePipRequests,documentRequests:window.__documentPipRequests,
    video:document.pictureInPictureElement?.id,main:window.MarmaladeAddonBridge.el.stage.ownerDocument===document,
    playing:!document.getElementById('player').paused
  })),{requests:2,documentRequests:0,video:'marmaladeStandalonePipVideo',main:true,playing:true});
  await page.locator('#popoutBtn').click();
  await page.waitForFunction(()=>!window.MarmaladeStandalonePiP.isActive(),null,{timeout:10000});
  console.log('PASS video-only PiP opens and reopens without moving the application or pausing its video');
  // Android floats the same WebView rather than creating a document popup.
  await page.evaluate(()=>window.dispatchEvent(
    new CustomEvent('marmalade:native-floating',{detail:{active:true}})));
  const android=await page.locator('#theaterControls').evaluate(node=>({
    display:getComputedStyle(node).display,
    visibility:getComputedStyle(node).visibility,
    width:node.getBoundingClientRect().width
  }));
  assert.equal(android.display,'block');
  assert.equal(android.visibility,'visible');
  assert(android.width>0,'Native floating controls need a drawable surface');
  assert.equal(await page.evaluate(()=>
    window.MarmaladeAdaptiveBrightness.isExternalPlayback()),true);
  await page.evaluate(()=>{
    window.dispatchEvent(new CustomEvent('marmalade:native-floating',{detail:{active:false}}));
    clearInterval(window.__testVideoTimer);
  });
  assert.equal(await page.evaluate(()=>
    window.MarmaladeAdaptiveBrightness.isExternalPlayback()),false);
  const androidSource=readFileSync(resolve(root,'mobile/scripts/patch-native.mjs'),'utf8');
  assert.match(androidSource,/int width=Math\.max\(1,startWidth\+dx\)/,
    'Android mini-player must not enforce a screen-width maximum');
  await page.close();
  console.log('PASS native video-only PiP: actual frames, subtitles, gamma, controls and exit');
}finally{
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
