# Use OpenDIA on a workstation or cluster

OpenDIA can run on another computer, for example a lab workstation or a cluster node, while you
use it in the web browser of your own computer, a tablet or a phone. The analysis uses the CPUs,
memory and files of the other computer. Your own computer only shows the app.

You need:

- an account on the other computer that you can log in to with SSH,
- the `ssh` command on your own computer. Linux, macOS and Windows 10/11 have it. On Windows, use
  PowerShell or the Command Prompt.

## How it works

```mermaid
flowchart LR
  B["Browser on your computer<br/>http://127.0.0.1:8765/?key=…"] -- "SSH tunnel (ssh -L)" --> W["opendia-worker<br/>127.0.0.1:port on the other computer"]
  W --> E["OpenDIA engine"]
  W --> F["Data and results<br/>on the other computer"]
```

- `opendia-worker` runs the web version of OpenDIA on the other computer. It listens only on
  `127.0.0.1` of that computer. Nothing on the network can reach it directly.
- The SSH tunnel connects port 8765 of your own computer to that port. Your browser opens
  `http://127.0.0.1:8765/`, and SSH carries the traffic, encrypted.
- On a shared computer, other users can also reach `127.0.0.1`. So the worker gives access only to
  the link with its **key**. The first page load changes the key into a session cookie and removes
  the key from the address bar. Do not share the link.
- The analysis runs on the other computer. When you close the browser, the tunnel or your laptop,
  the analysis continues. Open the tunnel and the link again to see the log and the results.

## Set up (once)

