import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {resolve,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';

const root=resolve(fileURLToPath(new URL('../',import.meta.url)));
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml'};
const server=createServer((req,res)=>{
  const name=decodeURIComponent(new URL(req.url,'http://localhost').pathname.slice(1)||'index.html');
  const file=resolve(root,name);
  if(file!==root&&!file.startsWith(root+sep)){res.writeHead(403);res.end();return;}
  try{const data=readFileSync(file);res.writeHead(200,{'content-type':mime[extname(file)]||'application/octet-stream'});res.end(data);}catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
  const page=await browser.newPage({viewport:{width:1337,height:733}});
  const errors=[];
  page.on('pageerror',error=>errors.push(String(error)));
  await page.route('**/peerjs@*/**',route=>route.fulfill({
    status:200,contentType:'application/javascript',body:'window.Peer=class {on(){} destroy(){}};'
  }));
  const url='http://127.0.0.1:'+server.address().port+'/';
  await page.goto(url,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(()=>Boolean(window.MarmaladeGames&&window.MarmaladeMediaLibrary?.ready));
  await page.evaluate(()=>window.MarmaladeMediaLibrary.ready);
  // Use realistic persisted catalog records, not mocks of getGameLibraries:
  // reproduce zero-video and extension-only libraries being silently omitted.
  await page.evaluate(async()=>{
    const request=indexedDB.open('marmalade:local-library:v1',1);
    const db=await new Promise((resolve,reject)=>{
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    const tx=db.transaction('libraries','readwrite');
    const store=tx.objectStore('libraries');
    const records=[
      {id:'test-empty',name:'Empty Library',kind:'movie',
        folders:[],items:[],hiddenIds:[]},
      {id:'extlib:test',name:'Extension Vault',kind:'movie',
        folders:[{id:'ext-folder',name:'Ext Folder',source:'extension',handle:null}],
        items:[{id:'ext-video',folderId:'ext-folder',title:'Extension Video',
          name:'ext.mp4',path:'ext.mp4'},
          ...Array.from({length:37},(_,i)=>({id:'ext-'+i,folderId:'ext-folder',
            title:'Video '+i,name:'video-'+i+'.mp4',path:'video-'+i+'.mp4'}))],
        hiddenIds:[]},
      {id:'addon:test',name:'Minternet Movies',kind:'movie',
        folders:[{id:'native-folder',name:'Native Videos',source:'native',handle:null}],
        items:[{id:'native-video',folderId:'native-folder',title:'Native Video',
          name:'native.mp4',path:'native.mp4',
          url:'http://127.0.0.1:18761/video/native-video'}],hiddenIds:[]}
    ];
    for(const item of records)store.put(item);
    await new Promise((resolve,reject)=>{
      tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
      tx.onabort=()=>reject(tx.error||Error('Transaction aborted'));
    });
    db.close();
  });
  await page.reload({waitUntil:'domcontentloaded'});
  await page.evaluate(()=>window.MarmaladeMediaLibrary.ready);
  const list=await page.evaluate(()=>window.MarmaladeMediaLibrary.getGameLibraries());
  const byId=new Map(list.map(row=>[row.id,row]));
  assert(byId.has('test-empty'),'Empty Library must appear in game catalog');
  assert(byId.has('extlib:test'),'Extension-only library must appear in game catalog');
  assert(byId.has('addon:test'),'Native library must appear in game catalog');
  assert.equal(byId.get('test-empty').count,0);
  assert.equal(byId.get('extlib:test').count,38);
  assert.equal(byId.get('extlib:test').playableCount,0);
  assert.equal(byId.get('addon:test').playableCount,0,
    'Minternet-only loopback URLs are not playable in other browsers');
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsTabVideo').click();
  const libraryGames=page.locator('.settings-group > summary').filter({hasText:'Library & Games'});
  if(!await libraryGames.evaluate(el=>el.parentElement.open))await libraryGames.click();
  await page.locator('#gamesVisibilityToggle').check();
  // Exercise the supported keyboard dismissal; this suite qualifies the
  // library selector, not settings close-button geometry. Keep the separate
  // out-of-viewport close-button defect in the completion register.
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>document.querySelector('#settingsPanel').hidden);
  assert.equal(await page.locator('#settingsBtn').getAttribute('aria-expanded'),'false');
  await page.locator('#onlyFramesLaunch').click();
  const visible=await page.locator('#onlyFramesLibrary option').evaluateAll(options=>
    options.map(option=>({text:option.textContent,id:option.value})));
  assert.equal(visible.length,4,'Every library plus placeholder must be displayed');
  for(const [id,name] of [['test-empty','Empty Library'],
    ['extlib:test','Extension Vault'],['addon:test','Minternet Movies']]){
    assert(visible.some(v=>v.id===id&&v.text.includes(name)),'Missing library '+name);
  }
  // Actual native dialog must paint ABOVE the player controls as one top layer.
  const modal=await page.locator('#onlyFramesDialog').evaluate(el=>{
    const left=document.elementFromPoint(14,Math.round(innerHeight*.5));
    const box=el.getBoundingClientRect();
    return {open:el.open,portaled:el.parentElement===document.body,
      viewport:Math.abs(box.width-innerWidth)<2,
      hit:left===el};
  });
  assert(modal.open&&modal.portaled&&modal.viewport&&modal.hit,
    'Top-layer dialog must intercept player controls, not be painted beneath them: '+
    JSON.stringify(modal));
  const groups=await page.locator('#onlyFramesMode').evaluate(el=>
    [...el.querySelectorAll('.games-mode-pill')].map(group=>
      [...group.querySelectorAll('button')].map(button=>button.getBoundingClientRect().width)));
  assert.equal(groups.length,2,'Video and Timestamp must have separate split pills');
  assert(groups.every(halves=>halves.length===2&&Math.abs(halves[0]-halves[1])<1),
    'Each Random/Choice split-pill must have equal-width halves');
  await page.locator('#onlyFramesModeChoice').click();
  assert.equal(await page.locator('#onlyFramesModeChoice').getAttribute('aria-pressed'),'true');
  await page.locator('#onlyFramesLibrary').selectOption('test-empty');
  assert.equal(await page.locator('#onlyFramesAction').isEnabled(),true,
    'An empty library must offer Choose & Play, not trap the user');
  assert.equal(await page.locator('#onlyFramesFileActions').isVisible(),true);
  assert.match(await page.locator('#onlyFramesHint').textContent(),/no videos yet/i);
  await page.locator('#onlyFramesLibrary').selectOption('extlib:test');
  assert.equal(await page.locator('#onlyFramesAction').isEnabled(),true);
  assert.equal(await page.locator('#onlyFramesAction').textContent(),'Choose & Play');
  assert.equal(await page.locator('#onlyFramesChooseVideos').isVisible(),true);
  assert.equal(await page.locator('#onlyFramesConnectLibrary').isVisible(),true);
  // The native directory API may be blocked (system files) or absent.
  // A normal FileList must work without ever calling that API.
  await page.evaluate(()=>{
    window.__nativePickerCalls=0;window.__playedLocalName='';
    window.showDirectoryPicker=async()=>{
      window.__nativePickerCalls++;throw new DOMException('Contains system files','AbortError');
    };
    delete window.MinternetMediaLibrary;
    delete window.MarmaladeNativeLibrary;
    const bridge=window.MarmaladeAddonBridge;
    bridge.state.role='host';
    bridge.chooseVideo=file=>{window.__playedLocalName=file.name;return true;};
  });
  const chooserPromise=page.waitForEvent('filechooser');
  await page.locator('#onlyFramesChooseVideos').click();
  const chooser=await chooserPromise;
  await chooser.setFiles([
    {name:'ext.mp4',mimeType:'video/mp4',buffer:Buffer.from('fake-video-bytes')},
    {name:'second.mkv',mimeType:'video/x-matroska',buffer:Buffer.from('fake-video-bytes')},
    ...Array.from({length:36},(_,i)=>({name:'video-'+i+'.mp4',
      mimeType:'video/mp4',buffer:Buffer.from('fake-video-bytes')}))
  ]);
  await page.waitForFunction(()=>{
    const local=window.MarmaladeMediaLibrary.getGameLibraries()
      .find(lib=>lib.name.includes('Browser Library'));
    return local?.playableCount===38;
  }).catch(async error=>{console.error('IMPORT FAILURE',await page.evaluate(()=>({libraries:window.MarmaladeMediaLibrary.getGameLibraries(),hint:document.querySelector('#onlyFramesHint')?.textContent,status:document.querySelector('#mlStatus')?.textContent})));throw error;});
  const localId=await page.evaluate(()=>{
    return window.MarmaladeMediaLibrary.getGameLibraries()
      .find(lib=>lib.name.includes('Browser Library'))?.id;
  });
  assert(localId&&localId!=='extlib:test',
    'Migrating extension-only metadata must create an independent local library');
  await page.waitForFunction(id=>document.querySelector('#onlyFramesLibrary').value===id,localId);
  assert.equal(await page.locator('#onlyFramesLibrary').inputValue(),localId);
  assert.equal(await page.evaluate(()=>window.__nativePickerCalls),0,
    'The browser-independent file flow must never invoke a blocked directory picker');
  await page.evaluate(async id=>{
    const entry=window.MarmaladeMediaLibrary.getGameVideos(id)
      .find(video=>video.name==='ext.mp4');
    await window.MarmaladeMediaLibrary.playGameVideo(id,entry.id);
  },localId);
  assert.equal(await page.evaluate(()=>window.__playedLocalName),'ext.mp4',
    'Local File object must open directly in Marmaladeum, not the extension');
  // Re-adding the same video selection should refresh its live File objects,
  // not create duplicates or another disconnected folder.
  for(let round=0;round<10;round++){
    const snap=await page.evaluate(async id=>{
      const files=[new File(['v'+Date.now()],'ext.mp4',{type:'video/mp4'}),
        new File(['other'],'second.mkv',{type:'video/x-matroska'}),
        ...Array.from({length:36},(_,i)=>
          new File(['data'],'video-'+i+'.mp4',{type:'video/mp4'}))];
      return window.MarmaladeMediaLibrary.importGameFiles(id,files);
    },localId);
    assert.equal(snap.connected,true,'Local import round '+round);
    assert.equal(snap.playableCount,38,'No duplicates on import round '+round);
    assert.equal(snap.libraryId,localId,
      'Local reimport must retain its independent ID on round '+round);
  }
  assert.equal(await page.evaluate(()=>window.__nativePickerCalls),0,
    'Ten consecutive local reimports must stay independent of the blocked native picker');
  // Persisted catalog survives a reload; when session File objects cannot,
  // the library is retained for safe re-selection rather than being erased.
  await page.keyboard.press('Escape');
  await page.reload({waitUntil:'domcontentloaded'});
  await page.evaluate(()=>window.MarmaladeMediaLibrary.ready);
  const persisted=await page.evaluate(id=>
    window.MarmaladeMediaLibrary.getGameLibraries().find(lib=>lib.id===id),localId);
  assert.equal(persisted.count,38);
  assert.equal(persisted.playableCount,0,
    'After reloading, never claim cached metadata is an openable File');
  await page.evaluate(async id=>{
    const files=[new File(['restored'],'ext.mp4',{type:'video/mp4'}),
      new File(['restored2'],'second.mkv',{type:'video/x-matroska'})];
    await window.MarmaladeMediaLibrary.importGameFiles(id,files);
    const bridge=window.MarmaladeAddonBridge;
    bridge.state.role='host';
    bridge.chooseVideo=file=>{window.__playedLocalName=file.name;return true;};
    const video=window.MarmaladeMediaLibrary.getGameVideos(id)[0];
    await window.MarmaladeMediaLibrary.playGameVideo(id,video.id);
  },localId);
  assert.equal(await page.evaluate(()=>window.__playedLocalName),'ext.mp4',
    'Reauthorization after reload must reopen a real local File');
  await page.locator('#settingsBtn').click();
  // Exercise the supported keyboard dismissal; this suite qualifies the
  // library selector, not settings close-button geometry. Keep the separate
  // out-of-viewport close-button defect in the completion register.
  await page.keyboard.press('Escape');
  await page.waitForFunction(()=>document.querySelector('#settingsPanel').hidden);
  assert.equal(await page.locator('#settingsBtn').getAttribute('aria-expanded'),'false');
  await page.locator('#onlyFramesLaunch').click();
  await page.locator('#onlyFramesLibrary').selectOption('addon:test');
  assert.equal(await page.locator('#onlyFramesAction').isEnabled(),true,
    'A connected native source can be selected for play');
  await page.evaluate(()=>{
    const lib=window.MarmaladeMediaLibrary;
    const get=lib.getGameLibraries;
    lib.getGameLibraries=()=>[...get(),{id:'new-library',name:'Added While Open',
      count:0,playableCount:0}];
    window.dispatchEvent(new Event('marmalade:media-library-updated'));
  });
  assert.equal(await page.locator('#onlyFramesLibrary option[value="new-library"]').count(),1,
    'Game selector must refresh when Media Library changes');
  assert.equal(await page.locator('#onlyFramesLibrary').inputValue(),'addon:test',
    'Catalog refresh must preserve the current selection');
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#onlyFramesDialog').evaluate(el=>el.open),false);
  assert.equal(await page.evaluate(()=>window.MarmaladeGames.isGameActive()),false);
  assert.deepEqual(errors,[],'No browser errors');
  console.log('PASS 10x browser-only video import, protected-folder bypass, independent catalog, persistence, and direct playback');
}finally{
  await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
