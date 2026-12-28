import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {promises as fs} from 'node:fs';
import {exec,allowed,sourceFile,hasSecret,validateAnalysis,validateTicket,applyMutation,copyTree,publicTicket,parseAnswer,detectRunner,snapshotRepo,testPath,resolveInside} from './lib.mjs';
import {classifyReference,testPassed,testFailed,parseReport} from './runner.mjs';
async function fixture(fn){const root=await fs.mkdtemp(path.join(os.tmpdir(),'buglab-test-'));try{await fn(root)}finally{await fs.rm(root,{recursive:true,force:true})}}
const good={valid:true,passed:1,failed:0,skipped:0,exit:0},bad={valid:true,passed:0,failed:1,skipped:0,exit:1};
test('source filters reject traversal, credentials and generated files',()=>{
 assert.equal(sourceFile('src/game.ts'),true);assert.equal(sourceFile('src/app/page.tsx'),true);
 for(const f of ['.env','src/../evil.ts','src/.env.ts','node_modules/foo.ts','src/credentials/token.ts','src/generated/x.ts','src/game.test.ts','vite.config.ts'])assert.equal(sourceFile(f),false,f);
 assert.equal(allowed('package-lock.json'),true);assert.equal(allowed('ssh/private.key'),false);
 assert.throws(()=>resolveInside('C:\\repo','../outside'),/Dateipfad/);
 assert.equal(hasSecret('postgresql://user:password@example.com/db'),true);
});
test('analysis accepts only existing files and known bug categories',()=>{
 const a=validateAnalysis({summary:'Projekt',stack:['Node'],types:[{id:'logic',description:'Logik',files:['src/game.js','../escape.js','src/none.js']},{id:'unknown',description:'X',files:['src/game.js']}]},['src/game.js']);
 assert.deepEqual(a.types.map(t=>[t.id,t.files]),[['logic',['src/game.js']]]);
});
test('mutation is applied only to exercise copy and hidden from ticket API',async()=>fixture(async root=>{
 const src=path.join(root,'baseline'),dest=path.join(root,'exercise');await fs.mkdir(path.join(src,'src'),{recursive:true});await fs.writeFile(path.join(src,'src','game.js'),'export const score = x => x + 1;\n');
 const p={files:['src/game.js'],analysis:{types:[{id:'logic',files:['src/game.js']}]},runner:{kind:'node'}},id='a'.repeat(32);
 const proposal={category:'logic',title:'Punktestand falsch',severity:'medium',symptom:'Zu wenig Punkte.',expected:'Punkte erhöhen.',reproduction:['Punkt sammeln','Punktestand prüfen'],acceptance:['Ein Punkt dazu'],hints:['Zähler','Grenze','Addition'],mutation:{file:'src/game.js',before:'x + 1',after:'x - 1'},test:{path:testPath(p.runner,id),code:'import {test} from "node:test";'}};
 const ticket=await validateTicket(proposal,p,id,src);await copyTree(src,dest);await applyMutation(dest,ticket.mutation);
 assert.equal(await fs.readFile(path.join(src,'src','game.js'),'utf8'),'export const score = x => x + 1;\n');assert.match(await fs.readFile(path.join(dest,'src','game.js'),'utf8'),/x - 1/);
 assert.equal(publicTicket(ticket).mutation,undefined);assert.equal(publicTicket(ticket).test,undefined);assert.deepEqual(publicTicket(ticket).hints,[]);
 ticket.revealed=1;assert.deepEqual(publicTicket(ticket).hints,['Zähler']);
 await assert.rejects(validateTicket({...proposal,mutation:{file:'src/game.js',before:'missing',after:'0'}},p,id,src),/genau einmal/);
 await assert.rejects(validateTicket({...proposal,test:{path:'../evil.js',code:'test()'}},p,id,src),/Testpfad/);
}));
test('reference requires passing baseline and failing buggy version',()=>{
 assert.equal(classifyReference(good,bad).status,'validated');assert.equal(classifyReference(good,good).status,'invalid');assert.equal(classifyReference(bad,bad).status,'invalid');
 assert.equal(testPassed({...good,skipped:1}),false);assert.equal(testPassed({...good,passed:0}),false);assert.equal(testFailed({...bad,valid:false}),false);
 assert.deepEqual(parseReport('noise\nBUGLAB_RESULT:'+JSON.stringify(good)),{...good,reason:''});
});
test('Codex JSON responses are parsed; invalid or wrong scope rejected',()=>{
 assert.deepEqual(parseAnswer('{"ok":true}'),{ok:true});assert.deepEqual(parseAnswer('\x60\x60\x60json\n{"ok":true}\n\x60\x60\x60'),{ok:true});assert.throws(()=>parseAnswer({test:'x'}),/Textanfragen/);assert.throws(()=>parseAnswer('not JSON'),/JSON/);
});
test('npm runner detected and unknown stacks explicitly manual',async()=>fixture(async root=>{
 await fs.writeFile(path.join(root,'package.json'),JSON.stringify({devDependencies:{vitest:'4'}}));await fs.writeFile(path.join(root,'package-lock.json'),'{}');
 assert.equal((await detectRunner(root)).kind,'vitest');await fs.writeFile(path.join(root,'package.json'),JSON.stringify({scripts:{test:'node --test'}}));assert.equal((await detectRunner(root)).kind,'node');
 await fs.unlink(path.join(root,'package-lock.json'));assert.equal((await detectRunner(root)).kind,'manual');
}));
test('actual Git snapshot excludes tracked secret and untracked files',async()=>fixture(async root=>{
 const repo=path.join(root,'repo'),dest=path.join(root,'snapshot');await fs.mkdir(repo);
 await exec('git',['init','-q'],{cwd:repo});
 await fs.mkdir(path.join(repo,'src'));await fs.writeFile(path.join(repo,'src','game.js'),'export const score = 1;\n');
 await fs.writeFile(path.join(repo,'.env'),'TOKEN=example');await fs.writeFile(path.join(repo,'untracked.js'),'not tracked');
 await exec('git',['add','src/game.js','.env'],{cwd:repo});const s=await snapshotRepo(repo,dest);
 assert.deepEqual(s.files,['src/game.js']);assert.equal(s.skipped,1);await assert.rejects(fs.stat(path.join(dest,'.env')));await assert.rejects(fs.stat(path.join(dest,'untracked.js')));
}));

