'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..'),APP='https://marmaladeum.com/',NATIVE='https://localhost/',PORTAL='https://marcusdhaynes.github.io/Somniel/somniel-login/account/',API='https://tbrqqjrzknhdnwcpkqro.supabase.co';
const read=(name,shell)=>fs.readFileSync(path.join(root,shell==='native-mobile'?'mobile/www':shell==='native-desktop'?'desktop/web':'',name),'utf8');
const html=native=>`<!doctype html><button id="marmaladeAccount">Account</button><section id="settingsPageParty"></section><button id="settingsBtn"></button><section id="settingsPanel" hidden></section><section id="guestWelcome" hidden></section><script>${native==='native-mobile'?"window.Capacitor={isNativePlatform:()=>true,getPlatform:()=> 'android'};":native==='native-desktop'?'window.__TAURI_INTERNALS__={};':''}window.MarmaladeAddonBridge={state:{},el:{settingsBtn:document.querySelector('#settingsBtn'),settingsPanel:document.querySelector('#settingsPanel')},media:{}};window.MarmaladeSettingsLayout={activate(){}};</script><script type="module" src="/party-friends.js"></script>`;
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.MARMALADE_TEST_CHROMIUM?{executablePath:process.env.MARMALADE_TEST_CHROMIUM,args:['--no-sandbox']}:{channel:'chrome'})});
 try{for(const provider of ['google','custom:telegram','native-mobile','native-desktop']){
  const isNative=provider.startsWith('native-'),home=isNative?NATIVE:APP,context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage(),errors=[];let pendingChallenge,exchange=0,remoteModules=0;
  page.on('pageerror',e=>errors.push(e.message));
  await context.route('**/*',async r=>{const req=r.request(),u=new URL(req.url()),key=u.origin+u.pathname;
   const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,DELETE,OPTIONS'};
   if(key===home)return r.fulfill({headers,contentType:'text/html',body:html(isNative?provider:null)});
   if(u.origin===new URL(home).origin&&['/party-friends.js','/owner-consent.mjs','/somniel-identity.js','/somniel-login-template.js','/account-manager.mjs'].includes(u.pathname))return r.fulfill({headers,contentType:'application/javascript',body:read(u.pathname.slice(1),provider)});
   if(u.pathname==='/Somniel/somniel-login/provider-availability.json')return r.fulfill({headers,json:{schemaVersion:1,disabled:[],enabledCustom:['custom:telegram']}});
   if(u.hostname==='marcusdhaynes.github.io'&&u.pathname.includes('/v1/')&&u.pathname.endsWith('.mjs')){remoteModules++;return r.fulfill({status:503,headers,body:'Offline remote module fixture'});}
   if(key===PORTAL){const params=new URLSearchParams(u.hash.slice(1));/* Fragments are renderer-only; script validates and models the existing relay. */return r.fulfill({headers,contentType:'text/html',body:`<script>const q=new URLSearchParams(location.hash.slice(1));location.replace(${JSON.stringify(APP)}+'?marmalade_oauth='+encodeURIComponent(q.get('nonce'))+'&code=synthetic-provider')</script>`});}
   if(u.origin===API){if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});if(u.pathname==='/auth/v1/settings')return r.fulfill({headers,json:{external:{google:true}}});
    if(u.pathname==='/auth/v1/token'){const data=req.postDataJSON();assert.equal(data.auth_code,'synthetic-provider');assert.equal(createHash('sha256').update(data.code_verifier).digest('base64url'),pendingChallenge);exchange++;return r.fulfill({headers,json:{access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600}});}
    if(u.pathname==='/auth/v1/user')return r.fulfill({headers,json:{id:'00000000-0000-4000-8000-000000000001',email:'synthetic@example.invalid',identities:[]}});
    if(u.pathname==='/rest/v1/somniel_usernames')return r.fulfill({headers,json:[{username:'synthetic'}]});
    if(u.pathname==='/rest/v1/marmalade_profiles')return r.fulfill({headers,json:[{user_id:'00000000-0000-4000-8000-000000000001',handle:null,display_name:'synthetic',discoverable:true,share_activity:false}]});
    return r.fulfill({headers,json:[]});
   }return r.abort();
  });
  try{
   await page.goto(home);await page.locator('#mpLoginMount[data-somniel-panel-version="1.10.1"]').waitFor({state:'attached',timeout:30000});await page.locator('#marmaladeAccount').click();
   assert.equal(await page.locator('#keepSignedIn').isChecked(),false);assert.equal(await page.locator('#keepSignedIn').isDisabled(),true);assert.equal(await page.locator('#connectShellagram').isDisabled(),true);assert.equal(await page.locator('.auth-tabs').isVisible(),false);
   if(isNative){assert.equal(remoteModules,0);assert.equal(await page.locator('#oauth-google').isDisabled(),true);assert.equal(await page.locator('#oauth-telegram').isDisabled(),true);assert.ok(await page.locator('#mpNativeLoginAvailability').isVisible());console.log('PASS actual staged '+provider+' current panel, local complete graph, honest unqualified callback gate');continue;}
   const selector=provider==='google'?'#oauth-google':'#oauth-telegram';await page.waitForFunction(s=>!document.querySelector(s)?.disabled,selector);await page.waitForFunction(()=>!document.querySelector('#oauth-google')?.disabled&&!document.querySelector('#oauth-telegram')?.disabled);
   // Observe only synthetic relay request, including the fragment before navigation.
   await page.exposeBinding('recordRelay',(_,value)=>{const q=new URLSearchParams(new URL(value).hash.slice(1));assert.equal(q.get('provider'),provider);assert.equal(q.get('origin'),new URL(APP).origin);assert.equal(q.get('mode'),'same-tab');assert.match(q.get('nonce')||'',/^[A-Za-z0-9_-]{32}$/);pendingChallenge=q.get('challenge');assert.match(pendingChallenge||'',/^[A-Za-z0-9_-]{43}$/);});
   await context.route(PORTAL+'**',async r=>r.fulfill({contentType:'text/html',body:`<script>(async()=>{const q=new URLSearchParams(location.hash.slice(1));await window.recordRelay(location.href);location.replace(${JSON.stringify(APP)}+'?marmalade_oauth='+encodeURIComponent(q.get('nonce'))+'&code=synthetic-provider')})()</script>`}));
   await page.locator(selector).click();await page.waitForFunction(()=>document.querySelector('#marmaladeAccount')?.dataset.signed==='true',null,{timeout:30000});assert.equal(exchange,1);assert.equal(new URL(page.url()).searchParams.has('code'),false);assert.equal(new URL(page.url()).searchParams.has('marmalade_oauth'),false);assert.deepEqual(errors,[]);console.log('PASS hosted recovery current panel + official relay request and one synthetic PKCE exchange',provider);
  }finally{await context.close();}
 }}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1)});
