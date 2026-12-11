#!/usr/bin/env python3
"""Instala app/(tabs)/stories.tsx (text outbox + offline) desde stories-payload.b64"""
import base64, gzip
from pathlib import Path
payload = Path(__file__).resolve().parent / "stories-payload.b64"
raw = gzip.decompress(base64.b64decode(payload.read_text().strip()))
out = Path(__file__).resolve().parents[1] / "app" / "(tabs)" / "stories.tsx"
out.write_bytes(raw)
t = raw.decode("utf-8")
assert "PendingTextStory" in t, "falta text outbox"
assert "prefetchStoryMediaToDisk" in t, "falta offline media"
print("OK", out, len(raw), "bytes")
