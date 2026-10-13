# OpenDIA v13.20 — Bruker picker and worker-version verification

This is an **opt-in, same-machine** companion for the existing React/Vite UI. The browser does not run native C++ directly or invoke Tauri. It can stream explicitly selected data to the localhost worker; no files are uploaded to a public server. A localhost Node.js service invokes the **existing OpenDIA executable** with the **same `buildArgs` function** used by the desktop UI. OpenMS remains authoritative for processing, calibration, scoring and inference.

**This is not a hosted, authenticated, multi-user service. Never put it behind a reverse proxy, ngrok, SSH public port forward or internet listener.** The service binds only to `127.0.0.1`, validates `Host`/`Origin`, requires a randomly generated session token, restricts inputs to a configured directory, enforces one active job, uses `spawn` with `shell:false`, and accepts bounded advanced CLI options validated by the shared OpenDIA argument builder. GUI-managed options cannot be overridden. The session token is entered only on the **same-origin loopback webpage** and is not saved in browser storage.

## Setup (same Linux workstation as the OpenDIA binary and datasets)

```bash
cd /home/sing/Documents/github/opendia-gui

# Node 22+ is required for type-stripped reuse of src/command.ts.
nvm use 22
node --version

npm ci
npm test
npm run build

# Point to YOUR confirmed OpenDIA binary, raw-dataset root, and writable job root.
ENGINE=/absolute/path/to/OpenDIA
DATA_ROOT=/absolute/path/to/datasets
OUTPUT_ROOT="$HOME/opendia-browser-jobs"

# The output directory must be distinct from / outside the data root.
# The worker serves the existing Vite build, not the Vite development server.
node --experimental-strip-types scripts/start-web-analysis.mjs \
  --engine "$ENGINE" \
  --data-root "$DATA_ROOT" \
  --output-root "$OUTPUT_ROOT"
```

The terminal prints the URL `http://127.0.0.1:8765/` and a new 48-character token. Open **that URL** in the same machine's browser (not the `npm run dev` port, not a hosted preview). Navigate to **Analysis**, paste the token, and press **Connect worker**. Use **Add files** to choose `.mzML`/`.mzXML`/`.sqMass`, supported `.raw`, or a `.d.zip` Bruker archive. The worker uses Python 3 standard-library `zipfile` to validate and extract `.d.zip` into a private `.d` directory before invoking OpenDIA. Use **Add .d folder** to select a complete Bruker dataset (in the directory chooser, select the `.d` directory itself using the Select/Upload folder action rather than opening each file), and **Browse** beside the reference to choose a FASTA/PQP or another directly supported library. A visible upload progress indicator tracks the local transfer. **Add path** and typed reference paths remain available for pre-existing worker-readable files, avoiding duplicate multi-gigabyte uploads. Choose scientific parameters and run the analysis.

Direct formats and `.d.zip` archives are supported. `.mzML.gz`, `.fa` and `.fas` still require staging and remain unsupported by the browser worker. ZIP extraction requires Python 3 to be installed on the worker machine (set `OPENDIA_PYTHON` to a Python 3 executable if needed) and adds a temporary uncompressed disk copy. ZIP paths, symlinks, entry count, per-file and uncompressed total size are checked before and during extraction; archives containing multiple inconsistent `.d` roots are rejected. Bruker `.d` and Thermo `.raw` additionally require suitable native OpenDIA reader support. The backend verifies that every resolved input path is either inside the configured data root or is an explicitly completed session upload. Browser uploads stream in bounded chunks to a private staging directory under `OUTPUT_ROOT/.browser-uploads/<session-id>`; they **copy data to disk on the same machine** (even though HTTP uses localhost). Each file is limited to 32 GiB, each session to 96 GiB of uploaded bytes, and a `.d` directory or `.d.zip` to 10,000 files. Extracted ZIP contents have a separate 96 GiB limit, so free disk space must accommodate both the compressed archive and extracted directory. Files are removed on a graceful Ctrl+C shutdown; after a crash, old staging directories may require manual inspection and deletion. Uploaded inputs are not served as static files. Uploading a `.d` folder uses the browser directory picker; Chromium can use `showDirectoryPicker`. Firefox uses `webkitdirectory`—single-click the `.d` folder then use the native dialog’s Upload / Select Folder action—or **drag the `.d` folder from the file manager into the Raw data box**. `Add files` supports `.d.zip` on a current worker.

