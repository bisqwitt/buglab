import {promises as fs} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {exec,uid,safeEnv,copyTree,applyMutation,resolveInside} from './lib.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const docker=(args,timeout=10000)=>exec('docker',args,{timeout,maxBuffer:2_000_000,encoding:'utf8',windowsHide:true,env:safeEnv()});
export const imageName=p=>'buglab-local-'+p.id;
export async function dockerAvailable(){try{await docker(['version','--format','{{.Server.Version}}']);return true}catch{return false}}
export async function prepareImage(project,root,progress){
 if(project.runner.kind==='manual')throw Error(project.runner.reason);
 if(!await dockerAvailable())throw Error('Docker Desktop starten und warten, bis die Docker Engine bereit ist.');
 const context=path.join(root,'build-'+uid());await fs.mkdir(context);try{
 for(const f of ['package.json','package-lock.json'])await fs.copyFile(path.join(root,'source',f),path.join(context,f));
 await fs.copyFile(path.join(here,'container-runner.mjs'),path.join(context,'container-runner.mjs'));
 await fs.writeFile(path.join(context,'Dockerfile'),['FROM node:22-bookworm-slim','WORKDIR /app','COPY package.json package-lock.json ./','RUN npm ci --ignore-scripts --no-audit --no-fund','RUN chown -R node:node /app','COPY container-runner.mjs /opt/buglab-runner.mjs','USER node','CMD ["node","/opt/buglab-runner.mjs"]'].join('\n'));
 progress('Docker lädt das Node-Image und installiert Abhängigkeiten…');
 try{await docker(['build','--tag',imageName(project),context],600000)}catch{throw Error('Docker-Build fehlgeschlagen. npm-Lockfile, Registry-Zugriff und benötigte Installationsskripte prüfen.')}
 }finally{await fs.rm(context,{recursive:true,force:true})}
}
export async function imageReady(project){if(project.runner.kind==='manual')return false;try{await docker(['image','inspect',imageName(project)]);return true}catch{return false}}
export function parseReport(stdout){const line=stdout.split(/\r?\n/).filter(l=>l.startsWith('BUGLAB_RESULT:')).at(-1);if(!line)throw Error('Kein verwertbares Ergebnis aus dem Container.');const r=JSON.parse(line.slice('BUGLAB_RESULT:'.length));if(!['passed','failed','skipped','exit'].every(k=>Number.isInteger(r[k]))||typeof r.valid!=='boolean')throw Error('Ungültiger Testreport.');return {passed:r.passed,failed:r.failed,skipped:r.skipped,exit:r.exit,valid:r.valid,reason:typeof r.reason==='string'?r.reason.slice(0,250):''}}
export const testPassed=r=>r.valid&&r.exit===0&&r.passed>0&&r.failed===0&&r.skipped===0;
export const testFailed=r=>r.valid&&r.exit!==0&&r.failed>0&&r.skipped===0;
export function classifyReference(clean,buggy){if(testPassed(clean)&&testFailed(buggy))return {status:'validated',clean,buggy};return {status:'invalid',clean,buggy,reason:!testPassed(clean)?'Regressionstest besteht im Original nicht.':'Regressionstest erkennt den eingebauten Bug nicht zuverlässig.'}}
async function runTest(project,root,source,ticket,mutate=false){
 const work=path.join(root,'verify-'+uid());const name='buglab-run-'+uid();await fs.mkdir(work);
 try{await copyTree(source,work);if(mutate)await applyMutation(work,ticket.mutation);
 const target=resolveInside(work,ticket.test.path);await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,ticket.test.code);
 if(work.includes(','))throw Error('Projektpfad mit Komma wird von Docker nicht unterstützt.');
 const result=await docker(['run','--rm','--name',name,'--network','none','--memory','1g','--cpus','2','--pids-limit','256','--cap-drop','ALL','--security-opt','no-new-privileges','--mount','type=bind,source='+work+',target=/input,readonly',imageName(project),'node','/opt/buglab-runner.mjs',project.runner.kind,ticket.test.path],100000);
 return parseReport(result.stdout);
 }catch(e){return {valid:false,passed:0,failed:0,skipped:0,exit:2,reason:e.message.startsWith('Command failed')?'Docker-Test konnte nicht ausgeführt werden.':e.message.slice(0,250)}}finally{try{await docker(['rm','-f',name],10000)}catch{}await fs.rm(work,{recursive:true,force:true})}
}
export async function referenceCheck(project,root,ticket,progress){if(!ticket.test)throw Error('Kein automatischer Regressionstest verfügbar.');if(!await imageReady(project))throw Error('Zuerst die Docker-Testumgebung vorbereiten.');
 progress('Regressionstest gegen unverändertes Original…');const clean=await runTest(project,root,path.join(root,'source'),ticket);
 if(!testPassed(clean))return {status:'invalid',clean,reason:'Regressionstest besteht im Original nicht.'};
 progress('Regressionstest gegen absichtlich fehlerhafte Version…');const buggy=await runTest(project,root,path.join(root,'source'),ticket,true);return classifyReference(clean,buggy)}
export async function verifyFix(project,root,ticket,worktree,progress){if(ticket.reference.status!=='validated')throw Error('Der Regressionstest muss zuerst Original und Bug korrekt unterscheiden.');if(!await imageReady(project))throw Error('Docker-Testumgebung nicht verfügbar.');progress('Dein Fix wird im isolierten Container geprüft…');return runTest(project,root,worktree,ticket)}

