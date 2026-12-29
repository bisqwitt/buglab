#!/usr/bin/env python3
import sys, subprocess, re
# Single policy for the server hook and the generated .gitignore.
component_names = ("node_modules", ".next", "dist", "build", "coverage", ".npmrc",
                   "id_rsa", "id_ed25519", "secret", "secrets", "credential", "credentials")
database_ext = ("sqlite", "sqlite3", "db")
file_ext = ("pem", "p12", "key", "pfx") + database_ext + tuple(
    ext + "-" + sidecar for ext in database_ext for sidecar in ("wal", "shm", "journal")
)
blocked = re.compile(
    rb"(^|/)(" + b"|".join(re.escape(n.encode()) for n in component_names)
    + rb"|\.env[^/]*)(/|\.|$)|\.("
    + b"|".join(re.escape(n.encode()) for n in file_ext) + rb")$", re.I
)

def ignore_patterns():
    # Git globs are case-sensitive on Linux, while the hook is not.
    def caseglob(pattern):
        return "".join("[" + c.lower() + c.upper() + "]" if c.isascii() and c.isalpha() else c for c in pattern)
    patterns = [pattern for n in component_names for pattern in (n, n + ".*")]
    patterns += [".env*"] + ["*." + ext for ext in file_ext]
    return [caseglob(pattern) for pattern in patterns] + ["next-env.d.ts", "*.tsbuildinfo", ".turbo/", ".cache/", "__pycache__/", "*.pyc", ".venv/", ".DS_Store"]

if sys.argv[1:] == ["--gitignore"]:
    print("\n".join(ignore_patterns()))
    sys.exit(0)

lines = sys.stdin
if len(sys.argv) == 3 and sys.argv[1] == "--check":
    lines = ["0 " + sys.argv[2] + " refs/heads/main"]
for line in lines:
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
            sys.exit("Buglab: Unzulässige Datei, Symlink oder Secret-Pfad: " + ascii(name.decode("utf-8", "backslashreplace")) + ". Entferne die Datei aus dem Commit und ergänze bei Bedarf .gitignore.")
        total+=int(size)
        if total>60*1024*1024: sys.exit("Buglab: Projekt ist zu gross (60 MB).")

