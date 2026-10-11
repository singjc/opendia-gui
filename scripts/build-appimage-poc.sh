#!/usr/bin/env bash
# Linux AppImage packaging proof of concept, not a release certification.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
ROOT="$PWD"
MODE="gui"
ENGINE=""
DATA=""
DRY_RUN=0
usage() {
  cat <<'USAGE'
Usage:
  scripts/build-appimage-poc.sh [--dry-run]
  scripts/build-appimage-poc.sh --engine /path/to/OpenDIA --data /path/to/share/OpenMS [--dry-run]

No --engine: produce GUI-only AppImage (user selects an installed OpenDIA).
--engine and --data: experimentally bundle an OpenDIA sidecar, its linked libraries,
and the OpenMS share directory. This does NOT certify vendor SDKs or license compliance.
USAGE
}
while (($#)); do
  case "$1" in
    --engine) ENGINE="${2:?--engine requires a path}"; shift 2;;
    --data) DATA="${2:?--data requires a path}"; shift 2;;
    --dry-run) DRY_RUN=1; shift;;
    -h|--help) usage; exit 0;;
    *) usage >&2; exit 2;;
  esac
done
if [[ -n "$ENGINE" || -n "$DATA" ]]; then
  MODE="full"
  [[ -f "$ENGINE" && -x "$ENGINE" && -d "$DATA" ]] || {
    echo 'ERROR: Full mode requires --engine executable and --data share/OpenMS directory' >&2; exit 2;
  }
  [[ -f "$DATA/CHEMISTRY/unimod.xml" ]] || echo 'WARNING: Verify --data points to the actual OpenMS share/OpenMS directory.' >&2
  [[ -d "$DATA/models" ]] || echo 'WARNING: No PeptDeep models directory detected; FASTA prediction may not work.' >&2
fi
TRIPLE="${TARGET_TRIPLE:-$(uname -m)-unknown-linux-gnu}"
[[ "$TRIPLE" == *-unknown-linux-gnu ]] || { echo 'ERROR: This proof of concept targets Linux GNU.' >&2; exit 2; }
CONFIG="src-tauri/tauri.bundle.local.json"
STAGING="src-tauri/bundle-assets/openms"
SIDE="src-tauri/binaries/opendia-engine-${TRIPLE}"
# No additional checked-in dependencies. The .local files are ignored by Git.
if [[ "$MODE" == full ]]; then
  rm -rf "$STAGING" # prevent stale libraries/assets from a previous packaging attempt
  mkdir -p "$(dirname "$SIDE")" "$STAGING/lib" "$STAGING/share"
  cp -L "$ENGINE" "$SIDE"
  chmod 755 "$SIDE"
  rm -rf "$STAGING/share/OpenMS"
  cp -aL "$DATA" "$STAGING/share/OpenMS"
  # ldd resolves transitive DT_NEEDED libs; dlopen/vendor plugins require a separate audit.
  while IFS=$'\t' read -r name path; do
    [[ -f "$path" ]] || continue
    # glibc and loaders must come from the target OS. AppImage is not fully static.
    case "$name" in
      libc.so.*|libm.so.*|ld-linux*|libpthread.so.*|libdl.so.*|librt.so.*|libresolv.so.*|libutil.so.*|libnss_*.so.*) continue;;
    esac
    cp -L "$path" "$STAGING/lib/$name"
  done < <(ldd "$ENGINE" | awk '$2 == "=>" && $3 ~ /^\// {print $1 "\t" $3}')
  # Preserve SONAME symlinks by naming each ELF after the name the loader requested.
  ldd "$ENGINE" | awk '/not found/ {print "MISSING: " $0; bad=1} END {exit bad}' || {
    echo 'ERROR: OpenDIA has missing linked libraries on the build host.' >&2; exit 1;
  }
  python3 - "$CONFIG" <<'PY'
import json, sys
from pathlib import Path
p = Path(sys.argv[1])
p.write_text(json.dumps({"bundle": {
    "externalBin": ["binaries/opendia-engine"],
    "resources": {"bundle-assets/openms/": "openms/"},
    "linux": {"appimage": {"bundleMediaFramework": True}}
}}, indent=2) + "\n")
PY
else
  # WebKitGTK uses GStreamer's appsink even when the GUI plays no media.
  # The default AppImage omits the plugin and can fail before the window appears.
  printf '{"bundle":{"targets":["appimage"],"linux":{"appimage":{"bundleMediaFramework":true}}}}\n' > "$CONFIG"
fi
printf 'mode=%s\nconfig=%s\n' "$MODE" "$CONFIG"
if [[ "$MODE" == full ]]; then
  printf 'engine=%s\nshare=%s\nlibraries=%s\n' "$ENGINE" "$DATA" "$(find "$STAGING/lib" -maxdepth 1 -type f | wc -l)"
  echo 'NOTE: ldd is not sufficient to identify runtime-loaded vendor SDKs or plugins.'
fi
if [[ "$DRY_RUN" == 1 ]]; then
  echo 'DRY RUN: staged configuration only; no application was built.'
  exit 0
fi
for tool in npm node cargo rustc pkg-config; do
  command -v "$tool" >/dev/null || { echo "Missing build tool: $tool" >&2; exit 1; }
done
pkg-config --exists webkit2gtk-4.1 || { echo 'Missing webkit2gtk-4.1 development package' >&2; exit 1; }
if [[ -f package-lock.json ]]; then npm ci; else npm install; fi
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
# Capture linuxdeploy's underlying error; normal Tauri log level may hide it.
BUNDLE_LOG="${BUNDLE_LOG:-$ROOT/src-tauri/target/appimage-build-verbose.log}"
mkdir -p "$(dirname "$BUNDLE_LOG")"
echo "appimage_bundle_log=$BUNDLE_LOG"
if ! npm run tauri -- build --verbose --bundles appimage --config "$CONFIG" 2>&1 | tee "$BUNDLE_LOG"; then
  echo "ERROR: AppImage bundling failed. Inspect the linuxdeploy messages in $BUNDLE_LOG" >&2
  echo "Diagnostic hints: grep -Ei 'linuxdeploy|gstreamer|ERROR|missing|not found|plugin|failed' '$BUNDLE_LOG' | tail -100" >&2
  exit 1
fi
find src-tauri/target/release/bundle/appimage -maxdepth 1 -type f -name '*.AppImage' -print
