# OpenDIA GUI — Authoritative Project Handoff

**Updated:** 2026-10-10  
**Project:** OpenMS / OpenDIA GUI  
**Milestone in progress:** v13.0 incremental GUI improvements; scored-data FDR/query work remains blocked on specimen audit  
**Current implemented baseline:** v11 user-confirmed functionality, v12 usability changes, v12.1 corrections present in archived source; v13.0 sandbox overlay prepared  
**Development approach:** Ponytail — inspect first, reuse existing code, minimize dependencies and abstractions, preserve scientific correctness

---

## 1. Executive summary

OpenDIA GUI is an ongoing scientific software project to provide a modern, cross-platform desktop and eventually web interface for the OpenMS/OpenDIA mass-spectrometry analysis engine.

This is **not a new application**. The GUI is already implemented and has successfully executed real OpenDIA analyses through its Tauri desktop application.

Current capabilities include:

- OpenDIA analysis configuration, execution, progress monitoring and cancellation.
- Support for multiple raw-data, library and FASTA formats.
- Analysis profiles, input manifests, history and persistent configuration.
- Dynamic OpenDIA command-line help and advanced scientific parameters.
- Filtered results TSV explorer and quantitative QC plots.
- Peptide and protein abundance-matrix QC.
- OSW/OSWPQ rank-1 target–decoy score histogram and cache.
- Native XIC/XIM Parquet reading with Numpress and zlib decoding.
- Results-linked chromatogram and mobilogram inspector.
- Exact 64-bit OpenMS feature identity matching.
- Interactive XIC/XIM plots, including zoom, pan, box zoom, tooltips and ion visibility.
- Side-by-side XIC/XIM presentation with a shared ion legend.
- Resizable Results inspector and independent Tauri pop-out window.
- SVG/PNG export controls (file creation still needs verification/fixing).
- Virtual scrolling over the retained filtered feature-table rows.
- Experimental GUI-only and bundled-engine AppImage packaging.

The user has confirmed that XIC and XIM data render successfully for actual PXD017703 results.

The remaining research-facing milestone is a scored-workflow feature explorer supporting **all available rank-1 scored candidates**, not only identifications included in the FDR-filtered TSV, together with authoritative peak boundaries, FDR threshold visualization and improved feature filtering.

### Current acceptance state

- **Confirmed:** Native OpenDIA execution, desktop GUI functionality, XIC/XIM display, rank-1 target–decoy histogram, source Git initialization.
- **Confirmed from latest reported workstation run:** 22/22 JavaScript tests passed, 20/20 Rust tests passed, and Tauri development mode launched.
- **Previously failed:** v12 TypeScript production build due to 15 errors in `ResultsExplorer.tsx`.
- **Correction prepared:** v12.1 restores the accidentally modified matrix table and missing selected-matrix binding.
- **Not yet reconfirmed:** v12.1 production build on the workstation; archived source does contain the restored `MatrixPlots` and `matrix = matrices[level]`.
- **AppImage:** GUI-only AppImage was successfully bundled at approximately 82.66 MiB but failed to launch due to missing GStreamer `appsink`. A v12.1 packaging correction is prepared but its runtime success has not been confirmed.
- **v13.0 sandbox overlay prepared (not workstation validated):** native SVG/PNG saving, exact selected-row XIC RT overlays and per-column filters for retained TSV rows. The scored OSW/OSWPQ explorer, q-value FDR marker/curve and XIM bound shading remain pending.

Do not turn a prepared overlay, successful unit test, screenshot or design proposal into a claim of production validation.

---

## 2. Project vision and goals

Build a polished scientific user interface for the OpenMS/OpenDIA ecosystem, with the long-term goal of allowing researchers to configure, execute, inspect, troubleshoot and compare DIA analyses without working directly with extensive command-line parameters.

### Main goals

1. Cross-platform desktop support for Linux, Windows and macOS.
2. A future browser interface backed by authenticated local or remote scientific services.
3. Accessible, reproducible OpenDIA analysis setup and execution.
4. Native FASTA-driven library-free and traditional spectral-library workflows.
5. Interactive identification, quantification, chromatography, mobilogram and future spectrum inspection.
6. Analysis provenance, saved configurations, run history and exported evidence.
7. A standalone PeptDeep prediction interface and compatible prediction-cache management.
8. Future optional provider-neutral AI assistance.
9. End-user installers that do not require Rust, Node.js or a C++ development toolchain.

### Architectural boundary

**OpenMS/OpenDIA C++ is the scientific engine of record.**

The GUI must not independently reimplement scientific scoring, extraction, prediction, quantification or false-discovery-rate estimation.

Rust is responsible for native services, file access, execution and appropriately bounded reading of scientific output formats.

React/TypeScript is responsible for display, user interaction and non-scientific UI transformations.

### UI principles

- Clarity
- Consistency
- Visual hierarchy
- Progressive disclosure
- Visibility and feedback
- Error prevention and recovery
- Accessibility

Scientific reproducibility, metadata provenance and numerical fidelity apply throughout.

---

## 3. Development environment

The user's development workstation runs Ubuntu/Pop!_OS Linux.

### Repository locations

GUI repository:

`/home/sing/Documents/github/opendia-gui`

OpenMS C++ source:

`/home/sing/Documents/github/OpenMS`

OpenMS build:

`/home/sing/Documents/github/openms-build`

OpenDIA executable:

`/home/sing/Documents/github/openms-build/bin/OpenDIA`

Representative scientific dataset:

