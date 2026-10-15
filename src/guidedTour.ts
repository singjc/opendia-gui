/** UI walkthroughs describe actual controls; they never trigger scientific actions. */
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
    {tab:'Analysis',target:'analysis-inputs',title:'1. Supply DIA input data',description:'Add mzML, mzML.gz, vendor RAW, or Bruker .d/.d.zip files. Use a manifest for multiple runs. Reader availability depends on your OpenDIA build.',note:'Select real raw data; the tour never opens a file or launches processing.'},
    {tab:'Analysis',target:'analysis-reference',title:'2. Choose the search reference',description:'Provide one FASTA for library-free prediction or an existing spectral library such as PQP. The library mode controls how OpenDIA handles the reference.'},
    {tab:'Analysis',target:'analysis-settings',title:'3. Configure the output and execution',description:'Select an output directory, library mode, OSW/OSWPQ working format, ion mobility handling, and CPU threads. Blank threads uses the engine default; zero requests all available cores.'},
    {tab:'Analysis',target:'analysis-executable',title:'4. Select the native engine',description:'Point to a compatible OpenDIA executable when one is not bundled. The GUI supplies arguments; OpenMS remains responsible for scoring and extraction.'},
    {tab:'Analysis',target:'analysis-scientific',title:'5. Optional scientific settings',description:'Expand to adjust extraction tolerances, save XIC/XIM, or set prediction parameters. Blank numeric fields retain OpenDIA defaults.',note:'These settings may be adapted by the engine’s calibration.'},
    {tab:'Analysis',target:'analysis-preview',title:'6. Review parameters',description:'The command preview reveals what the GUI will request. Advanced arguments are passed as an argument vector, not through a shell.'},
    {tab:'Analysis',target:'analysis-help',title:'Live parameter help',description:'The help button reads the CLI options supported by the chosen native executable. Check your installed OpenDIA build when a parameter name or default is unclear.',shape:'circle'},
    {tab:'Analysis',target:'analysis-run',title:'7. Run, cancel, and check logs',description:'Run analysis starts the native engine; its status and execution logs appear below. Results and saved traces can then be explored in their respective tabs.',note:'The tutorial does not click Run or alter your configuration.'},
  ],
  Libraries: [
    {tab:'Libraries',target:'libraries-overview',title:'Library workspace status',description:'This tab is currently a planned library management workspace. Native FASTA prediction and prepared-library processing are configured in Analysis; a dedicated library browser is not implemented here yet.'},
    {tab:'Libraries',target:'nav-Analysis',title:'Using a FASTA or PQP today',description:'Open Analysis, supply a FASTA or existing spectral library, and select the corresponding library mode. Do not treat this placeholder as a working prediction tool.'},
  ],
  Results: [
    {tab:'Results',target:'results-import',title:'1. Open real analysis results',description:'Load the output folder, exported Results TSV, and optional peptide/protein quantitative matrices. A completed GUI analysis can populate the output location automatically.'},
    {tab:'Results',target:'results-score',title:'2. Inspect scoring and FDR',description:'Load a rescored OSW/OSWPQ to inspect rank-1 target/decoy score distributions and stored q-value ID counts. The dashed 1% cutoff is shown only when supported by actual scored data.',note:'Feature-level q-values are not protein-level FDR.'},
    {tab:'Results',target:'results-source',title:'3. Choose the feature source',description:'Switch between exported identifications and all scored rank-1 candidates. Native scored queries include targets and decoys, with bounded row retrieval.',note:'This selector appears when an appropriate result or scored workflow has been loaded.'},
    {tab:'Results',target:'results-table',title:'4. Filter, sort, and inspect features',description:'Sortable headers and filters under each column narrow the feature table. Selecting a feature opens saved XIC/XIM with its stored boundaries when available.',note:'Exported TSVs may cover only filtered identifications; unfiltered candidates require scored OSW/OSWPQ.'},
    {tab:'Results',target:'results-content',title:'5. Check quantification QC',description:'When peptide or protein matrices are loaded, use run-level completeness and intensity plots to review their quantitative coverage. The GUI does not silently normalize the data.'},
  ],
  Chromatograms: [
    {tab:'Chromatograms',target:'raw-explorer',title:'1. Inspect raw mzML',description:'Choose acquisition files in Analysis and click Inspect to open this tab. Indexed mzML preview shows genuine MS1/MS2 counts and a sampled MS1 RT–m/z map before running a search. Click a measured map point or enter a scan index to inspect its spectrum. This first milestone needs the separate OpenMS Raw Explorer executable.'},
    {tab:'Chromatograms',target:'trace-file',title:'2. Open optional saved traces',description:'Select an OpenDIA saved .xic or .xim file. This standalone viewer does not re-extract raw spectra.'},
    {tab:'Chromatograms',target:'trace-query',title:'3. Choose the ion or peptide',description:'Enter a peptide sequence, precursor ID or transition ID, then choose Read traces. Only matching saved rows are decoded.'},
    {tab:'Chromatograms',target:'trace-viewer',title:'4. Explore saved chromatograms and mobilograms',description:'When data are loaded, zoom, pan and inspect sampled points and transition legends. For feature-linked views, scored RT/IM boundaries are shaded only if valid metadata exist.',note:'Saved traces are downsampled for display; their intensities are not GUI-rescored.'},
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
    {tab:'History',target:'history-overview',title:'Recent local analyses',description:'History lists analyses started in the current application session, with their execution status and output directory. It is not an archive-wide results database.'},
    {tab:'History',target:'history-list',title:'Return to completed results',description:'When a job completes, its Results action opens the matching output folder. If no jobs have been started, this area correctly shows an empty state.'},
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
