import {readFile,readdir} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';

const run = promisify(execFile);
const base = 'http://git.railway.internal:3000';
const password = process.env.BUGLAB_MIRROR_PASSWORD;
delete process.env.BUGLAB_MIRROR_PASSWORD;
const auth = 'Basic ' + Buffer.from('buglab:' + password).toString('base64');
const ids = async dir => (await readdir(dir)).filter(id => /^[a-f0-9]{32}$/.test(id));
const synced = new Map();

async function api(path, method='GET', body) {
  const res = await fetch(base+'/api/v1/'+path, {
    method, redirect:'error', signal:AbortSignal.timeout(15000),
    headers:{Authorization:auth,'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  if (res.status===404 && method==='GET') return null;
  if (!res.ok) throw Error(method+' '+res.status);
  return res.status===204 ? null : res.json();
}

async function copy(dir, id, project) {
  const src = dir+'/'+id;
  const ticket = JSON.parse(await readFile(src+'/ticket.json','utf8'));
  if (!ticket.git?.initial) return;
  const cwd = src+'/exercise.git';
  const head = (await run('git',['rev-parse','refs/heads/main'],{cwd})).stdout.trim();
  if (synced.get(src)===head) return;
  const name = 'exercise-'+id;
  const path = 'repos/buglab/'+name;
  const repo = await api(path) ?? await api('user/repos','POST',{
    name,private:true,default_branch:'main',description:project.slice(0,100)+' · Buglab '+id.slice(0,8)
  });
  if (!repo.private || repo.full_name!== 'buglab/'+name) throw Error('Unexpected destination');
  await run('git',['push',base+'/buglab/'+name+'.git',head+':refs/heads/main'],{
    cwd,timeout:120000,env:{PATH:process.env.PATH,GIT_TERMINAL_PROMPT:'0',
    GIT_CONFIG_COUNT:'2',GIT_CONFIG_KEY_0:'http.extraHeader',GIT_CONFIG_VALUE_0:'Authorization: '+auth,
    GIT_CONFIG_KEY_1:'http.followRedirects',GIT_CONFIG_VALUE_1:'false'}
  });
  await api(path+'/collaborators/bisqwitt','PUT',{permission:'read'});
  synced.set(src,head);
  console.log('Buglab mirror synced',id.slice(0,8),head.slice(0,8));
}

async function sync() {
  let count=0;
  try {
    for (const pid of await ids('/data/projects')) {
      const dir = '/data/projects/'+pid;
      try {
        const project = JSON.parse(await readFile(dir+'/project.json','utf8'));
        for (const id of await ids(dir+'/tickets')) {
          count++;
          try { await copy(dir+'/tickets',id,project.name); }
          catch(e) { console.warn('Buglab mirror retry',id.slice(0,8),e.cause?.code ?? e.code ?? e.message.split('\n')[0].slice(0,60)); }
        }
      } catch { console.warn('Buglab mirror project unavailable'); }
    }
  } catch { console.warn('Buglab mirror storage unavailable'); }
  finally { console.log('Buglab mirror tickets',count,'synced',synced.size); setTimeout(sync,60000).unref(); }
}
console.log('Buglab mirror enabled',Boolean(password));
if(password) setTimeout(sync,5000).unref();
