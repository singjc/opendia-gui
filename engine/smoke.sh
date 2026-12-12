#!/usr/bin/env bash
# Check a packaged OpenDIA on a clean machine: it starts, reads a Thermo .raw file through
# the bundled .NET runtime and predicts a library from FASTA with the bundled ONNX models.
#   engine/smoke.sh <extracted engine folder>
# The tiny .raw is not DIA, so OpenDIA stops at calibration; that is expected.
set -euo pipefail
engine=$(cd "$1" && pwd)
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
work=$(mktemp -d)
raw_url=https://raw.githubusercontent.com/mobiusklein/mzdata/47ddac2cd9c2c8664b4070e3a26543aea8380fc1/test/data/small.RAW
raw_sha=071f845dec57b5fe3a6023326acba6b179d03eae4a8e86dba416b8b50ec42e63
curl -fsSL --retry 3 -o "$work/small.RAW" "$raw_url"
if command -v sha256sum > /dev/null; then sum=$(sha256sum "$work/small.RAW"); else sum=$(shasum -a 256 "$work/small.RAW"); fi
[[ ${sum%% *} == "$raw_sha" ]] || { echo "small.RAW checksum mismatch" >&2; exit 1; }
cp "$here/smoke/BSA.fasta" "$work/"
cd "$work"
# CI runs are not usage.
export OPENDIA_TELEMETRY=0
if [[ -f "$engine/OpenDIA.cmd" ]]; then
  launcher=(cmd //c "$(cygpath -w "$engine/OpenDIA.cmd")")
else
  launcher=("$engine/OpenDIA")
fi
"${launcher[@]}" --help > help.txt 2>&1 || true
grep -q 'OpenDIA' help.txt || { cat help.txt; echo "OpenDIA did not start" >&2; exit 1; }
# A fresh prediction store, to check that this engine's models match the prefilled store that it names.
export OPENDIA_PREDICTION_STORE="$work/store"
command -v cygpath > /dev/null && OPENDIA_PREDICTION_STORE=$(cygpath -m "$work/store")
"${launcher[@]}" -in small.RAW -fasta BSA.fasta -out_dir out -threads 2 > log.txt 2>&1 || true
cat log.txt
if grep -q 'Unable to read file' log.txt; then echo "FAIL: Thermo .raw could not be read" >&2; exit 1; fi
grep -q 'FASTA RT:' log.txt || { echo "FAIL: no PeptDeep (ONNX) prediction" >&2; exit 1; }
# Calibration needs the spectra of the run, so its error also shows that the run was read.
grep -q -e 'small.RAW' -e 'Calibration found no RT signal' log.txt || { echo "FAIL: the .raw run was never processed" >&2; exit 1; }
# The run wrote its predictions to the store: each model namespace (one directory per model) must be one of the
# prefilled store's, else the prefilled store would never be used (other models or another encoder).
# Engines without a prefilled store (older OpenMS) are not checked.
made=$(ls "$work/store/v1" 2> /dev/null | grep -E '^[0-9a-f]{32}$' || true)
json="$engine/engine.json"; command -v cygpath > /dev/null && json=$(cygpath -m "$json")
named=$(node -e 'for (const n of JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).predictionStore?.namespaces || []) console.log(n)' "$json" | tr -d '\r')
if [[ -n $named ]]; then
  [[ -n $made ]] || { echo "FAIL: OpenDIA wrote no prediction store" >&2; exit 1; }
  for ns in $made; do
    grep -qx "$ns" <<< "$named" || { echo "FAIL: model namespace $ns is not in the prefilled prediction store ($named)" >&2; exit 1; }
  done
  echo "Prediction store: the namespaces of this engine ($(echo $made)) are in the prefilled store."
fi
echo "Engine smoke test passed: starts, reads Thermo .raw, predicts with ONNX."
