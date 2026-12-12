# Releasing OpenDIA

There are two kinds of release, each started by publishing a GitHub release:

| Release tag | What CI builds | Workflow | Time |
|---|---|---|---|
| `engine-v<x.y.z>` | The OpenDIA engine (OpenMS OpenDIA with PeptDeep/ONNX prediction, Thermo `.raw`, Bruker `.d`, SCIEX `.wiff`) for Linux x64, macOS Apple silicon and Windows x64 | `.github/workflows/engine.yml` | hours the first time, then about 1 h (cached) |
| `v<x.y.z>` | The desktop app with the engine inside: Linux AppImage and `.deb`, macOS `.dmg`, Windows installer `.exe` | `.github/workflows/app.yml` | about 30 min |

The engine changes rarely (a new OpenMS revision); the app can be released as often as needed and
reuses the engine named in `engine/engine.json`.

## Versions

- App version: `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`
  (and `Cargo.lock`). Change them together with `node scripts/version.mjs app <x.y.z>`.
- Engine version and the OpenMS revision it is built from: `engine/engine.json`. Change them with
  `node scripts/version.mjs engine <x.y.z> --openms-ref <commit>`.
- `node scripts/version.mjs` shows both; `node scripts/version.mjs check <tag>` is what CI runs to
  refuse a release whose tag does not match the files.

