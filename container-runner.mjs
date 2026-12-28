import {cpSync,existsSync,mkdirSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {run} from 'node:test';
const [kind,rel]=process.argv.slice(2);
const output=result=>console.log('BUGLAB_RESULT:'+JSON.stringify(result));
try {
 if(!/^tests\/buglab-regression-[a-f0-9]{12}\.test\.(?:ts|js|mjs)$/.test(rel))throw Error('Invalid regression path');
 cpSync('/input','/app',{recursive:true,force:true});
 const file=path.join('/app',rel);
 if(!existsSync(file))throw Error('Missing regression file');
 if(kind==='node'){
   let passed=0,failed=0,skipped=0;
   const stream=run({files:[file],concurrency:1,timeout:25000});
   for await(const ev of stream){const d=ev.data;if(ev.type==='test:pass'){if(d.skip||d.todo)skipped++;else if(d.details?.type!=='suite')passed++}
    if(ev.type==='test:fail'&&d.details?.type!=='suite'){failed++;}}
   output({passed,failed,skipped,exit:failed?1:0,valid:passed+failed>0}); 
 }else{
   const report='/tmp/buglab-report.json';
   const args=kind==='vitest'?['/app/node_modules/vitest/vitest.mjs','run',rel,'--reporter=json','--outputFile='+report,'--maxWorkers=1']:['/app/node_modules/jest/bin/jest.js','--runInBand','--runTestsByPath',file,'--json','--outputFile='+report];
   const p=spawnSync(process.execPath,args,{cwd:'/app',encoding:'utf8',timeout:65000,maxBuffer:1_000_000,env:{...process.env,CI:'true'}});
   if(!existsSync(report)){output({valid:false,passed:0,failed:0,skipped:0,exit:p.status??2,reason:'Kein Testreport. Prüfe Testkonfiguration und Abhängigkeiten.'});process.exit(0)}
   const r=JSON.parse(readFileSync(report,'utf8'));const rows=(r.testResults||[]).flatMap(x=>x.assertionResults||[]);
   const passed=rows.filter(x=>x.status==='passed').length,failed=rows.filter(x=>x.status==='failed').length,skipped=rows.filter(x=>!['passed','failed'].includes(x.status)).length;
   output({passed,failed,skipped,exit:p.status??2,valid:rows.length>0&&(!p.error),reason:rows.length?'':'Keine Tests ausgeführt.'});
 }
} catch{output({valid:false,passed:0,failed:0,skipped:0,exit:2,reason:'Test konnte nicht gestartet werden.'})}

