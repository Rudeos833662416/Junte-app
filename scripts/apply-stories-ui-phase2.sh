#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
git apply --check scripts/stories-ui-whatsapp-phase2.patch
git apply scripts/stories-ui-whatsapp-phase2.patch
echo "OK stories UI phase2 applied"
