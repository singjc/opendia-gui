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
    {tab:'Analysis',target:'analysis-inputs',title:'2. Add your DIA runs',description:'Add files and Add Bruker .d folder open a file dialog: the system file picker in the desktop app, OpenDIA\'s own file dialog in the web version. You can also drag files here, or use Import file list to add many runs at once. Files are used where they are, without copying.',note:'OpenDIA reads mzML, Thermo .raw, Bruker .d and SCIEX .wiff.'},
    {tab:'Analysis',target:'analysis-selected-inputs',title:'3. Check your runs',description:'Every run you added is listed here. Inspect opens the run on the Raw data tab, so you can check its spectra before the analysis. Remove a run with the cross.',note:'This list appears once you have added a run.'},
    {tab:'Analysis',target:'analysis-reference',title:'4. Choose a protein database or library',description:'Use a file: a FASTA file (OpenDIA predicts the spectral library from it), or an existing spectral library (PQP or Parquet) that includes decoys. Download from UniProt makes the FASTA for one or more organisms, with common contaminants and the iRT peptides if you want them.',note:'Downloading from UniProt needs an internet connection.'},
    {tab:'Analysis',target:'analysis-settings',title:'5. Choose where results go',description:'Pick a results folder, how many CPU cores to use, and the table format. Each analysis gets its own subfolder. Keep "Save chromatograms and spectra" on to inspect identifications later.'},
    {tab:'Analysis',target:'analysis-executable',title:'6. The OpenDIA program',description:'The OpenDIA engine that runs the analysis. The desktop app includes it. In the web version, Install OpenDIA downloads the newest release when OpenDIA is missing or out of date.'},
    {tab:'Analysis',target:'analysis-scientific',title:'7. Optional settings',description:'Scientific settings change the FDR cut-offs and, for a FASTA, the digestion (enzyme, missed cleavages, peptide length), the modifications and library prediction. Leave fields blank to use the defaults. Advanced options take any extra OpenDIA command-line option.'},
    {tab:'Analysis',target:'analysis-preview',title:'8. See the command',description:'Shows the exact OpenDIA command that will run, for your records or to run it yourself.'},
    {tab:'Analysis',target:'analysis-help',title:'Browse every option',description:'Opens the full list of OpenDIA options, with their defaults, from the OpenDIA program you are using.',shape:'circle'},
    {tab:'Analysis',target:'connect',title:'Use another computer',description:'Run OpenDIA on a workstation or a cluster with opendia-worker, and use it from here through an SSH tunnel. The analysis then uses the CPUs, memory and files of that computer.',note:'The sidebar shows which computer runs OpenDIA, and its CPU and memory use.'},
    {tab:'Analysis',target:'analysis-run',title:'9. Run and follow progress',description:'Run analysis starts OpenDIA. Progress and the log appear below, and you can cancel at any time. When it finishes, Explore results opens the results.',note:'This tour never starts or cancels an analysis.'},
  ],
  Libraries: [
    {tab:'Libraries',target:'libraries-overview',title:'Libraries are coming',description:'A place to manage spectral libraries is planned but not built yet.'},
    {tab:'Libraries',target:'nav-Analysis',title:'Using a FASTA or library today',description:'Choose a FASTA or an existing spectral library on the Analysis tab. This planned tab does not build libraries yet.'},
  ],
  Results: [
    {tab:'Results',target:'results-import',title:'1. Open your results',description:'Your latest analysis opens here automatically. Open results folder picks another one; you can also open a single results or quantification table.',note:'On the History tab, Results opens an older analysis.'},
    {tab:'Results',target:'results-calibration',title:'2. Check calibration',description:'Before searching, OpenDIA learns from each run where peptides elute and how accurate its masses and ion mobility are. The plots show retention time, fragment mass accuracy, ion mobility and peak width. With several runs, click a run in the All runs table to see its plots.',note:'A much wider window or a large mass offset in one run is worth a closer look. Appears once results are open.'},
    {tab:'Results',target:'results-score',title:'3. Check identification confidence',description:'Target and decoy scores shows how well real peptides (targets) separate from decoys. Identifications by FDR shows how many precursors you keep at each FDR cut-off.',note:'These are precursor-level numbers, not protein-level FDR.'},
    {tab:'Results',target:'results-source',title:'4. Reported or all candidates',description:'Show the identifications that passed the FDR filter, or every candidate including decoys and low-confidence matches.',note:'Appears once results are open.'},
    {tab:'Results',target:'results-table',title:'5. Search and filter',description:'Search for a peptide, protein or run, sort by any column, and filter under each column. Large tables stay fast because only the visible rows are loaded. In Identifications per run, click a run to show only its rows.',note:'Appears once results are open.'},
    {tab:'Results',target:'results-multirun',title:'6. Look at an identification',description:'Click a row to see its chromatograms, mobilograms and spectrum. With several runs, Compare runs shows the same peptide side by side or overlaid, each with its own peak boundaries.',note:'Needs saved chromatograms (on by default). Relative intensity only changes the display, never the quantification.'},
    {tab:'Results',target:'results-quant',title:'7. Check quantification',description:'Choose precursors, peptides or proteins. See how complete each run is, the intensity spread per run, and a summary table.',note:'Appears when the results have quantification tables.'},
  ],
  Chromatograms: [
    {tab:'Chromatograms',target:'raw-runs',title:'1. Choose runs',description:'The runs added on the Analysis tab. Click a run to use it or leave it out. Add or remove runs goes to the Analysis tab. The page reads mzML, Bruker .d and Thermo .raw files.',note:'Thermo .raw needs the .NET 8 runtime. Convert SCIEX .wiff files to mzML.'},
    {tab:'Chromatograms',target:'raw-input',title:'2. Run overview',description:'The arrow opens or closes the overview. With several runs, choose the run in the list. The numbers show the MS1 and MS2 spectra, run length, average cycle time (time between MS1 scans) and number of DIA windows.',note:'The first read of a large run can take a minute. Later reads are fast.'},
    {tab:'Chromatograms',target:'raw-ms1-map',title:'3. Precursor signal',description:'The strongest MS1 peaks over retention time and m/z, from a sample of scans. Click a point to open the cycle at that time. Scroll to zoom and drag to move. A green line marks the chosen peptide.',note:'Zooming enlarges the sampled points; it does not load more data.'},
    {tab:'Chromatograms',target:'raw-scheme',title:'4. DIA windows',description:'The isolation windows of the chosen cycle: m/z against 1/K0 for diaPASEF, else in acquisition order. Click a window to see its MS2 spectrum.'},
    {tab:'Chromatograms',target:'raw-spectrum',title:'5. MS1 and MS2 spectra',description:'The MS1 spectrum of the cycle, with the isolation window shaded, and the MS2 spectrum of the chosen window. Use the arrows to go to the previous or next cycle.',note:'Shows the most intense peaks of each scan.'},
    {tab:'Chromatograms',target:'raw-peptide-pick',title:'6. Pick a peptide',description:'Choose a peptide from the results of your analysis or from the spectral library, or type one.'},
    {tab:'Chromatograms',target:'raw-signal',title:'7. Precursor and fragment signal',description:'The chromatograms of the fragments and the MS1 isotopes, with the peak that OpenDIA found. Show one run, or Compare runs. Change the m/z tolerance and the RT and 1/K0 windows, and save the traces as TSV, PNG or SVG.',note:'Click a time in a chromatogram to see the spectrum and ion mobility at that time. Appears once you pick a peptide.'},
  ],
  Assistant: [
    {tab:'Assistant',target:'assistant-model',title:'1. Choose where the AI runs',description:'This computer uses Ollama, so nothing leaves your computer. OpenAI and Claude need your own API key. Pick a model in the list next to it.'},
    {tab:'Assistant',target:'assistant-ollama-install',title:'Set up Ollama',description:'If Ollama is missing, download it from the official website. Then download one of the suggested models with one click.',note:'Appears only when Ollama is missing.'},
    {tab:'Assistant',target:'assistant-context',title:'2. What the assistant can read',description:'The assistant reads your latest analysis: summary, identifications, proteins, peptides, settings, log and calibration. Turn this off in Settings at any time.',note:'For cloud models this is off until you allow it.'},
    {tab:'Assistant',target:'assistant-chat',title:'3. Ask and check',description:'Ask in plain words, or start with one of the suggested questions. Each answer lists what the assistant looked at. Settings change answer length and, for local models, how much the model can keep in mind.',note:'The assistant only reads. It never runs or changes an analysis.'},
  ],
  History: [
    {tab:'History',target:'history-overview',title:'1. Your previous analyses',description:'In the web version: every analysis run on this computer, kept across browser sessions. The desktop app lists only the analyses of the current desktop session.'},
    {tab:'History',target:'history-list',title:'2. Reopen results or logs',description:'Results opens an analysis in the Results tab; Log shows what OpenDIA printed. Closing the browser does not stop a running analysis.',note:'Log is in the web version only.'},
    {tab:'History',target:'history-list',title:'3. Remove or delete',description:'Remove from History hides an entry but keeps its files. Delete files permanently removes that analysis\'s results folder after typing DELETE to confirm.',note:'Web version only. Deleting cannot be undone. Your raw data and library are never deleted.'},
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
