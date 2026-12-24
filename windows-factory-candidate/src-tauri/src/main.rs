#![cfg_attr(not(debug_assertions),windows_subsystem="windows")]
// Factory-only candidate reuses the exact normal desktop packager. No SUR
// engine, network updater, filesystem bridge or separate media implementation.
use std::borrow::Cow;
use tauri::{http::{Uri,Method,StatusCode,header},Url};
include!(concat!(env!("OUT_DIR"),"/factory-assets.rs"));

fn origin(uri:&Uri)->bool{
 let scheme=uri.scheme_str().unwrap_or("");let authority=uri.authority().map(|a|a.as_str()).unwrap_or("");
 (scheme=="tauri"&&authority=="localhost")||(cfg!(windows)&&scheme=="http"&&authority=="tauri.localhost")
}
fn path(raw:&str)->Option<String>{
 let p=raw.strip_prefix('/')?;if p.is_empty(){return Some("index.html".into())}
 let mut out=Vec::new();let b=p.as_bytes();let mut i=0;
 while i<b.len(){if b[i]==b'%'{
  if i+2>=b.len(){return None}
  let h=(b[i+1] as char).to_digit(16)?;let l=(b[i+2] as char).to_digit(16)?;out.push(((h<<4)|l) as u8);i+=3;
 }else{out.push(b[i]);i+=1}}
 let p=String::from_utf8(out).ok()?;
 if p.contains(['\\',':','\0','%'])||p.len()>512||p.split('/').any(|s|s.is_empty()||s=="."||s==".."){return None}
 Some(p)
}
fn asset_allowed(raw:&str)->bool{path(raw).map(|p|ASSETS.binary_search(&p.as_str()).is_ok()).unwrap_or(false)}
fn navigate(url:&Url)->bool{
 let exact=(url.scheme()=="tauri"&&url.host_str()==Some("localhost"))||(cfg!(windows)&&url.scheme()=="http"&&url.host_str()==Some("tauri.localhost"));
 exact&&url.port().is_none()&&url.username().is_empty()&&url.password().is_none()&&matches!(url.path(),"/"|"/index.html")
}
fn main(){
 tauri::Builder::default()
 .setup(|app|{
  tauri::WebviewWindowBuilder::new(app,"main",tauri::WebviewUrl::App("index.html".into()))
   .title("Marmaladeum").inner_size(1200.,780.).min_inner_size(360.,480.).resizable(true)
   .on_navigation(navigate)
   .on_new_window(|_,_|tauri::webview::NewWindowResponse::Deny)
   .on_web_resource_request(|req,res|{
    // Tauri's built-in local asset handler embeds factory resources; never
    // expose SPA fallback for unknown filenames or file/drive/traversal paths.
    if !origin(req.uri())||!matches!(*req.method(),Method::GET|Method::HEAD)||!asset_allowed(req.uri().path()){
     *res.status_mut()=StatusCode::FORBIDDEN;
     res.headers_mut().clear();res.headers_mut().insert(header::CACHE_CONTROL,header::HeaderValue::from_static("no-store"));
     res.headers_mut().insert(header::CONTENT_TYPE,header::HeaderValue::from_static("text/plain"));
     *res.body_mut()=Cow::Borrowed(b"");
    }
   }).build()?;
  Ok(())
 })
 .run(tauri::generate_context!()).expect("Marmaladeum factory-only shell");
}
#[cfg(test)]
mod factory_tests{
 use super::*;
 #[test]fn paths(){assert_eq!(path("/").as_deref(),Some("index.html"));for bad in ["/../a","/%2e%2e/a","/a%5cb","/C:%5cx","//x","/%00x","/a%252ex","/a//b"]{assert!(path(bad).is_none(),"{bad}")}}
 #[test]fn origin_policy(){if cfg!(windows){assert!(origin(&"http://tauri.localhost/index.html".parse().unwrap()));assert!(navigate(&"http://tauri.localhost/index.html?room=ABCD1234".parse().unwrap()));}
 for bad in ["http://tauri.localhost.evil.invalid/","http://a@tauri.localhost/","http://tauri.localhost:88/","https://tauri.localhost/","file:///C:/Windows/system.ini"]{if let Ok(uri)=bad.parse::<Uri>(){assert!(!origin(&uri),"{bad}");}assert!(!navigate(&bad.parse().unwrap()),"{bad}");}}
 #[test]fn inventory(){for good in ["/","/index.html","/desktop-native-window.js","/native-build-info.json","/vendor/libav-wasm/libav.wasm","/internet-sync.js"]{assert!(asset_allowed(good),"{good}")}
 for bad in ["/../README.md","/C:/Windows/system.ini","/sur/slots/current/index.html","/desktop-native-window.js/unknown","/not-an-app-file.txt"]{assert!(!asset_allowed(bad),"{bad}");}}
}
