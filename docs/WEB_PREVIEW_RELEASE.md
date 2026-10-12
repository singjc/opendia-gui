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
