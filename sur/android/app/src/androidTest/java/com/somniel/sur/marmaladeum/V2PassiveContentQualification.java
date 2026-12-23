package com.somniel.sur.marmaladeum;

import android.content.Context;
import android.graphics.Bitmap;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import static org.junit.Assert.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.*;
import java.security.spec.ECGenParameterSpec;
import java.util.*;

public class V2PassiveContentQualification {
  static final String MANIFEST="https://v2-fixture.invalid/sur-v2/stable.json";
  static final String BLOBS="https://v2-fixture.invalid/sur-v2/objects/";
  static final byte[] INDEX="<html><script src='sur-bridge.js'></script></html>".getBytes(StandardCharsets.UTF_8);
  static final byte[] BRIDGE="window.fixtureBridge=true;".getBytes(StandardCharsets.UTF_8);
  static final byte[] CODE="window.videoFixture=true;".getBytes(StandardCharsets.UTF_8);
  final Map<String,byte[]> responses=new HashMap<>();
  final List<String> requested=new ArrayList<>();
  static byte[] png(int color){
    Bitmap b=Bitmap.createBitmap(2,2,Bitmap.Config.ARGB_8888);b.eraseColor(color);
    ByteArrayOutputStream out=new ByteArrayOutputStream();assertTrue(b.compress(Bitmap.CompressFormat.PNG,100,out));b.recycle();return out.toByteArray();
  }
  static Map<String,byte[]> baseFiles(){
    Map<String,byte[]> files=new TreeMap<>();files.put("index.html",INDEX);files.put("sur-bridge.js",BRIDGE);files.put("decoder.js",CODE);files.put("assets/icon.png",png(0xff112233));return files;
  }
  static JSONArray entries(Map<String,byte[]> files)throws Exception{
    JSONArray list=new JSONArray();for(Map.Entry<String,byte[]> e:files.entrySet())
      list.put(new JSONObject().put("path",e.getKey()).put("kind","interface").put("sha256",SurUpdater.sha256(e.getValue())).put("sizeBytes",e.getValue().length));
    return list;
  }
  static FactoryContentPolicy factory(Map<String,byte[]> files)throws Exception{
    return new FactoryContentPolicy(new JSONObject().put("schemaVersion",1).put("files",entries(files)).toString().getBytes(StandardCharsets.UTF_8));
  }
  static KeyPair key()throws Exception{
    KeyPairGenerator g=KeyPairGenerator.getInstance("EC");g.initialize(new ECGenParameterSpec("secp256r1"));return g.generateKeyPair();
  }
  void release(KeyPair key,String id,Map<String,byte[]> files,String keyId,String blobBase)throws Exception{
    long total=0;for(byte[] b:files.values())total+=b.length;
    JSONObject m=new JSONObject().put("schemaVersion",2).put("appId","marmaladeum").put("channel","stable")
      .put("releaseId",id).put("version","1.0.0").put("buildNumber",BuildConfig.BUNDLED_BUILD+5)
      .put("createdAt","2026-01-01T00:00:00Z").put("expiresAt",JSONObject.NULL)
      .put("minNativeVersion","1.0.0").put("minSurVersion","0.1.0").put("bridge",new JSONObject().put("min",1).put("max",1))
      .put("entrypoint","index.html").put("blobBaseUrl",blobBase).put("files",entries(files)).put("totalSizeBytes",total)
      .put("rollout",new JSONObject().put("percent",100)).put("health",new JSONObject().put("timeoutMs",8000).put("requiredChecks",new JSONArray().put("booted")));
    Signature signer=Signature.getInstance("SHA256withECDSA");signer.initSign(key.getPrivate());
    signer.update(SurUpdater.canonical(m).getBytes(StandardCharsets.UTF_8));
    m.put("signature",new JSONObject().put("algorithm","ecdsa-p256-sha256").put("keyId",keyId)
      .put("value",android.util.Base64.encodeToString(signer.sign(),android.util.Base64.NO_WRAP)));
    responses.clear();responses.put(MANIFEST,m.toString().getBytes(StandardCharsets.UTF_8));
    for(byte[] b:files.values())responses.put(blobBase+SurUpdater.sha256(b),b);
  }
  final SurUpdater.HttpSource http=address->{
    requested.add(address);byte[] data=responses.get(address);
    return new HttpURLConnection(new URL(address)){
      public int getResponseCode(){return data==null?404:200;}
      public InputStream getInputStream(){return new ByteArrayInputStream(data);}
      public String getHeaderField(String name){return "ETag".equalsIgnoreCase(name)?"fixture-v2-etag":null;}
      public void connect(){}public void disconnect(){}public boolean usingProxy(){return false;}
    };
  };
  SurUpdater fixture(Context ctx,String namespace,PublicKey key,FactoryContentPolicy factory){
    SurUpdater u=new SurUpdater(ctx,namespace,MANIFEST,BLOBS,key,http,delta->SurUpdater.downloadGate(delta,false,true),factory);u.onBoot();return u;
  }
  String unique(){return "sur-v2-fixture-"+UUID.randomUUID();}
  @Test public void noPinDisablesV2WithoutTouchingLegacyState()throws Exception{
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();
    assertEquals("",BuildConfig.SUR_V2_PUBLIC_KEY_B64);
    String marker="legacy-untouched-"+UUID.randomUUID();
    c.getSharedPreferences("sur",0).edit().putString("v2-test-marker",marker).commit();
    SurUpdater u=new SurUpdater(c);u.onBoot();u.setEligible(true);
    assertEquals("v2-unprovisioned",u.check());assertNull(u.activeSlot());
    assertEquals(marker,c.getSharedPreferences("sur",0).getString("v2-test-marker",""));
    assertEquals("marmaladeum-sur-2026-1",SurUpdater.KEY_ID);
    assertTrue(SurUpdater.MANIFEST_URL.endsWith("/sur-v2/stable.json"));
    FactoryContentPolicy installed=FactoryContentPolicy.load(c);assertNotNull("Factory inventory in actual APK",installed);
    assertFalse(installed.isPassive("sur-bridge.js"));assertFalse(installed.isPassive("index.html"));
    KeyPair k=key(),other=key();
    assertNotEquals(SurUpdater.productionNamespace(k.getPublic(),installed),SurUpdater.productionNamespace(other.getPublic(),installed));
    assertNotEquals("sur",SurUpdater.productionNamespace(k.getPublic(),installed));
    c.getSharedPreferences("sur",0).edit().remove("v2-test-marker").commit();
  }
  @Test public void changedExecutableWrongChannelAndNewPathNeverRequestBlob()throws Exception{
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();KeyPair k=key();
    FactoryContentPolicy f=factory(baseFiles());
    Map<String,byte[]> body=baseFiles();body.put("index.html","<script>privilege</script>".getBytes(StandardCharsets.UTF_8));
    release(k,"index-change",body,SurUpdater.KEY_ID,BLOBS);requested.clear();
    assertEquals("native-apk-required",fixture(c,unique(),k.getPublic(),f).check());assertEquals(Collections.singletonList(MANIFEST),requested);
    body=baseFiles();body.put("sur-bridge.js","other".getBytes(StandardCharsets.UTF_8));
    release(k,"bridge-change",body,SurUpdater.KEY_ID,BLOBS);requested.clear();
    assertEquals("native-apk-required",fixture(c,unique(),k.getPublic(),f).check());assertEquals(1,requested.size());
    body=baseFiles();body.put("decoder.js","other".getBytes(StandardCharsets.UTF_8));
    release(k,"decoder-change",body,SurUpdater.KEY_ID,BLOBS);requested.clear();
    assertEquals("native-apk-required",fixture(c,unique(),k.getPublic(),f).check());assertEquals(1,requested.size());
    body=baseFiles();body.put("assets/new.png",png(0xff998877));
    release(k,"new-path",body,SurUpdater.KEY_ID,BLOBS);requested.clear();
    assertEquals("native-apk-required",fixture(c,unique(),k.getPublic(),f).check());assertEquals(1,requested.size());
    release(k,"old-keyid",baseFiles(),"somniel-sur-2026-1",BLOBS);requested.clear();
    assertEquals("untrusted",fixture(c,unique(),k.getPublic(),f).check());assertEquals(1,requested.size());
    release(k,"wrong-base",baseFiles(),SurUpdater.KEY_ID,"https://other.invalid/objects/");requested.clear();
    assertEquals("untrusted",fixture(c,unique(),k.getPublic(),f).check());assertEquals(1,requested.size());
  }
  @Test public void rasterOnlyUpdateDownloadsOnlyOneAssetAndKeepsPackagedCode()throws Exception{
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();KeyPair k=key();
    FactoryContentPolicy f=factory(baseFiles());Map<String,byte[]> updated=baseFiles();
    byte[] actual=png(0xff884422);updated.put("assets/icon.png",actual);
    String namespace=unique();release(k,"raster-only",updated,SurUpdater.KEY_ID,BLOBS);requested.clear();
    SurUpdater first=fixture(c,namespace,k.getPublic(),f);
    assertEquals("staged",first.check());assertEquals(Arrays.asList(MANIFEST,BLOBS+SurUpdater.sha256(actual)),requested);
    assertNull(first.activeSlot());assertFalse(first.remoteAssetAllowed("assets/icon.png"));
    SurUpdater next=fixture(c,namespace,k.getPublic(),f);assertTrue(next.provisional());
    assertTrue(next.remoteAssetAllowed("assets/icon.png"));
    assertFalse(next.remoteAssetAllowed("index.html"));assertFalse(next.remoteAssetAllowed("sur-bridge.js"));assertFalse(next.remoteAssetAllowed("decoder.js"));
    assertFalse(new File(next.activeSlot(),"index.html").exists());
    assertArrayEquals(actual,Files.readAllBytes(new File(next.activeSlot(),"assets/icon.png").toPath()));
    next.healthOk();
    Files.write(new File(next.activeSlot(),"assets/icon.png").toPath(),"corrupt".getBytes(StandardCharsets.UTF_8));
    SurUpdater damaged=fixture(c,namespace,k.getPublic(),f);assertNull(damaged.activeSlot());assertFalse(damaged.remoteAssetAllowed("assets/icon.png"));
  }
  @Test public void imageNamedHtmlAndUnknownSignerAreRejected()throws Exception{
    Context c=InstrumentationRegistry.getInstrumentation().getTargetContext();KeyPair k=key(),other=key();
    FactoryContentPolicy f=factory(baseFiles());Map<String,byte[]> updated=baseFiles();updated.put("assets/icon.png","<html><script>unsafe</script></html>".getBytes(StandardCharsets.UTF_8));
    release(k,"unsafe-image",updated,SurUpdater.KEY_ID,BLOBS);String ns=unique();requested.clear();
    SurUpdater u=fixture(c,ns,k.getPublic(),f);assertEquals("unsafe-passive",u.check());
    assertNull(u.activeSlot());assertFalse(c.getSharedPreferences(ns,0).contains("provisional"));
    updated=baseFiles();updated.put("assets/icon.png",png(0xff005500));
    release(other,"wrong-key",updated,SurUpdater.KEY_ID,BLOBS);requested.clear();
    assertEquals("untrusted",fixture(c,unique(),k.getPublic(),f).check());assertEquals(1,requested.size());
  }
}
