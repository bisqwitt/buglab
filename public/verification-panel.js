const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const statusCard=(tone,title,description,detail='',running=false)=>'<div class="fix-status '+tone+(running?' running':'')+'" role="status"><div class="fix-status-heading">'+(running?'<span class="spinner fix-spinner" aria-hidden="true"></span>':'')+'<strong>'+escape(title)+'</strong></div><p>'+escape(description)+'</p>'+detail+'</div>';
const button=(action,label,disabled=false)=>'<button class="secondary wide" data-action="'+action+'"'+(disabled?' disabled':'')+'>'+escape(label)+'</button>';
const commitInfo=sha=>sha?'<small class="fix-commit">Commit <code>'+escape(sha.slice(0,8))+'</code></small>':'';

export function verificationPanel(ticket,{runnerConfigured=false,canAutomate=false,busy=false,request=null}={}){
 const reference=ticket.reference||{},git=ticket.git||{};
 const ready=reference.status==='validated';
 const pushed=!!git.head&&git.head!==git.initial;
 const checked=pushed&&git.checked===git.head;
 const last=ticket.attempts?.at(-1);
 const current=checked&&last?.commit===git.head?last:null;
 const checking=!!ticket.checking;
 const limited=checking&&ticket.checking.includes('Tageslimit');
 const running=checking&&runnerConfigured&&!limited;
 let status='',action='';
 if(ready){
   if(!pushed){
     status=statusCard('neutral','Wartet auf deinen Bugfix','Der Test ist bereit. Sobald du deinen Fix pushst, wird er automatisch geprüft.');
   }else if(checking||!current){
     status=statusCard('pending',running?'Dein Bugfix wird geprüft':'Dein Push wartet auf Prüfung',!runnerConfigured?'Die Cloud-Prüfung ist derzeit nicht verfügbar.':ticket.checking||'Buglab prüft deinen neuen Commit automatisch.',commitInfo(git.head),running);
   }else if(current.passed){
     status=statusCard('good','Bugfix bestanden','Dein letzter Push besteht den Regressionstest.',commitInfo(git.head));
   }else if(current.result?.valid&&current.result.failed>0&&current.result.skipped===0&&current.result.exit!==0){
     status=statusCard('bad','Bugfix noch nicht bestanden','Der Test schlägt mit deinem letzten Push weiterhin fehl.',commitInfo(git.head));
   }else{
     status=statusCard('pending','Prüfung nicht auswertbar','Der Test konnte nicht zuverlässig ausgewertet werden. Das bedeutet nicht, dass dein Bugfix falsch ist.',commitInfo(git.head));
   }
   if(current&&!checking){
     if(!current.passed&&current.result?.reason)status+='<p class="fix-detail">'+escape(current.result.reason)+'</p>';
     action=button('retry','Letzten Push erneut prüfen',busy||!!request||!runnerConfigured);
   }
 }else if(reference.status==='pending'){
   status=statusCard('pending',running?'Test wird vorbereitet':'Automatischer Test noch nicht bereit',!runnerConfigured?'Die Cloud-Prüfung ist nicht verfügbar.':ticket.checking||'Buglab prüft zuerst, ob der Test den eingebauten Bug zuverlässig erkennt.','',running);
 }else if(reference.status==='invalid'){
   status=statusCard('pending','Automatischer Test nicht verfügbar','Der Test konnte den Bug nicht zuverlässig prüfen. Du kannst die Testvorbereitung wiederholen oder manuell prüfen.');
   action=button('retry','Test erneut vorbereiten',busy||!!request||checking||!runnerConfigured);
 }else{
   status=statusCard('neutral','Manuelle Prüfung erforderlich',canAutomate&&runnerConfigured?'Für dieses Ticket kann ein automatischer Test eingerichtet werden.':'Prüfe deinen Fix anhand der Akzeptanzkriterien.');
   if(canAutomate&&runnerConfigured)action=button('automate','Automatischen Test einrichten',busy||!!request||checking);
 }
 if(!ready&&reference.reason)status+='<p class="fix-detail">'+escape(reference.reason)+'</p>';
 if(!ready&&ticket.status==='manual_done')status+=statusCard('good','Manuell bestätigt','Du hast die Akzeptanzkriterien als erfüllt markiert.');
 const setup=ready?'<details class="fix-setup"><summary>Automatischer Test bereit</summary><p>Buglab hat den Test vorab geprüft. Das ist noch kein Ergebnis deines Bugfixes.</p><div class="check-row"><span>Original ohne Bug</span><span class="pill good">Test bestanden</span></div><div class="check-row"><span>Version mit Bug</span><span class="pill good">Bug erkannt</span></div>'+(ticket.runner?.kind==='playwright'?'<p>Browser-Test mit Playwright / Chromium</p>':'')+'</details>':'';
 const manual=['manual','invalid'].includes(reference.status)&&ticket.status!=='manual_done'?'<div class="fix-manual"><h3>Manuelle Prüfung</h3><div class="checklist">'+(ticket.acceptance||[]).map(a=>'<label><input type="checkbox" class="manual-check"> '+escape(a)+'</label>').join('')+'</div><button class="secondary wide" id="manualBtn" data-action="manual" disabled>Kriterien als erfüllt bestätigen</button></div>':'';
 const requestProgress=request?'<div class="fix-request" role="status"><span class="spinner fix-spinner" aria-hidden="true"></span>'+escape(request==='retry'?'Prüfung anfordern …':'Status aktualisieren …')+'</div>':'';
 return status+setup+manual+requestProgress+'<div class="fix-actions">'+action+'<button class="fix-refresh" data-action="refresh-status"'+(checking||request||busy?' disabled':'')+'>Status aktualisieren</button></div>';
}
