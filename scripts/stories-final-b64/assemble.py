#!/usr/bin/env python3
"""Reconstruye app/(tabs)/stories.tsx desde scripts/stories-final-b64/*.b64"""
from pathlib import Path
import base64
root = Path(__file__).resolve().parent
parts = sorted(root.glob("*.b64"))
if not parts:
    raise SystemExit("no hay chunks .b64")
data = "".join(p.read_text().strip() for p in parts)
raw = base64.b64decode(data)
out = root.parents[1] / "app" / "(tabs)" / "stories.tsx"
out.write_bytes(raw)
text = raw.decode("utf-8")
assert "PendingTextStory" in text, "falta text outbox"
assert "prefetchStoryMediaToDisk" in text, "falta offline media"
print("OK", out, len(raw), "bytes")
