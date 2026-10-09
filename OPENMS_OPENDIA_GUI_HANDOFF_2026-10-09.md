# OpenDIA GUI — Authoritative Project Handoff

**Updated:** 2026-10-09  
**Project:** OpenMS / OpenDIA GUI  
**Current baseline:** v11 desktop features user-confirmed, v12 trace-usability overlay applied on feature branch, v12.1 focused compile/AppImage packaging correction prepared  
**Status:** Git initialized on `main` at `ce2589b`; v12 branch `feature/gui-trace-usability-v12` exists. Workstation `npm test` 22/22 and Rust tests 20/20 pass, and Tauri development mode launches. Workstation v12 production build failed with 15 TypeScript errors from an accidental virtual-scroll edit in MatrixPlots and a missing matrix binding. GUI-only AppImage bundled (82.66 MiB) but exited with a GStreamer `appsink` error. v12.1 hotfix restores MatrixPlots and enables Tauri AppImage GStreamer bundling; full production compile and rebuilt AppImage runtime remain to be verified on workstation.

---

## 1. Project goals

Develop a modern, cross-platform graphical interface for OpenDIA, the high-level DIA workflow implemented in OpenMS.

The application should support:

1. Local desktop execution on Linux, Windows, and macOS.
2. A future browser interface backed by local or remote computational services.
3. Simple analysis setup with sensible OpenDIA defaults and configurable scientific parameters.
4. Flexible raw-data, FASTA, and spectral-library formats.
5. Reproducible run configurations, manifests, logs, output discovery, and history.
6. Interactive identification results, quantitative QC, chromatograms, mobilograms, and spectra.
7. Standalone PeptDeep library prediction and eventual prediction-cache management.
8. Optional assistant functionality using local LLMs, OpenAI, Anthropic, or compatible providers.
9. Packaged desktop releases that do not require users to install development toolchains.

**The scientific engine remains OpenMS/OpenDIA C++.** The GUI must not duplicate its scoring, inference, extraction, or quantification algorithms.

### Seven design principles

- Clarity
- Consistency
- Visual hierarchy
- Progressive disclosure
- Visibility and feedback
- Error prevention and recovery
- Accessibility

Reproducibility and scientific provenance apply across all seven.

## 2. Technology and architectural decisions

| Layer | Technology | Status |
|---|---|---|
| Frontend | TypeScript, React, Vite 6, CSS | Implemented |
| Desktop | Tauri 2 | Implemented |
| Native services | Rust | Implemented |
| Scientific analysis | Existing OpenDIA/OpenMS C++ executable | Operational |
| Results TSV/matrices | TypeScript streaming parsers | Implemented |
| OSW scoring | Rust, SQLite | Implemented |
| OSWPQ scoring | Rust, ZIP/Parquet | Operational in user test |
| Saved XIC/XIM | Rust, Parquet | Experimental; decoding incomplete |
| Web execution API | Proposed Axum service | Not implemented |
| Optional AI | Provider-neutral typed scientific tools | Not implemented |
| App distribution | Tauri AppImage with optional OpenDIA sidecar | Packaging proof of concept |

Keep the frontend shared across native and eventual browser deployments.

Native filesystem and process operations belong behind the Rust service boundary. The browser should eventually call equivalent authenticated APIs.

Use the **Ponytail approach** for development: inspect existing code first, reuse standard libraries and dependencies, avoid unnecessary abstractions, and add small meaningful regression tests.

## 3. Local development environment

**Workstation:** Ubuntu/Pop!_OS Linux.

Main GUI checkout:

`/home/sing/Documents/github/opendia-gui`

Related OpenMS source:

`/home/sing/Documents/github/OpenMS`

OpenMS build:

`/home/sing/Documents/github/openms-build`

OpenDIA executable normally:

`/home/sing/Documents/github/openms-build/bin/OpenDIA`

Representative test dataset:

`/home/sing/Documents/datasets/PXD017703`

Representative GUI output directory:

`/home/sing/Documents/datasets/PXD017703/gui_test`

The repository contains `package.json`, `package-lock.json`, React/TypeScript source, Rust/Tauri source, application assets, tests, packaging scripts and Markdown documentation.

**Do not assume an old attached archive is newer than the actual workstation checkout.** The local repository includes subsequent overlays and the manually added `src/vite-env.d.ts`.

### Standard development commands

