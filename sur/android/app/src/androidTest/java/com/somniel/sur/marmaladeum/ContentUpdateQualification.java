package com.somniel.sur.marmaladeum;

import android.content.Context;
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

// Real Android production updater code, synthetic content only. Isolated
// temporary preference/file namespace and ephemeral fixture-only signer.
public class ContentUpdateQualification {
  static final String MANIFEST = "https://sur-fixture.invalid/stable.json";
  static final String BLOB = "https://sur-fixture.invalid/objects/";
  static class Fixture extends HttpURLConnection {
    private final byte[] data;
    Fixture(String address,byte[] data) throws Exception {super(new URL(address));this.data=data;}
    public int getResponseCode(){return data==null?404:200;}
    public InputStream getInputStream(){return new ByteArrayInputStream(data);}
    public String getHeaderField(String key){return "ETag".equalsIgnoreCase(key)?"fixture-etag":null;}
    public void connect(){} public void disconnect(){} public boolean usingProxy(){return false;}
  }
  final Map<String,byte[]> responses=new HashMap<>();
  SurUpdater.HttpSource source=address -> {
    try { return new Fixture(address,responses.get(address)); }
    catch(Exception e){throw new IOException(e);}
  };
  static KeyPair fixtureKey() throws Exception {
    KeyPairGenerator g=KeyPairGenerator.getInstance("EC");g.initialize(new ECGenParameterSpec("secp256r1"));return g.generateKeyPair();
  }
  void release(KeyPair key,String id,int build,byte[] body,boolean badBlob,boolean badSig) throws Exception {
    String hash=SurUpdater.sha256(body);
    JSONObject m=new JSONObject()
      .put("schemaVersion",2).put("appId","marmaladeum").put("channel","stable")
      .put("releaseId",id).put("version","1.0.0").put("buildNumber",build)
      .put("createdAt","2026-01-01T00:00:00Z").put("expiresAt",JSONObject.NULL)
      .put("minNativeVersion","1.0.0").put("minSurVersion","0.1.0")
      .put("bridge",new JSONObject().put("min",1).put("max",1))
      .put("entrypoint","index.html").put("blobBaseUrl",BLOB)
      .put("files",new JSONArray().put(new JSONObject().put("path","index.html")
            .put("sha256",hash).put("sizeBytes",body.length).put("kind","interface")))
      .put("totalSizeBytes",body.length)
      .put("rollout",new JSONObject().put("percent",100))
      .put("health",new JSONObject().put("timeoutMs",8000).put("requiredChecks",new JSONArray().put("booted")));
    Signature signer=Signature.getInstance("SHA256withECDSA");signer.initSign(key.getPrivate());
    signer.update(SurUpdater.canonical(m).getBytes(StandardCharsets.UTF_8));
    byte[] sig=signer.sign();if(badSig)sig[sig.length-1]^=1;
    m.put("signature",new JSONObject().put("algorithm","ecdsa-p256-sha256")
      .put("keyId","somniel-sur-2026-1").put("value",android.util.Base64.encodeToString(sig,android.util.Base64.NO_WRAP)));
    responses.put(MANIFEST,m.toString().getBytes(StandardCharsets.UTF_8));
    responses.put(BLOB+hash,badBlob?"corrupt".getBytes(StandardCharsets.UTF_8):body);
  }
  String html(SurUpdater u) throws Exception {
    return new String(Files.readAllBytes(new File(u.activeSlot(),"index.html").toPath()),StandardCharsets.UTF_8);
  }
  @Test public void stagesAtomicallyThenPromotesAndRollsBack() throws Exception {
    Context ctx=InstrumentationRegistry.getInstrumentation().getTargetContext();
    String n="sur-qualification-"+UUID.randomUUID(); KeyPair key=fixtureKey();
    int start=BuildConfig.BUNDLED_BUILD+1;
    release(key,"fixture-one",start,"fixture-one".getBytes(StandardCharsets.UTF_8),false,false);
    SurUpdater first=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),source); first.onBoot();
    assertNull(first.activeSlot());assertEquals("staged",first.check());
    assertNull("active factory boot must not change",first.activeSlot());
    assertEquals("pending-boot",first.check());
    SurUpdater next=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),source); next.onBoot();
    assertTrue(next.provisional());assertEquals("fixture-one",html(next));next.healthOk();
    assertFalse(next.provisional());
    ctx.getSharedPreferences(n,0).edit().remove("lastCheck").commit();
    release(key,"fixture-two",start+1,"fixture-two".getBytes(StandardCharsets.UTF_8),false,false);
    assertEquals("staged",next.check());assertEquals("fixture-one",html(next));
    SurUpdater badBoot=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),source);badBoot.onBoot();
    assertEquals("fixture-two",html(badBoot));
    SurUpdater rollback=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),source);rollback.onBoot();
    assertFalse(rollback.provisional());assertEquals("fixture-one",html(rollback));
  }
  @Test public void rejectsBadSignatureAndBadBlob() throws Exception {
    Context ctx=InstrumentationRegistry.getInstrumentation().getTargetContext(); KeyPair key=fixtureKey();
    int b=BuildConfig.BUNDLED_BUILD+1; byte[] body="good".getBytes(StandardCharsets.UTF_8);
    release(key,"bad-sig",b,body,false,true);
    SurUpdater sig=new SurUpdater(ctx,"sur-qualification-"+UUID.randomUUID(),MANIFEST,key.getPublic(),source);sig.onBoot();
    assertEquals("untrusted",sig.check());assertNull(sig.activeSlot());
    release(key,"bad-blob",b,body,true,false);
    SurUpdater blob=new SurUpdater(ctx,"sur-qualification-"+UUID.randomUUID(),MANIFEST,key.getPublic(),source);blob.onBoot();
    assertEquals("corrupt",blob.check());assertNull(blob.activeSlot());
  }
  @Test public void everyNetworkAttemptPersistsSixHourThrottleAcrossInstances() throws Exception {
    Context ctx=InstrumentationRegistry.getInstrumentation().getTargetContext();
    KeyPair key=fixtureKey(); String n="sur-qualification-"+UUID.randomUUID();
    final int[] calls={0};
    SurUpdater.HttpSource count=address->{calls[0]++;return source.open(address);};
    SurUpdater first=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),count);first.onBoot();
    assertEquals("http",first.check());
    assertTrue(ctx.getSharedPreferences(n,0).getLong("lastCheck",0)>0);
    SurUpdater reopened=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),count);reopened.onBoot();
    assertEquals("throttled",reopened.check());assertEquals(1,calls[0]);
  }
  @Test public void notModifiedUsesConditionalRequestAndNoResponseBody() throws Exception {
    Context ctx=InstrumentationRegistry.getInstrumentation().getTargetContext();
    KeyPair key=fixtureKey();String n="sur-qualification-"+UUID.randomUUID();
    final int[] calls={0};
    release(key,BuildConfig.BUNDLED_RELEASE_ID,BuildConfig.BUNDLED_BUILD,"same".getBytes(StandardCharsets.UTF_8),false,false);
    SurUpdater.HttpSource conditional=address->{
      assertEquals(MANIFEST,address);calls[0]++;
      if(calls[0]==1)return source.open(address);
      try{return new Fixture(address,null){
        @Override public int getResponseCode(){assertEquals("fixture-etag",getRequestProperty("If-None-Match"));return 304;}
        @Override public InputStream getInputStream(){throw new AssertionError("304 must read no body");}
      };}catch(Exception e){throw new IOException(e);}
    };
    SurUpdater updater=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),conditional);updater.onBoot();
    assertEquals("current",updater.check());assertEquals("throttled",updater.check());assertEquals(1,calls[0]);
    ctx.getSharedPreferences(n,0).edit().putLong("lastCheck",System.currentTimeMillis()-SurUpdater.THROTTLE-1000).commit();
    assertEquals("304",updater.check());assertEquals(2,calls[0]);
  }
  @Test public void enforcesMeteredAndChargingPolicyBeforeAnyBlobAndStagesWhenAllowed() throws Exception {
    assertNull(SurUpdater.downloadGate(2L<<20,true,false));
    assertEquals("deferred-metered",SurUpdater.downloadGate((2L<<20)+1,true,true));
    assertNull(SurUpdater.downloadGate(25L<<20,false,false));
    assertEquals("deferred-charging",SurUpdater.downloadGate((25L<<20)+1,false,false));
    assertEquals("deferred-metered",SurUpdater.downloadGate((25L<<20)+1,true,true));
    assertNull(SurUpdater.downloadGate((25L<<20)+1,false,true));
    assertEquals("too-large",SurUpdater.downloadGate(SurUpdater.HARD_MAX+1,false,true));
    Context ctx=InstrumentationRegistry.getInstrumentation().getTargetContext();
    KeyPair key=fixtureKey();String n="sur-qualification-"+UUID.randomUUID();
    byte[] body=new byte[(25<<20)+1];body[0]=42;body[body.length-1]=23;
    release(key,"large-fixture",BuildConfig.BUNDLED_BUILD+1,body,false,false);
    final boolean[] metered={true},charging={true};final int[] manifests={0},blobs={0};
    SurUpdater.HttpSource count=address->{if(MANIFEST.equals(address))manifests[0]++;else blobs[0]++;return source.open(address);};
    SurUpdater.DownloadPolicy gate=delta->SurUpdater.downloadGate(delta,metered[0],charging[0]);
    SurUpdater u=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),count,gate);u.onBoot();
    assertEquals("deferred-metered",u.check());assertEquals(0,blobs[0]);
    metered[0]=false;charging[0]=false;
    assertEquals("throttled",u.check());assertEquals(1,manifests[0]);
    ctx.getSharedPreferences(n,0).edit().remove("lastCheck").commit();
    assertEquals("deferred-charging",u.check());assertEquals(0,blobs[0]);
    charging[0]=true;
    assertEquals("throttled",u.check());assertEquals(2,manifests[0]);
    ctx.getSharedPreferences(n,0).edit().remove("lastCheck").commit();
    assertEquals("staged",u.check());assertEquals(1,blobs[0]);assertNull(u.activeSlot());
    SurUpdater next=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),count,gate);next.onBoot();
    assertTrue(next.provisional());File staged=new File(next.activeSlot(),"index.html");
    assertEquals(body.length,staged.length());assertEquals(SurUpdater.sha256(body),SurUpdater.sha256File(staged));
  }
  @Test public void policyChangeDuringTransferLeavesNoPartialOrProvisionalSlot() throws Exception {
    Context ctx=InstrumentationRegistry.getInstrumentation().getTargetContext();
    KeyPair key=fixtureKey();String n="sur-qualification-"+UUID.randomUUID();byte[] body=new byte[3<<20];
    release(key,"aborted-fixture",BuildConfig.BUNDLED_BUILD+1,body,false,false);
    final int[] evaluations={0},blobs={0};
    SurUpdater u=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),address->{if(!MANIFEST.equals(address))blobs[0]++;return source.open(address);},
      delta->SurUpdater.downloadGate(delta,++evaluations[0]>=4,false));u.onBoot();
    assertEquals("deferred-metered",u.check());assertEquals(1,blobs[0]);
    assertFalse(ctx.getSharedPreferences(n,0).contains("provisional"));
    assertNull(u.activeSlot());
    File obj=new File(new File(ctx.getFilesDir(),n),"objects");assertEquals(0,obj.listFiles().length);
    assertEquals("throttled",u.check());
  }
  @Test public void hiddenOrMediaBusyUpdaterDoesNotStartNetworkAndCancelsInFlightObject() throws Exception {
    Context ctx=InstrumentationRegistry.getInstrumentation().getTargetContext();
    KeyPair key=fixtureKey();String n="sur-qualification-"+UUID.randomUUID();
    byte[] body=new byte[3<<20];release(key,"busy-fixture",BuildConfig.BUNDLED_BUILD+1,body,false,false);
    final int[] calls={0};final SurUpdater[] live={null};
    SurUpdater.HttpSource busy=address->{
      calls[0]++;
      if(MANIFEST.equals(address))return source.open(address);
      try{return new Fixture(address,responses.get(address)){
        @Override public InputStream getInputStream(){
          final InputStream original=super.getInputStream();
          return new FilterInputStream(original){
            @Override public int read(byte[] b,int off,int len)throws IOException {
              int result=super.read(b,off,len);
              live[0].setEligible(false); // deterministic simulated foreground/media transition
              return result;
            }
          };
        }
      };}catch(Exception e){throw new IOException(e);}
    };
    SurUpdater u=new SurUpdater(ctx,n,MANIFEST,key.getPublic(),busy);live[0]=u;u.onBoot();
    u.setEligible(false);assertEquals("deferred-active",u.check());assertEquals(0,calls[0]);
    assertFalse(ctx.getSharedPreferences(n,0).contains("lastCheck"));
    u.setEligible(true);assertEquals("deferred-active",u.check());assertEquals(2,calls[0]);
    assertFalse(ctx.getSharedPreferences(n,0).contains("provisional"));assertNull(u.activeSlot());
    File obj=new File(new File(ctx.getFilesDir(),n),"objects");assertEquals(0,obj.listFiles().length);
    u.setEligible(true);assertEquals("throttled",u.check());assertEquals(2,calls[0]);
  }
}
