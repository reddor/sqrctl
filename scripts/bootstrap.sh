#!/usr/bin/env bash
# Prepare workspace-local portable build tools for Linux (no system install).
# Mirrors scripts/bootstrap.ps1. Installs Emscripten into .tools and, when
# missing, asks apt to provide cmake, ninja, clang, Python and ALSA headers.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
tool_dir="$root/.tools"
emsdk="$tool_dir/emsdk"
emsdk_version="4.0.23"

install_sudo() {
  if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
    sudo "$@"
  else
    "$@"
  fi
}

apt_install() {
  command -v apt-get >/dev/null 2>&1 || {
    echo 'apt-get not found; install the listed packages manually.' >&2
    return 1
  }
  install_sudo apt-get update
  install_sudo apt-get install -y "$@"
}

need=()
command -v cmake    >/dev/null 2>&1 || need+=(cmake)
command -v ninja    >/dev/null 2>&1 || need+=(ninja-build)
command -v clang    >/dev/null 2>&1 || need+=(clang)
command -v clang++  >/dev/null 2>&1 || need+=(clang)
command -v python3  >/dev/null 2>&1 || need+=(python3)
command -v node     >/dev/null 2>&1 || need+=(nodejs npm)
# ALSA development files enable native server MIDI on Linux.
dpkg -l libasound2-dev 2>/dev/null | grep -q '^ii' || need+=(libasound2-dev)

if [ "${#need[@]}" -gt 0 ]; then
  echo "Installing system packages: ${need[*]}"
  apt_install "${need[@]}"
fi

if [ ! -d "$emsdk" ]; then
  git clone --depth 1 https://github.com/emscripten-core/emsdk.git "$emsdk"
fi

if [ ! -d "$emsdk/upstream/emscripten" ]; then
  "$emsdk/emsdk" install "$emsdk_version"
fi

"$emsdk/emsdk" activate "$emsdk_version"

echo 'Portable tools ready in .tools (no machine-wide installation).'
