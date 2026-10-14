# OpenDIA GUI — build and execution modes (v13.24)

The **same React/Vite frontend** is used by Tauri desktop and the integrated localhost browser service. The OpenMS/OpenDIA C++ engine, Rust scored-result and trace readers, and local Ollama are native programs. Browser mode does **not** mean full OpenDIA has been compiled into WebAssembly.

## Common prerequisites

- Node.js **22** and npm (project `.nvmrc` selects Node 22 via `nvm use`).
- A compatible, executable OpenDIA build. Vendor `.raw` and `.d` support depend on that build and its data-reader dependencies.
- For scored Results and XIC/XIM in localhost browser mode, a Rust toolchain and the optional `opendia-science` binary.
- Optional local Ollama running on the **same machine as the OpenDIA worker** at `127.0.0.1:11434`.
- For desktop: Rust, Tauri 2 system dependencies and a supported WebView runtime.

```bash
cd /home/sing/Documents/github/opendia-gui
nvm use 22
npm ci
npm test
npm run build
node scripts/check-web-dist.mjs
node scripts/smoke-web-preview.mjs
```

## Tauri desktop — full native application

```bash
npm run tauri dev
cargo test --manifest-path src-tauri/Cargo.toml
# Packaged Linux desktop experiment:
bash scripts/build-appimage-poc.sh
```

Desktop invokes Tauri commands directly for filesystem dialogs, process management, scientific readers, parameter help and Ollama/approved cloud AI transport. On Linux, install the packages specified by Tauri 2 prerequisites. An AppImage bundles the GUI, but the full OpenDIA/native dependency distribution must be validated separately on destination machines.

## Local browser — one URL, full native OpenDIA (recommended current web mode)

```bash
cargo build --release --manifest-path src-tauri/Cargo.toml --bin opendia-science

npm run web:local -- \
  --engine /home/sing/Documents/github/openms-build/bin/OpenDIA \
  --data-root /home/sing/Documents/datasets \
  --output-root "$HOME/opendia-browser-jobs"
```

Open **http://127.0.0.1:8765/**. The service builds and serves the same React application and automatically issues an HttpOnly, same-origin session cookie; **no manual token** is needed. `npm run dev` starts only Vite on port 1420 and cannot execute analyses. The localhost worker listens on `127.0.0.1` only. Do not bind it to a public interface, reverse-proxy it, or publish its native commands without a separate security review.

The browser file picker **copies** data to a private upload area. For large RAW/Bruker files already on the same machine, `Add path` instead avoids the duplicate copy; it is restricted to `--data-root`. The FASTA/PQP reference field also accepts an existing file under `--data-root`. `Load manifest` supports bounded TXT/TSV/JSON manifests referring to files **already within** `--data-root`, with relative paths resolved against that root (not against your browser's local manifest folder). Compressed `.d.zip` inputs must be uploaded using Add files, not passed as an unprepared manifest path.

The output directory is restricted to `--output-root` or a **single direct subfolder** within it. In the Analysis UI, enter a safe subfolder name or select an existing one via Browse. Each job still gets a new UUID-named output directory. To use an entirely different disk/mount, stop the worker and restart with a different `--output-root`. Native desktop allows its standard output-directory dialog.

OpenDIA parameter help (`--help` / `--helphelp`) and the **existing Assistant React UI** work through the local worker. In browser mode the Assistant currently supports local Ollama chat and explicit model downloads, not arbitrary HTTPS cloud endpoints or automated UniProt/STRING lookups. Conversations and scientific context remain optional and session-local to the browser; only explicitly authorised context is forwarded to the local Ollama process. Ollama chat results return when complete; token-by-token streaming still belongs to the desktop transport. AI text cannot execute OpenDIA commands or read arbitrary files.

The Rust science bridge is required for stored OSW/OSWPQ scoring and saved XIC/XIM, but export TSV/matrix summaries can be loaded without it. Keep intermediate analysis files when you want to inspect them. All native scientific calculations remain authoritative.

## Frontend-only development preview

```bash
npm run dev
# http://127.0.0.1:1420/
```

This is a read-only static browser preview for development. It cannot run native OpenDIA or invoke localhost Ollama through the worker. Use it for UI development and synthetic example smoke tests, **not** full analysis acceptance.

## Experimental WebAssembly research (not a full workflow)

```bash
source "$HOME/emsdk/emsdk_env.sh"
bash experiments/opendia-wasm-extraction/build_spike.sh \
  /home/sing/Documents/github/OpenMS/src/openms/source/ANALYSIS/OPENSWATH/DIAHelper.cpp
```

This builds a small OpenMS C++ extraction-kernel parity test, **not** an mzML reader, library predictor, complete OpenDIA workflow, or general-purpose search. It is intentionally not exposed as a second user GUI or a second Run analysis button. It is separate from `npm run web:local`.

## Sage-like static website vs same-machine native web service

A public static website can let users select local files, but it cannot run an installed native OpenDIA executable or access unselected filesystem paths. Sage's experimental search uses a WebAssembly-compiled engine running in the user's browser. **OpenDIA does not yet have an equivalent end-to-end WASM engine.** The current one-port local web service does run on the user's own CPU/RAM and keeps their RAW data on that same computer, but users must launch/install the local OpenDIA service. Serving its pages from a remote server would execute OpenDIA on the *server*, not the viewer's machine, unless a separate local agent is installed.

## Testing and release boundaries

```bash
npm test
npm run build
node scripts/check-web-dist.mjs
node scripts/smoke-web-preview.mjs
node --experimental-strip-types --test tests/webLocalControls.test.mjs
cargo test --manifest-path src-tauri/Cargo.toml
```

The browser must be opened from **http://127.0.0.1:8765/** for the authenticated local worker mode. The smoke test on port 4173 intentionally tests the static preview, not native execution. Verify both the Tauri and browser views against the same completed OpenDIA analysis, including stored q-values and trace boundaries. No GitHub publication is required for local testing.
