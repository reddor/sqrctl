#!/usr/bin/env bash
# Build native and/or WASM targets into build/native and build/wasm.
# Mirrors scripts/build.ps1 for Linux.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

target="all"
test=0
web=0
sanitize=0
jobs="$(nproc 2>/dev/null || echo 4)"

while [ "$#" -gt 0 ]; do
  case "$1" in
    -Target|-target) target="$2"; shift ;;
    -Test|-test) test=1 ;;
    -Web|-web) web=1 ;;
    -Jobs|-jobs) jobs="$2"; shift ;;
    -Sanitize|-sanitize) sanitize=1 ;;
    -h|-help|--help)
      echo "Usage: $0 [-Target native|wasm|all] [-Test] [-Web] [-Jobs N] [-Sanitize]" >&2
      exit 0 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
  shift
done

case "$target" in
  native|wasm|all) ;;
  *) echo "Invalid -Target: $target (native|wasm|all)" >&2; exit 2 ;;
esac

# Web production bundles include the browser renderer, also for control-only servers.
if [ "$target" = "wasm" ] || [ "$target" = "all" ] || [ "$web" -eq 1 ]; then
  wasm_args=()
  if [ "$test" -eq 1 ]; then wasm_args+=(-Test); fi
  # shellcheck disable=SC1091
  . "$(dirname "$0")/build-wasm.sh" "${wasm_args[@]}"
fi

if [ "$target" = "native" ] || [ "$target" = "all" ]; then
  web_option="OFF"
  [ "$web" -eq 1 ] && web_option="ON"
  sanitize_option="OFF"
  [ "$sanitize" -eq 1 ] && sanitize_option="ON"
  cmake -S . -B build/native -G Ninja \
    -DCMAKE_BUILD_TYPE=RelWithDebInfo \
    -DSQRCTL_BUILD_WEB="$web_option" \
    -DSQRCTL_SANITIZE="$sanitize_option"
  cmake --build build/native --parallel "$jobs"
  if [ "$test" -eq 1 ]; then
    ctest --test-dir build/native --output-on-failure
  fi
fi
