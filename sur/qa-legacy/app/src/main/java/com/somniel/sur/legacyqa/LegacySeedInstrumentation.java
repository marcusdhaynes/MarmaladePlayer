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
  private WebView web;
  @Override public void onCreate(Bundle args){super.onCreate(args);start();}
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
  void seed()throws Exception{
    Context ctx=getTargetContext();
    Intent launch=ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
    require(launch!=null,"Legacy launch intent missing");
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    Activity a=startActivitySync(launch);
    for(int i=0;i<80&&web==null;i++){runOnMainSync(()->web=find(a.getWindow().getDecorView()));Thread.sleep(250);}
    require(web!=null,"Legacy native WebView missing");
    waitJs("document.readyState === 'complete' && location.origin === 'https://localhost'","true",20000);
    eval("localStorage.setItem('__sur_qa_marker','synthetic-local-storage'); window.__surQaDb=false;"
      +"(()=>{const r=indexedDB.open('__sur_qa_db',1);r.onupgradeneeded=()=>r.result.createObjectStore('qa');"
      +"r.onsuccess=()=>{const tx=r.result.transaction('qa','readwrite');tx.objectStore('qa').put('synthetic-indexeddb','marker');"
      +"tx.oncomplete=()=>{r.result.close();window.__surQaDb=true;}};})();");
    waitJs("window.__surQaDb === true","true",10000);
    try(FileOutputStream f=ctx.openFileOutput("sur-qa-marker.txt",Context.MODE_PRIVATE)){
      f.write("synthetic-app-private-file".getBytes(StandardCharsets.UTF_8));
    }
    require("\"synthetic-local-storage\"".equals(eval("localStorage.getItem('__sur_qa_marker')")),"legacy storage marker mismatch");
  }
  @Override public void onStart(){
    Bundle b=new Bundle();
    try {seed();b.putString("stream","\nSUR_QA_LEGACY_SEEDED\n");finish(Activity.RESULT_OK,b);}
    catch(Throwable e){b.putString("stream","\nSUR_QA_LEGACY_FAILED: "+android.util.Log.getStackTraceString(e)+"\n");finish(Activity.RESULT_CANCELED,b);}
  }
}