```bash
cd /home/sing/Documents/github/opendia-gui

npm install
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

Rust, Cargo, Node.js, npm and Tauri's system development dependencies are required to develop/build the application. They should not be required on an end user's machine after packaging.

## 4. Source-code organization

Important existing files and responsibilities:

| Path | Purpose |
|---|---|
| `src/App.tsx` | Main application, navigation, Analysis workspace, run management |
| `src/styles.css` | Design system and responsive layout |
| `src/assets/opendia-logo.svg` | OpenDIA visual identity |
| `src/vite-env.d.ts` | Vite asset declarations; added manually on workstation |
| `src/command.ts` | Safe argument generation and advanced-parameter parsing |
| `src/formats.ts` | Shared input-format handling |
| `resources/formats.json` | Extensible format registry |
| `src/help.ts` | Dynamic OpenDIA help parsing |
| `src/logs.ts` | Log search, filtering and progress-message handling |
| `src/results.ts` | Results TSV reader |
| `src/matrix.ts` | Quantification matrix QC |
| `src/ResultsExplorer.tsx` | Results, quantitative plots, artifacts, selection |
| `src/ScoreQCPlot.tsx` | Rank-1 target–decoy d-score histogram |
| `src/scoring.ts` | Score plot data and normalisation support |
| `src/ChromatogramViewer.tsx` | Standalone saved-trace workspace |
| `src-tauri/src/runner.rs` | Input staging, native process execution, manifests, profiles, logs, discovery |
| `src-tauri/src/scoring.rs` | OSW/OSWPQ score reading and histogram caching |
| `src-tauri/src/traces.rs` | Experimental XIC/XIM reader |
| `src-tauri/src/lib.rs` | Tauri commands and registration |
| `src-tauri/capabilities/default.json` | Native permissions |
| `scripts/` | Test runner and AppImage packaging scripts |
| `tests/` | JavaScript/TypeScript regression tests |

Inspect the actual latest checkout before editing. File layout and signatures may have evolved since these descriptions.

## 5. Input formats and native execution

### Raw spectra

Recognised input formats include:

- `.mzML`
- `.mzML.gz`
- `.mzXML`
- `.sqMass`
- `.raw`
- `.d` directories
- `.d.zip` archives

Additional formats can be registered later.

Compressed mzML is staged by decompression. Bruker `.d.zip` is safely extracted to a `.d` directory. Native Thermo `.raw` and Bruker `.d` require suitably configured OpenMS builds and relevant vendor/runtime components.

### Libraries and proteome databases

Recognised formats include `.fasta`, `.fas`, `.fa`, `.faa`, `.pqp`, `.oswpq`, `.tsv` and `.traML`, with aliases staged or normalised where required by the selected executable.

Recognising a filename does **not** guarantee that a particular OpenDIA binary supports that format.

### Manifests and reproducibility

Raw input manifests accept TXT, TSV and JSON.

Supported operations include:

- Relative path resolution against the manifest location
- Deduplication and format validation
- Saved analysis JSON profiles
- Automatically retained draft configuration
- Clear/reset state
- Full logs exported separately from the display buffer
- Command preview
- Live OpenDIA help
- Native execution cancellation

Advanced command-line arguments are parsed into an argument vector, never executed through a shell. GUI-owned options cannot be overridden through the advanced input.

### Native execution

The Rust runner launches the configured OpenDIA executable and streams stdout/stderr. The GUI supports both completed-run linking and direct loading of older outputs.

A bundled engine may be detected automatically. Manual executable selection remains supported.

## 6. Analysis interface

The working Analysis workspace currently provides:

- Input selection and format recognition
- FASTA/PQP library selection
- Output directory
- Library mode and working format
- Ion mobility handling
- CPU thread control, including `0` for all available cores
- Intermediate-file retention
- Common scientific parameter overrides
- Advanced CLI text
- Command preview
- Run/cancel controls
- Searchable and filterable execution logs
- Dynamically generated OpenDIA help

Common scientific controls include RT extraction window, MS1/MS2 mass-extraction windows and units, SWATH concurrency, XIC/mobilogram export, results format, PeptDeep NCE and instrument selection.

Blank numerical overrides preserve OpenDIA defaults.

The Help window queries the chosen executable using `--help` or `--helphelp` and discovers parameter sections dynamically, avoiding hard-coded help-section lists.

The supplied October 2026 help output contained approximately 42 discoverable sections and 379 parsed parameters.

## 7. Confirmed OpenDIA execution

The user successfully launched the Tauri desktop application and executed OpenDIA against the PXD017703 Bruker DIA data and PQP library.

A representative successful analysis used:

- Bruker `.d` data derived from `.d.zip`
- PQP library
- SQLite working format
- TSV result output
- Ten CPU threads
- `TargetedDataExtraction:readOptions cacheWorkingInMemory`

OpenDIA completed successfully, with a representative duration of approximately 1 minute 42 seconds.

The results contained thousands of peptide and protein labels and filtered feature rows.

One scientific warning recorded **666 inferred replacements of conflicting peptide group labels**, due to groups containing multiple peptide sequences. This is useful future library QC context and should not be ignored.

Different GUI screenshots show different filtered row totals following successive analyses; these are not interchangeable dataset-wide counts.

## 8. Results Explorer

### Filtered results

The GUI reads exported OpenDIA `*.results.tsv` and supports:

- Automatic linking to the most recently completed analysis
- Manual selection of a result file or output directory
- Searchable identification table
- Run and q-value filtering
- Pagination and row details
- Counts of exported features and distinct peptide/protein labels
- Run-level feature and intensity distributions

The reader processes the full TSV for aggregate summaries but retains a bounded number of rows for interactive table searching.

The exported results are typically filtered at a run-specific peak-group q-value threshold such as 0.05. Their m-score distribution is therefore not an unfiltered scoring diagnostic.

### Quantification matrices

Supported exports include peptide and protein matrix TSVs.

Current QC supports:

- Run/sample completeness
- Detection counts
- Positive-intensity totals
- Log₂ intensity quantiles and medians
- Run-level comparison

Missing, zero and nonnumeric entries are treated appropriately. Large quantitative samples are bounded in memory; completeness counts are exact.

No additional normalisation or scientific inference is performed by the GUI.

### Rank-1 target–decoy scores

The GUI also supports unfiltered rank-1 score QC from workflow intermediates.

A scored OSWPQ was uploaded and inspected. Its feature data includes:

- `score_ms2_score`
- `score_ms2_peak_group_rank`
- `precursor_id`

The precursor library contains target/decoy labels.

The uploaded OSWPQ contained approximately 530,601 feature records. The user successfully displayed a rank-1 distribution with 65,546 targets and 63,851 decoys.

The plot supports raw counts or independently normalised percentages, hover highlighting, faded nonselected bars, vertical guide and score-range annotation.

The plotted histogram pools finite rank-1 MS2 scores with known precursor target/decoy status. Its outer bins include values beyond the pooled percentile display range.

A separate uploaded `workflow.osw` contains no feature rows and lacks post-rescoring `SCORE_MS2`. It is not suitable for producing that distribution.

### Score-loading performance

A compact cached histogram is keyed to workflow source metadata, including path, size and modification time.

Repeat loading should avoid the expensive ZIP/Parquet scan. First loading still uses the current relatively expensive row-oriented implementation. Further optimisation can use column projection and better Parquet reading.

The histogram cache is not a scientific prediction cache.

## 9. Saved chromatograms and mobilograms

### User-provided specimens

The supplied OpenDIA extraction outputs include:

- `20200505_Evosep_200SPD_SG06-16_MLHeLa_200ng_py8_S3-A1_1_2737.chrom.xic`
- `20200505_Evosep_200SPD_SG06-16_MLHeLa_200ng_py8_S3-A1_1_2737.mobi.xim`

These are Parquet files containing binary-encoded trace arrays and associated metadata.

Relevant fields include:

- Retention-time or ion-mobility arrays
- Intensity arrays
- Compression codes
- Modified sequence
- Precursor ID
- Transition ID
- Trace annotations
- Feature/RT metadata where available

### Implemented v7 experimental viewer

`src-tauri/src/traces.rs` supports selective Parquet row reads by peptide/precursor/transition and bounded display output.

`src/ChromatogramViewer.tsx` provides manual XIC/XIM selection, peptide search and charting.

**Known reproducible failure:** the GUI finds matching rows but reports:

> Found 10 matching rows, but trace-array encoding could not be validated. The saved OpenMS binary compression scheme needs a dedicated decoder.

The initial Rust reader did not fully implement the required OpenMS binary-array compression formats.

### Scientific decoding requirements

Use the actual OpenMS `XICParquetFile` and `XIMParquetFile` implementations as reference.

The expected family of encodings includes uncompressed float64, zlib float64, MS-Numpress linear/SLOF/PIC and their zlib combinations, using the correct compression code and byte precision.

Do not assume a compression mapping without checking the current exact OpenMS implementation and the sample files.

Two acceptable implementation strategies:

1. Correct the existing Rust decoder, using an audited MS-Numpress implementation and explicit resource limits.
2. Reuse OpenMS C++ readers through a small native service if doing so is simpler and more scientifically reliable.

Validate numerical output against OpenMS on representative XIC/XIM traces, including lengths, coordinate ordering, intensity validity, annotations and compression handling.

Do not invent decoded values or fall back silently on unsupported encoding.

## 10. Next UX decision: Results-linked docked chromatogram inspector

The preferred design is a combined Results and chromatogram workspace.

Selecting a feature/precursor in the Results table should automatically locate the matching saved XIC/XIM and display it beneath the table.

**Approved initial design:**

- Dockable/collapsible panel beneath Results table
- Resizable height
- Same trace reader as standalone Chromatograms workspace
- Automatic discovery from current analysis output directory
- Match using exact run and precursor identity where available
- Fall back to peptide/modified sequence/charge only when unambiguous
- XIC and mobilogram views
- Optional full-window expansion
- Manual file selection retained for unrelated or previous experiments

Future scientific overlays:

- Scored peak boundaries
- Peak apex
- RT and mobility coordinates
- Fragment transition annotations
- MS1 precursor traces
- Raw spectrum inspection

A Skyline-style protein → peptide → precursor → transition tree may be useful later, but is deferred until direct Results-to-trace selection works.

No overlay implementing this docked integration has yet been delivered. Earlier attempts failed because the authoring file-execution environment was unavailable.

## 11. Hybrid-DIA raw-reader reference

An additional source archive was supplied:

`hybrid-dia-source-20261009-121943.tar.gz`

Its modules include `dia-inputs/src/tdf.rs` and `dia-inputs/src/mzml/`.

These are potential reference implementations for future on-demand raw-data extraction.

Do not copy code blindly. Check current source, licences, extraction semantics, threading, data-unit conventions and vendor-read support.

Initial priority remains **viewing exactly the traces OpenDIA extracted and scored**. Raw on-demand extraction is a subsequent milestone.

## 12. Standalone library prediction and caching

OpenDIA currently supports native FASTA-driven PeptDeep prediction.

Long-term GUI additions include:

- Standalone FASTA-to-PQP prediction workspace
- Enzyme, cleavage, PTM, charge, NCE and instrument controls
- Model selection
- Predicted RT/CCS/MS2 inspection
- Reusable library export
- Prediction-cache status and management

A separate OpenMS/OpenDIA prediction-cache design exists. Its current direction uses a SQLite catalogue with immutable compressed Parquet shards, strict model/config fingerprints and independently cached RT/CCS/MS2 domains.

Do not introduce an incompatible GUI-specific scientific prediction cache.

## 13. AppImage and distribution

### Goal

Deliver a Linux single-file AppImage and corresponding installers/packages for Windows and macOS.

End users should not need a Rust, npm or C++ development environment.

### Two packaging modes

**GUI-only:** bundled React/Tauri application; user supplies a compatible OpenDIA executable.

**Full application:** GUI and OpenDIA engine packaged together with runtime libraries, OpenMS shared data, models and appropriate redistributable components.

### Current v8 experiment

Packaging scripts were added under `scripts/`, including:

- `test-packaging-poc.sh`
- `build-appimage-poc.sh`
- `verify-appimage-poc.sh`

The scripts support GUI-only and experimental full-engine staging. Tauri uses a generated local bundle configuration. A bundled OpenDIA sidecar can be discovered automatically. Manual executable override is retained.

Transient AppImage mount paths must not be persisted into saved profiles.

### Workstation test results

On 2026-10-09:

- Full-engine staging dry-run — PASS
- GUI-only staging dry-run — PASS
- JavaScript tests — 14/14 PASS
- Initial production build — FAILED because TypeScript could not resolve the SVG import

The user then created:

`src/vite-env.d.ts`

containing:

```ts
/// <reference types="vite/client" />
```

Afterward:

- `npm run build` — **PASS**
- Vite 6.4.4 — **PASS**
- 1,595 transformed modules
- Logo emitted as a production SVG asset

**Remaining:** actual AppImage compilation, native dependency inspection, runtime testing and deployment to a clean machine.

The full bundle needs licensing and dynamic-library audits, particularly for ONNX Runtime, OpenMS resources and optional vendor SDKs.

A Linux AppImage is a single downloadable file, but is not automatically a statically linked, universally portable executable. glibc/WebKitGTK compatibility must be validated.

## 14. Current validation matrix

| Component | State |
|---|---|
| React/Tauri desktop interface | User-confirmed working |
| Real OpenDIA local execution | User-confirmed working |
| Flexible inputs and manifests | Implemented |
| Profiles/logs/help | Implemented and used |
| Results TSV viewer | User-confirmed working |
| Peptide/protein matrix QC | Implemented; further real-data checks useful |
| OSWPQ rank-1 score histogram | User-confirmed rendering |
| Score histogram hover | User-confirmed rendering |
| Histogram cache | Implemented; performance not formally benchmarked |
| Experimental XIC/XIM discovery | Finds matching rows |
| Scientific XIC/XIM decoding | v9 implementation supplied (codes 0–7); real-file/OpenMS comparison **pending** |
| Docked Results-to-XIC integration | v9 implementation supplied; workstation UI verification **pending** |
| Frontend production build | **PASS on 2026-10-09** |
| Latest full Rust suite | Needs new verification |
| AppImage packaging dry-runs | PASS |
| Actual AppImage release | Not verified |
| Full engine bundling | Experimental only |
| Remote web execution | Not implemented |
| Optional LLM agent | Not implemented |

Do not present unverified features as completed.

## 15. Ordered next steps

### Priority 1 — XIC/XIM scientific correctness

- Inspect current `src-tauri/src/traces.rs` and OpenMS XIC/XIM implementation.
- Audit exact compression code mapping.
- Implement complete binary-array decoding with bounded decompression.
- Verify representative traces numerically against OpenMS.
- Add regression tests from small fixtures derived from the uploaded examples.
- Ensure malformed or unsupported arrays fail clearly.

### Priority 2 — Results-to-chromatogram integration

- Share the existing reader between both workspaces.
- Automatically discover matching saved trace files in an analysis output directory.
- Drive selection from the Results feature/precursor table.
- Match scientific identifiers carefully and avoid ambiguous assignments.
- Implement a docked collapsible/resizable panel.
- Retain manual file selection.
- Add selected-feature information and, once verified, scored peak boundaries/apex.

### Priority 3 — Performance and correctness

- Profile first-load OSWPQ scoring and trace queries.
- Prefer column projection and selective Parquet decoding rather than repeated wide row scans.
- Preserve result provenance and avoid reading large complete data arrays into React.
- Test large inputs and memory bounds.

### Priority 4 — AppImage completion

- Re-run Rust tests and the complete production build.
- Build the GUI-only AppImage.
- Execute it on the workstation and a second clean Linux system.
- Test full OpenDIA engine bundling with runtime models.
- Validate mzML/PQP and FASTA/PeptDeep analyses in the packaged environment.
- Audit missing dynamic libraries, vendor readers and redistribution conditions.

### Later

- Library prediction workspace
- On-demand raw XIC extraction
- Spectrum viewer and Skyline-like analyte tree
- Run-to-run quantitative QC
- Cross-platform release automation
- Authenticated web/remote processing
- Optional provider-neutral AI assistant

## 16. Working conventions

1. Treat the latest attached **exact GUI source archive** as implementation authority.
2. Check the local Git state and current files before applying changes.
3. Keep OpenMS scientific algorithms authoritative; do not rewrite scores or inference in the GUI.
4. Follow Ponytail: minimal dependencies, small patches, meaningful tests.
5. When returning code, provide replacement/insertion code with placement comments, **never +/- diff-formatted snippets**.
6. Prefer source overlays preserving repository-relative paths.
7. Run available tests and explicitly identify what could not be compiled or exercised.
8. Do not claim user-workstation outcomes that are not confirmed.
9. Update this authoritative handoff after each milestone with decisions, changes, evidence, test results, remaining issues and next steps.
10. Keep independently evolving OpenMS library-free and prediction-cache work conceptually aligned but in separate repositories.

**Current next action:** apply the v9 repository-relative overlay on a local feature branch, run `npm ci`, `npm test`, `npm run build`, `cargo test`; validate numerical XIC/XIM output against OpenMS from the real `PXD017703` saved traces and test the integrated Results selection. Then build/test AppImages.


---

## 17. v9 source overlay milestone — 2026-10-09

### Inputs and provenance

- Exact implementation baseline: `opendia-gui-source-20261009-201041.tar.gz` (uploaded; extracted and inspected in authoring sandbox).
- Authoritative history: this handoff, including archived v8 packaging and v7 experimental XIC reader.
- Consulted current OpenMS `develop` reference files on 2026-10-09:
  - <https://raw.githubusercontent.com/OpenMS/OpenMS/develop/src/openms/source/FORMAT/XICParquetFile.cpp>
  - <https://raw.githubusercontent.com/OpenMS/OpenMS/develop/src/openms/source/FORMAT/XIMParquetFile.cpp>
- MS-Numpress format reference: <https://github.com/ms-numpress/ms-numpress> (dual BSD-3-Clause/Apache-2.0). The GUI adds an independent, minimal safe Rust decoder rather than copying the reference C++ implementation.
- The actual `.xic` and `.xim` files, scored OSWPQ and built OpenMS executable were **not included** in the current upload. The sandbox has no Rust/Cargo toolchain or installed Node project dependencies and cannot perform native/real-trace acceptance. These limitations are not workstation failures.

### Implementation decisions and changes

1. Added `src-tauri/src/numpress.rs`: safe, bounded MS-Numpress linear, SLOF and PIC decompression. Fixed-point float is big-endian; linear predictor integers and SLOF samples are little-endian, and variable-length integer residuals use high-nibble-first packing. Limits: 200,000 decoded points/array.
2. Replaced the unsound `src-tauri/src/traces.rs` heuristic of interpreting nonzero compression codes as zlib + IEEE floats with the *exact OpenMS compression mapping*: `0` float64, `1` zlib-float64, `2` linear, `3` SLOF, `4` PIC, `5` zlib-linear, `6` zlib-SLOF, `7` zlib-PIC. No float32 guessing, gzip/raw-deflate fallbacks or implicit compression-code defaults. Strict errors for invalid headers, truncation, unknown codes, array mismatch, nonfinite/negative intensity, unsorted coordinates and excessive decompression.
3. Retained `read_saved_traces` as the standalone read-only manual inspection command, shared by the Chromatograms tab. Added `discover_saved_traces` (bounded, no symlink traversal, depth at most 3 below analysis output) and `read_linked_traces` (exact source run and precursor/peptidoform/charge constraints, optional feature ID; bounded Parquet iteration and display points).
4. Linked scientific identity fail-closed: no arbitrary substring matching in Results linking. Require exact precursor ID or an explicitly modified peptide sequence plus precursor charge, plus an available run label. File-name run stems must match exactly, with numeric RUN_ID only when unambiguous by file count. Backend validates `SOURCE_FILE` or numeric `RUN_ID` inside Parquet. Reject multiple matching precursor IDs; for mobilograms also reject multiple matching feature IDs. No scored boundaries/apex are invented.
5. Added `src/traceLink.ts` for testable exact identifier extraction and file matching, `src/LinkedTraceDock.tsx` for a collapsible, vertically resizable Results dock with XIC/XIM tabs and per-kind loading diagnostics, and `src/TracePlot.tsx` as a shared plot. `ChromatogramViewer.tsx` retains manual file loading and uses the same plot and Rust backend. `ResultsExplorer.tsx` attaches the dock after the selected feature table; `results.ts` recognises optional `precursor_id` / `feature_id` fields; styling updated in `styles.css`.
6. The application uses existing Tauri, Rust Parquet/flate2, and React dependencies. **No additional runtime/package dependencies**, no OpenMS C++ edits and no changes to scientific scoring algorithms.

### Tests/verification available in the authoring sandbox

- OpenMS compression-code mapping: externally inspected and confirmed identical in XIC/XIM source.
- TypeScript/JS parse check with globally installed TypeScript compiler API: **PASS**.
- Standalone compiled `traceLink.ts` identity/run matcher assertions: **PASS**.
- Complete **17/17 authored JavaScript tests PASS** using a temporary Node test harness and the globally installed TypeScript transpiler (14 original + 3 identity tests). This bypasses the unavailable `esbuild` dependency and is **not** an `npm test` or Vite build result.
- Added `tests/traceLink.test.mjs` to normal npm test suite and Rust unit tests for Numpress integer packing, linear/SLOF, all compression modes including zlib, malformed inputs, path discovery and downsampling. **Tests are authored but could not execute under Cargo/npm suite in sandbox.**
- `bash -n` on packaging scripts: **PASS**.
- `scripts/test-packaging-poc.sh` (GUI-only/full-mode staging with `/bin/ls` fixture): **PASS** in this sandbox. Staging is not AppImage compilation.
- Official `npm test`: **BLOCKED** in sandbox because dependencies (`esbuild`) are not installed; `npm ci` cannot fetch packages in sandbox. The 17 tests were instead independently executed as described above.
- `npm run build`: **BLOCKED** in sandbox because `react`, `@tauri-apps/*`, `lucide-react`, etc. and their type declarations are not installed. Do not treat these missing-environment diagnostics as validated code defects.
- `cargo test --manifest-path src-tauri/Cargo.toml`: **BLOCKED** (`cargo` missing).
- Actual `.xic`/`.xim` specimen fidelity against OpenMS: **NOT TESTED**; samples absent.
- Actual AppImage compilation, packaged execution and second clean machine portability: **NOT TESTED**.

### Required workstation acceptance gates (before merging or describing as fully functional)

1. On a clean feature branch, apply the `opendia-gui-v9-trace-linked-overlay-20261009.tar.gz` over the exact current checkout and check `git diff --check` and `git status`.
2. Run `npm ci && npm test && npm run build`, then `cargo test --manifest-path src-tauri/Cargo.toml`, then `npm run tauri dev`. Fix genuine compile/test failures before committing.
3. Open the real `*.chrom.xic` and `*.mobi.xim` specimens through standalone viewer, confirming decoding of all expected compression codes, coordinate ordering, point counts and reasonable plotted annotations. Add real-data reduced fixtures where redistribution permits.
4. Independently decode the exact same rows using OpenMS `XICParquetFile` / `XIMParquetFile` from the workstation checkout and numerically compare **full decoded coordinate and intensity arrays before display downsampling**. Float64/zlib arrays should agree exactly; Numpress reconstruction must agree with the OpenMS decoded values at a documented floating-point tolerance. Verify array lengths, ordering and annotations. Do not compare only screenshot shapes.
5. Select a result from a generated Results TSV and verify exact run/precursor mapping and opening the dock with both XIC/XIM; test mismatched run, ambiguous precursor/feature IDs, absent XIC or XIM and manually loaded unrelated TSV. Confirm stand-alone manual browsing still works.
6. Profile first-load Parquet row scanning on the real outputs; consider column projection/dataset filtering if the two-million-row upper bound becomes a performance bottleneck. Avoid silently increasing memory limits.
7. Once accepted, compile GUI-only AppImage with `scripts/build-appimage-poc.sh`, inspect via `scripts/verify-appimage-poc.sh`, execute on the workstation and a clean second machine. Only afterward stage/test the full OpenDIA-engine AppImage, including models, runtime library/licence checks and real mzML/PQP and FASTA analyses.

### Explicitly deferred work

- Scored peak boundaries and apex until feature/RT identity is verifiably linked to an authoritative OSW/OSWPQ feature row.
- On-demand raw-file extraction, full Skyline-like analyte tree, fragment-specific transition filtering beyond saved trace metadata, remote web operation, prediction-cache UI and optional LLM integrations.
- Cross-platform installers and AppImage release/portability certification.

**Working state:** This is an **implementation candidate**, not yet an accepted/scientifically validated release. Preserve existing v8 packages/history and confirm genuine Linux workstation tests in the next turn.


---

## 18. v10 interactive chromatograms / large-XIM follow-up — 2026-10-09

### User-provided acceptance evidence and feedback

Four GUI screenshots demonstrate the v9 overlay **compiled and ran on the user's Linux workstation**, including:
- Results-linked feature with real `precursor_id=8`, `feature_id=5068497022056909914`, run from PXD017703 and 10 XIC traces, zero invalid arrays, and visible chromatographic peaks.
- Standalone Chromatograms opening the same run's `.chrom.xic`, manually searching a peptide and successfully rendering 10 XIC traces.
- Another Results feature with `precursor_id=46`, `feature_id=4934411738922079679`, for which the matching `.mobi.xim` reported **“Trace file exceeds the two-million-row scan limit.”** This is a guardrail limit, not evidence that the specimen is corrupt.
- An earlier assistant-generated *illustrative* Skyline-like docked plot, not an implemented screenshot, which motivates improved interactions and visuals. Its simulated traces must not be interpreted as real scientific data.

Eight requested improvements: first-load speed; greater visual fidelity to the proposed scientific inspector; interactive focus/hide/zoom/pan/hover with open-circle measured samples; numeric dynamic axes; retention of Results and standalone viewer state on workspace switching; simultaneous XIC/XIM; solving the XIM scan-limit issue; taller default dock.

### Exact implementation baseline

The authoring sandbox extracted `opendia-gui-source-20261009-201041.tar.gz`, then **applied the exact v9 overlay** (`opendia-gui-v9-trace-linked-overlay-20261009.tar.gz`) before editing. It consulted the updated v9 handoff and the four screenshots. No actual saved XIC/XIM Parquet specimens were supplied in this follow-up, so file-level numerical and runtime benchmarks remain workstation-only.

### Changes delivered in the v10 overlay

1. **Rust selective two-phase Parquet read (`src-tauri/src/traces.rs`)**: scan identity columns first, and only decode selected binary arrays in row groups with matching identities. All ambiguity/run/feature checks are retained; no guessing or approximate identities. Where `PRECURSOR_ID` Parquet row-group statistics are **exact**, skip groups whose min/max conclusively exclude the selected precursor. If statistics are missing, incomplete, unsupported or inexact, scan the group rather than assuming absence. This is an optimisation only; matching semantics are unchanged.
2. **XIM scan ceiling**: increase the bounded identity-scan safety limit from **2 million to 25 million** rows. This should remove the observed hard failure for a specimen just over 2 million rows; it is NOT proof the file will load rapidly or that larger files are supported. Payload decompression/Numpress and per-array limits remain unchanged (32 MiB decoded bytes; 200,000 numerical points per array; bounded display samples).
3. **Hot response cache**: keep at most 32 recently decoded trace responses, keyed to absolute path, file length, modification time, request constraints and display limit. It accelerates repeated feature visits and tab returns. No persistent scientific cache, database or changes to extraction outputs.
4. **Shared scientific chart (`src/TracePlot.tsx`)**: numeric dynamic x/y ticks and axis labels; open-circle markers drawn at **actual returned data points**, never interpolated or invented; legend hover fades other traces; click focuses/unfocuses; per-transition eye control hides/shows; wheel zoom centred on pointer, drag pan, explicit zoom buttons/reset; hover crosshair and tooltip with source annotation, measured coordinate and intensity. Limits restrict navigation to the measured/sampled x extent. Rendering uses memoisation so pointer hover does not regenerate all polylines. Marker density is bounded on overview; zoomed views reveal more returned points. Scientific units are inherited from decoded arrays.
5. **XIC/XIM simultaneously**: the Results dock loads each kind independently so a slow/failing XIM does not suppress a successful XIC. When both matching files are present, show both charts in a responsive two-column layout by default, with a toggle to stack them. Missing files and decoding errors are shown per panel, not mistaken for zero signal.
6. **Dock height**: default open inspector height **610 px**, vertically resizable with an 88vh cap and responsive stacking; chart size accommodates the two-column layout.
7. **Workspace state**: keep standalone Chromatograms mounted but hidden while another workspace is active; its manual path/search/result, zoom and legend state survive navigation within the same application session. Keep Results mounted (as already partly implemented), avoid rescanning OSWPQ whenever `active` toggles, and do not remount the dock solely because selected result cells changed. In-session state is preserved; this does not promise persistence after application restart or close.
8. **Tests**: new `src/traceMath.ts` pure helpers and `tests/traceMath.test.mjs` verify exact nearest sample selection and constrained zoom/pan. No new npm, Rust crate or OpenMS C++ dependency; standalone/manual trace viewing preserved.

### Sandbox verification and limitations

- Authoring sandbox **19/19 JavaScript tests PASS** using temporary transpilation with globally installed TypeScript and Node's test runner (the previous 17 plus two `traceMath` tests). This is **not** `npm test` or a Vite production build.
- Source JSX/TypeScript syntax parsing for all edited TSX files and `traceMath.ts`: **PASS**.
- Packaging script `bash -n`: **PASS**; packaging itself was NOT rebuilt in this milestone.
- `npm ci --offline`: blocked by absent cached Vite package; attempted online install did not complete in the sandbox. `npm test`/`npm run build`: **not run in official form**.
- `cargo test`: **not run** (Cargo/Rust toolchain unavailable). The new row-group projection/statistics code is a **compile candidate**, not native Rust-verified in the sandbox.
- User's screenshot establishes v9 GUI XIC operation, **not** v10 native performance or XIM operation.
- No timing or comparative OpenMS full-array numerical evidence available: **do not claim instantaneous first load or scientific equivalence yet**.

### Ordered workstation acceptance sequence

1. Apply v10 overlay on a new feature branch based on the currently working v9 checkout; use `git status`, archive listing and `git diff --check` to inspect.
2. Run `npm ci`, `npm test`, `npm run build`, `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check` (or format affected Rust files), `cargo test --manifest-path src-tauri/Cargo.toml`, and `npm run tauri dev`. Fix genuine compiler failures; do not merge until these pass.
3. Load a known XIC in manual Chromatograms; confirm measured labels, numeric axes, hover points, focus/hide controls, pan, wheel zoom, reset and retention after navigating away/back.
4. Open PXD017703 Results, select the shown precursor, confirm XIC and XIM side-by-side for matched files. Verify the XIM that previously hit 2 million rows no longer fails at that cutoff. Inspect actual matches and feature-ID correctness; report empty or ambiguous matches explicitly, do not relax identity rules to make a plot appear.
5. **Time cold vs warm** XIC and XIM reads, measure peak memory and row-group counts. If first-load speed remains noticeably slow, prefer authoritative columnar Parquet predicate pushdown/row selection and an explicitly bounded per-file identity index before adding cache complexity. Do not assert performance targets without measurement.
6. Independently compare full decoded XIC/XIM numeric samples with the authoritative OpenMS readers (before 1,800-point display downsampling). Check lengths, tolerances, coordinate ordering, intensities, units and annotations. Provide representative fixtures and tests where licensing/privacy allow.
7. Validate responsiveness and state retention across selected features, run changes, empty traces and multiple output folders, with both XIC and XIM in same dock. Check keyboard controls and accessibility; cross-platform/browser support remains later.
8. After these acceptance gates, complete GUI-only AppImage compilation, native dependency inspection and clean-machine testing, then full-engine inclusion.

### Deferred and known limitations

- The current plotting interactions operate on at most **1,800 genuine sampled points per trace**. For exact full-resolution zoom, a subsequent bounded region-specific query to OpenMS/Parquet should retrieve original samples; no unmeasured intermediate points may be interpolated or presented as actual data.
- Performance first-load on XIM with millions of rows remains **unknown** until a real benchmark. The larger cap is bounded, not unconditional large-dataset support.
- Native Rust API compatibility for row-group projection/statistics needs workstation compilation before acceptance.
- Scored peak boundaries/apex, mobility-specific feature ties, and any Skyline-like hierarchy still require verified authoritative feature metadata, not inferred annotations.
- User session state is in memory; application-restart persistence is not yet implemented.
- Existing v8 AppImage proof-of-concept status, full-engine dependencies/licensing, future standalone PeptDeep predictor, remote/web API, and optional provider-neutral LLM remain as described in earlier sections.

**Current next action:** install and audit the v10 repository-relative overlay against the user's working v9 branch; run native TypeScript/Rust suites; test and time the real large `.mobi.xim`; only then decide whether an additional indexed Parquet optimisation is warranted. Preserve and update this handoff as work proceeds.


---

## 19. v11 feedback, scientific identity fix, and native inspector candidate — 2026-10-09

### Workstation evidence and feedback (authoritative user report)

The user showed the v10 Results-linked XIC with ten decoded, valid traces, dynamic x/y scales, hover inspection, a legend with hide/focus, a feature table and a side-by-side but **empty/error XIM panel**. The error was “Ambiguous mobilograms: several FEATURE_ID values match this precursor” for Results precursor 144, selected `feature_id=8486034102168147588` (PXD017703). **This is not evidence of corrupt compressed arrays.**

Workstation commands reported:
- `npm ci`: PASS, 27 packages installed, 0 vulnerabilities reported.
- `npm test`: **19/19 PASS** (official test command).
- `npm run build`: FAIL at `src/LinkedTraceDock.tsx:77`: TS18048 optional `slot.result?.traces.length > 0` potentially undefined. The successful JS tests alone do not establish production-build correctness.
- `cargo fmt`: completed without reported errors.
- `cargo test --manifest-path src-tauri/Cargo.toml`: **19/19 Rust PASS**; no doc-test failures.
- `npm run tauri dev`: Tauri/Rust/Vite started successfully.

User requests: larger annotation and axis text; shorter legend with ion annotations only; box drag zoom; larger open-circle measured samples; fix XIM; sortable feature table header with directional arrows; movable, resizable **separate window** for Selected feature inspector.

### Root cause of XIM ambiguity

The archived v10 `src/traceLink.ts` parsed `FEATURE_ID` with `Number()` and rejected values outside `Number.isSafeInteger`. The selected ID `8486034102168147588` is a valid **signed 64-bit** integer but is not safe as a JavaScript Number (`> 2^53 - 1`): the GUI silently set `featureId: null` and queried XIM by precursor alone, encountering several legitimate scored feature IDs. This was a failed **cross-language scientific identity contract**, not simply a Parquet row-scan cap. The OpenMS 3.6 XIMParquetFile API explicitly offers `getMobilograms(..., feature_id, feature_rt, ...)` and filters FEATURE_ID before binary-array decoding: <https://openms.de/documentation/classOpenMS_1_1XIMParquetFile.html>.

Fix in v11: parse `FEATURE_ID` as an exact validated decimal **string** in TypeScript; pass `featureId` as JSON string; Rust `read_linked_traces` now receives `Option<String>` and parses `i64` strictly, rejecting invalid/overflow inputs. Preserve `PRECURSOR_ID` as a bounded safe integer for now; make no cross-precursor guesses. Existing XIM row selection already matches exact `FEATURE_ID` if supplied and rejects multiple feature IDs otherwise. If no matching feature exists in the XIM, report no verified match rather than selecting an unrelated mobilogram. Further 64-bit IDs exposed elsewhere should receive equivalent audit if those IDs are used for scientific joins.

### v11 source changes

- `src/LinkedTraceDock.tsx`: TS18048 guard fixed using `(slot.result?.traces.length ?? 0) > 0`. Added optional **Pop out** action in the dock header.
- `src/main.tsx`: lightweight window route for inspector-only native Tauri WebviewWindow (no full Analysis/Results mount). Inspectors load the same `LinkedTraceDock` and verified Rust traces from the snapshot selection. Native OS title bar makes the window draggable; the window is natively resizable. In-session parent and popup are independent viewers, not bidirectionally synchronised. No new npm dependency.
- `src-tauri/capabilities/default.json`: main window gains the specific `core:webview:allow-create-webview-window` privilege. New `src-tauri/capabilities/trace-inspector.json` grants the inspector its own capability with only `core:default`, rather than granting dialog privileges.
- `src/TracePlot.tsx` and `src/styles.css`: larger SVG tick/axis/hover text, larger open-circle sample markers, legend displays only the ion/annotation suffix after the final ` · ` delimiter (full trace/peptide identity remains in title); a toggleable **box zoom** toolbar tool shows a real selection rectangle, zooms to measured x-domain bounds on release, and retains existing wheel-zoom, pan, focus/hide and reset behaviour. The box selection is purely viewport navigation; no scientific peak boundary inferred.
- `src/results.ts`, `src/ResultsExplorer.tsx`: accessible directional sort button and `aria-sort` on each feature table header, ascending/descending/off cycle, sorting the filtered **retained** table subset prior to pagination. Numeric columns are numerically ordered; 64-bit integer feature/precursor IDs are compared with `BigInt` instead of imprecise Number. Empty fields sort last. Sorting is **not** across omitted feature rows beyond the existing 150,000-row table limit; global summary statistics remain unchanged.
- Added a JS exact-feature-ID regression, a table numeric/64-bit sort regression, and a Rust signed-64-bit parse test. No OpenMS C++ scientific code or extraction/quantification changed.

### Verification scope (sandbox vs workstation)

**Authoring sandbox** recreated the actual v10 baseline by extracting `opendia-gui-source-20261009-201041.tar.gz` then applying the v9 and v10 repository-relative overlays. It inspected the user's screenshots and the exact handoff. From that baseline it authored this v11 overlay:
- `node --experimental-strip-types --test tests/*.test.mjs`: **21/21 PASS** (19 previous plus 2 new regression tests), using sandbox Node 22; independent test path, not `npm test`.
- TypeScript `transpileModule` parse diagnostics: **0** on touched TS/TSX files; this **does not** prove full static type-checking.
- `python3 -m json.tool` on both Tauri capabilities JSON files: PASS.
- `npm ci --offline`: blocked because Vite 6.4.4 is not in the sandbox cache; official `npm test` / Vite build not available here. Rust/Cargo toolchain absent; Rust changed handler and new Rust unit test are **not compiled in sandbox**.
- Actual XIM output and OpenMS native-reader numerical comparison: **not present**, so successful rendering cannot be claimed.
- Native Tauri popout: API and required capability checked against Tauri v2 reference but **not exercised on workstation yet**; UI behaviour, focus/resize, IPC access must be verified.

### Ordered workstation acceptance checks

1. Apply the repository-relative v11 overlay to **current v10 checkout**, preferably in a new local branch; inspect `git status`, `git diff --check`, and the overlay archive listing before extraction.
2. Run `npm ci && npm test && npm run build`, `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`, `cargo test --manifest-path src-tauri/Cargo.toml`, and `npm run tauri dev`. Confirm previous TS18048 is gone and no new TS/Tauri Rust compilation errors were introduced.
3. Revisit the PXD017703 selected precursor `144`, feature `8486034102168147588`; inspect the mobilogram panel. Confirm the exact ID survives the IPC boundary and either displays the matching verified XIM arrays or explicitly reports **no exact feature match** (which then requires a separate schema/identity investigation). Do not remove the ambiguity safeguard.
4. Verify ion-only legend text, readable hover annotations/axis values, measured open-circle markers, toggle box zoom (both drag directions), pan/wheel zoom and reset; check at normal zoom and side-by-side compact layout.
5. Sort each numeric/text/64-bit feature column both directions and confirm sorting occurs before pagination, selected identity is unchanged, filters still apply, and the table remains bounded to retained Results rows.
6. Click **Pop out** to open a separate native inspector window, drag it via OS title bar and resize it, verify XIC and XIM load and are independently interactive; close and reopen, leaving the Results selection intact. Confirm no Tauri permission denied events; the popup must not launch a second OpenDIA analysis.
7. Perform exact full-array numerical comparisons (XIC/XIM) with authoritative OpenMS, including Numpress float tolerances and array metadata. Profile remaining cold-XIM latency and investigate indexing only if measured; do not relax scientific identity to increase matches.
8. Complete GUI-only and full-engine AppImage builds on Linux plus clean-machine portability/licence audits. These remain experimental and **not release validated**.

**Current state:** v11 is a sandbox-checked source overlay candidate, not yet a workstation-validated build or a proven successful XIM scientific link. The authoritative handoff includes all history, constraints, previous versions and this acceptance plan.

---

## 20. v12 — shared ion legend, cursor-specific hover, plot export, virtual scroll, and AppImage build (2026-10-09)

### User-provided workstation evidence (not sandbox-generated)

- User confirmed v11 displays **both linked chromatogram (XIC) and mobilogram (XIM)** for an exact scored feature, with ten XIC traces and twelve XIM trace rows and no invalid arrays in the pictured selection. This supersedes the v11 ambiguity concern as an observed working case; numerical comparison of full arrays with OpenMS remains pending.
- The XIM screenshot shows repeated visible ion labels (e.g. some y ions). Equal `ANNOTATION` text **does not prove identical source data**: an XIM row can differ by `TRANSITION_ID`, `FEATURE_ID`, `FEATURE_RT`, `MS_LEVEL`, `MOBILOGRAM_TYPE`, `TRANSITION_ORDINAL`, etc. The current archive does not contain the actual PXD017703 XIM to compare hashes, lengths and exact decoded arrays. Do not silently drop rows or claim data corruption.
- The workstation successfully built a **GUI-only AppImage** at `src-tauri/target/release/bundle/appimage/OpenDIA_0.1.0_amd64.AppImage`, reported size **82.66 MiB**. **Packaging succeeded, but execution on Ubuntu and portability have not been reported as tested.** No claim is made for a bundled full OpenDIA engine, clean-machine operation, vendor-reader dependencies, or licences.
- The repository was not yet Git-initialised. Before applying further overlays, initialise a new `main` branch, confirm `.gitignore` excludes generated artifacts (`node_modules`, `dist`, `src-tauri/target`, AppImages), `git add .`, commit the working v11 state. Future guidance must give explicit `git add`/`git commit` commands.

### Requests and v12 implementation candidate

1. **Smaller points and cursor-anchored inspection:** SVG markers reduced to radius 2.3 (or 3 for focused ions), with a larger picked point. Crosshairs follow cursor X and Y in plot space. The tooltip follows the cursor and picks the closest **actual decoded measurement** by 2D screen-space distance (28px threshold), instead of choosing the maximum-intensity trace at the same X. Away from sampled data it shows cursor coordinates without claiming a measured point. `nearestScreenPoint` is now tested in `tests/traceMath.test.mjs`.
2. **One shared ion legend:** combined XIC/XIM controls live in `LinkedTraceDock.tsx`: labels are distinct ion annotations, colors are consistent between charts, and focus/hide/hover apply to both. Source rows and decoded arrays remain unchanged. The `×n` flag indicates the largest row multiplicity of that annotation **within a modality**, not the sum across XIC+XIM; this is not proof of identical arrays. Standalone manual viewing keeps a local legend.
3. **Less redundant text:** removed “Matching / Displayed / Invalid” diagnostic headings; each linked panel now uses icon + “Extracted ion chromatograms” or “Ion mobilograms” and a separate selected peptide/charge plot title. The per-file provenance remains shown under each panel.
4. **SVG and PNG exports:** each plot has two buttons to save the current zoom and visibility state. SVG is self-contained with a vector plot, ion-color legend, numeric axes and title. PNG is rendered from this same SVG using the standard browser Canvas, at 2400px width. No dependencies added. Browser/Tauri WebKitGTK `download` handling and actual files must be tested on workstation; success is not yet claimed. Rendered data are display-downsampled, **not full-resolution source arrays**.
5. **Results scrolling rather than page buttons:** retained rows (up to the existing **150,000** per loaded TSV) are filtered/sorted once and displayed through a scrollable viewport with ~52 DOM rows and spacer rows. The count of all exported TSV rows still powers global QC; rows beyond the bounded retention are **not** accessible via this view. This is not full-dataset streaming, and UI language explicitly states the limitation. No scientific feature data are invented or dropped from summary statistics.
6. **Git hygiene:** `.gitignore` additionally excludes `*.AppImage` and `*.tar.gz`. Avoid committing large releases or original experimental data accidentally. The GUI remains unaffected by these exclusions.

### Features intentionally deferred (scientific fidelity first)

- **Unfiltered ranked feature explorer:** Do **not** load an entire 530k-feature workflow into React or equate the filtered `*.results.tsv` with all scored features. Build a read-only, on-demand OSW/OSWPQ feature query in the existing Rust scoring backend, initially rank 1, preserving exact feature/precursor/run IDs, target/decoy flags, scoring provenance, available `d_score` and q-value/m-score. Require score-column/schema audit and run/feature identity cross-check before linking XIC/XIM. Include below-1%/5%-FDR entries with prominent status; do not label them accepted identifications. Reuse the existing scored workflow reader where possible; avoid a second incompatible score pipeline. Measure query performance and bound memory.
- Diagnose repeated XIM annotations by inspecting the source specimen's metadata (`FEATURE_ID`, `FEATURE_RT`, `MOBILOGRAM_TYPE`, `MS_LEVEL`, `TRANSITION_ID`, `TRANSITION_ORDINAL`, `ANNOTATION`) and full decoded arrays, then compare with the OpenMS `XIMParquetFile` reader. If rows are truly identical in both identity and measured values, decide explicitly whether **display-only** collapsing is scientifically appropriate; never silently discard them.
- Native filesystem save dialogues and platform-specific AppImage download behaviour are not verified. If `<a download>` is intercepted by the Tauri WebView, use the existing Tauri file-dialog capabilities plus a minimal filesystem backend rather than introducing a general export framework.
- Full-dataset queries and full-resolution region-specific XIC/XIM zoom are separate future milestones. Do not claim that viewport-only downsampling supplies unobserved points.

### Verification performed in authoring sandbox

- Applied exact uploaded original GUI archive and successive v9, v10, v11 source overlays before editing. Source changes are limited to React/TypeScript/CSS/test/docs/gitignore; **no Rust or OpenMS C++ modifications**.
- `node --experimental-strip-types --test tests/*.test.mjs`: **22/22 PASS**, including new pointer 2D nearest-sample test. This is a sandbox alternative, **not** official `npm test`.
- Global TypeScript `transpileModule` syntax checks of changed TS/TSX: **PASS**. **Full `tsc --noEmit`, Vite build and native Tauri execution are unverified in this sandbox** because exact npm dependencies and Rust toolchain are unavailable.
- `npm ci` did not complete in the sandbox (package cache/network unavailable). Do not present this as a workstation build failure.
- The source archive does not include actual saved XIC/XIM data, so there has been no new native OpenMS numeric reference check and no direct validation of duplicate XIM array identity.

### Workstation next steps (ordered)

1. `git init -b main`, inspect `.gitignore`, make the **working v11 baseline** commit, then create branch `feature/gui-trace-usability-v12` before applying the repository-relative v12 overlay. Use explicit `git add` and `git commit` commands.
2. Run `npm ci`, `npm test`, `npm run build`, `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`, `cargo test --manifest-path src-tauri/Cargo.toml`, `npm run tauri dev`.
3. Inspect shared-legend grouping for XIC+XIM, verify mouse hover picks actual neighbouring peaks at different y values, compare exported SVG/PNG appearance and ensure they match the current zoom/hidden ions. Test SVG/PNG download specifically in the Tauri WebView and after AppImage launch.
4. Scroll and sort large filtered Results rows (up to retained bound) and verify row identity when selecting/linking features; ensure the table remains responsive and global results counts are unchanged.
5. For the existing GUI-only AppImage: `chmod +x src-tauri/target/release/bundle/appimage/OpenDIA_0.1.0_amd64.AppImage && src-tauri/target/release/bundle/appimage/OpenDIA_0.1.0_amd64.AppImage`; capture stdout/stderr. If FUSE mount fails try `--appimage-extract-and-run`, recording that this is a fallback only. Ensure GUI-only package can select a compatible external OpenDIA binary, then test a separate clean Linux machine.
6. Gather a few XIM `FEATURE_ID`/`TRANSITION_ID`/annotation rows and original arrays to investigate duplicate source rows, and compare full XIC/XIM decoding numerically against OpenMS.
7. Design and implement the bounded, scored-workflow rank-1 feature query before offering arbitrary beyond-FDR results in the Results table; do not bulk-load scoring tables into React.
8. After successful GUI-only run/portability, audit engine-inclusive AppImage and redistributable dependencies.

**Current state:** v11 successful XIC+XIM rendering is user-confirmed, and GUI-only AppImage is built. v12 is a sandbox-tested frontend overlay candidate pending production build, native SVG/PNG export, scientific XIM duplicate assessment and scored-feature query design. Preserve all prior scientific correctness and cross-platform constraints above.


---

## 21. v12.1 — workstation build regression and AppImage GStreamer startup (2026-10-09)

### New workstation evidence

- `git init -b main`, `git add .`, initial commit **`ce2589b`** (`Initial OpenDIA GUI with interactive trace inspector`) completed successfully. The `git diff --cached --check` message about a trailing blank line in `src/main.tsx` was a non-fatal whitespace finding, not a Git failure. Repository ignores `node_modules`, `dist`, `src-tauri/target`, generated packaging configuration and staging files.
- The user created and switched to **`feature/gui-trace-usability-v12`** and applied the original v12 overlay (SHA-256 `b2e6115628349ac4853a22d2209005d4e2ef681d1615a9170270d14c435b7c27`). The original v12 files have **not been shown committed**; the v12.1 overlay should be applied on this branch and staged together with the earlier v12 changes.
- Workstation `npm ci` succeeded with no reported vulnerabilities, `npm test` **22/22 PASS**, `cargo test` **20/20 PASS**, and `npm run tauri dev` launched. These do not imply `npm run build` passed.
- Workstation `npm run build` failed at TypeScript, with **15 errors** concentrated in `src/ResultsExplorer.tsx`: MatrixPlots incorrectly used `tableScrollRef`, `setTableScrollTop`, `rowHeight`, `bottomRows`, and `data.columns`; the outer ResultsExplorer also referenced an undefined `matrix` variable. These errors arose in the v12 virtual-scrolling overlay; they do not indicate invalid scientific data.
- The already-built **GUI-only AppImage** (~82.66 MiB) exited on Ubuntu with `GStreamer element appsink not found. Please install it.` Therefore **packaging completes, runtime launch fails**; this must not be described as AppImage tested/portable.

### Root cause and minimal source corrections

1. `src/ResultsExplorer.tsx`: restore the original, non-virtualized **MatrixPlots** run summary table. Feature-row virtualization belongs solely in the separate filtered feature table. Remove the accidentally injected matrix summary references to feature-table hooks/data and restore `const matrix = matrices[level];` in `ResultsExplorer` before rendering. Keep v12 scrollable/virtualized feature table, sorting, selection and trace linking unchanged.
2. `scripts/build-appimage-poc.sh`: set Tauri's documented `bundle.linux.appimage.bundleMediaFramework=true` in **both GUI-only and full-engine generated local bundle configurations**. The default is `false`, and some Tauri AppRun/GStreamer configurations hide the system plugin directory, causing the exact `appsink` startup error even when Ubuntu has `gstreamer1.0-plugins-base`. Bundling is an **implementation candidate**, not a confirmed runtime resolution; increases bundle size and requires a multimedia-plugin licensing/dependency audit.
3. `scripts/test-packaging-poc.sh`: assert the GStreamer bundling option is enabled for both packaging modes. No separate packaging framework, Rust backend change or scientific OpenMS change.

### Sandbox checks for v12.1

- `node --experimental-strip-types --test tests/*.test.mjs`: **22/22 PASS** (independent alternative to project `npm test`).
- TypeScript TSX `transpileModule` syntax check of corrected `src/ResultsExplorer.tsx`: **PASS (zero syntax diagnostics)**.
- `bash -n` on AppImage scripts: **PASS**.
- `scripts/test-packaging-poc.sh`: **GUI_ONLY_STAGING=PASS; FULL_MODE_STAGING=PASS**, including both media-bundling assertions.
- `npm run build` in this sandbox: **not completed**. Local authoring `node_modules` had missing TypeScript type packages, and `npm ci --offline` could not obtain uncached Vite. The user's real workstation, not this sandbox, is the source of native compile/runtime acceptance.
- **Rebuilt AppImage was not generated or executed in the sandbox**; all runtime/multimedia interoperability is unverified. No XIC/XIM scientific logic changed.

### Workstation acceptance and subsequent work

1. On the existing v12 branch apply the v12.1 repository-relative overlay. Run `git diff --check`, `npm ci`, `npm test`, and crucially **`npm run build`**. Check the Results table virtual scroll, Quantification QC matrix summary, selection/linking, pop-out XIC/XIM, and SVG/PNG exports.
2. Run `scripts/test-packaging-poc.sh` and then `scripts/build-appimage-poc.sh` to produce a **new** GUI-only AppImage; an already-created AppImage is not changed by a source patch. Test actual launch from a terminal and use `scripts/verify-appimage-poc.sh` for structural extraction checks. If it fails, run `gst-inspect-1.0 appsink` on the host, inspect AppImage's extracted GStreamer plugin directory, review `GST_PLUGIN_SYSTEM_PATH_1_0` behaviour, and capture log output. Installing host `gstreamer1.0-plugins-base` helps only if missing, and need not fix a bundled core/plugin mismatch. See Tauri's configuration reference and the Tauri AppImage issue #15665.
3. Commit **v12 and v12.1** together using exact path-based `git add`, then `git commit`. Keep commits focused and never commit `node_modules`, `dist`, `src-tauri/target`, or run data.
4. Continue investigating XIM duplicate annotation identities via actual source Parquet metadata and numerically verified OpenMS arrays, and build a bounded OSW/OSWPQ rank-1 explorer for below-threshold scored features. The v12.1 hotfix does not alter scoring, trace decoding, identity matching or filtering.
5. Clean-machine AppImage testing, cross-platform packaging, multimedia/vendor licence audit and OpenMS numerical equivalence remain open release gates.
