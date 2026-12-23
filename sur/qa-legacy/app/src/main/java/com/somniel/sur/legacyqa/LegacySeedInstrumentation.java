package com.somniel.sur.legacyqa;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebView;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Platform-only instrumentation: no AndroidX/Kotlin dependency on the
 * separately built legacy APK. Never distributed; runs only on CI emulators. */
public final class LegacySeedInstrumentation extends Instrumentation {
  private WebView web; private String phase;
  @Override public void onCreate(Bundle args){super.onCreate(args);phase=args==null?"seed":args.getString("phase","seed");start();}
  static void require(boolean ok,String message){if(!ok)throw new AssertionError(message);}
  static WebView find(View v){
    if(v instanceof WebView)return (WebView)v;
    if(v instanceof ViewGroup){ViewGroup g=(ViewGroup)v;for(int i=0;i<g.getChildCount();i++){
      WebView w=find(g.getChildAt(i));if(w!=null)return w;
    }}return null;
  }
  String eval(String code)throws Exception{
    CountDownLatch done=new CountDownLatch(1);AtomicReference<String> result=new AtomicReference<>();
    runOnMainSync(()->web.evaluateJavascript(code,r->{result.set(r);done.countDown();}));
    require(done.await(8,TimeUnit.SECONDS),"JavaScript callback timed out");
    return result.get();
  }
  void waitJs(String code,String expected,long ms)throws Exception{
    long deadline=SystemClock.elapsedRealtime()+ms;String result;
    do{result=eval(code);if(expected.equals(result))return;Thread.sleep(200);}while(SystemClock.elapsedRealtime()<deadline);
    throw new AssertionError("expected "+expected+" got "+result);
  }
  Context open()throws Exception{
    Context ctx=getTargetContext();
    Intent launch=ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
    require(launch!=null,"Legacy launch intent missing");
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    Activity a=startActivitySync(launch);
    for(int i=0;i<80&&web==null;i++){runOnMainSync(()->web=find(a.getWindow().getDecorView()));Thread.sleep(250);}
    require(web!=null,"Legacy native WebView missing");
    waitJs("document.readyState === 'complete' && location.origin === 'https://localhost'","true",20000);
    return ctx;
  }
  void seed()throws Exception{
    Context ctx=open();
    eval("localStorage.setItem('__sur_qa_marker','synthetic-local-storage'); window.__surQaDb=false;"
      +"(()=>{const r=indexedDB.open('__sur_qa_db',1);r.onupgradeneeded=()=>r.result.createObjectStore('qa');"
      +"r.onsuccess=()=>{const tx=r.result.transaction('qa','readwrite');tx.objectStore('qa').put('synthetic-indexeddb','marker');"
      +"tx.oncomplete=()=>{r.result.close();window.__surQaDb=true;}};})();");
    waitJs("window.__surQaDb === true","true",10000);
    try(FileOutputStream f=ctx.openFileOutput("sur-qa-marker.txt",Context.MODE_PRIVATE)){
      f.write("synthetic-app-private-file".getBytes(StandardCharsets.UTF_8));
    }
    require("\"synthetic-local-storage\"".equals(eval("localStorage.getItem('__sur_qa_marker')")),"legacy storage marker mismatch");
    // Chromium localStorage is asynchronously flushed. A second, separate
    // process verifies persisted state before this harness attempts an update.
    Thread.sleep(5000);
  }
  void verifyPersisted()throws Exception{
    Context ctx=open();
    String local=eval("localStorage.getItem('__sur_qa_marker')");
    eval("delete window.__surQaDbResult;(()=>{const r=indexedDB.open('__sur_qa_db',1);"
        +"r.onupgradeneeded=()=>{r.transaction.abort();window.__surQaDbResult='missing-db';};"
        +"r.onerror=()=>{if(!window.__surQaDbResult)window.__surQaDbResult='db-error';};"
        +"r.onsuccess=()=>{const x=r.result.transaction('qa','readonly').objectStore('qa').get('marker');"
        +"x.onsuccess=()=>{r.result.close();window.__surQaDbResult=x.result||'missing-marker';};"
        +"x.onerror=()=>{window.__surQaDbResult='read-error';};};})();");
    waitJs("typeof window.__surQaDbResult === 'string'","true",10000);
    String idb=eval("window.__surQaDbResult");
    String file="missing";
    try(java.io.FileInputStream f=ctx.openFileInput("sur-qa-marker.txt")){
      byte[] a=new byte[128];int n=f.read(a);if(n>0)file=new String(a,0,n,StandardCharsets.UTF_8);
    }catch(java.io.FileNotFoundException ignored){}
    // Synthetic markers only; no real account or profile values are read.
    String dirs=java.util.Arrays.toString(ctx.getDataDir().list());
    String outcome="phase="+phase+" origin="+eval("location.origin")+" target="+ctx.getPackageName()
        +" storage="+local+" idb="+idb+" file="+file+" dataDirs="+dirs;
    require("\"synthetic-local-storage\"".equals(local) && "\"synthetic-indexeddb\"".equals(idb)
        && "synthetic-app-private-file".equals(file),outcome);
    android.util.Log.i("SurLegacyQualification",outcome);
  }
  @Override public void onStart(){
    Bundle b=new Bundle();
    try {
      if("seed".equals(phase)){seed();b.putString("stream","\nSUR_QA_LEGACY_SEEDED\n");}
      else if("legacy-verify".equals(phase)||"candidate-verify".equals(phase)){
        verifyPersisted();b.putString("stream","\nSUR_QA_STORAGE_VERIFIED "+phase+" (localStorage, IndexedDB, private file)\n");
      }else throw new AssertionError("Unexpected fixture phase");
      finish(Activity.RESULT_OK,b);
    }
    catch(Throwable e){b.putString("stream","\nSUR_QA_LEGACY_FAILED: "+android.util.Log.getStackTraceString(e)+"\n");finish(Activity.RESULT_CANCELED,b);}
  }
}
