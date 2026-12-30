import test from 'node:test';
import assert from 'node:assert/strict';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {basicMatch,gitRoute,allowedGitRequest,initExercise,head,archiveGit} from './hosting.mjs';
import {cloudTest} from './cloud-runner.mjs';
import {exec,detectRunner,testPath} from './lib.mjs';
import {capabilities,chooseRunner,prepareTest,validatePlan} from './verification.mjs';
import {exercise} from './browser-check.mjs';
async function fixture(fn){const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'buglab-cloud-check-'));try{await fn(tmp)}finally{await fs.rm(tmp,{recursive:true,force:true})}}
test('web and Git credentials are separate',()=>{const secret='a-long-private-password';const req={headers:{authorization:'Basic '+Buffer.from('buglab:'+secret).toString('base64')}};assert.equal(basicMatch(req,'buglab',secret),true);assert.equal(basicMatch(req,'admin',secret),false);assert.equal(basicMatch(req,'buglab','wrong'),false);assert.equal(basicMatch(req,'buglab',''),false)});
test('Git endpoints only accept expected routes and smart HTTP methods',()=>{
 const a='a'.repeat(32),b='b'.repeat(32),url=new URL('https://buglab.bisqwitt.dev/git/'+a+'/'+b+'.git/info/refs?service=git-upload-pack');
 assert.ok(gitRoute(url.pathname));assert.equal(gitRoute('/git/../x/info/refs'),null);
 assert.equal(allowedGitRequest({method:'GET',headers:{}},url,'info/refs'),true);
 assert.equal(allowedGitRequest({method:'POST',headers:{}},url,'info/refs'),false);
 assert.equal(allowedGitRequest({method:'GET',headers:{}},new URL(url.href+'&extra=1'),'info/refs'),false)
});
test('initial exercise has exactly one bug commit and no original history',async()=>fixture(async root=>{
 const work=path.join(root,'work'),repo=path.join(root,'exercise.git');await fs.mkdir(work);await fs.writeFile(path.join(work,'app.js'),'export const broken = true;\n');
 const sha=await initExercise(repo,work);assert.equal(await head(repo),sha);const r=await exec('git',['--git-dir='+repo,'rev-list','--count','main']);assert.equal(r.stdout.trim(),'1');
 const content=await exec('git',['--git-dir='+repo,'show','main:app.js']);assert.match(content.stdout,/broken = true/);const archive=await archiveGit(repo,sha);assert.ok(archive.length>0);assert.equal((await fs.stat(path.join(repo,'hooks','pre-receive'))).isFile(),true)
}));
test('mocked cloud test destroys VM and does not pass credentials to workload',async()=>fixture(async root=>{
 const source=path.join(root,'source');await fs.mkdir(source);
 await fs.writeFile(path.join(source,'package.json'),'{"scripts":{"test":"node --test"}}');await fs.writeFile(path.join(source,'package-lock.json'),'{"packages":{}}');
 let destroyed=false,calls=[],opts;const vm={files:{write:async(f,b)=>calls.push(f)},execHttp:async(command)=>{calls.push(command);return {exitCode:0,stdout:command.includes('node /opt/buglab-check.mjs')?'BUGLAB_RESULT:{"valid":true,"passed":1,"failed":0,"skipped":0,"exit":0}':''}},destroy:async()=>{destroyed=true}};
 const result=await cloudTest({runner:{kind:'node'}},root,{test:{path:'tests/buglab-regression-aaaaaaaaaaaa.test.mjs',code:'test()'}},Buffer.from('archive'),()=>{},async o=>{opts=o;return vm});
 assert.equal(result.passed,1);assert.equal(destroyed,true);assert.equal(opts.networkIsolation,'ISOLATED');assert.deepEqual(opts.env,{});assert.ok(calls.some(x=>x.includes('unshare --net -- runuser -u node')));assert.ok(calls.some(x=>x.includes('npm ci --ignore-scripts')));
}));
test('sandbox failure is not a successful fix and destroys VM',async()=>fixture(async root=>{
 const source=path.join(root,'source');await fs.mkdir(source);await fs.writeFile(path.join(source,'package.json'),'{}');await fs.writeFile(path.join(source,'package-lock.json'),'{"packages":{}}');
 let destroyed=false;const result=await cloudTest({runner:{kind:'node'}},root,{test:{path:'tests/buglab-regression-aaaaaaaaaaaa.test.mjs',code:'test()'}},Buffer.from('archive'),()=>{},async()=>({execHttp:async()=>({exitCode:1}),destroy:async()=>{destroyed=true}}));
 assert.equal(result.valid,false);assert.equal(destroyed,true);
}));


