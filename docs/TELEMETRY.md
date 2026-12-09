# Usage statistics

After each analysis, the app sends one small, anonymous record to the OpenDIA developers. The records show
how OpenDIA is used, on which computers, and how identifications, run time and memory change between versions.

Usage statistics are **on by default**. The first time the app opens, a notice explains this and has a
**Turn off** button.

## How to turn it off

- In the app: **Analysis → Usage statistics → Send anonymous usage statistics**. The setting is saved in the
  browser or the desktop app.
- On a computer or cluster: set `DO_NOT_TRACK=1` or `OPENDIA_TELEMETRY=0` before you start the app or
  `opendia-worker`. Then nothing is sent from that computer, whatever the app setting is.

A cancelled analysis sends nothing.

## What is sent

**Analysis → Usage statistics → What is sent** shows the exact record. The fields are:

| Field | Example | Meaning |
|---|---|---|
| `schema` | `1` | Record version |
| `id` | `3f9c2a7e-…` | Random ID of this record. The service keeps the first copy if a record is sent again. |
| `install` | `8d0b41c2-…` | Random ID of this app or browser. **Make a new install ID** replaces it. |
| `app`, `engine` | `0.1.0-alpha.2` | App and engine versions. `custom` for an engine that you selected yourself. |
| `mode` | `desktop` or `web` | Desktop app or browser with `opendia-worker` |
| `os`, `arch`, `cores`, `ram_gb` | `linux`, `x64`, `32`, `128` | The computer that ran OpenDIA |
| `formats`, `runs` | `d`, `12` | Input file types and the number of runs |
| `reference`, `decoys` | `fasta`, `null` | FASTA or spectral library, and the library decoy setting |
| `searched_precursors` | `760000` | Size of the search space, rounded to 2 digits |
| `enzyme`, `missed_cleavages`, `variable_mods`, `max_variable_mods` | `Trypsin/P`, `1`, `1`, `2` | FASTA digestion settings. `variable_mods` is a count, not the names. |
| `threads` | `16` | Threads setting, `null` for automatic |
| `precursors`, `peptides`, `proteins` | `48000`, `39000`, `6500` | Identifications of the whole experiment, from the engine log |
| `median_run_precursors` | `41000` | Median precursors per run |
| `wall_seconds`, `peak_memory_mb` | `3400`, `41000` | Run time and peak memory, from the engine log |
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
- The service is a Cloudflare Worker with a D1 (SQLite) database, in `telemetry/`. `telemetry/worker.js`
  accepts only the fields above, checks each value, and refuses a record with any other field.

## Public totals

The page [Usage and benchmarks](https://singjc.github.io/opendia-gui/stats.html) (`stats.html`,
`src/stats.tsx`) shows totals: analyses for each month, versions, operating systems, file formats, failure
reasons, and the mean results for each engine version and each PXD ID. It reads them from
`GET /summary` on the Worker (`summary()` in `telemetry/worker.js`), which runs the totals in D1 and keeps
them for one hour.

`/summary` never returns rows or install IDs. It leaves out each group with records from fewer than 5 install
IDs (`MIN_INSTALLS`), so a single lab cannot be seen. The page is published with the web app. Open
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