`/home/sing/Documents/datasets/PXD017703`

Representative GUI analysis output:

`/home/sing/Documents/datasets/PXD017703/gui_test`

These are paths on the user's workstation, not paths guaranteed to exist in a future assistant's sandbox.

### Technology

| Component | Technology |
|---|---|
| Frontend | React, TypeScript, Vite 6, CSS |
| Desktop shell | Tauri 2 |
| Native services | Rust |
| Scientific engine | OpenMS/OpenDIA C++ |
| Native OSW reading | SQLite |
| OSWPQ reading | ZIP/Parquet |
| XIC/XIM reading | Rust Parquet reader and Numpress decoder |
| Test runner | Node.js test harness and Cargo |
| Distribution | Tauri AppImage packaging proof of concept |

Prefer existing libraries and native platform features.

Avoid introducing an independent state-management framework, new scientific-scoring library or another charting framework unless the actual implementation clearly requires it.

---

## 4. Repository structure

Important files include:

| File | Purpose |
|---|---|
| `src/App.tsx` | Main application and workspace navigation |
| `src/ResultsExplorer.tsx` | Results table, filtering, selection and quantitative QC |
| `src/ScoreQCPlot.tsx` | Target–decoy score histogram |
| `src/LinkedTraceDock.tsx` | Docked and pop-out Results-linked XIC/XIM |
| `src/TracePlot.tsx` | Interactive scientific trace chart |
| `src/traceMath.ts` | Plot interaction and coordinate calculations |
| `src/traceLink.ts` | Exact Results-to-trace identity resolution |
| `src/ChromatogramViewer.tsx` | Standalone manual XIC/XIM viewer |
| `src/results.ts` | Exported TSV parsing and feature table handling |
| `src/scoring.ts` | Frontend scoring-data types and helpers |
| `src/matrix.ts` | Matrix QC computation |
| `src/command.ts` | Safe OpenDIA command generation |
| `src/formats.ts` | Input-format handling |
| `src/help.ts` | Dynamic help parsing |
| `src/logs.ts` | Execution-log parsing and filtering |
| `src/styles.css` | Application styling |
| `src/vite-env.d.ts` | Vite asset declarations |
| `src-tauri/src/lib.rs` | Tauri command registration |
| `src-tauri/src/runner.rs` | Native execution and result discovery |
| `src-tauri/src/scoring.rs` | OSW/OSWPQ scored-data reading and caching |
| `src-tauri/src/traces.rs` | XIC/XIM discovery and decoding |
| `src-tauri/src/numpress.rs` | Numpress decoding |
| `src-tauri/capabilities/` | Tauri native permissions |
| `scripts/build-appimage-poc.sh` | AppImage building |
| `scripts/test-packaging-poc.sh` | Packaging staging verification |
| `scripts/verify-appimage-poc.sh` | AppImage structural checks |
| `tests/` | Frontend unit/regression tests |

Inspect the exact current checkout before changing APIs, signatures or state ownership.

The authoritative source should come from a newly archived workstation checkout. Historical overlays are only reconstruction references.

---

## 5. Git initialization and state

The GUI originally was not a Git repository.

On 2026-10-09, the user successfully initialized it and created the first commit.

**Initial commit:** `ce2589b`

**Commit message:** `Initial OpenDIA GUI with interactive trace inspector`

**Initial branch:** `main`

**Subsequent working branch:** `feature/gui-trace-usability-v12`

The v12 overlay was applied after creation of the feature branch.

The v12.1 correction was provided afterward. The exact latest status of its application and commit is not confirmed.

Do not assume the working tree is clean or that v12/v12.1 has already been committed.

### Git conventions

For each future implementation:

1. Inspect `git status --short`, branch and recent commits.
2. Prefer a dedicated feature branch when starting substantive work from a clean baseline.
3. Never overwrite unrelated local changes.
4. Supply repository-relative source overlays.
5. Include explicit, path-based `git add` and `git commit` commands.
6. Preserve the handoff alongside source changes.

The repository must ignore generated artifacts such as:

- `node_modules/`
- `dist/`
- `src-tauri/target/`
- Local Tauri packaging configuration
- Generated bundle assets/binaries
- `.AppImage` output files
- Source `.tar.gz` archives
- Experimental run data

An earlier `git diff --cached --check` reported a trailing blank line in `src/main.tsx`. This was a non-fatal whitespace warning. Git initialization and commit succeeded.

---

## 6. Analysis execution and input support

Implemented analysis capabilities include:

- mzML and gzipped mzML.
- mzXML and sqMass where supported.
- Thermo RAW.
- Bruker `.d` directories and `.d.zip` archives.
- FASTA and related extensions.
- PQP and other supported transition-library formats.
- Text, TSV and JSON input manifests.
- Configurable threads, output directory and working format.
- Advanced scientific settings and command preview.
- Live searchable logs, saved logs, cancellation and history.
- Dynamic help from the selected OpenDIA binary.

The GUI safely constructs argument vectors; it does not execute user-provided advanced arguments through a shell.

Recognizing a file extension does not guarantee that every OpenDIA build supports that reader.

### User-confirmed analysis

OpenDIA has been successfully executed through the GUI using PXD017703 Bruker DIA data and a PQP library.

One representative analysis used:

- Bruker `.d` data derived from `.d.zip`.
- PQP library.
- SQLite working format.
- TSV output.
- Ten threads.
- `TargetedDataExtraction:readOptions cacheWorkingInMemory`.

