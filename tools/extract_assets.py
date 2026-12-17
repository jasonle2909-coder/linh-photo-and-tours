#!/usr/bin/env python3
"""Part 2: extract inlined data-URI images from the single-file Linh export into
separate assets/ files and rewrite the HTML to reference them.

Source : _source/linh-photo-and-tours-live-site.html  (verified SHA256 export)
Output : index.html + assets/  (same layout/wording, admin editor + #121613 default kept)
"""
import re, base64, hashlib, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, ".."))
SRC = os.path.join(ROOT, "_source", sys.argv[1] if len(sys.argv) > 1 else "linh-photo-and-tours-live-site.html")
ASSETS = os.path.join(ROOT, "assets")

html = open(SRC, encoding="utf-8").read()
os.makedirs(ASSETS, exist_ok=True)

pattern = re.compile(r'data:image/(jpeg|jpg|webp|png);base64,([A-Za-z0-9+/=]+)')
seen = {}
repls = []
for m in pattern.finditer(html):
    ext = m.group(1).lower()
    ext = "jpg" if ext in ("jpeg", "jpg") else ext
    b64 = m.group(2)
    h = hashlib.sha256(b64.encode()).hexdigest()[:16]
    if h in seen:
        fname = seen[h]
    else:
        fname = "img_%02d.%s" % (len(seen), ext)
        seen[h] = fname
        with open(os.path.join(ASSETS, fname), "wb") as f:
            f.write(base64.b64decode(b64))
    repls.append((m.start(), m.end(), "assets/" + fname))

new = html
for start, end, repl in sorted(repls, key=lambda x: -x[0]):
    new = new[:start] + repl + new[end:]

with open(os.path.join(ROOT, "index.html"), "w", encoding="utf-8") as f:
    f.write(new)

print("data URIs found   :", len(repls))
print("unique assets     :", len(seen))
print("index.html bytes  :", len(new.encode("utf-8")))
print("data URIs left    :", len(pattern.findall(new)))
print("--- assets ---")
total = 0
for fn in sorted(os.listdir(ASSETS)):
    sz = os.path.getsize(os.path.join(ASSETS, fn))
    total += sz
    print("  %9d  %s" % (sz, fn))
print("assets total bytes:", total)