import {revealSetting} from './lib/settings-accordion.mjs';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const infoJs = readFileSync(new URL('../movie-info.js', import.meta.url), 'utf8');
const parserStart = infoJs.indexOf('function parseFilename(name) {');
assert(parserStart >= 0, 'The filename parser must remain available');
const parserEnd = infoJs.indexOf('\n  }', parserStart);
const parserBody = infoJs.slice(parserStart, parserEnd + 4);
assert(parserBody, 'The filename parser must remain available');
const parseMovieFilename = new Function('name', 'return ('+parserBody+')(name)');
assert.deepEqual(parseMovieFilename('The.Matrix.1999.1080p.BluRay.x264.mkv'),
  {title:'The Matrix',year:1999,kind:'movie',season:null,episode:null});
assert.deepEqual(parseMovieFilename('Interstellar (2014) [1080p].mp4'),
  {title:'Interstellar',year:2014,kind:'movie',season:null,episode:null});
assert.deepEqual(parseMovieFilename('Oz.S02E02.WEBRip.mkv'),
  {title:'Oz',year:null,kind:'tv',season:2,episode:2});
assert.deepEqual(parseMovieFilename('The.Last.of.Us.1x03.720p.mp4'),
  {title:'The Last of Us',year:null,kind:'tv',season:1,episode:3});
