import {runInNewContext} from 'node:vm';
import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';const read=p=>readFileSync(p,'utf8'),html=read('index.html'),app=read('internet-sync.js'),bg=read('extension/sync-background.js'),bridge=read('extension/sync-bridge.js');
test('Internet source uses existing room data path, not a separate Peer',()=>{assert.match(html,/function hostStatus\(\) \{\s*if\(state.source==='internet'\)return window.MarmaladeInternet.packet/);assert.match(html,/if\(data.mediaKind==='internet'\)\{window.MarmaladeInternet.receive/);assert.match(app,/void a.createRoom\(\)/);assert.doesNotMatch(app,/new (?:window\.)?Peer\(/);assert.match(app,/api.send\(api.state.guestConn/);});
test('original encoder excluded; local mirror is separate',()=>{assert.match(html,/state.source==='hosted'\|\|state.source==='internet'/);assert.match(html,/function startBroadcast\(\) \{\s*if\(state.source==='internet'\)/);assert.match(app,/v.srcObject=next/);assert.match(app,/stream.getTracks\(\).forEach\(t=>t.stop\(\)\)/);});
test('extension targets normal room, no second room creation',()=>{assert.match(bg,/const home='https:\/\/marmaladeum.com\/'/);assert.match(bg,/pendingSelection:true/);assert.match(bridge,/sync-discover/);assert.match(app,/sync-selected-source/);assert.match(app,/state.guestWelcomeConfirmed/);assert.match(read('sync-party.html'),/url=\.\//);});

test('Minternet local bridge discovers and controls explicitly associated video tab',()=>{assert.match(app,/minternetMarmalade:1/);assert.match(app,/nativeAttached&&window.chrome\?\.webview\?\.postMessage/);assert.match(app,/d.source==='minternet-marmalade'&&d.type==='selected'/);assert.match(app,/Original Minternet tab connected/);});

test('first attachment waits for room acknowledgement before local mirror, with no forced downgrade',()=>{assert.doesNotMatch(bg,/active:false\}\);mirror=false/);assert.match(bg,/if\(!current.pendingSelection\)\{accepted=true/);assert.match(bg,/if\(!accepted\)/);assert.match(app,/if\(!api\)\{if\(!pendingSource/);assert.match(app,/source.url!==new URL\(d.url\).href\)return/);assert.match(bg,/exact\(tab.url\)!==exact\(target.selectedUrl\)/);});

test('native selection starts local video acquisition after room acknowledgement, never forwards SDP to room peers',()=>{const mirror=read('local-mirror.js');assert.match(html,/src="\.\/local-mirror\.js"/);assert.match(app,/nativePost\(\{action:'ack-selection'/);assert.match(app,/startNativeMirror\(selection\)/);assert.match(app,/await decoded\(v\)/);assert.match(mirror,/new RTCPeerConnection\(\{iceServers:\[\]\}\)/);assert.match(mirror,/candidates.length>0/);assert.match(mirror,/if\(video.mediaKeys\)throw/);assert.match(mirror,/capture.call\(video\)/);assert.match(mirror,/m=application/);});

test('native attachment keeps its own control channel and mirror result',()=>{assert.match(app,/nativeAttached&&nativeSelected&&source\?\.url===new URL\(d.url\).href/);assert.match(app,/if\(!p\|\|d.source!==p.expected\)return/);assert.match(app,/if\(autoPhase==='idle'\)note/);assert.match(app,/phase\('playing'\)/);assert.match(app,/tries\+\+>=8/);});

test('native protocol 2 uses string IPC and explicit native acknowledgement before starting capture',()=>{assert.match(app,/JSON.stringify\(message\)/);assert.match(app,/d.type==='selection-ready'/);assert.match(app,/selection.ready=true;startNativeMirror\(selection\)/);assert.match(app,/selection.protocol===1\)\{startNativeMirror/);});


test('official embed variants classify only exact HTTPS provider hosts and preserve privacy-enhanced embeds',()=>{
 const expression=app.slice(app.indexOf('const origin='),app.indexOf('const valid='));
 const parse=runInNewContext(expression+';parse',{URL});
 const id='abcdefghijk';
 for(const url of ['https://youtu.be/'+id,'https://www.youtube.com/watch?v='+id,'https://m.youtube.com/shorts/'+id,'https://youtube.com/live/'+id]){
  assert.equal(parse(url).kind,'youtube');assert.equal(parse(url).url,'https://www.youtube.com/watch?v='+id);
 }
 for(const url of ['https://www.youtube-nocookie.com/embed/'+id,'https://youtube-nocookie.com/embed/'+id]){
  assert.equal(parse(url).kind,'youtube');assert.equal(parse(url).url,'https://www.youtube-nocookie.com/embed/'+id);assert.equal(parse(url).privacyHost,true);
 }
 for(const url of ['https://youtube.com.example.test/watch?v='+id,'https://example.test/watch?v='+id,'https://www.youtube.com:8443/watch?v='+id,'https://www.youtube-nocookie.com/watch?v='+id]){
  assert.equal(parse(url).kind,'external');
 }
 assert.equal(parse('https://licensed.example/movie.ogv').kind,'direct');
 assert.equal(parse('https://licensed.example/movie.webm?token=private'),null);
 assert.equal(parse('https://user:password@licensed.example/movie.mp4'),null);
 assert.equal(parse('http://licensed.example/movie.mp4'),null);
});

test('Vimeo support accepts only public exact numeric provider URLs, not unlisted or lookalike URLs',()=>{
 const expression=app.slice(app.indexOf('const origin='),app.indexOf('const valid='));
 const parse=runInNewContext(expression+';parse',{URL});
 for(const url of ['https://vimeo.com/123456','https://www.vimeo.com/123456/','https://player.vimeo.com/video/123456']){
  assert.equal(parse(url).kind,'vimeo');assert.equal(parse(url).url,'https://vimeo.com/123456');
 }
 for(const url of ['https://vimeo.com/123456/secret','https://player.vimeo.com/video/123456?h=secret','https://vimeo.com.example.test/123456','https://vimeo.com:8443/123456','https://vimeo.com/123456#private']){
  assert.equal(parse(url).kind,'external');
 }
 assert.equal(parse('https://user:password@vimeo.com/123456'),null);
 assert.equal(parse('https://vimeo.com/123456?token=private'),null);
 assert.match(app,/https:\/\/player\.vimeo\.com\/api\/player\.js/);
 assert.match(app,/PrivacyError/);
});

test('Internet video indicator is not a false broadcast and mirrors use the main stop gesture',()=>{
 assert.doesNotMatch(html,/id="internetStopMirror"/);
 assert.doesNotMatch(app,/internetStopMirror|Local video and audio mirror · no movie transmission to guests/);
 assert.match(html,/dataset.internetPlayback=mode/);
 assert.match(html,/el.broadcastToggle.setAttribute\('aria-pressed','false'\)/);
 assert.match(app,/function playbackIndicator\(/);
 assert.match(read('internet-sync.css'),/#dropZone\.internet-active[^{}]*\.theater-controls\{pointer-events:auto!important\}/);
 assert.match(app,/function markStopped\(/);
 assert.match(app,/stoppedSelections.has\(key\)/);
 assert.match(html,/function stopPlaybackToPicker\([\s\S]*?MarmaladeInternet\?\.markStopped\(\)/);
});
