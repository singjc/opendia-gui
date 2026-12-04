#!/bin/sh
# Put this OpenDIA on your PATH (Linux and macOS, current user only).
# Links OpenDIA into ~/.local/bin and, if that folder is not on PATH yet, adds it in
# your shell profile. Run it again after moving this folder or installing a newer OpenDIA.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
bindir="${OPENDIA_BIN_DIR:-$HOME/.local/bin}"
target="$bindir/OpenDIA"
mkdir -p "$bindir"
if [ -e "$target" ] && [ ! -L "$target" ]; then
  echo "$target already exists and is not a link to OpenDIA; leaving it alone." >&2
  exit 1
fi
if [ "$(uname -s)" = Darwin ]; then
  # Files downloaded with a browser are quarantined and macOS would refuse to run them.
  xattr -dr com.apple.quarantine "$here" 2>/dev/null || true
  profile="$HOME/.zprofile"
else
  profile="$HOME/.profile"
fi
ln -sfn "$here/OpenDIA" "$target"
case ":${PATH:-}:" in
  *":$bindir:"*)
    echo "OpenDIA is ready. Run: OpenDIA --help"
    exit 0
    ;;
esac
marker="# added by OpenDIA"
if ! grep -qsF "$marker" "$profile"; then
  printf '\nexport PATH="%s:$PATH" %s\n' "$bindir" "$marker" >> "$profile"
fi
echo "Added $bindir to PATH in $profile. Open a new terminal, then run: OpenDIA --help"
