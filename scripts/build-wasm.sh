#!/usr/bin/env bash
# Build the Emscripten WASM targets into build/wasm.
# Mirrors scripts/build-wasm.ps1. Uses emcmake cmake so the same sources and
# flags as the root CMakeLists are used. An installed emscripten toolchain can
# be supplied with -Toolchain <emsdk-directory>.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

test=0
toolchain=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    -Test|-test) test=1 ;;
    -Toolchain|-toolchain) toolchain="$2"; shift ;;
    -h|-help|--help)
      echo "Usage: $0 [-Test] [-Toolchain <emsdk-directory>]" >&2
      exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

if [ -n "$toolchain" ]; then
  toolchain="$(cd "$toolchain" && pwd)"
  # Activate the supplied SDK (or fall back to a workspace-local one).
  if [ -d "$toolchain/emsdk" ]; then
    # shellcheck disable=SC1091
    . "$toolchain/emsdk/emsdk_env.sh"
  else
    # shellcheck disable=SC1091
    . "$root/.tools/emsdk/emsdk_env.sh"
  fi
fi

command -v emcmake >/dev/null 2>&1 || {
  echo 'emcmake not found on PATH; run scripts/bootstrap.sh first.' >&2
  exit 1
}

mkdir -p build/wasm

emcmake cmake -S . -B build/wasm -G Ninja \
  -DCMAKE_BUILD_TYPE=Release \
  -DSQRCTL_BUILD_NATIVE_HOST=OFF

cmake --build build/wasm --parallel 4

if [ "$test" -eq 1 ]; then
  node build/wasm/sqrctl_tests.js
  node build/wasm/sqrctl_benchmark.js 32 8 0.01
  node build/wasm/sqrctl_benchmark.js --modulated 32 8 0.01
  node build/wasm/sqrctl_benchmark.js --patch examples/track.json 32
  node build/wasm/sqrctl_benchmark.js --patch examples/feedback-delay.json 8
  node build/wasm/sqrctl_benchmark.js --patch examples/factory-showcase.json 10
fi
