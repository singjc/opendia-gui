# Usage statistics

After each analysis, the app sends one small, anonymous record to the OpenDIA developers. The records show
how OpenDIA is used, on which computers, and how identifications, run time and memory change between versions.
The `OpenDIA` command of the engine package also sends one record after each analysis on Linux and macOS
(see [Command line](#command-line)).

Usage statistics are **on by default**. The first time the app opens, a notice explains this and has a
**Turn off** button.

## How to turn it off

- In the app: **Analysis → Usage statistics → Send anonymous usage statistics**. The setting is saved in the
  browser or the desktop app.
- On a computer or cluster: set `DO_NOT_TRACK=1` or `OPENDIA_TELEMETRY=0` before you start the app,
  `opendia-worker` or `OpenDIA`. Then nothing is sent from that computer, whatever the app setting is.

A cancelled analysis sends nothing.

## What is sent

**Analysis → Usage statistics → What is sent** shows the exact record. The fields are:

| Field | Example | Meaning |
|---|---|---|
| `schema` | `1` | Record version |
| `id` | `3f9c2a7e-…` | Random ID of this record. The service keeps the first copy if a record is sent again. |
| `install` | `8d0b41c2-…` | Random ID of this app or browser. **Make a new install ID** replaces it. |
| `app`, `engine` | `0.1.0-alpha.2` | App and engine versions. `custom` for an engine that you selected yourself. `app` is `cli` for the command line. |
| `mode` | `desktop`, `web` or `cli` | Desktop app, browser with `opendia-worker`, or the `OpenDIA` command |
| `os`, `arch`, `cores`, `ram_gb` | `linux`, `x64`, `32`, `128` | The computer that ran OpenDIA |
| `formats`, `runs` | `d`, `12` | Input file types and the number of runs |
| `reference`, `decoys` | `fasta`, `null` | FASTA or spectral library, and the library decoy setting |
| `searched_precursors` | `760000` | Size of the search space, rounded to 2 digits |
| `enzyme`, `missed_cleavages`, `variable_mods`, `max_variable_mods` | `Trypsin/P`, `1`, `1`, `2` | FASTA digestion settings. `variable_mods` is a count, not the names. |
| `threads` | `16` | Threads setting, `null` for automatic |
| `precursors`, `peptides`, `proteins` | `48000`, `39000`, `6500` | Identifications of the whole experiment, from the engine log |
| `median_run_precursors` | `41000` | Median precursors per run |
| `wall_seconds`, `peak_memory_mb` | `3400`, `41000` | Run time and peak memory, from the engine log |
| `cpu_seconds` | `52000` | CPU time, from the engine log. The page divides it by `wall_seconds` × threads (or cores, when threads is automatic) to show the CPU efficiency. |
| `outcome`, `error` | `failed`, `out_of_memory` | Result, and a category for a failure: `out_of_memory`, `crash`, `input_not_found`, `invalid_settings` or `other` |
| `pxd` | `PXD017703` | Optional PRIDE / ProteomeXchange ID. Empty unless you type it. |

The service adds the date (UTC, no time of day).

**Never sent:** file names, folder paths, run names, sequences, protein names or accessions, modification
names, host names, user names and log text. The service does not store the IP address.

## How it works

- `src/telemetry.ts` reads the counts from the engine log while the analysis runs, and builds the record when
  it ends. `src/UsageStatistics.tsx` has the notice and the settings.
- The app does not send the record itself. The desktop app (`src-tauri/src/telemetry.rs`) or `opendia-worker`
  (`POST /api/local/telemetry` in `scripts/web-analysis-server.mjs`) sends it. They check `DO_NOT_TRACK` and
  `OPENDIA_TELEMETRY` first. `OPENDIA_TELEMETRY_URL` sets another address, for tests.
- The `OpenDIA` command is described in [Command line](#command-line).
- The service is a Cloudflare Worker with a D1 (SQLite) database, in `telemetry/`. `telemetry/worker.js`
  accepts only the fields above, checks each value, and refuses a record with any other field.

## Command line

The `OpenDIA` launcher of the engine package (`engine/launcher/OpenDIA`, a POSIX `sh` script) sends the
record on Linux and macOS. It sends a record only when all of these are true:

- The command has `-in`. `--help`, `-write_ini` and other calls without `-in` send nothing.
- `DO_NOT_TRACK` and `OPENDIA_TELEMETRY` do not turn it off.
- `OPENDIA_TELEMETRY_BY` is not set. The app and `opendia-worker` set it, because they send their own record.
- `curl` is installed.

The first analysis prints a notice on stderr. The file `~/.config/opendia/telemetry-notice` records that the
notice was shown, and `~/.config/opendia/install-id` keeps the install ID (`$XDG_CONFIG_HOME` replaces
`~/.config`). Delete `install-id` to make a new install ID. Set `OPENDIA_PXD=PXD017703` to add a PXD ID.

The launcher shows the engine output as before and keeps a copy in a temporary file, which it deletes at the
end. It reads the counts from the output, and the settings from the options: `-threads`, `-fasta`,
`-library:decoys` and the `-fasta_library:` digestion options. It reads only the file extensions from `-in`.
It sends the record in the background with `curl -m 10` and exits with the exit code of the engine. A
failure category is found only from the standard output, so it is often `other`. Ctrl+C sends nothing.

The record is sent after the engine has finished, so it cannot change the analysis. Without network, curl
fails without a message, nothing is kept or sent again, and the exit code is still the one of the engine.

### Slurm and containers

- In a Slurm job (`SLURM_JOB_ID` is set), the launcher waits for curl for up to 5 s (`curl -m 5`) before it
  exits. Slurm stops all processes of a job when the batch script ends, and a curl in the background can be
  stopped before it sends. A compute node without internet access adds at most these 5 s to the job.
- The compute node needs HTTPS access to `opendia-telemetry.opendia.workers.dev`, and `curl` must be on the
  node (or in the container).
- To turn it off for a job, add `export OPENDIA_TELEMETRY=0` to the batch script.
- `singularity exec --cleanenv` and `apptainer exec --cleanenv` drop the environment, so pass the setting
  into the container: `--env OPENDIA_TELEMETRY=0`. The same applies to `OPENDIA_PXD` and to `SLURM_JOB_ID`,
  which turns on the 5 s wait (`--env SLURM_JOB_ID=$SLURM_JOB_ID`).
- Each user account has its own install ID in `~/.config/opendia/install-id`, so all jobs of one account
  count as one install.

`OpenDIA.cmd` on Windows sends nothing.

## Public totals

The page [Usage and benchmarks](https://singjc.github.io/opendia-gui/stats.html) (`stats.html`,
`src/stats.tsx`) shows totals: analyses and runs, computers, the mean time per run, CPU efficiency and peak
memory, analyses for each month, versions, operating systems, file formats, failure
reasons, and the mean results for each engine version and each PXD ID (runs per analysis, precursors per run,
protein groups, time per run, CPU efficiency and peak memory). It reads them from
`GET /summary` on the Worker (`summary()` in `telemetry/worker.js`), which runs the totals in D1 and keeps
them for one hour.

`/summary` never returns rows or install IDs. It leaves out each group with records from fewer than 5 install
IDs (`MIN_INSTALLS`), so a single lab cannot be seen in the versions, operating systems, formats and other
groups. Two parts show at any count: the overall totals (analyses, computers, first record), and the public
datasets, because a PXD ID names public data. A PXD row from one install shows that one computer analysed that
dataset. The page is published with the web app. Open
`stats.html?summary=http://127.0.0.1:8787/summary` to read the totals from `wrangler dev`.

## Set up the service

You need a free Cloudflare account. Run these commands from the repository root.

```sh
npx wrangler login
npx wrangler d1 create opendia-telemetry        # copy the database_id into telemetry/wrangler.toml
npx wrangler d1 execute opendia-telemetry --remote --file telemetry/schema.sql
npx wrangler deploy --config telemetry/wrangler.toml
```

`deploy` prints the address. It is `https://opendia-telemetry.opendia.workers.dev`, set in `TELEMETRY_URL` in
`src-tauri/src/telemetry.rs` and in `scripts/web-analysis-server.mjs`. An empty `TELEMETRY_URL` sends nothing.

Read the data:

```sh
npx wrangler d1 execute opendia-telemetry --remote --command "SELECT app, COUNT(*), AVG(precursors) FROM runs GROUP BY app"
npx wrangler d1 export opendia-telemetry --remote --output runs.sql   # all rows
```
