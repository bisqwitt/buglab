import {spawn} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';

const origin='http://127.0.0.1:4173';
export async function exercise(page,plan){
 for(const [action,target,value] of plan.steps){
   if(action==='press'){await page.keyboard.press(target);continue}
   const locator=page.locator(target);
   if(action==='click')await locator.click();
   else if(action==='fill')await locator.fill(value);
   else if(action==='visible'||action==='hidden'){
     try{await locator.waitFor({state:action,timeout:4500})}
     catch(error){
       if(error.name!=='TimeoutError'||page.isClosed()||!page.url().startsWith(origin+'/'))throw error;
       return false;
     }
   }else throw Error('Unsupported action');
 }
 return true;
}

async function run(){
 const [app,login]=process.argv.slice(2);
 const plan=JSON.parse(await readFile('/opt/buglab-plan.json','utf8'));
 const {chromium}=await import('playwright-core');
 const args=app==='next'?['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port','4173']:
   ['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','4173','--strictPort'];
 const password=randomUUID();
 const server=spawn(process.execPath,args,{stdio:'ignore',detached:true,env:{...process.env,NEXT_TELEMETRY_DISABLED:'1',...(login==='survey'?{ADMIN_INITIAL_PASSWORD:password}:{})}});
 let browser,reason='Webserver konnte nicht gestartet werden.';
 try{
   const deadline=Date.now()+75000;
   while(true){
     if(server.exitCode!==null||Date.now()>deadline)throw Error();
     try{await fetch(origin,{redirect:'manual',signal:AbortSignal.timeout(4000)});break}catch{await wait(400)}
   }
   reason='Chromium konnte nicht gestartet werden.';
   browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true});
   const page=await browser.newPage({locale:'de-CH',serviceWorkers:'block'});
   page.setDefaultTimeout(10000);
   await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   if(login==='survey'){
     reason='Anmeldung an der lokalen Testdatenbank fehlgeschlagen.';
     const source=await readFile('app/db.js','utf8');
     const email=source.match(/INSERT INTO administrator[^\n]*?\.run\(['"]([^'"]+@[^'"]+)['"]/i)?.[1];
     if(!email)throw Error();
     await page.goto(origin,{timeout:45000});
     await page.fill('input[name=email]',email);
     await page.fill('input[name=password]',password);
     await page.getByRole('button',{name:'Anmelden'}).click();
     await page.waitForURL(origin+'/antworten',{timeout:45000});
   }
   reason='Testseite oder Bedienelement nicht erreichbar.';
   let unhealthy=false;
   page.on('crash',()=>{unhealthy=true});
   page.on('pageerror',()=>{unhealthy=true});
   page.on('response',r=>{if(r.status()>=500)unhealthy=true});
   const response=await page.goto(new URL(plan.path,origin).href,{timeout:45000});
   if(!response?.ok())throw Error();
   const passed=await exercise(page,plan);
   if(unhealthy||server.exitCode!==null||page.isClosed()||!page.url().startsWith(origin+'/'))throw Error();
   return {valid:true,passed:+passed,failed:+!passed,skipped:0,exit:passed?0:1};
 }catch{return {valid:false,passed:0,failed:0,skipped:0,exit:2,reason}}
 finally{
   await browser?.close().catch(()=>{});
   try{process.kill(-server.pid,'SIGKILL')}catch{}
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 console.log('BUGLAB_RESULT:'+JSON.stringify(await run()));
}
