import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {archiveGit,initExercise} from './hosting.mjs';

const run=promisify(execFile);
const password=process.env.BUGLAB_GITEA_PASSWORD;
delete process.env.BUGLAB_GITEA_PASSWORD;
const base='http://git.railway.internal:3000';
const auth='Basic '+Buffer.from('buglab:'+password).toString('base64');
const sha=/^[a-f0-9]{40}$/;

function route(name){
 if(!/^exercise-[a-f0-9]{32}$/.test(name)) throw Error('Ungültiges Übungsrepo');
 return '/buglab/'+name;
}
export function cloneURL(name){return 'https://git.bisqwitt.dev'+route(name)+'.git'}

async function api(endpoint,method='GET',body){
 if(!password) throw Error('Gitea-Zugang fehlt');
 const res=await fetch(base+'/api/v1'+endpoint,{
  method,headers:{Authorization:auth,'Content-Type':'application/json'},
  body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)
 });
 if(!res.ok)throw Error('Gitea '+method+' fehlgeschlagen ('+res.status+')');
 return res.status===204?null:res.json();
}
async function temporary(fn){
 const dir=await mkdtemp(path.join(tmpdir(),'buglab-git-'));
 try{return await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}
}
async function transfer(dir,name,action,args){
 if(!password)throw Error('Gitea-Zugang fehlt');
 await run('git',[action,base+route(name)+'.git',...args],{
  cwd:dir,timeout:120000,env:{PATH:process.env.PATH,GIT_TERMINAL_PROMPT:'0',
  GIT_CONFIG_COUNT:'2',GIT_CONFIG_KEY_0:'http.extraHeader',GIT_CONFIG_VALUE_0:'Authorization: '+auth,
  GIT_CONFIG_KEY_1:'http.followRedirects',GIT_CONFIG_VALUE_1:'false'}
 });
}
export async function remoteHead(name){
 const branch=await api('/repos'+route(name)+'/branches/main');
 if(!sha.test(branch?.commit?.id))throw Error('Ungültige Gitea-Antwort');
 return branch.commit.id;
}
export async function createExercise(id,project,work){
 const name='exercise-'+id;
 const endpoint='/repos'+route(name);
 return temporary(async dir=>{
  const initial=await initExercise(dir,work);
  const repo=await api('/user/repos','POST',{name,private:true,default_branch:'main',description:project.slice(0,100)+' · Buglab '+id.slice(0,8)});
  if(!repo.private||repo.full_name!=='buglab/'+name)throw Error('Unerwartetes Gitea-Repository');
  try{
   await transfer(dir,name,'push',['refs/heads/main:refs/heads/main']);
   if(await remoteHead(name)!==initial)throw Error('Startcommit fehlt');
   await api(endpoint+'/collaborators/bisqwitt','PUT',{permission:'write'});
  }catch(e){
   await api(endpoint,'DELETE').catch(()=>console.warn('Unvollständiges Gitea-Repo',name));
   throw e;
  }
  return {name,initial,head:initial,checked:null};
 });
}
export async function exerciseArchive(root,t,commit){
 if(!t.git.name)return archiveGit(path.join(root,'tickets',t.id,'exercise.git'),commit);
 if(!sha.test(commit))throw Error('Ungültiger Commit');
 return temporary(async dir=>{
  await run('git',['init','--bare',dir]);
  await transfer(dir,t.git.name,'fetch',['--depth=1','--no-tags',commit]);
  const script=fileURLToPath(new URL('./pre-receive.py',import.meta.url));
  await run(process.platform==='win32'?'python':'python3',[script,'--check',commit],{cwd:dir,timeout:30000});
  return archiveGit(dir,commit);
 });
}
