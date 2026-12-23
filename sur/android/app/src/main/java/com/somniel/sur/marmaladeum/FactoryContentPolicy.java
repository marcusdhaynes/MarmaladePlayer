package com.somniel.sur.marmaladeum;

import android.content.Context;
import android.graphics.BitmapFactory;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.json.*;

/** Factory APK controls all executable/interface bytes. Only existing inert
 * raster images can be replaced by an app-scoped signed v2 content manifest. */
final class FactoryContentPolicy {
  static final String ASSET="sur-v2-factory.json";
  private final Map<String,JSONObject> files=new HashMap<>();
  final String fingerprint;
  FactoryContentPolicy(byte[] raw) throws Exception {
    JSONObject inventory=new JSONObject(new String(raw,StandardCharsets.UTF_8));
    if(inventory.getInt("schemaVersion")!=1)throw new IOException("factory schema");
    JSONArray list=inventory.getJSONArray("files");
    if(list.length()<1||list.length()>4096)throw new IOException("factory inventory size");
    Set<String> folded=new HashSet<>();
    for(int i=0;i<list.length();i++){
      JSONObject f=list.getJSONObject(i);String path=f.getString("path");
      if(!safePath(path)||!folded.add(path.toLowerCase(Locale.ROOT))||
          !f.getString("sha256").matches("[0-9a-f]{64}")||f.getLong("sizeBytes")<0)
        throw new IOException("factory inventory");
      files.put(path,f);
    }
    if(!files.containsKey("index.html")||!files.containsKey("sur-bridge.js"))throw new IOException("factory code absent");
    fingerprint=SurUpdater.sha256(raw);
  }
  static FactoryContentPolicy load(Context c){
    try(InputStream in=c.getAssets().open(ASSET)){return new FactoryContentPolicy(SurUpdater.readAll(in,256*1024));}
    catch(Exception e){return null;}
  }
  static boolean safePath(String path){
    if(path==null||path.length()>512||!path.matches("[A-Za-z0-9_./-]+")||path.startsWith("/")||path.endsWith("/"))return false;
    for(String part:path.split("/"))if(part.isEmpty()||part.startsWith("."))return false;
    return true;
  }
  boolean isPassive(String path){
    if(!files.containsKey(path))return false;
    // No SVG, CSS, JS, HTML, WASM, JSON, fonts, media decoder code or new paths.
    return path.matches("(?i).+\\.(png|jpe?g|webp)");
  }
  boolean unchanged(JSONObject f)throws Exception{
    JSONObject original=files.get(f.getString("path"));
    return original!=null&&f.getLong("sizeBytes")==original.getLong("sizeBytes")&&
      f.getString("sha256").equals(original.getString("sha256"));
  }
  boolean changedPassive(JSONObject f)throws Exception{return isPassive(f.getString("path"))&&!unchanged(f);}
  boolean accepts(JSONObject m){
    try{
      JSONArray list=m.getJSONArray("files");if(list.length()!=files.size())return false;
      Set<String> seen=new HashSet<>();
      for(int i=0;i<list.length();i++){
        JSONObject f=list.getJSONObject(i);String path=f.getString("path");
        if(!safePath(path)||!files.containsKey(path)||!seen.add(path))return false;
        if(!unchanged(f)&&(!isPassive(path)||f.getLong("sizeBytes")>25L*1024*1024||f.getLong("sizeBytes")<12))return false;
      }
      return true;
    }catch(Exception e){return false;}
  }
  boolean matchesPassiveMagic(String path,File file)throws IOException{
    if(!isPassive(path)||!file.isFile())return false;
    byte[] first=new byte[12];
    try(InputStream in=new FileInputStream(file)){
      int p=0;while(p<first.length){int n=in.read(first,p,first.length-p);if(n<1)return false;p+=n;}
    }
    String lower=path.toLowerCase(Locale.ROOT);
    String type;
    if(lower.endsWith(".png")){if(!((first[0]&255)==137&&first[1]=='P'&&first[2]=='N'&&first[3]=='G'&&first[4]==13&&first[5]==10&&first[6]==26&&first[7]==10))return false;type="image/png";}
    else if(lower.endsWith(".jpg")||lower.endsWith(".jpeg")){if(!((first[0]&255)==255&&(first[1]&255)==216&&(first[2]&255)==255))return false;type="image/jpeg";}
    else{if(!(lower.endsWith(".webp")&&first[0]=='R'&&first[1]=='I'&&first[2]=='F'&&first[3]=='F'&&first[8]=='W'&&first[9]=='E'&&first[10]=='B'&&first[11]=='P'))return false;type="image/webp";}
    BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;
    BitmapFactory.decodeFile(file.getAbsolutePath(),opts);
    return type.equals(opts.outMimeType)&&opts.outWidth>0&&opts.outHeight>0&&
      opts.outWidth<=8192&&opts.outHeight<=8192&&(long)opts.outWidth*opts.outHeight<=32L*1024*1024;
  }
  boolean verifySlot(JSONObject m,File slot)throws Exception{
    if(!accepts(m))return false;
    JSONArray list=m.getJSONArray("files");
    for(int i=0;i<list.length();i++){
      JSONObject f=list.getJSONObject(i);if(!changedPassive(f))continue;
      String path=f.getString("path");File object=new File(slot,path);
      if(!object.getCanonicalPath().startsWith(slot.getCanonicalPath()+File.separator)||
        object.length()!=f.getLong("sizeBytes")||!matchesPassiveMagic(path,object)||
        !SurUpdater.sha256File(object).equals(f.getString("sha256")))return false;
    }
    return true;
  }
}