const port = 38817;
const server = createServer((req,res) => {
  const pathname=new URL(req.url,'http://localhost').pathname;
  if(['/games.js','/games.css','/updates-ui.css',
      '/assets/onlyframes-logo.svg','/assets/onlyframes-poster.svg','/rolling-buffer.js'].includes(pathname)){
    const contentType=pathname.endsWith('.js')?'application/javascript':
      pathname.endsWith('.css')?'text/css':'image/svg+xml';
    res.writeHead(200,{'content-type':contentType});
    res.end(readFileSync(new URL('..'+pathname,import.meta.url)));
    return;
  }

  if (req.url?.startsWith('/rapid-controls.js') || req.url?.startsWith('/subtitle-compact.js') || req.url?.startsWith('/seek-preview.js') || req.url?.startsWith('/adaptive-brightness.js') || req.url?.startsWith('/standalone-pip.js') || req.url?.startsWith('/updates.js')) {
    const name=req.url.split('?')[0];
    res.writeHead(200,{'content-type':'application/javascript'});
    res.end(readFileSync(new URL('..'+name,import.meta.url),'utf8'));
  } else if (req.url?.startsWith('/rapid-controls.css')) {
    res.writeHead(200,{'content-type':'text/css'});
    res.end(readFileSync(new URL('../rapid-controls.css',import.meta.url),'utf8'));
  } else if (req.url?.startsWith('/settings-layout.js')) {
    res.writeHead(200, {'content-type':'application/javascript'});
    res.end(readFileSync(new URL('../settings-layout.js', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/settings-layout.css')) {
    res.writeHead(200, {'content-type':'text/css'});
    res.end(readFileSync(new URL('../settings-layout.css', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/subtitle-archive.js')) {
    res.writeHead(200, {'content-type':'application/javascript'});
    res.end(readFileSync(new URL('../subtitle-archive.js', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/subtitle-codec.js')) {
    res.writeHead(200, {'content-type':'application/javascript'});
    res.end(readFileSync(new URL('../subtitle-codec.js', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/subtitle-search.js')) {
    res.writeHead(200, {'content-type':'application/javascript'});
    res.end(readFileSync(new URL('../subtitle-search.js', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/subtitle-match.js')) {
    res.writeHead(200, {'content-type':'application/javascript'});
    res.end(readFileSync(new URL('../subtitle-match.js', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/mkv-decoder-io.js') || req.url?.startsWith('/mkv-asyncify-worker.js')) {
    const file=req.url.split('?')[0];
    res.writeHead(200,{'content-type':'application/javascript'});
    res.end(readFileSync(new URL('..'+file,import.meta.url)));
  } else if (req.url?.startsWith('/auto-mkv-audio.js')) {
    res.writeHead(200, {'content-type':'application/javascript'});
    res.end(readFileSync(new URL('../auto-mkv-audio.js', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/watch-sync-subtitles.js')) {
    res.writeHead(200, {'content-type':'application/javascript'});
    res.end(readFileSync(new URL('../watch-sync-subtitles.js', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/manifest.webmanifest')) {
    res.writeHead(200, {'content-type':'application/manifest+json'});
    res.end('{"name":"Marmalade","start_url":"./"}');
  } else if (req.url?.startsWith('/favicon.svg')) {
    res.writeHead(200, {'content-type':'image/svg+xml'}); res.end('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  } else if (req.url?.startsWith('/public-movie-info.js')) {
    res.writeHead(200, {'content-type':'application/javascript'});
    res.end(readFileSync(new URL('../public-movie-info.js', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/movie-info.js')) {
    res.writeHead(200, {'content-type':'application/javascript'});
    res.end(readFileSync(new URL('../movie-info.js', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/movie-info.css')) {
    res.writeHead(200, {'content-type':'text/css'});
    res.end(readFileSync(new URL('../movie-info.css', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/media-library.js')) {
    res.writeHead(200, {'content-type':'application/javascript'});
    res.end(readFileSync(new URL('../media-library.js', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/media-library.css')) {
    res.writeHead(200, {'content-type':'text/css'});
    res.end(readFileSync(new URL('../media-library.css', import.meta.url), 'utf8'));
  } else if (req.url?.startsWith('/sw.js')) {
    res.writeHead(200, {'content-type':'application/javascript'}); res.end('');
  } else {
    // Unknown asset requests must never receive index.html as JavaScript.
    if(pathname!=='/'&&pathname!=='/index.html'){
      if(!/^\/(?:[\w.-]+\/)*[\w.-]+$/.test(pathname)||pathname.split('/').includes('..')){
        res.writeHead(404);res.end();return;
      }
      try{
        const mime=pathname.endsWith('.js')||pathname.endsWith('.mjs')?'application/javascript':
          pathname.endsWith('.css')?'text/css':pathname.endsWith('.json')?'application/json':
          pathname.endsWith('.wasm')?'application/wasm':'application/octet-stream';
        const data=readFileSync(new URL('..'+pathname,import.meta.url));
        res.writeHead(200,{'content-type':mime});res.end(data);return;
      }catch{res.writeHead(404);res.end();return;}
    }
    res.writeHead(200, {'content-type':'text/html;charset=utf-8'});res.end(html);
  }
});
await new Promise(resolve=>server.listen(port,'127.0.0.1',resolve));
const browser = await chromium.launch({headless:true,args:['--no-sandbox']});
try {
  for(const viewport of [{width:1366,height:900},{width:390,height:844}]) {
    const page = await browser.newPage({viewport});
    const errors=[];
    page.on('pageerror', error => errors.push(error.stack || String(error)));
    await page.route('**/npm/peerjs@*/**', route=>route.fulfill({status:200,contentType:'application/javascript',body:'window.Peer = function(){};'}));
    await page.route('**/mediainfo.js@*', route=>route.fulfill({status:200,contentType:'application/javascript',body:'window.MediaInfo = async () => ({analyzeData:async()=>({media:{track:[]}})});'}));
    await page.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
    await page.waitForTimeout(400);
    assert.equal(await page.locator('#player').count(),1);
    assert.equal(await page.locator('#overlayPlay').count(),0,'Floating center play icon removed');
    assert.equal(await page.locator('.transport').count(),0,'Old Now Playing panel must be gone');
    assert.equal(await page.locator('#theaterControls').count(),1);
    assert.equal(await page.locator('#volume').getAttribute('max'),'200');
    assert.equal(await page.locator('#subtitlesBtn').count(),1);
    assert.equal(await page.locator('#popoutBtn').count(),1);
    assert.equal(await page.locator('#settingsBtn').count(),1);
    for (const id of ['skipBack','playPause','skipForward','muteBtn','subtitlesBtn',
        'popoutBtn','fullscreenBtn','settingsBtn']) {
      assert.equal(await page.locator('#'+id+' svg.glass-icon').count(),1,
        'Crisp vector artwork must replace Unicode glyphs for '+id);
      assert.equal(await page.locator('#'+id+' svg').getAttribute('stroke-width'),'1.5');
    }
    assert.equal(await page.locator('#bufferedFill').count(),1);
    assert.equal(await page.locator('.buffer-line').count(),0,'Remove old buffer strip');
    assert.equal(await page.locator('#networkLabel').isVisible(),false,'No WebRTC Active label');
    assert.equal(await page.locator('#subtitlesBtn .captions-icon').count(),1,'Caption icon replaces CC letters');
    assert.equal((await page.locator('#subtitlesBtn').textContent()).trim(),'','No CC text');
    assert.equal(await page.locator('#bufferToggle').getAttribute('aria-pressed'),'false');
    assert.equal(await page.locator('#bufferReadout').isVisible(),false,'Buffer readout is off initially');
    assert.equal(await page.locator('#joinSection').isVisible(),false,'The obsolete room entry box is hidden');
    assert.equal(await page.locator('.compact-cdn').isVisible(),false,'The obsolete CDN sidebar is hidden');
    assert.equal(await page.locator('#copyLink').count(),1,'Small share icon is present');
    assert.equal(await page.locator('#hostTab').isVisible(),false,'No manual Host/Join tabs');
    assert.equal(await page.locator('#chooseFile').isVisible(),false,'File picker belongs in the video');
    assert.equal(await page.locator('.panel-intro').count(),0,'Remove decorative sidebar intro');
    const openedFilePicker = await page.locator('#dropZone').evaluate(async stage => {
      let clicks=0,pickerInvocations=0,options=null;
      const f=document.getElementById('fileInput');
      f.addEventListener('click', e=>{clicks++; e.preventDefault();},{once:true});
      const original=window.showOpenFilePicker;
      window.showOpenFilePicker=async opts=>{pickerInvocations++;options=opts;return [];};
      stage.click();
      await Promise.resolve();
      window.showOpenFilePicker=original;
      return {count:clicks+pickerInvocations,options,
        hostAccept:f.accept,guestAccept:document.getElementById('localCopyInput').accept};
    });
    assert.equal(openedFilePicker.count,1,'Clicking empty video must open a native or input file picker');
    assert(openedFilePicker.hostAccept.startsWith('video/*,') &&
      !openedFilePicker.hostAccept.includes('audio/*'),'Host picker defaults to videos');
    assert.equal(openedFilePicker.hostAccept,openedFilePicker.guestAccept,
      'Host and guest file pickers both default to videos');
    for (const ext of ['.mp4','.mkv','.avi','.webm','.mov','.m2ts','.flv','.wmv','.3gp','.ogv'])
      assert(openedFilePicker.hostAccept.includes(ext),'Missing common video container '+ext);
    if(openedFilePicker.options){
      assert.equal(openedFilePicker.options.types[0].description,'Video Files',
        'Native picker must default to the video filter rather than All Files');
      assert.equal(openedFilePicker.options.types[1].description,'Audio Files',
        'Native picker retains a separate audio filter');
      assert.equal(openedFilePicker.options.excludeAcceptAllOption,false,
        'User can still override the default filter when needed');
    }
    assert.deepEqual(await page.locator('.stage-quick-actions button').evaluateAll(buttons=>buttons.map(b=>b.id)),
      ['broadcastToggle','localCopyButton','copyLink','marmaladeAccount'],'Broadcast, Local, Share, Account order');
    assert.equal(await page.locator('#mediaInfoToggle').count(),1,'Information available via movie title');
    assert.equal(await page.locator('#broadcastToggle').getAttribute('aria-pressed'),'false');
    const order = await page.locator('.theater-bottom button').evaluateAll(buttons=>buttons.map(b=>b.id));
    assert.deepEqual(order,['skipBack','playPause','skipForward','muteBtn','brightnessBtn','subtitlesBtn','popoutBtn','fullscreenBtn','settingsBtn']);
    await page.waitForFunction(() => typeof window.MarmaladeInfoShare === 'function');
    assert.equal(await page.locator('#mediaInfoPanel').isVisible(),true,
      'Movie information opens by default');
    assert.equal(await page.locator('#miSources').count(),1,'API sources exist');
    assert.equal(await page.locator('#backgroundTheme').count(),1,
      'Playback settings offer the two cosmic backgrounds');
    assert.deepEqual(await page.locator('#backgroundTheme option').evaluateAll(list=>list.map(x=>x.value)),['cosmic01','cosmic02','none']);
    assert.equal(await page.locator('#rotationLockToggle').getAttribute('aria-pressed'),'true',
      'Orientation starts locked');
    assert.equal(await page.locator('#miClose').count(),0,
      'Movie & Series Information has no X close button');
    await page.locator('#mediaInfoToggle').evaluate(button=>button.click());
    assert.equal(await page.locator('#mediaInfoPanel').isVisible(),false,
      'Information toggle still allows the drawer to be collapsed');
    assert.equal(await page.locator('#mediaInfoReopen').isVisible(),true,
      'Circular information button remains available to reopen the drawer');
    await page.locator('#mediaInfoReopen').click();
    assert.equal(await page.locator('#mediaInfoPanel').isVisible(),true,
      'Circular information button reopens movie details');
    const infoFixture={title:'Metacritic Test Movie',kind:'movie',year:2025,
      overview:'Test metadata',genres:['Drama'],score:7.5,votes:100,
      imdbId:'tt1234567',imdbScore:'8.1',metacritic:'82',
      ratings:[{source:'Rotten Tomatoes',value:'91%'},{source:'Metacritic',value:'82/100'}],
      budget:0,revenue:0,companies:[],networks:[],countries:[],cast:[],crew:[]};
    await page.evaluate(data=>window.MarmaladeInfoReceive(data),infoFixture);
    assert.equal(await page.locator('.mi-rating-cards > .mi-user-rating').count(),3,
      'IMDb, Rotten Tomatoes and Metacritic are three independent cards');
    assert.equal((await page.locator('.mi-mc-rating .mi-user-rating-number').textContent()).trim(),
      '82/100','Metacritic score is drawn from verified metadata');
    assert.equal(await page.locator('.mi-stat small').filter({hasText:'Metacritic'}).count(),0,
      'Metacritic is not duplicated below the cards');
    await page.evaluate(data=>window.MarmaladeInfoReceive(data),
      {...infoFixture,metacritic:'',ratings:[{source:'Metacritic',value:'77/100'}]});
    assert.equal((await page.locator('.mi-mc-rating .mi-user-rating-number').textContent()).trim(),
      '77/100','Verified Wikipedia Metacritic score is accepted as a fallback');
    await page.evaluate(data=>window.MarmaladeInfoReceive(data),
      {...infoFixture,metacritic:'',ratings:[]});
    assert.equal((await page.locator('.mi-mc-rating .mi-user-rating-number').textContent()).trim(),
      'N/A','Missing Metacritic scores must never be fabricated');
    // No dependence on browser autoplay or a remote network for UI tests.
    await page.locator('#dropZone').evaluate(el=>el.classList.add('has-video'));
    await page.locator('#settingsBtn').click({force:true});
    assert.equal(await page.locator('#settingsPanel').isVisible(),true);
    const palette=await page.locator('#settingsPanel').evaluate(panel=>{
      const r=panel.getBoundingClientRect();
      return {detached:panel.parentElement===document.body||panel.parentElement.id==='playerPanelDock',
        clipped: r.left < -1 || r.right > innerWidth+1 || (!panel.classList.contains('player-docked')&&(r.top < -1 || r.bottom > innerHeight+1)),
        stageContains: document.querySelector('#dropZone').contains(panel),
        stageBottom:document.querySelector('#dropZone').getBoundingClientRect().bottom,
        paletteTop:r.top};
    });
    assert.equal(palette.detached,true,'Settings palette must be outside clipped video');
    assert.equal(palette.stageContains,false,'Stage may not clip Settings');
    assert.equal(palette.clipped,false,'Settings must fit horizontally and floating settings must fit vertically');
    await page.locator('#closeSettingsPanel').scrollIntoViewIfNeeded();
    assert(await page.locator('#closeSettingsPanel').isVisible(),'Docked settings must be reachable by scrolling');
    await page.locator('#joinTab').evaluate(el=>el.click()); // hidden compatibility action, not user-facing
    await page.locator('#dropZone').evaluate(el=>el.classList.add('has-video'));
    const options=await page.locator('#qualitySelect option').allTextContents();
    assert(options.some(x=>x.includes('480')));
    assert(options.some(x=>x.includes('720')));
    // The role change may itself close the floating settings palette.
    // Close it only if it remains open; never blindly toggle it first.
    if(await page.locator('#settingsPanel').isVisible())
      await page.locator('#closeSettingsPanel').click({force:true});
    await page.evaluate(()=>{const el=document.querySelector('#volume');el.value='0';el.dispatchEvent(new Event('input',{bubbles:true}));});
    assert.equal(await page.locator('#player').evaluate(el=>el.muted),true,'0% must hard-mute video element');
    assert.equal(await page.locator('#muteBtn svg.glass-icon').count(),1,
      'Mute must retain thin SVG artwork when muted');
    assert.equal(await page.locator('#volumeMark').textContent(),'0%');
    // A gentle magnetic snap near 100%, not a hard wall preventing 200%.
    await page.evaluate(()=>{const el=document.querySelector('#volume');el.value='99';el.dispatchEvent(new Event('input',{bubbles:true}));});
    assert.equal(await page.locator('#volumeMark').textContent(),'100%','Soft 100% volume detent');
    await page.evaluate(()=>{const el=document.querySelector('#volume');el.value='200';el.dispatchEvent(new Event('input',{bubbles:true}));});
    assert.equal(await page.locator('#volumeMark').textContent(),'200%','Moving away from the detent reaches 200%');
    // A guest waiting for a movie deliberately has no playback controls. Test
    // the controls on the host stage rather than fabricating a joined guest.
    await page.locator('#hostTab').evaluate(el=>el.click());
    await page.locator('#dropZone').evaluate(el=>el.classList.add('has-video'));
    // Visible controls must be exposed before a physical click. A forced
    // click through a faded, pointer-events:none overlay hits the movie!
    await page.locator('#dropZone').evaluate(stage=>stage.classList.add('controls-visible'));
    await page.locator('#settingsBtn').click({force:true});
    await page.locator('#settingsTabVideo').click();
    for(const id of ['displayBuffer','displayFPS','displayStatus']){
      await revealSetting(page,'#'+id);
      await page.locator('#'+id).check();
    }
    await page.locator('#closeSettingsPanel').click({force:true});
    await page.locator('#dropZone').hover();
    const previousBufferState=await page.locator('#bufferToggle').getAttribute('aria-pressed');
    await page.locator('#bufferToggle').click();
    const newBufferState=await page.locator('#bufferToggle').getAttribute('aria-pressed');
    assert.notEqual(newBufferState,previousBufferState,'Buffer control toggles its state');
    assert.equal(await page.locator('#bufferReadout').isVisible(),newBufferState==='true');
    if(newBufferState==='true')
      assert.match((await page.locator('#bufferReadout').textContent()).trim(),/^(?:—|\d+\.\d)s$/,'Only forward seconds appear');
    await page.locator('#bufferToggle').click({force:true});
    assert.equal(await page.locator('#bufferToggle').getAttribute('aria-pressed'),previousBufferState);
    await page.locator('#fpsToggle').click({force:true});
    assert.equal(await page.locator('#fpsToggle').getAttribute('aria-pressed'),'true');
    await page.locator('#statusToggle').click({force:true});
    assert.equal(await page.locator('#statusToggle').getAttribute('aria-pressed'),'true');
    await page.locator('#subtitlesBtn').click({force:true});
    assert.equal(await page.locator('#subtitlePanel').isVisible(),true);
    // Personal captions are local to this browser, with all nine placements.
    await page.locator('#subStyleTab').click({force:true});
    assert.equal(await page.locator('#subtitlePositionGrid button').count(),9,
      'Subtitle position must offer a visual 3 by 3 grid');
    for(const key of ['textColor','textSize','textAlpha','outlineColor','outlineSize','outlineAlpha',
        'glowColor','glowSize','glowAlpha','shadowColor','shadowSize','shadowAlpha','font','alignment'])
      assert.equal(await page.locator('[data-sub-key="'+key+'"]').count(),1,
        'Independent subtitle setting missing: '+key);
    await page.locator('#subSyncTab').click({force:true});
    assert.equal(await page.locator('#subtitleTiming').getAttribute('type'),'text',
      'Timing must use an editable seconds box instead of a slider');
    assert.equal(await page.locator('#subtitleTimingPlus').count(),1);
    assert.equal(await page.locator('#subtitleTimingMinus').count(),1);
    await page.locator('#subtitleTimingFinePlus').evaluate(e=>e.click());
    assert.equal(await page.locator('#subtitleTiming').inputValue(),'0.1',
      'Outer + press must advance 0.1 seconds');
    await page.locator('#subtitleTimingPlus').evaluate(e=>e.click());
    assert.equal(await page.locator('#subtitleTiming').inputValue(),'1.1','Inner + press must advance 1 second');
    await page.locator('#subtitleTimingMinus').evaluate(e=>e.click());
    assert.equal(await page.locator('#subtitleTiming').inputValue(),'0.1');
    await page.locator('#subtitleTimingFineMinus').evaluate(e=>e.click());
    assert.equal(await page.locator('#subtitleTiming').inputValue(),'0.0');
    await page.locator('#subtitleTiming').fill('-1.5');
    await page.locator('#subtitleTiming').press('Enter');
    assert.equal(await page.locator('#subtitleTiming').inputValue(),'-1.5',
      'Direct timing edits must preserve signed tenths');
    await page.locator('#subStyleTab').click({force:true});
    await page.locator('[data-sub-position="top-left"]').click({force:true});
    assert.equal(await page.locator('[data-sub-position="top-left"]').getAttribute('aria-pressed'),'true');
    assert.match(await page.locator('#subtitleOverlay').evaluate(e=>e.style.top),/^\d+px$/,'Top-left captions positioned within decoded picture');
    await page.locator('[data-sub-position="bottom-right"]').click({force:true});
    const bottom=await page.locator('#subtitleOverlay').evaluate(e=>({top:e.style.top,bottom:e.style.bottom,right:e.style.right}));
    assert.match(bottom.bottom,/^\d+px$/);
    assert.match(bottom.right,/^\d+px$/);
    assert.equal(bottom.top,'auto');
    await page.locator('[data-sub-position="middle-center"]').click({force:true});
    assert.equal((await page.locator('#subtitleOverlay').evaluate(e=>e.style.transform)).replace(/\s+/g,''),'translate(-50%,-50%)');
    await page.locator('[data-sub-position="top-left"]').click({force:true});
    await page.locator('[data-sub-key="textSize"]').evaluate(e=>{
      e.value='34';e.dispatchEvent(new Event('input',{bubbles:true}));
    });
    const responsiveSize=parseFloat(await page.locator('#subtitleOverlay').evaluate(e=>e.style.fontSize));
    assert(responsiveSize>=9 && responsiveSize<=34,'Caption text is scaled to fit the video without overflowing');
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('marmalade-subtitle-style-v1')).textSize),34);
    await page.locator('#subFindTab').click({force:true});
    assert.equal(await page.locator('#subFindTab').count(),1,'Search belongs in Subtitle window');
    assert.equal(await page.locator('#subStyleTab').count(),1,'Appearance belongs in Subtitle window');
    assert.equal(await page.locator('#subSearchForm').count(),1,'Subtitle search and filters must be available');
    for(const id of ['subSearchTitle','subSearchYear','subSearchLanguage','subSearchQuality',
      'subSearchType','subSearchSeason','subSearchEpisode'])
      assert.equal(await page.locator('#'+id).count(),1,'Missing subtitle filter '+id);
    assert.deepEqual(await page.evaluate(()=>
      window.MarmaladeSubtitleFinder.parseFilename('Dune.2021.1080p.WEB-DL.mp4')),
      {title:'Dune',year:'2021',season:'',episode:'',kind:'movie',quality:'1080p'});
    await page.locator('#subStyleTab').click({force:true});
    assert.equal(await page.locator('#subStyleView').isVisible(),true,'Appearance settings are visible in subtitle window');
    assert.equal(await page.locator('#subFindView').isVisible(),false,'Only active tab occupies space');
    await page.locator('#subFindTab').click({force:true});
    await page.route('https://marmalade-subdl-proxy-somnielsynchreaua-4637.vercel.app/api/subtitles**', route=>{
      const url=new URL(route.request().url());
      assert.equal(url.pathname,'/api/subtitles','Search through private SubDL proxy');
      assert.equal(url.searchParams.has('api_key'),false,'Never put the private key in URL query');
      assert.equal(route.request().headers().authorization,undefined,'Browser never receives API key');
      return route.fulfill({status:200,contentType:'application/json',
        body:JSON.stringify({status:true,subtitles:[{
          release_name:'Dune 2021 1080p WEB-DL',language:'EN',
          url:'/subtitle/aaa.zip',unpack_files:[{
            name:'Dune.2021.1080p.srt',release_name:'Dune 2021 1080p WEB-DL',
            language:'EN',format:'srt',url:'/subtitle/abc/def'
          }]
        }]})});
    });
    await page.route('https://v3-cinemeta.strem.io/catalog/**',route=>route.fulfill({
      status:200,contentType:'application/json',body:'{"metas":[]}'}));
    await page.route('https://dl.subdl.com/subtitle/**',route=>route.fulfill({status:200,
      contentType:'text/plain',body:'1\n00:00:01,000 --> 00:00:03,000\nDownload works!\n'}));
    await page.locator('#subSearchTitle').fill('Dune');
    await page.locator('#subSearchYear').fill('2021');
    await page.locator('#subMoreFilters > summary').click();
    await page.locator('#subSearchQuality').selectOption('1080p');
    await page.locator('#subSearchSubmit').click({force:true});
    try {
      await page.waitForFunction(()=>[...document.querySelectorAll('#subSearchResults .sub-result')]
        .some(row=>row.textContent.includes('Dune 2021')),null,{timeout:7000});
    } catch (error) {
      console.log('SUBTITLE DIAGNOSTIC',await page.evaluate(()=>({
        status:document.querySelector('#subSearchStatus')?.textContent,
        results:[...document.querySelectorAll('#subSearchResults .sub-result')].map(e=>e.textContent),
        helper:typeof window.MarmaladeSubtitleMatch,
        finder:typeof window.MarmaladeSubtitleFinder
      })),errors);
      throw error;
    }
    const subdlRow=page.locator('#subSearchResults .sub-result')
      .filter({hasText:'Dune 2021'}).first();
    assert.equal(await subdlRow.locator('button').count(),1,
      'Direct unpacked SubDL subtitle must offer one-click loading');
    await subdlRow.locator('button').click({force:true});
    await page.waitForFunction(()=>document.querySelector('#subtitleName')?.textContent?.match(/1 Cues/i));
    assert.equal(await page.locator('#subtitleOverlay').count(),1,'Local subtitle overlay is preserved');
    // Preserve a currently open subtitle editor; clicking its toggle would close it.
    if (await page.locator('#subtitlePanel').evaluate(panel=>panel.hidden))
      await page.locator('#subtitlesBtn').click({force:true});
    await page.locator('#subStyleTab').click({force:true});
    await page.locator('#subtitleFile').setInputFiles({name:'test.vtt',mimeType:'text/vtt',buffer:Buffer.from('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello from subtitles!\n')});
    await page.waitForFunction(()=>document.querySelector('#subtitleName')?.textContent?.match(/1 Cues/i),{timeout:3000});
    const overflow = await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2);
    assert.equal(overflow,false,'Theater must fit mobile viewport');
    assert.deepEqual(errors,[], 'Browser runtime errors');
    await page.close();
    console.log('PASS',viewport.width,'x',viewport.height,'theater UI / volume / subtitles / FPS');
  }

  // Simulated signaling: verify that the entry point determines Host or Guest.
  const fakePeer = `
    window.__peerTrace=[];
    window.__connections=[];
    window.__peers=[];
    window.Peer = class MockPeer {
      constructor(id) {this.id=typeof id==='string'?id:'guest-test';this.open=true;this.handlers={};window.__peers.push(this);window.__peerTrace.push(['constructed',this.id]);}
      on(name,callback) {
        this.handlers[name]=callback;window.__peerTrace.push(['peer-on',name]);
        if(name==='open') setTimeout(()=>{window.__peerTrace.push(['peer-open',this.id]);callback(this.id)},0);
      }
      connect(id) {
        window.__peerTrace.push(['connect',id]);
        const conn={
          peer:id,open:false,callbacks:{},sent:[],
          on(name,callback){this.callbacks[name]=callback;window.__peerTrace.push(['connection-on',name]);
            if(name==='open' && !window.__deferConnOpen)
              setTimeout(()=>{this.open=true;window.__peerTrace.push(['connection-open']);callback();},0);},
          send(message){this.sent.push(message);},close(){this.open=false;}
        };
        window.__connections.push(conn);
        return conn;
      }
      destroy(){}
      reconnect(){}
    };
  `;
  async function launchRoomPage(path='/',opts={}) {
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    if(opts.deferConnectionOpen)await page.addInitScript(()=>{window.__deferConnOpen=true;});
    if(opts.hungAudio)await page.addInitScript(()=>{
      const Original=window.AudioContext || window.webkitAudioContext;
      window.__audioContextsCreated=0;
      class SuspendedAudioContext extends Original {
        constructor(...args){ super(...args); window.__audioContextsCreated++; }
        resume(){return new Promise(()=>{});}
      }
      window.AudioContext=SuspendedAudioContext;
      window.webkitAudioContext=SuspendedAudioContext;
    });
    const errors=[];
    page.on('pageerror',e=>errors.push(e.stack||String(e)));
    await page.route('**/npm/peerjs@*/**',route=>route.fulfill({
      status:200,contentType:'application/javascript',body:fakePeer}));
    await page.route('**/mediainfo.js@*', route=>route.fulfill({status:200,contentType:'application/javascript',body:'window.MediaInfo = async () => ({analyzeData:async()=>({media:{track:[]}})});'}));
    await page.goto('http://127.0.0.1:'+port+path,{waitUntil:'load'});
    // An invitation connects on its own. Join is only the sound unlock, and
    // it disappears as soon as the room is underway. Click it only when the
    // guest is still waiting.
    if(path.includes('room=')){
      await page.waitForFunction(()=>{
        const state=window.MarmaladeAddonBridge?.state;
        const join=document.querySelector('#stageRetryJoin');
        const active=document.querySelector('#joinActive');
        return !!(state?.connecting||state?.guestConn||state?.source||(active&&!active.hidden)||(join&&!join.hidden));
      },null,{timeout:8000});
      const started=await page.evaluate(()=>{
        const state=window.MarmaladeAddonBridge?.state;
        const active=document.querySelector('#joinActive');
        return !!(state?.connecting||state?.guestConn||state?.source||(active&&!active.hidden));
      });
      const welcome=page.locator('#guestWelcomeJoin');
      if(await welcome.isVisible())await welcome.click();
      else if(!started)
        await page.locator('#stageRetryJoin').click();
    }
    return {page,errors};
  }
  // Real decoded video (not just a MediaStream connection) must be visible,
  // and the video surface must toggle both directions without double-firing
  // the dedicated transport button.
  {
    const directory=mkdtempSync(join(tmpdir(),'marmalade-video-click-'));
    let fixture;
    try {
      const filename=join(directory,'visible.webm');
      execFileSync('ffmpeg',['-hide_banner','-loglevel','error',
        '-f','lavfi','-i','color=c=red:s=160x90:r=15','-t','8',
        '-an','-c:v','libvpx','-pix_fmt','yuv420p',
        '-deadline','realtime','-cpu-used','5','-crf','26','-b:v','0','-y',filename],
        {timeout:20000});
      fixture=readFileSync(filename);
    } finally {rmSync(directory,{recursive:true,force:true});}
    const {page,errors}=await launchRoomPage();
    await page.locator('#fileInput').setInputFiles({
      name:'visible.webm',mimeType:'video/webm',buffer:fixture
    });
    await page.waitForFunction(()=>{
      const video=document.querySelector('#player'),stage=document.querySelector('#dropZone');
      return stage.classList.contains('has-video') && video.videoWidth===160 &&
        video.videoHeight===90 && !document.querySelector('#playPause').disabled;
    },null,{timeout:14000});
    assert.equal(await page.locator('#player').isVisible(),true,
      'The selected movie must appear in the theater');
    assert.equal(await page.locator('#stageEmpty').isVisible(),false,
      'The placeholder must not cover a loaded movie');
    await page.locator('#player').click({position:{x:100,y:80},force:true});
    await page.waitForFunction(()=>!document.querySelector('#player').paused,null,{timeout:5000});
    await page.waitForFunction(()=>{
      const video=document.querySelector('#player');
      return video.readyState>=HTMLMediaElement.HAVE_CURRENT_DATA && video.currentTime>0;
    },null,{timeout:5000});
    const pixel=await page.locator('#player').evaluate(video=>{
      const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;
      const context=canvas.getContext('2d');context.drawImage(video,0,0,2,2);
      return [...context.getImageData(0,0,1,1).data];
    });
    assert(pixel[0]>120 && pixel[1]<80 && pixel[2]<80,
      'The theater must decode and display a real colored movie frame');
    await page.locator('#player').click({position:{x:100,y:80},force:true});
    await page.waitForFunction(()=>document.querySelector('#player').paused,null,{timeout:5000});
    await page.locator('#playPause').click({force:true});
    await page.waitForFunction(()=>!document.querySelector('#player').paused,null,{timeout:5000});
    await page.locator('#playPause').click({force:true});
    await page.waitForFunction(()=>document.querySelector('#player').paused,null,{timeout:5000});

    // All UI controls, their labels/icons, and empty container padding must
    // NEVER bubble into the stage play/pause handler. Test both paused and
    // playing states so an accidental toggle in either direction is caught.
    const nonPlaybackTargets=[
      '#muteBtn','#muteBtn svg path','#volume','#volumeMark',
      '#currentTime','#duration','#seekArea','.watchers',
      '.theater-title','.theater-actions.theater-right',
      '#theaterControls','.theater-top','.stage-indicators',
      '#statusToggle','#settingsBtn','#subtitlesBtn'
    ];
    for(const paused of [true,false]){
      if(!paused){
        await page.locator('#playPause').click({force:true});
        await page.waitForFunction(()=>!document.querySelector('#player').paused,
          null,{timeout:5000});
      }
      for(const selector of nonPlaybackTargets){
        const unchanged=await page.evaluate(selector=>{
          const control=document.querySelector(selector);
          if(!control)throw Error('Missing control '+selector);
          control.dispatchEvent(new MouseEvent('click',{bubbles:true,cancelable:true}));
          return document.querySelector('#player').paused;
        },selector);
        assert.equal(unchanged,paused,
          'Click on '+selector+' must not initiate video play/pause');
      }
    }
    await page.locator('#playPause').click({force:true});
    await page.waitForFunction(()=>document.querySelector('#player').paused,
      null,{timeout:5000});
    console.log('PASS clicking mute, volume, seek, overlays and control padding never toggles video');
    assert.deepEqual(errors,[], 'Playable video and stage clicks must not throw runtime errors');
    await page.close();
    console.log('PASS real visible frame + click video play/pause + control buttons');
  }
  {
    const {page,errors}=await launchRoomPage();
    await page.locator('#fileInput').setInputFiles({
      name:'movie.mp4',mimeType:'video/mp4',buffer:Buffer.from('not a real mp4')
    });
    await page.waitForFunction(()=>!document.querySelector('#hostActive').hidden);
    assert((await page.locator('#inviteLink').inputValue()).includes('?room='));
    await page.evaluate(()=>{
      const video=document.querySelector('#player');
      Object.defineProperty(video,'buffered',{configurable:true,value:{length:1,start:()=>0,end:()=>18}});
      Object.defineProperty(video,'currentTime',{configurable:true,value:10});
      Object.defineProperty(video,'duration',{configurable:true,value:100});
    });
    await page.locator('#settingsBtn').click({force:true});
    await page.locator('#settingsTabVideo').click();
    await revealSetting(page,'#displayBuffer');
    await page.locator('#displayBuffer').check();
    await page.locator('#closeSettingsPanel').click({force:true});
    await page.locator('#dropZone').hover();
    await page.locator('#bufferToggle').click();
    await page.waitForFunction(()=>document.querySelector('#bufferReadout')?.textContent === '8.0s',null,{timeout:3000});
    assert.equal(await page.locator('#bufferedFill').isVisible(),true,
      'Seekable movie must display a loaded-range bar like YouTube');
    const bufferStyle=await page.locator('#bufferedFill').evaluate(el=>({
      width:el.style.width,background:el.style.background
    }));
    assert.equal(bufferStyle.width,'100%','Buffer overlay spans the entire seek rail');
    assert(bufferStyle.background.includes('linear-gradient'),'Only real playable ranges are drawn');
    await page.locator('#bufferToggle').click({force:true});
    assert.equal(await page.locator('#bufferedFill').isVisible(),true,
      'Turning off seconds must not hide the buffered seek ranges');
    assert.equal(await page.locator('#joinSection').isVisible(),false);
    assert.deepEqual(errors,[],'Hosting must not produce runtime errors');
    await page.close();
    console.log('PASS choose-file automatically creates host room');
  }
  {
    const {page,errors}=await launchRoomPage('/?room=ABCDEFGH');
    await page.waitForTimeout(800);
    console.log('AUTOJOIN TRACE', JSON.stringify(await page.evaluate(()=>({
      role:document.querySelector('#hostTab')?.getAttribute('aria-selected'),
      code:document.querySelector('#roomInput')?.value,
      connected:!document.querySelector('#joinActive')?.hidden,
      label:document.querySelector('#connectionText')?.textContent,
      peerType:typeof window.Peer,
      joinSectionHidden:document.querySelector('#joinSection')?.hidden,
      trace:window.__peerTrace
    }))),errors.join(' | '));
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden,null,{timeout:5500});
    assert.equal(await page.locator('#joinedCode').textContent(),'ABCDEFGH');
    assert.equal(await page.locator('#joinSection').isVisible(),false);
    assert.deepEqual(errors,[],'Pasted room must join cleanly');
    await page.close();
    console.log('PASS pasted code automatically joins guest room');
  }



  // Regression: the media call can arrive before its data channel opens.
  // The later room-open event must not cover a playing guest video.
  {
    const {page,errors}=await launchRoomPage('/?room=ABCDEFGH',{deferConnectionOpen:true});
    await page.waitForFunction(()=>window.__connections?.length===1);
    await page.evaluate(()=>{
      const canvas=document.createElement('canvas');canvas.width=160;canvas.height=90;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='red';ctx.fillRect(0,0,160,90);
      window.__earlyCanvas=canvas;
      window.__earlyFrameTimer=setInterval(()=>ctx.fillRect(0,0,160,90),40);
      const stream=canvas.captureStream(24);
      const handlers={};
      window.__earlyCall={
        peer:'marmalade-ABCDEFGH',metadata:{mediaId:11},
        on(name,cb){handlers[name]=cb;},
        answer(){setTimeout(()=>handlers.stream(stream),10);},
        close(){handlers.close?.();}
      };
      window.__peers[0].handlers.call(window.__earlyCall);
    });
    await page.waitForFunction(()=>document.querySelector('#player').srcObject &&
      document.querySelector('#dropZone').classList.contains('has-video'),null,{timeout:6000});
    await page.evaluate(()=>{
      const conn=window.__connections[0];conn.open=true;conn.callbacks.open();
    });
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#dropZone').evaluate(el=>el.classList.contains('has-video')),true,
      'Late room-open event must never cover video already received');
    const confirmations=await page.evaluate(()=>window.__connections[0].sent
      .filter(x=>x.type==='media-received'));
    assert(confirmations.some(x=>x.id===11),'Guest acknowledges early media after room opens');
    assert.deepEqual(errors,[]);
    await page.evaluate(()=>clearInterval(window.__earlyFrameTimer));
    await page.close();
    console.log('PASS early media offer persists across late data-channel open');
  }

  // Android browser regression: AudioContext.resume() can remain pending
  // until another tap. That must never block receiving or showing video.
  {
    const {page,errors}=await launchRoomPage('/?room=ABCDEFGH',{hungAudio:true});
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden);
    await page.evaluate(()=>{
      window.__connections[0].callbacks.data({
        type:'state',playing:true,live:true,time:0,duration:30,revision:1,
        mediaKind:'file',name:'movie.webm',sourceWidth:160,sourceHeight:90,fingerprint:''
      });
      const cv=document.createElement('canvas');cv.width=160;cv.height=90;
      const context=cv.getContext('2d');context.fillStyle='red';
      context.fillRect(0,0,160,90);
      window.__videoFrames=setInterval(()=>context.fillRect(0,0,160,90),40);
      const stream=cv.captureStream(24);
      const handlers={};
      const call={
        peer:'marmalade-ABCDEFGH',metadata:{mediaId:8},
        on(name,cb){handlers[name]=cb;},
        answer(){setTimeout(()=>handlers.stream(stream),30);},
        close(){handlers.close?.();}
      };
      window.__peers[0].handlers.call(call);
    });
    await page.waitForFunction(()=>{
      const video=document.querySelector('#player');
      return !video.paused && video.videoWidth>0 && video.readyState>=2;
    },null,{timeout:9000});
    const proof=await page.evaluate(()=>{
      const v=document.querySelector('#player');
      const c=document.createElement('canvas');c.width=32;c.height=20;
      const cx=c.getContext('2d');cx.drawImage(v,0,0,32,20);
      return {rgb:Array.from(cx.getImageData(16,10,1,1).data),
        contextsCreated:window.__audioContextsCreated,
        status:document.querySelector('#connectionText').textContent};
    });
    assert(proof.rgb[0]>130 && proof.rgb[0]>proof.rgb[1]*2,
      'Guest picture must play while Web Audio would remain suspended');
    // A no-gesture deep link may start one speculative audio-only context;
    // a browser that hangs resume() must never block displaying video.
    assert(proof.contextsCreated<=1,
      'Autojoin must not create multiple suspended AudioContexts');
    await page.evaluate(()=>clearInterval(window.__videoFrames));
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS Android suspended AudioContext does not block receiving video frames',JSON.stringify(proof));
  }
  // A user who joins through an explicit gesture must never need a SECOND
  // audio tap: reuse the gesture's unlocked AudioContext if later native
  // unmuted MediaStream autoplay gets rejected by the mobile browser.
  {
    const {page,errors}=await launchRoomPage();
    await page.evaluate(()=>{
      document.querySelector('#roomInput').value='ABCDEFGH';
      const joinGesture=document.createElement('button');
      joinGesture.id='joinGestureTest';
      joinGesture.addEventListener('click',()=>document.querySelector('#joinRoom').click());
      document.body.appendChild(joinGesture);
    });
    await page.locator('#joinGestureTest').click();
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden,
      null,{timeout:8000});
    await page.waitForFunction(()=>window.MarmaladeAddonBridge.state.guestAudioContext?.state==='running',
      null,{timeout:8000});
    assert.equal(await page.locator('#qualitySelect').inputValue(),'1080',
      'Guest must select 1080p by default');
    await page.evaluate(async()=>{
      window.__connections[0].callbacks.data({
        type:'state',playing:true,live:true,time:0,duration:30,revision:1,
        mediaKind:'file',name:'movie.webm',sourceWidth:1920,sourceHeight:1080,
        fingerprint:''
      });
      const canvas=document.createElement('canvas');
      canvas.width=320;canvas.height=180;
      const paint=canvas.getContext('2d');
      paint.fillStyle='red';paint.fillRect(0,0,320,180);
      window.__joinFrames=setInterval(()=>paint.fillRect(0,0,320,180),42);
      const video=canvas.captureStream(24);
      const audio=new AudioContext();
      const oscillator=audio.createOscillator();
      const volume=audio.createGain();volume.gain.value=.15;
      const output=audio.createMediaStreamDestination();
      oscillator.frequency.value=440;
      oscillator.connect(volume);volume.connect(output);
      oscillator.start();
      window.__joinAudio={audio,oscillator};
      const stream=new MediaStream([...video.getTracks(),...output.stream.getTracks()]);
      const player=document.querySelector('#player');
      const nativePlay=player.play.bind(player);
      player.play=function(){
        if(this.srcObject&&!this.muted)
          return Promise.reject(new DOMException('Audible autoplay blocked','NotAllowedError'));
        return nativePlay();
      };
      const handlers={};
      const call={
        peer:'marmalade-ABCDEFGH',metadata:{mediaId:12},
        on(name,callback){handlers[name]=callback;},
        answer(){setTimeout(()=>handlers.stream(stream),50);},
        close(){handlers.close?.();}
      };
      window.__peers[0].handlers.call(call);
    });
    await page.waitForFunction(()=>{
      const st=window.MarmaladeAddonBridge.state;
      const video=document.querySelector('#player');
      return st.guestAudioFallback && st.guestAudioGain &&
        !video.paused && video.muted &&
        (!document.querySelector('#guestAudioUnlock')||document.querySelector('#guestAudioUnlock').hidden);
    },null,{timeout:10000});
    const rms=await page.evaluate(async()=>{
      const gain=window.MarmaladeAddonBridge.state.guestAudioGain;
      const ctx=window.MarmaladeAddonBridge.state.guestAudioContext;
      const analyzer=ctx.createAnalyser();analyzer.fftSize=1024;
      gain.connect(analyzer);
      const samples=new Float32Array(analyzer.fftSize);
      let peak=0;
      for(let i=0;i<18;i++){
        await new Promise(resolve=>setTimeout(resolve,55));
        analyzer.getFloatTimeDomainData(samples);
        const rms=Math.sqrt(samples.reduce((sum,v)=>sum+v*v,0)/samples.length);
        peak=Math.max(peak,rms);
      }
      gain.disconnect(analyzer);return peak;
    });
    assert(rms>0.005,'Pre-unlocked audio relay must output non-silent movie audio');
    assert.deepEqual(errors,[],'Join audio relay must not throw');
    await page.evaluate(async()=>{
      clearInterval(window.__joinFrames);
      window.__joinAudio.oscillator.stop();
      await window.__joinAudio.audio.close();
    });
    await page.close();
    console.log('PASS one-click join auto-sound without secondary sound button, 1080p default',rms);
  }
  // The real room-code UI auto-joins after a debounce. A context activated
  // during the ORIGINAL typing gesture must survive the join's media reset.
  {
    const {page,errors}=await launchRoomPage();
    // Test a visible room-code field forwarding user typing into the
    // internal room input, which is hidden in the minimalist app layout.
    await page.evaluate(()=>{
      const visible=document.createElement('input');
      visible.id='visibleCodeForTest';
      visible.addEventListener('input',()=>{
        const room=document.querySelector('#roomInput');
        room.value=visible.value;
        room.dispatchEvent(new Event('input',{bubbles:true}));
      });
      document.body.append(visible);
    });
    await page.locator('#visibleCodeForTest').click();
    await page.keyboard.type('ABCDEFGH',{delay:15});
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden,
      null,{timeout:9000});
    const proof=await page.evaluate(()=>{
      const st=window.MarmaladeAddonBridge.state;
      return {quality:st.requestedQuality,
        selected:document.querySelector('#qualitySelect').value,
        audioState:st.guestAudioContext?.state||'missing',
        contextRetained:!!st.guestAudioContext};
    });
    assert(proof.contextRetained && proof.audioState==='running',
      'Code-entry audio activation must survive the delayed Join reset: '+JSON.stringify(proof));
    assert.equal(proof.quality,'1080','Explicit code entry should default to 1080p');
    await page.evaluate(()=>{
      const conn=window.__connections[0];
      conn.callbacks.data({type:'state',playing:true,live:true,time:0,duration:20,
        revision:1,mediaKind:'file',name:'test.webm',sourceWidth:1280,
        sourceHeight:720,fingerprint:''});
    });
    // The default quality remains 1080p even if the source temporarily
    // advertises 720p; the actual sender never upscales source frames.
    await page.waitForFunction(()=>{
      const st=window.MarmaladeAddonBridge.state;
      return st.sourceHeight===720 && st.requestedQuality==='1080' &&
        document.querySelector('#qualitySelect').value==='1080';
    });
    assert.match(await page.locator('#qualitySelect').textContent(),/Source Limited/,
      'Source-limited 1080p must be labeled rather than silently upscaled');
    await page.evaluate(()=>{
      const st=window.MarmaladeAddonBridge.state;
      st.recommendation='240'; // A network hint must not overwrite user default.
      window.__connections[0].callbacks.data({type:'state',playing:true,live:true,
        time:2,duration:20,revision:2,mediaKind:'file',name:'test.webm',
        sourceWidth:1920,sourceHeight:1080,fingerprint:''});
    });
    await page.waitForFunction(()=>{
      const st=window.MarmaladeAddonBridge.state;
      return st.requestedQuality==='1080' &&
        document.querySelector('#qualitySelect').value==='1080';
    });
    assert.deepEqual(errors,[],'Autojoin with primed audio must not throw');
    await page.close();
    console.log('PASS typed-code audio persists through debounced join; 1080p default survives host updates');
  }
  // Autoplay restrictions must never leave a joined guest with only a black
  // player because the old center play control no longer exists.
  {
    const {page,errors}=await launchRoomPage('/?room=ABCDEFGH');
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden,null,{timeout:6000});
    await page.evaluate(()=>{
      window.__connections[0].callbacks.data({
        type:'state',playing:true,live:true,time:0,duration:20,revision:1,
        mediaKind:'file',name:'red-test.webm',sourceWidth:160,sourceHeight:90,
        fingerprint:''
      });
      const canvas=document.createElement('canvas');
      canvas.width=160;canvas.height=90;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='red';ctx.fillRect(0,0,160,90);
      const interval=setInterval(()=>ctx.fillRect(0,0,160,90),42);
      window.__autoplayInterval=interval;
      const output=canvas.captureStream(24);
      const player=document.querySelector('#player');
      const actualPlay=player.play.bind(player);
      window.__blockedAutoplay=0;
      player.play=function(){
        if(!this.muted && window.__blockedAutoplay++===0)
          return Promise.reject(new DOMException('Autoplay policy prevents sound','NotAllowedError'));
        return actualPlay();
      };
      const callHandlers={};
      const incoming={
        peer:'marmalade-ABCDEFGH',handlers:callHandlers,
        on(name,cb){callHandlers[name]=cb;},
        answer(){setTimeout(()=>callHandlers.stream(output),30);},
        close(){if(callHandlers.close)callHandlers.close();}
      };
      window.__peers[0].handlers.call(incoming);
    });
    await page.waitForFunction(()=>{
      const p=document.querySelector('#player');
      return !p.paused && window.__blockedAutoplay>=1 && p.readyState>=2;
    },null,{timeout:8000});
    assert.equal(await page.locator('#dropZone').evaluate(el=>el.classList.contains('has-video')),true);
    // A video-only MediaStream cannot prove audible recovery. Verify picture playback
    // and ordinary trusted interaction, without requiring a second sound button.
    await page.locator('#dropZone').evaluate(el=>el.classList.add('controls-visible'));
    assert.equal(await page.locator('#playPause').isDisabled(),false,'Guest Play must remain operable');
    await page.locator('#dropZone').click({position:{x:8,y:8},force:true});
    await page.waitForFunction(()=>!document.querySelector('#dropZone').classList.contains('needs-gesture'),null,{timeout:8000});
    await page.evaluate(()=>clearInterval(window.__autoplayInterval));
    assert.deepEqual(errors,[],'Autoplay fallback should not throw');
    await page.close();
    console.log('PASS blocked autoplay preserves visible video-only playback and usable controls');
  }
  // Real moving-video regression: ensure the host's outgoing canvas track
  // contains picture data and the receiving WebRTC decoder doesn't get black.
  {
    const dir=mkdtempSync(join(tmpdir(),'marmalade-video-'));
    let bytes;
    try {
      const path=join(dir,'red-test.webm');
      execFileSync('ffmpeg',['-hide_banner','-loglevel','error',
        '-f','lavfi','-i','color=c=red:s=320x180:r=24','-t','9',
        '-an','-c:v','libvpx','-pix_fmt','yuv420p',
        '-deadline','realtime','-cpu-used','5','-crf','24','-b:v','0','-y',path],
        {timeout:25000});
      bytes=readFileSync(path);
    } finally {rmSync(dir,{recursive:true,force:true});}
    const {page,errors}=await launchRoomPage();
    await page.addInitScript(()=>{});
    await page.evaluate(()=>{
      const original=HTMLCanvasElement.prototype.captureStream;
      HTMLCanvasElement.prototype.captureStream=function(...args) {
        const output=original.apply(this,args);
        window.__hostCanvasCapture={canvas:this,stream:output};
        return output;
      };
    });
    await page.locator('#fileInput').setInputFiles({name:'red-test.webm',mimeType:'video/webm',buffer:bytes});
    await page.waitForFunction(()=>!document.querySelector('#hostActive').hidden);
    await page.waitForFunction(()=>document.querySelector('#playPause').disabled===false,{timeout:5000});
    await page.locator('#playPause').evaluate(el=>el.click());
    await page.waitForFunction(()=>window.MarmaladeAddonBridge?.state.outgoing?.getVideoTracks()[0]?.readyState==='live',null,{timeout:6000});
    await page.waitForTimeout(1400);
    const samples=await page.evaluate(async ()=>{
      const video=document.querySelector('#player');
      const cap=window.__hostCanvasCapture;
      const stream=window.MarmaladeAddonBridge.state.outgoing;
      const read=(source,w,h)=>{
        const c=document.createElement('canvas');c.width=w;c.height=h;
        const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(source,0,0,w,h);
        const data=ctx.getImageData(w/2|0,h/2|0,1,1).data;
        return Array.from(data);
      };
      const host=read(video,64,36);
      const canvas=cap?.canvas?read(cap.canvas,64,36):null;
      const receiver=document.createElement('video');
      receiver.muted=true;receiver.autoplay=true;receiver.playsInline=true;
      receiver.srcObject=stream;
      document.body.appendChild(receiver);
      await receiver.play();
      await new Promise(resolve=>setTimeout(resolve,600));
      const captured=receiver.videoWidth?read(receiver,64,36):null;
      receiver.remove();
      return {host,canvas,captured,hostTime:video.currentTime,captureReady:stream.getVideoTracks()[0].readyState};
    });
    console.log('OUTBOUND VIDEO DIAGNOSTIC',JSON.stringify(samples),errors);
    assert(samples.host[0]>130 && samples.host[0]>samples.host[1]*2,'Host sample must be red');
    if(samples.canvas)assert(samples.canvas[0]>130 && samples.canvas[0]>samples.canvas[1]*2,'Canvas fallback must not be black');
    assert(samples.captured && samples.captured[0]>130 && samples.captured[0]>samples.captured[1]*2,'Captured guest video track must show the actual movie');
    assert.deepEqual(errors,[],'Capture test browser errors');
    await page.close();
    console.log('PASS captured outgoing movie frames visible to a receiving player');
  }

  // Mobile and slow-network signaling regressions: no endless Joining screen.
  {
    const {page,errors}=await launchRoomPage();
    await page.locator('#roomInput').evaluate(input=>{input.value='ABCDEFGH';input.dispatchEvent(new Event('input',{bubbles:true}));});
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden);
    assert.equal(await page.locator('#joinProgress').isVisible(),false);
    assert.equal(await page.locator('#retryJoin').isVisible(),false);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS quick guest connect hides progress and retry controls');
  }
  {
    const {page,errors}=await launchRoomPage();
    await page.locator('#roomInput').evaluate(input=>{input.value='ABCDEFGH';input.dispatchEvent(new Event('input',{bubbles:true}));});
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden);
    await page.locator('#leaveRoom').evaluate(button=>button.click());
    // Suppress the next data-channel open to exercise Cancel on an in-flight join.
    await page.evaluate(()=>{
      window.Peer.prototype.connect=function(id){
        const conn={peer:id,open:false,handlers:{},on(n,cb){this.handlers[n]=cb;},
          send(){},close(){this.open=false;}};
        window.__connections.push(conn);return conn;
      };
    });
    await page.locator('#roomInput').evaluate(input=>{input.value='ABCDEFGH';input.dispatchEvent(new Event('input',{bubbles:true}));});
    await page.locator('#roomInput').evaluate(input=>input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})));
    await page.waitForFunction(()=>!document.querySelector('#joinProgress').hidden);
    assert.equal(await page.locator('#cancelJoin').evaluate(el=>!el.hidden),true);
    await page.locator('#cancelJoin').evaluate(button=>button.click());
    assert.equal(await page.locator('#joinProgress').isVisible(),false);
    assert.equal(await page.locator('#joinSection').isVisible(),false);
    assert.equal(await page.locator('#connectionText').textContent(),'Not connected');
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS guest can cancel a hanging join and retry later');
  }
  {
    const {page,errors}=await launchRoomPage();
    await page.evaluate(()=>{
      window.Peer.prototype.connect=function(id){
        const conn={peer:id,open:false,handlers:{},on(n,cb){this.handlers[n]=cb;},
          send(){},close(){this.open=false;}};
        window.__connections.push(conn);return conn;
      };
    });
    await page.locator('#roomInput').evaluate(input=>{input.value='ABCDEFGH';input.dispatchEvent(new Event('input',{bubbles:true}));});
    await page.waitForFunction(()=>window.__peers.length===1);
    await page.evaluate(()=>window.__peers[0].handlers.error({type:'network'}));
    await page.waitForFunction(()=>document.querySelector('#joinProgressText')?.textContent?.includes('Retrying'));
    await page.waitForFunction(()=>window.__peers.length===2,null,{timeout:4000});
    // The second attempt succeeds after recovering its signaling connection.
    await page.evaluate(()=>{
      const c=window.__connections[1];
      c.open=true;c.handlers.open();
    });
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden);
    assert.equal(await page.locator('#connectionText').textContent(),'Watching with host');
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS guest retries signaling failure then successfully joins');
  }
  {
    const {page,errors}=await launchRoomPage();
    await page.evaluate(()=>{
      window.Peer.prototype.connect=function(id){
        const conn={peer:id,open:false,handlers:{},on(n,cb){
          this.handlers[n]=cb;
          // The host becomes reachable after the first rejected signaling offer.
          if(n==='open' && window.__peers.length>=2)
            setTimeout(()=>{this.open=true;cb();},0);
        },send(){},close(){this.open=false;}};
        window.__connections.push(conn);return conn;
      };
    });
    await page.locator('#roomInput').evaluate(input=>{input.value='ABCDEFGH';input.dispatchEvent(new Event('input',{bubbles:true}));});
    await page.waitForFunction(()=>window.__peers.length===1);
    await page.evaluate(()=>window.__peers[0].handlers.error({type:'peer-unavailable'}));
    // Missing-host signals often arrive immediately. They must not terminate
    // the invited guest's attempt or incorrectly report an invalid link.
    await page.waitForFunction(()=>window.__peers.length>=2,null,{timeout:3500});
    assert.equal(await page.locator('#retryJoin').evaluate(el=>el.hidden),true);
    assert.equal(await page.locator('#joinSection').isVisible(),false);
    assert.equal(await page.locator('#roomInput').inputValue(),'ABCDEFGH');
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden,null,{timeout:3500});
    assert.equal(await page.locator('#connectionText').textContent(),'Watching with host');
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('PASS immediate host-not-found retries without losing invitation and joins');
  }
  // A connected guest can choose an identically named, content-verified movie.
  // A negative check must not replace or interrupt incoming streaming media.
  {
    const directory=mkdtempSync(join(tmpdir(),'marmalade-sync-'));
    let fixture;
    try {
      const filename=join(directory,'movie.webm');
      execFileSync('ffmpeg',['-hide_banner','-loglevel','error',
        '-f','lavfi','-i','color=c=black:s=64x64:r=5','-t','2',
        '-an','-c:v','libvpx','-pix_fmt','yuv420p',
        '-deadline','realtime','-cpu-used','5','-crf','42','-b:v','0','-y',filename],
        {timeout:20000});
      fixture=readFileSync(filename);
    } finally {rmSync(directory,{recursive:true,force:true});}
    function sampledFingerprint(bytes) {
      const chunkSize=Math.min(65536,bytes.length);
      const samples=bytes.length<=chunkSize?1:16;
      const input=Buffer.alloc(16+chunkSize*samples);
      input.writeDoubleBE(bytes.length,0);
      input.writeUInt32BE(chunkSize,8);
      input.writeUInt32BE(samples,12);
      for(let i=0;i<samples;i++){
        const offset=samples===1?0:Math.floor((bytes.length-chunkSize)*i/(samples-1));
        bytes.copy(input,16+i*chunkSize,offset,offset+chunkSize);
      }
      return bytes.length+'-'+createHash('sha256').update(input).digest('hex');
    }
    const {page,errors}=await launchRoomPage('/?room=ABCDEFGH');
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden,null,{timeout:6000});
    assert.equal(await page.locator('#localCopyPanel').isVisible(),false,'Local video picker opens on demand');
    assert.equal(await page.locator('#localCopyButton').isDisabled(),false,'Connected guests can open the Local Video picker');
    assert.equal(await page.locator('#settingsPanel #localCopyPanel').count(),0,'No hidden duplicate controls');
    await page.evaluate(fp=>{
      const conn=window.__connections[0];
      conn.callbacks.data({type:'state',mediaKind:'file',name:'movie.webm',
        fingerprint:fp,revision:0,playing:false,time:0,duration:2,sourceWidth:64,
        sourceHeight:64,live:true});
    },sampledFingerprint(fixture));
    await page.waitForFunction(()=>!document.querySelector('#localCopyButton').disabled);
    // Exact byte-for-byte fingerprint wins over filename changes; a verified
    // local copy must stay synchronized even when someone renamed the file.
    await page.locator('#localCopyInput').setInputFiles({name:'wrong-name.webm',
      mimeType:'video/webm',buffer:fixture});
    await page.waitForFunction(()=>window.MarmaladeAddonBridge.state.localVerified &&
      document.querySelector('#localCopyStatus').textContent.includes('Exact file fingerprint'),
      null,{timeout:8000});
    const verifiedUrl=await page.locator('#player').getAttribute('src');
    assert(verifiedUrl?.startsWith('blob:'),
      'Same-content local movie is allowed even if renamed');
    await page.locator('#localCopyInput').setInputFiles({name:'movie.webm',
      mimeType:'video/webm',buffer:Buffer.from('definitely not the same movie')});
    await page.waitForFunction(()=>document.querySelector('#localCopyStatus').textContent.includes('Local Video Rejected'),
      null,{timeout:8000});
    assert.equal(await page.locator('#player').getAttribute('src'),verifiedUrl,
      'Invalid content must never replace verified local playback');
    await page.locator('#localCopyInput').setInputFiles({name:'movie.webm',
      mimeType:'video/webm',buffer:fixture});
    await page.waitForFunction(()=>window.MarmaladeAddonBridge.state.localVerified &&
      document.querySelector('#localCopyStatus').textContent.includes('Exact file fingerprint') &&
      document.querySelector('#player').getAttribute('src')!==null,
      null,{timeout:8000});
    console.log('LOCAL SYNC TRACE',await page.locator('#localCopyStatus').textContent(),
      'video src:',await page.locator('#player').getAttribute('src'),'browserErrors:',errors);
    assert((await page.locator('#player').getAttribute('src')).startsWith('blob:'),
      'Matching playable local file must remain active');
    assert.equal(await page.locator('#localCopyButton').isDisabled(),false,
      'Local mode button remains enabled so user can change file or hold to disable');
    const confirmations=await page.evaluate(()=>window.__connections[0].sent.filter(
      x=>x.type==='local-verified'&&x.verified===true));
    assert(confirmations.length>=2,'Host must learn that verified local playback is active');
    assert.deepEqual(errors,[],'Local-copy verification must not throw browser errors');
    await page.close();
    console.log('PASS guest same-name/size/fingerprint/decoding checks and streaming fallback');
  }
  {
    const {page,errors}=await launchRoomPage('/?room=ABCDEFGH');
    await page.waitForFunction(()=>!document.querySelector('#joinActive').hidden);
    assert.equal(await page.locator('#joinedCode').textContent(),'ABCDEFGH');
    assert.deepEqual(errors,[],'Opening invite URL must join cleanly');
    await page.close();
    console.log('PASS invitation link auto-join');
  }
} finally {
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
