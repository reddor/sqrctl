#!/usr/bin/env bash
# Run the native behavior suite (and optionally the WASM suite and parity).
# Mirrors the test stage of scripts/build.ps1.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

wasm=0
parity=0
browser=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    -Wasm|-wasm) wasm=1 ;;
    -Parity|-parity) parity=1 ;;
    -Browser|-browser) browser=1 ;;
    -h|-help|--help)
      echo "Usage: $0 [-Wasm] [-Parity] [-Browser]" >&2
      exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

if [ -d build/native ]; then
  ctest --test-dir build/native --output-on-failure
else
  echo 'build/native not found; run scripts/build.sh first.' >&2
  exit 1
fi

if [ "$wasm" -eq 1 ]; then
  node build/wasm/sqrctl_tests.js
fi

if [ "$parity" -eq 1 ]; then
  node scripts/parity-test.mjs
  node scripts/parity-test.mjs examples/track.json 32
fi

if [ "$browser" -eq 1 ]; then
  npm install
  npx playwright install chromium
  npm run test:browser
fi