1. Download `opendia-worker-linux-x64` (or `opendia-worker-macos-arm64`) from the
   [latest release](https://github.com/singjc/opendia-gui/releases/latest).
2. Copy it to the other computer and make it executable:

   ```sh
   scp opendia-worker-linux-x64 user@workstation:
   ssh user@workstation
   chmod +x opendia-worker-linux-x64
   ```

   It is one file. It needs no Node, no root access and no installation. It contains the app, so
   the app always matches the worker. Linux needs glibc 2.28 or newer (RHEL/Rocky 8, Ubuntu 20.04
   and newer). On macOS, allow it once: `xattr -d com.apple.quarantine opendia-worker-macos-arm64`.
3. Install the OpenDIA engine:

   ```sh
   ./opendia-worker-linux-x64 install-engine
   ```

   This needs internet. On a cluster, do this on a login node: compute nodes often have no
   internet. The engine goes to `~/.local/share/opendia/` and `OpenDIA` goes on your PATH. Compute
   nodes that share your home folder find it too. It also downloads the human prediction store (about 1 GB;
   `--instruments timstof` or `thermo` downloads only 0.6 or 0.5 GB) to `~/.cache/OpenDIA/predictions`; on a cluster, choose a project folder instead (see
   [Prediction store](#prediction-store)). You can also install the engine later with
   **Install OpenDIA** on the Analysis page. While the repository is private, set `GITHUB_TOKEN`
   to a token that can read it first.

## Start a session

1. On the other computer, start OpenDIA:

   ```sh
   ./opendia-worker-linux-x64 start --data-root /path/to/data --output-root /path/to/results
   ```

   It starts in the background and continues when you log out. It shows two things:

   ```text
   1. ... run this command. Keep it open while you work:
        ssh -N -L 8765:127.0.0.1:8766 user@workstation
   2. Open this link in your web browser:
        http://127.0.0.1:8765/?key=3f0c…
      Or use the web app, which then calls OpenDIA on your computer:
        https://singjc.github.io/opendia-gui/#worker=8765&key=3f0c…
   ```

   The port on the other computer is the first free one from 8765 (`8766` above), because other
   users of a shared computer can have 8765.
2. On your own computer, run the `ssh` command in a terminal. It shows no output. Keep it open.
3. Open one of the two links in your browser. You can also paste the first one in **Use another
   computer** in the sidebar of any OpenDIA web page. The GitHub Pages web app then stays on its
   page and calls OpenDIA through the tunnel.

The sidebar then shows the name of the other computer (bottom left) and its CPU and memory use.

## Commands

| Command | What it does |
|---|---|
| `opendia-worker start [options]` | Starts OpenDIA in the background, or shows the one that already runs. Shows the `ssh` command and the link. |
| `opendia-worker run [options]` | The same, but stays in the foreground. Ctrl+C stops it. For `tmux`, `screen` or a batch script. |
| `opendia-worker status` | Shows the `ssh` command and the link again. |
| `opendia-worker stop [--port N]` | Stops OpenDIA. A running analysis stops too. |
| `opendia-worker install-engine` | Downloads and installs the newest OpenDIA engine. |

| Option | Default |
|---|---|
| `--port N` | The first free port from 8765 |
| `--data-root DIR` | Your home folder. The in-app file browser opens here. You can still pick files anywhere that you can read. |
| `--output-root DIR` | `~/OpenDIA-results`. The default results folder and the analysis history. |
| `--engine FILE` | The installed `OpenDIA` |

Each `start` makes a new key, so a link from an earlier session does not work after a restart.
The worker keeps one state file and one log for each computer and port in `~/.opendia/worker/`,
for example `node042-8765.json` and `node042-8765.log`. It unpacks the app once to
`~/.opendia/worker/app/`.

## On a cluster

Run analyses on a compute node, not on the login node. Login nodes are shared, and administrators
often stop long or heavy programs on them.

**Interactive job.** Ask for a node, then start OpenDIA on it. With Slurm, for example:

```sh
salloc --cpus-per-task=16 --mem=64G --time=8:00:00
hostname        # must show the compute node; if not, run: srun --pty bash
./opendia-worker-linux-x64 start --data-root /project/mylab/data --output-root /scratch/$USER/opendia
```

The job ends when you leave the `salloc` shell, and OpenDIA stops with it. To log out while the
analysis runs, start `salloc` inside `tmux` or `screen` on the login node, or use a batch job.

**Batch job.** Put `run` in a job script. The link is then in the job's output file:

```sh
#!/bin/bash
#SBATCH --cpus-per-task=16 --mem=64G --time=24:00:00
./opendia-worker-linux-x64 run --data-root /project/mylab/data --output-root /scratch/$USER/opendia
```

In a Slurm, PBS, LSF or SGE job, the worker shows an `ssh` command that goes through the login
node:

```sh
ssh -N -L 8765:127.0.0.1:8765 -J user@<login address> user@node042
```

Replace `<login address>` with the address that you use to log in to the cluster. If your cluster
has several login nodes, the worker shows the name of the exact node that it runs on: use that name.

Notes:

- OpenDIA stops when the job ends, also in the middle of an analysis. Ask for enough time.
- Set **CPU cores** on the Analysis page to the number of CPUs of your job, not of the whole node.
- Put results on a file system that compute jobs can write to (often `/scratch` or `/project`).
- Some clusters do not allow SSH to compute nodes, or do not allow SSH tunnels. Then
  `ssh` shows `administratively prohibited` or `Connection refused`. Ask your administrators.

## From a phone or tablet

The tunnel works the same way. Your phone needs an SSH client that can forward ports, for example
Termux (`pkg install openssh`) on Android. The phone must be able to reach the other computer, for
example on the same network or through a VPN such as Tailscale. Keep the SSH app running while you
use OpenDIA. On Android, `termux-wake-lock` stops the system from closing it.

## Another port on your own computer

If port 8765 is busy on your own computer, `ssh` shows `Address already in use`. Use another
number in the first part of `-L`, and the same number in the link:

```sh
ssh -N -L 9000:127.0.0.1:8766 user@workstation
```

Then open `http://127.0.0.1:9000/?key=…`, or paste the original link in **Use another computer**
and type `9000` in **Port on this computer**. Always use `127.0.0.1`, not `localhost`: the worker
refuses other names.

## What works on the other computer

| | |
|---|---|
| Run analyses, the log and the run timer, History | Yes |
| Results tables and quantification | Yes |
| Calibration, score plots, chromatograms and spectra, Raw data, **Download from UniProt**, Assistant | Yes. The worker contains the `opendia-science` helper. On Linux the helper needs Ubuntu 24.04, RHEL 10 or a newer Linux. |
| **Add files**, **Browse…** | Yes. They open OpenDIA's own file dialog, with the files of the other computer. Do not use **System dialog…** in it: that dialog appears on the screen of the other computer. |
| Drag and drop of files from your own computer | Copies the files to the other computer first. For large runs, copy them with `scp` or `rsync` instead. |

## Prediction store

A FASTA search predicts retention time, ion mobility and fragment spectra of every peptide (PeptDeep). OpenDIA keeps
these predictions in a store and predicts only the peptides that are not in it yet. `install-engine` (and **Install
OpenDIA** in the app) also downloads a prefilled store for the human proteome (1 GB, UniProt 2026_04, OpenDIA's
default digestion; timsTOF `.d` and Thermo `.raw` at NCE 30). The first human FASTA search then needs no prediction.
Other organisms and settings still work: OpenDIA predicts what is not in the store and adds it.

The store comes in parts per instrument. `--instruments` chooses them (the app has a checkbox per instrument):

| `--instruments` | Data | Download |
|---|---|---|
| `timstof` | Bruker timsTOF `.d` | 0.56 GB (RT, CCS, MS2) |
| `thermo` | Thermo `.raw` (instrument `auto`) | 0.48 GB (RT, MS2) |
| `all` (default) | both | 0.98 GB |

To add the other instrument later, run `install-engine --instruments <other>` again, or tick it in the app under
**Scientific settings > Library prediction > Prediction store** and click **Install**. With a FASTA, the app also
offers the store for the instrument of your runs below the FASTA field. It downloads only the missing part into the same store, next to the predictions that
your analyses added. Other instruments (`Lumos`, `ThermoTOF`, `SciexTOF`) and other NCE values are not in the
store: their first search predicts MS2.

Where the store goes (first match):

1. `opendia-worker install-engine --prediction-store DIR`
2. `OPENDIA_PREDICTION_STORE`
3. `~/.cache/OpenDIA/predictions` (or `$XDG_CACHE_HOME/OpenDIA/predictions`; macOS `~/Library/Caches/OpenDIA/predictions`)

The engine remembers this folder (`prediction-store.path` in the engine folder). Analyses from the app and `OpenDIA` in
your own job scripts use it, on every node, unless `OPENDIA_PREDICTION_STORE` is set. `--no-prediction-store` skips the
download. Run `install-engine` again to install the store later, for another instrument or into another folder; it
adds only what is missing.

**On a cluster:**

- Run `install-engine` on a login node (it needs internet), and put the store where the compute nodes see it, for
  example `--prediction-store /project/mylab/opendia-predictions`. The store grows with new peptides and settings up
  to 20 GB (then it removes the least recently used models), which may not fit a home quota.
- Do not use node-local `/tmp` or `$TMPDIR`: each job would start with an empty store. A scratch folder that the
  cluster cleans up works, but OpenDIA then predicts again after a cleanup.
- Many jobs on many nodes can use one store at the same time, also on NFS: each job adds its predictions as a new
  file and never changes a file that another job reads.
- One store for the lab: install it once into a shared folder that the group can write to
  (`chmod -R g+rwX` and `chmod g+s` on its folders), and have everyone use `--prediction-store` with that folder or
  set `OPENDIA_PREDICTION_STORE`. A store that a user can only read also works: OpenDIA reads it and predicts the rest
  each time without saving it.

If the folder cannot be written or has less than 2 GB free, `install-engine` says so and installs the engine
anyway: OpenDIA works without the store, it only predicts more. Choose a folder as above and run `install-engine`
again.

## Update opendia-worker

```bash
./opendia-worker-linux-x64 update --check   # only tell whether there is a newer version
./opendia-worker-linux-x64 update           # install it
```

`update` downloads the newest `opendia-worker` from the releases page, checks its SHA-256, starts it once to see
that it runs on this computer, and only then replaces the file. A running OpenDIA of this computer then restarts
with the new version, with the same port and link (one that runs an analysis keeps running and says so; run
`update` again later). The web app does the same with **Update now** when it shows that a new `opendia-worker` is
available. You need write access to the folder of the file; otherwise download the new file yourself. On a cluster,
run `update` on a login node (it needs internet); a worker in a batch job restarts inside the job.

## Troubleshooting

| What you see | What to do |
|---|---|
| "Open the full link" | The key is missing. Run `opendia-worker status` on the other computer and open the whole link. |
| "Unexpected Host header" | Use `127.0.0.1` in the address, not `localhost` or the name of the other computer. |
| The page does not load, and `ssh` shows `connect failed: Connection refused` | OpenDIA does not run on that computer and port. Run `opendia-worker status` on the computer in the `ssh` command. On a cluster, check that the job still runs. |
| "Lost the connection to OpenDIA" | The tunnel closed or OpenDIA stopped. Open the tunnel again and reload the page. After a restart of OpenDIA, use the new link. |
| `install-engine` says `HTTP 404` | The repository is private: set `GITHUB_TOKEN`. |
| `install-engine` cannot connect | The computer has no internet. On a cluster, run it on a login node. |
| "The prediction store cannot be written" | Run `install-engine --prediction-store DIR` with a folder that you can write to and that the compute nodes see (see [Prediction store](#prediction-store)). |
| `GLIBC_2.28 not found` | The Linux of that computer is too old for `opendia-worker`. |
| `GLIBC_2.38 not found` (or `2.39`) in a plot, Raw data or UniProt error | The Linux of that computer is too old for the `opendia-science` helper. Analyses and result tables still work. |
| "Could not read the calibration reports: Unknown science operation" | The `opendia-science` helper in the worker is older than the app. Use a newer `opendia-worker`. |

## Without opendia-worker

From a checkout of this repository you can do the same with `npm run worker -- start` (after
`npm run build`). `npm run web:local -- --port 8765` also works through a tunnel, but it has no key.
Use it only on a computer that only you use. To build the single file yourself, see
[Development](DEVELOPMENT.md#build-opendia-worker).

The desktop app always runs OpenDIA on the computer where it is open. In the desktop app,
**Use another computer** copies the link, so that you can open it in your browser.
