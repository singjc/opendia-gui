# OpenDIA local browser guide

**Current build/run instructions:** [BUILD_MODES.md](BUILD_MODES.md). The milestones below are historical; the newest browser protocol is **27**, adding autosaved browser state, no-copy authorised directory selection, nested output folders, and historical Results folder selection to the existing worker features.

# OpenDIA v13.20 — Bruker picker and worker-version verification

This is an **opt-in, same-machine** companion for the existing React/Vite UI. The browser does not run native C++ directly or invoke Tauri. It can stream explicitly selected data to the localhost worker; no files are uploaded to a public server. A localhost Node.js service invokes the **existing OpenDIA executable** with the **same `buildArgs` function** used by the desktop UI. OpenMS remains authoritative for processing, calibration, scoring and inference.

**This is not a hosted, authenticated, multi-user service. Never put it behind a reverse proxy, ngrok, SSH public port forward or internet listener.** The service binds only to `127.0.0.1`, validates `Host`/`Origin`, uses a randomly generated, HttpOnly SameSite=Strict same-origin session cookie, restricts inputs to a configured directory, enforces one active job, uses `spawn` with `shell:false`, and accepts bounded advanced CLI options validated by the shared OpenDIA argument builder. GUI-managed options cannot be overridden. The session cookie is issued when the worker serves its own React page: users never paste or see a token. It is not accessible to JavaScript. Header-based token auth remains available for existing local clients and test tooling. This does not make the worker safe to expose outside loopback.

## Setup (same Linux workstation as the OpenDIA binary and datasets)

```bash
cd /home/sing/Documents/github/opendia-gui

# Node 22+ is required for type-stripped reuse of src/command.ts.
nvm use 22
node --version

npm ci
npm test

# Point to YOUR confirmed OpenDIA binary, raw-dataset root, and writable job root.
ENGINE=/absolute/path/to/OpenDIA
DATA_ROOT=/absolute/path/to/datasets
OUTPUT_ROOT="$HOME/opendia-browser-jobs"

# The output directory must be distinct from / outside the data root.
# The worker serves the existing Vite build, not the Vite development server.
npm run web:local -- \
  --engine "$ENGINE" \
  --data-root "$DATA_ROOT" \
  --output-root "$OUTPUT_ROOT"
```

The single command builds the existing React UI and serves it alongside the native worker at **one URL**, normally `http://127.0.0.1:8765/`. Open **that URL** on this computer. The local session connects automatically using a protected HttpOnly cookie; **there is no token field and no second Vite port**. `npm run dev` (`127.0.0.1:1420`) remains the standalone frontend development server used by Tauri, and does not launch the native engine. Use **Add files** to choose `.mzML`/`.mzXML`/`.sqMass`, supported `.raw`, or a `.d.zip` Bruker archive. The worker uses Python 3 standard-library `zipfile` to validate and extract `.d.zip` into a private `.d` directory before invoking OpenDIA. Use **Add .d folder** to select a complete Bruker dataset (in the directory chooser, select the `.d` directory itself using the Select/Upload folder action rather than opening each file), and **Browse** beside the reference to choose a FASTA/PQP or another directly supported library. A visible upload progress indicator tracks the local transfer. **Add path** and typed reference paths remain available for pre-existing worker-readable files, avoiding duplicate multi-gigabyte uploads. Choose scientific parameters and run the analysis.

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

In a normal Chromium or Firefox browser, verify: same-origin automatic connection works and a request with no cookie or token fails; a file outside the data root is rejected; a small **real** OpenDIA analysis runs to completion; output artifacts and log contents match the native CLI; a second simultaneous launch fails; cancellation works; and the existing Tauri desktop app remains unchanged. The mock native-engine integration test is **not** a substitute for this real-science acceptance check.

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

