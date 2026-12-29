import test from 'node:test';
import assert from 'node:assert/strict';
import {verificationPanel} from './public/verification-panel.js';
const initial='a'.repeat(40),head='b'.repeat(40),newHead='c'.repeat(40);
const base={reference:{status:'validated'},git:{initial,head:initial,checked:null},attempts:[]};
const view=t=>verificationPanel({...base,...t},{runnerConfigured:true});
const passed={commit:head,passed:true,result:{valid:true,exit:0,passed:1,failed:0,skipped:0}};
test('validated reference is not presented as a successful fix',()=>{
 const html=view({});assert.match(html,/Wartet auf deinen Bugfix/);assert.match(html,/Automatischer Test bereit/);assert.doesNotMatch(html,/Bugfix bestanden|data-action="retry"/);
});
test('new push does not inherit the previous commit result',()=>{
 const html=view({git:{initial,head:newHead,checked:head},attempts:[passed]});assert.match(html,/Dein Push wartet/);assert.doesNotMatch(html,/Bugfix bestanden|data-action="retry"/);
});
test('tested commit can be retried and is shown as passed',()=>{
 const html=view({git:{initial,head,checked:head},attempts:[passed]});assert.match(html,/Bugfix bestanden/);assert.match(html,/Letzten Push erneut prüfen/);
});
test('failed test is distinct from an unusable test result',()=>{
 const git={initial,head,checked:head};
 const html=view({git,attempts:[{commit:head,passed:false,result:{valid:true,failed:1,skipped:0,exit:1}}]});assert.match(html,/Bugfix noch nicht bestanden/);
 const invalid=view({git,attempts:[{commit:head,passed:false,result:{valid:false,reason:'<error>'}}]});assert.match(invalid,/Prüfung nicht auswertbar/);assert.match(invalid,/&lt;error&gt;/);
});
test('invalid reference can be retried separately from a fix',()=>{
 const html=view({reference:{status:'invalid'},acceptance:['Example']});assert.match(html,/Test erneut vorbereiten/);assert.match(html,/Manuelle Prüfung/);assert.doesNotMatch(html,/Letzten Push erneut prüfen/);
});

test('spinner is displayed only during active fix or reference checks',()=>{
 const git={initial,head,checked:null};
 assert.match(view({git,checking:'Push prüfen'}),/class="spinner fix-spinner"/);
 assert.match(view({reference:{status:'pending'},checking:'Regressionstest validieren'}),/class="spinner fix-spinner"/);
 assert.doesNotMatch(view({git}),/class="spinner fix-spinner"/);
 assert.doesNotMatch(view({git,checking:'Tageslimit der Sandbox-Prüfungen erreicht'}),/class="spinner fix-spinner"/);
 assert.doesNotMatch(view({reference:{status:'pending'}}),/class="spinner fix-spinner"/);
 assert.doesNotMatch(view({git:{...git,checked:head},attempts:[passed]}),/class="spinner fix-spinner"/);
 assert.doesNotMatch(view({}),/class="spinner fix-spinner"/);
});

test('verification requests lock retry and refresh controls while showing progress',()=>{
 const ticket={...base,git:{initial,head,checked:head},attempts:[passed]};
 const html=verificationPanel(ticket,{runnerConfigured:true,request:'retry'});
 assert.match(html,/data-action="retry" disabled/);
 assert.match(html,/data-action="refresh-status" disabled/);
 assert.match(html,/class="fix-request"/);
 const running=verificationPanel({...ticket,checking:'Push prüfen'},{runnerConfigured:true});
 assert.match(running,/data-action="refresh-status" disabled/);
});
