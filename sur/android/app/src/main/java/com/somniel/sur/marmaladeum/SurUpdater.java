package com.somniel.sur.marmaladeum;
// SUR schema-2 updater (fresh, 2026-12-21). Five reconciled edits applied:
// stable.json URL; files[]+blobBaseUrl; NO manual Accept-Encoding (HttpURLConnection
// auto-gzip only when header left alone); persisted buildNumber+installId;
// health timeout from manifest. Plus persisted backoff + bundled releaseId stamp.
// Signature-before-trust, ECDSA P-256 DER, delta objects, provisional boot,
// rollback+quarantine. No service/timer/wakelock: launch/resume only. UNCOMPILED here.
import android.content.*;
import android.net.*;
import android.os.BatteryManager;
import android.util.Base64;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.text.SimpleDateFormat;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;

public final class SurUpdater {
  static final String MANIFEST_URL = "https://marcusdhaynes.github.io/MarmaladePlayer/sur-v2/stable.json";
  static final String BLOB_BASE = "https://marcusdhaynes.github.io/MarmaladePlayer/sur-v2/objects/";
  static final String KEY_ID = "marmaladeum-sur-2026-1";
  static final String PUBLIC_KEY_B64 = BuildConfig.SUR_V2_PUBLIC_KEY_B64;
  static final long THROTTLE = 6L*3600_000, METERED_MAX = 2L<<20, LARGE_DELTA = 25L<<20, HARD_MAX = 128L<<20;
  private final Context ctx; private final SharedPreferences p; private final File root;
  private final String manifestUrl; private final PublicKey signingKey; private final HttpSource http; private final DownloadPolicy policy; private final FactoryContentPolicy factory; private final String blobBase;
  private static final Object ATTEMPT_LOCK=new Object();
  private final Object lifecycleLock=new Object();
  private volatile boolean eligible=true; private volatile long epoch;
  private HttpURLConnection activeConnection;
  private final AtomicBoolean workerRunning=new AtomicBoolean();
  private volatile String selectedId = ""; private volatile boolean selectedProvisional;
  private volatile Set<String> selectedPassive=Collections.emptySet();
  interface HttpSource { HttpURLConnection open(String address) throws IOException; }
  interface DownloadPolicy { String blocked(long totalMissingBytes); }
  static String downloadGate(long delta,boolean metered,boolean charging) {
    if(delta>HARD_MAX) return "too-large";
    if(metered && delta>METERED_MAX) return "deferred-metered";
    if(delta>LARGE_DELTA && !charging) return "deferred-charging";
    return null;
  }
  static String networkGate(Context c,long delta) {
    ConnectivityManager cm=(ConnectivityManager)c.getSystemService(Context.CONNECTIVITY_SERVICE);
    if(delta>HARD_MAX)return "too-large";
    if(delta<=METERED_MAX)return null;
    if(cm==null || cm.getActiveNetwork()==null)return "deferred-offline";
    if(cm.isActiveNetworkMetered())return "deferred-metered";
    if(delta<=LARGE_DELTA)return null;
    BatteryManager bm=(BatteryManager)c.getSystemService(Context.BATTERY_SERVICE);
    return downloadGate(delta,false,bm!=null&&bm.isCharging());
  }
  private static PublicKey productionKey() {
    if(PUBLIC_KEY_B64==null||PUBLIC_KEY_B64.isEmpty())return null;
    try {
      PublicKey key=KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(Base64.decode(PUBLIC_KEY_B64,Base64.DEFAULT)));
      if(!(key instanceof java.security.interfaces.ECPublicKey))return null;
      java.security.AlgorithmParameters params=java.security.AlgorithmParameters.getInstance("EC");
      params.init(new java.security.spec.ECGenParameterSpec("secp256r1"));
      java.security.spec.ECParameterSpec expected=params.getParameterSpec(java.security.spec.ECParameterSpec.class);
      java.security.spec.ECParameterSpec actual=((java.security.interfaces.ECPublicKey)key).getParams();
      return expected.getCurve().equals(actual.getCurve())&&expected.getGenerator().equals(actual.getGenerator())&&
        expected.getOrder().equals(actual.getOrder())&&expected.getCofactor()==actual.getCofactor()?key:null;
    } catch(Exception e){return null;}
  }
  static String productionNamespace(PublicKey key,FactoryContentPolicy factory) {
    if(key==null||factory==null)return "sur-v2-unprovisioned";
    try{return "sur-v2-"+sha256(key.getEncoded()).substring(0,24)+"-"+factory.fingerprint.substring(0,24);}
    catch(Exception e){return "sur-v2-unprovisioned";}
  }
  private static final class NativeConfig {
    final PublicKey key; final FactoryContentPolicy factory; final String namespace;
    NativeConfig(Context c){
      FactoryContentPolicy inventory=FactoryContentPolicy.load(c);
      PublicKey pin=productionKey();
      factory=inventory;key=inventory==null?null:pin;
      namespace=productionNamespace(key,factory);
    }
  }
  public SurUpdater(Context c) {this(c,new NativeConfig(c));}
  private SurUpdater(Context c,NativeConfig cfg){
    this(c,cfg.namespace,MANIFEST_URL,BLOB_BASE,cfg.key,address -> (HttpURLConnection)new URL(address).openConnection(),delta -> networkGate(c,delta),cfg.factory);
    eligible=false;
  }
  // Package-private isolated qualification seams. No intent/preference/JS
  // changes the production pin, URL, factory policy or storage namespace.
  SurUpdater(Context c,String namespace,String manifestUrl,PublicKey key,HttpSource http) {
    this(c,namespace,manifestUrl,key,http,delta -> downloadGate(delta,false,true));
  }
  SurUpdater(Context c,String namespace,String manifestUrl,PublicKey key,HttpSource http,DownloadPolicy policy) {
    this(c,namespace,manifestUrl,manifestUrl.substring(0,manifestUrl.lastIndexOf('/')+1)+"objects/",key,http,policy,null);
  }
  SurUpdater(Context c,String namespace,String manifestUrl,String blobBase,PublicKey key,HttpSource http,DownloadPolicy policy,FactoryContentPolicy factory) {
    ctx=c; p=c.getSharedPreferences(namespace,0); this.manifestUrl=manifestUrl;this.blobBase=blobBase;
    signingKey=key; this.http=http; this.policy=policy;this.factory=factory;
    root=new File(c.getFilesDir(),namespace); new File(root,"objects").mkdirs(); new File(root,"slots").mkdirs();
    if(!p.contains("installId")) p.edit().putString("installId",UUID.randomUUID().toString())
      .putString("current",BuildConfig.BUNDLED_RELEASE_ID).putInt("buildNumber",BuildConfig.BUNDLED_BUILD).apply();
  }

  private File slot(String id) { return new File(new File(root,"slots"),id); }
  public File activeSlot(){ return !selectedId.isEmpty() && new File(slot(selectedId),".complete").isFile() ? slot(selectedId) : null; }
  // MainActivity may serve only the exact changed passive files approved for
  // this boot. All executable/interface paths always resolve to APK assets.
  public boolean remoteAssetAllowed(String path){return factory!=null && selectedPassive.contains(path);}
  private Set<String> verifiedSlot(String id){
    if(id.isEmpty()||!new File(slot(id),".complete").isFile())return null;
    if(factory==null)return Collections.emptySet();
    if(signingKey==null)return null;
    try{
      byte[] raw;
      try(InputStream in=new FileInputStream(new File(slot(id),".signed-manifest.json"))){raw=readAll(in,256*1024);}
      JSONObject m=new JSONObject(new String(raw,StandardCharsets.UTF_8));
      if(!verify(m,signingKey)||!valid(m)||!blobBase.equals(m.getString("blobBaseUrl"))||
          !id.equals(m.getString("releaseId"))||!factory.verifySlot(m,slot(id)))return null;
      Set<String> paths=new HashSet<>();JSONArray f=m.getJSONArray("files");
      for(int i=0;i<f.length();i++){JSONObject object=f.getJSONObject(i);if(factory.changedPassive(object))paths.add(object.getString("path"));}
      return Collections.unmodifiableSet(paths);
    }catch(Exception e){return null;}
  }
  private void selectCurrent(){
    String id=p.getString("current","");Set<String> paths=verifiedSlot(id);
    selectedId=paths==null?"":id;selectedPassive=paths==null?Collections.emptySet():paths;
    selectedProvisional=false;
    if(paths==null&&!BuildConfig.BUNDLED_RELEASE_ID.equals(id))p.edit().remove("etag").commit();
  }
  public long healthTimeoutMs(){ return p.getLong("healthTimeoutMs",8000); }
  public boolean provisional(){ return selectedProvisional; }
  /** Select exactly one release for this WebView boot. Downloads never switch it live. */
  public synchronized void onBoot(){
    if(signingKey==null){selectedId="";selectedPassive=Collections.emptySet();selectedProvisional=false;return;}
    if(p.contains("provisional")){
      String next=p.getString("provisional","");Set<String> paths=verifiedSlot(next);
      if(p.getBoolean("provisionalBooted",false)||paths==null)rollback();
      else{selectedId=next;selectedPassive=paths;selectedProvisional=true;p.edit().putBoolean("provisionalBooted",true).commit();return;}
    }
    selectCurrent();
  }
  public synchronized void healthOk(){
    if(selectedProvisional && selectedId.equals(p.getString("provisional",""))) {
      p.edit().putString("current",selectedId).putInt("buildNumber",p.getInt("pendingBuild",0))
        .remove("provisional").remove("provisionalBooted").commit(); selectedProvisional=false;
    }
  }
  public synchronized void rollback(){ String bad=p.getString("provisional","");
    Set<String> q=new HashSet<>(p.getStringSet("quarantine",Collections.emptySet())); if(!bad.isEmpty())q.add(bad);
    p.edit().putStringSet("quarantine",q).remove("provisional").remove("provisionalBooted").remove("etag").commit();
    selectCurrent();
  }

  public boolean isEligibleForCheck(){return eligible;}
  public void setEligible(boolean allow) {
    HttpURLConnection cancel=null;
    synchronized(lifecycleLock){
      if(eligible==allow)return;
      eligible=allow;epoch++;
      if(!allow)cancel=activeConnection;
    }
    if(cancel!=null){
      final HttpURLConnection connection=cancel;
      new Thread(()->{try{connection.disconnect();}catch(RuntimeException ignored){}},"sur-cancel").start();
    }
  }
  private boolean allowed(long attempt){return eligible && epoch==attempt;}
  private void requireEligible(long attempt) throws InterruptedIOException {
    if(!allowed(attempt))throw new InterruptedIOException("SUR foreground idle window ended");
  }
  private HttpURLConnection open(String url,long attempt) throws IOException {
    requireEligible(attempt);
    HttpURLConnection c=http.open(url);c.setInstanceFollowRedirects(false);
    synchronized(lifecycleLock){
      if(allowed(attempt)){activeConnection=c;return c;}
    }
    c.disconnect();throw new InterruptedIOException("SUR foreground idle window ended");
  }
  private void close(HttpURLConnection c){
    synchronized(lifecycleLock){if(activeConnection==c)activeConnection=null;}
    c.disconnect();
  }
  public void checkAsync(){
    if(signingKey==null||!eligible||!workerRunning.compareAndSet(false,true))return;
    final long started=epoch;
    new Thread(()->{
      try{check();}catch(Exception e){if(allowed(started))fail();}
      finally{workerRunning.set(false);
        if(eligible && epoch!=started)checkAsync();
      }
    },"sur").start();
  }
  void fail(){ int n=p.getInt("failures",0)+1;
    p.edit().putInt("failures",n).putLong("backoffUntil",
      System.currentTimeMillis()+Math.min(THROTTLE,60_000L<<(Math.min(n-1,10)))).apply(); }

  public synchronized String check() throws Exception {
    if(signingKey==null)return "v2-unprovisioned";
    long attempt=epoch;
    if(!allowed(attempt))return "deferred-active";
    try{return checkAllowed(attempt);}
    catch(IOException e){if(!allowed(attempt))return "deferred-active";throw e;}
  }
  private String checkAllowed(long attempt) throws Exception {
    requireEligible(attempt);
    if(p.contains("provisional")) return "pending-boot";
    long now=System.currentTimeMillis();
    synchronized(ATTEMPT_LOCK){
      if(now-p.getLong("lastCheck",0)<THROTTLE) return "throttled";
      if(now<p.getLong("backoffUntil",0)) return "backoff";
      // Durably record every attempt before any network I/O, including errors
      // and deferred releases; this lock also covers Activity recreation.
      if(!p.edit().putLong("lastCheck",now).commit()) return "throttle-write-failed";
    }
    HttpURLConnection c=open(manifestUrl,attempt);
    byte[] raw; String responseEtag;
    try {
      c.setConnectTimeout(10000); c.setReadTimeout(15000);
      String etag=p.getString("etag",null); if(etag!=null) c.setRequestProperty("If-None-Match",etag);
      // deliberately NO Accept-Encoding header
      requireEligible(attempt);
      int status=c.getResponseCode();
      if(status==304){ p.edit().putInt("failures",0).apply(); return "304"; }
      if(status!=200){ fail(); return "http"; }
      responseEtag=c.getHeaderField("ETag");
      try(InputStream in=c.getInputStream()){ raw=readAll(in,256*1024); }
    } finally {close(c);}
    requireEligible(attempt);
    JSONObject m=new JSONObject(new String(raw,StandardCharsets.UTF_8));
    if(!verify(m,signingKey) || !valid(m) || !blobBase.equals(m.getString("blobBaseUrl"))){ fail(); return "untrusted"; }
    if(factory!=null&&!factory.accepts(m))return "native-apk-required";
    String gate=gates(m,now); if(gate!=null) return "gated:"+gate;
    String id=m.getString("releaseId");
    if(id.equals(p.getString("current",""))&&(factory==null||verifiedSlot(id)!=null)){ store(responseEtag,now); return "current"; }
    if(p.getStringSet("quarantine",Collections.emptySet()).contains(id)) return "quarantined";
    JSONArray files=m.getJSONArray("files"); long delta=0; List<JSONObject> missing=new ArrayList<>(), overlay=new ArrayList<>();
    for(int i=0;i<files.length();i++){ requireEligible(attempt); JSONObject f=files.getJSONObject(i);
      if(factory!=null&&!factory.changedPassive(f))continue;
      overlay.add(f);
      File object=new File(new File(root,"objects"),f.getString("sha256"));
      if(!object.isFile() || object.length()!=f.getLong("sizeBytes") || !sha256File(object).equals(f.getString("sha256"))){
        missing.add(f);delta+=f.getLong("sizeBytes");
      } }
    if(overlay.isEmpty()&&activeSlot()==null){store(responseEtag,now);return "same-native-content";}
    String blocked=policy.blocked(delta);
    if(blocked!=null) return blocked;
    // Keep the original total as the policy threshold throughout this attempt.
    // Recheck before each object and each chunk; an unplug/metered transition
    // stops this transfer, and only complete verified objects survive.
    for(JSONObject f:missing){
      requireEligible(attempt);
      blocked=policy.blocked(delta); if(blocked!=null)return blocked;
      HttpURLConnection b=open(m.getString("blobBaseUrl")+f.getString("sha256"),attempt);
      File object=new File(new File(root,"objects"),f.getString("sha256"));
      File temp=new File(object.getParentFile(),object.getName()+".partial");
      boolean completed=false;
      try {
        b.setConnectTimeout(10000); b.setReadTimeout(30000);
        requireEligible(attempt);
        if(b.getResponseCode()!=200){ fail(); return "blob-http"; }
        long size=f.getLong("sizeBytes"), count=0;
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        try(InputStream in=b.getInputStream();OutputStream out=new FileOutputStream(temp)){
          byte[] buffer=new byte[64*1024];
          while(true){
            requireEligible(attempt);
            blocked=policy.blocked(delta); if(blocked!=null)return blocked;
            int n=in.read(buffer); requireEligible(attempt); if(n<0)break; if(n==0)continue;
            count+=n;if(count>size){fail();return "corrupt";}
            out.write(buffer,0,n);digest.update(buffer,0,n);
          }
        }
        StringBuilder hex=new StringBuilder();
        for(byte v:digest.digest())hex.append(String.format("%02x",v));
        if(count!=size || !hex.toString().equals(f.getString("sha256"))){fail();return "corrupt";}
        if(factory!=null&&!factory.matchesPassiveMagic(f.getString("path"),temp)){fail();return "unsafe-passive";}
        Files.move(temp.toPath(),object.toPath(),StandardCopyOption.REPLACE_EXISTING,StandardCopyOption.ATOMIC_MOVE);
        completed=true;
      } finally {close(b);if(!completed)Files.deleteIfExists(temp.toPath());}
    }
    requireEligible(attempt);
    File slot=slot(id); slot.mkdirs();
    Files.deleteIfExists(new File(slot,".complete").toPath());
    for(JSONObject f:overlay){ requireEligible(attempt);
      File dst=new File(slot,f.getString("path"));
      if(!dst.getCanonicalPath().startsWith(slot.getCanonicalPath()+File.separator)){ fail(); return "escape"; }
      dst.getParentFile().mkdirs();
      File object=new File(new File(root,"objects"),f.getString("sha256"));
      if(factory!=null&&!factory.matchesPassiveMagic(f.getString("path"),object)){fail();return "unsafe-passive";}
      Files.copy(object.toPath(),dst.toPath(),StandardCopyOption.REPLACE_EXISTING); }
    requireEligible(attempt);
    if(factory!=null){
      if(!factory.verifySlot(m,slot)){fail();return "unsafe-passive";}
      Files.write(new File(slot,".signed-manifest.json").toPath(),raw);
    }
    Files.write(new File(slot,".complete").toPath(),new byte[0]); // complete LAST
    p.edit().putString("provisional",id).putInt("pendingBuild",m.getInt("buildNumber"))
      .putLong("healthTimeoutMs",m.getJSONObject("health").getLong("timeoutMs"))
      .putString("etag",responseEtag).putLong("lastCheck",now).putInt("failures",0).commit();
    return "staged"; }
  void store(String etag,long now){ p.edit().putString("etag",etag)
      .putLong("lastCheck",now).putInt("failures",0).apply(); }

  static boolean verify(JSONObject m){ return verify(m,productionKey()); }
  static boolean verify(JSONObject m,PublicKey key){
    try{ JSONObject s=m.getJSONObject("signature");
      if(!"ecdsa-p256-sha256".equals(s.getString("algorithm"))||!KEY_ID.equals(s.getString("keyId"))) return false;
      byte[] sig=Base64.decode(s.getString("value"),Base64.DEFAULT); if(!isDer(sig)) return false;
      JSONObject copy=new JSONObject(m.toString()); copy.remove("signature");
      Signature v=Signature.getInstance("SHA256withECDSA"); v.initVerify(key);
      v.update(canonical(copy).getBytes(StandardCharsets.UTF_8)); return v.verify(sig);
    }catch(Exception e){ return false; } }
  static boolean isDer(byte[] b){ if(b.length<8||b.length>72||b[0]!=0x30||b[1]!=b.length-2) return false;
    int p=2; for(int n=0;n<2;n++){ if(p+2>b.length||b[p]!=2) return false; int l=b[p+1];
      if(l<=0||l>33||p+2+l>b.length||(b[p+2]&0x80)!=0) return false; p+=2+l; } return p==b.length; }
  static final Set<String> TOP=new HashSet<>(Arrays.asList("schemaVersion appId channel releaseId version buildNumber createdAt expiresAt minNativeVersion minSurVersion bridge entrypoint blobBaseUrl files totalSizeBytes rollout health signature".split(" ")));
  static boolean valid(JSONObject m){
    try{ for(Iterator<String> i=m.keys();i.hasNext();) if(!TOP.contains(i.next())) return false;
      if(m.getInt("schemaVersion")!=2||!"marmaladeum".equals(m.getString("appId"))) return false;
      if(!m.getString("releaseId").matches("[A-Za-z0-9][A-Za-z0-9._-]{0,127}") || m.getString("releaseId").contains("..")) return false;
      if(!"index.html".equals(m.getString("entrypoint")) || m.getLong("totalSizeBytes")<0) return false;
      if(!m.getString("blobBaseUrl").startsWith("https://")||!m.getString("blobBaseUrl").endsWith("/")) return false;
      JSONArray f=m.getJSONArray("files"); if(f.length()<1||f.length()>4096) return false;
      Set<String> seen=new HashSet<>(); long total=0; boolean entry=false;
      for(int i=0;i<f.length();i++){ JSONObject x=f.getJSONObject(i); String path=x.getString("path");
        if(path.startsWith("/")||path.contains("\\")||path.contains("//")) return false;
        for(String s:path.split("/")) if(s.isEmpty()||s.equals(".")||s.equals("..")) return false;
        if(!seen.add(path.toLowerCase())) return false;
        if(!x.getString("sha256").matches("[0-9a-f]{64}")) return false;
        long size=x.getLong("sizeBytes");
        if(size<0 || size>Integer.MAX_VALUE || total>Long.MAX_VALUE-size) return false;
        total+=size; if(path.equals(m.getString("entrypoint"))) entry=true; }
      return entry && total==m.getLong("totalSizeBytes");
    }catch(Exception e){ return false; } }
  String gates(JSONObject m,long now) throws Exception {
    if(!"stable".equals(m.getString("channel"))) return "channel";
    int nextBuild=m.getInt("buildNumber"), currentBuild=p.getInt("buildNumber",0);
    if(nextBuild<currentBuild || (nextBuild==currentBuild && !m.getString("releaseId").equals(p.getString("current","")))) return "downgrade";
    JSONObject br=m.getJSONObject("bridge"); if(1<br.getInt("min")||1>br.getInt("max")) return "bridge";
    if(versionLess("1.0.0",m.getString("minNativeVersion")) || versionLess("0.1.0",m.getString("minSurVersion"))) return "native-too-old";
    if(!m.isNull("expiresAt")){ SimpleDateFormat f=new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'",Locale.US);
      f.setTimeZone(TimeZone.getTimeZone("UTC")); f.setLenient(false);
      if(f.parse(m.getString("expiresAt")).getTime()<=now) return "expired"; }
    byte[] h=MessageDigest.getInstance("SHA-256").digest(
      (p.getString("installId","")+":"+m.getString("releaseId")).getBytes(StandardCharsets.UTF_8));
    long bucket=((h[0]&0xffL)<<24)|((h[1]&0xffL)<<16)|((h[2]&0xffL)<<8)|(h[3]&0xffL);
    if(bucket%100>=m.getJSONObject("rollout").getInt("percent")) return "rollout";
    return null; }
  static boolean versionLess(String actual,String required) {
    if(!required.matches("[0-9]{1,8}\\.[0-9]{1,8}\\.[0-9]{1,8}")) return true;
    String[] a=actual.split("\\."), b=required.split("\\.");
    for(int i=0;i<3;i++){ int x=Integer.parseInt(a[i]),y=Integer.parseInt(b[i]); if(x!=y)return x<y; }
    return false;
  }
  static String sha256File(File f) throws Exception {
    MessageDigest md=MessageDigest.getInstance("SHA-256");
    try(InputStream in=new FileInputStream(f)){byte[] b=new byte[8192]; int n;
      while((n=in.read(b))!=-1)md.update(b,0,n);}
    StringBuilder s=new StringBuilder(); for(byte b:md.digest())s.append(String.format("%02x",b));
    return s.toString();
  }
  static String sha256(byte[] d) throws Exception { StringBuilder s=new StringBuilder();
    for(byte b:MessageDigest.getInstance("SHA-256").digest(d)) s.append(String.format("%02x",b)); return s.toString(); }
  static byte[] readAll(InputStream in,int max) throws Exception { ByteArrayOutputStream o=new ByteArrayOutputStream();
    byte[] b=new byte[8192]; int n; while((n=in.read(b))>0){ o.write(b,0,n); if(o.size()>max) throw new IOException("too large"); } return o.toByteArray(); }
  // Canonical JSON: sorted keys (UTF-16), safe ints only — must match shared/sur.mjs
  static String canonical(Object v) throws Exception {
    if(v==null||v==JSONObject.NULL) return "null";
    if(v instanceof Boolean) return v.toString();
    if(v instanceof Integer||v instanceof Long) return v.toString();
    if(v instanceof Number) throw new IllegalArgumentException("non-integer in signed manifest");
    if(v instanceof String){ String s=(String)v; StringBuilder o=new StringBuilder("\"");
      for(int i=0;i<s.length();i++){ char c=s.charAt(i);
        if(c=='"')o.append("\\\""); else if(c=='\\')o.append("\\\\");
        else if(c=='\b')o.append("\\b"); else if(c=='\f')o.append("\\f");
        else if(c=='\n')o.append("\\n"); else if(c=='\r')o.append("\\r");
        else if(c=='\t')o.append("\\t"); else if(c<0x20)o.append(String.format("\\u%04x",(int)c));
        else o.append(c); } return o.append('"').toString(); }
    if(v instanceof JSONArray){ JSONArray a=(JSONArray)v; List<String> x=new ArrayList<>();
      for(int i=0;i<a.length();i++) x.add(canonical(a.get(i))); return "["+String.join(",",x)+"]"; }
    JSONObject o=(JSONObject)v; List<String> ks=new ArrayList<>();
    for(Iterator<String> i=o.keys();i.hasNext();) ks.add(i.next()); Collections.sort(ks);
    List<String> x=new ArrayList<>(); for(String k:ks) x.add(canonical(k)+":"+canonical(o.get(k)));
    return "{"+String.join(",",x)+"}"; }
}
