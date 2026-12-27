import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {join,extname,resolve,sep} from 'node:path';
import {tmpdir} from 'node:os';

const dir=mkdtempSync(join(tmpdir(),'marmalade-independent-')),movie=join(dir,'fixture.webm');
execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=320x180:rate=24','-t','30','-c:v','libvpx-vp9','-deadline','realtime','-cpu-used','8','-y',movie]);
const data=readFileSync(movie),root=resolve('.');
const source='https://licensed.fixture/fixture.webm';
const mime={'.html':'text/html','.js':'application/javascript','.mjs':'application/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png'};
const server=createServer((req,res)=>{
  const name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html',p=resolve(root,name);
  if(!p.startsWith(root+sep)){res.writeHead(403).end();return;}
  try{res.writeHead(200,{'Content-Type':mime[extname(p)]||'application/octet-stream','Cache-Control':'no-store'});res.end(readFileSync(p));}catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port+'/';
const browser=await chromium.launch({headless:true,...(process.env.MARMALADE_TEST_CHROMIUM?{executablePath:process.env.MARMALADE_TEST_CHROMIUM}:{}),args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
try{
 const h=await browser.newPage({viewport:{width:1280,height:850}}),g=await browser.newPage({viewport:{width:1280,height:850}});
 for(const p of [h,g]){
  await p.route('**/*',async r=>{
   const u=r.request().url();
   if(u.startsWith(url))return r.continue();
   if(u===source){
    const range=r.request().headers().range?.match(/^bytes=(\d+)-(\d*)$/);
    if(range){const start=+range[1],end=Math.min(data.length-1,range[2]?+range[2]:data.length-1);return r.fulfill({status:206,contentType:'video/webm',headers:{'Content-Range':`bytes ${start}-${end}/${data.length}`,'Accept-Ranges':'bytes'},body:data.subarray(start,end+1)});}
    return r.fulfill({contentType:'video/webm',body:data,headers:{'Accept-Ranges':'bytes'}});
   }
   if(u.includes('peerjs@'))return r.fulfill({contentType:'application/javascript',body:'window.Peer=class {on(){} destroy(){}};'});
   return r.abort();
  });
  await p.goto(url,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>!!window.MarmaladeAddonBridge);
 }
 for(const width of [1280,390,320]){
  await h.setViewportSize({width,height:850});
  const a=await h.locator('#internetSource').boundingBox(),b=await h.locator('#marmaladeAccount').boundingBox();
  assert(a&&b&&Math.abs(a.width-b.width)<1&&Math.abs(a.height-b.height)<1,'Internet control matches adjacent account button: '+JSON.stringify({width,a,b}));
 }
 await h.setViewportSize({width:1280,height:850});
 await h.evaluate(()=>{const s=window.MarmaladeAddonBridge.state;s.peer={open:true};});
 h.once('dialog',d=>d.accept(source));
 await h.locator('#internetSource').click();
 const video='#internetVideo>video';
 await h.waitForFunction(()=>document.querySelector('#internetVideo>video')?.readyState>=2);
 await h.waitForFunction(()=>!document.getElementById('playPause').disabled);
 const stage=await h.locator('#internetVideo').boundingBox();
 assert(stage&&stage.width>100&&stage.height>100);
 await h.mouse.click(stage.x+stage.width/2,stage.y+stage.height/2);
 await h.waitForFunction(()=>!document.querySelector('#internetVideo>video').paused);
 assert.equal(h.context().pages().length,1,'independent host needs no source tab');
 await g.evaluate(()=>{const s=window.MarmaladeAddonBridge.state;s.role='guest';s.guestConn={open:true,send(d){(window.testCommands??=[]).push(d);}};s.guestWelcomeConfirmed=true;});
 async function sync(){const packet=await h.evaluate(()=>window.MarmaladeInternet.packet());await g.evaluate(p=>window.MarmaladeInternet.receive(p),packet);}
 const start=Date.now();
 do{await sync();await g.waitForTimeout(450);}while(Date.now()-start<3500);
 const sample=await Promise.all([h,g].map(p=>p.locator(video).evaluate(v=>({time:v.currentTime,paused:v.paused,w:v.videoWidth,url:v.currentSrc}))));
 for(const s of sample){assert.equal(s.url,source);assert.equal(s.paused,false);assert.equal(s.w,320);}
 assert(Math.abs(sample[0].time-sample[1].time)<.45,'independent video clocks: '+JSON.stringify(sample));
 // Sample multiple fresh packets over time instead of measuring a single lucky moment.
 const drifts=[Math.abs(sample[0].time-sample[1].time)];
 for(let i=0;i<5;i++){await sync();await g.waitForTimeout(450);const times=await Promise.all([h,g].map(p=>p.locator(video).evaluate(v=>v.currentTime)));drifts.push(Math.abs(times[0]-times[1]));}
 assert(Math.max(...drifts)<.45,'sustained independent sync: '+JSON.stringify(drifts));
 assert.equal(g.context().pages().length,1,'independent guest needs no source tab');
 const guestStage=await g.locator('#internetVideo').boundingBox();
 await g.mouse.click(guestStage.x+guestStage.width/2,guestStage.y+guestStage.height/2);
 await g.waitForFunction(()=>window.testCommands?.some(d=>d.type==='internet-command'&&d.action==='pause'));
 const guestCommand=await g.evaluate(()=>window.testCommands.find(d=>d.type==='internet-command'&&d.action==='pause'));
 await h.evaluate(c=>window.MarmaladeInternet.hostCommand(c),guestCommand);
 await h.waitForFunction(()=>document.querySelector('#internetVideo>video').paused);
 for(let i=0;i<4;i++){await sync();await g.waitForTimeout(350);}
 await g.waitForFunction(()=>document.querySelector('#internetVideo>video').paused);
 await g.evaluate(()=>{window.controlRequests=0;window.addEventListener('message',e=>{if(e.data?.source==='marmalade-sync-page'&&e.data.action==='read')window.controlRequests++;});window.MarmaladeInternet.receive({internet:{url:'https://licensed.fixture/watch',kind:'external',id:'external-no-tab'},clock:{seq:1,time:2,playing:true,rate:1,duration:20}});});
 await g.waitForTimeout(4100);
 assert.equal(await g.evaluate(()=>window.controlRequests),0,'unattached guest must not poll absent extension');
 assert.match(await g.locator('#internetNotice').textContent(),/needs its own permitted player/);
 assert.equal(await g.locator('#playPause').isDisabled(),true);
 console.log('PASS responsive button parity, real picture click play/pause, independent two-player video clocks and honest unavailable external source',sample,'sustained drift seconds',drifts);
}finally{await browser.close();server.close();rmSync(dir,{recursive:true,force:true});}
