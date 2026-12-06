# Development

## Setup

- Node.js 22 (`nvm use` reads `.nvmrc`) and npm.
- Rust (stable) for the desktop app and the `opendia-science` reader.
- For the desktop app on Linux, the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/):

  ```bash
  sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev \
    libxdo-dev libssl-dev libdbus-1-dev pkg-config build-essential
  ```

- An OpenDIA engine: a release package (on PATH after its `install.sh`/`install.ps1`), or your own
  OpenMS build with `WITH_ONNX`, `WITH_THERMO_RAW` and `WITH_OPENTIMS`.

```bash
npm ci
```

## Run

```bash
npm run tauri dev          # desktop app, with hot reload
npm run web:local          # web version at http://127.0.0.1:8765/ (builds the frontend first)
npm run dev                # frontend only at http://127.0.0.1:1420/ (cannot run analyses)
```

`npm run web:local` accepts `--engine <path to OpenDIA>` (default: the one on PATH),
`--data-root <folder>` (where file dialogs open), `--output-root <folder>` (default results folder
and worker bookkeeping) and `--port`. The Results score plots and the identification evidence in
the web version need the Rust reader:

```bash
cargo build --release --manifest-path src-tauri/Cargo.toml --bin opendia-science
```

In the desktop app during development, choose the OpenDIA program on the Analysis page, or put
one on PATH; release builds use the bundled engine.

## Test

```bash
npm test                                         # Node tests and a syntax check of every .ts/.tsx file
npx tsc --noEmit -p .                            # type check
npm run build                                    # production frontend
cargo test --manifest-path src-tauri/Cargo.toml  # Rust tests
```

Tests live in `tests/*.test.mjs` and import the TypeScript sources directly (`scripts/run-tests.mjs`
compiles them with esbuild). Worker tests start a real worker on a free port with a fake OpenDIA
script, so they need a POSIX shell.

## Build opendia-worker

`opendia-worker` runs the web version on a workstation or cluster ([guide](REMOTE.md)). From a
checkout, `npm run worker -- start` does the same as the released file (after `npm run build`).
To build the single file:

```bash
cargo build --release --manifest-path src-tauri/Cargo.toml --bin opendia-science  # optional
npm run build:worker                                   # build/worker/opendia-worker-<platform>
```

`scripts/build-worker.mjs` bundles the worker with esbuild and embeds `dist/`,
`resources/formats.json`, `scripts/stage-bruker-zip.py` and, if it exists,
`src-tauri/target/release/opendia-science` into a copy of the running Node (a Node single executable
application, injected with postject). Options: `--out <folder>`, `--dist <folder>`,
`--science <file>` (`--science ''` leaves the helper out). The build stops if the helper is older than
the Rust source, because an old helper does not know the newer views. The file runs on Linux with the
glibc of the Node that built it (official Node 22: 2.28) and, with the helper, the glibc of the
computer that built the helper.

## Package the engine locally

```bash
bash engine/package.sh --build ~/openms-build --source ~/OpenMS --platform linux-x64 \
  --version 0.0.0-local --out dist-engine --dotnet <.NET 8 runtime folder>
bash engine/smoke.sh dist-engine/opendia-engine-0.0.0-local-linux-x64
```

Linux needs `patchelf`, macOS `dylibbundler`. To build the desktop app with that engine inside,
copy the folder to `src-tauri/engine-bundle/` and run
`npm run tauri -- build --config src-tauri/tauri.engine.conf.json`.

## Versions, changelog and releases

Add user-visible changes to the `Unreleased` section of [CHANGELOG.md](../CHANGELOG.md) as you go.
Releases are built by GitHub Actions; see [RELEASING.md](../RELEASING.md).
