# Changelog

Notable changes to the OpenDIA app and the OpenDIA engine package. Add entries under
**Unreleased** as you work; publishing a release turns them into a dated section and adds the
list of commits automatically (see [RELEASING.md](RELEASING.md)). App releases are `[x.y.z]`,
engine releases `[engine x.y.z]`. Versions follow [semantic versioning](https://semver.org).

## [Unreleased]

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