test('ZIP import extracts source without hidden credentials or repository history',async()=>fixture(async root=>{
 const file=path.join(root,'source.zip'),dest=path.join(root,'import');await fs.mkdir(dest);
 const python=process.platform==='win32'?'python':'python3';
 await exec(python,['-c','import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("src/game.js","export const a = 1"); z.writestr(".env","SECRET=example"); z.writestr(".git/config","secret"); z.close()',file]);
 const {importZip}=await import('./hosting.mjs');const info=await importZip(await fs.readFile(file),dest,'sample.zip');assert.deepEqual(info.files,['src/game.js']);assert.equal(info.name,'sample');await assert.rejects(fs.stat(path.join(dest,'source','.env')));
}));
test('real Git smart HTTP advertisement exposes the seeded main branch',async()=>fixture(async root=>{
 const {createServer}=await import('node:http');const {serveGit}=await import('./hosting.mjs');
 const work=path.join(root,'work'),repo=path.join(root,'exercise.git');await fs.mkdir(work);await fs.writeFile(path.join(work,'app.js'),'export const value = 1;');const commit=await initExercise(repo,work);
 const server=createServer(async(req,res)=>{try{await serveGit(req,res,new URL(req.url,'http://localhost'),repo,'info/refs')}catch(e){res.writeHead(500);res.end(e.message)}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));try{
 const response=await fetch('http://127.0.0.1:'+server.address().port+'/info/refs?service=git-upload-pack');const content=await response.text();assert.equal(response.status,200,content);assert.match(content,new RegExp(commit));assert.match(content,/refs\/heads\/main/);
 }finally{await new Promise(r=>server.close(r))}
}));

