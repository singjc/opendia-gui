#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
TEMP="$(mktemp -d)"
trap 'rm -rf "$TEMP" src-tauri/tauri.bundle.local.json src-tauri/bundle-assets src-tauri/binaries' EXIT
mkdir -p "$TEMP/share/OpenMS/CHEMISTRY" "$TEMP/share/OpenMS/models"
printf 'fixture\n' > "$TEMP/share/OpenMS/CHEMISTRY/unimod.xml"
printf 'test model\n' > "$TEMP/share/OpenMS/models/mock.onnx"
bash -n scripts/build-appimage-poc.sh scripts/verify-appimage-poc.sh
./scripts/build-appimage-poc.sh --engine /bin/ls --data "$TEMP/share/OpenMS" --dry-run
python3 - <<'PY'
import json
from pathlib import Path
conf = json.loads(Path('src-tauri/tauri.bundle.local.json').read_text())
assert conf['bundle']['externalBin'] == ['binaries/opendia-engine']
assert conf['bundle']['resources'] == {'bundle-assets/openms/': 'openms/'}
assert conf['bundle']['linux']['appimage']['bundleMediaFramework'] is True
assert Path('src-tauri/binaries/opendia-engine-x86_64-unknown-linux-gnu').is_file()
assert Path('src-tauri/bundle-assets/openms/share/OpenMS/models/mock.onnx').is_file()
assert any(Path('src-tauri/bundle-assets/openms/lib').iterdir()), 'linked libraries missing'
print('FULL_MODE_STAGING=PASS')
PY
./scripts/build-appimage-poc.sh --dry-run
python3 - <<'PY'
import json
from pathlib import Path
conf = json.loads(Path('src-tauri/tauri.bundle.local.json').read_text())
assert conf == {'bundle': {'targets': ['appimage'], 'linux': {'appimage': {'bundleMediaFramework': True}}}}
print('GUI_ONLY_STAGING=PASS')
PY
