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
    {tab:'Analysis',target:'analysis-profile',title:'1. Save or load your settings',description:'Save settings keeps this setup in a file so you can reuse it. Load settings brings it back and checks the files still exist. Clear starts over; it never deletes data or results.'},
    {tab:'Analysis',target:'analysis-inputs',title:'2. Add your DIA runs',description:'Add files and Add Bruker .d folder open your system file picker. Import file list adds many runs at once. Files are used where they are, without copying.',note:'Thermo .raw, Bruker .d and SCIEX .wiff need an OpenDIA build with vendor support.'},
    {tab:'Analysis',target:'analysis-selected-inputs',title:'3. Check your runs',description:'Every run you added is listed here. Remove one with the cross, or press Inspect to look at its spectra first.',note:'This list appears once you have added a run.'},
    {tab:'Analysis',target:'analysis-reference',title:'4. Choose a protein database or library',description:'Use a FASTA file and OpenDIA predicts the spectral library for you, or pick an existing spectral library (PQP or Parquet) that includes decoys.'},
    {tab:'Analysis',target:'analysis-settings',title:'5. Choose where results go',description:'Pick a results folder, how many CPU cores to use, and the table format. Each analysis gets its own subfolder. Keep "Save chromatograms and spectra" on to inspect identifications later.'},
    {tab:'Analysis',target:'analysis-scientific',title:'6. Optional settings',description:'Scientific settings change the FDR cut-offs and library prediction. Leave fields blank to use the defaults. Advanced options take any extra OpenDIA command-line option.'},
    {tab:'Analysis',target:'analysis-preview',title:'7. See the command',description:'Shows the exact OpenDIA command that will run, for your records or to run it yourself.'},
    {tab:'Analysis',target:'analysis-help',title:'Browse every option',description:'Opens the full list of OpenDIA options, with their defaults, from the OpenDIA program you are using.',shape:'circle'},
    {tab:'Analysis',target:'analysis-run',title:'8. Run and follow progress',description:'Run analysis starts OpenDIA on this computer. Progress and the log appear below, and you can cancel at any time. When it finishes, Explore results opens the results.',note:'This tour never starts or cancels an analysis.'},
  ],
  Libraries: [
    {tab:'Libraries',target:'libraries-overview',title:'Libraries are coming',description:'A place to manage spectral libraries is planned but not built yet.'},
    {tab:'Libraries',target:'nav-Analysis',title:'Using a FASTA or library today',description:'Choose a FASTA or an existing spectral library on the Analysis tab. This planned tab does not build libraries yet.'},
  ],
  Results: [
    {tab:'Results',target:'results-import',title:'1. Open your results',description:'Your latest analysis opens here automatically. Open results folder picks an older one; you can also open a single results or quantification table.'},
    {tab:'Results',target:'results-score',title:'2. Check identification confidence',description:'The score plot shows how well real peptides (targets) separate from decoys. The FDR curve shows how many precursors you keep at each FDR cut-off.',note:'These are precursor-level numbers, not protein-level FDR.'},
    {tab:'Results',target:'results-source',title:'3. Reported or all candidates',description:'Show the reported identifications, or every candidate including decoys and low-confidence matches.',note:'Appears once results are open.'},
    {tab:'Results',target:'results-table',title:'4. Search and filter',description:'Search for a peptide, protein or run, sort by any column, and filter under each column. Large tables stay fast because only the visible rows are loaded.',note:'Appears once results are open.'},
    {tab:'Results',target:'results-multirun',title:'5. Look at an identification',description:'Click a row to see its chromatograms, mobilograms and spectrum. With several runs, Compare runs shows the same peptide side by side or overlaid, each with its own peak boundaries.',note:'Needs saved chromatograms (on by default). Relative intensity only changes the display, never the quantification.'},
    {tab:'Results',target:'results-content',title:'6. Check quantification',description:'With peptide or protein tables, see how complete and how intense each run is.'},
  ],
  Chromatograms: [
    {tab:'Chromatograms',target:'raw-input',title:'1. Pick a run',description:'Choose one of the runs added on the Analysis tab and press Show data. The preview reads mzML and mzML.gz files.',note:'Thermo .raw and Bruker .d previews are not available yet, even though OpenDIA can analyse them.'},
    {tab:'Chromatograms',target:'raw-metrics',title:'2. Run summary',description:'Number of MS1 and MS2 spectra, run length, number of DIA windows and the average cycle time (time between MS1 scans).',note:'Appears after you show a run.'},
    {tab:'Chromatograms',target:'raw-ms1-map',title:'3. Precursor signal',description:'The strongest MS1 peaks over retention time and m/z, from a sample of scans. Scroll to zoom, drag to move, and click a point to open that scan.',note:'Zooming enlarges the sampled points; it does not load more data.'},
    {tab:'Chromatograms',target:'raw-scheme',title:'4. DIA windows',description:'Which m/z window each MS2 scan isolated. Selected group and Nearby groups show exact windows; Full-run sample shows the whole run from a sample. Click a window to open its MS2 spectrum.',note:'Box width shows scan order, not how long a window was measured.'},
    {tab:'Chromatograms',target:'raw-spectrum',title:'5. Look at a spectrum',description:'Click a point or window, or type a scan number. Scroll to zoom along m/z, drag to move; the intensity axis fits the visible peaks.',note:'Shows the most intense peaks of the scan.'},
    {tab:'Chromatograms',target:'raw-saved-traces',title:'6. Older chromatogram files',description:'Opens chromatograms saved by older OpenDIA versions (.xic/.xim). For new analyses, click a row in Results instead.',note:'Needs OpenDIA\'s result reader.'},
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
    {tab:'History',target:'history-overview',title:'1. Your previous analyses',description:'Every analysis run on this computer, kept across browser sessions. The desktop app currently lists only analyses from the current desktop session.'},
    {tab:'History',target:'history-list',title:'2. Reopen results or logs',description:'Results opens an analysis in the Results tab; Log shows what OpenDIA printed. Closing the browser does not stop a running analysis.'},
    {tab:'History',target:'history-list',title:'3. Remove or delete',description:'Remove from History hides an entry but keeps its files. Delete files permanently removes that analysis\'s results folder after typing DELETE to confirm.',note:'Deleting cannot be undone. Your raw data and library are never deleted.'},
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
