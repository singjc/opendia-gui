# OpenDIA GUI — shared React desktop and local browser interface

**Historical source notes (2026-10-09):** Desktop-first Tauri/React/Rust source scaffold with native OpenDIA execution, basic analysis configuration, flexible input recognition, staging of selected compressed formats, cancellation and live stdout/stderr logs. The Results Explorer now loads TSV results and quantification matrices with plots; XICs, an independent library workflow, AI and browser execution service are not yet implemented.

The GUI is **not** a replacement for OpenMS/OpenDIA. It launches an existing OpenDIA executable without a shell and leaves scientific analysis inside OpenMS. This starter does not modify the OpenMS source tree.

**Current developer instructions:** [Building Tauri desktop, local native browser, static preview and experimental WASM](docs/BUILD_MODES.md). The older milestone notes below are historical and may contain superseded prerequisites or feature status.

## Download and releases

Releases on GitHub hold the desktop app with OpenDIA inside (Linux AppImage/`.deb`, macOS Apple silicon `.dmg`, Windows installer) and the stand-alone OpenDIA engine for each platform. The web version (`npm run web:local`) no longer needs `--engine`: it uses the OpenDIA on your PATH, or offers **Install OpenDIA**, which downloads the engine from the latest release and puts it on PATH. How releases are built and published: [RELEASING.md](RELEASING.md).

## OpenDIA compatibility (OpenMS develop, December 2026)

