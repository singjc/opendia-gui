# Changelog

Notable changes to the OpenDIA app and the OpenDIA engine package. Add entries under
**Unreleased** as you work; publishing a release turns them into a dated section and adds the
list of commits automatically (see [RELEASING.md](RELEASING.md)). App releases are `[x.y.z]`,
engine releases `[engine x.y.z]`. Versions follow [semantic versioning](https://semver.org).

## [Unreleased]

### Added

- Engine 0.4.0 is built from OpenMS `4a474c8aa27f69867a890b90d77ff51f24f3e643`, which adds a survey-first run stage, razor protein groups with a peptide log-odds protein score and pruning of run-stage windows, and makes GBM prediction and fit faster.
- Engine 0.4.1 is built from OpenMS `1791222dbe4651eaacd26a79ffa7262742217c9d`, which analyses one run at a time with 16 threads by default and needs less run-stage time and memory, with the same results.

### Changed

### Fixed

## [engine 0.4.1] - 2027-01-01

Built from OpenMS [1791222dbe](https://github.com/OpenMS/OpenMS/commit/1791222dbe4651eaacd26a79ffa7262742217c9d).

### Commits

- Prepare engine 0.4.1 (OpenMS 1791222) (022c3b0)

Full list of changes: https://github.com/singjc/opendia-gui/compare/engine-v0.4.0...engine-v0.4.1

## [engine 0.4.0] - 2026-12-30

Built from OpenMS [4a474c8aa2](https://github.com/OpenMS/OpenMS/commit/4a474c8aa27f69867a890b90d77ff51f24f3e643).

### Commits

- Prepare engine 0.4.0 (OpenMS 4a474c8) (b2a31bf)
- Prepare engine 0.3.1 and worker 0.5.2 releases (5254d33)

Full list of changes: https://github.com/singjc/opendia-gui/compare/engine-v0.3.1...engine-v0.4.0

## [engine 0.3.1-anchor-s2] - 2026-12-22

Built from OpenMS [9e98f7b7d4](https://github.com/singjc/OpenMS/commit/9e98f7b7d4f890fb2d8cee426436e790d918f497).

### Commits

- [INTERNAL] Engine: package survey anchor S2 (e8277df)
- Dev engine survey1: survey RT refinement (f08058f)
- Dev engine anchor2: lone last run takes every thread (822573b)
- Dev engine anchor1: anchor RT refinement + cross-run population option (16cd172)
- Dev engine anchor1: RT refinement from calibration anchors (8a466aa)
- Dev engine speed6: restore parallel GBM held-out prediction (0f7cf77)
- Dev engine speed5: bounded interference groups (33e1a61)
- Dev engine speed4 (71df9b5)
- Dev engine speed3 (a103537)
- Dev engine speed2 (d4917f7)
- Dev engine: OpenDIA speed branch (not for release) (cc9294b)
- Prepare engine 0.3.1 and worker 0.5.2 releases (5254d33)

Full list of changes: https://github.com/singjc/opendia-gui/compare/engine-v0.3.1...engine-v0.3.1-anchor-s2

## [0.5.2] - 2026-12-20

### Commits

- Correct engine 0.3.1 changelog and release source (129224a)
- Prepare engine 0.3.1 and worker 0.5.2 releases (5254d33)
- benchmarks: publish OpenDIA 0.3.0 Codon results (3212f15)
- benchmarks: note the container and the empty prediction store for engines from 0.3.0 (f5f30db)

Full list of changes: https://github.com/singjc/opendia-gui/compare/v0.5.1...v0.5.2

## [engine 0.3.1] - 2026-12-19

Built from OpenMS [f40b97a8f5e722b027bffa72b165520bc463f3e6](https://github.com/OpenMS/OpenMS/commit/f40b97a8f5e722b027bffa72b165520bc463f3e6).

The OpenMS update includes speed improvements used by the OpenDIA engine.

Full list of changes: https://github.com/singjc/opendia-gui/compare/engine-v0.3.0...engine-v0.3.1

## [0.5.1] - 2026-12-13

### Added

- `opendia-worker update` installs the newest `opendia-worker` in place of the running one (SHA-256 checked, started
  once before it replaces anything) and restarts the running OpenDIA with the same port and link. **Update now** in
  the web app's update notice does the same, instead of opening the releases page. `--check` only tells.

### Fixed

- An engine installed by `opendia-worker install-engine` is found even when it could not be added to PATH (for
  example on a full home quota): the worker and a second `install-engine` no longer install it again.

### Commits

- Release 0.5.1 (75c0728)
- opendia-worker update: self-update in place and restart with the same link; Update now in the app (a8807f5)
- Find an installed engine without its PATH link (full home quota) (170b3a3)

Full list of changes: https://github.com/singjc/opendia-gui/compare/v0.5.0...v0.5.1

## [0.5.0] - 2026-12-13

### Added

- Prediction store: installing the OpenDIA engine (`opendia-worker install-engine`, **Install OpenDIA**) also downloads
  a prefilled store of PeptDeep predictions for the human proteome, so the first human FASTA search predicts
  nothing. It comes per instrument (timsTOF 0.56 GB, Thermo 0.48 GB, both 0.98 GB): `--instruments` or the checkboxes
  in the app choose, and another instrument can be added to the same store later. **Scientific settings > Library
  prediction > Prediction store** shows what is installed and adds instruments, in the desktop app too; below a FASTA,
  the app offers the store for the instrument of your runs when it is missing. `--prediction-store DIR` chooses its folder (for clusters: one that compute nodes see); the engine remembers
  it for analyses and job scripts. A folder that cannot be written gives an error that says what to do; the engine
  still installs.

### Changed

- Engine 0.3.0: OpenMS develop cfcbe55 (OpenDIA with the shared prediction store). Engine releases no longer
  replace the app release as Latest, which the desktop app's updater reads.

### Fixed

- The Linux engine runs on clusters with RHEL/Rocky/Alma 8 and newer (built on manylinux_2_28, glibc 2.28). The
  engine 0.2.0 needed glibc 2.38 and did not start there.

### Commits

- App 0.5.0: prediction store install and management (82d6cb6)
- Engine CI: clone vcpkg authenticated, with retries (96cc939)
- Engine CI: retry configure after a vcpkg download error (ba96a98)
- Engine CI (manylinux): bison 3.8 for thrift, ninja on PATH (cd0b1d7)
- Prediction store in the app: Scientific settings panel, FASTA hint, desktop installer; worker endpoints (ad12aeb)
- Engine CI: manylinux tools (perl), cache paths inside the container (e17438b)
- Engine: build Linux on manylinux_2_28 (glibc 2.28) so it runs on RHEL/Rocky clusters; verify on AlmaLinux 8 (3546b65)
- Prediction store per instrument: parts, --instruments, add another instrument later (5c265c1)
- Engine 0.3.0 (OpenMS cfcbe55) with the human prediction store, installed with the engine (17e587a)

Full list of changes: https://github.com/singjc/opendia-gui/compare/v0.4.1...v0.5.0

## [engine 0.3.0] - 2026-12-13

Built from OpenMS [cfcbe55ac8](https://github.com/OpenMS/OpenMS/commit/cfcbe55ac87dd4011ce2935275368702344fc8a3).

### Commits

- Engine CI: clone vcpkg authenticated, with retries (96cc939)
- Engine CI: retry configure after a vcpkg download error (ba96a98)
- Engine CI (manylinux): bison 3.8 for thrift, ninja on PATH (cd0b1d7)
- Engine CI: manylinux tools (perl), cache paths inside the container (e17438b)
- Engine: build Linux on manylinux_2_28 (glibc 2.28) so it runs on RHEL/Rocky clusters; verify on AlmaLinux 8 (3546b65)
- Prediction store per instrument: parts, --instruments, add another instrument later (5c265c1)
- Engine 0.3.0 (OpenMS cfcbe55) with the human prediction store, installed with the engine (17e587a)

Full list of changes: https://github.com/singjc/opendia-gui/compare/engine-v0.2.0...engine-v0.3.0

## [0.4.1] - 2026-12-10

### Fixed

- Results of large analyses load. For 9 runs with 19 million reported rows, the results table took hours to
  index; it now takes minutes once, and its overview is stored with the index. Calibration plots no longer
  exceed the worker's 16 MB response limit (anchor peptides are an even sample across runs; the table says so).
  The score plot reads only the run winners of the QPX feature view, instead of refusing views with more than
  30 million candidate rows.

### Commits

- Version 0.4.1 (12c4b8b)
- Load large analyses: fast Results index, bounded calibration response, columnar QPX score reader (a36c631)

Full list of changes: https://github.com/singjc/opendia-gui/compare/v0.4.0...v0.4.1

## [0.4.0] - 2026-12-10

### Added

- Scientific settings now include cross-run retention-time search and inference of peptidoforms, with controls for sharing fragment-ion evidence and reporting localized sites.

- Desktop app: **Install and restart** in the update notice downloads the new version, checks its
  signature, installs it and restarts OpenDIA (Windows, macOS and the Linux AppImage; a `.deb` install keeps
  **Download**). Releases attach signed update files and `latest.json`.

### Changed

- Analysis settings show the allowed range beside invalid numbers. A q-value must be between 0 and 1, inclusive, before an analysis can start.

### Fixed

- Desktop app: web links ("What is new" and "Download" in the update notice, help and usage pages)
  did nothing. They now open in the system web browser.

### Commits

- Version 0.4.0 (4a80107)
- Expose cross-run retention time and peptidoform inference settings (f8375a5)
- Install signed desktop updates in-app and validate analysis settings inline (018b7ac)
- Test: read sources from the working directory (f5e2051)
- Desktop: open web links in the system browser (update notice links did nothing) (7063172)

Full list of changes: https://github.com/singjc/opendia-gui/compare/v0.3.0...v0.4.0

## [0.3.0] - 2026-12-10

### Added

- Web version: without OpenDIA on the computer, the Analysis page shows **Install OpenDIA on this
  computer**. On Linux and macOS it gives one terminal command (`curl -fsSL …/install.sh | sh`) that
  installs `opendia-worker` and the engine, starts OpenDIA and opens it in the browser. It also
  links to the desktop app for the system (the installer on Windows).
- `opendia-worker start --open` (also `run` and `status`) opens the app in the browser of this
  computer.
- Web version: when OpenDIA runs on this computer but the page has no key, **Connect this page**
  asks OpenDIA to open the web app with its key in a new tab (desktop sessions only). The page
  keeps the key for the next visit and forgets it when OpenDIA starts again with a new key. The
  install panel is hidden while the page is connected.

### Fixed

- `opendia-worker` finds an engine that was installed with `OPENDIA_BIN_DIR` set.

### Commits

- Release 0.3.0 (e761dbd)
- Install panel: clear button to find an installed OpenDIA (c4972c3)
- Web app: find OpenDIA on this computer, Connect this page, keep the key for the next visit (8f91206)
- Install panel: look up the desktop download only on click (no remote request on page load) (d104165)
- Pages: deploy automatically on pushes that change the web app (0024369)
- Changelog: engine found in OPENDIA_BIN_DIR (2d285df)
- Web version: one-step install of OpenDIA (install.sh, Install panel, opendia-worker --open) (c5d20af)

Full list of changes: https://github.com/singjc/opendia-gui/compare/v0.2.0...v0.3.0

## [0.2.0] - 2026-12-10

### Added

- Update notices: a banner (and a dot next to the version in the sidebar) when a newer desktop app,
  `opendia-worker` or engine is available. The web version can update the engine from the banner. The app asks
  GitHub at most once a day. Turn it off in the banner, in the Usage statistics card, or with
  `OPENDIA_NO_UPDATE_CHECK=1` on the worker's computer ([docs/GUI.md](docs/GUI.md#updates)).
- Usage statistics: the record has the CPU time of the analysis (`cpu_seconds`). The usage page shows the number
  of runs, the mean time per run, CPU efficiency and peak memory, in total and for each engine version and PXD ID.

### Changed

- Usage and benchmarks: the totals (analyses, computers) and the public datasets (PXD IDs) show at any number of
  computers. The other groups still need records from 5 computers.
- Engine package: in a Slurm job, the `OpenDIA` command waits up to 5 s for the usage record to be sent, because
  Slurm stops the processes of a job when it ends. [docs/TELEMETRY.md](docs/TELEMETRY.md#slurm-and-containers)
  explains Slurm, containers and compute nodes without internet access.

### Commits

- Release 0.2.0 (engine and app): OpenMS 841b3a7ab0 (Bruker calibration without the SDK), update notices, CPU time in usage statistics (859607a)
- Update notices: banner and sidebar dot for a newer desktop app, opendia-worker or engine (daily GitHub check, engine update from the banner, OPENDIA_NO_UPDATE_CHECK) (d5ad5ce)
- Usage statistics: CPU time in the record (app and launcher, days in OpenMS durations); usage page shows runs, time per run, CPU efficiency and peak memory (7a9918c)
- Changelog: usage totals and public datasets at any install count (e349e46)
- Usage totals and the public datasets table show at any number of installs; other groups keep the 5-install minimum (be42ef6)
- Engine launcher: wait up to 5 s for the usage record in Slurm jobs; docs for Slurm, containers and offline nodes (ca66898)
- Benchmarks: diaPASEF results of engine 0.1.0-alpha.3 (be78fb7)
- Release 0.1.0 (engine and app): first full release, same OpenMS commit as 0.1.0-alpha.3 (13de741)
- Release 0.1.0-alpha.4 (engine and app): same OpenMS commit, launcher with usage statistics (16efae2)
- Engine launcher: anonymous usage record after command-line analyses (mode cli) (7ea0794)
- Stages tab: hover tooltip with the time and share of every part of the bar (a189f0e)
- Benchmarks: time of each OpenDIA stage from the log (library, passes per run, reports), Stages tab with stacked bars (0960fe5)
- Benchmarks: CPU time, threads and CPU efficiency in each record (added to the existing results), shown on the page (3efe59a)
- Benchmarks: threads from the job's CPUs (-t<n> folders when not 16), job memory as -memory_limit (5f5af74)
- Results > Calibration: precursor (MS1) mass accuracy (errors of the anchors, model, window) and MS1 columns in the run table (146a168)
- Usage and benchmarks: newest results first in the tables (65d2ec8)
- Browser preview: deploy-pages v5, upload-pages-artifact v5, configure-pages v6 (deploy-pages v4 no longer finds the artifact) (7062dfb)
- Link the Usage and benchmarks page from the README (badge and docs list) and name it in the app (73cf969)
- Benchmarks: 0.1.0-alpha.3 results for the Exploris and Astral sets (1379dd2)

Full list of changes: https://github.com/singjc/opendia-gui/compare/v0.1.0-alpha.3...v0.2.0

## [engine 0.2.0] - 2026-12-10

Built from OpenMS [841b3a7ab0](https://github.com/OpenMS/OpenMS/commit/841b3a7ab09503a34c879e6ef49d2db3eaeca6f5).

### Commits

- Release 0.2.0 (engine and app): OpenMS 841b3a7ab0 (Bruker calibration without the SDK), update notices, CPU time in usage statistics (859607a)
- Usage statistics: CPU time in the record (app and launcher, days in OpenMS durations); usage page shows runs, time per run, CPU efficiency and peak memory (7a9918c)
- Engine launcher: wait up to 5 s for the usage record in Slurm jobs; docs for Slurm, containers and offline nodes (ca66898)
- Release 0.1.0 (engine and app): first full release, same OpenMS commit as 0.1.0-alpha.3 (13de741)
- Release 0.1.0-alpha.4 (engine and app): same OpenMS commit, launcher with usage statistics (16efae2)
- Engine launcher: anonymous usage record after command-line analyses (mode cli) (7ea0794)
- Engine smoke test: the calibration error also shows that the .raw run was read (the engine no longer names the failed run) (a6e86f8)

Full list of changes: https://github.com/singjc/opendia-gui/compare/engine-v0.1.0-alpha.3...engine-v0.2.0

## [0.1.0] - 2026-12-10

### Added

- Results > Calibration: the precursor (MS1) mass accuracy of each run, with the mass errors of the anchors, the
  fitted model and the accepted window, and the MS1 offset and window in the table of all runs (engines from
  0.1.0-alpha.3).
- Engine package: the `OpenDIA` command on Linux and macOS sends the same anonymous usage record after each
  analysis, with `mode` `cli`. A notice shows on the first analysis. `OPENDIA_TELEMETRY=0` or `DO_NOT_TRACK=1`
  turns it off, and `OPENDIA_PXD` adds a PXD ID ([docs/TELEMETRY.md](docs/TELEMETRY.md#command-line)).

### Changed

- Usage and benchmarks: the tables show the newest results first.
- Usage and benchmarks: CPU efficiency, and a Stages tab with the run time of each part of an analysis.

### Commits

- Release 0.1.0 (engine and app): first full release, same OpenMS commit as 0.1.0-alpha.3 (13de741)
- Release 0.1.0-alpha.4 (engine and app): same OpenMS commit, launcher with usage statistics (16efae2)
- Engine launcher: anonymous usage record after command-line analyses (mode cli) (7ea0794)
- Stages tab: hover tooltip with the time and share of every part of the bar (a189f0e)
- Benchmarks: time of each OpenDIA stage from the log (library, passes per run, reports), Stages tab with stacked bars (0960fe5)
- Benchmarks: CPU time, threads and CPU efficiency in each record (added to the existing results), shown on the page (3efe59a)
- Benchmarks: threads from the job's CPUs (-t<n> folders when not 16), job memory as -memory_limit (5f5af74)
- Results > Calibration: precursor (MS1) mass accuracy (errors of the anchors, model, window) and MS1 columns in the run table (146a168)
- Usage and benchmarks: newest results first in the tables (65d2ec8)
- Browser preview: deploy-pages v5, upload-pages-artifact v5, configure-pages v6 (deploy-pages v4 no longer finds the artifact) (7062dfb)
- Link the Usage and benchmarks page from the README (badge and docs list) and name it in the app (73cf969)
- Benchmarks: 0.1.0-alpha.3 results for the Exploris and Astral sets (1379dd2)

Full list of changes: https://github.com/singjc/opendia-gui/compare/v0.1.0-alpha.3...v0.1.0

## [engine 0.1.0] - 2026-12-10

Built from OpenMS [867bb4a556](https://github.com/OpenMS/OpenMS/commit/867bb4a55613e5113fc7dd44a98f6ab30c70c5dc).

### Commits

- Release 0.1.0 (engine and app): first full release, same OpenMS commit as 0.1.0-alpha.3 (13de741)
- Release 0.1.0-alpha.4 (engine and app): same OpenMS commit, launcher with usage statistics (16efae2)
- Engine launcher: anonymous usage record after command-line analyses (mode cli) (7ea0794)
- Engine smoke test: the calibration error also shows that the .raw run was read (the engine no longer names the failed run) (a6e86f8)

Full list of changes: https://github.com/singjc/opendia-gui/compare/engine-v0.1.0-alpha.3...engine-v0.1.0

## [0.1.0-alpha.3] - 2026-12-09

### Added

- Anonymous usage statistics, sent after each analysis (opt-out in the **Usage statistics** card of the Analysis page), with
  an optional PXD ID. [docs/TELEMETRY.md](docs/TELEMETRY.md) lists what is sent.
- The **Usage and benchmarks** page (`stats.html` on the web version): public usage totals, and the results of
  each engine on three public human, yeast and E. coli benchmark sets (identifications, entrapment FDP,
  fold changes, run time and memory).
- The BSD 3-Clause license.

### Changed

- The engine is built from OpenMS `develop` 867bb4a: a cross-run RT pass that transfers identifications
  between runs (with two or more runs), several runs analysed at the same time, inference of
  peptidoforms (`-ipf:enable`, off by default), OpenSWATH TSV libraries, and calibration and scoring fixes.

### Commits

- Engine smoke test: the calibration error also shows that the .raw run was read (the engine no longer names the failed run) (a6e86f8)
- Prepare 0.1.0-alpha.3: engine from OpenMS develop 867bb4a, changelog (aa3a94b)
- Benchmarks page: change arrows in the Latest tab against the engine before (2adf9c8)
- Benchmarks page: Latest, History, Table and Quantification tabs; box statistics and CV in the records (0d29603)
- Benchmarks: 0.1.0-alpha.2 result for the diaPASEF set (71ab99e)
- Benchmarks: 0.1.0-alpha.2 results for the Exploris and Astral sets (0e4ba60)
- Benchmarks: record the OpenMS commit of each engine and link the changes (fd0d224)
- Ignore __pycache__ (e06dec7)
- Benchmarks: Codon scripts (entrapment FDP, fold changes) and the Benchmarks section of stats.html (b0d75c1)
- Public usage page (stats.html) with totals from GET /summary on the Worker (41d5d87)
- Telemetry: send records to the deployed Cloudflare Worker (51ebc69)
- Telemetry: D1 database id (ea25397)
- Anonymous usage statistics (opt-out) with an optional PXD ID, and a Cloudflare Worker to store them (05b8ba7)
- Add the BSD 3-Clause license (c8b8991)
- Release notes: put `@name` from commit subjects in code so GitHub does not mention a user (`@rpath`) (7578fd1)

Full list of changes: https://github.com/singjc/opendia-gui/compare/v0.1.0-alpha.2...v0.1.0-alpha.3

## [engine 0.1.0-alpha.3] - 2026-12-09

Built from OpenMS [867bb4a556](https://github.com/OpenMS/OpenMS/commit/867bb4a55613e5113fc7dd44a98f6ab30c70c5dc).

### Commits

- Prepare 0.1.0-alpha.3: engine from OpenMS develop 867bb4a, changelog (aa3a94b)

Full list of changes: https://github.com/singjc/opendia-gui/compare/engine-v0.1.0-alpha.2...engine-v0.1.0-alpha.3

## [0.1.0-alpha.2] - 2026-12-07

### Added

- `opendia-worker` (Linux, macOS) now contains the `opendia-science` helper: Raw data, the
  calibration and score plots, chromatograms and spectra, **Download from UniProt** and the
  Assistant work in the web version without a local build. On Linux the helper needs Ubuntu 24.04,
  RHEL 10 or newer.

### Changed

- The engine is built from the head of OpenMS `develop` (calibration Parquet sidecars, fragment
  annotations in XIPM peak maps, faster QPX export).

### Fixed

- Switching from a spectral library to a FASTA no longer blocks the run when **Decoys** was set to
  generate new decoys: that choice only applies to spectral libraries and is now ignored for a FASTA.
- Raw data: PQP libraries without an `ANNOTATION` column (and other optional columns) open; the
  fragments are named from their type and number.
- Raw data: the peptide search in a large PQP library takes under a second (it took minutes).

### Commits

- Prepare 0.1.0-alpha.2: engine from OpenMS develop 41400f3, changelog (8667f87)
- Switching from a spectral library to a FASTA no longer blocks the run: the library decoy choice is ignored for FASTA (de5ac87)
- Raw data: peptide search in a large PQP takes under 1 s (was minutes): protein matches once, protein names only for the shown page (cef2762)
- Raw data: read PQP libraries without ANNOTATION, TYPE, ORDINAL or LIBRARY_DRIFT_TIME columns (e17d44c)
- Release worker contains opendia-science (Raw data, plots, UniProt download, assistant) (4a29f75)

Full list of changes: https://github.com/singjc/opendia-gui/compare/v0.1.0-alpha.1...v0.1.0-alpha.2

## [engine 0.1.0-alpha.2] - 2026-12-07

Built from OpenMS [41400f3abf](https://github.com/OpenMS/OpenMS/commit/41400f3abf38298f8f3c3c302e8795b695c46c69).

### Commits

- Prepare 0.1.0-alpha.2: engine from OpenMS develop 41400f3, changelog (8667f87)
- Engine (macOS): remove duplicate LC_RPATH entries that dylibbundler adds; engine workflow can attach to an existing release (59d2b87)
- Remove the outdated vendor-format notice; engine smoke test shows the output and `@rpath` libraries when the packaged OpenDIA fails to start (1146dff)

Full list of changes: https://github.com/singjc/opendia-gui/compare/engine-v0.1.0-alpha.1...engine-v0.1.0-alpha.2

## [0.1.0-alpha.1] - 2026-12-07

### Added

- Raw data: look at a peptide's precursor and fragment signal straight from the raw files (mzML,
  Bruker `.d`, Thermo `.raw`), picked from the results, the library or typed in, in one run or
  compared across runs, with the spectrum and ion mobility at any time. A run overview shows the
  run's numbers, the MS1 signal, the DIA windows of each cycle and the MS1 and MS2 spectra. Works
  in the desktop app and the web version.
- Desktop app for Linux (AppImage, `.deb`), macOS (Apple silicon) and Windows with the OpenDIA
  engine included: PeptDeep library prediction from FASTA, Thermo `.raw`, Bruker timsTOF `.d` and
  SCIEX `.wiff` input.
- Portable OpenDIA engine package for each platform, with installers that put `OpenDIA` on PATH.
- Web version: **Install OpenDIA** downloads the engine from the latest release.
- Web app on GitHub Pages: it runs analyses with OpenDIA on your computer. `opendia-worker` and
  `npm run web:local` print a web app link with a key; the page then calls OpenDIA on `127.0.0.1`.
- Analysis: with a FASTA, Scientific settings show the digestion (enzyme from the OpenMS list,
  missed cleavages, peptide length) and the modifications: buttons for carbamidomethyl (C),
  oxidation (M) and phospho (S, T, Y), any other UniMod residue modification by name, and the
  maximum number of variable modifications per peptide.
- Analysis: **Download from UniProt** builds the protein database for one or more organisms
  (common ones listed, others by name or taxonomy ID), reviewed proteins only or all, optional
  isoforms, 379 common contaminants and the iRT peptides, with protein counts before downloading.
- Assistant: answers questions by looking things up in your analysis (summary, identifications,
  proteins, peptides, settings, log, calibration) and the OpenDIA documentation, with local Ollama
  models, OpenAI-compatible APIs or Claude. Small local models no longer fail when their memory
  fills up. The same read-only tools are available to other AI apps through MCP (`--mcp`).
- Results: **Calibration** section before the identifications, with the retention time, fragment
  mass, ion mobility and peak width calibration of each run (tabs or a run list) and a table that
  compares all runs. With the new `<run>.calibration.parquet` reports it also shows the anchor
  peptides on the retention time map, the retention time error of targets against decoys, the
  measured fragment mass errors under the model, the measured ion mobility of each anchor with an
  ion mobility error plot (timsTOF), and a searchable anchor peptide table.
- Chromatograms: when comparing runs, each fragment keeps one name and colour across runs. Peak maps
  without fragment names label a fragment by its mass-calibrated m/z, which differs slightly per run;
  fragments are now matched by their library transition. Peak maps from newer OpenDIA versions name
  fragments by ion (for example y7^1).
- Results: the 1 % FDR line on the score plot is now also drawn when some high-scoring targets have no
  FDR estimate (q-value 1, e.g. N-terminally acetylated peptides without decoys); the note says how
  many.
- Engine: built from OpenMS pull request #11053 (calibration Parquet reports) plus fragment ion names in
  the peak maps (branch `feat/opendia-xipm-annotation`) until they are merged.
- Analysis: the log header shows how long the analysis has run since it was submitted, in seconds,
  minutes, hours or days (`Running for 2 h 05 min`), and the total time when it stops.
- Sidebar: CPU and memory use of the computer that runs OpenDIA (the desktop computer, or the computer
  of the web version), updated every 3 seconds.
- Web version: works through an SSH tunnel with any local port (`ssh -L 9000:127.0.0.1:8765`), so it can
  run on a workstation or cluster node and be used from your own computer. See "Run OpenDIA on another
  computer" in the GUI guide.
- `opendia-worker`: one executable (Linux, macOS) that installs the engine and runs the web version on
  a workstation or cluster node, in the background, on the first free port. It shows the `ssh` command
  and a link with a key; only that link gives access, so other users of a shared computer cannot use it.
- Web version: a new file dialog that works like the one of your system: places and recent folders,
  back/forward/up, a path bar, search, sortable Name/Type/Size/Modified columns, several runs at a
  time (Ctrl/Shift+click or taps), a file type filter, hidden files, **New folder**, keyboard control
  and a phone layout. **Add files** and **Browse…** open it, so they also work when OpenDIA runs on
  another computer; **System dialog…** in it opens the system dialog.
- **Use another computer** (sidebar, and the Pages version): paste the `opendia-worker` link or a port,
  with an optional other local port. The sidebar shows the name of the computer that runs OpenDIA.
- Results: target/decoy score plot with the 1 % FDR cutoff, all scored candidates, and the
  evidence of each identification (chromatograms, mobilograms, spectra, fragment evidence table,
  RT by ion mobility map).
- Quantification at precursor, peptide and protein level.

### Changed

- Raw data: the separate viewer for saved `.xic`/`.xim` files is gone; use Results instead.
- Works with the rewritten OpenDIA in OpenMS `develop` (December 2026): its command line, result
  tables, QPX feature files and `.xipm` peak maps.
- Plain-language labels throughout; inputs can be picked and results saved anywhere.
- Assistant page simplified: one chat card with the model choice on top and options under
  **Settings**, instead of separate context, evidence and lookup panels.

### Fixed

- Raw data: mzML files with Numpress short-logged-float intensities (for example converted timsTOF
  data) no longer fail with "Numpress array exceeds 200,000 points".

### Commits

- Engine (macOS): remove duplicate LC_RPATH entries that dylibbundler adds; engine workflow can attach to an existing release (59d2b87)
- Remove the outdated vendor-format notice; engine smoke test shows the output and `@rpath` libraries when the packaged OpenDIA fails to start (1146dff)
- Scientific settings: titled sections with separators (FASTA or library, library prediction, calibration, FDR, output and log) (6f5742a)
- Analysis: FASTA digestion and modification settings (enzyme, max variable mods, common PTM toggles, any UniMod residue modification), in the web and desktop command builders (37ca80f)
- Guided tours match the current app: UniProt download, OpenDIA program, Use another computer, Raw data runs/peptide/signal steps, quantification anchor (7bc6fb6)
- Web app on GitHub Pages runs analyses with OpenDIA on this computer: worker link with key after #, CORS for the hosted origin with header-only key (a46ee22)
- Web preview: smoke test matches the current UI; sidebar shows the real app version (bfaabf9)
- Release 0.1.0-alpha.1: alpha versions, changelog, pre-release engine fallback, alpha Pages build option (e01e974)
- mzML reader: fix swapped Numpress SLOF/PIC, read diaPASEF 1/K0 ranges and ion mobility arrays, raise Numpress point limit (c964bc3)
- Raw data: simpler run overview (stats chips, MS1 map, DIA windows of one cycle, MS1 and MS2 spectra, cycle arrows) (ff550a9)
- Raw data tab: run overview built into the raw data explorer (auto-loaded metrics, peptide marker on MS1 map, map clicks move peptide plots); remove saved .xic/.xim section (5902102)
- Raw data: Thermo .raw reader (thermorawfilereader, feature thermo), desktop raw_call command, desktop Results picker (1da7fa5)
- Raw reader: use Bruker MzCalibration table for .d m/z (same model as the OpenDIA engine) (2bb16b7)
- Raw data explorer v2: Rust raw reader (mzML, Bruker .d), peptide signal view, worker /api/local/raw (8e13fe9)
- File dialog: typing a new folder name no longer triggers list shortcuts; create once (7e8fff0)
- Web version: a file dialog that works like the system one (bccfc5f)
- Docs: Use OpenDIA on a workstation or cluster (docs/REMOTE.md) (1c7c42f)
- build-worker: refuse an opendia-science that is older than the Rust source (3d2c728)
- opendia-worker: one executable to run OpenDIA on a workstation or cluster, and Use another computer (2975f1b)
- Run timer in the log, CPU and memory use in the sidebar, SSH tunnel support for the web version (1648dde)
- Pin engine to feat/opendia-xipm-annotation 95450db9 (Parquet fragment types, OpenMS #11054) (f753903)
- Pin engine to feat/opendia-xipm-annotation f15ce43c (review fixes of OpenMS #11054) (817f4b4)
- Pin engine to feat/opendia-xipm-annotation (PR #11053 + fragment annotations in XIPM) (d0f7fe4)
- Chromatograms: match fragments across runs by transition ID so each keeps one label and colour (cc3a532)
- Calibration: no ion mobility cards or 1/K0 column for runs without ion mobility (41bdd0e)
- Calibration: one row per topic (RT, mass and peak width, ion mobility), wide calibration peptides card; pin engine to PR #11053 head ca929ee5 (e152a24)
- Calibration: label the ion mobility error window like the ion mobility plot (89ee817)
- Calibration: measured 1/K0 of anchors and an ion mobility error plot; FDR line ignores targets without an FDR estimate (3055312)
- Calibration: draw rejected anchors above the RT map line (62731b8)
- Calibration: read <run>.calibration.parquet (anchors, RT error, ppm evidence); pin engine to OpenMS PR #11053 (3325dc1)
- Results: calibration section with per-run RT, fragment mass, ion mobility and peak width plots (b95e486)
- Assistant: read-only analysis tools, tool-calling agent for Ollama/OpenAI/Claude, MCP server mode, redesigned chat UI (fbbb0c6)
- Web: show why the page could not connect to the local worker (e.g. an outdated worker) (74f6c56)
- Undo unrelated rustfmt churn in runner/scoring/traces from the UniProt commit (d93a353)
- Analysis: download the protein database from UniProt (b161516)
- docs: rewrite README, user guide, architecture and development docs, OpenDIA explainer, changelog with release automation (1f08070)
- engine: package the PeptDeep models from build/src/openms/share (current OpenMS) (c5652f2)
- README: downloads, releases and Install OpenDIA (922dde7)
- CI: choose platforms when running the engine and app workflows by hand (05ff565)
- Release CI: engine and app workflows, bundled engine, versioning, Install OpenDIA (eb13f47)
- Portable OpenDIA engine package: libraries, OpenMS data, PeptDeep models, Thermo assemblies, bundled .NET, launchers, PATH installers and smoke test (517fe98)
- Fragment evidence: fit the table, dark map background with visible peak and mobility guides (86858b1)
- All candidates: fill intensity, global q-value and shared-peptide proteins (6bf97c9)
- Score plot 1% FDR line, candidates table matches reported table, fragment evidence view (3f17427)
- CPU default, fixed OpenDIA result files, precursor quantification, tidier trace dock (160b8ef)
- Pick inputs and save results anywhere; taller chromatogram card (0f2daf1)
- Plain-language UI copy for end users (0e676d6)
- web worker: explain data-root rejections with the path, root and fix (13994a1)
- web worker: recognise OpenDIA develop result folders (.xipm, precursors/matrix tables) (0085af6)
- Score QC from OpenDIA QPX features; coarser peak-map mobilograms (969a12d)
- Support the rewritten OpenDIA CLI and XIPM peak maps (5a0af57)
- Add native and WASM full-spectrum array parity harness (28e8dd2)
- Prototype local OpenMS WASM host mount without input duplication (7a86f53)
- Refresh guided tour for Results and Raw Data Explorer (d627b7d)
- Improve raw plot axes and report MS1-based cycle time (89c3c88)
- Add RT zoom and linked MS1 isolation highlight (1714bec)
- Consolidate OpenDIA GUI through v13.36C acquisition explorer (6966fdd)
- Add multi-run XIC overlay and bounded parallel loading (d1fad7f)
- Keep OpenDIA feature tables visible while prefetching rows (95ca146)
- Start OpenDIA on Analysis in desktop and browser (5773810)
- Consolidate OpenDIA browser GUI and input table through v13.30.2 (241404c)
- Consolidate OpenDIA GUI browser worker and history through v13.30 (1404fa2)
- fix: web mode (79b9ae7)
- Add and validate local browser analysis with Bruker uploads (bbf862e)
- Add browser-safe OpenDIA preview and gated web deployment (1ccad29)
- Fix Ollama setup JSX and add frontend syntax preflight (3d2ac00)
- Add cross-platform Ollama setup and installer onboarding (e54633f)
- Add guided walkthroughs for OpenDIA workspaces (a8c230a)
- Simplify Assistant biology UI and configure Ollama output limits (4761df0)
- Automatically route biological questions to sourced protein evidence (35a5334)
- Add sourced protein research and streaming local assistant (abd1182)
- Fix Ollama model download error type inference (0230fae)
- Add Ollama model management and permissioned scientific evidence (2593aa1)
- Extend local Ollama inference timeout to five minutes (861f9b8)
- Add opt-in local and cloud scientific AI assistant (d2c93fd)
- update librs (87fdd12)
- Fix FdrPoint deserialization in scored FDR response (d010621)
- Fix scored index reuse and add sequence-level QC metrics (26cd880)
- Add scored IM boundary overlays and FDR-aware result metrics (3f5b988)
- Restore scored table UX and correct OSWPQ metadata joins (2f277b4)
- Add bounded scored-feature explorer and stored-q-value QC (422f4aa)
- Add bounded scored-feature explorer and stored-q-value QC (a0ac078)
- clean: remove handoffs (fc2024f)
- Add native trace export, feature RT overlays and column filters (2067c57)
- Add native trace export, feature RT overlays and column filters (129cc23)
- Improve trace inspection and fix Results and AppImage packaging (c398349)
- Initial OpenDIA GUI with interactive trace inspector (ce2589b)

## [engine 0.1.0-alpha.1] - 2026-12-07

Built from OpenMS [95450db9e2](https://github.com/singjc/OpenMS/commit/95450db9e2a40978b7505b51204810a3542db812).

### Commits

- Release 0.1.0-alpha.1: alpha versions, changelog, pre-release engine fallback, alpha Pages build option (e01e974)
- Pin engine to feat/opendia-xipm-annotation 95450db9 (Parquet fragment types, OpenMS #11054) (f753903)
- Pin engine to feat/opendia-xipm-annotation f15ce43c (review fixes of OpenMS #11054) (817f4b4)
- Pin engine to feat/opendia-xipm-annotation (PR #11053 + fragment annotations in XIPM) (d0f7fe4)
- Calibration: one row per topic (RT, mass and peak width, ion mobility), wide calibration peptides card; pin engine to PR #11053 head ca929ee5 (e152a24)
- Calibration: read <run>.calibration.parquet (anchors, RT error, ppm evidence); pin engine to OpenMS PR #11053 (3325dc1)
- engine: package the PeptDeep models from build/src/openms/share (current OpenMS) (c5652f2)
- CI: choose platforms when running the engine and app workflows by hand (05ff565)
- Release CI: engine and app workflows, bundled engine, versioning, Install OpenDIA (eb13f47)
- Portable OpenDIA engine package: libraries, OpenMS data, PeptDeep models, Thermo assemblies, bundled .NET, launchers, PATH installers and smoke test (517fe98)
