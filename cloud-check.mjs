import {existsSync,readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {run} from 'node:test';
const [kind,rel]=process.argv.slice(2),root='/work/project';
const out=r=>console.log('BUGLAB_RESULT:'+JSON.stringify(r));
try {
 if(!/^tests\/buglab-regression-[a-f0-9]{12}\.test\.(?:ts|js|mjs)$/.test(rel))throw Error('Invalid test path');
 const file=root+'/'+rel;
 if(kind==='node'){
   let passed=0,failed=0,skipped=0;
   for await(const event of run({files:[file],concurrency:1,timeout:25000})){const d=event.data;
      if(event.type==='test:pass'){if(d.skip||d.todo)skipped++;else if(d.details?.type!=='suite')passed++}
      if(event.type==='test:fail'&&d.details?.type!=='suite')failed++}
   out({valid:passed+failed>0,passed,failed,skipped,exit:failed?1:0});
 }else{
   const report='/tmp/buglab-report.json';
   const args=kind==='vitest'?[root+'/node_modules/vitest/vitest.mjs','run',rel,'--reporter=json','--outputFile='+report,'--maxWorkers=1']:[root+'/node_modules/jest/bin/jest.js','--runInBand','--runTestsByPath',file,'--json','--outputFile='+report];
   const p=spawnSync(process.execPath,args,{cwd:root,encoding:'utf8',timeout:65000,maxBuffer:1_000_000,env:process.env});
   if(!existsSync(report)){out({valid:false,passed:0,failed:0,skipped:0,exit:2,reason:'Kein Testreport.'});process.exit(0)}
   const r=JSON.parse(readFileSync(report,'utf8'));const rows=(r.testResults||[]).flatMap(x=>x.assertionResults||[]);
   out({valid:rows.length>0&&!p.error,passed:rows.filter(x=>x.status==='passed').length,failed:rows.filter(x=>x.status==='failed').length,skipped:rows.filter(x=>!['passed','failed'].includes(x.status)).length,exit:p.status??2})
 }
}catch{out({valid:false,passed:0,failed:0,skipped:0,exit:2,reason:'Test nicht ausführbar.'})}

