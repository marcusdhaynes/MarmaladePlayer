const LIVE='https://marcusdhaynes.github.io/Somniel/somniel-login/v1/';
const APPS=new Map([['https://marmaladeum.com/','marmalade-live'],['https://www.marmaladeum.com/','marmalade-www'],['https://marcusdhaynes.github.io/MarmaladePlayer/','marmalade-pages']]);
export async function ownerConsent(account,win=window){
 try{
  if(win.top!==win||win.location.protocol!=='https:')return null;
  const callback=win.location.origin+win.location.pathname,appId=APPS.get(callback);
  if(!appId)return null;
  const [{qualifiedShellagramOwnerConsent},{createDirectOwnerConsentAdapter}]=await Promise.all([
    import(/* @vite-ignore */LIVE+'shellagram-owner-consent-config.mjs?load='+Date.now()),
    import(/* @vite-ignore */LIVE+'direct-owner-consent-client.mjs?load='+Date.now())]);
  const config=qualifiedShellagramOwnerConsent(appId,callback);
  return config?createDirectOwnerConsentAdapter({identity:account,storage:win.sessionStorage,appId,callback,...config,postLaunch({action,launch}){
    const form=win.document.createElement('form');form.method='POST';form.action=action;form.target='_top';form.hidden=true;
    const input=win.document.createElement('input');input.type='hidden';input.name='launch';input.value=launch;
    form.append(input);win.document.body.append(form);form.submit();form.remove();
  }}):null;
 }catch{return null;}
}