Representative execution time was approximately 1 minute 42 seconds.

An earlier run warned about 666 inferred replacements of conflicting peptide group labels. Preserve such scientific warnings in run provenance.

---

## 7. Results Explorer and quantitative QC

### Current filtered results explorer

The existing GUI can load exported `*.results.tsv` results.

Current functions include:

- Run and q-value filtering.
- Text search.
- Feature selection and details.
- Sortable feature-table headers.
- Exact 64-bit precursor and feature ID preservation.
- Run-level abundance and feature summaries.
- Selection-driven chromatogram/mobilogram loading.
- Virtual scrolling in the filtered table.

The v12 implementation retains at most approximately 150,000 rows for interactive table navigation. Global TSV aggregate statistics are calculated over the complete parsed file.

**Important:** Virtual scrolling over retained records is not the same as complete access to all source features.

The exported Results TSV is normally filtered by OpenDIA's identification threshold. It cannot substitute for an unfiltered scored-feature explorer.

### Quantification QC

Peptide and protein matrix TSVs support:

- Per-run detection completeness.
- Nonzero quantitative counts.
- Abundance distributions.
- Log2 abundance summaries.
- Quantitative totals.
- Run-level comparisons.

Missing, zero and invalid abundance entries require appropriate handling.

The GUI must not silently apply additional scientific normalization.

### v12.1 matrix regression

The v12 virtual-scroll edit accidentally altered the separate `MatrixPlots` summary table and removed a selected-matrix variable.

This caused 15 TypeScript production-build errors.

The v12.1 correction restores the non-virtualized matrix summary and `const matrix = matrices[level]`, while keeping feature-table virtualization.

The corrected production build still requires workstation confirmation.

---

## 8. Scored OSW/OSWPQ functionality

### Existing rank-1 score histogram

The Rust backend can read score information from OSW/OSWPQ.

A previously inspected scored OSWPQ contained approximately 530,601 feature records and produced a histogram with:

- 65,546 target rank-1 entries.
- 63,851 decoy rank-1 entries.

These counts belong to that previously inspected archive; do not assume they automatically describe every later OSWPQ upload.

The score plot supports target/decoy visualization, hover behavior, histogram display normalization and a compact cache keyed to input-source metadata.

Relevant observed fields include:

- `score_ms2_score`
- `score_ms2_peak_group_rank`
- `precursor_id`

Target/decoy status is derived from precursor-library metadata.

An older `workflow.osw` contained no feature records and no suitable post-rescoring `SCORE_MS2` data, so it cannot support unfiltered scored-feature plots.

### Scientific caveats

- A raw MS2 score is not automatically an OpenSWATH/PyProphet discriminant score.
- `m_score`, q-value, FDR and `d_score` are not interchangeable.
- Use actual stored score definitions.
- A rank-1 score histogram alone does not supply a reliable 1% FDR discriminant-score cutoff.
- Run-specific scoring and pooled scoring must be distinguished.
- Missing confidence values must not be replaced with invented values.

The existing score-reader implementation should be inspected and reused for v13.

---

## 9. XIC/XIM scientific reader

Saved chromatograms and mobilograms use OpenMS Parquet-backed formats.

The Rust implementation reads selected rows, decodes compressed binary arrays and returns bounded display data.

The OpenMS compression-code family is:

| Code | Encoding |
|---|---|
| 0 | Float64, uncompressed |
| 1 | Float64, zlib |
| 2 | MS-Numpress linear |
| 3 | MS-Numpress SLOF |
| 4 | MS-Numpress PIC |
| 5 | Linear + zlib |
| 6 | SLOF + zlib |
| 7 | PIC + zlib |

Code mapping and binary semantics should always be checked against the exact current OpenMS `XICParquetFile` and `XIMParquetFile` implementations.

### Implementation history

**v7:** Initial experimental trace viewer. Parquet rows could be located but binary decoding failed.

**v9:** Native Numpress-aware decoding and Results-linked trace display implemented.

**v10:** Two-stage Parquet reading, improved selective decoding and an expanded bounded XIM scan; interactive plot and workspace-state retention.

**v11:** Exact signed 64-bit feature IDs passed through the frontend/backend boundary, fixing ambiguous mobilogram selection caused by JavaScript safe-integer limitations. Added box zoom, table sorting and Tauri pop-out.

**v12:** Shared legend, cursor-nearest actual sample behavior, improved labels, smaller markers, export controls and virtualized filtered results.

User screenshots confirm both XIC and XIM plots display for selected real features.

### Remaining scientific validation

- Compare decoded full-resolution arrays numerically against the OpenMS reference reader.
- Verify Numpress tolerances and unit conversions.
- Check full array lengths, coordinate ordering and intensity validity.
- Profile first-load performance for large XIM files.
- Verify source-row identities where repeated ion annotations appear.
- Do not treat identical legend labels as proof of duplicate scientific measurements.
- Do not silently collapse transition records with different metadata.

---

## 10. Current trace visualization

The Results-linked inspector currently supports:

- Exact run/precursor/feature association.
- Side-by-side or stacked XIC/XIM.
- Shared ion legend.
- Ion focus and visibility controls.
- Muting/hiding ions.
- Hover highlighting.
- Cursor-nearest measured-point readouts.
- Open-circle measurement markers.
- Numeric axes and gridlines.
- Wheel zoom and drag pan.
- Box zoom.
- Reset.
- Collapsible and resizable dock.
- Independent native pop-out window.
- Standalone manual chromatogram viewing.