The worker chooses the executable and creates a unique output directory under `OUTPUT_ROOT` for every analysis. Its terminal remains open during the run. The GUI polls log/status, allows cancellation and can open a completed `.results.tsv` when **exactly one** such file is present directly in the job output directory and it is at most 128 MiB. Other artifacts can be opened from the Results tab using its existing local TSV import, or inspected on the worker's filesystem. Logs also remain at `<output-root>/<job-id>/opendia.log`. This worker does not currently index OSW/OSWPQ or serve XIC/XIM traces.

## Local verification and acceptance

```bash
node --experimental-strip-types --test tests/webAnalysisServer.test.mjs
npm test
npm run build
node scripts/check-web-dist.mjs
node scripts/smoke-web-preview.mjs
```

In a normal Chromium or Firefox browser, verify: connection fails for an incorrect token; a file outside the data root is rejected; a small **real** OpenDIA analysis runs to completion; output artifacts and log contents match the native CLI; a second simultaneous launch fails; cancellation works; and the existing Tauri desktop app remains unchanged. The mock native-engine integration test is **not** a substitute for this real-science acceptance check.

## Security and future deployment constraints

- **Do not use this for publicly hosted browser execution**: it has no user accounts, TLS, isolation between users, multi-user job quotas, remotely authenticated uploads, or persistent multi-user job store.
- Browser requests may include selected data bytes, local file paths and OpenDIA log contents. These remain on the same host in localhost mode; do not expose private worker URLs or tokens.
- The server accepts advanced OpenDIA arguments only for explicitly connected localhost users; it limits their size/number and rejects GUI-managed flags (`-in`, `-tr`, `-out_dir`, `-ini`, `-threads`, etc.). They are passed as an argument array to OpenDIA with no shell. Other valid OpenDIA options can alter scientific processing or write additional files: treat the worker as trusted single-user software, **not a public execution service**. Data-root input paths and job output roots remain server-controlled.
- A browser on a different computer cannot use the worker without a separately designed, authenticated upload/storage system. Do **not** defeat loopback restrictions or proxy the service as a workaround.
- Large output results, native OSW/OSWPQ queries, result download selection, multi-user authentication, staging compressed formats, resumable uploads, reproducible scientific test fixtures and remote compute remain future milestones.
- The pre-existing GitHub Pages workflow is **not being deployed**. This milestone requires **no** GitHub remote or release approval.

## Known verification state

Development sandbox: mock-engine localhost HTTP execution, authorization, path restrictions, result streaming and cancellation have been exercised. JavaScript source-level tests passed. Full workstation TypeScript/Vite build, frontend browser interaction against the real localhost worker and native scientific outputs require separate validation.


## Browser input limitations and privacy

- Every upload starts only when the user clicks a native browser file/folder picker. Worker token stays in session memory; uploaded data stays under the worker's configured `OUTPUT_ROOT` on the same computer.
- Browser-selected files do **not** give the worker their original filesystem paths. The staged copies are private job inputs. They may use significant extra disk space.
- `.d.zip` is supported by browser upload and extracted on the worker using Python 3. `.mzML.gz`, `.fa` and `.fas` remain unsupported by this browser upload path.
- The worker is **not** an internet-facing HTTP upload API. Do not remove its `127.0.0.1`, Host/Origin or session-token restrictions.
- Uploaded `.d` directory structure is recreated from browser-provided relative paths after rejecting traversal and incomplete selections. Browser directory picker availability varies.

## v13.16.1 — Advanced parameter editing in browser mode

The **Advanced parameters** textarea is editable in both Tauri desktop and local worker browser modes. Browser commands are validated with the existing `splitArgs`/`validateAdvanced` and `buildArgs` functions, including protected GUI-managed options. The local worker allows up to **4096 characters**, **128 advanced tokens**, and **192 total command tokens**. OpenDIA receives these as discrete arguments (`spawn` with `shell:false`), never a shell command. The command preview uses actual connected-worker executable information, but its output path includes `<job-id>` as a placeholder; a unique output directory is assigned on launch. A missing or malformed advanced option is reported as a validation error rather than an internal server failure. Test the actual selected flags against `OpenDIA --helphelp` because support depends on the installed native build. No browser-hosted/public API has been enabled.


## v13.18 — Run button readiness and upload identification

