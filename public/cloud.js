const $=id=>document.getElementById(id),key=document.querySelector('meta[name="buglab-key"]').content;
const E=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let state={projects:[],tokenConfigured:false,runnerConfigured:false},pid=null,tid=null,category='auto',difficulty='Mittel',mode='',job=null,lastState='',toastTimer,dialogProjectId=null,importMode='git';
const labels={logic:'Logik',ui:'UI',db:'Datenbank',api:'API',validation:'Validierung',state:'Zustand',performance:'Performance'};
const states={open:'Offen',in_progress:'In Arbeit',resolved:'Gelöst',manual_done:'Manuell geprüft'};
const p=()=>state.projects.find(x=>x.id===pid),t=()=>p()?.tickets.find(x=>x.id===tid);const dis=()=>job?' disabled':'';
const badge=(v,c='')=>'<span class="pill '+c+'">'+E(v)+'</span>';
const stat=t=>badge(states[t.status]||'Offen',t.status==='resolved'?'good':t.status==='in_progress'?'warn':'');
const ref=t=>badge({pending:'Referenzprüfung wartet',validated:'Regressionstest validiert',invalid:'Test nicht validiert',manual:'Manuelle Prüfung'}[t.reference.status],t.reference.status==='validated'?'good':t.reference.status==='invalid'?'bad':'warn');
const verificationRequests=new Set();
const btn=(action,label,cls='secondary',id='',disabled=false)=>'<button class="'+cls+'" data-action="'+action+'" data-id="'+E(id)+'"'+(disabled?' disabled':dis())+'>'+E(label)+'</button>';
function clearDialogError(){
 const box=$('dialogError');box.hidden=true;box.textContent='';
}
$('dialogForm').addEventListener('input',clearDialogError);
function toast(msg,type=''){
 if(type==='error' && $('dialog').open){
   const box=$('dialogError');box.hidden=false;box.textContent=msg;
   box.scrollIntoView({block:'nearest'});return;
 }
 const e=$('toast');e.textContent=msg;e.className='toast '+type;e.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>e.hidden=true,5500)}
