// Live external PeerJS Cloud smoke: verifies that a host ID really becomes
// discoverable to an independent browser, with no locally mocked signaling.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
try{
  const host=await browser.newPage(),guest=await browser.newPage();
  const errors=[];
  for(const page of [host,guest])page.on('pageerror',e=>errors.push(String(e)));
  const url='https://marcusdhaynes.github.io/MarmaladePlayer/';
  await Promise.all([host.goto(url,{waitUntil:'domcontentloaded'}),guest.goto(url,{waitUntil:'domcontentloaded'})]);
  await Promise.all([host.waitForFunction(()=>typeof Peer==='function',{timeout:25000}),guest.waitForFunction(()=>typeof Peer==='function',{timeout:25000})]);
  const room='marmalade-ci'+Date.now().toString(36);
  await host.evaluate(id=>{
    window.__cloud={id,connected:false};
    const p=new Peer(id,{debug:0});
    window.__cloudPeer=p;
    p.on('open',()=>window.__cloud.ready=true);
    p.on('error',e=>window.__cloud.error=e.type||e.message);
    p.on('connection',c=>{
      c.on('open',()=>{window.__cloud.connected=true;c.send({type:'hello'});});
    });
  },room);
  await host.waitForFunction(()=>window.__cloud.ready||window.__cloud.error,null,{timeout:25000});
  const hs=await host.evaluate(()=>window.__cloud);
  assert.equal(hs.error,undefined,'host failed cloud registration '+JSON.stringify(hs));
  await guest.evaluate(id=>{
    window.__guest={id,open:false};
    const p=new Peer({debug:0});
    window.__guestPeer=p;
    p.on('open',()=>{
      const c=p.connect(id,{reliable:true});
      c.on('open',()=>window.__guest.open=true);
      c.on('data',x=>{if(x.type==='hello')window.__guest.received=true;});
      c.on('error',e=>window.__guest.error=e.message);
    });
    p.on('error',e=>window.__guest.error=e.type||e.message);
  },room);
  await guest.waitForFunction(()=>window.__guest.received||window.__guest.error,null,{timeout:30000});
  const gs=await guest.evaluate(()=>window.__guest);
  assert.equal(gs.received,true,'Guest failed to discover cloud-host '+JSON.stringify(gs));
  assert.deepEqual(errors,[]);
  console.log('PASS live PeerJS cloud host registration and external guest discovery',room);
  // Now test MarmaladePlayer's production room registration and invitation
  // handling rather than merely proving the PeerJS server itself works.
  const appHost=await browser.newPage(),appGuest=await browser.newPage();
  for(const page of [appHost,appGuest])page.on('pageerror',e=>errors.push(String(e)));
  await appHost.goto(url,{waitUntil:'load'});
  await appHost.waitForFunction(()=>typeof Peer==='function');
  await appHost.locator('#createRoom').evaluate(button=>button.click());
  await appHost.waitForFunction(()=>!document.querySelector('#hostActive').hidden &&
    document.querySelector('#connectionText').textContent==='Room is ready',null,{timeout:25000});
  const invite=await appHost.locator('#inviteLink').inputValue();
  assert.match(invite,/\\?room=(?:[A-Z2-9]{8}|[A-Z2-9]{12})$/);
  await appGuest.goto(invite,{waitUntil:'load'});
  await appGuest.waitForFunction(()=>document.querySelector('#connectionText').textContent==='Watching with host',
    null,{timeout:30000});
  assert.equal(await appGuest.locator('#joinActive').evaluate(e=>!e.hidden),true);
  console.log('PASS live MarmaladePlayer app-host registration and guest invitation',invite);
  await Promise.all([appHost.close(),appGuest.close()]);
  // The actual public domain and Pages must use the same signaling namespace.
  // Exercise each direction rather than assuming a successful Pages-only test
  // means production invitations work on different installed versions.
  const production='https://marmaladeum.com/';
  for(const [hostUrl,guestUrl,forceRelay] of [[production,url,false],[url,production,false],[production,production,false],[production,production,true]]){
    const h=await browser.newPage(),g=await browser.newPage();
    try{
      if(forceRelay)await g.addInitScript(()=>sessionStorage.setItem('marmalade:turn-force-relay','true'));
      await h.goto(hostUrl,{waitUntil:'domcontentloaded'});
      await h.waitForFunction(()=>typeof Peer==='function',null,{timeout:25000});
      await h.locator('#createRoom').evaluate(b=>b.click());
      await h.waitForFunction(()=>window.MarmaladeAddonBridge?.state.peer?.open,null,{timeout:45000});
      const invite=await h.locator('#inviteLink').inputValue();
      const code=new URL(invite).searchParams.get('room');
      assert(code,'Host must publish a registered room code');
      const destination=new URL(guestUrl);destination.searchParams.set('room',code);
      await g.goto(destination.href,{waitUntil:'domcontentloaded'});
      await g.waitForFunction(()=>window.MarmaladeAddonBridge?.state.guestConn?.open,null,{timeout:60000});
      assert.equal(await g.evaluate(()=>window.MarmaladeAddonBridge.state.code),code);
      // TURN can report the guest channel open a moment before the host's
      // connection callback. Wait for that callback instead of sampling once.
      await h.waitForFunction(()=>[...window.MarmaladeAddonBridge.state.connections.values()].some(e=>e.conn.open),null,{timeout:10000});
      if(forceRelay){
        const route=await g.evaluate(async()=>{
          const pc=window.MarmaladeAddonBridge.state.guestConn.peerConnection,stats=await pc.getStats();
          const transport=[...stats.values()].find(x=>x.type==='transport'&&x.selectedCandidatePairId);
          const pair=stats.get(transport?.selectedCandidatePairId)||[...stats.values()].find(x=>x.type==='candidate-pair'&&x.nominated&&x.state==='succeeded');
          return {local:stats.get(pair?.localCandidateId)?.candidateType,remote:stats.get(pair?.remoteCandidateId)?.candidateType};
        });
        assert.equal(route.local,'relay','Forced relay must actually negotiate a TURN candidate');
        console.log('PASS actual public TURN relay handshake',JSON.stringify(route));
      }else console.log('PASS cross-origin actual room handshake',hostUrl,guestUrl);
    }finally{await Promise.all([h.close(),g.close()]);}
  }
}finally{await browser.close();}
