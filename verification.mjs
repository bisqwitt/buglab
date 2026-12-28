import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {testPath,hasSecret} from './lib.mjs';

export async function capabilities(root,runner){
 let pkg;
 try{
   pkg=JSON.parse(await readFile(path.join(root,'package.json'),'utf8'));
   if(!(await stat(path.join(root,'package-lock.json'))).isFile())return {};
 }catch{return {}}
 const deps={...pkg.dependencies,...pkg.devDependencies};
 const app=deps.next?'next':deps.vite?'vite':null;
 let login=false;
 if(app==='next'){
   const db=await readFile(path.join(root,'app/db.js'),'utf8').catch(()=>'');
   login=db.includes('process.env.ADMIN_INITIAL_PASSWORD')&&db.includes('INSERT INTO administrator');
 }
 return {app,login,unit:runner.kind==='manual'?'node':runner.kind};
}
export function chooseRunner(project,category){
 const {app,login,unit}=project.capabilities||{};
 if(app&&category==='ui')return {kind:'playwright',app,login};
 return unit?{kind:unit}:project.runner;
}
export function instructions(runner,id){
 const target='Testpfad EXAKT '+testPath(runner,id)+'. ';
 if(runner.kind!=='playwright')return target+'Schreibe einen eigenständigen Regressionstest für '+runner.kind+
   (runner.kind==='node'?' mit node:test und node:assert/strict als .mjs (Node 22, explizite Dateiendungen).':'')+
   ' Teste reales Verhalten, keine Quelltextvergleiche, keine Shell, Netzwerk-, Datenbank- oder Dateisystemzugriffe. Original grün, Mutation rot.';
 return target+'Buglab startet '+runner.app+' und Chromium. test.code ist ein JSON-STRING mit einem Playwright-Plan, kein JavaScript. Format {"path":"/","steps":[["visible","h1"],["click","button"],["visible","text=Menü"],["press","Escape"],["hidden","text=Menü"]]}. '+
 'Nutze nur lokale Pfade und eindeutige Playwright-Selektoren. Aktionen click, fill (dritter Wert Eingabe), press (Taste), visible, hidden. Vor hidden immer denselben Selektor mit visible prüfen. Letzter Schritt ist eine Prüfung. Teste alle Akzeptanzkriterien, ohne externe Dienste, max. 30 Schritte. Wähle einen Bug, der eine Sichtbarkeitsprüfung fehlschlagen lässt. '+
 (runner.login?'Die Sandbox meldet sich automatisch am Admin-Login an. Beginne danach auf /antworten.':'Nutze nur ohne Zugangsdaten erreichbare Seiten.');
}
export function validatePlan(code){
 const plan=JSON.parse(code);
 if(typeof plan?.path!=='string'||!/^\/(?!\/)[^\\\s]*$/.test(plan.path)||!Array.isArray(plan.steps)||!plan.steps.length||plan.steps.length>30)throw Error('Ungültiger Browserplan.');
 const seen=new Set();
 for(const step of plan.steps){
   if(!Array.isArray(step)||step.length!==(step[0]==='fill'?3:2)||step.some(v=>typeof v!=='string'||v.length>400)||!step[1]||
     !['click','fill','press','visible','hidden'].includes(step[0]))throw Error('Ungültiger Browserschritt.');
   if(step[0]==='visible')seen.add(step[1]);
   if(step[0]==='hidden'&&!seen.delete(step[1]))throw Error('Element vor dem Ausblenden prüfen.');
 }
 if(!['visible','hidden'].includes(plan.steps.at(-1)[0]))throw Error('Abschliessende Browserprüfung fehlt.');
 return plan;
}
export function prepareTest(test,runner,id){
 if(test?.path!==testPath(runner,id)||typeof test.code!=='string'||!test.code.trim()||test.code.length>35000||hasSecret(test.code)||/\b(?:test|it|describe)\s*\.\s*(?:skip|only|todo)\b/.test(test.code))throw Error('Ungültiger Regressionstest.');
 if(runner.kind==='playwright')validatePlan(test.code);
 return {path:test.path,code:test.code};
}
