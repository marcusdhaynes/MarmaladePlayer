import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {chromium,firefox} from 'playwright';
import {PeerServer} from 'peer';

const WEB_PORT=38843,PEER_PORT=38844;
const dir=mkdtempSync(join(tmpdir(),'marmalade-subtitle-e2e-'));
const movie=join(dir,'subtitle-fixture.webm');
execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-f','lavfi','-i','testsrc2=size=640x360:rate=23.976',
  '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','75','-c:v','libvpx','-deadline','realtime',
  '-cpu-used','6','-b:v','400k','-c:a','libopus','-y',movie],{timeout:60000});
const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
const peerLib=readFileSync(new URL('../node_modules/peerjs/dist/peerjs.min.js',import.meta.url),'utf8');
const shim=[
  '(function(){const Actual=window.Peer;',
  'window.Peer=function(idOrOptions,options){',
  "const local={host:'127.0.0.1',port:38844,path:'/',secure:false};",
  "return typeof idOrOptions==='string'",
  '?new Actual(idOrOptions,{...options,...local})',
  ':new Actual({...idOrOptions,...local});};})();'
].join('');
const web=createServer((req,res)=>{
  const path=new URL(req.url,'http://127.0.0.1').pathname;
  if(path==='/'||path==='/index.html'){
    res.writeHead(200,{'content-type':'text/html;charset=utf-8'});
    res.end(html);return;
  }
  if(!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9._-]+$/.test(path)||path.includes('..')){
    res.writeHead(403).end();return;
  }
  try{
    const types={'.js':'application/javascript','.mjs':'application/javascript','.css':'text/css',
      '.svg':'image/svg+xml','.json':'application/json','.webmanifest':'application/manifest+json','.wasm':'application/wasm'};
    const body=readFileSync(new URL('..'+path,import.meta.url));
    res.writeHead(200,{'content-type':types[extname(path)]||'application/octet-stream'});res.end(body);
  }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>web.listen(WEB_PORT,'127.0.0.1',resolve));