The default dock is taller than the original viewer.

Pop-out windows use Tauri native windowing and are independent of the dock rather than continuously synchronized.

Frontend workspaces retain useful state during navigation.

### Current export issue

SVG and PNG buttons are visible.

The user reported that clicking them did not create the expected downloaded files.

The current browser/WebView download mechanism therefore must be treated as **unverified or broken**.

A future correction should inspect the existing handler and use a native save dialog/filesystem write if browser-style downloads are blocked by Tauri WebKitGTK.

Export the actual visible traces, axes, annotations, boundary overlays, labels and current viewport.

Clearly distinguish exported displayed/downsampled values from the underlying full-resolution arrays.

---

## 11. Newly uploaded scientific specimens

The latest conversation included real data from the PXD017703 workflow.

Files included:

- `workflow(2).oswpq`
- `20200505_Evosep_200SPD_SG06-16_MLHeLa_200ng_py8_S3-A1_1_2737.results.tsv`
- `20200505_Evosep_200SPD_SG06-16_MLHeLa_200ng_py8_S3-A1_1_2737.chrom.xic`
- `20200505_Evosep_200SPD_SG06-16_MLHeLa_200ng_py8_S3-A1_1_2737.chrom(1).xic`
- `20200505_Evosep_200SPD_SG06-16_MLHeLa_200ng_py8_S3-A1_1_2737.mobi.xim`
- Matching peptide matrix TSV.
- Matching protein matrix TSV.
- Screenshots of the current inspector and a reference FDR-curve design.

The exact attachments available in a future conversation must be checked. Do not presume they were carried over.

A newer archived GUI checkout was not supplied with these last specimens.

### Feature peak metadata reported from prior inspection

The exported Results TSV was reported to contain:

- `feature_id`
- `precursor_id`
- `run_id`
- `RT`
- `leftWidth`
- `rightWidth`
- `EXP_IM`
- `IM_leftWidth`
- `IM_rightWidth`

These fields provide the basis for exact feature-boundary visualization, subject to checking their definitions in the attached source and data.

### Example A

- Precursor ID: `8`
- Feature ID: `5068497022056909914`
- Apex RT: `222.005 s`
- Left RT: `218.393 s`
- Right RT: `226.375 s`

### Example B — current screenshot

- Peptide: `GALQNIIPASTGAAK`
- Charge: `2+`
- Precursor ID: `20910`
- Feature ID: `434835796569962032`
- Apex RT: `175.810 s`
- Left RT: `170.016 s`
- Right RT: `182.020 s`
- Exported m-score: approximately `6.90277e-5`

These values were reported in the preceding data discussion. Revalidate them against the uploaded file before using them as automated numerical regression fixtures.

Do not conflate a selected feature's scored boundaries with the overall precursor's extraction interval.

Some IM boundary values were previously reported as `0.0`; both zero values must not automatically be treated as a meaningful scored mobility interval.

---

## 12. v13 — requested scientific Results and chromatogram enhancements

**Status: requirements accepted; incremental v13.0 implementation and outstanding work are described in Section 21.**

The six requirements from the latest user message remain authoritative; Section 21 supersedes any historical wording below that describes all v13 features as unimplemented.

### 12.1 Scored peak-boundary shading

Add a shaded interval to chromatograms when authoritative feature boundaries are present.

Use exact `feature_id` and run identity to obtain feature-specific boundaries.

For XIC:

- Use `leftWidth` and `rightWidth` for the shaded interval.
- Use `RT` for the apex marker.
- Label the region as scored-feature peak boundaries.
- Render beneath measured traces.
- Respect the zoomed coordinate range.
- Include the overlay in SVG/PNG exports.
- Do not manufacture missing or invalid boundaries.

For XIM:

- Inspect `IM_leftWidth`, `IM_rightWidth` and the current OpenMS conventions.
- Only shade measured, valid mobility bounds.
- Preserve unit consistency with the displayed inverse reduced ion-mobility axis.
- Do not interpret absent or placeholder zero bounds as scientific regions.

When switching from a filtered TSV feature to another unfiltered scored candidate with the same precursor, the peak boundaries must update according to the newly selected feature, not remain linked to the first filtered identification.

### 12.2 Dashed 1% FDR line on the score histogram

Add a vertical dashed line at the discriminant-score threshold corresponding to the selected 1% FDR policy.

Requirements:

- Derive it from authoritative scored q-value/FDR data.
- Verify score direction and definition.
- Respect run-specific versus pooled scoring.
- Handle missing q-values or scores without approximation.
- Do not infer the cutoff from the shapes of target/decoy histograms.
- Provide an explanatory label and hover information.
- Do not confuse the cutoff score with the q-value itself.

The current histogram data contract may need a small extension rather than replacing the plot.

### 12.3 Interactive identification count versus FDR

Create an interactive curve showing the number of accepted target IDs against an adjustable FDR threshold.

The reference screenshot shows a monotonic curve, vertical hover guide and annotation containing the chosen FDR and number of IDs.

Proposed behavior:

- X axis: FDR threshold, initially 0–10%.
- Y axis: number of accepted target IDs.
- Hover with precise threshold and count.
- Show reference positions at 1%, 5% and 10%.
- Provide optional threshold selection.
- Define clearly whether counts refer to features, precursor/run pairs, peptides or proteins.
- Prefer precursor/run rank-1 target identification counts initially.
- Avoid double-counting duplicate scored candidates.
- Use stored q-values when available, with explicit rules for ties and missing values.
- Do not count decoys as accepted target identifications.
- Do not fabricate FDR points by interpolating the histogram.

