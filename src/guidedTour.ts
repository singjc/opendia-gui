/** Read-only UI walkthroughs must describe implemented controls, not planned scientific features. */
export type TourTab = 'Analysis' | 'Libraries' | 'Results' | 'Chromatograms' | 'Assistant' | 'History';
export type TourStep = {
  tab: TourTab;
  target: string;
  title: string;
  description: string;
  note?: string;
  shape?: 'circle' | 'rect';
};

export const TOUR_ORDER: TourTab[] = ['Analysis', 'Libraries', 'Results', 'Chromatograms', 'Assistant', 'History'];

export const TOURS: Record<TourTab, TourStep[]> = {
  Analysis: [
    {tab:'Analysis',target:'analysis-profile',title:'1. Save or restore an analysis setup',description:'Load state restores settings and verifies saved input paths; Save state downloads a reusable JSON profile. Clear resets the setup without deleting original data or run outputs.',note:'A profile JSON is not a raw-file manifest. Temporary browser-upload paths may not survive worker restarts.'},
    {tab:'Analysis',target:'analysis-inputs',title:'2. Select acquisition files once',description:'Upload Files and Add .d folder use the native OS picker in desktop and the localhost worker. Load manifest accepts a list of acquisition paths. Files already accessible to the worker are used in place; browser drag-and-drop can stage copies.',note:'Thermo RAW, Bruker .d and other vendor formats depend on the installed OpenDIA engine. Raw preview currently supports indexed mzML and prepared mzML.gz.'},
    {tab:'Analysis',target:'analysis-selected-inputs',title:'3. Review inputs or inspect a run',description:'The scrollable table keeps full input paths while showing filenames, folders and formats. Remove individual inputs or choose Inspect to open that file in Raw Data Explorer before analysis.',note:'This table appears after at least one input has been selected; the tour never removes or opens a file.'},
    {tab:'Analysis',target:'analysis-reference',title:'4. Provide a FASTA or spectral library',description:'Choose a protein FASTA for library-free prediction or a compatible spectral library (such as PQP). The selected library mode determines how OpenDIA handles the reference.'},
    {tab:'Analysis',target:'analysis-settings',title:'5. Configure local execution',description:'Choose an output folder, library mode, SQLite/OSW or Parquet/OSWPQ working format, ion-mobility handling, CPU threads, and whether intermediates should be retained. Each run gets a separate output folder on the worker.'},
    {tab:'Analysis',target:'analysis-scientific',title:'6. Optional scientific and advanced settings',description:'Expand scientific parameters to adjust extraction tolerances, save XIC/XIM traces, or set prediction options. Leave numeric fields blank to use OpenDIA defaults. Advanced arguments are passed directly, not through a shell.'},
    {tab:'Analysis',target:'analysis-preview',title:'7. Review the command preview',description:'Inspect the arguments before launching. The localhost worker assigns the final job directory and may prepare compressed inputs on disk; the preview is not an executed command.'},
    {tab:'Analysis',target:'analysis-help',title:'Check options supported by your engine',description:'Open live CLI parameter help from the configured executable to check supported names and defaults.',shape:'circle'},
    {tab:'Analysis',target:'analysis-run',title:'8. Start analysis and inspect logs',description:'Run analysis starts OpenDIA locally. Status, cancellation and searchable execution logs appear below. When completed, Explore results opens the corresponding Results workspace.',note:'This tour never starts or cancels an analysis.'},
  ],
  Libraries: [
    {tab:'Libraries',target:'libraries-overview',title:'Library workspace status',description:'This tab is a planned library management workspace. Native FASTA prediction and prepared-library processing are configured in Analysis; a dedicated library browser is not implemented here yet.'},
    {tab:'Libraries',target:'nav-Analysis',title:'Using a FASTA or PQP today',description:'Use Analysis to supply a FASTA or existing spectral library and select library mode. This planned tab does not yet generate a scientific library.'},
  ],
  Results: [
    {tab:'Results',target:'results-import',title:'1. Load your actual results',description:'Use completed worker output or open an authorized output folder. Choose exported Results TSV and optional peptide/protein matrices; a browser worker can index large TSVs on disk instead of loading all feature rows into React.'},
    {tab:'Results',target:'results-score',title:'2. Review unfiltered target/decoy scoring',description:'When a scored OSW/OSWPQ is present, review rank-1 target/decoy score histograms and target IDs versus stored q-value thresholds. This is not a newly estimated pooled/global FDR.',note:'Feature-level q-values are not protein-level FDR.'},
    {tab:'Results',target:'results-source',title:'3. Switch feature-table sources',description:'Choose exported identifications or unfiltered scored rank-1 candidates when available. The exported TSV may be filtered; the native scored table can include decoys and additional candidates.',note:'This control requires loaded results or scored workflow data.'},
    {tab:'Results',target:'results-table',title:'4. Search the full feature table',description:'Scroll through worker-indexed rows, sort by column, and filter text, exact IDs, q-values or numeric ranges. Column labels and filters remain sticky; full source paths are preserved even though the table shows file basenames.',note:'The table appears after a Results TSV or scored workflow is loaded.'},
    {tab:'Results',target:'results-multirun',title:'5. Compare a precursor across runs',description:'Select a feature with saved XICs, choose Compare runs, then Small multiples or Overlay. Select runs, compare absolute or relative display intensity, and zoom across synchronized retention-time plots. Each run uses its own stored peak boundaries when available.',note:'This inspector is conditional on a selected feature, saved traces and the native science reader. Relative intensity changes display only, never quantification.'},
    {tab:'Results',target:'results-content',title:'6. Review quantification coverage',description:'When peptide or protein matrices are available, inspect per-run completeness, intensity distributions and run summaries. Results and XIC/PNG/SVG exports use measured data without GUI rescoring.'},
  ],
  Chromatograms: [
    {tab:'Chromatograms',target:'raw-input',title:'1. Choose an Analysis input to inspect',description:'Select an acquisition file already chosen in Analysis and click Inspect data. Indexed mzML and prepared indexed mzML.gz can be previewed through the native OpenMS helper. Manage Analysis inputs returns to the shared file list.',note:'Direct Thermo RAW and Bruker raw-data preview are not yet implemented, even if the OpenDIA analysis engine can process those formats.'},
    {tab:'Chromatograms',target:'raw-metrics',title:'2. Check acquisition metrics',description:'Review actual MS1/MS2 counts, acquisition duration, distinct recorded precursor-isolation bounds and average MS1-anchored cycle time. The cycle-time estimate is not vendor-defined cycle metadata.',note:'Metrics appear after a supported file is inspected.'},
    {tab:'Chromatograms',target:'raw-ms1-map',title:'3. Explore measured MS1 precursor signal',description:'The RT–m/z map is a bounded sample of measured MS1 peaks. Wheel to zoom, drag to pan and click a sampled point to load its real scan. Highlight selected precursor isolation range links the MS1 view to an MS2 window.',note:'Zoom currently magnifies sampled data; full-resolution on-demand tiles remain planned.'},
    {tab:'Chromatograms',target:'raw-scheme',title:'4. Inspect the DIA isolation scheme',description:'Selected group and Nearby groups display recorded precursor isolation rectangles from native metadata. Click a window or choose Select isolation window to load its real MS2 scan. Full-run sample supports horizontal RT wheel zoom and pan but does not fetch unsampled events.',note:'MS1-anchored groups are cycle proxies; rectangle width depicts event order, not isolation duration. Missing offsets are not inferred.'},
    {tab:'Chromatograms',target:'raw-spectrum',title:'5. Inspect a measured MS1 or MS2 spectrum',description:'Click a measured map peak or isolation rectangle, or enter a zero-based scan index. In the spectrum, wheel zoom changes only m/z, horizontal drag pans, and the intensity axis rescales to visible peaks.',note:'The native preview shows a bounded set of the most intense source peaks; it does not perform centroiding or rescoring.'},
    {tab:'Chromatograms',target:'raw-saved-traces',title:'6. Inspect previously extracted XIC/XIM files',description:'Expand this optional section for saved OpenDIA .xic or .xim traces and a peptide or ID query. Feature-linked multi-run chromatogram comparison is available in Results, not duplicated as a raw extraction feature.',note:'Saved trace decoding is conditional on native reader availability; it does not extract new ion chromatograms from the raw file.'},
  ],
  Assistant: [
    {tab:'Assistant',target:'assistant-model',title:'1. Select an AI provider and model',description:'Choose an installed Ollama model or a configured HTTPS model provider. Ollama models can be discovered locally and downloaded after confirmation.'},
    {tab:'Assistant',target:'assistant-ollama-install',title:'Set up optional local Ollama',description:'Check whether Ollama is installed and running. Download it from the official website; Windows and macOS use native installers, while Linux installation requires an explicit terminal command.',note:'Installers run only after user confirmation, and no system-wide software is installed silently.'},
    {tab:'Assistant',target:'assistant-output',title:'2. Control answer length',description:'For Ollama, choose a brief, standard or detailed response. Longer generated answers require more time; model output is not a verified scientific measurement.'},
    {tab:'Assistant',target:'assistant-context',title:'3. Share only approved context',description:'Opt in to analysis settings, Results summaries, logs or bounded record evidence. The context preview shows the information provided to the model.'},
    {tab:'Assistant',target:'assistant-permission',title:'Authorise record-level evidence',description:'Choose Strict, Ask each time, or Allow read-only for the current session. Only bounded loaded Results TSV evidence is available; there is no unrestricted file or command access.'},
    {tab:'Assistant',target:'assistant-biology',title:'4. Request sourced biological annotations',description:'Biological questions can initiate read-only UniProt or STRING lookups with explicit permission. The model should cite these sources; STRING associations are not automatically physical interactions.'},
    {tab:'Assistant',target:'assistant-chat',title:'5. Ask and review',description:'Type a scientific question and review the streamed response and evidence links. The Assistant cannot run OpenDIA commands or silently edit scientific outputs.',note:'Stored feature q-values do not establish protein-level significance.'},
  ],
  History: [
    {tab:'History',target:'history-overview',title:'1. Find previous local jobs',description:'The localhost worker retains run metadata across browser sessions under its configured output root. Desktop Tauri History currently covers only the desktop session. Older discovered runs can have unverified status.'},
    {tab:'History',target:'history-list',title:'2. Reopen results and execution logs',description:'Use Results to reauthorize and open a run’s output, or Log to inspect stored worker log output. Closing a browser does not cancel an active analysis. Controls depend on available files and job status.'},
    {tab:'History',target:'history-list',title:'3. Remove history or delete output files',description:'Remove from History hides the record without deleting files. Delete files permanently removes an eligible inactive UUID run output folder only after typing DELETE in a warning dialog.',note:'Deletion is irreversible. It does not target original RAW inputs or external FASTA/PQP references; never use this action merely to clear the History list.'},
  ],
};

export function tourFor(tab: TourTab): TourStep[] { return TOURS[tab]; }
export function fullTour(): TourStep[] { return TOUR_ORDER.flatMap(tab => TOURS[tab]); }

/** Keep popups near the focus but away from viewport edges. */
export function tourPopupPosition(rect: {left:number;right:number;top:number;bottom:number}, viewWidth:number, viewHeight:number, width=340, height=310) {
  const x = Math.max(12, Math.min(viewWidth - width - 12, rect.left + (rect.right - rect.left)/2 - width/2));
  const below = viewHeight - rect.bottom >= height + 24;
  const above = rect.top >= height + 24;
  const y = below ? rect.bottom + 14 : above ? rect.top - height - 14 : Math.max(12, Math.min(viewHeight - height - 12, rect.bottom + 10));
  return {left:x, top:y};
}
