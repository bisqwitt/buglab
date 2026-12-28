import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
const hash=value=>createHash('sha256').update(value).digest();
const age=8*60*60*1000;
export function createPasswordAuth({password,secure=true,clock=Date.now}){
  const sessions=new Map();let failures=0,windowStart=0;
  const name=secure?'__Host-buglab-session':'buglab-local-session';
  function session(req){const values=(req.headers.cookie||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(name+'='));const token=values.length===1?values[0].slice(name.length+1):'';return /^[a-f0-9]{64}$/.test(token)?token:null}
  function cookie(res,token,maxAge){res.setHeader('Set-Cookie',name+'='+token+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+maxAge+(secure?'; Secure':''))}
  function prune(){for(const [token,expiry] of sessions)if(expiry<=clock())sessions.delete(token)}
  function authenticated(req){prune();const token=session(req);return !!token&&sessions.has(token)}
  function login(req,res,code){
    const now=clock();if(now-windowStart>=60000){failures=0;windowStart=now}
    if(failures>=10)return 'rate';
    if(typeof code!=='string'||code.length>256||typeof password!=='string'||password.length<16||!timingSafeEqual(hash(code),hash(password))){failures++;return 'invalid'}
    prune();const old=session(req);if(old)sessions.delete(old);
    while(sessions.size>=1000)sessions.delete(sessions.keys().next().value);
    const token=randomBytes(32).toString('hex');sessions.set(token,now+age);cookie(res,token,age/1000);return 'ok';
  }
  function revoke(req,res){const token=session(req);if(token)sessions.delete(token);cookie(res,'',0)}
  return {authenticated,login,revoke};
}
