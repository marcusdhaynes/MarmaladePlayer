// Real HEVC Main10 + EAC3 fixture, forced rejection of both native HEVC MIME variants.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,extname,sep} from 'node:path';
import {execFileSync} from 'node:child_process';
import {chromium} from 'playwright';
const root=process.cwd(),tmp=mkdtempSync(join(tmpdir(),'marmalade-hevc-')),fixture=join(tmp,'hevc.mkv');
let browser,server;
try{
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','13','-c:v','libx265','-pix_fmt','yuv420p10le',
    '-x265-params','pools=1:frame-threads=1:log-level=error','-c:a','eac3','-y',fixture],{timeout:90000});
  const bytes=readFileSync(fixture);
  server=createServer((req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname;
    if(path==='/video/1'){
      const match=/^bytes=(\d+)-(\d+)$/.exec(req.headers.range||'');
      if(!match){res.writeHead(400);res.end();return;}
      const start=+match[1],end=+match[2];
      res.writeHead(206,{'Content-Range':'bytes '+start+'-'+end+'/'+bytes.length,'Content-Type':'application/octet-stream'});
      res.end(bytes.subarray(start,end+1));return;
    }
    if(path==='/'){
      res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
      res.end('<video id="player"></video><script src="/mkv-decoder-io.js"></script><script src="/auto-mkv-audio.js"></script>');return;
    }
    try{
      const file=resolve(root,'.'+path);
      if(!file.startsWith(root+sep))throw Error('outside root');
      res.writeHead(200,{'Content-Type':extname(file)==='.wasm'?'application/wasm':'text/javascript'});
      res.end(readFileSync(file));
    }catch{res.writeHead(404);res.end();}
  });
  await new Promise(r=>server.listen(18761,'127.0.0.1',r));
  const options={headless:true,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']};
  const cdp=process.env.MARMALADE_WEBVIEW2_CDP;
  if(cdp){
    browser=await chromium.connectOverCDP(cdp,{timeout:30000});
    console.log('Using actual Minternet WebView2 CDP session');
  }else try{browser=await chromium.launch({...options,channel:'chrome'});}catch{browser=await chromium.launch(options);}
  for(const [kind,forceWebm] of [['file',false],['native',false],['file',true],['native',true]]){
    console.log('HEVC case start',kind,{forceWebm});
    // WebView2 hosts its own persistent browser context; never create a separate Chromium engine.
    const page=cdp?await browser.contexts()[0].newPage():await browser.newPage();
    page.on('pageerror',e=>console.error('HEVC page error',String(e)));
    page.on('console',m=>{if(m.type()==='error'||m.type()==='warning')console.log('HEVC browser',m.text());});
    await page.goto('http://127.0.0.1:18761/');
    const ready=await page.evaluate(async({kind,bytes,forceWebm})=>{
      const native=MediaSource.isTypeSupported.bind(MediaSource);
      MediaSource.isTypeSupported=mime=>/hev1|hvc1/i.test(mime)||(forceWebm&&/avc1|mp4a/i.test(mime))?false:native(mime);
      const media=document.querySelector('video'),file=new File([new Uint8Array(bytes)],'hevc.mkv');
      const url=location.origin+'/video/1?key='+'a'.repeat(64);
      const state=kind==='file'?{role:'host',source:'file',file}:{role:'host',source:'native',nativeStreamUrl:url};
      window.errors=[];
      window.MarmaladeAddonBridge={state,media,el:{fileInfo:{textContent:''}},notify:m=>window.errors.push(m)};
      media.src=kind==='file'?URL.createObjectURL(file):url;
      const init=kind==='file'?MarmaladeMkvAudio.handle(file):MarmaladeMkvAudio.handleNative({url,name:'hevc.mkv',size:bytes.length});
      const ok=await Promise.race([init,new Promise((_,reject)=>setTimeout(()=>reject(Error('HEVC initialization deadline: '+MarmaladeAddonBridge.el.fileInfo.textContent)),90000))]);
      return {ok,info:MarmaladeAddonBridge.el.fileInfo.textContent,errors:window.errors,duration:MarmaladeMkvAudio.getDuration()};
    },{kind,bytes:[...bytes],forceWebm});
    assert(ready.ok,JSON.stringify(ready));assert.match(ready.info,forceWebm?/Compatible VP8 video/:/Compatible (H\.264|VP8) video/);
    assert(ready.duration>=12.5);
    console.log('HEVC initialized',kind,JSON.stringify(ready));
    await page.evaluate(()=>{const v=document.querySelector('video');void v.play().catch(e=>{window.errors.push(String(e));});});
    await page.waitForFunction(()=>document.querySelector('video').currentTime>1,{},{timeout:30000}).catch(async e=>{console.error('HEVC play diagnostic',await page.evaluate(()=>{const v=document.querySelector('video');return {errors:window.errors,ready:v.readyState,error:v.error?.message,network:v.networkState,buffered:Array.from({length:v.buffered.length},(_,i)=>[v.buffered.start(i),v.buffered.end(i)])};}));throw e;});
    console.log('HEVC playback advanced',kind,{forceWebm});
    const audio=await page.evaluate(async()=>{
      const v=document.querySelector('video'),ctx=new AudioContext();
      const source=ctx.createMediaElementSource(v),analyser=ctx.createAnalyser();source.connect(analyser);analyser.connect(ctx.destination);
      await ctx.resume();await new Promise(r=>setTimeout(r,300));const samples=new Float32Array(analyser.fftSize);analyser.getFloatTimeDomainData(samples);
      const energy=Math.sqrt(samples.reduce((sum,x)=>sum+x*x,0)/samples.length);await ctx.close();return energy;
    });
    assert(audio>.001,'Transcoded audio must be audible: '+audio);
    await page.evaluate(()=>{const v=document.querySelector('video');v.pause();v.currentTime=10;});
    await page.waitForFunction(()=>{const v=document.querySelector('video');return !v.seeking&&v.readyState>=2&&v.currentTime>=9.9;},{},{timeout:90000});
    const actual=await page.evaluate(()=>({width:document.querySelector('video').videoWidth,duration:document.querySelector('video').duration}));
    assert.equal(actual.width,320);assert(actual.duration>=12.5);
    console.log('HEVC seek passed',kind,{forceWebm,...actual});
    await page.evaluate(()=>{MarmaladeMkvAudio.cleanup();document.querySelector('video').removeAttribute('src');});
    await page.close();
  }
  console.log('Real HEVC Main10 fallback: local File and loopback range, playback and seek passed');
}finally{
  await browser?.close();
  if(server)await new Promise(r=>{server.close(r);server.closeAllConnections();});
  rmSync(tmp,{recursive:true,force:true});
}
