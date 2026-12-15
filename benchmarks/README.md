# Benchmarks

Each released OpenDIA engine analyses three public human / yeast / E. coli mixes. The results go into
`results.json`, and the [Usage and benchmarks](https://singjc.github.io/opendia-gui/stats.html) page shows them in
five tabs: Latest (the newest engine, with an arrow for each change from the engine before: green is better, red is
worse, blue is a change under 1 % or 0.05 FDP points), History (each value across the engines), Table, Stages (where
the time goes), and
Quantification (box plots of the fold changes for each species, with the expected ratio). For the FDP, better means
closer to or under 1 %.

| Set | Data | Mix A | Mix B | Expected log2(A/B) |
|---|---|---|---|---|
| `diapasef` | [PXD028735](https://www.ebi.ac.uk/pride/archive/projects/PXD028735), timsTOF Pro diaPASEF | `Condition_A_Sample_Alpha_01-03` | `Condition_B_Sample_Alpha_01-03` | human 0, yeast 1, E. coli -2 |
| `exploris` | [PXD046444](https://www.ebi.ac.uk/pride/archive/projects/PXD046444), Orbitrap Exploris 480 DIA, 500 ng | `E45H50Y5_30SPD_DIA_1-3` | `E5H50Y45_30SPD_DIA_1-3` | human 0, yeast -3.17, E. coli 3.17 |
| `astral` | [PXD046444](https://www.ebi.ac.uk/pride/archive/projects/PXD046444), Orbitrap Astral, 2 Th DIA, 200 ng | `200ng_30min_E45H50Y5_01-03` | `200ng_30min_E5H50Y45_01-03` | human 0, yeast -3.17, E. coli 3.17 |

## How it works

- **Search.** OpenDIA searches the 6 runs of a set together, with the engine defaults (the settings of the app),
  16 threads and a FASTA. The Astral set sets `-fasta_library:instrument ThermoTOF`, as a user would in the app.
  The job's memory goes to `-memory_limit` (engines that have it), because the container does not pass SLURM's
  memory request on. Engines from 0.1.0-alpha.3 analyse several runs at the same time only with 32 threads or
  more (16 threads for each run), so at 16 threads they analyse one run at a time. To measure that, submit a set
  with more CPUs, for example `sbatch -c 64 ... run.sbatch exploris VERSION`. Its run folder and result file end in
  `-t64`, so they do not replace the 16-thread results.
- **Entrapment.** The FASTA has the 30,901 human, yeast and E. coli proteins plus one shuffled entrapment protein
  for each (`<accession>_p_target`, built with [FDRBench](https://github.com/Noble-Lab/FDRBench), 1:1, trypsin
  without the P rule). OpenDIA does not know which proteins are entrapments. Only `evaluate.py` reads the labels.
- **Scores** (`evaluate.py`, at run q-value 0.01, for each run, then the mean or the sum of the runs):
  - `engine` and `openms`: the release version and the first 10 characters of the OpenMS commit that it was built
    from (`openmsRef` in `engine.json` of the release). The page links each commit to the OpenMS changes since the
    engine of the previous row.
  - `precursors_per_run`: target precursors that are not entrapments.
  - `protein_groups_per_run`: run-specific protein groups that are not entrapments.
  - `fdp_precursors_paired`: the paired entrapment estimate of the false discovery proportion (Wen et al. 2025,
    eq. 4), with the counts summed over the runs. `paired.py` builds the target-to-entrapment peptide map and
    checks that each pair has the same composition. A value near 0.01 means that the reported 1 % FDR holds.
  - `fdp_precursors_combined` and `fdp_protein_groups_combined`: 2 x entrapments / accepted.
  - `quant`: for the protein groups of one species with a value in at least 2 runs of each mix, the log2 ratios
    log2(mean of mix A / mean of mix B): `median`, quartiles `q1` and `q3`, whiskers `low` and `high` (the outermost
    values within 1.5 x the interquartile range) and the number of protein groups. Compare the median with `expected`.
  - `median_cv_A` and `median_cv_B`: precision, the median coefficient of variation of these protein groups in each mix.
  - `wall_seconds` and `peak_memory_gb`: GNU time for the whole set.
  - `cpu_hours`, `threads` and `cpu_efficiency`: the CPU time (user + system) of the whole set, the `-threads` of the
    run, and CPU time / (wall time x threads). A CPU efficiency of 1 means that all threads were busy for the whole run.
  - `stages`: seconds of each OpenDIA stage, read from the OpenDIA log (`runs/<version>/<set>.log`): `library` (FASTA
    library: `digest`, `prediction` of RT and 1/K0, `survey` library and the final library, `write`), `first_pass` and
    `cross_run` (mean per run: `calibration`, `search`, `scoring` and the rest, `other`), `reports` (`quantify`, `qpx`,
    `tables`) and `parallel_runs`. The Stages tab of the page shows them as bars. The log does not time extraction apart
    from scoring.
- **Where.** The data are on Codon in `/nfs/research/juan/singj/opendia/ci-benchmark` (a README there lists the
  files). The engines up to 0.2.0 need glibc 2.38, so every engine runs in an Ubuntu 24.04 container (`sif/ubuntu-24.04.sif`)
  (from 0.3.0 the engine needs only glibc 2.28, but the same container keeps the runs comparable).
- **Prediction store.** From 0.3.0 the engine keeps PeptDeep predictions in a store. The benchmark installs no
  prefilled store and each job starts with an empty one in its scratch folder, so every engine predicts the whole
  library and the wall times stay comparable with engines that have no store.

## Run it

On Codon, as the owner of the benchmark folder:

```sh
become pst_prd bash benchmarks/submit.sh 0.1.0-alpha.2
```

`submit.sh` downloads the engine release, copies the scripts to the benchmark folder and submits `run.sbatch` once
for each set. Each job writes `results/<version>/<set>.json`. Add the three records to `results.json` (without
`per_run`) and push.