const signaling=PeerServer({port:PEER_PORT,host:'127.0.0.1',path:'/'});
const engine=process.env.MARMALADE_E2E_BROWSER==='firefox'?'firefox':'chromium';
const browser=engine==='firefox'?await firefox.launch({headless:true,firefoxUserPrefs:{
  'media.autoplay.default':0,'media.autoplay.blocking_policy':0
}}):await chromium.launch({headless:true,args:['--no-sandbox','--autoplay-policy=no-user-gesture-required']});
const errors=[];
try {
  async function page(locale){
    const p=await browser.newPage({locale});
    p.on('pageerror',error=>errors.push(error.stack||String(error)));
    await p.route('**/npm/peerjs@*/**',route=>route.fulfill({status:200,contentType:'application/javascript',body:peerLib+shim}));
    await p.route('**/mediainfo.js@*',route=>route.fulfill({
      status:200,contentType:'application/javascript',
      body:'window.MediaInfo=async()=>({analyzeData:async()=>({media:{track:[]}})});'
    }));
    return p;
  }
  const host=await page('en-US');
  await host.goto('http://127.0.0.1:'+WEB_PORT,{waitUntil:'load'});
  await host.locator('#allowOriginalBuffer').evaluate(e=>{e.checked=false;e.dispatchEvent(new Event('change',{bubbles:true}));});
  await host.locator('#fileInput').setInputFiles(movie);
  await host.waitForFunction(()=>!document.querySelector('#hostActive').hidden&&!document.querySelector('#playPause').disabled,null,{timeout:24000});
  await host.locator('#playPause').click({force:true});
  await host.waitForFunction(()=>document.querySelector('#connectionText').textContent==='Broadcasting live',null,{timeout:24000});
  const invite=await host.locator('#inviteLink').inputValue();
  const fa=await page('fa-IR'),id=await page('id-ID-u-nu-latn');
  async function joinGuest(guest){
    await guest.goto(invite,{waitUntil:'load'});
    await guest.waitForFunction(()=>{
      const button=document.querySelector('#guestWelcomeJoin'),state=window.MarmaladeAddonBridge?.state;
      return state?.guestConn?.open||button?.getClientRects().length;
    },null,{timeout:18000});
    const welcome=guest.locator('#guestWelcomeJoin');
    if(await welcome.isVisible())await welcome.click();
    await guest.waitForFunction(()=>{
      const p=document.querySelector('#player'),s=window.MarmaladeAddonBridge?.state;
      return !!s?.guestConn?.open&&!!p.srcObject?.getVideoTracks()?.length&&p.videoWidth>0;
    },null,{timeout:38000});
  }
  await Promise.all([joinGuest(fa),joinGuest(id)]);

  // Validate this new opt-in without sending test or private media metadata
  // to the real service; actual browser routing assertions observe requests.
  let providerRequests=0,providerDownload=0;
  await fa.route('https://marmalade-subdl-proxy-somnielsynchreaua-4637.vercel.app/api/subtitles?*',route=>{
    providerRequests++;
    const u=new URL(route.request().url());
    assert.equal(u.searchParams.get('imdb_id'),'tt1234567');
    assert.equal(u.searchParams.get('languages'),'FA');
    assert.equal(u.searchParams.get('year'),'2025');
    assert.deepEqual([...u.searchParams.keys()].sort(),['imdb_id','languages','subs_per_page','type','unpack','year']);
    assert.equal(route.request().headers()['referer'],undefined);
    return route.fulfill({json:{results:[{name:'Synthetic Fixture',year:2025,type:'movie',imdb_id:'tt1234567'}],
      subtitles:[{name:'Synthetic.Fixture.2025.fas.vtt',language:'fa',url:'/subtitle/synthetic-test.vtt'}]},
      headers:{'access-control-allow-origin':'*'}});
  });
  await fa.route('https://dl.subdl.com/subtitle/synthetic-test.vtt',route=>{
    providerDownload++;
    assert.equal(route.request().headers()['referer'],undefined);
    return route.fulfill({contentType:'text/vtt',headers:{'access-control-allow-origin':'*'},
      body:'WEBVTT\n\n00:00:00.100 --> 00:00:08.000\nProvider synthetic caption\n'});
  });
  await fa.evaluate(()=>{
    window.MarmaladeInfoShare=()=>({imdbId:'tt1234567',title:'Synthetic Fixture',kind:'movie',year:'2025',
      localFile:'/private/marmalade-movie.mkv',accountId:'not-for-transmission'});
    window.dispatchEvent(new Event('marmalade:movie-artwork'));
  });
  await fa.waitForTimeout(350);
  assert.equal(providerRequests,0);
  assert.equal(providerDownload,0);
  await fa.locator('#onlinePersonalSubtitle').evaluate(el=>el.click());
  await fa.waitForFunction(()=>window.MarmaladeAddonBridge.state.subtitles[0]?.text==='Provider synthetic caption',null,{timeout:11000});
  assert.equal(providerRequests,1);
  assert.equal(providerDownload,1);
  console.log('PASS configured online fallback uses only opted-in public metadata and omits referrer');

  const textFor=lang=>lang==='fa'?'گفتگوی روشن شماره ':'Dialog percakapan nomor ';
  async function addFixtureTracks(guest){
    await guest.evaluate(data=>{
      const player=document.querySelector('#player');
      for(const [lang,label] of data){
        const track=player.addTextTrack('subtitles',lang,lang);
        track.mode='hidden';
        for(let i=0;i<10;i++)track.addCue(new VTTCue(i*3+.5,i*3+2,label+i));
      }
    },[['fa',textFor('fa')],['id-SG','Another named dialect '],['id',textFor('id')]]);
  }
  await Promise.all([addFixtureTracks(fa),addFixtureTracks(id)]);
  async function waitLanguage(guest,language){
    await guest.waitForFunction(language=>{
      const s=window.MarmaladeAddonBridge.state;
      return s.subtitlesEnabled&&s.subtitleLanguage===language&&s.subtitles.length===10;
    },language,{timeout:8500});
  }
  await Promise.all([waitLanguage(fa,'fa'),waitLanguage(id,'id')]);
  assert.equal(await host.evaluate(()=>window.MarmaladeAddonBridge.state.subtitlesEnabled),false);
  assert.equal(providerRequests,1,'late native track replaces online fallback without another request');
  assert.equal(await fa.evaluate(()=>window.MarmaladeAddonBridge.state.subtitleAutoOrigin),'native');
  console.log('PASS separate live WebRTC guests picked Persian and Indonesian without changing host; native track superseded online fallback');

  const stamp=seconds=>'00:00:'+String(Math.floor(seconds)).padStart(2,'0')+'.'+(seconds%1===0?'000':'500');
  const shifted=Array.from({length:10},(_,i)=>stamp(i*3+2.5)+' --> '+stamp(i*3+4.5)+'\n'+
    'گفتگوی <'+stamp(i*3+3)+'>روشن شماره '+i+'\n').join('\n');
  await fa.locator('#subtitleFile').setInputFiles({name:'fixture.fas.vtt',mimeType:'text/vtt',buffer:Buffer.from('WEBVTT\n\n'+shifted)});
  await fa.waitForFunction(()=>document.querySelector('#subtitleName').textContent.includes('Auto Aligned'),null,{timeout:10000});
  const timing=await fa.evaluate(()=>window.MarmaladeAddonBridge.state.subtitles.slice(0,3).map(c=>c.start));
  for(let i=0;i<timing.length;i++)assert.ok(Math.abs(timing[i]-(i*3+.5))<.08,'timing '+timing);
  const firstWordBoundary=await fa.evaluate(()=>window.MarmaladeAddonBridge.state.subtitles[0].markers?.[0]?.start);
  assert.ok(Math.abs(firstWordBoundary-1)<.08,'absolute word marker moved with its cue');
  assert.equal(await id.evaluate(()=>window.MarmaladeAddonBridge.state.subtitleLanguage),'id');
  console.log('PASS real guest upload was retimed from trusted same-language player cues');

  const stampMs=value=>{
    const ms=Math.round(value*1000),seconds=Math.floor(ms/1000);
    return '00:'+String(Math.floor(seconds/60)).padStart(2,'0')+':'+
      String(seconds%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
  };
  const writeVtt=(timings)=>'WEBVTT\n\n'+timings
    .sort((a,b)=>a[0]-b[0]).map(([start,end,body])=>stampMs(start)+' --> '+stampMs(end)+'\n'+body+'\n')
    .join('\n');
  const almost=Array.from({length:10},(_,i)=>[i*3+.55,i*3+2.05,
    'Dialog <'+stampMs(i*3+.91)+'>percakapan nomor '+i]);
  await id.locator('#subtitleFile').setInputFiles({name:'near-aligned.ind.vtt',mimeType:'text/vtt',
    buffer:Buffer.from(writeVtt(almost))});
  await id.waitForFunction(()=>document.querySelector('#subtitleName').textContent.includes('near-aligned.ind.vtt'),
    null,{timeout:10000});
  assert.equal(await id.locator('#subtitleName').textContent().then(label=>label.includes('Auto Aligned')),false);
  const intact=await id.evaluate(()=>window.MarmaladeAddonBridge.state.subtitles[0]);
  assert.equal(intact.start,.55);
  assert.equal(intact.markers[0].start,.91);

  const cut=Array.from({length:10},(_,i)=>{
    const offset=i>=5?10:0;
    return [i*3+2.5+offset,i*3+4.5+offset,'گفتگوی <'+stampMs(i*3+3+offset)+'>روشن شماره '+i];
  });
  cut.push([15.13,15.42,'Removed scene sliver must not flash']);
  await fa.locator('#subtitleFile').setInputFiles({name:'cut-aligned.fas.vtt',mimeType:'text/vtt',
    buffer:Buffer.from(writeVtt(cut))});
  await fa.waitForFunction(()=>{
    const name=document.querySelector('#subtitleName').textContent;
    return name.includes('cut-aligned.fas.vtt')&&name.includes('Auto Aligned');
  },null,{timeout:10000});
  const verified=await fa.evaluate(()=>window.MarmaladeAddonBridge.state.subtitles);
  assert.equal(verified.length,10,'unmatched cut-edge sliver was removed');
  assert.ok(!verified.some(c=>c.text.includes('Removed scene sliver')));
  assert.ok(Math.abs(verified[5].start-15.5)<.08);
  assert.ok(Math.abs(verified[5].markers[0].start-16)<.08);
  // Exercise authoritative transport and actual overlay, not only cue arrays.
  await host.locator('#playPause').click({force:true});
  await host.waitForFunction(()=>document.querySelector('#player').paused);
  async function seekPaused(time){
    await host.locator('#seek').evaluate((e,target)=>{
      const video=document.querySelector('#player');
      e.value=String(Math.round(target/video.duration*1000));
      e.dispatchEvent(new Event('input',{bubbles:true}));
      e.dispatchEvent(new Event('change',{bubbles:true}));
    },time);
  }
  async function seesPaused(guest,time,text){
    await guest.waitForFunction(({time,text})=>{
      const state=window.MarmaladeAddonBridge.state;
      const overlay=document.querySelector('#subtitleOverlay');
      return !state.hostPlaying&&Math.abs(state.sharedTime-time)<.19&&
        (text===null?overlay.hidden:(!overlay.hidden&&overlay.textContent.includes(text)));
    },{time,text},{timeout:10000});
  }
  await seekPaused(7.18);
  await Promise.all([seesPaused(fa,7.18,'گفتگوی روشن شماره 2'),seesPaused(id,7.18,'Dialog percakapan nomor 2')]);
  await seekPaused(14.82);
  await Promise.all([seesPaused(fa,14.82,null),seesPaused(id,14.82,null)]);
  await seekPaused(16.22);
  await Promise.all([seesPaused(fa,16.22,'گفتگوی روشن شماره 5'),seesPaused(id,16.22,'Dialog percakapan nomor 5')]);
  // Confirm those in-memory word boundaries survived real seeks in each
  // independent guest without requiring per-word highlighting in the overlay.
  assert.ok(Math.abs(await fa.evaluate(()=>window.MarmaladeAddonBridge.state.subtitles[5].markers[0].start)-16)<.08);
  assert.equal(await id.evaluate(()=>window.MarmaladeAddonBridge.state.subtitles[5].markers[0].start),15.91);
  console.log('PASS two paused WebRTC guests rendered independent cues, cut silence and preserved markers after authoritative seeks');

  // Keep the existing ZIP parser and archive subtitle UI path intact.
  const vttPath=join(dir,'subtitle-fixture.fas.vtt');
  writeFileSync(vttPath,'WEBVTT\n\n'+shifted);
  const zipPath=join(dir,'subtitle-fixture.zip');
  execFileSync('zip',['-q','-j',zipPath,vttPath],{timeout:6000});
  await fa.locator('#subtitleFile').setInputFiles(zipPath);
  await fa.waitForFunction(()=>document.querySelector('#subtitleName').textContent.includes('Auto Aligned')&&
    window.MarmaladeAddonBridge.state.subtitleLanguage==='fa'&&
    document.querySelector('#subtitleName').textContent.includes('subtitle-fixture.fas.vtt'),null,{timeout:9000}).catch(async error=>{
      console.error('ZIP state:',await fa.evaluate(()=>({label:document.querySelector('#subtitleName').textContent,
        language:window.MarmaladeAddonBridge.state.subtitleLanguage,toast:window.MarmaladeAddonBridge.el.toast.textContent})));
      throw error;
    });
  console.log('PASS archived VTT follows the same upload, retime and rendering path');


  await fa.locator('#hideSubtitle').evaluate(element=>element.click());
  await fa.waitForFunction(()=>!window.MarmaladeAddonBridge.state.subtitlesEnabled);
  await host.locator('#playPause').click({force:true});
  await joinGuest(fa);
  await addFixtureTracks(fa);
  await fa.waitForFunction(()=>document.querySelector('#subtitleName').textContent==='Off');
  await fa.evaluate(()=>{
    window.MarmaladeInfoShare=()=>({imdbId:'tt1234567',title:'Synthetic Fixture',kind:'movie',year:2025});
    window.dispatchEvent(new Event('marmalade:movie-artwork'));
  });
  await fa.waitForTimeout(350);
  assert.equal(providerRequests,1,'explicit Off suppresses opted-in provider after rejoin');
  assert.equal(await fa.evaluate(()=>window.MarmaladeAddonBridge.state.subtitlesEnabled),false);
  assert.equal(await id.evaluate(()=>window.MarmaladeAddonBridge.state.subtitlesEnabled),true);
  assert.deepEqual(errors,[]);
  console.log('PASS explicit Off persists after rejoin and affects only that guest');
} finally{
  await browser.close();
  web.close();
  signaling._server?.close?.();
  rmSync(dir,{recursive:true,force:true});
}
process.exit(0);
