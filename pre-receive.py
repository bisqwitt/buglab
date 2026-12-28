#!/usr/bin/env python3
import sys, subprocess, re
blocked=re.compile(rb'(^|/)(node_modules|\.next|dist|build|coverage|\.env[^/]*|\.npmrc|id_rsa|id_ed25519|secrets?|credentials?)(/|\.|$)|\.(pem|p12|key|pfx|sqlite3?|db)$', re.I)
for line in sys.stdin:
    old,new,ref=line.strip().split()
    if ref != "refs/heads/main" or not re.fullmatch(r"[0-9a-f]{40}",new) or new=="0"*40:
        sys.exit("Buglab: Nur Fast-Forward-Pushes auf main sind erlaubt.")
    tree=subprocess.check_output(["git","ls-tree","-rlz",new],timeout=20)
    total=0
    for entry in tree.split(b"\0"):
        if not entry: continue
        meta, name=entry.split(b"\t",1)
        mode, typ, oid, size=meta.split()
        if mode not in (b"100644",b"100755") or typ!=b"blob" or blocked.search(name) or any(x in (b"",b".",b"..",b".git") for x in name.split(b"/")):
            sys.exit("Buglab: Unzulässige Datei, Symlink oder Secret-Pfad.")
        total+=int(size)
        if total>60*1024*1024: sys.exit("Buglab: Projekt ist zu gross (60 MB).")

