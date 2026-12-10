<p align="center">
  <img src="src/assets/opendia-logo.svg" alt="OpenDIA logo" width="140">
</p>

<h1 align="center">OpenDIA</h1>

<p align="center">
  Library-free DIA proteomics, from raw data and a FASTA file to identifications and quantities,<br>
  as a desktop app or in your browser, also on a workstation or cluster. Built on <a href="https://openms.de">OpenMS</a>.
</p>

<p align="center">
  <a href="https://github.com/singjc/opendia-gui/actions/workflows/app.yml"><img alt="App build" src="https://github.com/singjc/opendia-gui/actions/workflows/app.yml/badge.svg"></a>
  <a href="https://github.com/singjc/opendia-gui/actions/workflows/engine.yml"><img alt="Engine build" src="https://github.com/singjc/opendia-gui/actions/workflows/engine.yml/badge.svg"></a>
  <a href="https://github.com/singjc/opendia-gui/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/singjc/opendia-gui?include_prereleases&label=release"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Linux%20%7C%20macOS%20%7C%20Windows-informational">
  <a href="https://github.com/OpenMS/OpenMS"><img alt="Engine: OpenMS" src="https://img.shields.io/badge/engine-OpenMS-1f6feb"></a>
  <a href="https://v2.tauri.app"><img alt="Tauri 2" src="https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white"></a>
  <a href="https://singjc.github.io/opendia-gui/stats.html"><img alt="Benchmarks" src="https://img.shields.io/badge/benchmarks-usage%20and%20results-2ea44f"></a>
  <a href="CHANGELOG.md"><img alt="Changelog" src="https://img.shields.io/badge/changelog-keep%20a%20changelog-E05735"></a>
</p>

OpenDIA analyses data-independent acquisition (DIA) mass spectrometry runs: diaPASEF from Bruker
timsTOF, Thermo Orbitrap DIA and SCIEX SWATH. Give it your runs and a protein FASTA file. It
predicts a spectral library with PeptDeep, calibrates retention time, mass and ion mobility from
the data, searches every run, scores the candidates with target-decoy statistics and reports
identifications at a controlled FDR, with quantities for precursors, peptides and proteins. A
spectral library (PQP or Parquet) can be used instead of a FASTA.

This repository holds the OpenDIA **app** and the packaging of the OpenDIA **engine**. The engine
is the `OpenDIA` tool of OpenMS (`src/topp/OpenDIA`); the app runs it, shows its progress and lets
you inspect the results down to the chromatograms and spectra of each identification.

## OpenDIA and OpenSWATH

OpenDIA is the successor of [OpenSWATH](https://openswath.org), the targeted DIA workflow of
OpenMS ([Röst et al., *Nature Biotechnology* 2014](https://doi.org/10.1038/nbt.2841)). OpenSWATH
needs an assay library made beforehand, extracts one chromatogram per transition and leaves the
statistics to PyProphet. OpenDIA grew out of it and does the whole analysis in one command: it
builds the library from a FASTA file, calibrates without iRT peptides, reads each spectrum once in
a streaming search and scores with its own models. It no longer uses OpenSWATH code. Section 8 of
[OpenDIA, step by step](docs/opendia/OpenDIA_explained.md) compares the two in detail.

## Install

| | |
|---|---|
| **Desktop app** | Download the installer for your system from the [latest release](https://github.com/singjc/opendia-gui/releases/latest): `.AppImage` or `.deb` (Linux x64), `.dmg` (macOS, Apple silicon), `-setup.exe` (Windows x64). OpenDIA is included. |
| **Web version** | Linux (x86-64) or macOS (Apple silicon): `curl -fsSL https://singjc.github.io/opendia-gui/install.sh \| sh` installs `opendia-worker` and the engine in your home folder, starts OpenDIA and opens it in your browser ([script](public/install.sh)). From source: `git clone`, `npm ci`, `npm run web:local`, then open http://127.0.0.1:8765/, or the [web app](https://singjc.github.io/opendia-gui/) link that it prints. If OpenDIA is not installed yet, **Install OpenDIA** on the Analysis page downloads it. |
| **Workstation or cluster** | Download `opendia-worker-linux-x64` (or `-macos-arm64`) to that computer, then `opendia-worker install-engine` and `opendia-worker start`. Use it from the browser of your own computer through an SSH tunnel: see [Use OpenDIA on a workstation or cluster](docs/REMOTE.md). |
| **Command line only** | Download `opendia-engine-<version>-<platform>` from a release, unpack it and run `install.sh` (Linux, macOS) or `install.ps1` (Windows). Then `OpenDIA --help`. |

On macOS, an app without an Apple signature has to be allowed once:
`xattr -dr com.apple.quarantine /Applications/OpenDIA.app`. On Windows, SmartScreen may ask you to
confirm the installer ("More info", then "Run anyway").

## Quick start

1. **Analysis**: add your DIA runs and a FASTA file (or a spectral library), and choose where to
   save the results.
2. **Run analysis**. The first run on a FASTA takes longer, because the library is predicted.
3. **Results** opens when the analysis finishes: score distributions and FDR, the identifications
   with their chromatograms and spectra, and the quantification of each run.

## Inputs and outputs

| Input | Formats |
|---|---|
| DIA runs | Bruker timsTOF `.d` (or zipped `.d`), Thermo `.raw`, SCIEX `.wiff`, mzML (also `.mzML.gz`), mzXML, sqMass |
| Reference | Protein FASTA (`.fasta`, `.fa`, `.fas`), or a spectral library with decoys (`.pqp`, OpenDIA `.parquet`) |

Each analysis writes one folder with:

- `precursors.tsv`, `peptides.tsv`, `protein_groups.tsv`: the identifications in every run, with
  q-values, retention time boundaries and intensities;
- `precursor_matrix.tsv`, `peptide_matrix.tsv`, `protein_group_matrix.tsv`: quantities across runs;
- `qpx/`: all scored candidates, protein groups, runs and provenance as QPX Parquet tables;
- `<run>.calibration.json`: the retention time, mass and ion mobility calibration of each run;
- `<run>.xipm` (optional): the measured signal around each identification, for inspection;
- `parameters.ini` and `failed_runs.tsv`: the settings used and any run that could not be analysed.

## Documentation

- [Using the app](docs/GUI.md): every page of the app.
- [Use OpenDIA on a workstation or cluster](docs/REMOTE.md): `opendia-worker`, SSH tunnels, cluster
  jobs, phones and tablets.
- [OpenDIA, step by step](docs/opendia/OpenDIA_explained.md) ([PDF](docs/opendia/OpenDIA_explained.pdf)):
  how OpenDIA analyses a diaPASEF run, with figures from real data, and how it differs from OpenSWATH.
- [How the code is organised](docs/ARCHITECTURE.md): the frontend, the desktop and web hosts, the engine package.
- [Usage and benchmarks](https://singjc.github.io/opendia-gui/stats.html): identifications, entrapment FDP,
  fold changes, run time and memory of each engine on three public benchmark sets, and the public usage totals.
  [How the benchmark works](benchmarks/README.md).
- [Usage statistics](docs/TELEMETRY.md): the anonymous record that the app sends after each analysis, and
  how to turn it off. The [Usage and benchmarks](https://singjc.github.io/opendia-gui/stats.html) page shows
  the totals.
- [Development](docs/DEVELOPMENT.md): building, running and testing.
- [Releasing](RELEASING.md) and the [changelog](CHANGELOG.md).

## License

BSD 3-Clause, see [LICENSE](LICENSE). The OpenDIA engine is built from OpenMS, which has its own
BSD 3-Clause license.
