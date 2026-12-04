import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const urls=[
  'https://marcusdhaynes.github.io/MarmaladePlayer/',
  'https://marcusdhaynes.github.io/marmaladeplayer/',
  'https://marmaladeum.com/'
];
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
const failures=[];
try{
  for(const url of urls){
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    const errors=[];
    try {
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('console',m=>{if(m.type()==='error')errors.push('console: '+m.text());});
    page.on('response',r=>{if(/watch-sync-subtitles|subtitle-search|\/index.html/.test(r.url()))
      console.log('RESOURCE',r.status(),r.url());});
    const response=await page.goto(url,{waitUntil:'domcontentloaded',timeout:30000});
    console.log('NAV',url,{status:response?.status(),landed:page.url(),title:await page.title()});
    // GitHub project Pages uses the repository's canonical case-sensitive
    // /MarmaladePlayer/ path. Preserve the old lowercase probe as an
    // explicit routing observation, not a required distribution destination.
    // A 404 is the only accepted negative response, not a timeout or 5xx.
    if(url==='https://marcusdhaynes.github.io/marmaladeplayer/' && response?.status()===404){
      assert.equal(new URL(page.url()).pathname,'/marmaladeplayer/');
      assert.equal(await page.locator('#dropZone').count(),0,'Unexpected player on missing path');
      console.log('LOWERCASE ROUTING PROBE: HTTP 404; canonical Pages and production must independently pass');
      continue;
    }
    assert(response?.ok(),'Navigation did not return success: HTTP '+response?.status());
    await page.waitForFunction(()=>!!window.MarmaladeAddonBridge&&!!window.MarmaladeSubtitleFinder&&!!window.MarmaladeSubtitleClock,{},{timeout:15000});
    const initial=await page.evaluate(()=>({
      stage:!!document.getElementById('dropZone'),buttons:document.querySelectorAll('#subtitlesBtn').length,
      studio:!!document.querySelector('.subtitle-studio'),search:!!document.getElementById('subFindTab'),
      appearance:!!document.getElementById('subStyleTab'),
      addonBridge:!!window.MarmaladeAddonBridge,
      subtitleFinder:!!window.MarmaladeSubtitleFinder,
      subtitleClock:!!window.MarmaladeSubtitleClock,
      sw:navigator.serviceWorker?.controller?.scriptURL
    }));
    console.log('INITIAL',url,JSON.stringify(initial));
    assert(initial.stage&&initial.buttons===1&&initial.studio&&initial.search&&initial.appearance,'Missing live subtitle controls: '+JSON.stringify(initial));
    if(initial.buttons){
      // The theater toolbar is intentionally not interactive until media exists.
      // Expose it exactly like the existing functional browser smoke test.
      await page.locator('#dropZone').evaluate(stage=>{
        stage.classList.add('has-video','controls-visible');
      });
      const button=page.locator('#subtitlesBtn');
      console.log('TRIGGER',url,JSON.stringify(await button.evaluate(el=>{
        const r=el.getBoundingClientRect();return {
          visible:getComputedStyle(el).visibility,
          pointerEvents:getComputedStyle(el).pointerEvents,
          rect:r.toJSON(),hit:document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.id
        };
      })));
      await button.click();
      await page.waitForFunction(()=>{const p=document.querySelector('#subtitlePanel');return p&&!p.hidden&&getComputedStyle(p).display!=='none';},null,{timeout:5000});
      console.log('CLICK',url,JSON.stringify(await page.evaluate(()=>{
        const panel=document.querySelector('#subtitlePanel');
        return {hidden:panel.hidden,text:panel.innerText.slice(0,800),
          rect:JSON.stringify(panel.getBoundingClientRect().toJSON()),
          cssDisplay:getComputedStyle(panel).display,
          tabs:[...panel.querySelectorAll('[role=tab]')].map(el=>el.textContent)};
      })));
    }
    if(initial.buttons){
      await page.locator('#subStyleTab').click();
      await page.waitForFunction(()=>{const v=document.querySelector('#subStyleView');return v&&v.offsetParent!==null&&document.querySelectorAll('[data-sub-position]').length>0;},null,{timeout:5000});
      console.log('STYLE VISIBLE',url,JSON.stringify(await page.evaluate(()=>({
        styleVisible:!!document.querySelector('#subStyleView')?.offsetParent,
        positionCount:document.querySelectorAll('[data-sub-position]').length
      }))));
    }
    console.log('ERRORS',url,JSON.stringify(errors).slice(0,1500));
    console.log('PASS live subtitle panel and appearance controls',url);
    } catch(error){failures.push(url+': '+error.message);console.log('LIVE DIAGNOSTIC FAILED',url,error.message);}
    finally{await page.close();}
  }
}finally{await browser.close();}
assert.equal(failures.length,0,failures.join('\n'));