test('exercise credential is stable and scoped to one ticket',async()=>{
 const {exerciseToken,exerciseGitMatch,exerciseCloneUrl}=await import('./hosting.mjs');
 const secret='long-test-master-secret',p='a'.repeat(32),t='b'.repeat(32),other='c'.repeat(32);
 const url=new URL(exerciseCloneUrl('https://buglab.bisqwitt.dev',secret,p,t));
 assert.equal(url.username,'buglab');assert.equal(url.password,exerciseToken(secret,p,t));assert.notEqual(url.password,secret);
 const req={headers:{authorization:'Basic '+Buffer.from('buglab:'+url.password).toString('base64')}};
 assert.equal(exerciseGitMatch(req,secret,p,t),true);assert.equal(exerciseGitMatch(req,secret,p,other),false);assert.equal(exerciseGitMatch(req,secret,other,t),false);
});
test('password login issues a bounded session cookie, rate limits failures and revokes sessions',async()=>{
 const {createPasswordAuth}=await import('./password-auth.mjs');
 let now=1000000,header='';const auth=createPasswordAuth({password:'my-long-demo-password',clock:()=>now});
 const req={headers:{}},res={setHeader:(k,v)=>header=v};
 for(let i=0;i<10;i++)assert.equal(auth.login(req,res,'wrong'),'invalid');
 assert.equal(auth.login(req,res,'my-long-demo-password'),'rate');now+=60000;
 assert.equal(auth.login(req,res,'my-long-demo-password'),'ok');assert.match(header,/Secure/);assert.match(header,/HttpOnly/);
 const logged={headers:{cookie:header.split(';')[0]}};assert.equal(auth.authenticated(logged),true);
 auth.revoke(logged,res);assert.equal(auth.authenticated(logged),false);
});
test('real clone and push reuse the scoped remote without interactive login',async()=>fixture(async root=>{
 const {createServer}=await import('node:http');
 const {serveGit,exerciseGitMatch,exerciseCloneUrl}=await import('./hosting.mjs');
 const secret='test-master-token-with-enough-entropy',pid='a'.repeat(32),tid='b'.repeat(32);
 const work=path.join(root,'work'),repo=path.join(root,'exercise.git'),clone=path.join(root,'clone');
 await fs.mkdir(work);await fs.writeFile(path.join(work,'app.js'),'export const broken = true;\n');const initial=await initExercise(repo,work);
 // Test the Git transport and credential reuse; the hook is independently installed/tested.
 // Windows lacks the production Linux shebang environment.
 if(process.platform==='win32')await fs.unlink(path.join(repo,'hooks','pre-receive'));
 const server=createServer(async(req,res)=>{
  try{const url=new URL(req.url,'http://localhost'),match=gitRoute(url.pathname);if(!match||match[1]!==pid||match[2]!==tid){res.writeHead(404);res.end();return}
  if(!exerciseGitMatch(req,secret,pid,tid)){res.writeHead(401,{'WWW-Authenticate':'Basic realm="Buglab Git"'});res.end();return}
  await serveGit(req,res,url,repo,match[3])}catch(e){res.writeHead(500);res.end(e.message)}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
 const url=exerciseCloneUrl('http://127.0.0.1:'+server.address().port,secret,pid,tid);
 const opts={env:{...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'Never'},timeout:30000};
 await exec('git',['-c','credential.helper=','clone',url,clone],opts);
 await fs.writeFile(path.join(clone,'app.js'),'export const broken = false;\n');
 await exec('git',['-C',clone,'add','app.js'],opts);
 await exec('git',['-C',clone,'-c','user.name=Test','-c','user.email=test@localhost','commit','-m','Fix bug'],opts);
 await exec('git',['-C',clone,'-c','credential.helper=','push','origin','main'],opts);
 assert.notEqual(await head(repo),initial);
 }finally{await new Promise(r=>server.close(r))}
}));
test('repository name is derived from Git URLs, SSH paths and plain names',async()=>{
 const {repositoryName}=await import('./hosting.mjs');
 assert.equal(repositoryName('https://github.com/bisqwitt/MinesweeperMax.git'),'MinesweeperMax');
 assert.equal(repositoryName('git@github.com:bisqwitt/codex-hub.git'),'codex-hub');
 assert.equal(repositoryName('ssh://git@git.example.com/group/subgroup/my-repo.git/'),'my-repo');
 assert.equal(repositoryName('my-repo'),'my-repo');
 assert.throws(()=>repositoryName('https://github.com/'));
 assert.throws(()=>repositoryName('..'));
 assert.throws(()=>repositoryName('https://github.com/owner/%2Fetc'));
});
test('hosted login, repository naming, rename and confirmed delete protect workspace data',async()=>fixture(async root=>{
 const {createServer}=await import('node:http');const {spawn}=await import('node:child_process');
 const files=['gitea.mjs','hosted-server.mjs','verification.mjs','auth.mjs','password-auth.mjs','hosting.mjs','lib.mjs','prompts.mjs','cloud-runner.mjs','runner.mjs','cloud-check.mjs','extract-zip.py'];
 for(const f of files)await fs.copyFile(new URL('./'+f,import.meta.url),path.join(root,f));
 await fs.cp(new URL('./public',import.meta.url),path.join(root,'public'),{recursive:true});
 const probe=createServer();await new Promise(r=>probe.listen(0,'127.0.0.1',r));const port=probe.address().port;await new Promise(r=>probe.close(r));
 const origin='http://127.0.0.1:'+port,code='test-password-long-enough';
 const child=spawn(process.execPath,[path.join(root,'hosted-server.mjs')],{env:{...process.env,RAILWAY_PROJECT_ID:'',BUGLAB_CLOUD_DEV:'1',PORT:String(port),BUGLAB_PASSWORD:code,BUGLAB_GIT_TOKEN:'test-git-secret-long-enough',BISQWITT_BUGLAB_SSO_SECRET:''},stdio:['ignore','pipe','pipe'],windowsHide:true});
 let stderr='';child.stderr.on('data',b=>stderr+=b);let exited=false;child.on('exit',()=>{exited=true});
 try{
 let page;for(let i=0;i<40&&!exited;i++){try{page=await fetch(origin);break}catch{await new Promise(r=>setTimeout(r,100))}}
 assert.ok(page,stderr);assert.equal(page.status,200);assert.equal(page.headers.get('www-authenticate'),null);const html=await page.text();assert.match(html,/action="\/login"/);assert.doesNotMatch(html,/buglab-key/);
 assert.equal((await fetch(origin+'/api/state')).status,401);
 const invalid=await fetch(origin+'/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:'code=wrong',redirect:'manual'});assert.equal(invalid.status,401);
 const login=await fetch(origin+'/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code}),redirect:'manual'});assert.equal(login.status,303);
 const cookie=login.headers.get('set-cookie').split(';')[0];const workspace=await fetch(origin,{headers:{Cookie:cookie}});const dashboard=await workspace.text();assert.match(dashboard,/buglab-key/);
 for(const response of [page,workspace])assert.equal(response.headers.get('referrer-policy'),'same-origin');
 for(const Origin of ['null','https://other.example'])assert.equal((await fetch(origin+'/logout',{method:'POST',headers:{Origin,Cookie:cookie},redirect:'manual'})).status,403);
 const key=dashboard.match(/name="buglab-key" content="([0-9a-f]+)"/)[1];
 const headers={Cookie:cookie,Origin:origin,'x-buglab-key':key};
 const zip=path.join(root,'sample.zip');
 await exec(process.platform==='win32'?'python':'python3',['-c','import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("src/game.js","export const a = 1"); z.close()',zip]);
 const bytes=await fs.readFile(zip);
 async function upload(repository){
   const response=await fetch(origin+'/api/import?repository='+encodeURIComponent(repository),{method:'POST',headers:{...headers,'Content-Type':'application/zip'},body:bytes});assert.equal(response.status,202,await response.clone().text());
   const {jobId}=await response.json();
   for(let i=0;i<100;i++){const result=await(await fetch(origin+'/api/jobs/'+jobId,{headers})).json();if(result.status==='done')return result.result.projectId;if(result.status==='error'){
     // Import persists before the automatic analysis. This fixture has no Codex credentials.
     assert.match(result.message,/Codex-Hub-Token/);assert.ok(result.projectId);return result.projectId;
   }await new Promise(r=>setTimeout(r,100))}
   throw Error('import timeout');
 }
 const invalidGit=await fetch(origin+'/api/import/git',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({url:'https://127.0.0.1/private'})});assert.equal(invalidGit.status,400);
 const first=await upload('https://github.com/bisqwitt/MinesweeperMax.git'),second=await upload('another-repo');
 const getState=async()=>await(await fetch(origin+'/api/state',{headers})).json();
 let state=await getState();assert.equal(state.projects.find(x=>x.id===first).name,'MinesweeperMax');
 const post=(id,action,body,authenticated=true)=>fetch(origin+'/api/projects/'+id+'/'+action,{method:'POST',headers:{...(authenticated?headers:{Origin:origin}),'Content-Type':'application/json'},body:JSON.stringify(body)});
 assert.equal((await post(first,'rename',{repository:'git@github.com:bisqwitt/renamed.git'})).status,200);
 assert.equal((await getState()).projects.find(x=>x.id===first).name,'renamed');
 assert.equal((await post(first,'delete',{})).status,400);
 assert.equal((await post(first,'delete',{confirm:true},false)).status,401);
 const target=path.join(root,'cloud-dev-data','projects',first);
 const exercise=path.join(target,'tickets','a'.repeat(32),'exercise.git');await fs.mkdir(exercise,{recursive:true});await fs.writeFile(path.join(exercise,'HEAD'),'example');
 assert.equal((await post(first,'delete',{confirm:true})).status,200);
 state=await getState();assert.deepEqual(state.projects.map(x=>x.id),[second]);await assert.rejects(fs.stat(target));assert.ok((await fs.stat(zip)).isFile());
 const logout=await fetch(origin+'/logout',{method:'POST',headers:{Origin:origin,Cookie:cookie},redirect:'manual'});assert.equal(logout.status,303);
 assert.equal((await fetch(origin+'/api/state',{headers:{Cookie:cookie}})).status,401);
 }finally{if(!exited){child.kill();await new Promise(r=>child.once('exit',r))}}
}));
test('public Git import uses only provider archive URLs without credentials',async()=>{
 const {publicRepository,downloadPublicRepository}=await import('./hosting.mjs');
 const github=publicRepository('https://github.com/bisqwitt/MinesweeperMax.git');
 assert.equal(github.name,'MinesweeperMax');assert.equal(github.archive,'https://api.github.com/repos/bisqwitt/MinesweeperMax/zipball');
 const gitlab=publicRepository('https://gitlab.com/team/subgroup/my-repo.git');
 assert.equal(gitlab.archive,'https://gitlab.com/api/v4/projects/team%2Fsubgroup%2Fmy-repo/repository/archive.zip?include_lfs_blobs=false');
 for(const url of ['http://github.com/owner/repo','https://127.0.0.1/repo','https://github.com.evil.example/owner/repo','https://user:token@github.com/owner/repo','https://github.com/owner/repo/tree/main','https://gitlab.com/group/repo/-/tree/main','https://github.com/owner/repo?token=secret'])assert.throws(()=>publicRepository(url),url);
 const zip=Buffer.from([0x50,0x4b,3,4,9,9]);const calls=[];
 const result=await downloadPublicRepository(github,async(url,opts)=>{calls.push(url);assert.equal(opts.redirect,'manual');assert.equal(opts.credentials,'omit');assert.equal(opts.headers.Authorization,undefined);return calls.length===1?new Response(null,{status:302,headers:{location:'https://codeload.github.com/bisqwitt/MinesweeperMax/legacy.zip/refs/heads/main'}}):new Response(zip)});
 assert.deepEqual(result,zip);assert.equal(calls.length,2);
 let attempts=0;await assert.rejects(downloadPublicRepository(github,async()=>{attempts++;return new Response(null,{status:302,headers:{location:'http://169.254.169.254/latest/meta-data/'}})}),/Weiterleitung/);assert.equal(attempts,1);
 await assert.rejects(downloadPublicRepository(github,async()=>new Response(null,{status:404})),/privat/);
 await assert.rejects(downloadPublicRepository(github,async()=>new Response(zip,{headers:{'content-length':String(26*1024*1024)}})),/25 MB/);
 await assert.rejects(downloadPublicRepository(github,async()=>new Response('<html>login</html>')),/ZIP-Archiv/);
});
test('public provider ZIP wrapper is removed, while secret filtering and path checks remain',async()=>fixture(async root=>{
 const {importZip}=await import('./hosting.mjs');
 const file=path.join(root,'provider.zip'),dest=path.join(root,'project');await fs.mkdir(dest);
 await exec(process.platform==='win32'?'python':'python3',['-c','import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("owner-repo-abc123/", ""); z.writestr("owner-repo-abc123/src/game.js","export const a = 1"); z.writestr("owner-repo-abc123/.env","SECRET=x"); z.close()',file]);
 const info=await importZip(await fs.readFile(file),dest,'repo',{repository:'repo.git',stripRoot:true,origin:'https://github.com/owner/repo'});
 assert.deepEqual(info.files,['src/game.js']);assert.equal(info.name,'repo');assert.equal(info.origin,'https://github.com/owner/repo');
 await assert.rejects(fs.stat(path.join(dest,'source','.env')));
 const bad=path.join(root,'bad.zip'),badDest=path.join(root,'bad');await fs.mkdir(badDest);
 await exec(process.platform==='win32'?'python':'python3',['-c','import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("repo/src/game.js","x"); z.writestr("other/src/other.js","x"); z.close()',bad]);
 await assert.rejects(importZip(await fs.readFile(bad),badDest,'repo',{stripRoot:true}),/ZIP/);
}));

const menuPlan={path:'/antworten',steps:[
 ['click','[aria-label="Einstellungen"]'],['visible','#account-options'],
 ['click','h1'],['hidden','#account-options'],['visible','h1'],
 ['click','[aria-label="Einstellungen"]'],['visible','#account-options'],
 ['press','Escape'],['hidden','#account-options'],['visible','h1']
]};
test('cloud provisions UI and unit runners without an existing test framework',async()=>fixture(async root=>{
 const pkg=path.join(root,'package.json');
 await fs.writeFile(pkg,JSON.stringify({dependencies:{next:'16'}}));
 const runner=await detectRunner(root);
 assert.equal((await capabilities(root,runner)).unit,undefined);
 await fs.writeFile(path.join(root,'package-lock.json'),'{}');
 const project={runner,capabilities:await capabilities(root,runner)};
 assert.equal(chooseRunner(project,'ui').kind,'playwright');
 assert.equal(chooseRunner(project,'logic').kind,'node');
 await fs.writeFile(pkg,JSON.stringify({devDependencies:{vite:'6',vitest:'3'}}));
 const installed=await detectRunner(root);
 const vite={runner:installed,capabilities:await capabilities(root,installed)};
 assert.equal(chooseRunner(vite,'ui').app,'vite');
 assert.equal(chooseRunner(vite,'logic').kind,'vitest');
 await fs.writeFile(pkg,JSON.stringify({scripts:{test:'node --experimental-strip-types --test'}}));
 assert.equal((await detectRunner(root)).kind,'node');
}));
test('browser plan rejects external URLs, arbitrary scripts and vacuous assertions',()=>{
 const runner={kind:'playwright'},id='a'.repeat(32);
 prepareTest({path:testPath(runner,id),code:JSON.stringify(menuPlan)},runner,id);
 for(const plan of [{...menuPlan,path:'//example.org'}, {...menuPlan,path:'/\\example.org'},
   {...menuPlan,steps:[['eval','bad']]},{...menuPlan,steps:[['hidden','x']]},{...menuPlan,steps:[['click','button']]}])
   assert.throws(()=>validatePlan(JSON.stringify(plan)));
});
test('menu assertions detect missing outside click and Escape; infrastructure errors propagate',async()=>{
 function page(bug){
   let open=false;
   return {url:()=>'http://127.0.0.1:4173/antworten',isClosed:()=>false,
     keyboard:{press:key=>{if(key==='Escape'&&bug!=='escape')open=false}},
     locator:selector=>({
       click(){if(selector==='h1'){if(bug!=='outside')open=false}else open=true},
       waitFor({state}){
         if(bug==='crash')throw Error('browser crashed');
         if((selector==='h1'||open)!==(state==='visible'))throw Object.assign(Error(),{name:'TimeoutError'});
       }
     })};
 }
 assert.equal(await exercise(page(),menuPlan),true);
 for(const bug of ['outside','escape'])assert.equal(await exercise(page(bug),menuPlan),false);
 await assert.rejects(exercise(page('crash'),menuPlan),/crashed/);
});
test('Playwright sandbox uses isolated loopback and a per-ticket runner',async()=>fixture(async root=>{
 const source=path.join(root,'source');await fs.mkdir(source);
 await fs.writeFile(path.join(source,'package.json'),'{"dependencies":{"next":"16"}}');
 await fs.writeFile(path.join(source,'package-lock.json'),'{"packages":{}}');
 const calls=[];let destroyed=false;
 const vm={files:{write:async f=>calls.push(f)},execHttp:async cmd=>{
   calls.push(cmd);return {exitCode:0,stdout:cmd.includes('node /opt/browser-check.mjs')?'BUGLAB_RESULT:{"valid":true,"passed":1,"failed":0,"skipped":0,"exit":0}':''};
 },destroy:async()=>{destroyed=true}};
 const ticket={runner:{kind:'playwright',app:'next',login:true},test:{code:JSON.stringify(menuPlan)}};
 const result=await cloudTest({runner:{kind:'manual'}},root,ticket,Buffer.from('archive'),()=>{},async()=>vm);
 assert.equal(result.passed,1);assert.ok(destroyed);
 assert.ok(calls.some(c=>c.includes('playwright-core@')));
 assert.ok(calls.some(c=>/unshare --net.*ip link set lo up.*runuser -u node.*browser-check.mjs next survey/.test(c)));
 assert.ok(calls.includes('/opt/buglab-plan.json'));
}));

test('exercise preserves project ignore rules and excludes generated databases and Next types',async()=>fixture(async root=>{
 const work=path.join(root,'work'),repo=path.join(root,'exercise.git');await fs.mkdir(work);await fs.mkdir(path.join(work,'data'));
 await fs.writeFile(path.join(work,'app.js'),'export const value = 1;');
 await fs.writeFile(path.join(work,'.gitignore'),'local-output.txt\n');
 for(const file of ['local-output.txt','next-env.d.ts','data/survey.sqlite','data/survey.sqlite-wal','data/survey.sqlite-shm','data/UPPER.SQLITE','data/session.DB-JOURNAL','data/secret.json','data/.npmrc.backup','data/KEY.PEM','data/build.out'])await fs.writeFile(path.join(work,file),'generated');
 const initial=await initExercise(repo,work);
 const tree=await exec('git',['--git-dir='+repo,'ls-tree','-r','--name-only',initial]);
 assert.deepEqual(tree.stdout.trim().split(/\r?\n/),['.gitignore','app.js']);
 const ignore=await fs.readFile(path.join(work,'.gitignore'),'utf8');assert.match(ignore,/local-output.txt/);assert.match(ignore,/Buglab: local and sensitive files/);
}));

test('pre-receive identifies a rejected SQLite path without exposing its contents',async()=>fixture(async root=>{
 const {spawnSync}=await import('node:child_process');
 const work=path.join(root,'work'),repo=path.join(root,'exercise.git');await fs.mkdir(work);await fs.writeFile(path.join(work,'app.js'),'export const value=1;');
 const initial=await initExercise(repo,work);await fs.writeFile(path.join(work,'generated.sqlite'),'private-data');
 const git=['--git-dir='+repo,'--work-tree='+work];
 await exec('git',[...git,'add','-f','generated.sqlite']);
 await exec('git',[...git,'-c','user.name=Test','-c','user.email=test@localhost','commit','-m','Accidental database']);
 const sha=await head(repo),hook=path.join(repo,'hooks','pre-receive');
 const result=spawnSync(process.platform==='win32'?'python':'python3',[hook],{cwd:repo,input:initial+' '+sha+' refs/heads/main\n',encoding:'utf8'});
 assert.notEqual(result.status,0);assert.match(result.stderr,/generated\.sqlite/);assert.doesNotMatch(result.stderr,/private-data/);
}));


test('original root gitignore reaches generated exercises through ZIP import',async()=>fixture(async root=>{
 const {importZip}=await import('./hosting.mjs');const {copyTree}=await import('./lib.mjs');
 const zip=path.join(root,'source.zip'),project=path.join(root,'project'),work=path.join(root,'work'),repo=path.join(root,'exercise.git');await fs.mkdir(project);
 await exec(process.platform==='win32'?'python':'python3',['-c','import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],"w"); z.writestr("app.js","export const value = 1;"); z.writestr(".gitignore","cache.custom\\n"); z.writestr(".env","private"); z.close()',zip]);
 await importZip(await fs.readFile(zip),project,'sample.zip');
 await copyTree(path.join(project,'source'),work);
 const initial=await initExercise(repo,work);
 const ignore=await exec('git',['--git-dir='+repo,'show',initial+':.gitignore']);
 assert.match(ignore.stdout,/cache.custom/);assert.match(ignore.stdout,/Buglab: local and sensitive files/);
 await assert.rejects(fs.stat(path.join(work,'.env')));
}));

test('normal clone, edit and git add -A passes the push hook with local runtime files present',async()=>fixture(async root=>{
 const {spawnSync}=await import('node:child_process');
 const work=path.join(root,'work'),repo=path.join(root,'exercise.git'),clone=path.join(root,'clone');
 await fs.mkdir(work);await fs.writeFile(path.join(work,'app.js'),'export const broken = true;');
 const initial=await initExercise(repo,work);
 const {createServer}=await import('node:http');const {serveGit}=await import('./hosting.mjs');
 const server=createServer(async(req,res)=>{try{const url=new URL(req.url,'http://localhost');const suffix=url.pathname.endsWith('/info/refs')?'info/refs':'git-upload-pack';await serveGit(req,res,url,repo,suffix)}catch(e){res.writeHead(500);res.end(e.message)}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{await exec('git',['clone','http://127.0.0.1:'+server.address().port+'/exercise.git',clone])}finally{await new Promise(r=>server.close(r))}

 await fs.mkdir(path.join(clone,'data'));await fs.mkdir(path.join(clone,'.next'));
 for(const file of ['data/generated.sqlite','data/generated.SQLITE-shm','data/secret.json','.next/cache','next-env.d.ts','tsconfig.tsbuildinfo','.env.local'])await fs.writeFile(path.join(clone,file),'local only');
 await fs.writeFile(path.join(clone,'app.js'),'export const broken = false;');
 await exec('git',['-C',clone,'-c','core.ignoreCase=false','add','-A']);
 const staged=await exec('git',['-C',clone,'diff','--cached','--name-only']);assert.equal(staged.stdout.trim(),'app.js');
 await exec('git',['-C',clone,'-c','user.name=Test','-c','user.email=test@localhost','commit','-m','Fix bug']);
 const sha=(await exec('git',['-C',clone,'rev-parse','HEAD'])).stdout.trim();
 const result=spawnSync(process.platform==='win32'?'python':'python3',[path.join(repo,'hooks','pre-receive')],{cwd:clone,input:initial+' '+sha+' refs/heads/main\n',encoding:'utf8'});
 assert.equal(result.status,0,result.stderr);assert.equal(await fs.readFile(path.join(clone,'data/generated.sqlite'),'utf8'),'local only');
}));

test('direct SSO login sets a scoped secure Buglab grant and rejects invalid central codes',async()=>{
 const {createBuglabAuth}=await import('./auth.mjs');
 const secret='a'.repeat(64),grant='b'.repeat(64),now=Date.now(),headers=[],calls=[];
 let status=200;
 const auth=createBuglabAuth({secret,clock:()=>now,fetchAuth:async(url,options)=>{
   calls.push({url,options});return {status,ok:status===200,json:async()=>({grant,expiresAt:now+100000})}
 }});
 let redirect;
 const res={appendHeader:(name,value)=>headers.push({name,value}),writeHead:(status,h)=>{redirect={status,h}},end(){}};
 await auth.login(res,'allowed code');
 assert.equal(calls[0].url,'https://bisqwitt.dev/sso/login');
 assert.equal(calls[0].options.headers.Authorization,'Bearer '+secret);
 assert.deepEqual(JSON.parse(calls[0].options.body),{code:'allowed code'});
 assert.match(headers[0].value,/^__Host-bisqwitt-buglab=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax/);
 assert.equal(redirect.status,303);
 assert.equal(redirect.h.Location,'https://buglab.bisqwitt.dev/');
 status=401;await assert.rejects(auth.login(res,'wrong'),e=>e.status===401);
 status=429;await assert.rejects(auth.login(res,'wrong'),e=>e.status===429);
 status=503;await assert.rejects(auth.login(res,'wrong'),e=>e.status===503);
 assert.equal(headers.length,2);
});

test('Gitea creates private repo, grants write and retrieves exact commit without permanent checkout',async()=>fixture(async root=>{
 const {createServer}=await import('node:http');
 const {serveGit}=await import('./hosting.mjs');
 const {pathToFileURL}=await import('node:url');
 const repo=path.join(root,'remote.git'),work=path.join(root,'seed'),id='c'.repeat(32);
 await fs.mkdir(work);await fs.writeFile(path.join(work,'app.js'),'broken');
 await exec('git',['init','--bare','--initial-branch=main',repo]);
 await exec('git',['--git-dir='+repo,'config','http.receivepack','true']);
 let permission;
 const server=createServer(async(req,res)=>{
  try{
   const url=new URL(req.url,'http://localhost');
   if(!url.pathname.startsWith('/api/')){
    return await serveGit(req,res,url,repo,url.pathname.split('.git/')[1]);
   }
   if(url.pathname.endsWith('/branches/main'))return res.end(JSON.stringify({commit:{id:await head(repo)}}));
   let body='';for await(const chunk of req)body+=chunk;
   const data=JSON.parse(body);
   if(req.method==='POST')return res.end(JSON.stringify({private:data.private,full_name:'buglab/'+data.name}));
   permission=data.permission;res.writeHead(204);res.end();
  }catch{res.writeHead(500);res.end()}
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const code=(await fs.readFile(new URL('./gitea.mjs',import.meta.url),'utf8'))
   .replace('http://git.railway.internal:3000','http://127.0.0.1:'+server.address().port)
   .replace('const password=process.env.BUGLAB_GITEA_PASSWORD;', "const password='fixture';")
   .replace('./hosting.mjs',new URL('./hosting.mjs',import.meta.url).href)
   .replace('./pre-receive.py',new URL('./pre-receive.py',import.meta.url).href)
   .replace('tmpdir()',JSON.stringify(root));
  const file=path.join(root,'fixture.mjs');await fs.writeFile(file,code);
  const g=await import(pathToFileURL(file));
  const git=await g.createExercise(id,'Example',work);
  assert.equal(permission,'write');
  assert.equal(g.cloneURL(git.name),'https://git.bisqwitt.dev/buglab/exercise-'+id+'.git');
  assert.deepEqual(await g.exerciseArchive(root,{git},git.initial),await archiveGit(repo,git.initial));
  assert.ok(!(await fs.readdir(root)).some(x=>x.startsWith('buglab-git-')));
 }finally{server.close()}
}));

