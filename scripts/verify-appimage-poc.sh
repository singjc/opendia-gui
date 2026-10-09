#!/usr/bin/env bash
# Inspect the artifact without requiring FUSE; useful on a clean test machine.
set -euo pipefail
[[ $# == 1 && -f "$1" ]] || { echo 'Usage: scripts/verify-appimage-poc.sh /path/to/OpenDIA.AppImage' >&2; exit 2; }
APPIMAGE="$(realpath "$1")"
TEMP="$(mktemp -d)"
trap 'rm -rf "$TEMP"' EXIT
cd "$TEMP"
chmod +x "$APPIMAGE"
"$APPIMAGE" --appimage-extract >/dev/null
[[ -d squashfs-root/usr ]] || { echo 'ERROR: invalid AppImage layout' >&2; exit 1; }
echo 'APPIMAGE_EXTRACT=PASS'
ENGINE="$(find squashfs-root -type f -name opendia-engine -print -quit)"
if [[ -z "$ENGINE" ]]; then
  echo 'GUI_ONLY=YES (OpenDIA must be installed separately)'
  exit 0
fi
LIB="$(find squashfs-root -type d -path '*/openms/lib' -print -quit)"
SHARE="$(find squashfs-root -type d -path '*/openms/share/OpenMS' -print -quit)"
[[ -n "$SHARE" ]] || { echo 'ERROR: bundled engine missing OpenMS shared data' >&2; exit 1; }
[[ -n "$LIB" ]] || { echo 'ERROR: bundled engine missing library directory' >&2; exit 1; }
echo "ENGINE=$ENGINE"
echo "OPENMS_DATA_PATH=$SHARE"
OPENMS_DATA_PATH="$PWD/$SHARE" LD_LIBRARY_PATH="$PWD/$LIB" "$PWD/$ENGINE" --help >/dev/null
echo 'BUNDLED_ENGINE_HELP=PASS'
echo 'NOTE: Test a real mzML/PQP analysis on a separate host to certify portability.'
