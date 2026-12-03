#!/usr/bin/env python3
from pathlib import Path
import base64
root = Path(__file__).resolve().parents[1]
a = (root / "scripts/map-screen-b64-part1.txt").read_text().strip()
b = (root / "scripts/map-screen-b64-part2.txt").read_text().strip()
data = base64.b64decode(a + b)
out = root / "components/social-map-screen.tsx"
out.write_bytes(data)
print("OK", out, len(data))