The Run analysis button stays disabled until the localhost worker is connected, uploads are finished, at least one raw DIA input appears under **Raw data**, a FASTA/PQP/reference is supplied, and the command preview validates. The run panel now names the first missing requirement. A successful **reference** upload does not mean that a raw DIA run has been selected. Check for an actual entry under **Selected raw input paths** after **Add files** or **Add .d folder**; errors and upload progress appear in the Analysis view. `Add path` must be clicked after typing a worker-readable raw file path. A worker restarted after Ctrl+C deletes its staged uploads; reconnect with its new token and select/upload inputs again rather than reusing stale staging paths.

If the Run button remains disabled, expand **Command preview** to inspect any argument-validation error; do not bypass validation. Start the worker and leave its terminal running while using the browser. The current worker is localhost-only, not a public deployment.

## v13.20 — Recognising a stale worker and selecting Bruker data

A worker built before v13.17 rejects `.d.zip` with the exact legacy message **"Upload only direct raw files ... use Add .d folder"** even if the browser frontend looks current. The web client now validates the worker protocol version during **Connect worker**, so a stale worker is no longer displayed as compatible. If the browser reports a protocol mismatch:

1. Stop the previous worker in its terminal using Ctrl+C. Verify port `8765` is free (`ss -ltnp '( sport = :8765 )'`); inspect the owning process if it is still occupied.
2. Run `npm run build` from the updated repository checkout.
3. Start the worker again with `node --experimental-strip-types scripts/start-web-analysis.mjs --engine "$ENGINE" --data-root "$DATA_ROOT" --output-root "$OUTPUT_ROOT"` (with verified paths). Open `http://127.0.0.1:8765/`, refresh, and connect using its **new** token.
4. `Add files` accepts `.d.zip`; the worker validates/extracts it and returns an `input.d` path. Do not select a `.d` file from *inside* a directory through Add files.
5. **Add .d folder** opens a dedicated directory chooser in browsers supporting `showDirectoryPicker`; Firefox uses the native directory input with an explicit `webkitdirectory` attribute. If the Linux native dialog keeps navigating into the `.d` folder, **drag the entire `.d` folder onto the Raw data box** instead. The drag/drop importer enumerates all nested members and uses the same worker staging API.

Do not expose the localhost worker to another machine. Browser/OS-specific folder dialog behavior and real vendor data must be accepted on the user's workstation; passing tests against mocked directory handles and a mock native engine does not prove that every Linux file picker or OpenDIA vendor reader works.

## v13.21 — Input storage and browser Results

- In Analysis, selected input paths wrap inside a bounded two-column grid; long staging paths must not squeeze Analysis settings.
- **Browser Add files / Add .d folder and reference Browse both copy data into the localhost worker's session staging directory.** The reference is displayed as a single editable path while raw data is a multi-input list; this visual difference does **not** imply a different transfer mechanism. The browser's security model does not disclose the original absolute path of files chosen in the file picker.
- For **no-copy** input when browser and worker share the same filesystem, type the absolute existing raw path under the configured `--data-root` and press **Add path**; for an existing FASTA/PQP, type its absolute path in the **Proteome database or spectral library** field. Worker validation enforces the data-root boundary. This mode is recommended for large Bruker `.d` datasets already on a local workstation or shared mount. Browser uploads otherwise create a separate copy; `.d.zip` additionally requires extraction space.
- After a completed worker job, the Results tab discovers recognised *directly contained*, size-bounded `*.results.tsv` and peptide/protein matrix TSVs. It uses the **same frontend TSV/matrix readers** as desktop mode. Worker access is same-origin, token-authenticated and limited to the latest completed job; only whitelisted top-level TSVs are served. No raw data, stored workflow file, log, or arbitrary path is accessible through this artifact endpoint.
- Browser Results **still does not implement** the desktop's Rust OSW/OSWPQ scored index, unfiltered rank-1 features, target/decoy FDR curves, saved chromatograms and mobilograms. Those are NOT derived from filtered TSV exports. Full parity requires a read-only authenticated native Rust service adapter around the existing `src-tauri/src/scoring.rs` and `traces.rs` functions (and their bounded-query APIs) rather than a second scoring implementation in JS/Python. A native proof-of-concept and science-validation fixtures should come before exposing that API in the browser.
- Browser/worker protocol is **21**, so restart `scripts/start-web-analysis.mjs` and hard-refresh the browser after applying the update. The existing GUI-only AppImage and Tauri desktop paths remain unchanged.
