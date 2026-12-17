import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const origin='https://fixture.invalid';
const peerMock=`
class Events {constructor(){this.events=new Map()} on(k,fn){const a=this.events.get(k)||[];a.push(fn);this.events.set(k,a);return this} emit(k,...v){for(const f of this.events.get(k)||[])f(...v)}}
class Conn extends Events{constructor(p,id){super();this.parent=p;this.peer=id;this.open=false} send(d){if(this.open)this.parent.post(this.peer,'data',d)} close(){if(!this.open)return;this.open=false;this.parent.post(this.peer,'close');this.emit('close')}}
class Peer extends Events{constructor(id){super();this.id=id||crypto.randomUUID();this.open=false;this.cs=new Map();this.bc=new BroadcastChannel('sync-fixture');this.bc.onmessage=({data:m})=>{if(m.to!==this.id)return;let c=this.cs.get(m.from);if(m.type==='connect'){c=new Conn(this,m.from);this.cs.set(m.from,c);this.emit('connection',c);c.open=true;this.post(m.from,'ack');c.emit('open')}else if(m.type==='ack'&&c){c.open=true;c.emit('open')}else if(m.type==='data'&&c?.open)c.emit('data',m.data);else if(m.type==='close'&&c?.open){c.open=false;c.emit('close')}};setTimeout(()=>{this.open=true;this.emit('open',this.id)},10)}post(to,type,data){this.bc.postMessage({to,from:this.id,type,data})}connect(id){const c=new Conn(this,id);this.cs.set(id,c);setTimeout(()=>this.post(id,'connect'),0);return c}destroy(){for(const c of this.cs.values())c.close();this.open=false;this.bc.close()}}
window.Peer=Peer;`;
function wav(seconds=180){const samples=seconds*8000,b=Buffer.alloc(44+samples*2);b.write('RIFF');b.writeUInt32LE(b.length-8,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(8000,24);b.writeUInt32LE(16000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(samples*2,40);return b;}
const media=wav();
const browser=await chromium.launch({headless:true,args:['--autoplay-policy=no-user-gesture-required']});
try{
 const ctx=await browser.newContext();
 await ctx.route('**/*',async route=>{const u=new URL(route.request().url());if(u.hostname==='cdn.jsdelivr.net')return route.fulfill({contentType:'text/javascript',body:peerMock});if(u.origin!==origin)return route.abort();const p=u.pathname.slice(1);if(p==='fixture.wav'){const range=route.request().headers().range?.match(/bytes=(\d+)-(\d*)/);if(range){const a=Number(range[1]),b=range[2]?Math.min(Number(range[2]),media.length-1):media.length-1;return route.fulfill({status:206,headers:{'Content-Type':'audio/wav','Accept-Ranges':'bytes','Content-Range':'bytes '+a+'-'+b+'/'+media.length},body:media.subarray(a,b+1)});}return route.fulfill({contentType:'audio/wav',headers:{'Accept-Ranges':'bytes'},body:media});}if(!['sync-party.html','sync-party.css','sync-party.js','sync-party-core.mjs','favicon.svg'].includes(p))return route.abort();return route.fulfill({contentType:p.endsWith('.html')?'text/html':p.endsWith('.css')?'text/css':p.endsWith('.svg')?'image/svg+xml':'text/javascript',body:await readFile(p)});});
 const host=await ctx.newPage(),guest=await ctx.newPage(),errors=[];for(const page of [host,guest])page.on('pageerror',e=>errors.push(e.message));
 await host.goto(origin+'/sync-party.html');await host.locator('#source').fill(origin+'/fixture.wav');await host.locator('#nick').fill('Host Test');await host.locator('#host').click();await host.locator('#status').filter({hasText:'Hosting'}).waitFor();
 await host.evaluate(()=>{window.prompt=(_text,value)=>{window.fixtureInvite=value;return value};Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async v=>{window.fixtureInvite=v;}}});});
 await host.locator('#invite').click();await host.waitForFunction(()=>window.fixtureInvite);
 const invite=await host.evaluate(()=>window.fixtureInvite);assert.match(invite,/mp-sync-[a-f0-9]{32}/);
 await guest.goto(origin+'/sync-party.html'+new URL(invite).hash);await guest.locator('#nick').fill('Guest Test');await guest.locator('#join').click();await guest.locator('#status').filter({hasText:'Connected'}).waitFor();
 for(const page of [host,guest])await page.waitForFunction(()=>document.querySelector('#player video')?.readyState>=1);
 assert.equal(await guest.locator('#play').isDisabled(),true);
 await host.locator('#play').click();await guest.waitForFunction(()=>!document.querySelector('#player video').paused);
 await host.locator('#pause').click();await guest.waitForFunction(()=>document.querySelector('#player video').paused);
 await host.locator('#roomLock').uncheck();await guest.waitForFunction(()=>!document.getElementById('seek').disabled);
 // Twenty actual browser-media interactions; signaling is deterministic fixture, not production PeerJS.
 for(let i=0;i<20;i++){const page=i%2?guest:host,target=5+i*5;await page.locator('#seconds').fill(String(target));await page.locator('#seek').click();for(const p of [host,guest])await p.waitForFunction(t=>Math.abs(document.querySelector('#player video').currentTime-t)<.5,target,{timeout:10000});console.log('browser iteration '+(i+1)+' synchronized at '+target+'s');}
 await guest.locator('#message').fill('hello from guest');await guest.locator('#chat button').click();await host.locator('#messages').getByText('Guest Test: hello from guest').waitFor();
 await host.locator('#reactions button').first().click();await guest.locator('#messages').getByText('Host Test: 👍').waitFor();
 await host.locator('#roomLock').check();await guest.waitForFunction(()=>document.getElementById('seek').disabled);
 await host.locator('#leave').click();await guest.locator('#status').filter({hasText:'Host disconnected'}).waitFor();
 assert.deepEqual(errors,[]);console.log('Two-browser fixture, 20 iterations, chat, reaction, lock and leave passed.');
}finally{await browser.close();}
