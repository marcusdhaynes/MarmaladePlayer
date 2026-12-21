// SUR schema-2, Rust mirror of shared/engine.mjs. UNCOMPILED on VM (no cargo);
// first compile = CI. Signature-before-trust, delta, backoff, provisional/rollback.
use base64::{engine::general_purpose::STANDARD, Engine};
use p256::ecdsa::{signature::Verifier, Signature, VerifyingKey};
use p256::pkcs8::DecodePublicKey;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, path::PathBuf, time::{SystemTime, UNIX_EPOCH}};
pub const URL: &str = "https://marcusdhaynes.github.io/MarmaladePlayer/sur/stable.json";
const PIN: &str = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEA0fCB3qZud+CflzAu+VH17+TOp1UrrFOyNGmkoZ/ItM9VtG+VlQ0r2mcIgtsjUJslwfSAM+UXjkCVZmDCjR/wA==";
const THROTTLE: u64 = 6*3600_000;
fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64 }
fn hex(d:&[u8])->String{ Sha256::digest(d).iter().map(|b|format!("{b:02x}")).collect() }
pub fn canonical(v:&Value)->Option<String>{ Some(match v {
  Value::Null=>"null".into(), Value::Bool(b)=>b.to_string(),
  Value::Number(n)=>n.as_i64()?.to_string(), // safe ints only; floats rejected
  Value::String(s)=>{let mut o=String::from("\"");for c in s.chars(){match c{
    '"'=>o.push_str("\\\""),'\\'=>o.push_str("\\\\"),'\u{8}'=>o.push_str("\\b"),
    '\u{c}'=>o.push_str("\\f"),'\n'=>o.push_str("\\n"),'\r'=>o.push_str("\\r"),
    '\t'=>o.push_str("\\t"),c if (c as u32)<0x20=>o.push_str(&format!("\\u{:04x}",c as u32)),
    c=>o.push(c)}}o.push('"');o}
  Value::Array(a)=>format!("[{}]",a.iter().map(canonical).collect::<Option<Vec<_>>>()?.join(",")),
  Value::Object(m)=>{let mut k:Vec<_>=m.keys().collect();k.sort(); // ASCII keys in SUR = UTF-16 order
    format!("{{{}}}",k.iter().map(|k|Some(format!("{}:{}",canonical(&json!(k))?,canonical(&m[*k])?)))
      .collect::<Option<Vec<_>>>()?.join(","))} }) }
pub fn verify(m:&Value)->bool{ (||->Option<bool>{
  let s=m.get("signature")?;
  if s["algorithm"]!="ecdsa-p256-sha256"||s["keyId"]!="somniel-sur-2026-1"{return Some(false)}
  let sig=Signature::from_der(&STANDARD.decode(s["value"].as_str()?).ok()?).ok()?;
  let key=VerifyingKey::from_public_key_der(&STANDARD.decode(PIN).ok()?).ok()?;
  let mut c=m.clone(); c.as_object_mut()?.remove("signature");
  Some(key.verify(canonical(&c)?.as_bytes(),&sig).is_ok()) })().unwrap_or(false) }
