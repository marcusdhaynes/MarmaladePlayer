package com.somniel.sur.marmaladeum;

import android.app.*;
import android.content.*;
import android.os.*;
import android.view.*;
import android.webkit.WebView;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.uiautomator.*;
import org.junit.Test;
import static org.junit.Assert.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;

// This class deliberately has no dependency on the new Activity or updater,
// so the same signed test APK can instrument the exact legacy APK first.
public class ExactUpgradeQualification {
  final Instrumentation inst=InstrumentationRegistry.getInstrumentation();
  final Context ctx=inst.getTargetContext();
  Activity activity; WebView view;
  static WebView findView(View v){
    if(v instanceof WebView)return (WebView)v;
    if(v instanceof ViewGroup){ViewGroup g=(ViewGroup)v;for(int i=0;i<g.getChildCount();i++){
      WebView found=findView(g.getChildAt(i));if(found!=null)return found;
    }}return null;
  }
  void open() throws Exception {
    Intent launch=ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
    assertNotNull(launch);launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    activity=inst.startActivitySync(launch);
    for(int i=0;i<80&&view==null;i++){inst.runOnMainSync(()->view=findView(activity.getWindow().getDecorView()));Thread.sleep(250);}
    assertNotNull("Expected actual native WebView",view);
    waitJs("document.readyState === 'complete' && location.origin === 'https://localhost'","true",20000);
  }
  String eval(String code) throws Exception {
    CountDownLatch done=new CountDownLatch(1);AtomicReference<String> out=new AtomicReference<>();
    inst.runOnMainSync(()->view.evaluateJavascript(code,r->{out.set(r);done.countDown();}));
    assertTrue("JavaScript callback timed out",done.await(8,TimeUnit.SECONDS));return out.get();
  }
  void waitJs(String code,String expected,long ms)throws Exception {
    long until=SystemClock.elapsedRealtime()+ms; String actual=null;
    do {actual=eval(code);if(expected.equals(actual))return;Thread.sleep(250);} while(SystemClock.elapsedRealtime()<until);
    fail("JS result expected "+expected+" but got "+actual);
  }
  @Test public void seedExactLegacy() throws Exception {
    open();
    eval("localStorage.setItem('__sur_qa_marker','synthetic-local-storage'); window.__surQaDb=false;"
       +"(()=>{const r=indexedDB.open('__sur_qa_db',1);r.onupgradeneeded=()=>r.result.createObjectStore('qa');"
       +"r.onsuccess=()=>{const tx=r.result.transaction('qa','readwrite');tx.objectStore('qa').put('synthetic-indexeddb','marker');"
       +"tx.oncomplete=()=>{r.result.close();window.__surQaDb=true;}};})();");
    waitJs("window.__surQaDb === true","true",10000);
    try(FileOutputStream f=ctx.openFileOutput("sur-qa-marker.txt",Context.MODE_PRIVATE)){
      f.write("synthetic-app-private-file".getBytes(StandardCharsets.UTF_8));
    }
    assertEquals("\"synthetic-local-storage\"",eval("localStorage.getItem('__sur_qa_marker')"));
  }
  @Test public void verifyExactCandidateUpgrade() throws Exception {
    open();
    assertEquals("\"synthetic-local-storage\"",eval("localStorage.getItem('__sur_qa_marker')"));
    eval("window.__surQaDb=false;(()=>{const r=indexedDB.open('__sur_qa_db',1);r.onsuccess=()=>{"
        +"const x=r.result.transaction('qa','readonly').objectStore('qa').get('marker');"
        +"x.onsuccess=()=>{r.result.close();window.__surQaDb=x.result==='synthetic-indexeddb';};};})();");
    waitJs("window.__surQaDb === true","true",10000);
    try(FileInputStream f=ctx.openFileInput("sur-qa-marker.txt")){
      byte[] buf=new byte[128];int n=f.read(buf);assertEquals("synthetic-app-private-file",new String(buf,0,n,StandardCharsets.UTF_8));
    }
    assertEquals("true",eval("typeof window.SurNative.enterPip === 'function' && typeof window.SurNative.reportPlayback === 'function'"));
    eval("(()=>{const f=document.createElement('iframe');f.sandbox='allow-scripts';"
        +"f.srcdoc='<script>parent.postMessage({qaBridge:typeof window.SurNative},\"*\")<\\/script>';"
        +"window.addEventListener('message',e=>{if(e.source===f.contentWindow)window.__surQaFrame=e.data.qaBridge;});"
        +"document.body.append(f);})()");
    waitJs("window.__surQaFrame === 'undefined'","true",5000);
  }
  @Test public void verifyFreshCandidateBoot() throws Exception {
    open();assertEquals("true",eval("!!document.body && typeof window.SurNative.enterPip === 'function'"));
  }
  static final class ProbePermission extends android.webkit.PermissionRequest {
    final android.net.Uri origin; final String[] resources; boolean allowed,denied;
    ProbePermission(String address,String... r){origin=android.net.Uri.parse(address);resources=r;}
    public android.net.Uri getOrigin(){return origin;}
    public String[] getResources(){return resources;}
    public void grant(String[] r){allowed=true;}
    public void deny(){denied=true;}
  }
  @Test public void verifiesNativePermissionAllowlist() throws Exception {
    open();
    ProbePermission other=new ProbePermission("https://untrusted.invalid",android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE);
    ProbePermission unknown=new ProbePermission("https://localhost","unknown.permission");
    ProbePermission allowed=new ProbePermission("https://localhost",android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE,
                                                  android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE);
    inst.runOnMainSync(()->{
      android.webkit.WebChromeClient client=view.getWebChromeClient();
      client.onPermissionRequest(other);client.onPermissionRequest(unknown);client.onPermissionRequest(allowed);
    });
    assertTrue(other.denied);assertFalse(other.allowed);
    assertTrue(unknown.denied);assertFalse(unknown.allowed);
    assertTrue("Already OS-authorized camera and microphone should be granted",allowed.allowed);
  }
  @Test public void verifiesNativePictureInPicture() throws Exception {
    open();
    assertTrue(ctx.getPackageManager().hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE));
    eval("window.SurNative.enterPip(16,9)");
    long until=SystemClock.elapsedRealtime()+8000;
    while(!activity.isInPictureInPictureMode()&&SystemClock.elapsedRealtime()<until)Thread.sleep(200);
    assertTrue("Native PiP must actually enter",activity.isInPictureInPictureMode());
  }
  @Test public void verifiesNativeDeepLink() throws Exception {
    open();
    Intent deep=new Intent(Intent.ACTION_VIEW,android.net.Uri.parse("marmaladeplayer://join/QA234567"));
    deep.setPackage(ctx.getPackageName());deep.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    inst.runOnMainSync(()->ctx.startActivity(deep));
    waitJs("new URL(location.href).searchParams.get('room')==='QA234567'","true",10000);
  }
  // The picker can replace its accessibility tree while a directory is loading.
  // Never retain a UiObject2 across this transition, and never tap another package.
  boolean clickFresh(UiDevice device,BySelector selector,String expectedPackage,long timeoutMs) {
    long end=SystemClock.elapsedRealtime()+timeoutMs;
    while(SystemClock.elapsedRealtime()<end){
      if(!expectedPackage.equals(device.getCurrentPackageName())) return false;
      try {
        UiObject2 item=device.findObject(selector);
        if(item!=null){item.click();return true;}
      } catch(StaleObjectException stale){
        android.util.Log.i("SUR-QA","Picker tree refreshed; reacquire selector");
      }
      SystemClock.sleep(250);
    }
    return false;
  }
  @Test public void permittedSyntheticMediaPicker() throws Exception {
    open();
    eval("(()=>{const b=document.createElement('button'),i=document.createElement('input');"
      +"b.id='surQaSelectMovie';b.textContent='SUR QA select local movie';"
      +"b.style='position:fixed;left:25%;top:40%;width:50%;height:20%;z-index:2147483647;pointer-events:auto';"
      +"i.type='file';i.accept='video/*';i.style.display='none';b.onclick=()=>i.click();"
      +"i.onchange=async()=>{const f=i.files[0];if(f)window.__surQaMedia=f.name==='SUR-QA-local-movie.mp4'"
      +"&&f.size>0&&await f.slice(4,8).text()==='ftyp';};document.body.append(i,b);})()");
    // Convert the actual DOM button center to Android view screen pixels and
    // perform a real user tap. Do not synthesize the chooser callback or grant.
    org.json.JSONArray hit=new org.json.JSONArray(eval("(()=>{const b=document.getElementById('surQaSelectMovie'),r=b.getBoundingClientRect(),"
       +"x=r.left+r.width/2,y=r.top+r.height/2;return [x/innerWidth,y/innerHeight,document.elementFromPoint(x,y)===b]})()"));
    assertTrue("Fixture button must really be hittable",hit.getBoolean(2));
    int[] location=new int[2],size=new int[2];
    inst.runOnMainSync(()->{view.getLocationOnScreen(location);size[0]=view.getWidth();size[1]=view.getHeight();});
    assertTrue(size[0]>0 && size[1]>0);
    UiDevice d=UiDevice.getInstance(inst);
    assertEquals("Start in actual app",ctx.getPackageName(),d.getCurrentPackageName());
    assertTrue(d.click(location[0]+(int)(hit.getDouble(0)*size[0]),location[1]+(int)(hit.getDouble(1)*size[1])));
    long until=SystemClock.elapsedRealtime()+10000;
    String pickerPackage=null;
    do {
      String current=d.getCurrentPackageName();
      if(current!=null && current.endsWith(".documentsui")) {pickerPackage=current;break;}
      SystemClock.sleep(250);
    }while(SystemClock.elapsedRealtime()<until);
    assertNotNull("Expected Android system DocumentsUI after real tap; current="+d.getCurrentPackageName(),pickerPackage);
    BySelector movie=By.textContains("SUR-QA-local-movie").pkg(pickerPackage);
    boolean selected=clickFresh(d,movie,pickerPackage,4000);
    if(!selected){
      assertTrue("System picker navigation drawer",clickFresh(d,By.descContains("Show roots").pkg(pickerPackage),pickerPackage,4000));
      assertTrue("Downloads folder in system picker",clickFresh(d,By.text("Downloads").pkg(pickerPackage),pickerPackage,6000));
      selected=clickFresh(d,movie,pickerPackage,10000);
    }
    assertTrue("Synthetic movie must be visible and selected in system picker",selected);
    waitJs("window.__surQaMedia === true","true",15000);
  }
  boolean updaterEligible() throws Exception {
    java.lang.reflect.Field field=activity.getClass().getDeclaredField("sur");field.setAccessible(true);
    return ((SurUpdater)field.get(activity)).isEligibleForCheck();
  }
  void waitEligibility(boolean expected) throws Exception {
    long until=SystemClock.elapsedRealtime()+8000;
    while(updaterEligible()!=expected && SystemClock.elapsedRealtime()<until)SystemClock.sleep(200);
    assertEquals("Native idle eligibility",expected,updaterEligible());
  }
  @Test public void verifyUpdaterIdleGuard() throws Exception {
    open();
    eval("window.__surReportUpdateIdle()");
    waitEligibility(true);
    // Synthetic media state on the actual trusted WebView; native authored
    // capture listener, rather than test-only native permission or HTTP override.
    eval("(()=>{const v=document.createElement('video');v.id='surQaMediaBusy';"
        +"Object.defineProperty(v,'paused',{get:()=>false});document.body.append(v);v.dispatchEvent(new Event('play'));})()");
    waitEligibility(false);
    eval("(()=>{document.getElementById('surQaMediaBusy').remove();window.__surReportUpdateIdle();})()");
    waitEligibility(true);
    UiDevice d=UiDevice.getInstance(inst);d.pressHome();
    waitEligibility(false);
  }
}
