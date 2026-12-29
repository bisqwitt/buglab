# Buglab

Lokale Debugging-Trainingsanwendung. Kein zusätzlicher Railway-Service notwendig.

## Start (Windows)
Node.js 22+, Git und für automatische Testverifikation Docker Desktop (Linux-Container).
PowerShell:
    cd C:\workspace\buglab
    npm start

Dann http://127.0.0.1:4328 öffnen. Alternativ Start-Buglab.cmd ausführen.

## Nutzung
1. Im Codex Hub unter API-Zugänge einen eigenen Token mit Berechtigung **Textanfragen** erstellen.
2. Token in den lokalen Einstellungen eingeben (nur Prozessspeicher; nach Neustart erneut eingeben). Alternativ CODEX_HUB_TOKEN als Umgebungsvariable setzen.
3. Lokalen Stammordner eines beliebigen Git-Repositories importieren. Remote-Repos zuerst lokal klonen.
4. Projektanalyse starten, Kategorie und Schwierigkeit auswählen. Analyse/Generierung senden begrenzte Ausschnitte an Codex Hub. Nur autorisierten Code verwenden; automatische Geheimnisfilter sind keine vollständige Garantie.
5. Für npm-Projekte mit Vitest, Jest oder Node-Test-Runner Docker Desktop starten und Testumgebung vorbereiten. Die App erstellt ein Node-22-Image anhand des Lockfiles (npm ci ohne Lifecycle-Skripte). Kein Docker-Socket, keine Host-Secrets und kein Netzwerk im eigentlichen Testcontainer.
6. Bug generieren. Ticket öffnet eine separate Übungskopie unter data/projects/<id>/tickets/<id>/workspace. Öffne diesen Ordner in deinem Editor; der Test und die Mutation werden in den Ticket-Metadaten verborgen gehalten (nicht manipulationssicher gegenüber Zugriff auf lokale Dateien).
7. Regressionstest muss im Original bestehen und im absichtlich fehlerhaften Zustand scheitern. Erst danach ist automatische Fixprüfung verfügbar. Bei ungeeignetem Test gibt es keine falsche Erfolgsanzeige.
8. Fix im Übungsordner bearbeiten, ggf. Hinweise einzeln aufdecken und Fix prüfen.

## Grenzen
- Original-Repository unverändert, keine Commits/Pushes.
- Import: getrackter aktueller Arbeitsstand, keine Git-Historie, keine ungetrackten Dateien, keine versteckten Ordner, keine bekannten Geheimnisdateien, keine Abhängigkeiten.
- Unterstützte automatische Runner: Vitest, Jest und node:test mit package-lock.json. Andere Stacks haben manuelle Abnahme. Docker-Installationen mit speziellen Lifecycle-Skripten, Datenbankdiensten oder privaten Registrys können weitere Adapter benötigen.
- Tests überprüfen den generierten Regressionstest, nicht die komplette Anwendung. Die App markiert nur einen validierten und bestandenen Regressionstest als automatisch gelöst.
- Projekte/Tickets bleiben lokal in data/ gespeichert. Kein Token auf der Platte. Kein Beispieldatensatz.
- Backend auf 127.0.0.1; nicht ins Internet bereitstellen.

## Tests
    npm test


## Gehosteter Workflow (buglab.bisqwitt.dev)

- Bei direktem Aufruf mit einem zentralen Lobby-Zugangscode mit Buglab-Berechtigung anmelden. Der Lobby-Link verwendet weiterhin SSO. Ohne SSO den in BUGLAB_PASSWORD hinterlegten Zugangscode verwenden.
- Repository analysieren, Kategorie und Schwierigkeit waehlen, Ticket erstellen.
- Im Ticket den Clone-Befehl kopieren und lokal ausfuehren. Er enthaelt einen auf genau dieses Ticket beschraenkten HTTPS-Token, den Git in origin speichert. Der Token bleibt bis zur Rotation von BUGLAB_GIT_TOKEN gueltig; nicht teilen oder in Tickets/Logs posten.
- Bug lokal beheben, Aenderungen pruefen, committen und auf main pushen. Es ist keine weitere Git-Anmeldung erforderlich.
- In Fix-Verifikation den neuen Commit und das Ergebnis der Cloud-Pruefung beobachten. Nicht validierte Regressionstests erfordern manuelle Abnahme.
- Bei bestehenden Clones `git remote set-url origin <Clone-URL>` mit der URL aus dem Ticket im Repository ausfuehren.


### Projektverwaltung
Beim Cloud-Import zwischen Git-URL und ZIP-Datei waehlen. Oeffentliche GitHub- und GitLab-Repositories werden direkt als ZIP-Archiv des Standardbranches importiert (max. 25 MB), ohne Anmeldung oder Git-Historie. Private Repositories und andere Git-Hosts koennen weiterhin als ZIP-Snapshot importiert werden. Der letzte Namensbestandteil (ohne .git) wird als Projektname verwendet. Bestehende Projekte lassen sich in der Projektuebersicht umbenennen oder nach Bestaetigung endgueltig entfernen. Dabei werden nur BugLab-Projektdaten inklusive Tickets und gehosteter Uebungsrepositories geloescht, nicht das urspruengliche Git-Repository und nicht lokale Clones.

## Automatische Prüfung im gehosteten Buglab

Für Next.js und Vite im Projektstamm mit package.json und package-lock.json verwendet Buglab bei neuen UI-Tickets Playwright. Der Browser läuft in einer separaten Railway-Sandbox. Die Sandbox installiert Chromium, Playwright und die npm-Abhängigkeiten ohne Lifecycle-Skripte. Zum Testen ist nur Loopback aktiv. Für das Umfrageprojekt mit app/db.js und ADMIN_INITIAL_PASSWORD nutzt die Sandbox ein zufälliges Initialpasswort für ihre eigene Datenbank. Produktionszugänge werden nicht benötigt.

Für andere npm-Tickets ohne Testframework verwendet Buglab node:test. Die Auswahl gilt pro Ticket. Der Test muss im Original bestehen und den eingebauten Fehler erkennen. Erst dann prüft Buglab neue Pushes auf main. Ein nicht startbarer Server oder ein fehlgeschlagener Login gilt als ungültiger Test. Die manuelle Prüfung bleibt verfügbar.

Bei bestehenden manuellen Tickets unter Fix-Verifikation „Automatische Prüfung einrichten“ wählen. Das bestehende Git-Repository bleibt erhalten. Die Funktion benötigt den Codex-Hub-Token und BUGLAB_RAILWAY_TOKEN. Eine Referenzprüfung verwendet zwei Sandbox-Läufe, jeder neue geprüfte Stand einen weiteren. Apps mit externen Diensten, speziellen Build-Schritten oder anderen Login-Verfahren können zusätzliche Testdaten oder Adapter benötigen.
