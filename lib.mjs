import {promises as fs} from 'node:fs';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID, createHash} from 'node:crypto';
export const exec=promisify(execFile);
export const uid=()=>randomUUID().replaceAll('-','');
export const kinds={logic:'Logik',ui:'Oberfläche',db:'Datenbank',api:'API',state:'Zustand',validation:'Validierung',performance:'Performance'};
export const idOk=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s);
export const isPath=f=>typeof f==='string'&&f.length<=240&&!/[\\:\x00-\x1f]/.test(f)&&f.split('/').every(s=>s&&s!=='.'&&s!=='..'&&(!s.startsWith('.')||f==='.gitignore')&&!/[. ]$/.test(s));
const blocked=/(^|\/)(node_modules|vendor|dist|build|coverage|target|__pycache__|secrets?|credentials?|\.git|\.next|\.venv|venv|generated)(\/|\.|$)|(^|\/)(\.env[^/]*|id_rsa|id_ed25519|auth\.json|[^/]*(?:secret|credential|private[-_]?key)[^/]*)$|\.(?:pem|p12|key|pfx|jks|sqlite3?|db)$/i;
export const allowed=f=>isPath(f)&&!blocked.test(f);
export const sourceFile=f=>allowed(f)&&/\.(?:[cm]?[jt]sx?|py|java|kt|cs|go|rs|rb|php|vue|svelte|swift|dart|gd|css|scss|html|sql)$/i.test(f)&&!/(^|\/)(test[s]?|spec[s]?|__tests__|scripts?|migrations?)(\/|$)|\.(?:test|spec|config|d)\.[^/]+$|(^|\/)(webpack|vite|vitest|jest|next|eslint|babel|postcss|tailwind|prisma)\.config\./i.test(f);
export const safeEnv=()=>Object.fromEntries(Object.entries(process.env).filter(([k])=>!/(TOKEN|SECRET|PASSWORD|API_KEY|CREDENTIAL)/i.test(k)));
export function resolveInside(root,rel){if(!isPath(rel))throw Error('Unzulässiger Dateipfad.');const p=path.resolve(root,...rel.split('/'));if(!inside(root,p))throw Error('Datei ausserhalb des Projekts.');return p}
function inside(root,file){const r=path.relative(root,file);return !!r&&!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep)}
export const sha=s=>createHash('sha256').update(s).digest('hex');
export async function json(file){return JSON.parse(await fs.readFile(file,'utf8'))}
export async function save(file,value){const temp=file+'.'+uid()+'.tmp';await fs.writeFile(temp,JSON.stringify(value,null,2)+'\n',{mode:0o600});await fs.rename(temp,file)}
async function regularInside(root,rel){const file=resolveInside(root,rel);const st=await fs.lstat(file);if(!st.isFile()||st.isSymbolicLink())return null;const real=await fs.realpath(file);if(!inside(root,real))return null;return {file,st}}
const MAX_TOTAL=160*1024*1024, MAX_FILE=10*1024*1024;
export async function snapshotRepo(input,dest){
 if(typeof input!=='string'||!path.isAbsolute(input)||input.length>1000)throw Error('Gib einen absoluten lokalen Git-Repository-Pfad an.');
 const root=await fs.realpath(input.trim());const opts={cwd:root,encoding:'utf8',maxBuffer:6_000_000,timeout:20_000,env:safeEnv(),windowsHide:true};
 let actual;try{actual=(await exec('git',['rev-parse','--show-toplevel'],opts)).stdout.trim()}catch{throw Error('Kein lesbares Git-Repository. Bitte den lokalen Stammordner angeben.')}
 if(path.relative(await fs.realpath(actual),root)!=='')throw Error('Bitte den Git-Stammordner angeben: '+actual);
 const raw=(await exec('git',['ls-files','-z','--cached'],opts)).stdout;
 const files=[...new Set(raw.split('\0').filter(Boolean))];if(files.length>15000)throw Error('Repository zu gross (maximal 15’000 getrackte Dateien).');
 await fs.mkdir(dest,{recursive:true});let total=0,skipped=0;const copied=[];
 for(const rel of files){if(!allowed(rel)){skipped++;continue}let info;try{info=await regularInside(root,rel)}catch{skipped++;continue}
 if(!info||info.st.size>MAX_FILE){skipped++;continue}total+=info.st.size;if(total>MAX_TOTAL)throw Error('Repository zu gross (maximal 160 MB).');
 const out=resolveInside(dest,rel);await fs.mkdir(path.dirname(out),{recursive:true});await fs.copyFile(info.file,out);copied.push(rel)}
 if(!copied.some(sourceFile))throw Error('Keine geeigneten Quelldateien gefunden.');
 return {origin:root,name:path.basename(root),files:copied.sort(),skipped,total};
}
export async function enumerate(root){const out=[];let total=0;async function visit(dir,prefix=''){for(const item of await fs.readdir(dir,{withFileTypes:true})){const rel=prefix+item.name;if(!allowed(rel)||item.isSymbolicLink())continue;const local=resolveInside(root,rel);if(item.isDirectory()){await visit(local,rel+'/');continue}if(!item.isFile())continue;const st=await fs.stat(local);if(st.size>MAX_FILE)continue;total+=st.size;if(total>MAX_TOTAL||out.length>15000)throw Error('Übungskopie zu gross.');out.push(rel)}}await visit(root);return out.sort()}
export async function copyTree(src,dest){await fs.mkdir(dest,{recursive:true});for(const rel of await enumerate(src)){const info=await regularInside(src,rel);if(!info)continue;const target=resolveInside(dest,rel);await fs.mkdir(path.dirname(target),{recursive:true});await fs.copyFile(info.file,target)}}
export async function readText(root,f,limit=100_000){const info=await regularInside(root,f);if(!info||info.st.size>limit)return null;const t=await fs.readFile(info.file,'utf8');return t.includes('\0')||t.includes('\uFFFD')?null:t}
const redactPatterns=[/-----BEGIN [^-]+PRIVATE KEY-----[\s\S]*?-----END [^-]+PRIVATE KEY-----/g,/\b(?:ghp_|github_pat_|glpat-|sk-[a-zA-Z0-9-]{4,}|cx_)[a-zA-Z0-9_-]{12,}/g,/(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^@\s"'<>]+@/gi,/(?:password|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*['"][^'"\r\n]{8,}['"]/gi];
export const hasSecret=s=>redactPatterns.some(p=>{p.lastIndex=0;return p.test(s)});
const samplePriority=f=>/(^|\/)(package\.json|pyproject\.toml|requirements\.txt|README\.md|tsconfig\.json|vitest\.config\.[^/]+|jest\.config\.[^/]+|schema\.prisma)$/.test(f)?0:/\/(lib|services?|domain|api|components|controllers|models|routes|views)\//.test(f)?1:2;
export async function sources(root,files,preferred=[],budget=33000){
 const available=[...new Set([...preferred,...files.filter(f=>samplePriority(f)===0||sourceFile(f)||/\.(test|spec)\.[jt]sx?$/.test(f))])].filter(allowed);
 const order=[...preferred.filter(f=>available.includes(f)),...available.filter(f=>!preferred.includes(f)).sort((a,b)=>samplePriority(a)-samplePriority(b)||a.localeCompare(b))];
 const result={};let remaining=budget;
 for(const f of [...new Set(order)]){if(remaining<400||Object.keys(result).length>=32)break;const raw=await readText(root,f);if(!raw||hasSecret(raw))continue;const max=Math.min(remaining-100-f.length,preferred.includes(f)?14000:5000);if(max<200)continue;result[f]=raw.length>max?raw.slice(0,max)+'\n[excerpt ends]':raw;remaining-=JSON.stringify(result[f]).length+f.length+10}
 return result;
}
export async function detectRunner(root){try{const pkg=await json(path.join(root,'package.json'));const deps={...pkg.dependencies,...pkg.devDependencies};const lock=await fs.stat(path.join(root,'package-lock.json')).catch(()=>null);if(!lock?.isFile())return {kind:'manual',reason:'Kein package-lock.json. Automatische Tests benötigen npm-Lockfile.'};
 if(deps.vitest)return {kind:'vitest',reason:'Vitest erkannt.'};if(deps.jest)return {kind:'jest',reason:'Jest erkannt.'};
 if(typeof pkg.scripts?.test==='string'&&/\bnode\s+(?:--[\w-]+(?:=\S+)?\s+)*--test(?:\s|$)/.test(pkg.scripts.test))return {kind:'node',reason:'Node Test Runner erkannt.'};
 return {kind:'manual',reason:'Kein unterstützter Test-Runner (Vitest, Jest oder node:test) erkannt.'}
 }catch{return {kind:'manual',reason:'Automatische Tests sind in dieser Version nur für npm-Projekte verfügbar.'}}}
export function parseAnswer(answer){if(typeof answer!=='string')throw Error('Der Token muss die Berechtigung Textanfragen haben.');let s=answer.trim();const fence=s.match(/^\x60{3}(?:json)?\s*([\s\S]+?)\s*\x60{3}$/i);if(fence)s=fence[1];try{return JSON.parse(s)}catch{throw Error('Codex hat kein gültiges JSON zurückgegeben. Erneut versuchen.')}}
const text=(v,max=3000)=>{if(typeof v!=='string'||!v.trim()||v.length>max)throw Error('Unvollständige oder zu lange Codex-Antwort.');return v.trim()};
const list=(v,min,max,len=700)=>{if(!Array.isArray(v)||v.length<min||v.length>max)throw Error('Unvollständige Codex-Liste.');return v.map(x=>text(x,len))};
export function validateAnalysis(a,files){
 if(!a||typeof a!=='object'||!Array.isArray(a.types))throw Error('Ungültige Analyse.');
 const seen=new Set(),types=[];
 for(const type of a.types){if(!Object.hasOwn(kinds,type.id)||seen.has(type.id)||!Array.isArray(type.files))continue;const candidates=[...new Set(type.files)].filter(f=>files.includes(f)&&sourceFile(f)).slice(0,20);if(!candidates.length)continue;seen.add(type.id);types.push({id:type.id,label:kinds[type.id],description:text(type.description,1000),files:candidates})}
 if(!types.length)throw Error('Codex hat keine unterstützten Bug-Kategorien erkannt.');
 return {summary:text(a.summary,2500),stack:list(a.stack,1,12,80),types};
}
export function testPath(runner,id){return 'tests/buglab-regression-'+id.slice(0,12)+(runner.kind==='playwright'?'.test.json':runner.kind==='node'?'.test.mjs':runner.kind==='jest'?'.test.js':'.test.ts')}
export async function validateTicket(raw,project,id,root){
 if(!raw||!raw.mutation||!project.analysis)throw Error('Kein gültiger Bug-Vorschlag.');
 const m=raw.mutation;
 if(!project.files.includes(m.file)||!sourceFile(m.file)||!project.analysis.types.find(t=>t.id===raw.category)?.files.includes(m.file))throw Error('Bug liegt nicht in einer analysierten Quelldatei.');
 const original=await readText(root,m.file);
 if(!original||hasSecret(original))throw Error('Quelldatei nicht geeignet.');
 if(typeof m.before!=='string'||typeof m.after!=='string'||!m.before.trim()||m.before.length>14000||m.after.length>14000||m.before===m.after||original.split(m.before).length!==2)throw Error('Ersetzung muss genau einmal im Originalcode vorkommen.');
 if(hasSecret(m.after)||/child_process|execSync\s*\(|\bsubprocess\b|rm\s+-rf|Invoke-WebRequest|https?:\/\/[^'"\s]+/i.test(m.after)&&!/https?:\/\//.test(m.before))throw Error('Ungeeignete Code-Änderung.');
 const ticket={id,category:raw.category,title:text(raw.title,150),severity:['low','medium','high'].includes(raw.severity)?raw.severity:'medium',symptom:text(raw.symptom,1500),expected:text(raw.expected,1500),reproduction:list(raw.reproduction,2,7),acceptance:list(raw.acceptance,1,6),hints:list(raw.hints,3,3),mutation:{file:m.file,before:m.before,after:m.after},revealed:0,status:'open',createdAt:new Date().toISOString(),reference:{status:'pending'},attempts:[]};
 if(project.runner.kind!=='manual'){const dest=testPath(project.runner,id);if(project.files.includes(dest)||raw.test?.path!==dest)throw Error('Unerwarteter Testpfad.');const code=text(raw.test?.code,35000);if(/^\s*\x60{3}|\b(?:test|it|describe)\s*\.\s*(?:skip|only|todo)\b/.test(code)||hasSecret(code))throw Error('Ungeeigneter Regressionstest.');ticket.test={path:dest,code};}
 else ticket.reference={status:'manual',reason:project.runner.reason};
 return ticket;
}
export async function applyMutation(root,m){const file=resolveInside(root,m.file);const original=await fs.readFile(file,'utf8');if(original.split(m.before).length!==2)throw Error('Originalcode hat sich verändert.');await fs.writeFile(file,original.replace(m.before,()=>m.after),'utf8')}
export function publicTicket(t){const {mutation,test,hints,...visible}=t;return {...visible,hints:hints.slice(0,t.revealed),hintCount:hints.length}}
export const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function askHub(prompt,token,progress,fetcher=fetch){if(!/^cx_[a-f0-9]{64}$/.test(token||''))throw Error('Codex-Hub-Token für Textanfragen in den Einstellungen hinterlegen.');
 if(prompt.length>59000)throw Error('Anfrage enthält zu viel Kontext.');
 const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 const api='https://codex-hub.bisqwitt.dev/v1/jobs';
 async function request(url,opts={}){const response=await fetcher(url,{...opts,headers,redirect:'error',signal:AbortSignal.timeout(30000)});if(!response.ok)throw Object.assign(Error('Codex Hub: HTTP '+response.status),{status:response.status});return response.json()}
 const deadline=Date.now()+480000;let job;
 for(;;){try{job=await request(api,{method:'POST',body:JSON.stringify({prompt})});break}catch(e){if(![409,429].includes(e.status)||Date.now()+10000>=deadline)throw e;progress('Codex Hub ist ausgelastet…');await pause(10000)}}
 if(!/^[a-f0-9]{24}$/.test(job.id||''))throw Error('Ungültige Codex-Auftrags-ID.');
 while(Date.now()<deadline){await pause(4000);let state;try{state=await request(api+'/'+job.id)}catch(e){if([429,502,503,504].includes(e.status))continue;throw e}
 if(state.status==='done')return parseAnswer(state.answer);if(!['queued','running'].includes(state.status))throw Error('Codex-Auftrag fehlgeschlagen. Details im Codex Hub prüfen.');
 progress(state.status==='queued'?'Wartet auf Codex…':'Codex arbeitet…')}
 throw Error('Zeitlimit beim Codex Hub erreicht.');
}

