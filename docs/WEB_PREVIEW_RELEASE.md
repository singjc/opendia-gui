# OpenDIA browser-preview acceptance and deployment

This is a **static browser preview** of the same React application. It is *not* a hosted OpenDIA analysis service. Only user-selected exported `.results.tsv` and peptide/protein matrix TSV files can be read in the browser using the existing TypeScript streaming parsers. The example data are **synthetic, not experimental results**. The native scored OSW/OSWPQ reader, Numpress XIC/XIM reader, Tauri dialogs, Ollama and executable launch are **desktop-only**.

## Local browser verification (required before publishing)

```bash
npm ci
npm test
npm run build
node scripts/check-web-dist.mjs
npm run dev -- --host 127.0.0.1
```

Visit `http://127.0.0.1:1420` with a **normal browser**, not the Tauri WebView. Verify in both Chromium and Firefox:

1. Existing sidebar/theme/tutorials render without JavaScript exceptions. Results opens by default.
2. **Load synthetic example** displays a prominent synthetic warning, a sortable/filterable table, metrics, and quantification plots. It does not show scored OSW/OSWPQ q-value curves or XICs.
3. **Results TSV** opens a locally selected genuine exported file; header/summaries follow the file, with no network upload. **Matrix TSV** opens a selected quantitative matrix.
4. Analysis cannot launch a process; Chromatograms reports native-only decoding; Assistant reports native-only Ollama/AI. No native calls occur in the browser.
5. Check developer-tools Network: no scientific data requests or third-party AI/database requests. Review the Console for errors.
6. Check responsive layout and guided tours. Confirm that no private paths, keys, raw spectra, or user datasets appear in deployed `dist/`.
7. Independently test that desktop `npm run tauri dev` still executes native workflows and preserves its UI.

A successful `npm run build` **alone is not sufficient** to publish. Run the browser tests, record the validation in the handoff, and only then create `docs/WEB_PREVIEW_READY.md` in your own repository with the verified date, browsers, commit SHA, and tester. That opt-in file unlocks the manually triggered GitHub Pages workflow.

## GitHub Pages

1. Make sure the repository is suitable for public deployment; publishing `dist` does not mean the source repository must contain raw scientific data. Review visibility and secrets.
2. In repository **Settings → Pages → Build and deployment**, choose **GitHub Actions**.
3. After acceptance, create and commit `docs/WEB_PREVIEW_READY.md` (this is a deployment gate, not the rolling authoritative handoff).
4. Make sure the workflow is present on the repository default branch (GitHub requires this for `workflow_dispatch`). Trigger **Actions → OpenDIA Browser Preview → Run workflow**. The workflow uses the dynamic project-base path `/<repository>/` and publishes only `dist/`.
5. Verify the deployed site at `https://OWNER.github.io/REPOSITORY/`, including refresh, assets, local TSV import and synthetic example. GitHub Pages hosting limits and repository visibility conditions apply.

For a custom domain / root-hosted site, set the Vite base to `/` instead of `/<repository>/` and review workflow configuration before running.

## Next scientific milestones

- Browser File API for additional outputs only when their encodings can be read correctly and safely, with exact 64-bit IDs.
- Optional authenticated remote OpenDIA service with bounded jobs, privacy and upload consent (not part of the preview).
- Avoid copying or approximating native C++ scoring, FDR, extraction, calibration or inference code.

## v13.14 automated smoke and release approval

The release workflow now performs a **real headless Chromium smoke check** on the Vite
production preview. It validates the rendered Results page, synthetic data loading,
navigation to the disabled browser-only Assistant and Analysis states, and ensures
that the preview does not initiate external HTTP requests or throw uncaught browser
exceptions. No dataset upload or native engine execution occurs during this test.

### Node version for local Chromium smoke

The desktop app, TypeScript build, and JavaScript unit tests are known to run
on Node 18, but the **headless Chromium CDP smoke runner requires Node 22+**
because it uses the global `WebSocket` API. GitHub Actions already selects
Node 22. The smoke runner now reports this requirement before starting Chrome.

Check the local runtime and, if you use `nvm`, select Node 22 only for this
terminal session:

```bash
node --version
command -v nvm || echo "nvm not available; install Node 22 through your preferred Node manager"
nvm install 22
nvm use 22
node scripts/smoke-web-preview.mjs
```

If you do not have `nvm`, install Node 22 using your normal Node.js version
manager rather than running a downloaded shell installer silently. Node 18 is
not a successful smoke-test environment. **Do not approve deployment** until
the headless browser test, manual Firefox and desktop checks pass.

The headless check is an additional gate, not a replacement for manual Firefox,
privacy and desktop testing. It requires Node.js 22 and Chromium/Google Chrome;
set `CHROME_BIN=/path/to/chrome` if automatic discovery fails. Run locally after
`npm run build`:

```bash
node scripts/smoke-web-preview.mjs
```

When testing a project-relative Pages build, use the same base for build and smoke:

```bash
VITE_PUBLIC_BASE=/YOUR_REPOSITORY/ npm run build
VITE_PUBLIC_BASE=/YOUR_REPOSITORY/ node scripts/check-web-dist.mjs
VITE_PUBLIC_BASE=/YOUR_REPOSITORY/ node scripts/smoke-web-preview.mjs
```

After verifying this exact source commit, create a separate acceptance commit:

```bash
cp docs/WEB_PREVIEW_READY.example.md docs/WEB_PREVIEW_READY.md
# Edit docs/WEB_PREVIEW_READY.md: actual tester, test date, 40-character
# source commit, and verified approved/passed values. Do not automatically
# assert success in a script.
node scripts/verify-web-approval.mjs  # Valid only after the approval commit
```

`Tested-commit` is the complete SHA of the **source commit that was manually tested**.
The approval file must be committed after that source commit. If source, tests,
workflow, dependency lockfile, or Vite config subsequently changes, the release
will fail until it is retested and reapproved.

GitHub Pages must be enabled using **Settings → Pages → GitHub Actions**; the
workflow must exist on the repository's default branch before manual dispatch.
For a public deployment, carefully consider repository visibility and the URL.
The browser preview only distributes static generated assets, not private data.

Do not add the authoritative project handoff to Git; the approval file is a
separate intentional release artifact and may be committed when the user approves.
