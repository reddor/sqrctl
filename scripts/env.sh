#!/usr/bin/env bash
# Put workspace-local portable tools (including Emscripten) on PATH.
# Mirrors scripts/env.ps1 for Linux.
set -euo pipefail

task_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
task_tools="$task_root/.tools"

case ":$PATH:" in
  *":$task_tools:"*) ;;
  *) export PATH="$task_tools:$PATH" ;;
esac

if [ -d "$task_tools/emsdk" ]; then
  # shellcheck disable=SC1091
  . "$task_tools/emsdk/emsdk_env.sh"
fi
