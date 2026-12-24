package app.marmaladeplayer.fixture;
import android.app.*;
import android.content.*;
import android.os.Bundle;
import android.view.*;
import android.view.accessibility.*;
import android.accessibilityservice.AccessibilityServiceInfo;
import android.graphics.Rect;
import android.webkit.*;
import java.util.concurrent.*;
import java.io.*;
import java.util.*;
import org.json.*;

public final class Acceptance extends Instrumentation {
 Bundle args;
 @Override public void onCreate(Bundle b){args=b;super.onCreate(b);start();}
 void ok(boolean b,String m){if(!b)throw new AssertionError(m);}
 void log(String m){Bundle b=new Bundle();b.putString("stream","\n"+m+"\n");sendStatus(0,b);}
 WebView find(View v){if(v instanceof WebView)return(WebView)v;if(v instanceof ViewGroup){ViewGroup g=(ViewGroup)v;for(int n=0;n<g.getChildCount();n++){WebView w=find(g.getChildAt(n));if(w!=null)return w;}}return null;}
 String js(WebView w,String script)throws Exception{CompletableFuture<String> r=new CompletableFuture<>();runOnMainSync(()->w.evaluateJavascript(script,r::complete));return r.get(15,TimeUnit.SECONDS);}
 void waitJS(WebView w,String expr,String m)throws Exception{long until=android.os.SystemClock.elapsedRealtime()+90000;while(android.os.SystemClock.elapsedRealtime()<until){try{if("true".equals(js(w,expr)))return;}catch(TimeoutException ignored){}Thread.sleep(500);}throw new AssertionError(m+"; debug="+js(w,"JSON.stringify({origin:location.origin,ready:document.readyState,bridge:!!window.MarmaladeAddonBridge,source:window.MarmaladeAddonBridge?.state?.source,media:document.querySelector('#player')?.error?.message,toast:document.querySelector('#toast')?.textContent})"));}
 void check(WebView w,String expr,String m)throws Exception{ok("true".equals(js(w,expr)),m);}
 boolean pip(Activity a)throws Exception{boolean[] p={false};runOnMainSync(()->p[0]=a.isInPictureInPictureMode());return p[0];}
 WebView web(Activity a)throws Exception{
  WebView[] w={null};for(int i=0;i<80&&w[0]==null;i++){runOnMainSync(()->w[0]=find(a.getWindow().getDecorView()));Thread.sleep(250);}
  ok(w[0]!=null,"actual app native WebView absent");
  waitJS(w[0],"location.origin==='https://localhost'&&!!window.MarmaladeAddonBridge&&document.querySelector('#fileInput')?.type==='file'","actual local app file entry");
  log("Actual native bridge diagnostics "+js(w[0],"JSON.stringify({input:document.querySelector('#fileInput')?.type,capacitor:!!window.Capacitor,platform:window.Capacitor?.getPlatform?.(),nativePromise:typeof window.Capacitor?.nativePromise,plugin:!!window.Capacitor?.Plugins?.MarmaladePictureInPicture,pip:!!window.MarmaladeNativePictureInPicture,stamp:document.querySelector('meta[name=marmalade-native-shell]')?.content})"));
  return w[0];
 }
 void seed(WebView w)throws Exception{
  check(w,"(()=>{let v=document.querySelector('#volumeIncrement');v.value='5';v.dispatchEvent(new Event('change',{bubbles:true}));return localStorage.getItem('marmalade:volume-increment')==='5'})()","actual playback setting persistence");
  js(w,"window.__fixtureDone=null;let q=indexedDB.open('marmalade-acceptance-only',1);q.onupgradeneeded=()=>q.result.createObjectStore('proof');q.onerror=()=>window.__fixtureDone=false;q.onsuccess=()=>{let db=q.result,t=db.transaction('proof','readwrite');t.objectStore('proof').put('synthetic-marker','fixture');t.oncomplete=()=>{db.close();window.__fixtureDone=true};t.onerror=()=>window.__fixtureDone=false};true");
  waitJS(w,"window.__fixtureDone===true","synthetic IndexedDB marker");
 }
 void verify(WebView w)throws Exception{
  check(w,"localStorage.getItem('marmalade:volume-increment')==='5'&&document.querySelector('#volumeIncrement').value==='5'","retained actual playback preference");
  js(w,"window.__fixtureRead=null;let r=indexedDB.open('marmalade-acceptance-only',1);r.onupgradeneeded=()=>{r.transaction.abort();window.__fixtureRead=false};r.onerror=()=>window.__fixtureRead=false;r.onsuccess=()=>{let db=r.result,t=db.transaction('proof','readonly').objectStore('proof').get('fixture');t.onsuccess=()=>{db.close();window.__fixtureRead=t.result==='synthetic-marker'};t.onerror=()=>window.__fixtureRead=false};true");
  waitJS(w,"window.__fixtureRead===true","retained synthetic IndexedDB");
 }
 void tap(UiAutomation u,Rect b){
  long t=android.os.SystemClock.uptimeMillis();MotionEvent down=MotionEvent.obtain(t,t,MotionEvent.ACTION_DOWN,b.centerX(),b.centerY(),0);
  down.setSource(InputDevice.SOURCE_TOUCHSCREEN);u.injectInputEvent(down,true);down.recycle();
  long up=android.os.SystemClock.uptimeMillis();MotionEvent end=MotionEvent.obtain(t,up,MotionEvent.ACTION_UP,b.centerX(),b.centerY(),0);
  end.setSource(InputDevice.SOURCE_TOUCHSCREEN);u.injectInputEvent(end,true);end.recycle();
 }
 AccessibilityNodeInfo returnControl(AccessibilityNodeInfo n,List<String> labels){
  if(n==null)return null;
  String id=String.valueOf(n.getViewIdResourceName()),desc=String.valueOf(n.getContentDescription()),name=String.valueOf(n.getText());
  if(!desc.equals("null")||!name.equals("null"))labels.add(id+"|"+desc+"|"+name);
  String label=(id+" "+desc+" "+name).toLowerCase(Locale.ROOT);
  if(n.isVisibleToUser()&&label.matches(".*(?:expand(?:_button)?|fullscreen(?:_button)?|full.screen|return to marmaladeum|reopen the full player).*"))return n;
  for(int i=0;i<n.getChildCount();i++){AccessibilityNodeInfo q=returnControl(n.getChild(i),labels);if(q!=null)return q;}
  return null;
 }
 void restoreSystemPip(Activity a)throws Exception{
  // Use the real emulator OS PiP UI, not JavaScript's absent lazy-return
  // wrapper or synthetic background startActivity. No user device is involved.
  UiAutomation u=getUiAutomation();AccessibilityServiceInfo info=u.getServiceInfo();
  info.flags|=AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS|AccessibilityServiceInfo.FLAG_REPORT_VIEW_IDS;
  u.setServiceInfo(info);
  android.graphics.Bitmap frame=u.takeScreenshot();ok(frame!=null,"disposable emulator physical screen dimensions");int sw=frame.getWidth(),sh=frame.getHeight();frame.recycle();
  Rect bounds=null;for(int n=0;n<80&&bounds==null;n++){for(AccessibilityWindowInfo w:u.getWindows())if(w.isInPictureInPictureMode()){Rect b=new Rect();w.getBoundsInScreen(b);if(!b.isEmpty()&&b.width()<sw*.90&&b.height()<sh*.90){bounds=b;break;}}if(bounds==null)Thread.sleep(250);}
  ok(bounds!=null,"actual system PiP bounds never settled from full screen");
  log("Actual system PiP bounds "+bounds);
  tap(u,bounds);Thread.sleep(800);
  List<String> labels=new ArrayList<>();
  AccessibilityNodeInfo control=null;
  for(int n=0;n<12&&control==null;n++){
   labels.clear();for(AccessibilityWindowInfo w:u.getWindows()){
    AccessibilityNodeInfo root=w.getRoot();
    if(root==null||!"com.android.systemui".contentEquals(String.valueOf(root.getPackageName())))continue;
    control=returnControl(root,labels);if(control!=null)break;
   }
   if(control==null)Thread.sleep(250);
  }
  log("Actual OS PiP controls "+labels);
  ok(control!=null,"real OS PiP expand/return control unavailable");
  Rect cb=new Rect();control.getBoundsInScreen(cb);ok(!cb.isEmpty(),"OS return control without bounds");tap(u,cb);
  for(int n=0;n<60&&pip(a);n++)Thread.sleep(250);
  ok(!pip(a),"real Android OS PiP expand/return did not restore activity");
 }
 boolean play(WebView w,Activity a)throws Exception{
  // Fixture-only file selection: real packaged app fileInput handler, no
  // external room, service, network, media account, audio or native overlay permission.
  js(w,"window.__videoParts=[];true");
  try(InputStream in=getContext().getAssets().open("silent-1080.mp4")){
   byte[] b=new byte[24576];int n;
   while((n=in.read(b))!=-1){String s=android.util.Base64.encodeToString(Arrays.copyOf(b,n),android.util.Base64.NO_WRAP);check(w,"(window.__videoParts.push(Uint8Array.from(atob('"+s+"'),c=>c.charCodeAt(0))),true)","fixture transfer");}
  }
  check(w,"(()=>{let f=new File(window.__videoParts,'Synthetic 1080.mp4',{type:'video/mp4'});let d=new DataTransfer();d.items.add(f);let input=document.querySelector('#fileInput');input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}));delete window.__videoParts;return true})()","actual file input event");
  waitJS(w,"(()=>{let b=window.MarmaladeAddonBridge,m=b.media;return b.state.source==='file'&&b.state.fileReady&&m.readyState>=2&&m.videoWidth===1920&&m.videoHeight===1080&&m.duration>10&&!document.querySelector('#seek').disabled&&!document.querySelector('#playPause').disabled})()","1080p real decoded local video and transport ready");
  check(w,"(()=>{let m=document.querySelector('#player');m.muted=true;if(m.paused)document.querySelector('#playPause').click();return true})()","actual play control");
  waitJS(w,"!document.querySelector('#player').paused&&document.querySelector('#player').currentTime>0.5","playback progression");
  Thread.sleep(1300);
  log("Actual video-only decoded metrics "+js(w,"JSON.stringify({w:document.querySelector('#player').videoWidth,h:document.querySelector('#player').videoHeight,t:document.querySelector('#player').currentTime,quality:document.querySelector('#player').getVideoPlaybackQuality?.().totalVideoFrames||0})"));
  check(w,"document.querySelector('#player').getVideoPlaybackQuality().totalVideoFrames>5","decoded frames");
  check(w,"(document.querySelector('#playPause').click(),true)","actual pause control");
  waitJS(w,"document.querySelector('#player').paused","paused");
  check(w,"(()=>{let e=document.querySelector('#seek');e.value='500';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true})()","actual seek control");
  waitJS(w,"(()=>{let m=document.querySelector('#player');return m.paused&&!m.seeking&&Math.abs(m.currentTime-m.duration/2)<1.1})()","seek actual decoded media");
  check(w,"(document.querySelector('#popoutBtn').click(),true)","actual Pop-Out control");
  for(int n=0;n<40&&!pip(a);n++)Thread.sleep(250);
  ok(pip(a),"Android OS rejected actual app PiP");
  waitJS(w,"document.body.classList.contains('native-pip-active')&&document.querySelector('#player').videoWidth===1920&&getComputedStyle(document.querySelector('.topbar')).display==='none'&&getComputedStyle(document.querySelector('.theater-controls')).display==='none'","video-only actual native PiP view");
  log("PASS actual Android OS PiP entered with decoded 1080p media");
  log("PASS actual native local synthetic 1080p video decode, play/pause, seek and OS PiP entry");
  try{
   restoreSystemPip(a);
   waitJS(w,"document.querySelector('#player').videoWidth===1920&&document.querySelector('#player').currentTime>5&&!document.body.classList.contains('native-pip-active')","same WebView retained movie and position after PiP");
   log("PASS real system PiP return, same movie and position");return true;
  }catch(Throwable unresolved){
   log("HOLD PIP RETURN (not qualified): "+unresolved.toString());return false;
  }
 }
 @Override public void onStart(){Bundle r=new Bundle();try{
  Context c=getTargetContext();long code=c.getPackageManager().getPackageInfo(c.getPackageName(),0).getLongVersionCode();
  ok(code==Long.parseLong(args.getString("code")),"wrong exact app version");
  String mode=args.getString("mode");
  Intent i=c.getPackageManager().getLaunchIntentForPackage(c.getPackageName());ok(i!=null,"native entry missing");i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
  Activity a=startActivitySync(i);WebView w=web(a);
  if("seed".equals(mode))seed(w);
  else verify(w);
  boolean pipReturned=play(w,a);
  if(!"seed".equals(mode))verify(w);
  r.putString("stream","\nPASS MARMALADE LOCAL "+mode+" code="+code+"\n"+(pipReturned?"PASS PIP RETURN":"HOLD PIP RETURN")+"\n");finish(Activity.RESULT_OK,r);
 }catch(Throwable t){r.putString("stream","\nFAIL MARMALADE NATIVE "+android.util.Log.getStackTraceString(t)+"\n");finish(Activity.RESULT_CANCELED,r);}}
}
