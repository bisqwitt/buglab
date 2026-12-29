import {promises as fs} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {timingSafeEqual,createHash,createHmac} from 'node:crypto';
import {exec,uid,allowed,enumerate,sourceFile,safeEnv,resolveInside} from './lib.mjs';

export const MAX_UPLOAD=25*1024*1024;
export const SHA=/^[0-9a-f]{40}$/;
export const basicMatch=(req,user,secret)=>{
 if(typeof secret!=='string'||secret.length<16)return false;
 const m=req.headers.authorization?.match(/^Basic ([A-Za-z0-9+/=]+)$/);if(!m)return false;
 const value=Buffer.from(m[1],'base64');
 const digest=x=>createHash('sha256').update(x).digest();
 return timingSafeEqual(digest(value),digest(user+':'+secret));
};
// Credentials are scoped to an individual exercise repository.
export function exerciseToken(secret,pid,tid){return createHmac('sha256',secret).update('buglab-exercise-v1:'+pid+':'+tid).digest('hex')}
export function exerciseGitMatch(req,secret,pid,tid){return basicMatch(req,'buglab',exerciseToken(secret,pid,tid))||basicMatch(req,'buglab',secret)}
export function exerciseCloneUrl(origin,secret,pid,tid){const url=new URL(origin+'/git/'+pid+'/'+tid+'.git');url.username='buglab';url.password=exerciseToken(secret,pid,tid);return url.href}
export function unauthorized(res,realm){res.writeHead(401,{'WWW-Authenticate':'Basic realm="'+realm+'", charset="UTF-8"','Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});res.end('Anmeldung erforderlich.')}
export async function readLimited(req,max=MAX_UPLOAD){let n=0;const chunks=[];for await(const chunk of req){n+=chunk.length;if(n>max)throw Error('Datei / Anfrage zu gross. Maximal '+Math.round(max/1024/1024)+' MB.');chunks.push(chunk)}return Buffer.concat(chunks)}
const gitEnv=()=>({...safeEnv(),GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:process.platform==='win32'?'NUL':'/dev/null',GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'});
const git=async(args,opts={})=>exec('git',args,{encoding:'utf8',timeout:45000,maxBuffer:4_000_000,windowsHide:true,env:gitEnv(),...opts});
// Repository URLs are used as names only; no remote network access.
export function repositoryName(value){
 if(typeof value!=='string'||value.length>2048||!value.trim())throw Error('Git-Repository-Name oder URL angeben.');
 let input=value.trim();
 if(input.includes('://')){
   let url;try{url=new URL(input)}catch{throw Error('Ungültige Repository-URL.')}
   if(!['https:','http:','ssh:','git:'].includes(url.protocol)||!url.hostname)throw Error('Ungültige Repository-URL.');
   input=url.pathname;
 }else{
   const ssh=input.match(/^[^@/\s]+@[^:/\s]+:(.+)$/);if(ssh)input=ssh[1];
 }
 let name=input.replace(/\/+$/,'').split('/').at(-1)||'';
 try{name=decodeURIComponent(name)}catch{throw Error('Ungültiger Repository-Name.')}
 name=name.replace(/\.git$/i,'');
 if(!name||name==='.'||name==='..'||name.length>100||!/^[-\p{L}\p{N}._]+$/u.test(name))throw Error('Ungültiger Repository-Name.');
 return name;
}
// Public repository imports are restricted to known Git hosting archive endpoints.
// No credentials, arbitrary network targets, Git hooks or remote code execution.
export function publicRepository(value){
 if(typeof value!=='string'||value.length>2048)throw Error('Öffentliche Repository-URL angeben.');
 let url;try{url=new URL(value.trim())}catch{throw Error('Gültige HTTPS-Repository-URL angeben.')}
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash)throw Error('Nur HTTPS-Repository-Links ohne Zugangsdaten oder URL-Parameter verwenden.');
 const host=url.hostname;
 if(!['github.com','gitlab.com'].includes(host))throw Error('Direkter Import unterstützt github.com und gitlab.com. Für andere Anbieter ZIP verwenden.');
 const parts=url.pathname.replace(/^\//,'').replace(/\/$/,'').split('/');
 if(parts.length<2||parts.length>12||host==='github.com'&&parts.length!==2||parts.some(part=>!/^[-a-zA-Z0-9._]{1,100}$/.test(part)||['.','..','-'].includes(part)))throw Error('Gib die Repository-URL an, nicht eine Datei, einen Unterordner oder einen Branch.');
 parts[parts.length-1]=parts.at(-1).replace(/\.git$/i,'');
 if(!parts.at(-1)||['.','..','-'].includes(parts.at(-1)))throw Error('Ungültiger Repository-Name.');
 const name=parts.at(-1),repoPath=parts.join('/');
 const archive=host==='github.com'?'https://api.github.com/repos/'+parts.map(encodeURIComponent).join('/')+'/zipball':'https://gitlab.com/api/v4/projects/'+encodeURIComponent(repoPath)+'/repository/archive.zip?include_lfs_blobs=false';
 return {name,source:'https://'+host+'/'+repoPath,archive,hosts:host==='github.com'?['api.github.com','codeload.github.com']:['gitlab.com']};
}
export async function downloadPublicRepository(repository,fetchArchive=fetch){
 let url=new URL(repository.archive);
 const signal=AbortSignal.timeout(45000);
 try{
   for(let hop=0;hop<4;hop++){
     if(url.protocol!=='https:'||url.username||url.password||url.port||!repository.hosts.includes(url.hostname))throw Error('Unsichere Weiterleitung des Repository-Archivs.');
     const response=await fetchArchive(url.href,{redirect:'manual',credentials:'omit',signal,headers:{'User-Agent':'BugLab/1.0','Accept':url.hostname==='api.github.com'?'application/vnd.github+json':'application/zip'}});
     if([301,302,303,307,308].includes(response.status)){
       const location=response.headers.get('location');await response.body?.cancel();
       if(!location||hop===3)throw Error('Zu viele Weiterleitungen beim Repository-Download.');
       url=new URL(location,url);continue;
     }
     if(!response.ok){await response.body?.cancel();if(response.status===429||response.status===403&&response.headers.get('x-ratelimit-remaining')==='0')throw Error('Git-Anbieter meldet ein Download-Limit. Bitte später erneut versuchen.');if([401,403,404].includes(response.status))throw Error('Repository nicht gefunden, privat oder nicht öffentlich zugänglich. Verwende ZIP für private Repositories.');throw Error('Repository-Download fehlgeschlagen (HTTP '+response.status+').')}
     if(Number(response.headers.get('content-length'))>MAX_UPLOAD){await response.body?.cancel();throw Error('Repository-Archiv ist grösser als 25 MB. Verwende ein kleineres Repository.')}
     if(!response.body)throw Error('Repository-Archiv ist leer.');
     const bytes=await readLimited(response.body,MAX_UPLOAD);
     if(bytes.length<4||bytes[0]!==0x50||bytes[1]!==0x4b||bytes[2]!==3||bytes[3]!==4)throw Error('Git-Anbieter hat kein gültiges ZIP-Archiv geliefert.');
     return bytes;
   }
 }catch(error){if(signal.aborted)throw Error('Repository-Download hat zu lange gedauert.');if(error instanceof TypeError)throw Error('Git-Anbieter nicht erreichbar. Bitte später erneut versuchen.');throw error}
 throw Error('Repository-Download fehlgeschlagen.');
}
export async function removeProject(projects,pid){
 if(!/^[0-9a-f]{32}$/.test(pid))throw Error('Ungültige Projekt-ID.');
 const root=path.join(projects,pid),base=await fs.realpath(projects),target=await fs.realpath(root);
 if(path.relative(base,target)!==pid||!(await fs.lstat(root)).isDirectory()||!(await fs.lstat(path.join(root,'project.json'))).isFile())throw Error('Ungültiges Projektverzeichnis.');
 await fs.rm(root,{recursive:true,force:false});
}
export async function importZip(buffer,root,name,{repository,stripRoot=false,origin}={}){
 const zip=path.join(root,'upload.zip'),source=path.join(root,'source');await fs.mkdir(source,{recursive:true});await fs.writeFile(zip,buffer);
 try{await exec(process.platform==='win32'?'python':'python3',[fileURLToPath(new URL('./extract-zip.py',import.meta.url)),zip,source,...(stripRoot?['--strip-root']:[])],{timeout:45000,maxBuffer:10000,env:safeEnv(),windowsHide:true})}
 catch{throw Error('ZIP ungültig, zu gross oder enthält unzulässige Pfade. Verwende git archive --format=zip HEAD.')}
 finally{await fs.unlink(zip).catch(()=>{})}
 const files=await enumerate(source);if(!files.some(sourceFile))throw Error('Keine geeigneten Quelldateien gefunden.');
 let total=0;for(const f of files)total+=(await fs.stat(resolveInside(source,f))).size;
 return {name:repositoryName(repository??String(name||'Repository').replace(/\.zip$/i,'')),files,total,skipped:0,origin:origin??'ZIP-Snapshot (ohne Git-Historie)'};
}
export async function head(repo){const r=await git(['--git-dir='+repo,'rev-parse','refs/heads/main']);const sha=r.stdout.trim();if(!SHA.test(sha))throw Error('Ungültiger Git-Commit.');return sha}
export async function initExercise(repo,workspace){
 await git(['init','--bare','--initial-branch=main',repo]);const base=['--git-dir='+repo];
 for(const [key,value] of [['http.receivepack','true'],['receive.denyNonFastForwards','true'],['receive.denyDeletes','true'],['receive.maxInputSize','26214400'],['receive.fsckObjects','true'],['transfer.fsckObjects','true']])await git([...base,'config',key,value]);
 const work=[...base,'--work-tree='+workspace];
 const ignorePath=path.join(workspace,'.gitignore');
 const existing=await fs.readFile(ignorePath,'utf8').catch(e=>{if(e.code==='ENOENT')return '';throw e});
 const defaults=(await exec(process.platform==='win32'?'python':'python3',[fileURLToPath(new URL('./pre-receive.py',import.meta.url)),'--gitignore'],{timeout:10000,maxBuffer:20000,env:safeEnv(),windowsHide:true})).stdout.trim();
 await fs.writeFile(ignorePath,existing.trimEnd()+'\n\n# Buglab: local and sensitive files\n'+defaults+'\n');
 await git([...work,'add','--all']);await git([...work,'-c','user.name=Buglab','-c','user.email=buglab@localhost','commit','-m','Start der Bugfix-Übung']);
 await installExerciseHook(repo);
 return head(repo);
}
// Refresh the hook atomically so existing exercises use the current policy too.
export async function installExerciseHook(repo){
 const hook=path.join(repo,'hooks','pre-receive'),temp=hook+'.'+uid();
 try{await fs.copyFile(new URL('./pre-receive.py',import.meta.url),temp);await fs.chmod(temp,0o755);await fs.rename(temp,hook)}
 finally{await fs.unlink(temp).catch(()=>{})}
}
export function gitRoute(route){return route.match(/^\/git\/([0-9a-f]{32})\/([0-9a-f]{32})\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/)}
export function allowedGitRequest(req,url,suffix){
 if(suffix==='info/refs')return req.method==='GET'&&['git-upload-pack','git-receive-pack'].includes(url.searchParams.get('service'))&&url.searchParams.size===1;
 return req.method==='POST'&&!url.search&&req.headers['content-type']?.split(';')[0]==='application/x-'+suffix+'-request';
}
export async function serveGit(req,res,url,repo,suffix){
 if(!allowedGitRequest(req,url,suffix)){res.writeHead(404);res.end();return}
 const bytes=req.method==='POST'?await readLimited(req,MAX_UPLOAD):Buffer.alloc(0);
 const out=await new Promise((resolve,reject)=>{
   const child=spawn('git',['http-backend'],{env:{...gitEnv(),GIT_PROJECT_ROOT:path.dirname(repo),GIT_HTTP_EXPORT_ALL:'1',PATH_INFO:'/'+path.basename(repo)+'/'+suffix,REQUEST_METHOD:req.method,QUERY_STRING:url.search.slice(1),CONTENT_TYPE:req.headers['content-type']||'',CONTENT_LENGTH:String(bytes.length),REMOTE_USER:'buglab',HTTP_GIT_PROTOCOL:String(req.headers['git-protocol']||'').slice(0,100)},stdio:['pipe','pipe','ignore'],windowsHide:true});
   let len=0,chunks=[];const timeout=setTimeout(()=>{child.kill();reject(Error('Git-Zeitlimit erreicht.'))},90000);
   child.stdin.on('error',()=>{});child.stdout.on('data',b=>{len+=b.length;if(len>70*1024*1024){child.kill();reject(Error('Git-Antwort zu gross.'))}else chunks.push(b)});
   child.on('error',e=>{clearTimeout(timeout);reject(e)});child.on('close',code=>{clearTimeout(timeout);if(code)reject(Error('Git-Backend fehlgeschlagen.'));else resolve(Buffer.concat(chunks))});child.stdin.end(bytes);
 });
 let i=out.indexOf('\r\n\r\n'),skip=4;if(i<0){i=out.indexOf('\n\n');skip=2}if(i<0||i>8192)throw Error('Ungültige Git-Backend-Antwort.');
 const header=out.subarray(0,i).toString('ascii').split(/\r?\n/);let status=200,ctype='application/octet-stream';
 for(const line of header){if(/^Status:\s*\d{3}/i.test(line))status=Number(line.match(/\d{3}/)[0]);if(/^Content-Type:\s*application\/x-git-[a-z-]+(?:;.*)?$/i.test(line))ctype=line.slice(line.indexOf(':')+1).trim();}
 res.writeHead(status,{'Content-Type':ctype,'Cache-Control':'no-store','Content-Length':out.length-i-skip});res.end(out.subarray(i+skip));
}
export async function archiveGit(repo,sha){
 if(!SHA.test(sha))throw Error('Ungültiger Commit.');
 const r=await git(['--git-dir='+repo,'archive','--format=tar.gz',sha],{encoding:'buffer',maxBuffer:65*1024*1024});
 if(r.stdout.length>55*1024*1024)throw Error('Übungsrepository zu gross.');return r.stdout;
}
export async function archiveSource(root){
 const r=await exec('tar',['-czf','-','-C',root,'.'],{encoding:'buffer',timeout:45000,maxBuffer:65*1024*1024,env:safeEnv()});return r.stdout;
}



