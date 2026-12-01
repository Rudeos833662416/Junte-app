#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if grep -q StoryPrivacySettingsModal "app/(tabs)/stories.tsx"; then
  echo "Already applied."
  exit 0
fi
git apply scripts/story-privacy-stories.patch
echo "Applied story privacy wiring to stories.tsx"