async function api(url,value,zip=false){const r=await fetch(url,{headers:{'x-buglab-key':key,...(value!==undefined?{'Content-Type':zip?'application/zip':'application/json'}:{})},...(value!==undefined?{method:'POST',body:zip?value:JSON.stringify(value)}:{})});let data;try{data=await r.json()}catch{throw Error('Anmeldung oder Serverantwort ungültig.')}if(r.status===401){location.replace('/');throw Error('Anmeldung erforderlich.')}if(!r.ok)throw Error(data.error||'Anfrage fehlgeschlagen');return data}
function side(){const project=p(),ticket=t();$('projectList').innerHTML=state.projects.map(x=>'<button class="project-nav '+(x.id===pid?'active':'')+'" data-action="project" data-id="'+x.id+'"><span class="project-icon">'+E(x.name.slice(0,2).toUpperCase())+'</span><strong>'+E(x.name)+'</strong><span class="count">'+x.tickets.length+'</span></button>').join('');$('tokenDot').classList.toggle('online',state.tokenConfigured);$('topDot').classList.toggle('online',state.tokenConfigured);$('tokenStatus').textContent=state.tokenConfigured?'Codex Hub verbunden':'Token fehlt';$('breadcrumbs').innerHTML='Workspace'+(project?' / <strong>'+E(project.name)+'</strong>':'')+(ticket?' / BUG-'+ticket.id.slice(0,6).toUpperCase():'')}
function empty(){return '<div class="empty-page"><div class="welcome-card"><div class="repo-glyph">{ }</div><h1>Bugfix-Training</h1><p>Importiere ein öffentliches Git-Repository oder einen ZIP-Snapshot. Buglab erzeugt ein eigenes Repository mit einer realistischen Debugging-Aufgabe.</p>'+btn('import','+ Repository importieren','primary')+'<small>Originale Repositories werden nicht verändert.</small></div></div>'}
function cloneFolder(project,ticket){
 // The destination is pasted into a shell, so only allow portable filename characters.
 const name=project.name.replace(/\.git$/i,'').replace(/[^a-zA-Z0-9_.-]+/g,'-').slice(0,80).replace(/^[._-]+|[._-]+$/g,'')||'buglab';
 return name+'-bug-'+ticket.id.slice(0,8).replace(/[^a-zA-Z0-9]/g,'');
}
function workflow(v=null){
 const folder=v?cloneFolder(p(),v):'';
 const clone=v?'<div class="path-box workflow-command"><code>git clone '+E(v.git.url.replace('://','://buglab:••••••••@'))+' '+folder+'</code>'+btn('copy','Clone-Befehl kopieren')+'</div><p class="small-muted">Der kopierte Befehl enth&auml;lt einen privaten Zugangstoken nur f&uuml;r dieses Ticket. Git speichert ihn als Remote-Adresse. Nicht teilen.</p>':'<p>Erstelle ein Ticket und kopiere dort den Clone-Befehl f&uuml;r das separate &Uuml;bungsrepository.</p>';
 const fix=(v?'<div class="path-box workflow-command"><code>cd '+folder+'\ncode .</code></div>':'')+'<p>&Ouml;ffne den geklonten Ordner im Editor und l&ouml;se den Bug anhand der Ticketbeschreibung und Akzeptanzkriterien. Bei Bedarf gibt es Hinweise.</p>';
 const commit=v?'<p>Pr&uuml;fe zuerst deine &Auml;nderungen mit <code>git diff</code>. Danach:</p><div class="path-box workflow-command"><code>git add -A<br>git commit -m "Fix bug"<br>git push origin main</code>'+btn('copy-push','Befehle kopieren')+'</div><p class="small-muted">Kein zus&auml;tzliches Git-Login n&ouml;tig.</p>':'<p>&Auml;nderungen committen und auf <code>origin main</code> pushen. Der Clone-Befehl richtet den Git-Zugang automatisch ein.</p>';
 const check='<p>Hier im Ticket unter <strong>Fix-Verifikation</strong> siehst du den neuen Commit und das Pr&uuml;fergebnis. Ein validierter Regressionstest l&auml;uft automatisch in der Cloud. Bei nicht unterst&uuml;tzten Tests pr&uuml;fst du die Akzeptanzkriterien manuell.</p>';
 return '<div class="panel workflow-panel"><div class="panel-head"><div><h2>So l&ouml;st du einen Bug</h2><p>'+ (v?'Folge diesen Schritten f&uuml;r dieses Ticket.':'W&auml;hle oben eine Kategorie und erstelle ein Ticket, um zu starten.')+'</p></div></div><ol class="workflow-steps"><li><div><h3>Repository klonen</h3>'+clone+'</div></li><li><div><h3>Bug fixen</h3>'+fix+'</div></li><li><div><h3>Commit &amp; Push</h3>'+commit+'</div></li><li><div><h3>Fix kontrollieren</h3>'+check+'</div></li></ol></div>';
}
function dashboard(x){const done=x.tickets.filter(v=>['resolved','manual_done'].includes(v.status)).length;
 const analysing=job?.projectId===x.id && job.status==='running';
 let analysis=analysing?'<div class="panel"><div class="panel-head" role="status"><div><h2>Projekt wird analysiert &hellip;</h2><p>'+E(job.message)+'</p></div><div class="spinner"></div></div></div>':'<div class="panel"><div class="panel-head"><div><h2>Projektanalyse</h2><p>Technologien und passende Bug-Kategorien erkennen.</p></div>'+btn('analyse','Projekt analysieren','primary')+'</div></div>';
 if(x.analysis){analysis='<div class="panel"><div class="panel-head"><h2>Projektanalyse '+badge('Abgeschlossen','good')+'</h2>'+btn('analyse','Neu analysieren','dangerless')+'</div><p class="analysis-summary">'+E(x.analysis.summary)+'</p><div class="tags">'+x.analysis.stack.map(s=>'<span class="tag">'+E(s)+'</span>').join('')+'</div></div>';
 const cats=[{id:'auto',label:'Zufällig',description:'Eine geeignete Kategorie wählen.'},...x.analysis.types];if(!cats.some(c=>c.id===category))category='auto';
 analysis+='<div class="panel"><h2 class="section-title">Bug generieren</h2><div class="category-grid">'+cats.map(c=>'<button class="category '+(c.id===category?'selected':'')+'" data-action="category" data-id="'+E(c.id)+'"'+dis()+'><strong>'+E(c.label)+'</strong><p>'+E(c.description)+'</p></button>').join('')+'</div><div class="generator-footer"><label class="field">Schwierigkeit<select id="difficulty">'+['Einfach','Mittel','Schwer'].map(k=>'<option'+(k===difficulty?' selected':'')+'>'+k+'</option>').join('')+'</select></label>'+btn('generate','Bug & Ticket erstellen','primary')+'</div></div>'}
 return '<div class="heading"><div><h1>'+E(x.name)+'</h1><p>'+x.fileCount+' Dateien · '+Math.round(x.total/1024)+' KB</p></div>'+'<div class="project-actions">'+btn('rename-project','Umbenennen')+btn('delete-project','Projekt löschen','danger')+'</div></div><div class="metrics"><div class="metric"><label>Projektanalyse</label><strong class="state">'+(analysing?'Läuft':x.analysis?'Abgeschlossen':'Ausstehend')+'</strong></div><div class="metric"><label>Offene Tickets</label><strong>'+(x.tickets.length-done)+'</strong></div><div class="metric"><label>Abgeschlossen</label><strong>'+done+'</strong></div></div>'+analysis+(x.analysis?workflow():'')+'<div class="panel"><div class="runner-row"><div><h3>Cloud-Prüfung '+badge(state.runnerConfigured?'Konfiguriert':'Token fehlt',state.runnerConfigured?'good':'warn')+'</h3><p>'+E(x.capabilities?.unit?((x.capabilities.app?'Playwright für UI-Tickets. ':'')+'Weitere Tests: '+x.capabilities.unit+'.'):x.runner.reason)+' '+(!x.capabilities?.unit&&x.runner.kind==='manual'?'Manuelle Akzeptanzkriterien.':'Prüfung in einer separaten Railway-Sandbox nach jedem Push.')+'</p></div></div></div><div class="tickets-head"><h2 class="section-title">Tickets</h2></div><div class="ticket-table">'+(x.tickets.length?x.tickets.map(v=>'<button class="ticket-row" data-action="ticket" data-id="'+v.id+'"><span class="ticket-id">BUG-'+v.id.slice(0,6).toUpperCase()+'</span><span class="ticket-title"><strong>'+E(v.title)+'</strong><small>'+E(labels[v.category]||v.category)+' · '+E(v.difficulty)+'</small></span><span class="severity-cell">'+ref(v)+'</span><span>'+stat(v)+'</span><span class="arrow">›</span></button>').join(''):'<div class="empty-list">Noch keine Tickets.</div>')+'</div>';
}
const list=(a,tag='ul')=>'<'+tag+'>'+a.map(v=>'<li>'+E(v)+'</li>').join('')+'</'+tag+'>';
function ticketView(x,v){
 const last=v.attempts.at(-1);
 const pending=v.reference.status==='validated'&&v.git.head!==v.git.initial&&v.git.checked!==v.git.head;
 const loading=v.checking||verificationRequests.has(v.id);
 let verification=loading?'<div class="notice verification-progress" role="status"><span class="spinner" aria-hidden="true"></span>'+E(v.checking||'Bitte warten …')+'</div>':pending?'<div class="notice">Neuer Push wartet auf Prüfung.</div>':'';
 if(v.reference.status==='validated')verification+='<div class="check-row"><span>Original</span>'+badge('Bestanden','good')+'</div><div class="check-row"><span>Bug-Version</span>'+badge('Fehler erkannt','good')+'</div>';
 else if(v.reference.status==='manual'&&x.capabilities?.unit)verification+='<div class="notice">'+(state.runnerConfigured?'Für dieses ältere Ticket ist noch kein Test eingerichtet.':'Für die automatische Prüfung fehlt der Railway-Sandbox-Token.')+'</div>';
 else if(v.reference.reason)verification+='<div class="notice">'+E(v.reference.reason)+'</div>';
 if(v.reference.status==='pending'&&!state.runnerConfigured)verification+='<div class="notice">Railway-Sandbox-Token fehlt.</div>';
 if(v.runner?.kind==='playwright')verification+='<p>Playwright · Chromium</p>';
 if(v.reference.status==='manual'&&x.capabilities?.unit&&state.runnerConfigured)verification+=btn('automate','Automatische Prüfung einrichten','primary wide');
 if(v.reference.status!=='manual')verification+=btn('retry','Prüfung erneut einreihen','secondary wide','',loading);
 if(last)verification+='<div class="notice '+(last.passed?'good':'')+'">Commit '+E(last.commit?.slice(0,8))+' · '+E(last.passed?'Fix bestanden':last.result.reason||'Regressionstest fehlgeschlagen')+'</div>';
 if(v.reference.status==='manual'||v.reference.status==='invalid')verification+='<div class="checklist">'+v.acceptance.map(a=>'<label><input type="checkbox" class="manual-check"> '+E(a)+'</label>').join('')+'</div><button class="secondary wide" id="manualBtn" data-action="manual" disabled>Manuell geprüft</button>';
 return '<button class="back-btn" data-action="back">← Projektübersicht</button><div class="heading"><div><div class="ticket-id">BUG-'+v.id.slice(0,6).toUpperCase()+'</div><h1>'+E(v.title)+'</h1><div class="meta-line">'+stat(v)+badge(labels[v.category])+badge(v.difficulty)+badge(v.severity)+'</div></div>'+ (v.status==='open'?btn('start','Bearbeitung starten','primary'):'')+'</div><div class="details-grid"><div><div class="panel ticket-body"><h2 class="section-title">Beschreibung</h2><h3>Aktuelles Verhalten</h3><p>'+E(v.symptom)+'</p><h3>Erwartetes Verhalten</h3><p>'+E(v.expected)+'</p><h3>Reproduktion</h3>'+list(v.reproduction,'ol')+'<h3>Akzeptanzkriterien</h3>'+list(v.acceptance)+'</div>'+workflow(v)+'</div><div><div class="panel"><h2 class="section-title">Fix-Verifikation</h2><div class="meta-line">'+ref(v)+'</div>'+verification+btn('refresh-status','Status aktualisieren','secondary wide split-spacer','',loading)+'</div><div class="panel"><h2 class="section-title">Hinweise</h2><div class="hint-progress">'+Array.from({length:v.hintCount},(_,i)=>'<i class="'+(i<v.revealed?'on':'')+'"></i>').join('')+'</div>'+v.hints.map((h,i)=>'<div class="hint-card"><strong>Hinweis '+(i+1)+'</strong><p>'+E(h)+'</p></div>').join('')+'<button class="secondary wide split-spacer" data-action="hint"'+(v.revealed>=v.hintCount?' disabled':'')+'>Nächsten Hinweis anzeigen</button></div></div></div>';
}
function render(){side();$('page').innerHTML=p()?(t()?ticketView(p(),t()):dashboard(p())):empty();$('jobbar').hidden=!job;if(job){$('jobLabel').textContent=job.label||'Auftrag läuft';$('jobMessage').textContent=job.message||'Bitte warten…'}}
async function refresh(force=false){const n=await api('/api/state'),sig=JSON.stringify(n);state=n;if(!state.projects.some(x=>x.id===pid)){pid=state.projects[0]?.id||null;tid=null}if(tid&&!t())tid=null;if(force||sig!==lastState){lastState=sig;if(!$('dialog').open)render()}}
async function watch(id){try{const r=await api('/api/jobs/'+id);const newProject=r.projectId && job?.projectId!==r.projectId;
 job=r;
 if(r.projectId && (newProject || r.status!=='running')){
   pid=r.projectId;tid=null;category='auto';
   if(!p())await refresh(true);
 }
 render();if(r.status==='running'){setTimeout(()=>watch(id),1600);return}job=null;await refresh(true);if(r.status==='done'){pid=r.result?.projectId||pid;tid=r.result?.ticketId||null;render();toast('Auftrag abgeschlossen','good')}else toast(r.message,'error')}catch(e){job=null;render();toast(e.message,'error')}}
