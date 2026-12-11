/* Experimental movie-audio evidence provider. No microphone, upload, video
 * re-encoding or playback-clock changes. All decode/inference is in a worker.
 * Silero v5 (MIT) and ONNX Runtime Web are staged as pinned local assets.
 */
import createFFmpegCore from './vendor/libav-wasm/ffmpeg-core/ffmpeg-core.js';
import * as ort from './vendor/libav-wasm/subtitle-vad/ort.wasm.min.mjs';
const base=new URL('./vendor/libav-wasm/subtitle-vad/',self.location.href);
ort.env.wasm.wasmPaths=base.href;ort.env.wasm.numThreads=1;
const sampleRate=16000,frameSize=512,contextSize=64,frameSeconds=frameSize/sampleRate;
let busy=false;
function windows(duration){
 // Six independent windows when possible, each including 30 s of search
 // padding either side of a 40 s analysis region. Short clips are sampled
 // contiguously; the aligner rejects insufficient independent evidence.
 const size=106,count=Math.min(8,Math.floor(duration/size));
 if(count<4)return [];
 return Array.from({length:count},(_,i)=>({start:(duration-size)*i/(count-1),seconds:size}));
}
async function analyse(file,duration,trackIndex,trackCount){
 if(!(file instanceof Blob)||!Number.isFinite(duration)||duration<424||duration>43200)throw Error('Insufficient movie duration for independent speech windows');
 const wasm=new URL('./vendor/libav-wasm/ffmpeg-core/ffmpeg-core.wasm',self.location.href).href;
 const core=await createFFmpegCore({locateFile:path=>path.endsWith('.wasm')?wasm:path,
  mainScriptUrlOrBlob:new URL('./vendor/libav-wasm/ffmpeg-core/ffmpeg-core.js',self.location.href).href+'#'+btoa(JSON.stringify({wasmURL:wasm}))});
 core.FS.mkdir('/input');core.FS.mount(core.FS.filesystems.WORKERFS,{blobs:[{name:'movie',data:file}]},'/input');
 // Read structured ffprobe output from the WASM filesystem, not the
 // console logger (whose stdout chunks and line boundaries are unspecified).
 const logs=[],probe='/audio-probe.json';
 core.setLogger(({message})=>{if(logs.length<12)logs.push(String(message).slice(0,160));});
 let audioTracks=0;
 try{
  core.ffprobe('-v','error','-select_streams','a','-show_entries','stream=index,codec_type','-of','json','-o',probe,'/input/movie');
  const ret=core.ret;core.reset();
  // @ffmpeg/core 0.12.10 can return -1 after a successful ffprobe
  // (upstream issue #817). Accept only a fresh, valid structured report.
  if(ret!==0&&ret!==-1)throw Error('ffprobe exit '+ret);
  const report=JSON.parse(core.FS.readFile(probe,{encoding:'utf8'}));
  if(report.error||!Array.isArray(report.streams)||logs.some(Boolean))throw Error('Invalid audio probe report');
  audioTracks=Array.isArray(report.streams)?report.streams.filter(s=>Number.isInteger(s.index)&&s.codec_type==='audio').length:0;
  if(!audioTracks)throw Error('No audio streams in probe report');
 }catch(error){throw Error('Movie audio probe failed: '+String(error?.message||error)+' '+logs.join(' ').slice(-140));}
 finally{try{core.FS.unlink(probe);}catch{}}
 let index=0;
 if(audioTracks!==1){
  if(trackCount!==audioTracks||!Number.isInteger(trackIndex)||trackIndex<0||trackIndex>=audioTracks)throw Error('Active movie audio track is ambiguous');
  index=trackIndex;
 }
 const session=await ort.InferenceSession.create(new URL('silero_vad_v5.onnx',base).href,{executionProviders:['wasm']});
 const speech=[],coverage=[];
 try{
  for(const region of windows(duration)){
   const out='/speech.f32';
   try{
    core.setLogger(()=>{});
    core.exec('-hide_banner','-loglevel','error','-ss',String(region.start),'-i','/input/movie','-t',String(region.seconds),'-map','0:a:'+index,'-vn','-sn','-dn','-af','aresample=16000:async=1:first_pts=0','-ac','1','-ar','16000','-c:a','pcm_f32le','-f','f32le','-y',out);
    const status=core.ret;core.reset();
    if(status!==0)continue;
    const bytes=core.FS.readFile(out),pcm=new Float32Array(bytes.buffer,bytes.byteOffset,Math.floor(bytes.byteLength/4));
    if(Math.abs(pcm.length/sampleRate-region.seconds)>.5)continue;
    let hidden=new Float32Array(256),context=new Float32Array(contextSize),begin=null,lastPositive=null;
    const segments=[];
    for(let offset=0;offset+frameSize<=pcm.length;offset+=frameSize){
     const input=new Float32Array(contextSize+frameSize);
     input.set(context);input.set(pcm.subarray(offset,offset+frameSize),contextSize);
     const outputs=await session.run({input:new ort.Tensor('float32',input,[1,input.length]),state:new ort.Tensor('float32',hidden,[2,1,128]),sr:new ort.Tensor('int64',BigInt64Array.of(16000n),[])});
     hidden=new Float32Array(outputs.stateN.data);context=input.slice(-contextSize);
     const p=Number(outputs.output.data[0]),time=region.start+offset/sampleRate;
     if(!Number.isFinite(p))throw Error('Invalid speech probability');
     if(p>=.5){if(begin===null)begin=time;lastPositive=time+frameSeconds;}
     if(begin!==null&&time-lastPositive>=.22){
      if(lastPositive-begin>=.22)segments.push({start:begin,end:lastPositive});
      begin=null;lastPositive=null;
     }
    }
    if(begin!==null&&lastPositive-begin>=.22)segments.push({start:begin,end:lastPositive});
    coverage.push({start:region.start,end:region.start+pcm.length/sampleRate});
    speech.push(...segments);
    self.postMessage({type:'progress',completed:coverage.length,total:windows(duration).length});
   }finally{try{core.FS.unlink(out);}catch{}}
  }
 }finally{await session.release();}
 if(coverage.length<4||speech.length<25)throw Error('Not enough usable dialogue evidence');
 return {speech,coverage};
}
self.onmessage=async({data})=>{
 if(busy)return;busy=true;
 try{const result=await analyse(data.file,data.duration,data.trackIndex,data.trackCount);self.postMessage({type:'result',...result});}
 catch(error){self.postMessage({type:'error',message:String(error?.message||error).slice(0,240)});}
 finally{busy=false;}
};