- Every upload starts only when the user clicks a native browser file/folder picker. The worker session cookie is HttpOnly, same-origin and session-scoped; uploaded data stays under the worker's configured `OUTPUT_ROOT` on the same computer.
- Browser-selected files do **not** give the worker their original filesystem paths. The staged copies are private job inputs. They may use significant extra disk space.
- `.d.zip` is supported by browser upload and extracted on the worker using Python 3. `.mzML.gz`, `.fa` and `.fas` remain unsupported by this browser upload path.
- The worker is **not** an internet-facing HTTP upload API. Do not remove its `127.0.0.1`, Host/Origin, cross-site blocking or session authentication checks.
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


## v13.22.8 — One URL, automatic authenticated browser session (2026-10-13)

- **Entry point:** `npm run web:local -- --engine <OpenDIA> --data-root <datasets> --output-root <jobs>` builds React then starts the existing native companion at `http://127.0.0.1:8765/`. There is **no reason to start `npm run dev`** for normal local browser analyses. Tauri keeps its own existing Vite development server on 1420.
- **Authentication:** a random secret stays inside the worker. On a same-host GET of `/`, the worker issues `opendia_session` as an `HttpOnly; SameSite=Strict` session cookie. The browser sends it automatically with same-origin worker API calls. A missing cookie or wrong Origin/Host is still rejected. Cross-site requests are blocked, and the listener stays loopback-only. This is *zero manual token entry*, not an unauthenticated native execution service.
- **Frontend:** React calls `/api/local/status` automatically, enables the same browser file selectors, advanced options and Run button once the native worker is authenticated, and passes `workerConnected` rather than relying on a visible token to expose completed TSV and matrix artifacts. On a Vite-only preview the worker is unavailable and the native Run button remains disabled, with a clear instruction to open the integrated port.
- **Protocol:** bumped to 22. Stop any old listener on 8765 before starting this version. Restart changes the private session secret, so refresh the browser page.
- **Not WASM:** complete OpenDIA still executes through the native C++ worker, and the research-only WASM extraction functions remain separate and do not provide a full mzML/Bruker pipeline. No GitHub deployment and no multi-user server are implied.
- **Validation:** targeted Node 22 integration and source-level tests passed in the packaging environment. Full local npm/Vite build, the actual cookie-bearing browser session, and real Bruker analysis remain workstation acceptance checks. Avoid claiming full web-WASM execution from this change.


## v13.25 — Browser input, state and Results parity (2026-10-14)

- **Auto-save**: Analysis settings are saved to this browser's local storage on change, including settings loaded from TXT/TSV/JSON input manifests. Temporary `/.browser-uploads/` paths are deliberately excluded: worker staging is deleted on normal shutdown and cannot be treated as durable data. **Load state** accepts a JSON profile in browser mode; **Save state** downloads it. Existing worker job state and Results can be restored after a page reload while that worker is still running.
- **No-copy inputs**: the new **Choose existing** and **Browse existing** controls list paths that the authenticated local worker can actually read beneath `--data-root`. `.d` directories and supported direct raw files can be passed to OpenDIA by reference. **Upload files** remains an *explicit copying alternative* when selected files are outside that root. Normal browser File objects cannot disclose the original absolute path.
- **Output picker**: the dropdown has been replaced by a themed folder browser. It allows nested existing folders and a typed relative/absolute path *within* the explicitly configured `--output-root`. OpenDIA still creates a unique job directory. For any other writable disk/directory, choose that directory as the worker's `--output-root` on startup. Unrestricted writes to arbitrary system paths are not enabled through a same-origin browser session.
- **Results folder**: browser Results now offers **Open output folder**, using the same authorised local worker folder browser to select an earlier existing analysis under `--output-root` without copying the entire folder. The worker validates the folder, verifies recognised artifacts, then enables its existing native OSW/OSWPQ and XIC/XIM readers against that folder. Manual standalone TSV and matrix import also remain available; synthetic example loading is removed from the public browser Results UI.
- **Common scientific controls**: `-TargetedDataExtraction:readOptions cacheWorkingInMemory`, `-Export:results:max_rs_peakgroup_qvalue`, `-Export:results:max_global_peptide_qvalue`, `-Export:results:max_global_protein_qvalue` are optional GUI controls. Blank remains the installed native OpenDIA default; entered q-value thresholds must be in `[0,1]`. They are passed through the shared native CLI argument builder.
- **Live Help**: opens with standard help loaded automatically. **All options** is still on demand. **Insert default** copies a flag and *only the documented live default* into Advanced parameters; GUI-managed flags continue to be rejected.
- **Protocol 25**: restart the local service after applying the overlay. The loopback listener, HttpOnly cookie, Origin/Host enforcement and no-shell execution are preserved.

