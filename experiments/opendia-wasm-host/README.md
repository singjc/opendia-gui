# v13.37B: Node-hosted OpenMS WASM, no-copy input probe

**Experimental branch only. This is not a complete OpenDIA engine.**

Goal: examine replacing the *separately installed OpenDIA binary* with bundled, versioned WASM + a thin local host. There will still be exactly **one OpenDIA React UI**, available in localhost browser mode and Tauri desktop mode. The host grants access to existing on-disk RAW/mzML/reference files, launches worker(s), and retains existing Results and security boundaries. No second UI or public compute service.

The upstream OpenMS WASM implementation supports `mountHostDirectory` **under Node.js**, not within ordinary browsers. This probe mounts the existing input's parent directory inside WasmFS. **It makes no staging/copy of the file**. It calls `FileHandler.loadExperiment`, which still fully materializes an `MSExperiment` in WASM memory. These are two distinct memory/copy considerations; this probe tests only file-mount feasibility and API interoperability for a *small* mzML.

## Create an isolated branch, from the existing committed GUI checkout

```bash
cd /home/sing/Documents/github/opendia-gui

git status --short --branch
# Review/commit/stash any work you need to preserve, BEFORE switching branches.
git switch -c experiment/opendia-bundled-wasm-host
```

Extract the accompanying experiment overlay into that branch. It adds only `experiments/opendia-wasm-host/` and `docs/WASM_HOST_RUNTIME_EXPERIMENT.md`; production runtime files are not altered.

## Get a pinned upstream module

The upstream `prose-web` repository includes an experimental `openms.mjs` + `openms.wasm` package. Use a trusted local snapshot and **pin its exact commit**. Do not merge upstream experimental OpenMS code into the main OpenMS checkout or commit generated WASM assets into this GUI repository.

```bash
# Example if upstream source has already been cloned:
MODULE=/path/to/prose-web/openms.mjs
INPUT=/path/to/small/indexed_sample.mzML

node --test experiments/opendia-wasm-host/probe.test.mjs
node experiments/opendia-wasm-host/probe.mjs \
  --module "$MODULE" \
  --input "$INPUT" \
  --threads 1 \
  --max-input-mib 64
```

Increase `--max-input-mib` **only deliberately** for a controlled experiment. It is a safety budget for this full-in-memory mzML loader, not a fundamental OpenDIA limit. The experiment prints format, scan counts, RT bounds and local WASM memory information (when available), never full spectra or input bytes. It does not run scoring, ONNX or DIA extraction.

### Security and resource caveats

- Mounting a directory exposes sibling files to this WASM module. The example opens one chosen file, but the module is not strongly sandboxed to that *single* file. Do **not** wire `mountHostDirectory` to an untrusted browser-selected path without the existing local worker's canonical-root and session checks and a narrowed file broker.
- Do not run untrusted third-party WebAssembly packages with write access to valuable input directories; use trusted/reviewed upstream builds and limit filesystem capabilities.
- A no-copy filesystem mount does **not** eliminate WASM heap allocations, file parsing, in-memory experiment size, or the wasm32 memory ceiling. This probe is intentionally size-budgeted until indexed/on-disc/random-access DIA I/O works in the WASM build.
- Vendor libraries, OpenTims and ONNX are currently disabled in the published experimental OpenMS WASM toolchain. Thus a WASM OpenMS library alone cannot yet run the full OpenDIA workflow.
- The upstream module is experimental; it is **not** added as an npm production dependency by this patch. Validate its license, provenance, hash, browser/Node compatibility, SIMD/threads and packaging separately.

## Acceptance gates before any production integration

1. Run the probe against the pinned WASM module with one small real mzML, compare scan count, MS levels and RTs with the existing native Raw Explorer helper; measure RSS and WASM memory.
2. Prove that the input file isn't duplicated to disk and that only the chosen filesystem root is accessible; preserve existing localhost authentication and Tauri permissions.
3. Audit OpenDIA/OpenMS dependencies (mzML streaming, PQP/SQLite, Parquet/OSW, ONNX, vendor readers, Rust bridge). Actually cross-compile and run an OpenDIA extraction function and then an end-to-end prepared-library mini-DIA fixture before touching the production `Run analysis` path.
4. Only after scientific parity and bounded-memory vendor/DIA workflows pass, consider distributing `openms.wasm`/`opendia.wasm` as application resources and replacing the configured native OpenDIA executable. The local host process is still necessary for privileged filesystem access and durable jobs.

No application UI is changed by this experiment.
