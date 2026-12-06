# Using the OpenDIA app

OpenDIA runs as a **desktop app** (Linux, macOS, Windows) or as a **web version** that opens in
your browser at `http://127.0.0.1:8765/`. Both show the same screens. In both cases OpenDIA runs
on your own computer and your data stays there: the web version is served by a small program on
your computer, not by a website.

| | Desktop app | Web version |
|---|---|---|
| Install | Download the installer from the [releases](https://github.com/singjc/opendia-gui/releases) | `npm run web:local` in a checkout of this repository |
| OpenDIA engine | Included | Uses the `OpenDIA` on your PATH, or **Install OpenDIA** downloads it |
| Files | Native file dialogs | The same file dialogs, opened by the local program |

A third, read-only variant (the "browser preview" published to GitHub Pages) can only open result
tables you pick; it cannot run analyses.

### Run OpenDIA on another computer (workstation or cluster)

Use the web version on the remote computer, and open it through an SSH tunnel. The program listens
only on `127.0.0.1` of the remote computer, so nobody else on the network can reach it.

1. On the remote computer, in a checkout of this repository, start the web version in a session
   that stays open when you log out (`tmux` or `screen`):

   ```sh
   npm ci
   npm run web:local -- --port 8765 --data-root /path/to/data --output-root /path/to/results
   ```

2. On your own computer, open the tunnel and keep it open:

   ```sh
   ssh -N -L 8765:127.0.0.1:8765 user@workstation
   ```

3. Open `http://127.0.0.1:8765/` in your browser. Use `127.0.0.1`, not `localhost`. If port 8765 is
   busy on your computer, use another local port (`-L 9000:127.0.0.1:8765`, then open
   `http://127.0.0.1:9000/`).

The analysis runs on the remote computer. Closing the browser or the tunnel does not stop it: open
the tunnel again to see the log and the results. Pick files with the in-page file browser. **Browse…**
opens a file dialog on the remote computer's screen, which a server usually does not have. The
sidebar shows the CPU and memory use of the remote computer.

On a cluster, run the web version on the compute node of your job, not on the login node. If you can
log in to the node through the login node, tunnel through it:
`ssh -N -J user@login -L 8765:127.0.0.1:8765 user@node042`. Ask your administrators if this is not
permitted.

The desktop app always runs OpenDIA on the computer where it is open. To use it remotely, you need a
remote desktop (for example VNC or X2Go); the web version is easier.

## Analysis

The page where an analysis is set up and started.

1. **Input data.** Add DIA runs (mzML, compressed mzML, Thermo `.raw`, Bruker timsTOF `.d` folders
   or zipped `.d`, SCIEX `.wiff`, mzXML, sqMass) with **Add files**, **Add Bruker .d folder**,
   drag and drop, or **Import file list** (a text, TSV or JSON list of paths). Then pick a protein
   database (FASTA) or a spectral library (PQP or OpenDIA Parquet). With a FASTA, OpenDIA predicts
   the library itself, so the first run takes longer. Files are used where they are; nothing is
   copied, except compressed inputs, which are unpacked next to the results for the duration of
   the run.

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
3. **Scientific settings** (optional). FDR thresholds (precursor, peptide, protein), digestion and
   charge limits for FASTA libraries, the instrument and collision energy used for prediction,
   library decoys, and the survey size. A blank field means "use OpenDIA's default".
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
  anchors under the fitted model (offset and accepted window), the ion mobility shift with its
  window and the measured 1/K0 of each anchor, the ion mobility error of all calibration peptides
  (targets against decoys; both timsTOF runs only), the peak width curve with the point
  where peaks end, and how many calibration peptides were found, accepted as anchors and kept.
  Each model sits next to the errors it was fitted to (retention time, mass and peak width, ion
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

## Guided tour

**Guided tour** (sidebar) and **Tour this tab** (top bar) walk through the controls of each page.
