const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const html=fs.readFileSync('index.html','utf8');
const start=html.indexOf('window.MarmaladeDockPlayerPanel=panel=>{');
const end=html.indexOf('  function placeSettingsPalette()',start);
assert.ok(start>=0&&end>start,'Shared popup placement policy exists');
const policy=html.slice(start,end);
function fixture(width,height,mode='normal',hasDock=true){
 const classes=(...values)=>{const set=new Set(values);return {contains:x=>set.has(x),add:x=>set.add(x),remove:(...names)=>names.forEach(n=>set.delete(n))}};
 const stage={classList:classes(...(['fullscreen-fallback','floating-player','pip-interactive'].includes(mode)?[mode]:[]))};
 const body={classList:classes(...(['theater-open','native-pip-active','floating-overlay-active'].includes(mode)?[mode]:[]))};
 const document={body,fullscreenElement:mode==='fullscreen'?stage:null,webkitFullscreenElement:mode==='webkit-fullscreen'?stage:null};
 const window={innerWidth:width,innerHeight:height,matchMedia:q=>{assert.equal(q,'(max-width: 650px)');return {matches:window.innerWidth<=650}}};
 const dock={append(p){p.parentElement=this}};
 const floating={};
 const panel={parentElement:floating,classList:classes('subtitle-mobile-below'),style:{removed:[],removeProperty(k){this.removed.push(k)}}};
 vm.runInNewContext(policy,{window,document,el:{stage},$:id=>id==='playerPanelDock'&&hasDock?dock:null});
 return {window,dock,panel,run:()=>window.MarmaladeDockPlayerPanel(panel)};
}
test('mobile and narrow panes dock independently of aspect ratio',()=>{
 for(const [w,h] of [[320,640],[390,844],[650,900],[650,400],[500,300]]){
  const f=fixture(w,h);assert.equal(f.run(),true);assert.equal(f.panel.parentElement,f.dock);assert.ok(f.panel.classList.contains('player-docked'));assert.ok(!f.panel.classList.contains('subtitle-mobile-below'));
 }
});
test('desktop and wide portrait windows float',()=>{
 for(const [w,h] of [[651,1000],[768,1024],[900,1600],[1080,1920],[1366,768],[1920,1080],[844,390]]){
  const f=fixture(w,h);assert.equal(f.run(),false);assert.ok(!f.panel.classList.contains('player-docked'));
 }
});
test('resizing across the threshold clears and restores docking state',()=>{
 const f=fixture(390,844);assert.equal(f.run(),true);f.window.innerWidth=900;assert.equal(f.run(),false);assert.ok(!f.panel.classList.contains('player-docked'));f.window.innerWidth=650;assert.equal(f.run(),true);assert.ok(f.panel.classList.contains('player-docked'));
});
test('fullscreen and picture-in-picture remain floating even at mobile widths',()=>{
 for(const mode of ['fullscreen','webkit-fullscreen','theater-open','native-pip-active','floating-overlay-active','fullscreen-fallback','floating-player','pip-interactive']){
  const f=fixture(390,844,mode);assert.equal(f.run(),false,mode);assert.ok(!f.panel.classList.contains('player-docked'));
 }
});
test('missing dock safely falls back to floating',()=>assert.equal(fixture(390,844,'normal',false).run(),false));