The curve should share the same scored dataset and scoring policy as the 1% histogram marker.

### 12.4 Unfiltered rank-1 OSW/OSWPQ feature explorer

Add the ability to inspect scored candidates that were excluded from filtered `*.results.tsv` exports.

This is the main v13 scientific development task.

The intended Results source selector should distinguish:

- **Exported identifications** — existing filtered TSV.
- **All scored rank-1 candidates** — native OSW/OSWPQ.

The latter should include both targets and decoys as available and should not automatically discard features failing 1%/5% FDR.

Desired columns, when supported by the source:

- Run/file identity.
- Exact feature ID.
- Exact precursor ID.
- Modified peptidoform.
- Charge.
- Target/decoy.
- Rank.
- Discriminant score.
- q-value/m-score.
- RT/apex.
- Left/right peak boundaries.
- Intensity or area.
- Other relevant score provenance.

Only display columns that can be correctly derived from the exact scored schema. Do not invent missing values.

Implementation strategy:

1. Audit scored OSW and OSWPQ schema.
2. Reuse `src-tauri/src/scoring.rs`.
3. Add a bounded, read-only backend query.
4. Support filter/sort/query pushdown as practical.
5. Use server-side pagination or keyset retrieval under a virtual-scrolling frontend.
6. Preserve exact 64-bit IDs across IPC.
7. Avoid loading the entire scored archive into React.
8. Ensure selected feature identities link exactly to XIC/XIM.
9. Explicitly distinguish scored candidates from accepted identifications.
10. Preserve scientific score provenance.

The GUI should not reimplement PyProphet/OpenMS FDR estimation.

### 12.5 Per-column table filters

Add individual filter controls under feature-table headers.

Support:

- Case-insensitive text matching.
- Numeric minimum/maximum filters.
- Appropriate score/q-value ranges.
- Exact ID matching without loss of 64-bit precision.
- Target/decoy categorical selection.
- Empty/not-available values.
- Clear-one-filter and clear-all operations.

Filtering must occur before sorting and virtual scrolling.

For the scored OSW/OSWPQ table, filtering must be applied to the complete queried scored dataset, not just the currently loaded frontend window.

Use existing table components/styles. Avoid a heavy grid dependency.

### 12.6 Working SVG/PNG save operations

Investigate why the existing SVG and PNG buttons do not save a file in the Tauri desktop application.

Prioritize a simple, native, reliable solution.

Recommended approach if the existing WebView download mechanism is unreliable:

1. Serialize the current SVG representation.
2. For PNG, render the same SVG to raster data without changing scientific values.
3. Ask the user for a save destination using native Tauri facilities.
4. Write the file through a narrowly scoped native backend.
5. Display success or error feedback only after completion.
6. Test both development mode and packaged AppImage.
7. Retain a browser-appropriate implementation for eventual web deployment.

Include current ion visibility, zoom, axes and verified peak-boundary overlays.

Preserve original values and do not silently redraw a different scientific representation for export.

---

## 13. Planned v13 architecture

### Backend

Extend the existing Rust scoring reader rather than introducing a new scoring stack.

Potential responsibilities:

- Schema discovery and validation.
- Rank-1 scored-feature query.
- Filtering, sorting and bounded result pages.
- FDR threshold/cumulative identification counts.
- Exact score cutoff from stored confidence metrics.
- Feature-level peak-boundary retrieval.

The existing traces backend should remain the single shared native reader for XIC/XIM.

Where possible, use source projections and bounded scans instead of decoding unnecessary columns or rows.

### Frontend

Reuse:

- `ResultsExplorer.tsx` for table and selection.
- `ScoreQCPlot.tsx` for target/decoy score visualization.
- `LinkedTraceDock.tsx` for feature-specific plots.
- `TracePlot.tsx` for shaded peak regions and export.
- Existing filtering/sorting and visualization helpers.

Any new curve can be a small focused React component if existing plot code cannot be reused cleanly.

Avoid creating speculative generic chart or data-source frameworks.

### Scientific identity

Preserve exact numeric string or signed-64-bit representations for `feature_id` and `precursor_id` across TypeScript/Rust.

Never turn long integer identifiers into JavaScript floating-point Numbers.

Require exact run + feature matching when feature metadata are used.

Fall back to less specific identity only where explicitly verified and unambiguous.

---

## 14. AppImage packaging status

### Packaging modes

**GUI-only:** user provides a compatible OpenDIA executable.

**Full engine:** includes GUI, OpenDIA, scientific dependencies, model resources and appropriate redistributable runtime components.

### Successful build evidence

The GUI-only AppImage was created:

`src-tauri/target/release/bundle/appimage/OpenDIA_0.1.0_amd64.AppImage`

Reported size: approximately 82.66 MiB.

### Runtime failure

On Ubuntu, launching the generated AppImage reported:

`GStreamer element appsink not found. Please install it.`

The AppImage did not start successfully in that reported test.

### v12.1 packaging correction

The prepared hotfix sets:

`bundle.linux.appimage.bundleMediaFramework=true`

for both packaging modes in the generated local Tauri configuration.

Packaging staging checks passed in the authoring sandbox.

**This does not establish that the rebuilt AppImage runs.**

Required subsequent work:

- Rebuild after the configuration change.
- Test from a terminal and capture stdout/stderr.
- Check host `gst-inspect-1.0 appsink`.
- Inspect bundled GStreamer plugins and search paths.
- Test on a clean second Ubuntu-compatible machine.
- Audit shared-library compatibility and redistribution licences.
- Test the full engine bundle separately.

