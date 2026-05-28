#!/usr/bin/env bash
# Mission_Control launcher (POSIX)
# Serves the parent directory so the dashboard can fetch ../mission-control.config.json

set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE/.."

echo "Mission_Control booting on http://localhost:5173/mission-control/"

if command -v xdg-open >/dev/null 2>&1; then
  ( sleep 0.5; xdg-open "http://localhost:5173/mission-control/" ) &
elif command -v open >/dev/null 2>&1; then
  ( sleep 0.5; open "http://localhost:5173/mission-control/" ) &
fi

python3 -m http.server 5173
