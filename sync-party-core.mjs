export function sourceFor(value,mode='auto'){
 const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)throw Error('Use a public HTTPS video link.');
 if(mode==='external')return {kind:'external',url:u.href};
 let id='';if(u.hostname==='youtu.be')id=u.pathname.slice(1);
 if(['youtube.com','www.youtube.com','m.youtube.com'].includes(u.hostname)){
  id=u.searchParams.get('v')||(/^\/(?:shorts|embed|live)\//.test(u.pathname)?u.pathname.split('/')[2]:'');
 }
 if(/^[\w-]{11}$/.test(id))return {kind:'youtube',url:'https://www.youtube.com/watch?v='+id,id};
 if(/\.(mp4|webm|ogv|m4v)$/i.test(u.pathname))return {kind:'direct',url:u.href};
 throw Error('For other video pages choose the extension option. For HLS use the existing hosted-video mode.');
}
export function validSnapshot(s){return s&&Number.isFinite(s.time)&&s.time>=0&&s.time<=1e8&&typeof s.playing==='boolean'&&Number.isFinite(s.rate)&&s.rate>=.25&&s.rate<=4&&Number.isFinite(s.sent)&&Number.isSafeInteger(s.seq)&&s.seq>=0;}
export function desiredTime(s,now,offset=0){return Math.max(0,s.time+(s.playing?Math.max(0,Math.min(3,(now+offset-s.sent)/1000))*s.rate:0));}
export function roomCode(value){try{value=new URL(value).hash.slice(1)}catch{}return /^mp-sync-[a-f0-9]{32}$/.test(value)?value:'';}
export function commandValid(c){return c&&['play','pause','seek'].includes(c.action)&&(c.action!=='seek'||Number.isFinite(c.time)&&c.time>=0&&c.time<=1e8);}