The GUI targets the rewritten OpenDIA (`src/topp/OpenDIA`, merged to OpenMS `develop` in PRs #11014 to #11038):

- **Inputs:** a FASTA is passed as `-fasta` (PeptDeep-predicted library, WITH_ONNX build) and a PQP or OpenDIA Parquet library as `-lib`. The Analysis form sets the `report`, `calibration`, `library` and `fasta_library` options; other options (for example `-extraction:*`, `-scoring:seed`) go in Advanced parameters. Drafts and profiles of the former OpenSWATH-based CLI load with those settings dropped.
- **Results:** `precursors.tsv` (every run winner, including decoys, with `run_q_value`, `rt_start`/`rt_end` and signed QPX `feature_id`) is the Results table; `peptide_matrix.tsv` and `protein_group_matrix.tsv` feed the matrix summaries. Score QC, the FDR curve and the scored candidate table read the run winners of `qpx/opendia.feature.parquet` (indexed once into a temporary SQLite cache).
- **Peak maps:** `-report:peakmaps_out` (on by default in the GUI) writes `<run>.xipm`. Each row holds the measured m/z, RT, 1/K0 and intensity points of one channel (the precursor MS1 or a search fragment) around a run winner at `-report:peakmaps_q`. The selected-feature dock derives the chromatograms, mobilograms (inside the scored peak), the extracted spectrum of one scan or of the whole peak, and an RT x 1/K0 map from these points. The spectrum shows only the points inside each channel's calibrated m/z tolerance, not the full scan.
- Legacy `.xic`/`.xim`, `.osw`/`.oswpq` and `<run>.results.tsv` outputs are still read.

## Historical first-slice quick start

You need: Node.js 18.18+ (Node 20 or 22 recommended), npm, a current Rust toolchain, the [Tauri 2 platform prerequisites](https://v2.tauri.app/start/prerequisites/) (system WebView development packages on Linux), and a built OpenDIA executable. For FASTA prediction, the OpenDIA executable also needs the required ONNX runtime and model assets.

```bash
# Clone or unpack this source folder to a local workspace
cd opendia-gui-starter-20261008
npm install
npm test
npm run build
npm run tauri dev
```

For a frontend-only browser preview:

```bash
npm run dev
```

The browser preview **cannot** execute local binaries or browse host filesystem paths. Real browser execution will require an authenticated backend service/worker; do not expose desktop commands through an unauthenticated HTTP endpoint.

Before the first analysis, select the absolute path to your locally built `OpenDIA` or `OpenDIA.exe`, input data paths, a FASTA/library, and an output directory. The GUI passes validated settings to the existing executable with `tokio::process::Command::args` and pipes its logs to the interface.

### Linux prerequisites and Node test compatibility

On Ubuntu/Pop!_OS, Tauri requires system development packages. In addition to the official
[Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/), this project currently
requires D-Bus development headers via its Linux dependency tree:

```bash
sudo apt update
sudo apt install -y libdbus-1-dev pkg-config \
  libwebkit2gtk-4.1-dev libayatana-appindicator3-dev \
  libxdo-dev libssl-dev librsvg2-dev build-essential
pkg-config --modversion dbus-1
```

`npm test` bundles TypeScript module imports using esbuild, then executes the tests with
Node's built-in test runner. It no longer needs Node's `--experimental-strip-types` option.
See `COMPILATION_FIXES_2026-10-08.md` for this update.

### Input handling

The **single shared** `resources/formats.json` registry drives both the TypeScript UI and Rust backend. Add new formats there along with a handling strategy. A recognized suffix does **not** guarantee that the installed OpenDIA supports its content.

| Input | Handling in starter | Runtime constraints |
| --- | --- | --- |
| `.mzML` | Direct | Standard OpenDIA input |
| `.mzML.gz` | Gzip-decompressed to temporary `.mzML` | Free disk space needed (temporary data removed after job) |
| `.mzXML`, `.sqMass` | Direct | OpenDIA input types |
| Thermo `.raw` | Direct | OpenMS build must enable Thermo RAW bridge |
| Bruker `.d` | Directory, direct | OpenMS build must enable opentims |
| `.d.zip` | ZIP extracted safely to temporary `.d` | ZIP contents must represent the root of **one** `.d` or a flat `.d` directory; vendor support required |
| `.fasta` | Direct | Predicted library mode inferred when auto |
| `.fas`, `.fa` | Copied to temporary `.fasta` | Original file untouched |
| `.pqp`, `.oswpq`, `.tsv`, `.traML` | Direct | Library contents must be compatible with OpenDIA |

**ZIP safety:** the Rust extractor rejects unsafe paths/symlinks, and the compressed-preparation stage is limited to 1 TiB of expanded data. It expects a ZIP of one `.d` directory (or its contents), not an arbitrary collection of experiments. A more extensive upload/archive safety model is needed before implementing remote web execution.

**Temporary files:** compressed inputs are staged in a uniquely named directory beneath the output directory for the duration of the job and are removed on function exit (including normal failures). Staging may take time and currently cannot be interrupted until the operation finishes; process cancellation applies once OpenDIA starts. Use a filesystem with enough free space.

### Defaults

The first slice explicitly sets `workflow:library_mode=auto`, `workflow:working_format=sqlite`, `TargetedDataExtraction:ion_mobility_mode=auto`, and `workflow:keep_intermediate_files=false`. The GUI leaves CPU threads at the executable default unless specified. MS1/MS2 extraction windows and most domain-specific options remain **OpenDIA's own defaults**, not new GUI guesses.

Advanced options are tokenized with `shlex` and supplied as argument tokens, never through a shell. The input/reference/output paths, `-threads`, GUI workflow settings, and INI/help flags are protected against conflicting advanced overrides. Exact command preview is illustrative: compressed and aliased paths are rewritten after preparation. The future run manifest should record the fully resolved command, versions and input checksums.

### Tests in this archive

```bash
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run build
npm run tauri build
```

At archive creation, **5 Node-based unit tests passed**, and the `.ts`/`.tsx` files passed offline TypeScript syntactic transpilation checks. Full `npm run build`, `cargo test` and `tauri build` could **not** be performed in the authoring container because React/Vite dependencies and the Rust toolchain were unavailable and network package access was blocked. Treat this as a working implementation starter, **not** a verified release binary; run those commands on a development workstation and resolve platform-specific packaging issues before distribution.

### Current limitations

- No input capability probe against the selected OpenDIA binary: vendor-enabled `.raw` / `.d` support is shown as conditional and errors will come from OpenDIA if missing.
- Only one local analysis can run at a time; job history is session-only and job persistence/restart recovery are not implemented.
- No XIC viewer, results browser, independent library-prediction action, live output ingestion, user LLM credentials, or agent runtime yet. These navigation targets are explicit planned views.
- Browser dev mode displays the frontend; there is no remote execution server yet.
- No automatic handling of arbitrary nested, encrypted, or multi-experiment `.d.zip` archives.
- No full execution smoke test against OpenDIA was possible in this environment.

## Repository layout

```text
resources/formats.json       Shared input registry
src/App.tsx                 React workspace and analysis launcher
src/formats.ts              Format discovery and input validation
src/command.ts              Safe preview argument assembly
src/styles.css              Responsive UI styling
src-tauri/src/runner.rs     Rust input staging and OpenDIA process worker
src-tauri/src/lib.rs        Tauri commands and plugin wiring
src-tauri/capabilities      Minimum plugin permissions
tests/formats.test.mjs      Node unit tests
scripts/run-tests.mjs        Portable esbuild+node:test runner
OPENMS_OPENDIA_GUI_HANDOFF_2026-10-08.md  Project handoff
```

## Architecture direction

Keep the React component tree independent of scientific computation, and eventually move `runner.rs` into a reusable Rust `opendia-core` crate shared by the Tauri app and an authenticated Axum-based web/remote worker. Implement on-demand XIC extraction in a small OpenMS C++ service (or a documented OpenMS/TOPP adapter), and use OpenDIA output formats for results inspection. Introduce LLM integrations last, via the same explicit scientific tools used by the GUI, with user permission gates for mutable actions.

See the handoff document for decisions, project state and next steps.

## GUI update — manifests, profiles, logs, dynamic help (2026-10-08)

The Analysis page now has **Load manifest**, **Load state**, **Save state**, and **Clear** actions. A local draft is also saved in browser/Tauri WebView local storage after each edit; opening the same GUI again restores its configuration. **Clear** resets the current analysis to defaults but preserves the OpenDIA executable path. Profiles are portable, user-selected `*.json` files containing the configuration and paths (not raw data). Paths must exist on the machine that subsequently runs the analysis.

### Load manifest

The raw-data **Load manifest** button appends paths to the selection, de-duplicating them. Supported text formats:

- **TXT:** one raw-data path per line, optionally blank lines and `#` comments.
- **TSV:** a header with `path`, `file_path`, `filename`, `raw_file`, `raw_file_path`, `raw_path`, `filepath` or `file`. Other columns are ignored.
- **JSON:** an array of path strings, or `{ "rawFiles": ["run1.mzML", "run2.d.zip"] }`.

Relative paths are resolved against the manifest's directory. Paths must exist and have supported raw-data suffixes; a `.d` path must refer to a directory. Invalid rows fail with a useful message rather than being silently ignored. Manifest input is local only, limited to 8 MiB and 20,000 raw entries. Full CSV/SDRF schemas, remote URIs and archive auto-discovery are not implemented.

Example TSV:

```tsv
file_path\tsample
runs/run01.mzML\tsample_1
runs/run02.d.zip\tsample_2
```

### Saved log

The Rust job runner now creates `opendia-gui-job-<timestamp>.log` in the selected **output directory**, writes all stdout/stderr lines (without the UI's 1,500-line display limit), and completes pipe draining before the job finishes. The **Save log…** button exports/copies the last local job log to a chosen path; **Clear view** only clears the on-screen view. The log remains on disk when the GUI closes. Logging of staging failures that occur before process launch is still limited; full durable job history is a later milestone.

### Common scientific settings

The expandable **Common scientific parameters** section exposes RT extraction window, MS1/MS2 mass windows and units, SWATH concurrency, extracted chromatogram and ion mobilogram export, result table format, and optional PeptDeep NCE/instrument. Blank numerical inputs are **not sent**, preserving the executable's defaults. GUI-managed switches are blocked in Advanced Parameters to avoid duplicate/conflicting values; the full command preview reflects all applied overrides.

### Live parameter help

Click the **?** icon in the upper right. The modal calls the selected native OpenDIA binary with `--help` or `--helphelp` (not a shell), groups options by headings discovered **from that output**, and offers full-text search and a dynamically populated section filter. The GUI does not hard-code the help section list. Help is generated on demand so switching to another OpenDIA build loads that build's options.

### Test after applying the overlay

```bash
cd /home/sing/Documents/github/opendia-gui
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

At source authoring time, the 5 Node unit tests passed under local Node 22; the Rust tests and full TypeScript/Vite application build could **not** be rerun in that environment (Rust toolchain and npm registry are unavailable). Your workstation is the source of truth for compiling the new native commands. The previously reported failing Rust test was a contradictory test assertion: it is now corrected to assert that GUI-owned `-threads` is forbidden in Advanced Parameters.

## GUI polishing patch — 2026-10-09

- Save state / Save log dialogs are now authorized in `src-tauri/capabilities/default.json` with `dialog:allow-save`.
- The **CPU threads** control accepts `0` for OpenDIA's all-available-cores mode; blank uses the executable's default.
- MS1/MS2 extraction window controls retain the numeric value and ppm/Th selector on one line.
- The **?** Help dialog has a bottom-right resize handle. The log viewer can also be resized directly, or expanded into a floating resizable panel.
- Execution log supports text search, stdout/stderr/GUI/warning filtering, and hiding/revealing OpenMS percentage messages. Filtering does not change the complete per-job log saved under the output directory. The in-app log display retains only the latest 1,500 messages; filtering is limited to that buffer.

See `GUI_POLISH_2026-10-09.md` for regression tests, limitations and handoff information. After applying the overlay, run `npm test`, `npm run build`, `cargo test --manifest-path src-tauri/Cargo.toml`, `npm run tauri dev`.

## Results Explorer — phase 1 (2026-10-09)

Open **Results** in the sidebar, choose **Open results TSV**, and select a filtered OpenDIA results export (`*.results.tsv`). After an analysis finishes, **Explore results** navigates to this workspace. The picker uses the standard browser File API and works in both the Tauri desktop app and the browser preview without uploading data or requiring additional permissions.

The explorer reports exported feature-row counts, distinct run/peptide/protein labels where columns are present, and plots **feature counts by run**, **peak-group q-value distribution**, and **log-scale intensity distribution**. Click a run bar to filter the table; use the search box and optional q-value filter (1%/5%), browse pages of 50 rows, and select a row for details. Only recognised fields are shown in the table; no scientific re-scoring is performed. Plot histograms reflect **all valid rows** of the selected export, not only the displayed page. Empty/missing columns are shown as unavailable rather than estimated.

**Current limits:** TSV only, assuming OpenDIA's plain tab-delimited export; no CSV quoting/embedded tabs; `.results.parquet`, `.osw`, `.oswpq`, matrix exports and raw XICs are not yet implemented. The searchable table keeps the first **150,000** valid rows to limit browser memory, while plots summarise the full file; any truncation is explicitly indicated. Input files larger than 4 GiB are rejected. Counting distinct protein *labels* does not mean protein inference or grouping has been recomputed. Loading and plotting use local browser memory; a future Rust/DuckDB query backend should handle very large exports.

Verification: run `npm test`, `npm run build`, `npm run tauri dev` against your local installation. The authoring environment ran 10/10 Node tests (including three new Results tests), passed a standalone strict TypeScript check on `src/results.ts`, and passed TSX source parsing. It lacked npm dependencies/Rust to complete the full frontend/Tauri build; the actual OpenDIA output TSV was not attached and must be checked on the workstation.

## Results Explorer — phase 2 update (2026-10-09)

With the current code, completed GUI jobs link their final output directory to **Results** automatically (also remembered across app restarts). Click **Explore results** or the **Results** sidebar item. The Results page finds `<base>.results.tsv`, `<base>.peptide.matrix.tsv`, and `<base>.protein.matrix.tsv` when present. If multiple matching files are present, select the correct one; no file is guessed. Alternatively select **Open output folder**, **Results TSV**, or **Matrix TSV** manually. History also links jobs completed in the current app session.

The plots are now scoped to the right source:

- Filtered results: labelled feature counts by run and histogram of positive feature intensity by log10 decade; a searchable feature table remains available.
- Peptide/protein matrix QC: completeness per run, distribution of positive log2 abundances by quartiles (Q1/median/Q3), quantified row counts and intensity totals per run. Missing/zero values are considered not quantified. Quartiles are sampled above 10,000 positive values/sample, with an explicit note. These statistics reflect OpenDIA's exported matrices and whichever filters/normalisation were used in OpenDIA.
- Rank-1 target–decoy d-score distribution: deferred until an **unfiltered rank-1 scored feature** source with score and decoy metadata is available. `*.results.tsv` is already filtered (often to q ≤ 0.05) and is not used to represent the full distribution.

Native output auto-loading supports TSV files up to 128 MiB; direct manual browser File API TSV reading streams data and preserves the earlier 150,000-row searchable-table cap. Desktop IPC restricts reads to top-level recognised TSV files directly inside the user-selected output directory; symlink outputs are ignored. Browser mode has explicit manual TSV file loading, but no direct automatic folder reading. Parquet, OSW/OSWPQ and saved-XIC readers remain future work.

Run after applying v5:

```bash
cd /home/sing/Documents/github/opendia-gui
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

The authoring runtime passed 13 Node tests and standalone strict TS checks for the TSV readers; the full desktop build and real output-file schema checks still require your workstation. See `RESULTS_EXPLORER_V2_2026-10-09.md` and the authoritative handoff.

## Scored workflow QC (v6)

Results → **Open OSW / OSWPQ** reads saved scored workflow intermediates to display rank-1 target/decoy discriminant scores. A preserved intermediate beneath the latest output folder can be linked automatically. Use the post-rescoring workflow, not an empty extraction-stage OSW. See `WORKFLOW_SCORE_QC_2026-10-09.md` and the authoritative handoff for field/schema details and limitations.

The supplied `OpenDIA_submark_logo.svg` lives at `src/assets/opendia-logo.svg` and is displayed in the sidebar. Desktop release packaging is not yet implemented; the current development launcher still expects an OpenDIA executable path.

## Linux AppImage packaging proof of concept (2026-10-09)

See [APPIMAGE_PACKAGING_POC_2026-10-09.md](APPIMAGE_PACKAGING_POC_2026-10-09.md).
On a machine with Node, Rust and the Tauri Linux development dependencies, run
`bash scripts/test-packaging-poc.sh` followed by
`bash scripts/build-appimage-poc.sh` to build a **GUI-only** single-file AppImage.
To experimentally embed OpenDIA and its data, add
`--engine /path/to/OpenDIA --data /path/to/share/OpenMS`.
The latter needs clean-host runtime/model/vendor compatibility and license checks before distribution.