### Local launch

```bash
cd /home/sing/Documents/github/opendia-gui
npm run web:local -- \
  --engine /home/sing/Documents/github/openms-build/bin/OpenDIA \
  --data-root /home/sing/Documents/datasets \
  --output-root "$HOME/opendia-browser-jobs"
```

Open `http://127.0.0.1:8765/`. Only the integrated worker (not `npm run dev` on port 1420) can run the native engine. **Do not expose this worker to a public network or host it on GitHub Pages.** GitHub Pages can host static HTML/JS assets, but not the native worker and Rust/C++ scientific services. A future pure-browser WASM pipeline would need to port the *complete* processing workflow, not just the extraction pilot. A remote Pages origin cannot safely use the current same-origin, loopback-only cookie worker as-is.

### Verification boundary

The v13.25 reconstructed JavaScript suite and HTTP mock-engine tests passed in the authoring container. Frontend TS/TSX syntax parsing passed. Full Vite 6.4.4 compilation, Linux Firefox/Chromium interaction and real OpenDIA results remain to be confirmed on the user's workstation. The source is reconstructed from the 2026-10-10 archive and successive v13.0–v13.24 overlays, not from a fresh local Git checkout.

## v13.26 browser parity fixes (2026-10-14)

Worker protocol is now 26. Restart the worker rather than connecting a newer browser bundle to the older service.

- The browser scientific Assistant now reaches the authenticated same-origin Ollama transport. The previous desktop-only `send()` guard prevented delivery despite successful model discovery. A cloud option is supported **only** at the official `https://api.openai.com/v1/chat/completions` endpoint with an explicitly entered, session-only API key. Messages and approved context are sent to OpenAI when cloud is selected; the key is not persisted, and arbitrary URLs remain unavailable from browser mode. Avoid `http://` for cloud credentials.
- Native Rust science queries are processed with up to two readers simultaneously and a bounded queue (24 waiting requests; 60-second queue timeout). Previously Results/History or XIC/XIM could receive an immediate 429 after two parallel queries. Reader and response size/time limits remain.
- Worker Results discovery traverses up to three nested output levels, skips symbolic links and hidden staging paths, and retains relative artifact names to distinguish duplicate basenames. It still reads only the selected completed job, with a 128 MiB per TSV read limit. If no `.results.tsv` exists, the scored OSW/OSWPQ view cannot synthesize one.
- Explicit manual Results TSV import is preserved when auto-discovery reruns for the same output root. Identical measured rows within the actual TSV are never silently removed as 'duplicates'. Check the original file and identities to diagnose those.
- XIM panels are omitted when the returned trace dataset is empty, including Thermo XIC-only analyses that contain an empty `.xim` file. XIC remains visible. The navigation sidebar stays on screen on desktop-width layouts; the Run analysis panel wraps long status notices instead of letting buttons overlap them.
- A standard browser `input type=file` intentionally does not expose original local absolute paths. The existing worker-side **Choose existing** picker remains the no-copy option. A native OS chooser for approved paths would require a separately authorised local desktop service interaction and has **not** been added here.
- This is a focused application repair, **not** a full native/Web parity guarantee. Browser pop-out windows, provider-neutral cloud endpoints, remote-hosted Pages execution, or native file-dialog equivalence are separate work.

Build/validate: `npm test && npm run build && node scripts/check-web-dist.mjs && node scripts/smoke-web-preview.mjs`; restart the local worker with `npm run web:local -- --engine <absolute OpenDIA> --data-root <approved input root> --output-root <approved output root>`. For scored Results, build the existing Rust CLI `cargo build --release --manifest-path src-tauri/Cargo.toml --bin opendia-science`. Run one real Thermo XIC-only test and one Results/history test with 3+ simultaneous Rust reads. Protect cloud API credentials and do not use GitHub Pages to host the native worker.


