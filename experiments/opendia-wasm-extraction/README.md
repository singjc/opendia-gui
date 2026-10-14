# OpenDIA WASM extraction feasibility spike — **not a search engine**

This experiment builds **two unchanged C++ functions** from OpenMS `DIAHelper.cpp`:
`OpenMS::DIAHelpers::integrateWindow_` and `adjustExtractionWindow`.
The `generate_source.py` script extracts their source *verbatim*, hashes the input file,
and records build provenance. `kernel.cpp` supplies **pilot-only types** matching the
limited OpenSWATH array/range API and exports a narrow C ABI. It does **not** link the
full OpenMS library, parse mzML, use PQP/OSW, run peak picking, predict a library,
or perform identification/FDR. Its scientific validity is **limited to the extracted functions**.
Do not advertise it as browser-native OpenDIA until full workflow parity is demonstrated.

## Build on the user's current OpenMS checkout

```bash
cd /home/sing/Documents/github/opendia-gui
# Branch should be created only after checking existing Git changes.
git status --short --branch

# First validate the exact current OpenMS scientific functions natively.
# This requires g++ but DOES NOT require Emscripten.
bash experiments/opendia-wasm-extraction/build_spike.sh --native-only \
  /home/sing/Documents/github/OpenMS/src/openms/source/ANALYSIS/OPENSWATH/DIAHelper.cpp

# For the actual WebAssembly build, activate the Emscripten SDK.
command -v em++

bash experiments/opendia-wasm-extraction/build_spike.sh \
  /home/sing/Documents/github/OpenMS/src/openms/source/ANALYSIS/OPENSWATH/DIAHelper.cpp

python3 -m unittest discover -s experiments/opendia-wasm-extraction/tests -v
node --check experiments/opendia-wasm-extraction/worker.mjs
```

`build_spike.sh` always runs a native GNU C++ reference test if `g++` is available.
With `em++`, it emits `build/generated/kernel.mjs` and `kernel.wasm`. The
**default build fails with an actionable error if `em++` is missing**; use the
explicit `--native-only` flag for an independent C++ scientific regression.
The extractor preserves the C++ functions verbatim and does not require a
specific internal accumulator name (`weighted_im_sum` versus `im +=`), because
OpenMS revisions have used both. The native compiler and numerical regression
are the compatibility gates. If those fail, do not modify the scientific
function bodies to make the pilot compile.

To install Emscripten **in your home directory, without sudo** (review the
upstream SDK first), follow the official Emscripten SDK instructions:

```bash
# Run only if ~/emsdk does not already exist.
git clone https://github.com/emscripten-core/emsdk.git "$HOME/emsdk"
cd "$HOME/emsdk"
./emsdk install latest
./emsdk activate latest
source "$HOME/emsdk/emsdk_env.sh"
command -v em++
em++ --version
```

If emsdk is already installed, just `source "$HOME/emsdk/emsdk_env.sh"`.
For reproducibility, record the actual `em++ --version`, emsdk revision and
`sha256sum build/generated/kernel.wasm`; pin that SDK version for later CI.
Activating emsdk affects only the current shell unless you choose to persist it.

## Research-only numerical parity (no separate application UI)

The end-user interface is **only** the existing `src/App.tsx` React application,
shared by the Tauri desktop and browser. **Do not** add the CSV test form to
Analysis: users have mzML, Bruker `.d`/`.d.zip`, FASTA and PQP, not a synthetic
single-spectrum CSV. This tiny extraction kernel cannot read those files or
produce chromatograms, scored results or identifications.

The fixture `tests/spectrum.csv` is **included in the source experiment** and
is used by developers; users do not need to supply it. Run the C++/WASM
numeric checks without a GUI:

```bash
cd /home/sing/Documents/github/opendia-gui
source "$HOME/emsdk/emsdk_env.sh"
SOURCE=/home/sing/Documents/github/OpenMS/src/openms/source/ANALYSIS/OPENSWATH/DIAHelper.cpp
bash experiments/opendia-wasm-extraction/build_spike.sh "$SOURCE"
```

Require `native_compatibility=PASS`, `wasm_compilation=PASS`,
`native_vs_wasm_extraction_parity=PASS`, and
`wasm_scientific_probe=PASS`. Nothing is copied to `public/` or Vite `dist/`.
The isolated `worker.mjs` remains source for future scientific tests; there
is deliberately no standalone HTML interface or React diagnostic component.

If this experimental code was installed by v13.22.4/5, remove only the
obsolete generated artifacts and UI files **after applying the v13.22.6
repair**:

```bash
rm -f src/WasmExtractionPilot.tsx experiments/opendia-wasm-extraction/index.html
rm -rf public/opendia-wasm-extraction
```

These deletions do not touch the native worker, its datasets, results or the
actual `experiments/opendia-wasm-extraction/build/generated/` parity outputs.
Browser-native execution should appear in the existing Analysis workflow
only when it accepts actual mzML and a prepared spectral library and can
produce and validate real OpenDIA scientific results.

## Next gates

1. Confirm source commit/hash from workstation and compare the actual extracted
   functions against this pilot. The attached source was an OpenMS `DIAHelper.cpp`
   snapshot, not a complete current OpenDIA checkout.
2. Run Emscripten WASM compilation plus **live browser** output comparison.
3. Audit the current `src/topp/OpenDIA.cpp` CMake/transitive dependency graph,
   including OpenMS, OpenSwathAlgo, mzML readers (Xerces), SQLite, ONNX, Qt,
   vendor libraries, threading and numerical libraries. Only actual build
   diagnostics can establish which are blockers.
4. For a real workflow, link the actual OpenMS targets rather than using the
   pilot shims, then add mzML + prepared-library integration and explicit
   scientific equivalence gates (feature IDs, chromatograms, scoring and FDR).
5. Keep the working full native localhost worker for vendor `.d`, memory-intensive
   datasets and cluster access; no WASM mode should appear in the production GUI
   until real scientific outputs pass parity checks.

## Read-only current OpenMS dependency discovery

```bash
python3 experiments/opendia-wasm-extraction/audit_openms.py \
  --openms /home/sing/Documents/github/OpenMS
```

This writes `experiments/opendia-wasm-extraction/build/source_audit.json`,
listing actual `OpenDIA*.cpp` and `DIAHelper.cpp` source paths, their direct
includes, and root/cmake package declarations. It is a **starting point**, not a
complete resolved build graph; follow with a cross-compile attempt of the real
OpenMS CMake project and keep the diagnostics. This experiment creates no
changes inside the OpenMS source tree.
