import sys, zipfile, pathlib, stat, re
archive, dest = sys.argv[1], pathlib.Path(sys.argv[2]).resolve()
max_total = 60 * 1024 * 1024
blocked = re.compile(r'(^|/)(node_modules|vendor|dist|build|coverage|target|__pycache__|secrets?|credentials?|generated)(/|\.|$)|(^|/)(id_rsa|id_ed25519|auth\.json|[^/]*(secret|credential|private[-_]?key)[^/]*)$|\.(pem|p12|key|pfx|jks|sqlite3?|db)$', re.I)
total, seen = 0, set()
strip_root = len(sys.argv) > 3 and sys.argv[3] == "--strip-root"
archive_root = None
with zipfile.ZipFile(archive) as z:
    if len(z.infolist()) > 15000: raise ValueError("file count")
    for item in z.infolist():
        name = item.filename.rstrip("/")
        if not name: continue
        parts = name.split("/")
        if len(name)>240 or "\\" in name or ":" in name or any(p in ("", ".", "..") or p.endswith((".", " ")) for p in parts) or any(ord(c)<32 for c in name): raise ValueError("bad path")
        if strip_root:
            if archive_root is None: archive_root = parts[0]
            if parts[0] != archive_root: raise ValueError("inconsistent archive root")
            if len(parts) == 1:
                if not item.is_dir(): raise ValueError("missing archive root")
                continue
            parts = parts[1:]
            name = "/".join(parts)
        if (name != ".gitignore" and any(p.startswith(".") for p in parts)) or blocked.search(name): continue
        mode = (item.external_attr >> 16) & 0o170000
        if mode not in (0, stat.S_IFREG, stat.S_IFDIR): raise ValueError("unsupported file")
        if item.is_dir(): continue
        if name.lower() in seen: raise ValueError("duplicate file")
        seen.add(name.lower())
        total += item.file_size
        if total > max_total or item.file_size > 10*1024*1024: raise ValueError("size")
        target = dest.joinpath(*parts)
        if dest not in target.resolve().parents: raise ValueError("bad path")
        target.parent.mkdir(parents=True,exist_ok=True)
        with z.open(item) as source, target.open("xb") as output:
            remaining=item.file_size
            while True:
                buf=source.read(65536)
                if not buf: break
                remaining-=len(buf)
                if remaining<0: raise ValueError("size")
                output.write(buf)
            if remaining: raise ValueError("size")

