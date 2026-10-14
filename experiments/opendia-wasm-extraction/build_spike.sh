#!/usr/bin/env bash
# Run from any directory; compile native scientific regression first.
# Default requires Emscripten so missing WASM output can never look successful.
# Explicit --native-only runs the C++ compatibility check without Emscripten.
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
MODE=wasm
if [ "${1:-}" = "--native-only" ]; then
  MODE=native
  shift
fi
SOURCE="${1:-$HOME/Documents/github/OpenMS/src/openms/source/ANALYSIS/OPENSWATH/DIAHelper.cpp}"
BUILD="$ROOT/build"

main() {
  if [ ! -f "$SOURCE" ]; then
    echo "ERROR: DIAHelper.cpp not found: $SOURCE" >&2
    return 1
  fi
  if ! command -v g++ >/dev/null 2>&1; then
    echo "ERROR: native C++ compiler g++ is required" >&2
    return 1
  fi
  if [ "$MODE" = wasm ] && ! command -v em++ >/dev/null 2>&1; then
    echo "ERROR: em++ is unavailable. Install and activate the Emscripten SDK (emsdk)." >&2
    echo "See https://emscripten.org/docs/getting_started/downloads.html" >&2
    echo "For a native-only scientific check use: bash build_spike.sh --native-only <DIAHelper.cpp>" >&2
    return 2
  fi

  mkdir -p "$BUILD/generated"
  if ! python3 "$ROOT/generate_source.py" --source "$SOURCE" --out "$BUILD/generated"; then
    echo "ERROR: Exact C++ source extraction failed; inspect the function signatures." >&2
    return 1
  fi
  echo "Exact scientific code extracted from $SOURCE"
  if ! g++ -std=c++17 -O2 -Wall -Wextra -I"$BUILD" \
     "$ROOT/kernel.cpp" "$ROOT/native_test.cpp" -o "$BUILD/native_test"; then
    echo "ERROR: Current OpenMS function body is incompatible with the pilot shims." >&2
    echo "Do not edit the extracted scientific code to force compilation." >&2
    return 1
  fi
  if ! "$BUILD/native_test" > "$BUILD/native_results.txt"; then
    echo "ERROR: Native scientific regression failed for the current source." >&2
    return 1
  fi
  cat "$BUILD/native_results.txt"
  echo "native_compatibility=PASS"
  if [ "$MODE" = native ]; then
    echo "wasm_compilation=NOT_REQUESTED (--native-only)"
    return 0
  fi
  if ! em++ -std=c++17 -O2 -fexceptions -I"$BUILD" \
    "$ROOT/kernel.cpp" -o "$BUILD/generated/kernel.mjs" \
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker,node \
    -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=33554432 \
    -sEXPORTED_FUNCTIONS='["_malloc","_free","_od_integrate","_od_adjust_window"]' \
    -sEXPORTED_RUNTIME_METHODS='["HEAPF64"]'; then
    echo "ERROR: Emscripten compilation failed" >&2
    return 1
  fi
  echo "wasm_compilation=PASS"
  node "$ROOT/tests/wasm_parity.mjs" || return 1
  # Scientific parity only. Do not install a CSV-only pilot in the application UI.
  # The complete mzML/assay/scoring backend must pass parity before integration.
  echo "wasm_scientific_probe=PASS (research only; no GUI assets installed)"

}
main "$@"
