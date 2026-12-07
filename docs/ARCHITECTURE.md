# How the code is organised

The app is a React frontend with two hosts. The **desktop app** is a [Tauri 2](https://v2.tauri.app)
program: Rust serves the frontend in a system WebView and runs OpenDIA. The **web version** is a
Node.js program (the "local worker") that serves the same frontend at `http://127.0.0.1:8765/`
and does the same work over HTTP. Science (identification, scoring, quantification) is done only
by OpenDIA itself; the app starts it, then reads and plots what it wrote.

```mermaid
flowchart LR
  subgraph UI["React frontend (src/)"]
    A[Analysis] --- R[Results] --- D[Raw data] --- H[History] --- S[Assistant]
  end
  UI -- "Tauri invoke" --> T["Rust host (src-tauri/src)"]
  UI -- "HTTP on 127.0.0.1" --> W["Node local worker (scripts/web-analysis-server.mjs)"]
  T -- "runs" --> E["OpenDIA engine (OpenMS C++)"]
  W -- "runs" --> E
  W -- "runs" --> B["opendia-science (same Rust readers)"]
  E -- "writes" --> O[("results folder: precursors.tsv, matrices, qpx/*.parquet, *.xipm")]
  T -- "reads" --> O
  B -- "reads" --> O
```

## Frontend: `src/`

| Area | Files |
|---|---|
| App shell, navigation, Analysis form, History | `App.tsx`, `main.tsx`, `styles.css` |
| OpenDIA command line: options, validation, preview | `command.ts`, `formats.ts` (from `resources/formats.json`), `help.ts` |
| Web version: worker calls, uploads, engine install | `webAnalysis.ts`, `webControl.ts`, `workerLink.ts` (the worker page or the hosted web app with a `#worker=…&key=…` link), `WorkerPathPicker.tsx`, `EngineInstall.tsx`, `browserPreview.ts`, `ConnectWorkerDialog.tsx` and `remoteWorker.ts` (Use another computer), `WorkerPathPicker.tsx` and `filePicker.ts` (the file dialog) |
| Protein database from UniProt | `FastaDownload.tsx`, `fastaDownload.ts` (Tauri commands on the desktop, the worker's `/api/local/fasta/*` in the browser) |
| Results tables and plots | `ResultsExplorer.tsx`, `results.ts`, `matrix.ts`, `virtualPage.ts` |
| Calibration plots | `CalibrationSection.tsx`, `calibration.ts` (report parser and model curves) |
| Score QC and FDR | `ScoreQCPlot.tsx`, `FdrCurve.tsx`, `ScoredCandidateTable.tsx`, `scoring.ts` |
| Evidence of one identification | `LinkedTraceDock.tsx`, `TracePlot.tsx`, `PeakMapPanel.tsx`, `peakMap.ts`, `traceLink.ts`, `traceMath.ts`, `compareXic.ts` |
| Raw data | `ChromatogramViewer.tsx` (page), `RawPeptideView.tsx` (runs and peptide signal), `RunOverview.tsx` (run numbers, MS1 map, DIA windows of one cycle, MS1 and MS2 spectra), `RawPlot.tsx` (MS1 map), `rawApi.ts`, `spectrumAxis.ts` |
| Assistant | `AssistantWorkspace.tsx`, `assistant.ts` (preferences, live answer state), `AssistantMarkdown.tsx`, `OllamaSetup.tsx`, `ollamaInstall.ts`, `webAssistant.ts` |
| Guided tour, logs | `GuidedTour.tsx`, `guidedTour.ts`, `logs.ts` |
| Calls into the native readers (Tauri or worker) | `scienceService.ts` |

Pure logic lives in `.ts` files so the tests can import it; `.tsx` files hold the React components.

## Desktop host: `src-tauri/`

| File | Role |
|---|---|
| `src/lib.rs` | Tauri setup and the list of commands the frontend may call |
| `src/runner.rs` | Runs OpenDIA (no shell): validates inputs, unpacks compressed ones, builds the arguments, streams the log; finds the bundled or installed engine and sets its .NET/Thermo environment; settings files and manifests |
| `src/scoring.rs` | Score QC, FDR curve and the all-candidates table from OpenDIA's QPX feature Parquet (indexed once into SQLite); older OSW/OSWPQ files |
| `src/calibration.rs` | Reads the calibration report of every run in a results folder (`discover_calibration`): the models from the `<run>.calibration.parquet` footer (or an older `<run>.calibration.json`) and a summary of the panel rows (anchor points, residual and ppm histograms), with peptide names from `precursors.tsv` |
| `src/raw/` | Raw data page readers (`opendia-science --raw`): `mzml.rs` (mzML; the scan list is kept in `~/.opendia/raw-cache`), `tims.rs` (Bruker `.d` through timsrust, one scan per DIA window, m/z from the `MzCalibration` table), `thermo.rs` (Thermo `.raw` through thermorawfilereader; cargo feature `thermo`, on by default; needs the .NET 8 runtime), `library.rs` (peptides and fragments from a PQP or OpenDIA `.parquet` library), `peptide.rs` (masses of typed peptides). `mod.rs` has the operations: run overview, one spectrum, acquisition scheme, peptide traces (`extract`) and the spectra and mobilograms at one time (`scan_at`). The desktop app calls the same operations through the `raw_call` command |
| `src/traces.rs`, `src/numpress.rs` | Chromatograms, mobilograms and spectra from `*.xipm` peak maps and older `.xic`/`.xim` files |
| `src/assistant_agent.rs` | The assistant: tool-calling loop for Ollama, OpenAI-compatible APIs and Claude; keeps the prompt inside a local model's context window, continues cut-off answers |
| `src/assistant_tools.rs` | The assistant's read-only tools over one results folder (summary, counts, proteins, peptides, settings, log, calibration) and the bundled documentation |
| `src/mcp.rs` | `--mcp`: the same tools as a Model Context Protocol server on stdin/stdout |
| `src/assistant.rs`, `src/biology.rs`, `src/ollama_setup.rs` | Ollama model list and download, UniProt/STRING lookups, Ollama install help |
| `src/uniprot.rs`, `src/contaminants.txt` | **Download from UniProt**: taxonomy search, protein counts, streamed FASTA download with contaminants (accession list) and iRT peptides |
| `src/bin/opendia-science.rs` | The scoring and trace readers as a command-line program, used by the web version; `--uniprot` runs the UniProt download, `--assistant` the assistant and `--mcp` the MCP server |
| `tauri.conf.json`, `capabilities/` | App settings and the permissions of the WebView |
| `tauri.engine.conf.json` | Added for release builds: bundles the engine as the `opendia/` resource |

## Web version: `scripts/`

| File | Role |
|---|---|
| `web-analysis-server.mjs` | The local worker: listens on 127.0.0.1 only, session cookie, file dialogs, runs OpenDIA, job history, result indexing, raw-data preview, the assistant (streamed from `opendia-science --assistant`) |
| `start-web-analysis.mjs` | Command line of `npm run web:local` |
| `opendia-worker.mjs`, `opendia-worker-lib.mjs` | `opendia-worker` (`npm run worker`): starts the local worker in the background for SSH tunnel use, with a key in the link (`requireKey`), one state file per computer and port in `~/.opendia/worker/`, `install-engine` |
| `build-worker.mjs` | Builds `opendia-worker` as one Node single executable: esbuild bundle, the app files as embedded assets (unpacked once to `~/.opendia/worker/app/`), postject |
| `engine-install.mjs` | Finds an installed engine; downloads, checks and installs the latest one from GitHub releases |
| `worker-results-index.mjs` | Pages through large result tables with SQLite instead of loading them whole |
| `native-file-dialog.mjs`, `prepare-compressed-mzml.mjs` | Native file dialogs (zenity, kdialog, osascript, PowerShell); unpacking `.mzML.gz` |

## Engine packaging: `engine/`

`package.sh` turns an OpenMS build into a portable folder that runs anywhere on that platform:
`bin/OpenDIA` and its libraries, `share/OpenMS` (with the PeptDeep models and the Thermo
assemblies), a private .NET runtime, `OpenDIA`/`OpenDIA.cmd` launchers and `install.sh`/
`install.ps1`, which put it on PATH. `smoke.sh` checks a package on a small Thermo file and a FASTA.
`engine.json` pins the engine version and the OpenMS commit it is built from.

## Other folders

| Folder | Contents |
|---|---|
| `resources/formats.json` | Input formats and how each is handled, shared by TypeScript and Rust |
| `tests/` | Node tests (`npm test`); Rust tests sit next to the code (`cargo test`) |
| `experiments/` | WebAssembly research: OpenMS extraction code compiled to WASM. Not used by the app |
| `.github/workflows/` | `engine.yml` and `app.yml` (releases, see [RELEASING.md](../RELEASING.md)), `changelog.yml`, `web-preview.yml` (GitHub Pages preview) |

## Rules the code keeps

- OpenDIA is always started with an argument list, never through a shell, and model output from
  the assistant is never executed. Its tools only read fixed OpenDIA output files inside the
  results folder being discussed.
- The web worker only listens on `127.0.0.1`, needs its session cookie, and refuses cross-site
  requests. The one exception is the hosted web app (`hostedAppUrl()` in `engine-install.mjs`,
  the GitHub Pages site of the release repository): its origin may call `/api/local/*` with CORS,
  and only with the key in the `X-OpenDIA-Session` header (`src/workerLink.ts`), never a cookie.
- The app does not recompute scores, q-values or quantities; it shows what OpenDIA stored.
