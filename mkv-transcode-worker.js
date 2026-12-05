/* Local-only, independently decodable H.264/AAC fragments.
 * FFmpeg runs in this dedicated worker; input is random access, output is
 * bounded to a short clip, never an entire movie. No media leaves the device.
 */
import createFFmpegCore from './vendor/libav-wasm/ffmpeg-core/ffmpeg-core.js';
let core, input='/input/source.mkv', busy=false, sourceOptions, activeFormat=null;
const MiB=1024*1024;
function mountNative(url,length){
  const address=new URL(url);
  if(address.protocol!=='http:'||address.hostname!=='127.0.0.1'||address.port!=='18761'||
     !/^\/video\/\d+$/.test(address.pathname)||!/^[a-f0-9]{64}$/.test(address.searchParams.get('key')||'')||
     !Number.isSafeInteger(length)||length<=0)throw Error('Invalid local media source');
  // A sparse MEMFS node supplies stat/seek, but reads only requested ranges.
  core.FS.createDataFile('/input','source.mkv',new Uint8Array(0),true,false);
  const node=core.FS.lookupPath(input).node;
  node.usedBytes=length;
  let cached=null, cachedStart=-1;
  const readRange=position=>{
    const start=Math.floor(position/MiB)*MiB,end=Math.min(length-1,start+MiB-1);
    const xhr=new XMLHttpRequest();
    xhr.open('GET',address.href,false);
    xhr.responseType='arraybuffer';
    xhr.setRequestHeader('Range','bytes='+start+'-'+end);
    xhr.send();
    if(xhr.status!==206||xhr.getResponseHeader('Content-Range')!=='bytes '+start+'-'+end+'/'+length||
       !xhr.response||xhr.response.byteLength!==end-start+1)throw Error('Invalid local media byte range');
    cached=new Uint8Array(xhr.response);cachedStart=start;
  };
  node.stream_ops={...node.stream_ops,
    read(stream,buffer,offset,count,position){
      const n=Math.min(count,Math.max(0,length-position));let copied=0;
      while(copied<n){
        const pos=position+copied;
        if(!cached||pos<cachedStart||pos>=cachedStart+cached.length)readRange(pos);
        const start=pos-cachedStart,take=Math.min(n-copied,cached.length-start);
        buffer.set(cached.subarray(start,start+take),offset+copied);copied+=take;
      }
      return copied;
    }};
}
async function open({file,url,length,duration}){
  sourceOptions={file,url,length,duration};
  activeFormat=null;
  const wasm=new URL('./vendor/libav-wasm/ffmpeg-core/ffmpeg-core.wasm',self.location.href).href;
  core=await createFFmpegCore({locateFile:path=>path.endsWith('.wasm')?wasm:path,
    mainScriptUrlOrBlob:new URL('./vendor/libav-wasm/ffmpeg-core/ffmpeg-core.js',self.location.href).href+'#'+btoa(JSON.stringify({wasmURL:wasm}))});
  core.FS.mkdir('/input');
  if(file){
    core.FS.mount(core.FS.filesystems.WORKERFS,{blobs:[{name:'source.mkv',data:file}]},'/input');
  }else mountNative(url,length);
  if(!(duration>0)){
    const logs=[];
    core.setLogger(({message})=>logs.push(message));
    core.ffprobe('-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',input);
    const ret=core.ret;core.reset();
    duration=logs.map(x=>Number(String(x).trim())).find(x=>Number.isFinite(x)&&x>0);
    if(ret!==0||!(duration>0))throw Error('Unable to probe media duration');
  }
  sourceOptions.duration=duration;
  return {duration};
}
function clip({start,seconds,format='mp4'}){
  if(!core||!Number.isFinite(start)||start<0||!Number.isFinite(seconds)||seconds<=0||seconds>6.01)throw Error('Invalid clip request');
  if(!['mp4','webm'].includes(format))throw Error('Invalid output format');
  const out='/clip.'+format,logs=[];
  core.setLogger(({message})=>{logs.push(message);if(logs.length>12)logs.shift();});
  try{
    core.exec('-hide_banner','-loglevel','error','-ss',String(start),'-i',input,
      '-t',String(seconds),'-map','0:v:0','-map','0:a:0?',
      ...(format==='mp4'?['-c:v','libx264','-preset','ultrafast','-profile:v','baseline','-crf','18','-bf','0',
        '-c:a','aac','-b:a','192k','-movflags','+frag_keyframe+empty_moov+default_base_moof']:
        ['-c:v','libvpx','-deadline','realtime','-cpu-used','6','-threads','1','-crf','10','-b:v','4M',
         // Native FFmpeg Opus avoids the libopus 48-kHz stack overflow in
         // the pinned WASM core (upstream ffmpeg.wasm #591 and #867).
         '-c:a','opus','-strict','-2','-b:a','160k','-live','1','-cluster_time_limit','1000']),
      '-pix_fmt','yuv420p','-vf','scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-g','48','-ac','2','-ar','48000','-sn','-dn','-f',format,'-y',out);
    const ret=core.ret;core.reset();
    if(ret!==0)throw Error('FFmpeg clip failed: '+logs.join(' ').slice(-500));
    const data=core.FS.readFile(out);
    if(!data.byteLength)throw Error('FFmpeg produced no media');
    return {data};
  }catch(error){throw Error(String(error?.message||error)+(logs.length?' | FFmpeg: '+logs.join(' ').slice(-700):''));}
  finally{try{core.FS.unlink(out);}catch{}}
}
self.onmessage=async({data})=>{
  if(busy){self.postMessage({error:'Transcoder busy'});return;}
  busy=true;
  try{
    let response;
    if(data.type==='open')response=await open(data);
    else if(data.type==='clip'){
      // Encoder-global state must not survive a codec-family switch.
      // Isolate WebM clips until repeat-exec stability is qualified.
      if(activeFormat!==null&&(activeFormat!==data.format||data.format==='webm')){
        core=null;await open(sourceOptions);
      }
      activeFormat=data.format;
      try{response=clip(data);}
      catch(error){
        if(!/memory access|out of bounds|abort|unreachable/i.test(String(error)))throw error;
        core=null;await open(sourceOptions);activeFormat=data.format;response=clip(data);
      }
    }else response=null;
    if(!response)throw Error('Unknown transcoder operation');
    self.postMessage(response,response.data?[response.data.buffer]:[]);
  }catch(error){self.postMessage({error:String(error?.message||error)});}
  finally{busy=false;}
};