## v13.27 — Manifest, large Results, history selection, logs and one-XIC layout (2026-10-14)

- **Use the integrated service:** `npm run web:local -- --engine /absolute/path/to/OpenDIA --data-root /absolute/path/to/data --output-root /absolute/path/to/outputs`; open `http://127.0.0.1:8765/` (no manually entered token or separate Vite server). Protocol **27** requires restarting the local worker and hard-refreshing the browser.
- **Manifest:** JSON may be a string array or `{ "rawFiles": ["a.mzML"] }`; TSV requires a named `path`, `file_path` or `filename` column; TXT is one path per line. Absolute paths must resolve inside the authorised worker data root, or relative paths are resolved against that root (not the user's browser download directory). The browser worker accepts up to **64 raw paths** per run; an unsupported structure, empty manifest or over-limit manifest now receives a specific error. A file list with metadata columns and no path field is not a valid raw manifest. Never disable the path validation to accept one.
- **Large filtered Results:** a real 227.6 MB `OpenDIA.results.tsv` exceeded the previous 128 MiB discovery limit. The worker now bounds individual TSV discovery at **1 GiB** and still streams artifact bytes, rather than silently treating those files as absent. Browser TSV parsing of multi-hundred-MB files can still require considerable RAM and needs a real-workstation test; a paged/indexed TSV reader is a future performance milestone.
- **Results from History:** the selected historical folder is activated on the worker, so the existing Rust readers and the React Results view agree on the same authorised output. The app publishes automatic completion only once per job, rather than overwriting History selection every 1.2 seconds; explicit History/Explore selection refreshes stale tables, score QC and filters without deduplicating scientific feature rows.
- **Clear view:** a server-side monotonic message count and browser cursor suppress already-seen lines while allowing later job messages to appear. The original `opendia.log` remains on disk. Clear view never deletes a log file.
- **XIC without XIM:** the sole chromatogram now expands to show its shared legend without requiring a scroll inside a fixed-height dock. Wider left SVG margin separates the intensity axis title from long tick labels. The existing actual-trace gate still hides empty XIM artifacts.
- **Native-style chooser roadmap:** an ordinary browser file input cannot return the user-visible absolute path or grant arbitrary filesystem permissions to Node. For a closer desktop experience, implement an optional **user-triggered OS file chooser in the installed localhost worker**, via platform-specific file-dialog/desktop-portal APIs, returning only real paths under allowed data/output roots with explicit user action. Retain worker-side no-copy browsing as a cross-platform fallback; a static GitHub Pages deployment cannot invoke a local chooser or local OpenDIA executable without installed native support.
- Test first: Node 22 `npm test`, `npm run build`, `node scripts/check-web-dist.mjs`, `node scripts/smoke-web-preview.mjs`. Verify with an actual native Thermo `OpenDIA.results.tsv` >128 MiB, a manifest representative of your dataset, a saved historical output folder, live log Clear during an active run, and XIC-only plots; all full-workstation scientific/UI gates remain required.

## v13.28.1 — Identical Analysis file buttons for Tauri and the localhost browser (2026-10-14)

The Analysis input card uses **three buttons** in both modes: **Upload Files**, **Add .d folder**, and **Load manifest**. The reference input has **Browse existing**; the output directory has **Browse folders**. There are no separate OS, Choose existing, or browser-upload buttons.

- In **Tauri desktop**, Upload Files / Add .d folder / Browse existing / Browse folders continue to use the existing Tauri native dialogs. No desktop file-selection behaviour was changed.
- In the **installed localhost browser worker**, those exact same buttons use the authenticated **native OS dialog bridge** from v13.28, returning canonical, authorised, existing paths **without copying**. The Upload Files label is retained for interface parity; in browser mode it does not upload a second copy. If the OS dialog fails (for example, headless Linux or no dialog helper), the existing authorised worker path browser opens as a fallback; it is no longer a parallel button.
- **Load manifest** keeps its existing desktop/local-browser manifest parsers; the browser reads the small selected TXT/TSV/JSON manifest via its file input. It is distinct from **Load state**.
- **Drag/drop** still provides the existing authenticated worker staging path for files or a complete Bruker `.d` directory when copying is needed. `.d.zip` requires staging and extraction (Python 3); the new no-copy OS picker deliberately rejects a staging-required archive rather than passing it unprepared to OpenDIA.
- Paths remain restricted to approved worker `--data-root` / `--output-root`, with canonicalisation, single-dialog exclusivity, Host/Origin/session-cookie checks and existing fallback. No C++/Rust scoring or worker API/protocol change; worker protocol remains **28**.

**Verification:** source-level regression tests check visible button counts, names and desktop/browser routing; executable mock worker tests still guard native dialog security. Workstation production build, graphical dialog operation in Firefox/Chromium, real `.d` selection and drag/drop of `.d.zip` still require acceptance. These changes do not loosen filesystem authorization.

## v13.28 — Save/load state and opt-in native OS picker (2026-10-14)

- **Profile versus manifest:** `Save state` downloads `opendia-analysis.json`, containing the complete analysis configuration and the selected paths at the time of saving; `Load state` is the control for that file. `Load manifest` is **not** a profile importer: it requires `.txt` one path per line, a `.tsv` with a named path column, or a `.json` array/`rawFiles` string array. It now explicitly identifies and rejects an analysis-state JSON with a suggestion to use **Load state**.
- **Ephemeral uploads:** downloaded profiles retain selected `/.browser-uploads/` paths so loading while the same worker is still running can reattach them. These are **not persistent data**; the worker deletes staging after shutdown. On import, the worker revalidates all raw/reference paths and drops unavailable or unauthorized ones with an explicit count. **Draft autosave** still excludes transient paths. Files saved before v13.28 with `rawFiles:[]` cannot recover their original inputs; reselect them via no-copy browser/OS picker or upload.
- **Native OS dialog:** browser Analysis now has explicit **OS picker (no copy)** for existing raw DIA files, **OS .d folder** for a complete Bruker `.d`, plus small **OS** buttons for reference and output folders. This asks the *already-installed localhost worker* to launch an actual user-facing system dialog; it does **not** copy selected files. The existing worker path browser remains the fallback. The UI offers OS selection only when connected to the same-origin localhost worker, not on static GitHub Pages / Vite preview.
- **Security:** each POST requires the HttpOnly session cookie, expected Origin and loopback Host; only fixed dialog kinds are accepted. The worker launches trusted fixed platform commands with argument arrays (no shell/HTML-provided scripts/executable), permits only one active dialog, and canonicalizes chosen files against `--data-root` plus session-registered uploads. Output folders must be existing directories inside `--output-root`. Symlink escapes and unsupported direct formats fail closed. No arbitrary filesystem read/write endpoint, scientific-code change, or new cloud access is provided. On headless hosts, the native chooser may be unavailable; use **Choose existing** / **Browse existing**.
- **Platform dialog dependencies:** on graphical Linux, `zenity` is tried first, with `kdialog` as fallback; install one if absent. On macOS, use the system `osascript` chooser; on Windows, a fixed local PowerShell/Windows Forms chooser. **Cross-platform visual/runtime acceptance is pending**: tests use injected dialog results without actually showing macOS/Windows/GTK windows.
- **Protocol 28**: stop the old integrated worker, rerun `npm run web:local -- --engine ... --data-root ... --output-root ...`, and hard-refresh `http://127.0.0.1:8765/`. A newer frontend correctly rejects an older worker.
- **Tests:** focused mock worker/path-auth tests and Node JS/TS-stripping suite (99/99) pass in the authoring sandbox. Exact workstation `npm test`/Vite build, Tauri and real picker popup, saved-state inputs and actual large TSV/History/XIC flow remain acceptance gates. No claim that uploads persist beyond worker shutdown.

## v13.29 — Persistent localhost history and large scored sources

The **History** tab in localhost browser mode is now backed by the local worker, not
React's current page session. The worker stores a private, atomic history registry at
`<output-root>/.opendia-job-history-v1.json` and reads it when restarted. It can also
recover older UUID-named job directories under the configured output root when they
contain a worker log or recognised scored/TSV outputs. Their completion status is
**unverified** unless a persisted worker exit status is available. Opening the site
again while the same worker is running continues to show its active job; the browser
is not the process owner.

**Remove** deletes only the history registry entry after explicit confirmation; it
never deletes raw input data, analysis output folders, TSVs, OSW/OSWPQ files, or logs.
A tombstone prevents removed legacy jobs from reappearing after restarting the
worker. Active jobs cannot be removed. **Log** reads at most the last 64 KiB of
`opendia.log` from a canonical, worker-authorised output directory. All history APIs
require the same localhost session cookie; mutation additionally checks same Origin.
Desktop Tauri still has session-only History until a native persistence milestone.

The worker serialises native science-reader operations to avoid running competing
large Parquet decompressions simultaneously. Read-only score QC and scored-feature
index queries have a 10-minute native subprocess budget rather than a blanket
120-second limit; a timeout or nonzero exit is reported separately. This does not
make a cold multi-run index build faster and is not a performance benchmark. When
an existing valid v4 scored SQLite index is available, native score QC now reads
its sorted score data to derive the **same 0.5% and 99.5% display bounds and exact
60-bin histogram** without re-extracting the OSWPQ or materialising its scores
in a second in-memory vector. Stored feature q-values remain authoritative and
are not recomputed by the GUI. Score histogram failures no longer hide the scored
source/independent stored-q explorer. Use the actual multi-run OSWPQ on the
workstation to benchmark first versus warm indexed latency and peak RSS. The
native Rust implementation/test must compile with `cargo test` before acceptance.

The Analysis selected RAW-file list is capped to 290px with keyboard scrolling,
shows the file count, and offers **Remove all**; it still preserves full paths
and selection/remove-per-file behavior. The exported Results filename column
shows a basename, retaining the full path in the table cell tooltip, filtering,
run selection, feature identity and linked traces. The same desktop/browser
file-picker button set from v13.28.1 is unchanged.

**Protocol:** 29. Always restart the worker, then hard-refresh the browser after
applying v13.29. Historical v13.28/28.1 protocol 28 frontend/worker pairs will
fail the compatibility check intentionally.


## v13.30 — Horizontal DIA input strip and two distinct History cleanup actions

- The Analysis input picker and settings cards have matching heights on wide screens. Selected DIA inputs are displayed in a **full-width horizontal, keyboard-scrollable file strip below both cards**, not inside the input card. Each file remains removable, `Remove all` is unchanged, and full original paths remain in the underlying analysis settings and tooltips. Touchpads and touchscreens may scroll sideways; the strip has a visible horizontal scrollbar.
- **Remove from History** still only removes the indexed History record: all result files, intermediates and logs remain on disk, and the entry stays hidden on future worker restarts.
- **Delete files…** is a new and **irreversible** operation for the localhost worker only. The red confirmation dialog identifies the absolute output folder, warns that *all contents* including OSW/OSWPQ, TSV and logs will be lost, and requires typing the exact word `DELETE` before enabling the final action. This does not use the OS trash/recycle bin. Desktop/Tauri History has not yet acquired persistent or destructive deletion functions.
- The server does **not** accept a deletion filesystem path from the browser. It resolves the selected UUID History ID from the existing private worker registry, independently verifies that the target is a canonical UUID-named directory under `--output-root`, refuses a running/preparing job, refuses deletion while a native science reader is actively working on the selected directory, and uses Node's filesystem API without shell commands. Every request still requires the localhost session cookie and same-origin checks. Original RAW and reference files are outside this root by worker design and are never targeted by this endpoint.
- Only click Delete files after checking the exact directory in the dialog. The whole run directory is removed even if you have manually added unrelated files to it. Symlinks nested in a run are unlinked rather than followed. If permission errors or interrupted cleanup leave files behind, inspect the directory on disk and retry or finish manually; never assume a failed deletion was fully rolled back.
- Worker protocol moves from **29 to 30**; stop the old worker and restart the integrated worker process, then refresh the page. Regression tests include live mock OpenDIA runs, active-run deletion rejection, denial of cross-origin/unauthenticated requests, typed confirmation, and retention of source files even when the job directory contains a symlink pointing at them. No C++ or Rust scientific reader implementation changed in this milestone.


### Selected RAW input review (v13.30.2)

The Analysis page displays selected inputs in a **scrollable table beneath** Input data and Analysis settings. Its bounded height, sticky header, row number, filename, containing folder, input-handling label and per-file Remove control accommodate larger batches without stretching either configuration card. The full selected path is retained for OpenDIA and available in the filename tooltip; `Remove all` is disabled during execution. Narrow screens may scroll **inside the table** horizontally to inspect the columns, without forcing the overall page sideways. This presentation change does not stage/copy files, change picker behaviour or change engine arguments.

## v13.31 — Large Results TSV and saved traces

In the integrated localhost browser worker (Node.js 22), completed `*.results.tsv` exports are **indexed from a streamed file read** into a private SQLite projection at `<output-root>/.opendia-results-index/`. The React Results explorer requests summary aggregates and bounded visible pages through authenticated `/api/local/results/index` (GET) and `/api/local/results/page` (POST). Search, stored-q-value filtering, run filtering, table column filters and sorts apply across the full indexed TSV, not just the first 150,000 exported records. The source TSV remains unchanged, and full decimal feature/precursor IDs remain strings. The cache validates source path/inode/size/mtime and rebuilds if the source changes. The cache may occupy several times the TSV's on-disk size; allow free disk space and do not treat it as a source artifact. Node 22's `node:sqlite` API is experimental; validate on every supported installation platform.

Source-wide counts are calculated from the index without sending individual feature records to the browser. Only current table windows (maximum 200 per response) leave the local worker. Row size and response bounds remain safety controls, **not** whole-file limits. Browser manual `File` TSV import, desktop Tauri's direct Results reader, and matrix TSV remain on their previous parser pathways; they do not yet benefit from this indexing. Do not claim full desktop or manual import parity before implementing and measuring those paths.

The Rust XIC/XIM reader remains the scientific source for saved OpenMS traces. It now walks source Parquet row groups without a whole-file 25-million-row rejection, skips groups only when exact precursor/feature-ID statistics exclude the requested identity, and consumes each selected projected row once. Individual decoded trace arrays and returned chart samples still have bounded memory/display budgets; the displayed 1,800 points per trace are a visualization and not a replacement for raw full-resolution files. For particularly large individual chromatograms, benchmark exact native decoding and consider a bounded/chunked decode API rather than removing memory safeguards.

Protocol **31** requires stopping the previous integrated worker, rebuilding (`npm run build`), restarting `npm run web:local`, and refreshing the browser. Test source-wide summary parity, filters across early and late TSV records, multiple runs, feature/precursor IDs beyond 2^53, exact matched XIC/XIM and scientific source provenance on the actual OpenDIA OSWPQ/TSV/XIC/XIM set before release. The SQLite index is local-derived cache, not another DIA scoring/FDR engine.

### v13.32 — Results browsing and trace PNG exports

Results TSV indexing continues to be source-wide and disk-backed. The localhost
worker now groups histogram-bin counts in SQL instead of issuing one scan per
bin, and reuses immutable summaries and matching filtered-row counts while the
same SQLite index remains in place. The cache keys include the index inode and
modification timestamp, so atomic index rebuilds invalidate cached counts.
First-time indexing still reads the source TSV once; a source change still
requires a rebuild, and large OSW/OSWPQ archives have their own native scoring
index and should be benchmarked separately.

The SVG-to-PNG rasterisation path loads a generated `blob:` image; the localhost
worker and Tauri WebView CSP permit `blob:` **only in `img-src`**, not scripts.
Both scored and exported feature tables pin their column labels above the
filters while vertically scrolling, with ordinary horizontal table scrolling.

## v13.33 — Smooth virtual feature-table scrolling

The scored rank-1 and worker-indexed exported TSV tables keep a fetched row window visible while a neighbouring window is prefetched. Requests start before the visible viewport reaches the end of the cached window. Dragging directly to an uncached position shows a temporary labelled loading placeholder instead of an empty white table; source rows are never fabricated and stale sort/filter windows are never displayed. Requests remain bounded (200 scored rows, 96 TSV rows), and sticky column labels and column filters stay in place. This changes only GUI paging; underlying OpenMS scoring and XIC/XIM readers are unchanged.

### Multi-run XIC comparison (v13.34A)

In Results, select a scored or exported precursor and open **Selected feature · chromatograms & mobilograms**. If the current analysis output contains multiple distinct `.xic` run files, choose **Compare runs**. The grid reads the *same precursor* in each selected run using the existing native Parquet/Numpress reader, with two requests scheduled at a time and a common measured RT zoom/pan range. The checkboxes choose which saved XIC files to inspect; each panel reports absent/ambiguous/unmatched traces instead of inferring a peak. Colours label fragment ions consistently across panels, while Y axes are independently scaled absolute intensities (not normalized). The selected run's scored feature boundaries can be shown only for that selected feature; no boundary/feature ID is borrowed for another run. XIMs remain in Single run mode. SVG and PNG export filenames for comparison include the run key.

The run list comes from saved XIC artifacts in the selected output directory, *not* a pooled library or independently proven cross-run identification list. Filename-stem matching produces candidates; Rust separately checks exact SOURCE_FILE/RUN_ID and precursor identity in each Parquet file. Runs with different saved precursor IDs, or without a matching identity, display a no-match status. Multi-run q-value or aligned-retention-time inference is not performed. The protocol is unchanged (31); rebuild the frontend and, because v13.34A extends the Rust reader IPC to carry exact 64-bit precursor IDs as text, rebuild `opendia-science` and desktop Rust binaries before testing.

### Multi-run XIC scored peak boundaries (v13.34B)

The Results multi-run XIC grid can draw a *different stored feature RT interval per run*
when an OSW/OSWPQ scoring source is selected. The GUI requests a bounded exact
precursor-ID window from the existing source-keyed scored index and matches
scored rows to saved XIC runs by canonical run basename. Only one unambiguous
rank-1 feature with finite, ordered stored RT limits enables shading. The
selected run retains its selected feature identity and boundaries. Other runs
without a trustworthy match still display their measured XIC, with the reason
why their scored region is unavailable. If more than 200 candidates belong to
the same precursor, the incomplete candidate page is not used to infer peak
boundaries. No new scoring or chromatogram extraction is performed. A separate
scored workflow per run or a missing indexed precursor ID can leave some runs
unshaded; consolidate the scoring source or implement an explicitly scoped
multi-source lookup only if needed.

### v13.34C — Overlay, intensity display and larger multi-run cohorts

In **Compare runs**, choose **Small multiples** (measured XICs with their own
per-run scored peak boundaries) or **Overlay** (one selected fragment ion over
chosen acquisition runs). The overlay draws each measured source trace as-is,
colours it by run, and retains multiple source rows with the same ion label;
these rows are not summed or averaged. Per-run peak-boundary shading remains in
small multiples because an overlay does not have one common scored feature.

**Absolute intensity** (default) preserves native stored intensities.
**Relative intensity (%)** is display-only: each small-multiple plot is scaled
to the maximum measured ion intensity in that run; in Overlay, only the
selected fragment's measured traces set each run's 100% reference. Neither
mode modifies saved arrays, identification scores, normalization results,
retention times, or the OpenDIA engine.

When **more than ten runs are selected**, the GUI shows ten run panels per page
in a vertically scrollable stack, and the run chooser becomes a searchable
collapsible list. The run count is not capped; only the visible page's XICs are
requested, and page changes free the previously mounted plots. Runs absent
from the current output directory cannot be fetched automatically. The native
science worker allows **two `read_linked_traces` processes concurrently** but
continues running expensive scoring/index queries exclusively and keeps its
existing FIFO queue, timeout, memory, output-size and path authorization rules.
The selected-run XIM remains a Single run feature.