Use [semantic versions](https://semver.org): increase the patch number for fixes, the minor number
for new features. Pre-release tags (`v0.3.0-rc.1`, `v0.1.0-alpha.1`) are fine; mark such GitHub releases as
pre-releases.

## Release a new engine

1. Pick the OpenMS commit (normally the head of `develop`) and set it:
   `node scripts/version.mjs engine 0.2.0 --openms-ref <commit>`
2. Optional but recommended: commit, push, then run **Actions > OpenDIA engine > Run workflow**.
   It builds and checks all three platforms without publishing anything.
3. Commit and push the change, then publish a release. `--latest=false` keeps the newest app release
   Latest (the desktop app updates from `releases/latest`; CI also restores it):
   `gh release create engine-v0.2.0 --title "OpenDIA engine 0.2.0" --notes "" --latest=false`
4. CI builds each platform, runs the engine on a small Thermo `.raw` file and a FASTA on a clean
   machine (checks .NET/Thermo and ONNX prediction), installs it on PATH, and attaches
   `opendia-engine-0.2.0-<platform>.tar.gz|zip` and `SHA256SUMS-engine.txt` to the release.

If the first build hits the 6-hour limit while building the OpenMS dependencies, re-run the failed
jobs: the dependencies built so far are cached.

To rebuild a published engine release from the current `main` (for example after a packaging
fix), run the workflow with **release_tag** set:
`gh workflow run engine.yml -f release_tag=engine-v0.2.0`. It replaces the attached archives.

## Prediction store

An engine can name a prefilled store of PeptDeep predictions (`predictionStore` in `engine/engine.json`). Installing
the engine (`opendia-worker install-engine`, **Install OpenDIA** in the web app) then downloads it into the store
directory of OpenDIA (docs/REMOTE.md#prediction-store). The store only helps an engine whose models it was made with:
the engine CI fails when the namespaces of the packaged models are not the store's.

To publish a new store (for example for new models, or another proteome):

1. Make it with an OpenDIA of the engine's OpenMS commit, with a `SHA256SUMS` of its segments and a `README.md`.
   Make each instrument in its own run, so that its MS2 segments are separate files (their names have the host and
   process of the run).
2. Pack it in parts per instrument, so users download only what their data needs (the header of
   `scripts/prediction-store.mjs` has the command for the human store). A part names the instruments that need it
   (`all`, `timsTOF`, `QE`) and globs of its segments; every segment must be in exactly one part. The script checks
   the segments, writes one `dist-store/opendia-prediction-store-<name>-<part>.tar.gz` per part and sets
   `predictionStore` in `engine/engine.json`.
3. `gh release create prediction-store-human-2026_04 dist-store/*.tar.gz
   --title "OpenDIA prediction store human-2026_04" --notes-file <store dir>/README.md --latest=false`
4. Release the engine (above): only engines built after step 2 name the store.

## Release the app

1. Check that the `Unreleased` section of [CHANGELOG.md](CHANGELOG.md) describes the release, then
   `node scripts/version.mjs app 0.2.0`, commit, push.
2. Optional: **Actions > OpenDIA app > Run workflow**. Leave the field empty to use the engine
   release from `engine/engine.json`, or enter the run ID of an **OpenDIA engine** run to test an
   engine that is not released yet.
3. Publish the release: `gh release create v0.2.0 --title "OpenDIA 0.2.0" --notes ""`
4. CI builds the three packages with the engine inside, checks that the engine in each package runs
   (and that the Linux app window starts), then attaches the packages, the engine archives and
   `SHA256SUMS.txt` to the release. It also attaches the signed update files (`.sig`, the macOS
   `.app.tar.gz`) and `latest.json`, which the app's **Install and restart** reads.

### Update signing key

The app installs an update only when its signature matches the public key in
`src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). The release build signs with the private key in the
secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` of the GitHub environment `release`
(Settings > Environments; the build job of `app.yml` uses it). A release fails without
them; a build by hand without them makes no update files.

- Keep a copy of the private key and its password outside GitHub (a password manager). GitHub secrets cannot be
  read back.
- If the key is lost, make a new pair (`npx tauri signer generate -w <file> -p <password>`), put the new public
  key in `tauri.conf.json` and the new secrets in GitHub. Installed apps cannot check the new signatures, so
  their users install the next version by hand once.

## Changelog

[CHANGELOG.md](CHANGELOG.md) is part hand-written, part automatic:

- **By hand, as you work:** add user-visible changes under `## [Unreleased]` (Added, Changed,
  Fixed), in plain words.
- **Automatically, on publishing a release** (`.github/workflows/changelog.yml`): an app release
  `v<x.y.z>` moves the Unreleased notes into a new `## [x.y.z] - <date>` section and starts a new
  empty Unreleased section; an engine release `engine-v<x.y.z>` adds `## [engine x.y.z] - <date>`
  with the OpenMS commit it was built from and leaves the Unreleased notes alone. Both append the
  commits since the previous release of the same kind and a link to the full comparison, commit
  CHANGELOG.md to the default branch, and put the section into the GitHub release notes (below
  anything typed into the release form).
- `node scripts/changelog.mjs release <tag> --date <YYYY-MM-DD> --commits <file>` does the same
  locally, for checking.

## Browser preview on GitHub Pages

`.github/workflows/web-preview.yml` publishes a build of the frontend to GitHub Pages. It runs by
itself on each push to `main` that changes the web app (`src/`, `public/`, `index.html`,
`stats.html`, `vite.config.ts`, `package.json` or `package-lock.json`, and the workflow itself).
A push publishes like an alpha test build: the same tests and checks, without the acceptance record.
You can also run it by hand. A manual run refuses to publish unless
`.github/web-preview/READY.md` records a manual check of the exact commit in Chromium, Firefox and
the desktop app (copy `READY.example.md`). Pages needs a public repository or a paid plan.
For an alpha test, tick **Alpha test build** when you run the workflow: it runs the same tests and
checks and publishes without the record.

Pre-release versions (`0.1.0-alpha.1`): publish the engine and app releases as pre-releases
(`gh release create ... --prerelease`). The web version's **Install OpenDIA** uses the newest full
release, and a pre-release only when no full release has an engine yet.

## What users download

- Desktop: the AppImage/`.deb`, `.dmg` or `-setup.exe` from the latest release. Nothing else to install.
- Web version (`npm run web:local`): without an installed OpenDIA, **Analysis > Install OpenDIA**
  downloads the engine for the computer from the latest release, checks its SHA-256, unpacks it
  (`~/.local/share/opendia`, or `%LOCALAPPDATA%\OpenDIA` on Windows) and runs its installer, which
  puts `OpenDIA` on the PATH. While the repository is private the worker needs a token:
  `GITHUB_TOKEN=$(gh auth token) npm run web:local`.
- Workstation or cluster: download `opendia-worker-<platform>` (built by `app.yml` on Linux and
  macOS) and follow [docs/REMOTE.md](docs/REMOTE.md).
- Command line only: download `opendia-engine-<version>-<platform>` from a release, unpack it
  anywhere and run `install.sh` (Linux, macOS) or `install.ps1` (Windows).

## Signing

- macOS: without Apple credentials the app is signed ad hoc. macOS then says the downloaded app
  "is damaged"; users run `xattr -dr com.apple.quarantine /Applications/OpenDIA.app` once. To sign
  and notarize, add the repository secrets `APPLE_CERTIFICATE` (base64 `.p12`),
  `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`
  (app-specific password) and `APPLE_TEAM_ID`; the app workflow uses them automatically.
- Windows: the installer is unsigned, so SmartScreen asks for confirmation ("More info > Run anyway").

## Supported systems

- Linux x64 with glibc 2.39 or newer (Ubuntu 24.04, Debian 13, Fedora 40 and later); the engine is
  built on Ubuntu 24.04.
- macOS 15 or newer on Apple silicon.
- Windows 10/11 x64.