Do not claim that successful bundling means Linux portability.

End users must not require Node.js, Rust or a C++ compiler.

---

## 15. Verification history

### Historical project outcomes

| Stage | Evidence |
|---|---|
| Earlier Analysis GUI | Real OpenDIA execution confirmed |
| v9 | XIC Numpress decoding and Results link implemented |
| v10 | Interactive scientific chart implemented |
| v11 | Exact XIM feature matching and side-by-side XIC/XIM confirmed by screenshot |
| v12 | Shared ion legend, export controls and virtual table scrolling added |
| v12.1 | Build and AppImage configuration correction prepared |
| v13.0 sandbox | Native save, selected-row RT shading and TSV per-column filters implemented; 24 Node strip-types tests pass; workstation build/native runtime pending |

### Most recent reported workstation results

`npm ci` completed successfully, with no reported vulnerabilities.

`npm test`: **22 tests passed, 0 failed**.

`cargo test`: **20 tests passed, 0 failed**.

`npm run tauri dev`: launched successfully.

`npm run build`: failed with 15 TypeScript errors in `src/ResultsExplorer.tsx` before the v12.1 correction.

### Sandbox v12.1 checks

- JavaScript regression suite: 22/22 pass.
- Corrected TSX syntax check: pass.
- Packaging shell syntax: pass.
- GUI-only packaging staging: pass.
- Full-engine packaging staging: pass.

These sandbox checks are not equivalent to a complete workstation TypeScript/Rust/native runtime acceptance test.

### Still outstanding

- Production build confirmation after v12.1.
- Actual functioning SVG/PNG files.
- Accurate 1% FDR cutoff.
- Unfiltered scored-feature explorer.
- FDR–ID curve.
- Scored XIC/XIM boundary overlays.
- Full-array numerical comparisons with OpenMS.
- Large-XIM performance profiling.
- Duplicate-XIM source-data audit.
- GUI-only AppImage runtime success.
- Clean-machine AppImage portability.
- Engine-inclusive AppImage scientific execution.
- Windows/macOS packaging and tests.

---

## 16. Immediate next steps

### Step 0 — establish exact current source

Obtain the latest source archive from the user's workstation, or inspect the current checkout if access is available.

Verify:

- Current branch.
- Working-tree status.
- Whether v12.1 was applied.
- Whether the v12/v12.1 changes were committed.
- Presence of the current handoff.
- Current npm/Cargo test and build results.

Do not reconstruct source from old messages where the exact archive is available.

### Step 1 — restore a clean build baseline

Run:

