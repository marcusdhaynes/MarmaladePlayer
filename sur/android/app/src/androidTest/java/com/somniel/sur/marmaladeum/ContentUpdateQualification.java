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
}
