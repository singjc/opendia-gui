# Using the OpenDIA app

OpenDIA runs as a **desktop app** (Linux, macOS, Windows) or as a **web version** that opens in
your browser at `http://127.0.0.1:8765/`. Both show the same screens. In both cases OpenDIA runs
on your own computer and your data stays there: the web version is served by a small program on
your computer, not by a website.

| | Desktop app | Web version |
|---|---|---|
| Install | Download the installer from the [releases](https://github.com/singjc/opendia-gui/releases) | One terminal command (Linux, macOS), see below. Or `npm run web:local` in a checkout of this repository |
| OpenDIA engine | Included | Uses the `OpenDIA` on your PATH, or **Install OpenDIA** downloads it |
| Files | Native file dialogs | OpenDIA's own file dialog, with the files of the computer that runs OpenDIA |
| On another computer | Needs a remote desktop | `opendia-worker` and an SSH tunnel ([guide](REMOTE.md)) |

### The web app on GitHub Pages

<https://singjc.github.io/opendia-gui/> shows the same screens. Alone, it can only open result
tables that you pick. Without OpenDIA on your computer, the Analysis page shows **Install OpenDIA
on this computer**:

- Linux (x86-64) and macOS (Apple silicon): copy the command and run it in a terminal:
  `curl -fsSL https://singjc.github.io/opendia-gui/install.sh | sh`. The script
  ([public/install.sh](../public/install.sh)) downloads `opendia-worker` from the latest release,
  checks it against `SHA256SUMS.txt`, and puts it in `~/.local/bin` (set `OPENDIA_BIN_DIR` to
  change this). Then it runs `opendia-worker install-engine` and `opendia-worker start --open`.
  It does not need administrator rights. After **Copy**, the page looks for OpenDIA on ports
  8765 to 8767 of this computer. It also looks at once on later visits from this browser.
- Windows: the page offers the desktop app installer. `opendia-worker` is not available for Windows.
- The panel also links to the desktop app for your system.

When the page finds OpenDIA but has no key, the panel changes to **OpenDIA is running on this
computer**. **Connect this page** asks OpenDIA to open the web app link with its key in a new tab
of the browser of this computer. The key is not in the reply, so other users of the computer cannot
get it. The first tab then connects too. OpenDIA opens at most one tab every 5 seconds, and only
when it runs in a desktop session (not in an SSH session or a batch job). An `opendia-worker`
older than this feature has no **Connect this page**: run `opendia-worker status` and open the web
app link that it shows, or paste it in the panel.

`opendia-worker start --open` (also `run` and `status`) opens the web app link with its key in the
web browser of this computer, and shows a short local message instead of the SSH steps. In an SSH
session, in a batch job, or without a display, it opens nothing.

To run analyses with the web app, start OpenDIA on your computer (`opendia-worker
start`, or `npm run web:local`) and open the web app link that it shows
(`https://singjc.github.io/opendia-gui/#worker=8765&key=…`). The page then calls OpenDIA on
`127.0.0.1` with this key. Files and results stay on your computer. Nothing goes to GitHub: the
key is after `#`, and the browser does not send that part to the web site.

- Chrome and Edge ask once to let the site use apps on your device. Choose **Allow**. If you
  blocked it, allow it again in the site settings (the icon left of the address).
- If your browser blocks the connection (some Safari versions do), open the
  `http://127.0.0.1:…/?key=…` link instead. It shows the same app.
- The browser keeps the key (localStorage of the web app), so a reload or a new tab connects again.
  When OpenDIA starts again, it has a new key: the page forgets the old one and shows
  **Connect this page**. You can also paste a link in **Use another computer**.

### Run OpenDIA on another computer (workstation or cluster)

The web version can also run on another computer, for example a lab workstation or a cluster node.
You then use it in the browser of your own computer, a tablet or a phone, through an SSH tunnel.
The analysis uses the CPUs, memory and files of the other computer.

1. On the other computer: `opendia-worker install-engine` (once), then `opendia-worker start`.
2. On your own computer: run the `ssh -N -L …` command that it shows, and keep it open.
3. Open the link that it shows (`http://127.0.0.1:8765/?key=…`), or paste it in
   **Use another computer** in the sidebar.

The sidebar then shows the name of the other computer (bottom left) and its CPU and memory use.
[Use OpenDIA on a workstation or cluster](REMOTE.md) explains the setup, cluster jobs, phones,
other ports and the common problems.

## Analysis

The page where an analysis is set up and started.

1. **Input data.** Add DIA runs (mzML, compressed mzML, Thermo `.raw`, Bruker timsTOF `.d` folders
   or zipped `.d`, SCIEX `.wiff`, mzXML, sqMass) with **Add files**, **Add Bruker .d folder**,
   drag and drop, or **Import file list** (a text, TSV or JSON list of paths). Then pick a protein
   database (FASTA) or a spectral library (PQP or OpenDIA Parquet). With a FASTA, OpenDIA predicts
   the library itself, so the first run takes longer. Files are used where they are; nothing is
   copied, except compressed inputs, which are unpacked next to the results for the duration of
   the run.

   **The file dialog of the web version.** In the web version, **Add files**, **Add Bruker .d
   folder** and the **Browse…** buttons open OpenDIA's own file dialog. It shows the files of the
   computer that runs OpenDIA, also when that is a workstation or cluster
   ([REMOTE.md](REMOTE.md)). It works like the file dialog of your system:
   - **Places** (Home, Start folder, Results folder, Computer) and the recent folders are on the
     left. On a phone they are in **Go to…**.
   - Back, forward and up, a path bar with a part for each folder, and **Search** in this folder.
     Click the pencil (or press Ctrl+L) to type or paste a path; a typed file path chooses the file.
   - Columns **Name**, **Type**, **Size** and **Modified**; click a column to sort. Folders come
     first. Bruker `.d` runs show as runs, not as folders.
   - Double-click a folder to open it and a file to choose it. In **Add DIA runs**, Ctrl+click and
     Shift+click select several runs (on a phone: tap each run), and Ctrl+A selects all.
   - The file type filter shows only the files that OpenDIA can read; choose **All files** to see
     the others. **Show hidden files** also shows names that start with a dot. Links are followed.
   - The keyboard works too: arrows, Home/End, Enter, Backspace (up one folder), Alt+Left/Right,
     and the first letters of a name to jump to it.
   - The results folder dialog has **New folder**.
   - **System dialog…** opens the file dialog of the system instead. It appears on the screen of
     the computer that runs OpenDIA, so use it only when you sit at that computer.

   **Download from UniProt** builds the protein database instead. Choose one or more organisms:
   the common ones are listed, any other can be found by name or by its taxonomy ID (9606 for
   human), and each shows how many proteins it adds. Options:
   - **Reviewed proteins only** (on): Swiss-Prot, one canonical sequence per protein. Off adds the
     unreviewed (TrEMBL) entries, which makes the database many times larger.
   - **Include isoforms** (off): the alternative sequences of reviewed proteins.
   - **Add common contaminants** (on): 379 proteins often found in samples (keratins, trypsin,
     albumin, ...), from the universal contaminant library of
     [Frankenfield et al. 2022](https://doi.org/10.1021/acs.jproteome.2c00145). Their accessions
     start with `Cont_`. A contaminant that is also a protein of the chosen organisms (human
     keratins in a human database) is kept once, as the organism's protein.
   - **Add iRT peptides** (on): the 11 Biognosys iRT peptides as one protein, `Biognosys_iRT`.

   The file goes to `OpenDIA-databases` in your home folder unless you choose another folder. Its
   name says what is in it, for example
   `uniprot_human_reviewed_contaminants_irt_2026_04.fasta` (2026_04 is the UniProt release), and
   a `.fasta.json` file next to it records the queries, release and counts for your methods
   section. When the download finishes the file becomes the protein database of the analysis.
2. **Analysis settings.** Where to save the results (each analysis gets its own subfolder), how
   many CPU cores to use (default: all but two), the result table format, and whether to save the
   chromatograms and spectra needed to inspect each identification afterwards.
3. **Scientific settings** (optional). FDR thresholds (precursor, peptide, protein), library
   decoys, and the survey size. With a FASTA file, this section also shows the digestion (enzyme,
   missed cleavages, peptide length), the modifications, the charge limits, and the instrument and
   collision energy used for prediction. A blank field means "use OpenDIA's default".

   **Cross-run retention time.** With two or more runs, OpenDIA can search again for a precursor near its aligned retention time from another run. This is on by default. Turn it off to skip the extra search.

   **Inference of peptidoforms (IPF).** Turn this on to localize modifications on identified peptides and write the `peptidoforms` and `peptidoform_matrix` tables. The default modification is `Phospho (STY)`. This does not add phosphorylation to the search library. You can use fragment-ion evidence from aligned runs (on by default) or only the evidence from each run. The maximum posterior error probability for rows in `peptidoforms` defaults to 0.4. A smaller value is more selective. This threshold is separate from the reporting FDR.

   **Modifications.** Buttons turn on the common ones: carbamidomethyl (C) fixed (on by default),
   oxidation (M) variable (on by default) and phospho (S, T, Y) variable. **Other modification**
   adds any UniMod residue modification by its OpenMS name, for example `Deamidated (N)`; the list
   suggests the names (`resources/unimod-mods.json`, made from the OpenMS UniMod file by
   `scripts/unimod-mods.mjs`). Terminal modifications, such as protein N-terminal acetylation, are
   not available: OpenDIA makes no decoys for them.
4. **Advanced options.** Any other OpenDIA command-line option. Options that the form already sets
   are refused here so they cannot conflict.
5. **Command preview** shows the exact command that will run.

**Run analysis** starts OpenDIA. The log shows its progress and can be searched, filtered, popped
out and saved; the full log is also written to the results folder. The log header shows how long
the analysis has run since it was submitted: in seconds, then minutes (from 1 minute), hours (from
1 hour) and days (from 1 day), for example `Running for 2 h 05 min`. When it stops, the header shows
the total time (`Ran for …`). **Save settings** and **Load
settings** store the form in a JSON file, **Clear** resets it. The **?** button lists every option
of the installed OpenDIA, read from the program itself.

## Results

Opens automatically when an analysis finishes; **Open results folder** opens an earlier one.

- **Calibration**: what OpenDIA learned from each run before searching, read from the per-run
  calibration report (`<run>.calibration.parquet`; older analyses wrote `<run>.calibration.json`).
  Per run: the retention time map from library to run time with its search window and the anchor
  peptides it was fitted to (outliers it rejected in orange), the retention time error of all
  calibration peptides (targets against decoys, with the window), the fragment mass errors of the
  anchors under the fitted model (offset and accepted window), the precursor (MS1) mass errors of the
  anchors under their model (engines from 0.1.0-alpha.3, which calibrate the MS1 mass), the ion mobility shift with its
  window and the measured 1/K0 of each anchor, the ion mobility error of all calibration peptides
  (targets against decoys; both timsTOF runs only), the peak width curve with the point
  where peaks end, and how many calibration peptides were found, accepted as anchors and kept.
  Each model sits next to the errors it was fitted to (retention time, fragment and MS1 mass, peak width, ion
  mobility, one row each; runs without ion mobility have no ion mobility plots or column). Below the plots a searchable table lists the anchor peptides, furthest
  from the map first.
  Pick a run with the tabs, or the list when there are more than six runs. With several runs a
  table compares the anchors and windows of all runs; click a row to show its plots. Older
  `.calibration.json` reports store only the fitted models, so the anchor plots and table are
  missing for them.
- **Identification confidence**: the score distribution of targets and decoys with the 1 % FDR
  cutoff, and the number of precursors kept at each FDR. These show how well real peptides
  separate from decoys before any filter. Targets with q-value 1 (no FDR estimate, for example
  peptides without decoys) are never reported and do not hide the cutoff line.
- **All candidates**: every scored target and decoy (the best candidate per precursor and run),
  searchable and sortable, before FDR filtering.
- **Identifications**: the reported precursors with their q-values, intensities and proteins,
  per run. Click a row to open its evidence below the table: the precursor and fragment
  chromatograms, ion mobilograms, the spectrum of a scan or of the whole peak, a table of the
  fragment evidence (share of the signal, co-elution, mass and mobility error) and the RT by ion
  mobility map. Several runs can be overlaid.
- **Quantification**: completeness and intensity spread per run at precursor, peptide or protein
  level.

## Raw data

Inspect an mzML run before analysing it: the strongest MS1 peaks over time, the DIA isolation
window of every MS2 scan, and the spectrum of any scan (click either plot). For now this is in
the web version only; it reads mzML and needs the OpenDIA raw-data reader next to the OpenDIA
program. Other formats can still be analysed.

## History

Every analysis started from the app, with its status, recent log output and results folder.
**Results** reopens it. **Remove from History** only removes the entry; **Delete files…** deletes
the result files after a separate confirmation.

## Assistant (optional)

Ask questions about OpenDIA and your latest analysis in plain words. Choose where the AI model
runs: **This computer** uses [Ollama](https://ollama.com) (the app helps install it and offers
models to download with one click), **OpenAI** (or any OpenAI-compatible service on the desktop)
and **Claude** use your own API key, which is kept only while the app is open.

The assistant looks things up instead of guessing. It can read the analysis summary, count
identifications per run at a q-value cutoff, look up a protein or peptide, list the most abundant
proteins, read the settings used, search the log and read the calibration report, and it can
search the OpenDIA documentation. With **Look up proteins online** on, it also asks UniProt and
STRING about a protein. Each answer lists what it looked at. It only reads: it cannot run, change
or delete anything.

**Settings** controls the answer length, whether the assistant may read your analysis (on for
local models, off for cloud models until you allow it) and online lookups. For local models,
**Model memory** sets how much of the conversation the model keeps in mind; the memory bar shows
how full it is. When a small model runs out, the app leaves out older parts of the conversation
and shortens earlier lookups, and it continues answers that stop at the length limit.

**Use OpenDIA in other AI apps (MCP)** in Settings shows the configuration that lets Claude
Desktop, Cursor, jcode and other MCP clients use the same read-only tools. The desktop app serves
them with `opendia-gui --mcp --dir <results folder>`; the web version with
`opendia-science --mcp --dir <results folder>`. Add `--online` to allow UniProt lookups.

## Libraries

Planned: building and inspecting spectral libraries on their own.

## Computer use

The sidebar shows the CPU and memory use of the computer that runs OpenDIA, updated every 3 seconds.
With the web version this is the computer of the local program, which can be a remote workstation.
The bars become amber from 75% and red from 90%.

## Updates

A banner below the top bar tells you when a newer version is available. A dot next to the version number at
the bottom of the sidebar shows the same thing.

- **Desktop app:** a newer app release. The engine is inside the app, so it updates with the app.
  **Install and restart** downloads the update, checks its signature, installs it and starts OpenDIA again
  (Windows, macOS and the Linux AppImage). Wait for running analyses to finish first: the button is off while
  one runs. A `.deb` install shows **Download** instead: install the new `.deb` with your package manager.
  If the update cannot be installed, the banner shows the error and **Download**.
- **Web version:** the page is always the newest. The banner tells you about the programs on the computer that
  runs OpenDIA:
  - a newer `opendia-worker`. **Update now** downloads it in place of the old one (checked against its SHA-256,
    and started once before it replaces anything), then restarts OpenDIA with the same port and key: the tunnel
    and the link keep working, and a batch job keeps running. The button is off while an analysis runs. Workers
    older than 0.5.1 cannot update themselves and show **Download**: replace that one by hand once.
    A worker started from a source checkout has no version and is not checked.
  - a newer engine. **Update now** downloads and installs it, like **Update to OpenDIA** in the Analysis page.

The app asks the GitHub releases API (`api.github.com`) at most once a day and keeps the answer in the browser
storage. The web version asks the worker for the newest engine, and the worker asks GitHub. Nothing about you
or your data is sent. Without internet access, nothing is shown.

- The **×** hides a notice until the next version.
- **Do not check for updates** in the banner, or **Check for new OpenDIA versions** in the Usage statistics
  card of the Analysis page, turns the check off.
- `OPENDIA_NO_UPDATE_CHECK=1` on the computer of the worker turns the check off for everyone who uses that
  worker.

The code is in `src/updates.ts` (versions, the daily check) and `src/Updates.tsx` (the banner). The app version
comes from the newest full app release (`v…`). The engine version comes from the newest full release with an
engine for that computer, as for **Install OpenDIA**. Pre-releases are not offered.

**Install and restart** uses the Tauri updater (`src/appUpdate.ts`, `plugins.updater` in
`src-tauri/tauri.conf.json`). It reads `latest.json` of the newest release
(`releases/latest/download/latest.json`), which names the update file for each system and its signature. The
app installs the file only when the signature matches the public key that is built into the app. Each release
makes these files (`createUpdaterArtifacts` in `src-tauri/tauri.engine.conf.json`, `scripts/update-manifest.mjs`,
see [RELEASING.md](../RELEASING.md#update-signing-key)). Versions before 0.3.1 have no updater: install the
first version with it by hand.

## Guided tour

**Guided tour** (sidebar) and **Tour this tab** (top bar) walk through the controls of each page.
