// Source identification is routing only; it does not assert provider compatibility.
export const providers=[
 ['Netflix',['netflix.com']],['YouTube',['youtube.com','youtu.be','youtube-nocookie.com']],['YouTube TV',['tv.youtube.com']],['Disney+',['disneyplus.com']],['Hulu',['hulu.com']],['HBO Max',['max.com','hbomax.com']],['Prime Video',['primevideo.com','amazon.com','amazon.co.uk','amazon.de','amazon.co.jp','amazon.ca','amazon.com.au','amazon.fr','amazon.it','amazon.es','amazon.in','amazon.com.br','amazon.com.mx']],['Apple TV',['tv.apple.com']],['Paramount+',['paramountplus.com']],['Peacock',['peacocktv.com']],['Crunchyroll',['crunchyroll.com']],['ESPN',['espn.com','espnplus.com']],['Tubi',['tubitv.com']],['Pluto TV',['pluto.tv']],['Roku Channel',['therokuchannel.roku.com']],['JioHotstar',['hotstar.com','jiocinema.com','jiohotstar.com']],['Mubi',['mubi.com']],['Stan',['stan.com.au']],['Crave',['crave.ca']],['Sling',['sling.com']],['Fubo',['fubo.tv','fubotv.com']],['Viki',['viki.com']],['Globoplay',['globoplay.globo.com']],['FanCode',['fancode.com']],['Willow',['willow.tv']],['Shahid',['shahid.mbc.net']],['RTL+',['plus.rtl.de','rtlplus.de']],['ZEE5',['zee5.com']],['SonyLIV',['sonyliv.com']],['Shudder',['shudder.com']],['Canal+',['canalplus.com']],['Viu',['viu.com']],['Vidio',['vidio.com']],['U-NEXT',['unext.jp']],['Hulu Japan',['hulu.jp']],['ViX',['vix.com']],['NBA League Pass',['nba.com']],['F1 TV',['f1tv.formula1.com']],['ADN',['animationdigitalnetwork.com']],['Philo',['philo.com']],['Spotify',['open.spotify.com']],['Vimeo',['vimeo.com']],['Dailymotion',['dailymotion.com','dai.ly']],['Twitch',['twitch.tv']],['BBC iPlayer',['bbc.co.uk','bbc.com']],['Plex',['plex.tv']],['Rakuten TV',['rakuten.tv']]
];
export function providerFor(value){const h=new URL(value).hostname.toLowerCase();const matches=providers.flatMap(([name,domains])=>domains.filter(d=>h===d||h.endsWith('.'+d)).map(d=>[name,d.length]));return matches.sort((a,b)=>b[1]-a[1])[0]?.[0]||'Other website';}
export function sourceFor(value,mode='auto'){
 const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password||u.href.length>4096)throw Error('Use a public HTTPS video link.');
 const external=()=>({kind:'external',url:u.href,provider:providerFor(u.href)});
 if(mode==='external')return external();
 let id='';if(u.hostname==='youtu.be')id=u.pathname.slice(1).split('/')[0];
 if(['youtube.com','www.youtube.com','m.youtube.com','www.youtube-nocookie.com'].includes(u.hostname)){
  id=u.searchParams.get('v')||(/^\/(?:shorts|embed|live)\//.test(u.pathname)?u.pathname.split('/')[2]:'');
 }
 if(/^[\w-]{11}$/.test(id))return {kind:'youtube',url:'https://www.youtube.com/watch?v='+id,id};
 if(/\.(mp4|webm|ogv|m4v|mp3|m4a|ogg|wav)$/i.test(u.pathname))return {kind:'direct',url:u.href};
 return external();
}
export function validSnapshot(s){return !!(s&&Number.isFinite(s.time)&&s.time>=0&&s.time<=1e8&&typeof s.playing==='boolean'&&Number.isFinite(s.rate)&&s.rate>=.25&&s.rate<=4&&Number.isFinite(s.sent)&&Number.isSafeInteger(s.seq)&&s.seq>=0);}
export function desiredTime(s,now,offset=0){return Math.max(0,s.time+(s.playing&&!s.buffering&&!s.ad?Math.max(0,Math.min(3,(now+offset-s.sent)/1000))*s.rate:0));}
export function roomCode(value){try{value=new URL(value).hash.slice(1)}catch{}return /^mp-sync-[a-f0-9]{32}$/.test(value)?value:'';}
export function commandValid(c){return !!(c&&['play','pause','seek','rate'].includes(c.action)&&(c.action!=='seek'||Number.isFinite(c.time)&&c.time>=0&&c.time<=1e8)&&(c.action!=='rate'||Number.isFinite(c.rate)&&c.rate>=.25&&c.rate<=4));}
export function syncPlan(s,local,now,offset=0,force=false){
 if(!validSnapshot(s)||!local||!Number.isFinite(local.time)||s.ad||local.ad||local.seeking||local.buffering&&s.playing||now+offset-s.sent>12000)return [];
 const t=desiredTime(s,now,offset), drift=t-local.time, actions=[];
 if(Number.isFinite(s.duration)&&Number.isFinite(local.duration)&&s.duration>0&&local.duration>0&&Math.abs(s.duration-local.duration)>Math.max(5,s.duration*.03))return [];
 const target=Number.isFinite(local.duration)?Math.min(t,Math.max(0,local.duration-.05)):t;
 if(Math.abs(drift)>(force?.2:s.playing?1.1:.35))actions.push({action:'seek',time:target});
 if(!s.playing||s.buffering){if(local.playing)actions.push({action:'pause'});}
 else{if(Math.abs((local.rate||1)-s.rate)>.025)actions.push({action:'rate',rate:s.rate});if(!local.playing)actions.push({action:'play'});}
 return actions;
}
export function nativeIntent(previous,current,elapsed){if(!previous||!current||previous.ad||current.ad||current.buffering||current.seeking)return null;
 if(previous.playing!==current.playing)return {action:current.playing?'play':'pause'};
 if(Math.abs((previous.rate||1)-(current.rate||1))>.05)return {action:'rate',rate:current.rate};
 if(Math.abs(current.time-previous.time-(previous.playing?elapsed*previous.rate:0))>2.5)return {action:'seek',time:current.time};
 return null;
}
export const reactions=['👍','❤️','😂','😮','😢','🔥','👏','🎉'];
