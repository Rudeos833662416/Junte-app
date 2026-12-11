#!/usr/bin/env python3
"""Instala app/(tabs)/stories.tsx desde scripts/stories-payload-*.b64"""
import base64, gzip
from pathlib import Path
root = Path(__file__).resolve().parent
parts = sorted(root.glob("stories-payload-*.b64"))
if not parts:
    raise SystemExit("faltan stories-payload-*.b64")
data = "".join(p.read_text().strip() for p in parts)
raw = gzip.decompress(base64.b64decode(data))
out = Path(__file__).resolve().parents[1] / "app" / "(tabs)" / "stories.tsx"
out.write_bytes(raw)
t = raw.decode("utf-8")
assert "PendingTextStory" in t, "falta text outbox"
assert "prefetchStoryMediaToDisk" in t, "falta offline media"
print("OK", out, len(raw), "bytes")
