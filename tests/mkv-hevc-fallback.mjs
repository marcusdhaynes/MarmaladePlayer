// Real HEVC Main10 + EAC3 fixture, forced rejection of both native HEVC MIME variants.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,extname} from 'node:path';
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
      if(!file.startsWith(root+'/'))throw Error('outside root');
      res.writeHead(200,{'Content-Type':extname(file)==='.wasm'?'application/wasm':'text/javascript'});
      res.end(readFileSync(file));
    }catch{res.writeHead(404);res.end();}
  });
  await new Promise(r=>server.listen(18761,'127.0.0.1',r));
  browser=await chromium.launch({headless:true,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
  for(const [kind,forceWebm] of [['file',false],['native',false],['file',true],['native',true]]){
    const page=await browser.newPage();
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
      const ok=kind==='file'?await MarmaladeMkvAudio.handle(file):await MarmaladeMkvAudio.handleNative({url,name:'hevc.mkv',size:bytes.length});
      return {ok,info:MarmaladeAddonBridge.el.fileInfo.textContent,errors:window.errors,duration:MarmaladeMkvAudio.getDuration()};
    },{kind,bytes:[...bytes],forceWebm});
    assert(ready.ok,JSON.stringify(ready));assert.match(ready.info,forceWebm?/Compatible VP8 video/:/Compatible (H\.264|VP8) video/);
    assert(ready.duration>=12.5);
    await page.evaluate(()=>document.querySelector('video').play());
    await page.waitForFunction(()=>document.querySelector('video').currentTime>1,{},{timeout:60000});
    await page.evaluate(()=>{const v=document.querySelector('video');v.pause();v.currentTime=10;});
    await page.waitForFunction(()=>{const v=document.querySelector('video');return !v.seeking&&v.readyState>=2&&v.currentTime>=9.9;},{},{timeout:90000});
    const actual=await page.evaluate(()=>({width:document.querySelector('video').videoWidth,duration:document.querySelector('video').duration}));
    assert.equal(actual.width,320);assert(actual.duration>=12.5);
    await page.evaluate(()=>{MarmaladeMkvAudio.cleanup();document.querySelector('video').removeAttribute('src');});
    await page.close();
  }
  console.log('Real HEVC Main10 fallback: local File and loopback range, playback and seek passed');
}finally{
  await browser?.close();
  if(server)await new Promise(r=>server.close(r));
  rmSync(tmp,{recursive:true,force:true});
}
