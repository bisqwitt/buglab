import {randomBytes,createHash} from 'node:crypto';
export const buglabHost='buglab.bisqwitt.dev';
export const buglabOrigin='https://'+buglabHost;
const lobbyOrigin='https://bisqwitt.dev';
const grantCookie='__Host-bisqwitt-buglab',stateCookie='__Host-bisqwitt-buglab-state';
const valid=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const digest=value=>createHash('sha256').update(value).digest('hex');
const fresh=()=>randomBytes(32).toString('hex');
function fail(message,status){throw Object.assign(Error(message),{status})}
function getCookie(req,name){const values=(req.headers.cookie||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(name+'='));const value=values.length===1?values[0].slice(name.length+1):null;return valid(value)?value:null}
function cookie(res,name,value,age){res.appendHeader('Set-Cookie',name+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age='+age)}
function redirect(res,to){res.writeHead(303,{Location:to});res.end()}
export function createBuglabAuth({secret,fetchAuth=fetch,clock=Date.now}){
  if(!valid(secret))throw Error('BISQWITT_BUGLAB_SSO_SECRET must be 64 hex characters');
  async function call(route,body){
    let response,data;
    try{response=await fetchAuth(lobbyOrigin+route,{method:'POST',headers:{Authorization:'Bearer '+secret,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000),redirect:'error'});data=await response.json()}
    catch{fail('Zentrale Anmeldung momentan nicht erreichbar.',503)}
    if(route==='/sso/login'&&[401,403,429].includes(response.status))fail(response.status===429?'Zu viele Anmeldeversuche. Bitte kurz warten.':'Zugangscode ungültig oder Buglab nicht freigegeben.',response.status===429?429:401);
    if(response.status===403&&route==='/sso/exchange')fail('Anmeldung abgelaufen. Bitte Buglab erneut öffnen.',403);
    if(!response.ok)fail('Zentrale Anmeldung momentan nicht erreichbar.',503);
    return data;
  }
  async function authenticated(req,route=null){const grant=getCookie(req,grantCookie);if(!grant)return false;return (await call('/sso/session',{grant,...(route?{visit:{route,agent:String(req.headers['user-agent']||'').slice(0,512),country:req.headers['cf-ipcountry'],region:req.headers['cf-region'],city:req.headers['cf-ipcity']}}:{})})).authenticated===true}
  function start(res){const verifier=fresh();cookie(res,stateCookie,verifier,300);redirect(res,lobbyOrigin+'/sso/authorize?client=buglab&state='+digest(verifier))}
  async function callback(req,res,url){
    const verifier=getCookie(req,stateCookie),state=url.searchParams.get('state'),code=url.searchParams.get('code');
    if(!verifier||!valid(state)||!valid(code)||digest(verifier)!==state)fail('Ungültige Anmeldung.',403);
    const {grant,expiresAt}=await call('/sso/exchange',{code,verifier});
    if(!valid(grant)||!Number.isFinite(expiresAt)||expiresAt<=clock())fail('Ungültige Sitzung.',403);
    cookie(res,grantCookie,grant,Math.min(28800,Math.ceil((expiresAt-clock())/1000)));cookie(res,stateCookie,'',0);redirect(res,buglabOrigin+'/');
  }
  async function login(res,code){
    if(typeof code!=='string'||!code.trim()||code.length>256)fail('Zugangscode ungültig.',401);
    const {grant,expiresAt}=await call('/sso/login',{code});
    if(!valid(grant)||!Number.isFinite(expiresAt)||expiresAt<=clock())fail('Ungültige Sitzung.',403);
    cookie(res,grantCookie,grant,Math.min(28800,Math.ceil((expiresAt-clock())/1000)));
    cookie(res,stateCookie,'',0);redirect(res,buglabOrigin+'/');
  }
  async function revoke(req,res){const grant=getCookie(req,grantCookie);if(grant)await call('/sso/revoke',{grant});cookie(res,grantCookie,'',0);cookie(res,stateCookie,'',0)}
  return {authenticated,start,callback,login,revoke};
}