async function start(url,value,label,zip=false){if(job)return;job={label,message:'Auftrag starten…'};render();try{const r=await api(url,value,zip);watch(r.jobId)}catch(e){job=null;render();toast(e.message,'error')}}
function repositoryName(value){
 let input=value.trim();
 if(input.includes('://')){
   let url;try{url=new URL(input)}catch{throw Error('Ungültige Repository-URL.')}
   if(!['https:','http:','ssh:','git:'].includes(url.protocol)||!url.hostname)throw Error('Ungültige Repository-URL.');
   input=url.pathname;
 }else{const ssh=input.match(/^[^@/\s]+@[^:/\s]+:(.+)$/);if(ssh)input=ssh[1]}
 let name=input.replace(/\/+$/,'').split('/').at(-1)||'';
 try{name=decodeURIComponent(name)}catch{throw Error('Ungültiger Repository-Name.')}
 name=name.replace(/\.git$/i,'');
 if(!name||name==='.'||name==='..'||name.length>100||!/^[-\p{L}\p{N}._]+$/u.test(name))throw Error('Ungültiger Repository-Name.');
 return name;
}
function setImportMode(next){
 clearDialogError();
 importMode=next==='zip'?'zip':'git';
 for(const option of document.querySelectorAll('[data-action="import-mode"]'))option.setAttribute('aria-pressed',String(option.dataset.id===importMode));
 $('gitImportFields').hidden=importMode!=='git';$('zipImportFields').hidden=importMode!=='zip';
 $('gitUrl').disabled=importMode!=='git';$('gitUrl').required=importMode==='git';
 for(const id of ['repository','zip']){$(id).disabled=importMode!=='zip';$(id).required=importMode==='zip'}
}
function dialog(m){
 clearDialogError();
 mode=m;dialogProjectId=p()?.id||null;
 const submit=$('dialogSubmit');submit.className='primary';submit.disabled=false;
 if(m==='import'){
   $('dialogTitle').textContent='Repository importieren';
   $('dialogContent').innerHTML='<div class="import-options" role="group" aria-label="Import-Methode"><button type="button" data-action="import-mode" data-id="git" aria-pressed="true"><span aria-hidden="true">&gt;_</span> Git-URL <small>Öffentlich</small></button><button type="button" data-action="import-mode" data-id="zip" aria-pressed="false"><span aria-hidden="true">▤</span> ZIP-Datei <small>Auch privat</small></button></div><div id="gitImportFields"><label class="field">Git-Repository-URL<input id="gitUrl" type="url" autocomplete="off" maxlength="2048" placeholder="https://github.com/owner/repository.git" required></label><p class="small-muted">GitHub oder GitLab: BugLab lädt den aktuellen Standardbranch ohne Git-Historie herunter. Das öffentliche Repository bleibt unverändert.</p></div><div id="zipImportFields" hidden><label class="field">Git-Repository (Name oder URL)<input id="repository" type="text" autocomplete="off" maxlength="2048" placeholder="Repository-Name" disabled></label><p>Exportiere einen Snapshot ohne Git-Historie:</p><div class="path-box"><code>git archive --format=zip --output=buglab-project.zip HEAD</code></div><label class="field">ZIP-Snapshot<input id="zip" type="file" accept=".zip,application/zip" disabled></label><p class="small-muted">Keine .env, privaten Schlüssel oder geheimen Daten hochladen.</p></div><p class="import-limit">Maximal 25 MB Archivgröße. Der Repository-Name wird automatisch übernommen.</p>';
   setImportMode('git');
   submit.textContent='Importieren & analysieren';
 }else if(m==='delete-project'){
   const project=p();if(!project)return;
   $('dialogTitle').textContent='Projekt löschen?';
   $('dialogContent').innerHTML='<p><strong>'+E(project.name)+'</strong> inklusive aller '+project.tickets.length+' Tickets, Prüfergebnisse und BugLab-Übungsrepositories wird dauerhaft gelöscht. Dein ursprüngliches Git-Repository und lokale Kopien bleiben unverändert.</p><div class="notice delete-notice">Diese Aktion kann nicht rückgängig gemacht werden.</div>';
   submit.textContent='Endgültig löschen';submit.className='danger';
 }else if(m==='rename-project'){
   const project=p();if(!project)return;
   $('dialogTitle').textContent='Projekt umbenennen';
   $('dialogContent').innerHTML='<label class="field">Git-Repository (Name oder URL)<input id="repository" type="text" autocomplete="off" maxlength="2048" value="'+E(project.name)+'" required></label><p>Tickets und Übungsrepositories bleiben erhalten.</p>';
   submit.textContent='Speichern';
 }else{
   $('dialogTitle').textContent='Codex Hub';
   $('dialogContent').innerHTML='<p>Token mit Berechtigung Textanfragen. Dauerhaft als CODEX_HUB_TOKEN in Railway setzen; hier nur für die aktuelle Serverlaufzeit.</p><label class="field">API-Token<input id="token" type="password" autocomplete="off" required placeholder="cx_."></label>';
   submit.textContent='Speichern';
 }
 $('dialog').showModal();
}
$('dialogForm').addEventListener('submit',async e=>{
 e.preventDefault();
 clearDialogError();
 const submit=$('dialogSubmit'),action=mode,projectId=dialogProjectId;
 if(submit.disabled)return;
 try{
   if(action==='import'){
     if(importMode==='git'){
       const value=$('gitUrl').value.trim();let url;try{url=new URL(value)}catch{throw Error('Gültige HTTPS-Repository-URL angeben.')}
       if(url.protocol!=='https:'||!['github.com','gitlab.com'].includes(url.hostname)||url.username||url.password||url.port||url.search||url.hash)throw Error('Öffentliche HTTPS-Repository-URL von GitHub oder GitLab angeben, ohne Zugangsdaten.');
       $('dialog').close();start('/api/import/git',{url:value},'Git-Repository importieren.');return;
     }
     const file=$('zip').files[0];if(!file||file.size>25*1024*1024)return toast('ZIP muss kleiner als 25 MB sein.','error');
     const name=repositoryName($('repository').value);
     $('dialog').close();start('/api/import?repository='+encodeURIComponent(name),file,'ZIP importieren.',true);return;
   }
   submit.disabled=true;
   if(action==='delete-project'||action==='rename-project'){
     const deleting=action==='delete-project';
     await api('/api/projects/'+projectId+'/'+(deleting?'delete':'rename'),deleting?{confirm:true}:{repository:repositoryName($('repository').value)});
     $('dialog').close();if(deleting){if(pid===projectId){pid=null;tid=null;category='auto'}}await refresh(true);toast(deleting?'Projekt gelöscht':'Projekt umbenannt','good');
   }else{
     await api('/api/settings',{token:$('token').value.trim()});$('dialog').close();await refresh(true);toast('Token hinterlegt','good');
   }
 }catch(err){toast(err.message,'error')}finally{submit.disabled=false}
});
document.addEventListener('change',e=>{if(e.target.id==='difficulty')difficulty=e.target.value;if(e.target.id==='zip'&&!$('repository').value.trim()){const name=e.target.files[0]?.name.replace(/\.zip$/i,'');if(name&&name!=='buglab-project')$('repository').value=name}if(e.target.classList.contains('manual-check'))$('manualBtn').disabled=![...document.querySelectorAll('.manual-check')].every(c=>c.checked)});
document.addEventListener('click',async e=>{const b=e.target.closest('[data-action]');if(!b||b.disabled)return;const a=b.dataset.action,id=b.dataset.id;
 const requestTicket=['retry','refresh-status'].includes(a)?t():null;
 if(requestTicket){
   if(requestTicket.checking||verificationRequests.has(requestTicket.id))return;
   verificationRequests.add(requestTicket.id);
   render();
 }
 try{
 if(a==='import-mode')return setImportMode(id);if(['import','settings','delete-project','rename-project'].includes(a))return dialog(a);if(a==='close')return $('dialog').close();if(a==='project'){pid=id;tid=null;category='auto';render();return}if(a==='ticket'){tid=id;render();window.scrollTo(0,0);return}if(a==='back'){tid=null;render();return}if(a==='category'){category=id;render();return}
 if(['copy','copy-push'].includes(a)){const url=t()?.git.cloneUrl;if(!url)throw Error('Git-Zugang nicht verfügbar.');const text=a==='copy'?'git clone '+url+' '+cloneFolder(p(),t()):'git add -A\ngit commit -m "Fix bug"\ngit push origin main';await navigator.clipboard.writeText(text);toast('Befehl kopiert','good');return}
 if(a==='refresh-status'){await refresh(true);toast('Prüfstatus aktualisiert','good');return}
 if(a==='analyse'||a==='generate'){if(!state.tokenConfigured)return dialog('settings');return start('/api/projects/'+pid+'/'+a,a==='generate'?{category,difficulty}:{},a==='analyse'?'Projekt analysieren…':'Bug generieren…')}
 if(a==='automate'){if(!state.tokenConfigured)return dialog('settings');return start('/api/projects/'+pid+'/tickets/'+tid+'/automate',{},'Regressionstest erstellen')}
 if(['hint','start','retry','manual'].includes(a)){await api('/api/projects/'+pid+'/tickets/'+tid+'/'+a,a==='manual'?{confirm:true}:{});await refresh(true);if(a==='retry')toast('Prüfung eingereiht','good')}
 }catch(err){toast(err.message,'error')}finally{
   if(requestTicket){verificationRequests.delete(requestTicket.id);if(t()?.id===requestTicket.id)render()}
 }});
(async()=>{try{await refresh(true);if(state.active){job=state.active;if(job.projectId){pid=job.projectId;tid=null;render()}watch(job.id)}setInterval(()=>{if(!job&&!$('dialog').open)refresh().catch(()=>{})},4000)}catch(e){$('page').innerHTML='<div class="panel"><h2>Workspace nicht verfügbar</h2><p>'+E(e.message)+'</p></div>'}})();
