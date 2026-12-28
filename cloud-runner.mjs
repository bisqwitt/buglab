import {validatePlan} from './verification.mjs';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import {parseReport,classifyReference,testPassed} from './runner.mjs';
import {archiveGit,archiveSource} from './hosting.mjs';
export const configured=()=>!!process.env.BUGLAB_RAILWAY_TOKEN;
const bad=reason=>({valid:false,passed:0,failed:0,skipped:0,exit:2,reason});
const testPathRe=/^tests\/buglab-regression-[a-f0-9]{12}\.test\.(?:ts|js|mjs)$/;
export async function cloudTest(project,root,ticket,archive,progress=()=>{},factory){
 if(!configured()&&!factory)throw Error('BUGLAB_RAILWAY_TOKEN fehlt. Railway Project-Token einrichten.');
 const runner=ticket.runner||project.runner;
 const browser=runner.kind==='playwright';
 if(browser){
   if(!['next','vite'].includes(runner.app))return bad('Unbekannter Webserver.');
   try{validatePlan(ticket.test.code)}catch{return bad('Ungültiger Browserplan.')}
 }
 if(!browser&&(!ticket.test||!testPathRe.test(ticket.test.path)||!['vitest','jest','node'].includes(runner.kind)))throw Error('Kein unterstützter Regressionstest.');
 const original=path.join(root,'source');let vm;
 try{
   const pkg=await fs.readFile(path.join(original,'package.json'));const lock=await fs.readFile(path.join(original,'package-lock.json'));
   if(pkg.length>100000||lock.length>8*1024*1024)return bad('npm-Metadaten zu gross.');
   // Reject dependencies that require additional registries, local paths or Git authentication.
   const lockData=JSON.parse(lock.toString('utf8'));
   for(const value of Object.values(lockData.packages||{})){if(value.resolved&&(!value.resolved.startsWith('https://registry.npmjs.org/')||value.link))return bad('Private oder externe npm-Abhängigkeiten sind in dieser Version nicht unterstützt.')}
   const creator=factory||((await import('railway')).Sandbox.create.bind((await import('railway')).Sandbox));
   progress('Separate Railway-Test-Sandbox startet…');
   vm=await creator({token:process.env.BUGLAB_RAILWAY_TOKEN,authType:'project-token',environmentId:process.env.RAILWAY_ENVIRONMENT_ID,
     image:'node:22-bookworm',networkIsolation:'ISOLATED',resources:{cpu:1,memoryGB:browser?4:2},destroyAfterIdleMinutes:10,env:{}});
   async function command(s,timeout=90){const result=await vm.execHttp(s,{timeoutSec:timeout});if(result.exitCode!==0||result.timedOut)throw Error('Sandbox-Schritt fehlgeschlagen.');return result}
   progress('Commit und versteckter Test werden übertragen…');
   await command('set -eu; install -d -o node -g node -m 700 /work /work/project; install -d -m 700 /root/buglab; command -v unshare; command -v runuser; unshare --net true',30);
   // No Railway/Codex credentials or Git token are provided to the VM.
   await vm.files.write('/work/source.tgz',archive,{mode:0o644});
   await vm.files.write('/work/original-package.json',pkg,{mode:0o644});
   await vm.files.write('/work/original-package-lock.json',lock,{mode:0o644});
   if(browser){
     progress('Chromium und Playwright in der Test-Sandbox installieren.');
     await command('set -eu; apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --no-install-recommends chromium iproute2 fonts-liberation; npm install --prefix /opt --ignore-scripts --no-audit --no-fund playwright-core@1.56.1',300);
     await vm.files.write('/opt/buglab-plan.json',ticket.test.code,{mode:0o444});
     await vm.files.write('/opt/browser-check.mjs',await fs.readFile(new URL('./browser-check.mjs',import.meta.url)),{mode:0o444});
   }else{
     await vm.files.write('/root/buglab/test',ticket.test.code,{mode:0o600});
     await vm.files.write('/opt/buglab-check.mjs',await fs.readFile(new URL('./cloud-check.mjs',import.meta.url)),{mode:0o644});
   }
   // Extract only as a non-root account. Freeze dependency metadata to the baseline.
   await command('set -eu; runuser -u node -- tar -xzf /work/source.tgz -C /work/project --no-same-owner --no-same-permissions; install -o node -g node -m 644 /work/original-package.json /work/project/package.json; install -o node -g node -m 644 /work/original-package-lock.json /work/project/package-lock.json',60);
   progress('npm-Abhängigkeiten ohne Lifecycle-Skripte installieren…');
   await command('set -eu; cd /work/project; runuser -u node -- env -i HOME=/home/node PATH=/usr/local/bin:/usr/bin:/bin npm_config_registry=https://registry.npmjs.org npm ci --ignore-scripts --no-audit --no-fund',240);
   if(browser){
     progress('Playwright prüft die Anwendung mit Chromium im isolierten Netzwerk.');
     const check=await command('set -eu; cd /work/project; unshare --net -- sh -ec "ip link set lo up; exec runuser -u node -- env -i HOME=/home/node PATH=/usr/local/bin:/usr/bin:/bin CI=true node /opt/browser-check.mjs '+runner.app+' '+(runner.login?'survey':'none')+'"',215);
     if(check.truncated)return bad('Browserreport abgeschnitten.');
     return parseReport(check.stdout);
   }
   const dest='/work/project/'+ticket.test.path;
   await command('set -eu; install -d -o node -g node -m 755 /work/project/tests; install -o root -g root -m 444 /root/buglab/test '+dest,30);
   progress('Regressionstest läuft ohne Netzwerk und ohne Root-Rechte…');
   // Fail closed: no fallback to network-enabled tests if unshare is unavailable.
   const check=await command('set -eu; cd /work/project; unshare --net -- runuser -u node -- env -i HOME=/home/node PATH=/usr/local/bin:/usr/bin:/bin CI=true node /opt/buglab-check.mjs '+runner.kind+' '+ticket.test.path,100);
   if(check.truncated)return bad('Testreport abgeschnitten.');return parseReport(check.stdout);
 }catch{return bad('Cloud-Test nicht ausführbar. Sandbox, Paketinstallation oder Testkonfiguration prüfen.')}
 finally{if(vm){try{await vm.destroy()}catch{/* idle destruction is the fallback */}}}
}
export async function cloudReference(p,root,t,progress){
 const clean=await cloudTest(p,root,t,await archiveSource(path.join(root,'source')),progress);
 if(!testPassed(clean))return {status:'invalid',clean,reason:clean.reason||'Regressionstest besteht im Original nicht oder ist nicht ausführbar.'};
 const buggy=await cloudTest(p,root,t,await archiveGit(path.join(root,'tickets',t.id,'exercise.git'),t.git.initial),progress);
 return classifyReference(clean,buggy)
}
export async function cloudVerify(p,root,t,commit,progress){
 return cloudTest(p,root,t,await archiveGit(path.join(root,'tickets',t.id,'exercise.git'),commit),progress)
}