- `npm ci`
- `npm test`
- `npm run build`
- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`
- `cargo test --manifest-path src-tauri/Cargo.toml`
- `npm run tauri dev`

Fix only confirmed new failures before expanding scope.

### Step 2 — make SVG/PNG export reliable

Inspect the existing `TracePlot.tsx` export behavior and Tauri capabilities.

Implement a minimal reliable save path and test it.

### Step 3 — implement peak boundaries

Use authoritative feature-level RT bounds and apex.

Apply to the linked XIC only when exact matching is verified.

Support properly validated XIM bounds when present.

### Step 4 — inspect actual scored archive

Audit `workflow(2).oswpq` and current OpenMS OSW/OSWPQ formats.

Identify the rank-1, target/decoy, score, q-value and feature-boundary fields.

Cross-check scored-feature identities against the exported TSV and saved XIC/XIM.

### Step 5 — extend scored backend

Implement bounded rank-1 feature listing and query filters, plus FDR threshold data.

Tests should cover target/decoy semantics, null scores, duplicate identities, ranking, 64-bit IDs and score direction.

### Step 6 — add FDR visualizations

Implement the 1% threshold marker and interactive IDs-vs-FDR plot from the same verified scored data.

### Step 7 — integrate unfiltered feature table

Allow source selection between exported TSV and scored candidates.

Add per-column text/range filters, sorting, and bounded retrieval.

Selection must drive exact Results-linked XIC/XIM.

### Step 8 — performance and release validation

Profile query latency and memory use on the uploaded large archive.

Rebuild and run GUI-only AppImage.

Then validate the full-engine AppImage and clean-machine portability.

---

## 17. Required regression and acceptance tests for v13

1. **Peak boundaries:** exact selected feature produces correct left/right shading and apex; different feature for same precursor changes the overlay; invalid or missing bounds render no shaded region.
2. **XIM boundaries:** missing/placeholder mobility bounds are rejected; correct unit mapping is verified.
3. **Score cutoff:** known fixture q-values produce an exact 1% cutoff when defined; unavailable cutoff is explicitly reported.
4. **FDR curve:** cumulative accepted targets are monotonic as the threshold increases; duplicates and decoys are handled according to declared counting semantics.
5. **Unfiltered candidate table:** rank-1 targets and decoys above and below 1%/5% thresholds appear as scored candidates; results are not labeled accepted without supporting confidence metrics.
6. **Identity:** feature IDs above 2^53 remain exact across table, filtering, sorting, Rust IPC and trace loading.
7. **Query bounds:** large OSWPQ reads do not allocate all feature records to React.
8. **Column filters:** numeric ranges, textual matching, score ranges, empty fields, sorting and scrolling work together.
9. **SVG/PNG:** real files are written and reopened; content reflects the current zoom, visible traces, annotation and any authoritative boundary shading.
10. **AppImage:** rebuilt binary launches, opens GUI and can access the required scientific services without development toolchains.

---

## 18. Source archive and provenance conventions

Before a future continuation chat, create a new exact archive of the current checkout.

Prefer a new archive over relying on reconstructed v9–v12 patch sequences.

Do not include bulky generated directories or biological raw datasets in the GUI source archive.

Include:

- Current source files and package manifests.
- Tauri config, Rust source and Cargo lockfile.
- Tests and packaging scripts.
- Updated authoritative handoff.
- Git branch/commit/status metadata in a separate text file if possible.

Scientific specimens should remain separate attachments so the next conversation can inspect their exact schema and measurements.

Avoid embedding local private data or large original raw files inside source overlays.

---

## 19. Scientific and implementation constraints

1. Treat the current exact GUI checkout and current OpenMS code as authoritative.
2. Never invent chromatograms, scores, q-values or peak boundaries.
3. Do not infer identification confidence from a visual histogram.
4. Preserve full numerical precision for 64-bit identifiers.
5. Do not collapse XIM rows merely because legend annotations match.
6. Distinguish scored candidates from accepted identifications.
7. Distinguish a partial retained TSV table from full scored-workflow access.
8. Use bounded backend queries for large datasets.
9. Reuse OpenMS scientific outputs instead of duplicating algorithms.
10. Avoid changes to OpenMS C++ unless a separate, justified scientific-engine issue exists.
11. Avoid unnecessary dependencies and generic abstractions.
12. Preserve backwards compatibility and standalone manual viewing.
13. Include focused automated tests.
14. Return repository-relative overlays, not `+/-` diff snippets.
15. Provide exact Git add and commit commands.
16. Update this handoff with every implementation milestone.
17. Distinguish sandbox checks, reported workstation checks and still-unverified behavior.
18. Keep AppImage portability and vendor-licensing claims evidence-based.

---

## 20. Definition of success for the next milestone

The next milestone succeeds when:

- The GUI builds and tests cleanly from the user's current checkout.
- The chromatogram inspector shades verified feature boundaries.
- SVG/PNG export writes usable files.
- A scored OSW/OSWPQ rank-1 table exposes below-threshold target and decoy candidates.
- Per-column filters work without loading the entire archive into React.
- The d-score histogram displays a scientifically grounded 1% FDR cutoff.
- The interactive FDR–ID curve reports actual target identification counts at any selected threshold.
- Selecting an unfiltered scored feature opens the exact matching XIC/XIM and correct peak metadata.
- Source overlay, regression results and Git commands are supplied.
- The authoritative handoff is updated again with all new evidence and remaining limitations.

The AppImage startup fix and clean-machine testing remain independent release gates and must continue to be tracked.

**Current project position:** a functioning OpenDIA scientific desktop application with XIC/XIM inspection, approaching a complete scored-feature exploration workflow. The next priority is scientifically correct, unfiltered rank-1 Results exploration and FDR-aware visualizations—not cosmetic redesign or a new application framework.
---

## 21. v13.0 incremental source-overlay implementation (2026-10-10)

**Authoritative for current state; this section supersedes the earlier historical acceptance notes where there is a conflict.**

### Exact source inspected

- Supplied archive: `opendia-gui-source-20261010-013305.tar.gz` (approximately 247 KiB).
- The archive contains the complete relevant GUI files, Rust backend, scripts, Cargo lock, package lock and tests, but **does not contain `.git`**. Thus the workstation Git branch, HEAD SHA, staged/uncommitted state and actual commit status **cannot be verified** from this archive.
- Restored v12.1 `MatrixPlots` structure and `const matrix = matrices[level]` are present in `ResultsExplorer.tsx`.
- Both AppImage packaging branches already set `bundleMediaFramework` to `true`. Launching the rebuilt AppImage is still unverified.
- Uploaded in the current conversation: handoff and GUI source archive only. **Not supplied:** `workflow(2).oswpq`, Results TSV, XIC, XIM, matrix specimens and screenshot attachments. Previously reported real coordinates and numeric feature-counts are **not verified against fresh scientific files**.

### Implemented in the repository-relative v13.0 overlay

1. **Native SVG/PNG save path:** `TracePlot.tsx` reuses its existing SVG clone/PNG rasterizer, but uses the existing Tauri dialog plugin to ask for a destination and a new narrowly scoped Rust `save_plot_file` command to write bytes. Browser mode retains its download-link behavior. `trace-inspector` window gains `dialog:allow-save`. Native write rejects non-absolute paths, invalid extensions, empty/oversized payloads and invalid image signatures. Save UI feedback is emitted after backend success. A Rust regression test covers writing valid SVG and rejecting invalid PNG. The test has **not run** without Rust/Cargo on the authoring sandbox.
2. **Selected-feature XIC scored RT overlay:** `results.ts` now recognizes exact `leftWidth`, `rightWidth` and associated RT/IM headers. `selectedFeaturePeak` requires an exact numeric-text feature ID, run identity and finite ordered RT apex/boundaries with apex inside bounds. This data travels through the existing `LinkedTraceDock` selection to `TracePlot`; the SVG displays a shaded region, dashed left/right lines and an apex marker clipped to the visible viewport. The exported SVG/PNG includes these annotations. Same-precursor changes take the peak from the *newly selected row*. The code requires the source TSV to supply these columns and uses no inferred peak shape. Actual real-file correspondence and OpenMS RT unit interpretation still require validation.
3. **IM boundary safety:** XIM shading is intentionally **not yet enabled**. The unverified `EXP_IM`/IM-bound metadata, especially `0.0` placeholders, is not rendered as scored mobility bounds. The existing XIM viewer remains intact.
4. **Per-column filters on the existing filtered TSV explorer:** Adds individual header controls for case-insensitive text, bounded numeric min/max, exact decimal-text 64-bit precursor/feature ID, target/decoy categories where the column exists, special `[empty]`/`[present]` text modes, individual clear buttons and the existing global clear. Filtering precedes sorting and the virtual row-window slice. It continues to operate over **the first 150,000 retained TSV rows**, not the full exported source or all scored workflow candidates. Do **not** describe these as server-side filters.
5. **Score provenance warning:** The histogram's axis/title now identify the underlying stored rank-1 MS2 score rather than asserting independently verified discriminant-score semantics. The GUI explicitly notes that a 1% FDR cutoff cannot be derived from the current score-only summary. No FDR value is fabricated.

### Scientific schema/score audit findings

From the **exact archived implementation**:

- OSW score QC selects `SCORE_MS2.SCORE` joined to `FEATURE` and `PRECURSOR.DECOY`, filtering `SCORE_MS2.RANK = 1`. It currently returns scores and target/decoy counts only.
- OSWPQ score QC reads ZIP member `library/precursors.parquet` (`precursor_id`, `decoy`) and per-run `runs/*/features.parquet` (`score_ms2_peak_group_rank`, `score_ms2_score`, `precursor_id`) and returns scores and target/decoy counts only.
- The current Rust summary `ScoreQc` contains only `source`, target/decoy counts, missing counts, lower/upper histogram domain and 60 bins. It contains **no** q-values, score-calibration group, exact feature identity, peak-boundary records or paginated query data.
- No uploaded real scored archive exists to establish field names for q-values, their confidence calibration scope, duplicates/rank-1 semantics, feature-level RT and IM fields, or cross-link identities.
- It would be scientifically incorrect to infer a 1% d-score cutoff from histogram bins or to synthesize accepted-ID versus FDR curves. The score/q-value feature set remains **not implemented**.

### Local sandbox verification

- `node --experimental-strip-types --test tests/*.test.mjs`: **24 passed, 0 failed**, including new exact-ID/numeric filter and RT-boundary tests. This is Node's native TS stripping, not the project's esbuild-backed `npm test` runner.
- TypeScript compiler API parsed **17 TS/TSX files** with **0 syntax errors**. This is not a full project type check.
- Packaging shell files: `bash -n` successful; Tauri pop-out capability JSON syntax passed.
- `npm ci` could not complete in the sandbox (package registry operation timed out); `npm run build`, the project's `npm test`, Cargo compilation/tests and Tauri launch therefore **were not performed**. A Rust/Cargo toolchain is not installed in the authoring environment.
- **Not claimed:** workstation clean build, functioning save-dialog interaction, native image write, real RT peak-coordinate match, real OSWPQ interpretation, AppImage startup or portability.

### Source files included in overlay

- `src/results.ts`
- `src/ResultsExplorer.tsx`
- `src/traceLink.ts`
- `src/LinkedTraceDock.tsx`
- `src/TracePlot.tsx`
- `src/ScoreQCPlot.tsx`
- `src/styles.css`
- `src-tauri/src/lib.rs`
- `src-tauri/capabilities/trace-inspector.json`
- `tests/results.test.mjs`
- `tests/traceLink.test.mjs`
- `OPENMS_OPENDIA_GUI_HANDOFF_2026-10-10.md`

### Immediate next actions

1. Inspect workstation Git status (not included in archive); apply the overlay to the **same source snapshot** after checking for conflicting changes. Work on `feature/gui-scientific-v13-incremental` or another feature branch selected from the current working tree; do not overwrite unrelated local changes.
2. Run `npm ci`, `npm test`, `npm run build`, `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`, `cargo test --manifest-path src-tauri/Cargo.toml`, then `npm run tauri dev`. Address real TypeScript/Rust regressions before other changes.
3. Verify Save SVG / Save PNG in both the linked dock and pop-out window. Open the actual files, inspect zoom/hidden traces and RT overlays, and verify image decoding. Repeat with the rebuilt AppImage; independently test the prior GStreamer `appsink` startup failure.
4. Attach an actual scored `workflow(2).oswpq` and matching exported Results TSV/XIC/XIM from **the same run**. Audit ZIP/Parquet field names and data types, rank-1 selection, discriminant-score/q-value provenance, run-specific calibration, duplicate candidates, exact feature/precursor IDs and peak widths against the current OpenMS source.
5. Only after that audit, extend the existing `scoring.rs` native reader with bounded per-run rank-1 candidate queries and filter/sort pushdown (not browser-side bulk loading). Add exact-value identity tests and performance benchmarks on the real file.
6. From that **same** verified scored query, add the proper 1% FDR d-score marker and interactive target accepted-ID vs FDR curve with explicit rank-1 precursor/run counting, duplicate and null policies. Ensure above-threshold candidates are called **scored candidates**, not accepted IDs.
7. Integrate the scored candidate table and native filters with the existing trace identity resolution, then separately check measured IM units and valid XIM bounds.
8. Run workstation full GUI and AppImage scientific acceptance, update the handoff again and commit the feature branch only after successful checks.

**Current acceptance:** **v13.0 incremental source overlay ready for workstation validation**; scientific scored-table/FDR v13 milestone remains open.
