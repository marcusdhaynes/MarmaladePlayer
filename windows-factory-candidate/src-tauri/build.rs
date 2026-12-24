use std::{fs,path::{Path,PathBuf}};
fn walk(root:&Path,dir:&Path,names:&mut Vec<String>){
 for entry in fs::read_dir(dir).expect("staged native web directory"){
  let e=entry.expect("asset entry");let typ=e.file_type().unwrap();let path=e.path();
  assert!(!typ.is_symlink(),"unexpected symlink");
  if typ.is_dir(){walk(root,&path,names);}
  else if typ.is_file(){let rel=path.strip_prefix(root).unwrap().components().map(|x|x.as_os_str().to_str().unwrap()).collect::<Vec<_>>().join("/");
   assert!(!rel.contains(['\\',':','\0','%'])&&rel.len()<=512&&!rel.split('/').any(|x|x.is_empty()||x=="."||x==".."),"unsafe asset path");
   names.push(rel);
  }else{panic!("nonregular asset")}
 }
}
fn main(){
 let root=PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").unwrap()).join("../../desktop/web");
 println!("cargo:rerun-if-changed={}",root.display());
 let mut names=Vec::new();walk(&root,&root,&mut names);names.sort();
 assert!(names.iter().any(|n|n=="index.html")&&names.iter().any(|n|n=="native-build-info.json")&&names.iter().any(|n|n=="vendor/libav-wasm/libav.wasm"),"incomplete native factory assets");
 let output=format!("const ASSETS:&[&str]=&{:?};\n",names);
 fs::write(PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("factory-assets.rs"),output).unwrap();
 tauri_build::build()
}
