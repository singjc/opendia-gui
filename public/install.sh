#!/bin/sh
# Installs OpenDIA for the web app on this computer (Linux x64 or macOS on Apple silicon), for the current user only:
#   curl -fsSL https://singjc.github.io/opendia-gui/install.sh | sh
# 1. Downloads opendia-worker from the latest release and checks its SHA-256.
# 2. Puts it in ~/.local/bin (OPENDIA_BIN_DIR), installs the OpenDIA engine, and starts OpenDIA.
# 3. Opens the app in the web browser. Nothing needs administrator rights. Source: public/install.sh.
# OPENDIA_PORT chooses the port (default: the first free port from 8765).
set -eu

repo=${OPENDIA_RELEASE_REPO:-singjc/opendia-gui}
base=${OPENDIA_RELEASE_BASE:-https://github.com/$repo/releases/latest/download}
bin=${OPENDIA_BIN_DIR:-$HOME/.local/bin}

fail() { echo "OpenDIA could not be installed: $1" >&2; exit 1; }
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64|Linux-amd64) platform=linux-x64 ;;
  Darwin-arm64) platform=macos-arm64 ;;
  *) fail "there is no opendia-worker for $(uname -s) $(uname -m). Use the desktop app: https://github.com/$repo/releases/latest" ;;
esac
command -v curl > /dev/null 2>&1 || fail "curl is needed."
if command -v sha256sum > /dev/null 2>&1; then sha() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum > /dev/null 2>&1; then sha() { shasum -a 256 "$1" | cut -d' ' -f1; }
else fail "sha256sum or shasum is needed to check the download."; fi

tmp=$(mktemp -d "${TMPDIR:-/tmp}/opendia-install.XXXXXX") || fail "cannot make a temporary folder."
trap 'rm -rf "$tmp"' EXIT INT TERM

echo "Downloading opendia-worker for $platform…"
curl -fL --progress-bar -o "$tmp/opendia-worker" "$base/opendia-worker-$platform" || fail "the download failed."
curl -fsSL -o "$tmp/SHA256SUMS.txt" "$base/SHA256SUMS.txt" || fail "the checksum file could not be downloaded."
expected=$(grep " opendia-worker-$platform\$" "$tmp/SHA256SUMS.txt" | cut -d' ' -f1)
[ -n "$expected" ] && [ "$expected" = "$(sha "$tmp/opendia-worker")" ] || fail "the download is damaged (SHA-256 does not match)."

mkdir -p "$bin" || fail "cannot make $bin."
chmod 755 "$tmp/opendia-worker"
mv -f "$tmp/opendia-worker" "$bin/opendia-worker" || fail "cannot write $bin/opendia-worker."
echo "Installed $bin/opendia-worker."

echo "Installing the OpenDIA engine…"
"$bin/opendia-worker" install-engine || fail "the engine could not be installed. Run \"$bin/opendia-worker install-engine\" again later."

# Workers before 0.3.0 have no --open.
open=""
"$bin/opendia-worker" --help 2>&1 | grep -q -- '--open' && open=--open
"$bin/opendia-worker" start $open ${OPENDIA_PORT:+--port "$OPENDIA_PORT"} || fail "OpenDIA did not start."

case ":$PATH:" in
  *":$bin:"*) ;;
  *) echo
     echo "$bin is not on your PATH. Add this line to your shell profile (~/.bashrc or ~/.zshrc) to use the"
     echo "opendia-worker command:  export PATH=\"$bin:\$PATH\"" ;;
esac
