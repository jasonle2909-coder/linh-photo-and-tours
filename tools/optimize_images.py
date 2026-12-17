#!/usr/bin/env python3
"""Part 3: optimize assets/ images in place (no-regression).
- Downscale so max dimension <= 1920px (LANCZOS).
- Re-encode JPEG q82 (optimize+progressive) / WebP q80 (method 5); strip EXIF.
- SAFETY: only overwrite when the re-encoded result is SMALLER than the
  original; already-efficient images are left untouched (never grows).
Originals recoverable via git (b2c171c) or tools/extract_assets.py.
"""
from PIL import Image
import os, io

ASSETS = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "assets"))
MAXDIM = 1920
Q_JPG, Q_WEBP = 82, 80
LANCZOS = Image.Resampling.LANCZOS  # Pillow >= 9.1 (this env: 13.0.0)

tot_b = tot_a = 0
rows = []
for fn in sorted(os.listdir(ASSETS)):
    p = os.path.join(ASSETS, fn)
    b = os.path.getsize(p)
    tot_b += b
    im = Image.open(p)
    im.load()
    w, h = im.size
    nw, nh = w, h
    if max(w, h) > MAXDIM:
        s = MAXDIM / max(w, h)
        nw, nh = round(w * s), round(h * s)
        im = im.resize((nw, nh), LANCZOS)
    im.info.pop("exif", None)
    ext = fn.lower().rsplit(".", 1)[-1]
    buf = io.BytesIO()
    if ext in ("jpg", "jpeg"):
        if im.mode != "RGB":
            im = im.convert("RGB")
        im.save(buf, "JPEG", quality=Q_JPG, optimize=True, progressive=True)
    elif ext == "webp":
        im.save(buf, "WEBP", quality=Q_WEBP, method=5)
    new = buf.tell()
    if new < b:  # only write a genuine improvement
        with open(p, "wb") as f:
            f.write(buf.getvalue())
        a, status = new, "optimized"
    else:
        a, status = b, "kept (already efficient)"
    tot_a += a
    rows.append((fn, (w, h), (nw, nh), b, a, status))

for fn, (w, h), (nw, nh), b, a, st in rows:
    dim = "%dx%d" % (w, h) + ("" if (nw, nh) == (w, h) else " -> %dx%d" % (nw, nh))
    print("%-14s %-22s %9d -> %8d  %-22s (%3.0f%%)" % (fn, dim, b, a, st, 100 * a / b))
print("BEFORE total: %d B (%.2f MB)" % (tot_b, tot_b / 1048576))
print("AFTER  total: %d B (%.2f MB)" % (tot_a, tot_a / 1048576))
print("SAVED: %d B (%.2f MB, %.1f%% reduction)" % (tot_b - tot_a, (tot_b - tot_a) / 1048576, 100 * (tot_b - tot_a) / tot_b))