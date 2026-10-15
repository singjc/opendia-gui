# OpenDIA v13.37G — exact-order native/OpenMS-WASM spectral-array parity experiment

## Purpose and scope

This is a **scientific acceptance gate**, not GUI or production backend integration. It builds on the real host-mounted WASM smoke test at upstream `prose-web` commit `b9a0b10cc1243e1c24eba2e4156516d0bf6dd95e` and the successful native/WASM metadata comparison of indexed `SimpleSearchEngine_1.mzML`. The existing OpenDIA GUI and native worker are unchanged.

The WASM export calls `MSExperiment.getSpectrum(i).getPeaks()` and returns the complete, unchanged, **ordered** `Float64Array` m/z and `Float32Array` intensity values for every spectrum in a **small indexed fixture**. The native independent comparator uses `OpenMS::OnDiscMSExperiment.getSpectrum(i)` and preserves the `Peak1D` order and numeric values. Do **not** use production `OpenDIARawExplorer spectrum`, which limits results to the 1,500 most intense display peaks, potentially drops zero/negative values, sorts its selection and prints only 12 significant figures.

**Upstream API contract:** https://github.com/timosachsenberg/prose-web/blob/main/openms.d.ts, `MSSpectrum.getPeaks(): { mz: Float64Array; intensity: Float32Array }` and `MSExperiment.getSpectrum()`. Version and sha256 of `openms.mjs` and `openms.wasm` should be pinned in audit logs.

Neither runner copies mzML to a second disk location: native reads the indexed original, and Node WASM `mountHostDirectory()` accesses the same canonical path. WASM `FileHandler.loadExperiment()` still loads the whole dataset into memory, so this experiment **does not prove bounded-memory OpenDIA**. Both runners reject a fixture exceeding scan or peak limits; neither truncates or preprocesses peaks. Run only on small, trusted fixture files.

## Build native reference on your workstation

```bash
cd /home/sing/Documents/github/opendia-gui
cmake -S experiments/opendia-wasm-host/native \
  -B /tmp/opendia-spectral-parity-build \
  -DOpenMS_DIR=/home/sing/Documents/github/openms-build
cmake --build /tmp/opendia-spectral-parity-build -j 4
```

## Execute both readers against the *same* indexed mzML

```bash
cd /home/sing/Documents/github/opendia-gui
AUDIT="$HOME/opendia-wasm-host-real-smoke-20261015"
INPUT="$AUDIT/SimpleSearchEngine_1.indexed.mzML"
MODULE="$HOME/Documents/github/prose-web/openms.mjs"
NATIVE="/tmp/opendia-spectral-parity-build/OpenDIASpectralParityReference"

if [ -s "$INPUT" ] && [ -s "$MODULE" ] && [ -x "$NATIVE" ]; then
  "$NATIVE" --input "$INPUT" --max-scans 32 --max-peaks 200000 \
    > "$AUDIT/native-spectral-arrays.json" \
    2> "$AUDIT/native-spectral-arrays.stderr"
  NATIVE_RC=$?
  echo "NATIVE_RC=$NATIVE_RC"

  node experiments/opendia-wasm-host/wasm-spectra.mjs \
    --module "$MODULE" --input "$INPUT" \
    --max-input-mib 16 --max-scans 32 --max-peaks 200000 \
    > "$AUDIT/wasm-spectral-arrays.json" \
    2> "$AUDIT/wasm-spectral-arrays.stderr"
  WASM_RC=$?
  echo "WASM_RC=$WASM_RC"

  if [ "$NATIVE_RC" -eq 0 ] && [ "$WASM_RC" -eq 0 ]; then
    node experiments/opendia-wasm-host/compare-spectra.mjs \
      "$AUDIT/native-spectral-arrays.json" \
      "$AUDIT/wasm-spectral-arrays.json" \
      > "$AUDIT/spectral-parity-report.json"
    echo "PARITY_RC=$?"
    cat "$AUDIT/spectral-parity-report.json"
  else
    echo 'Reader failed; inspect the two .stderr files and do not report parity.'
  fi
else
  echo 'Missing native reference, upstream module or indexed fixture.'
fi
```

## Acceptance criteria

- Confirm same canonical source path and byte length, scan count, peak count, native scan IDs, MS levels and RT (1e-6 s absolute).
- Compare **every peak in original order**: m/z tolerance `1e-8 Th` absolute; intensity tolerance `1e-5` absolute + `1e-6` relative. No sorting, alignment, centroiding, intensity normalization, zero filtering, selective display peaks, rounding or silent truncation.
- Report peak count compared, maximum m/z/intensity absolute differences and first mismatch coordinates; failures are explicit and nonzero exit.
- Use the same exact indexed source for native and WASM; retain original fixture separately only for provenance.
- Preserve two output JSON files, stderr, original file sha256, upstream revision and WASM hashes outside Git.
- With nonzero differences, audit binary decoding and precision; do not relax tolerance to force a pass.

## Test and interpretation

```bash
node --test experiments/opendia-wasm-host/probe.test.mjs \
  experiments/opendia-wasm-host/spectral-parity.test.mjs
node --check experiments/opendia-wasm-host/wasm-spectra.mjs
node --check experiments/opendia-wasm-host/compare-spectra.mjs
git diff --check
```

The Node tests are **mock-binding and comparator validation**, not proof of scientific parity. The real C++ build and upstream WASM run must be completed on the workstation. The tiny 3-scan fixture is MS2-only, so even successful parity does not cover MS1 spectra, ion mobility, vendor RAW, high-load runs, chromatogram extraction, ONNX, OSW or full OpenDIA.

## Follow-up

If strict spectral-array parity passes, extend fixtures to one bounded MS1+MS2 indexed mzML. Next, test a real `DIAHelper`/chromatogram extraction kernel with identical assay/scan inputs across native C++ and WASM, with explicit numerical tolerances and isolated scientific outputs. Only then consider WASM integration into the existing localhost and Tauri hosts; never create a second GUI or add file copying as a fallback.