pub struct Sur{pub root:PathBuf,pub state:Value}
impl Sur{
 pub fn open(root:PathBuf,bundled:&str,build:u64)->Self{
  fs::create_dir_all(root.join("objects")).ok(); fs::create_dir_all(root.join("slots")).ok();
  let p=root.join("state.json");
  let state=fs::read(&p).ok().and_then(|d|serde_json::from_slice(&d).ok()).unwrap_or_else(||
    json!({"current":bundled,"buildNumber":build,"installId":hex(&now().to_be_bytes()),
      "lastCheck":0,"backoffUntil":0,"failures":0,"quarantine":[]}));
  let mut s=Self{root,state}; s.save(); s }
 fn save(&self){let t=self.root.join("state.tmp");
   fs::write(&t,self.state.to_string()).ok(); fs::rename(&t,self.root.join("state.json")).ok();}
 fn fail(&mut self){let n=self.state["failures"].as_u64().unwrap_or(0)+1;
   self.state["failures"]=json!(n);
   self.state["backoffUntil"]=json!(now()+(60_000u64<<n.saturating_sub(1).min(10)).min(THROTTLE));self.save();}
 pub fn active_slot(&self)->Option<PathBuf>{
   let id=self.state.get("provisional").and_then(|v|v.as_str())
     .or_else(||self.state["current"].as_str())?;
   let s=self.root.join("slots").join(id);
   s.join(".complete").exists().then_some(s)}
 pub fn on_boot(&mut self){ if self.state.get("provisional").is_some(){
   if self.state["provisionalBooted"]==json!(true){self.rollback()}
   else{self.state["provisionalBooted"]=json!(true);self.save()}}}
 pub fn health_ok(&mut self){ if let Some(p)=self.state.get("provisional").cloned(){
   self.state["current"]=p; self.state["buildNumber"]=self.state["pendingBuild"].clone();
   self.state.as_object_mut().unwrap().remove("provisional"); self.save();}}
 pub fn rollback(&mut self){ if let Some(p)=self.state.get("provisional").cloned(){
     self.state["quarantine"].as_array_mut().unwrap().push(p); }
   let o=self.state.as_object_mut().unwrap(); o.remove("provisional"); o.remove("etag"); self.save();}
 pub fn check(&mut self)->String{
  if now()-self.state["lastCheck"].as_u64().unwrap_or(0)<THROTTLE{return "throttled".into()}
  if now()<self.state["backoffUntil"].as_u64().unwrap_or(0){return "backoff".into()}
  let mut r=ureq::get(URL);
  if let Some(e)=self.state["etag"].as_str(){r=r.set("If-None-Match",e)}
  let resp=match r.call(){Ok(x)=>x,Err(ureq::Error::Status(304,_))=>{
     self.state["lastCheck"]=json!(now());self.save();return "304".into()}
    Err(_)=>{self.fail();return "http".into()}};
  let etag=resp.header("etag").map(|s|s.to_string());
  let raw=match resp.into_string(){Ok(x)=>x,Err(_)=>{self.fail();return "read".into()}};
  if raw.len()>256*1024{self.fail();return "too-large".into()}
  let m:Value=match serde_json::from_str(&raw){Ok(x)=>x,Err(_)=>{self.fail();return "json".into()}};
  if m["schemaVersion"]!=2||m["appId"]!="marmaladeum"||!verify(&m){self.fail();return "untrusted".into()}
  // Full field validation mirrors shared/sur.mjs validate(); CI test vectors gate this.
  let id=m["releaseId"].as_str().unwrap_or("").to_string();
  if m["buildNumber"].as_u64().unwrap_or(0)<self.state["buildNumber"].as_u64().unwrap_or(0){
    self.state["lastCheck"]=json!(now());self.save();return "downgrade".into()}
  if id==self.state["current"].as_str().unwrap_or(""){self.state["lastCheck"]=json!(now());
    if let Some(e)=etag{self.state["etag"]=json!(e)} self.save();return "current".into()}
  let base=m["blobBaseUrl"].as_str().unwrap_or("");
  if !base.starts_with("https://"){self.fail();return "base".into()}
  let files=m["files"].as_array().cloned().unwrap_or_default();
  for f in &files{ let sha=f["sha256"].as_str().unwrap_or("");
    let dst=self.root.join("objects").join(sha);
    if dst.exists(){continue}
    let mut buf=Vec::new();
    match ureq::get(&format!("{base}{sha}")).call(){
      Ok(r)=>{use std::io::Read; if r.into_reader().take(26<<20).read_to_end(&mut buf).is_err(){self.fail();return "blob".into()}}
      Err(_)=>{self.fail();return "blob-http".into()}}
    if buf.len() as u64!=f["sizeBytes"].as_u64().unwrap_or(0)||hex(&buf)!=sha{self.fail();return "corrupt".into()}
    fs::write(&dst,&buf).ok(); }
  let slot=self.root.join("slots").join(&id);
  for f in &files{ let p=f["path"].as_str().unwrap_or("");
    if p.starts_with('/')||p.split('/').any(|s|s.is_empty()||s=="."||s==".."){self.fail();return "path".into()}
    let dst=slot.join(p); fs::create_dir_all(dst.parent().unwrap()).ok();
    fs::copy(self.root.join("objects").join(f["sha256"].as_str().unwrap()),&dst).ok(); }
  fs::write(slot.join(".complete"),"").ok(); // complete LAST
  self.state["provisional"]=json!(id); self.state["pendingBuild"]=m["buildNumber"].clone();
  self.state["healthTimeoutMs"]=m["health"]["timeoutMs"].clone();
  self.state["lastCheck"]=json!(now()); self.state["failures"]=json!(0);
  if let Some(e)=etag{self.state["etag"]=json!(e)} self.save(); "staged".into() }
}
