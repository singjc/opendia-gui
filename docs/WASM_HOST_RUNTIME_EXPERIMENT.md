# OpenDIA v13.37B — local WASM host feasibility (experimental)

## User-approved product direction

Only **one OpenDIA React/Vite UI** with two host shells: (1) localhost browser + private same-machine worker, (2) Tauri desktop. Do not add a second browser UI or browser-only full-analysis product. Both should access user-approved local files **in place**, use the user's workstation CPU/RAM and preserve durable results. The goal is eventually to **bundle a WebAssembly OpenDIA engine with the application**, eliminating the separate **OpenDIA executable installation**, not the small local runtime/host needed for native filesystem grants, background execution, job persistence and vendor integration.

## Verified external architecture (reviewed 2026-10-15)

The experimental `prose-web` OpenMS module offers `openms.mjs` + `openms.wasm`. In **Node.js**, `mountHostDirectory('/data', hostDirectory)` exposes on-disk input without copying the raw input into WasmFS. In ordinary **browser Workers**, the upstream app uses `File.arrayBuffer()` + `FS.writeFile()` (a copy) because Node host mounting is unavailable. FileHandler/MzMLFile followed by MSExperiment still **materializes the experiment in WebAssembly memory**. These facts are distinct from a full, bounded-memory OpenDIA pipeline.

- https://github.com/timosachsenberg/prose-web/blob/main/README-openms-wasm.md
- https://github.com/OpenMS/OpenMS/pull/10564
- https://github.com/OpenMS/OpenMS/pull/10575

Current upstream WASM build disables GUI, Thermo RAW, OpenTims, ONNX, curl and pyOpenMS. Full OpenDIA requires a dependency audit and scientific parity, not merely passing a basic WASM-loader smoke test. There are no guarantees about vendor-format parity or giant DIA runs in wasm32.

## Experimental source added (no production changes)

- `experiments/opendia-wasm-host/probe.mjs`: small Node-run WASM adapter; canonical local path + format + configurable memory gate; mount host parent dir without file copy; `FileHandler.loadExperiment` and bounded JSON summary; release Embind objects/mount in `finally`.
- `experiments/opendia-wasm-host/probe.test.mjs`: stubbed contract, cleanup, input and resource guards.
- `experiments/opendia-wasm-host/README.md`: exact branch, external module usage and parity/packaging gates.

**Source test status:** contract tests run against a stub OpenMS factory; **real OpenMS WASM binary not executed here** and native OpenDIA/WASM port remains unimplemented. The experiment does not alter `src/App.tsx`, `src-tauri`, web worker server, Run analysis, any science binary or security authorization.

## Architecture under evaluation

1. Single UI unchanged; Analysis input selection remains shared.
2. Localhost Node worker or Tauri host supplies user-approved canonical paths to a local WASM runtime. The Node host module's directory mount is *not yet file-scoped*: future integration must narrow grants and preserve worker cookie/same-origin protections.
3. The host executes OpenMS/OpenDIA WASM worker(s) with thread/memory budgets. Capture progress, cancellation, errors and output files. WASM engine artifacts can be bundled/versioned with the app. The host itself still runs as an installed launcher/runtime or an embedded component.
4. Existing native code remains default for full analysis until the *actual* OpenDIA workflow and large-file access are supported by the WASM build. Preserve authoritative native OSW/OSWPQ stored q-values, XIC/XIM and exact 64-bit identifiers.

## Decisions / unresolved

- No second GUI. No 'browser-only' full DIA toggle, and no fabricated scientific results.
- The first experiment isolates runtime ABI and mounted-file behaviour, **not** production integration.
- Need workstation evidence: real module initialization with Node 22, host mounting, RSS/heap, small mzML native parity, then OpenDIA dependency/cross-compile feasibility. Threading is optional until measured.
- Decide whether to package Node runtime with the web app or implement a Rust/Tauri host sharing a lower-level WASM runtime; note Emscripten JS-bindings target an Emscripten/JS host and are not automatically WASI-compatible.
- Preserve no-copy semantics at the raw-file level, not an impossible claim of zero memory allocation.
