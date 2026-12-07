import { checkInputSelection } from './formats.ts';

/**
 * GUI settings for the rewritten OpenDIA (OpenMS develop, Dec 2026). Option groups follow the TOPP sections
 * `library`, `fasta_library`, `calibration`, `extraction`, `scoring` and `report`. Blank numbers use OpenDIA defaults.
 */
export type AnalysisConfig = {
  executable: string;
  rawFiles: string[];
  /** FASTA (-fasta) or PQP / OpenDIA Parquet library (-lib), chosen by file extension. */
  reference: string;
  outputDir: string;
  threads: number | null;
  extraArgs: string;
  /** Optional 12-fragment scoring library (-library:scoring_lib). */
  scoringLibrary: string;
  libraryDecoys: 'library' | 'predict';
  debugLevel: number | null;
  // Reporting
  reportQ: number | null;
  peptideQ: number | null;
  proteinQ: number | null;
  inferenceContext: 'run-specific' | 'experiment-wide';
  outputFormat: 'tsv' | 'parquet' | 'both';
  peakmapsOut: boolean;
  peakmapsQ: number | null;
  peakmapsRtPadding: number | null;
  peakmapsDecoys: boolean;
  featuresOut: boolean;
  // Calibration
  noRtRefine: boolean;
  imArrayAsVssc: boolean;
  // FASTA library
  /** OpenMS enzyme name (-fasta_library:enzyme). */
  enzyme: string;
  /** UniMod residue modifications, "Name (residue)", as OpenMS names them. */
  fixedMods: string[];
  variableMods: string[];
  maxVariableMods: number | null;
  prefilterPairs: number | null;
  surveyRuns: number | null;
  missedCleavages: number | null;
  minLength: number | null;
  maxLength: number | null;
  minCharge: number | null;
  maxCharge: number | null;
  fragments: number | null;
  fastaInstrument: 'auto' | 'QE' | 'Lumos' | 'timsTOF' | 'SciexTOF' | 'ThermoTOF';
  fastaNce: number | null;
  libraryIm: 'auto' | 'on' | 'off';
};

/** The enzymes of OpenMS (share/OpenMS/CHEMISTRY/Enzymes.xml), common ones first. OpenDIA's default is Trypsin/P. */
export const ENZYMES = ['Trypsin/P', 'Trypsin', 'Lys-C', 'Lys-C/P', 'Lys-N', 'Arg-C', 'Arg-C/P', 'Asp-N', 'Asp-N/B', 'Asp-N_ambic',
  'Glu-C+P', 'V8-E', 'V8-DE', 'Chymotrypsin', 'Chymotrypsin/P', 'TrypChymo', 'PepsinA', 'PepsinA + P', 'CNBr', 'Formic_acid',
  'leukocyte elastase', 'proline endopeptidase', 'glutamyl endopeptidase', 'Alpha-lytic protease', '2-iodobenzoate',
  'iodosobenzoate', 'staphylococcal protease/D', 'proline-endopeptidase/HKR', 'cyanogen-bromide', 'Clostripain/P',
  'elastase-trypsin-chymotrypsin', 'no cleavage', 'unspecific cleavage'];

/** A residue modification as OpenMS names it: "Phospho (S)". Terminal ones ("Acetyl (Protein N-term)") are not allowed. */
export const isResidueMod = (name: string) => /^[^\s-].* \([A-Z]\)$/.test(name);
const sameMods = (a: string[], b: string[]) => a.length === b.length && a.every(mod => b.includes(mod));

export const DEFAULT_CONFIG: AnalysisConfig = {
  executable: '', rawFiles: [], reference: '', outputDir: '', threads: null, extraArgs: '',
  scoringLibrary: '', libraryDecoys: 'library', debugLevel: null,
  reportQ: null, peptideQ: null, proteinQ: null, inferenceContext: 'run-specific', outputFormat: 'tsv',
  // Peak maps feed the Results chromatogram/mobilogram/spectrum viewer; they cost one extra spectrum replay.
  peakmapsOut: true, peakmapsQ: null, peakmapsRtPadding: null, peakmapsDecoys: false, featuresOut: false,
  noRtRefine: false, imArrayAsVssc: false,
  enzyme: 'Trypsin/P', fixedMods: ['Carbamidomethyl (C)'], variableMods: ['Oxidation (M)'], maxVariableMods: null,
  prefilterPairs: null, surveyRuns: null, missedCleavages: null, minLength: null, maxLength: null,
  minCharge: null, maxCharge: null, fragments: null, fastaInstrument: 'auto', fastaNce: null, libraryIm: 'auto',
};

/** Restore a saved draft or profile. Settings of the former OpenSWATH-based CLI are dropped. */
export function migrateConfig(stored: Record<string, unknown> | null | undefined): AnalysisConfig {
  const next: Record<string, unknown> = {...DEFAULT_CONFIG};
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    const value = stored?.[key];
    const fallback = (DEFAULT_CONFIG as Record<string, unknown>)[key];
    // Numeric settings default to null (OpenDIA default); anything else keeps the type of its default.
    const valid = fallback === null ? value === null || typeof value === 'number'
      : Array.isArray(fallback) ? Array.isArray(value) && value.every(item => typeof item === 'string')
      : typeof value === typeof fallback;
    if (value !== undefined && valid) next[key] = value;
  }
  if (!Array.isArray(next.rawFiles)) next.rawFiles = [];
  return next as AnalysisConfig;
}

export function referenceFlag(reference: string): '-fasta' | '-lib' {
  return /\.(fasta|fas|fa)$/i.test(reference.trim()) ? '-fasta' : '-lib';
}

// Every option the GUI writes. Advanced arguments may add other options, never override these.
const RESERVED = new Set(['in', 'lib', 'fasta', 'out_dir', 'ini', 'write_ini', 'help', 'helphelp', 'version', 'threads', 'debug',
  'library:scoring_lib', 'library:decoys', 'report:q', 'report:peptide_q', 'report:protein_q', 'report:inference_context',
  'report:output_format', 'report:peakmaps_out', 'report:peakmaps_q', 'report:peakmaps_rt_padding', 'report:peakmaps_decoys',
  'report:features_out', 'calibration:no_rt_refine', 'calibration:im_array_as_vssc', 'fasta_library:prefilter_pairs',
  'fasta_library:survey_runs', 'fasta_library:missed_cleavages', 'fasta_library:min_length', 'fasta_library:max_length',
  'fasta_library:min_charge', 'fasta_library:max_charge', 'fasta_library:fragments', 'fasta_library:instrument',
  'fasta_library:nce', 'fasta_library:library_im', 'fasta_library:enzyme', 'fasta_library:fixed_mods', 'fasta_library:variable_mods',
  'fasta_library:max_variable_mods']);

// Tokenizer for argument arrays only. Never pass the result to a shell.
export function splitArgs(text: string): string[] {
  const tokens: string[] = [];
  let token = '';
  let active = false;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '\\' && (quote === '"' || !quote) && i + 1 < text.length &&
        (quote === '"' || /[\\\s"']/.test(text[i + 1]))) {
      token += text[++i]; active = true;
    } else if ((ch === '"' || ch === "'") && (!quote || quote === ch)) {
      quote = quote ? null : ch; active = true;
    } else if (!quote && /\s/.test(ch)) {
      if (active) { tokens.push(token); token = ''; active = false; }
    } else {
      token += ch; active = true;
    }
  }
  if (quote) throw new Error('Advanced arguments contain an unmatched quote.');
  if (active) tokens.push(token);
  return tokens;
}

export function validateAdvanced(tokens: string[]): void {
  for (const token of tokens) {
    if (!token.startsWith('-') || /^-\d/.test(token)) continue; // negative numbers are values
    const key = token.replace(/^-+/, '').split('=')[0];
    if (RESERVED.has(key)) throw new Error(`-${key} is managed by the GUI and cannot be overridden.`);
    if (!key) throw new Error('Invalid advanced argument: --');
  }
}

type NumberRule = [label: string, flag: string, value: number | null, min: number, max: number, integer: boolean];

function numberRules(c: AnalysisConfig): NumberRule[] {
  return [
    ['Precursor q-value cut', '-report:q', c.reportQ, 0, 1, false],
    ['Peptide q-value cut', '-report:peptide_q', c.peptideQ, 0, 1, false],
    ['Protein q-value cut', '-report:protein_q', c.proteinQ, 0, 1, false],
    ['Peak-map q-value cut', '-report:peakmaps_q', c.peakmapsQ, 0, 1, false],
    ['Peak-map RT padding', '-report:peakmaps_rt_padding', c.peakmapsRtPadding, 0, 3600, false],
    ['Log detail', '-debug', c.debugLevel, 0, 10, true],
    ['Survey prefilter pairs', '-fasta_library:prefilter_pairs', c.prefilterPairs, 0, 1e9, true],
    ['Survey runs', '-fasta_library:survey_runs', c.surveyRuns, 0, 1e6, true],
    ['Missed cleavages', '-fasta_library:missed_cleavages', c.missedCleavages, 0, 10, true],
    ['Maximum variable modifications', '-fasta_library:max_variable_mods', c.maxVariableMods, 0, 5, true],
    ['Minimum peptide length', '-fasta_library:min_length', c.minLength, 4, 100, true],
    ['Maximum peptide length', '-fasta_library:max_length', c.maxLength, 4, 100, true],
    ['Minimum precursor charge', '-fasta_library:min_charge', c.minCharge, 1, 10, true],
    ['Maximum precursor charge', '-fasta_library:max_charge', c.maxCharge, 1, 10, true],
    ['Library fragments', '-fasta_library:fragments', c.fragments, 5, 99, true],
    ['Prediction NCE', '-fasta_library:nce', c.fastaNce, 0, 100, false],
  ];
}

export function buildArgs(config: AnalysisConfig): string[] {
  const c = migrateConfig(config as unknown as Record<string, unknown>);
  const errors = checkInputSelection(c.rawFiles, c.reference);
  if (!c.outputDir.trim()) errors.push('Choose an output directory.');
  if (!c.executable.trim()) errors.push('Choose an OpenDIA executable.');
  if (c.threads !== null && (!Number.isInteger(c.threads) || c.threads < 0)) {
    errors.push('Threads must be a non-negative integer (0 uses all cores), or blank for the OpenDIA default.');
  }
  for (const [label, , value, min, max, integer] of numberRules(c)) {
    if (value !== null && (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value)))) {
      errors.push(`${label} must be ${integer ? 'an integer ' : ''}between ${min} and ${max}.`);
    }
  }
  if (c.minLength !== null && c.maxLength !== null && c.minLength > c.maxLength) errors.push('Minimum peptide length exceeds the maximum.');
  if (c.minCharge !== null && c.maxCharge !== null && c.minCharge > c.maxCharge) errors.push('Minimum precursor charge exceeds the maximum.');
  const enums: [string, string, string[]][] = [
    ['Library decoys', c.libraryDecoys, ['library', 'predict']],
    ['Inference context', c.inferenceContext, ['run-specific', 'experiment-wide']],
    ['Output format', c.outputFormat, ['tsv', 'parquet', 'both']],
    ['PeptDeep instrument', c.fastaInstrument, ['auto', 'QE', 'Lumos', 'timsTOF', 'SciexTOF', 'ThermoTOF']],
    ['Library ion mobility', c.libraryIm, ['auto', 'on', 'off']]];
  for (const [label, value, allowed] of enums) if (!allowed.includes(value)) errors.push(`Invalid ${label}.`);
  if (!ENZYMES.includes(c.enzyme)) errors.push(`Unknown enzyme "${c.enzyme}".`);
  for (const mod of [...c.fixedMods, ...c.variableMods]) if (!isResidueMod(mod)) errors.push(`"${mod}" is not a residue modification such as Phospho (S).`);
  for (const mod of c.fixedMods) if (c.variableMods.includes(mod)) errors.push(`${mod} cannot be both fixed and variable.`);
  if (c.scoringLibrary.trim() && !/\.(pqp|parquet)$/i.test(c.scoringLibrary.trim())) errors.push('The scoring library must be a .pqp or OpenDIA .parquet file.');
  const fasta = referenceFlag(c.reference) === '-fasta';
  if (c.libraryDecoys === 'predict' && fasta) errors.push('Predicted decoys apply to -lib libraries; FASTA libraries already contain paired decoys.');
  if (errors.length) throw new Error(errors.join('\n'));
  const extras = splitArgs(c.extraArgs);
  validateAdvanced(extras);
  const args = ['-in', ...c.rawFiles, referenceFlag(c.reference), c.reference, '-out_dir', c.outputDir];
  if (c.threads !== null) args.push('-threads', String(c.threads));
  if (c.scoringLibrary.trim()) args.push('-library:scoring_lib', c.scoringLibrary.trim());
  if (c.libraryDecoys !== 'library') args.push('-library:decoys', c.libraryDecoys);
  if (c.inferenceContext !== 'run-specific') args.push('-report:inference_context', c.inferenceContext);
  if (c.outputFormat !== 'tsv') args.push('-report:output_format', c.outputFormat);
  if (c.peakmapsOut) args.push('-report:peakmaps_out');
  if (c.peakmapsOut && c.peakmapsDecoys) args.push('-report:peakmaps_decoys');
  if (c.featuresOut) args.push('-report:features_out');
  if (c.noRtRefine) args.push('-calibration:no_rt_refine');
  if (c.imArrayAsVssc) args.push('-calibration:im_array_as_vssc');
  for (const [, flag, value] of numberRules(c)) {
    if (value === null) continue;
    if (flag.startsWith('-fasta_library:') && !fasta) continue; // ignored without -fasta
    if (flag.startsWith('-report:peakmaps') && !c.peakmapsOut) continue;
    args.push(flag, String(value));
  }
  if (fasta && c.enzyme !== DEFAULT_CONFIG.enzyme) args.push('-fasta_library:enzyme', c.enzyme);
  // An empty list is allowed: the option with no values (for example no variable modifications).
  if (fasta && !sameMods(c.fixedMods, DEFAULT_CONFIG.fixedMods)) args.push('-fasta_library:fixed_mods', ...c.fixedMods);
  if (fasta && !sameMods(c.variableMods, DEFAULT_CONFIG.variableMods)) args.push('-fasta_library:variable_mods', ...c.variableMods);
  if (fasta && c.fastaInstrument !== 'auto') args.push('-fasta_library:instrument', c.fastaInstrument);
  if (fasta && c.libraryIm !== 'auto') args.push('-fasta_library:library_im', c.libraryIm);
  return [...args, ...extras];
}

export function formatCommand(exe: string, args: string[]): string {
  // Only a human-readable preview; the Rust backend always uses Command::args.
  const quote = (s: string) => /^[-\w./:=\\]+$/.test(s) ? s : JSON.stringify(s);
  return [exe, ...args].map(quote).join(' ');
}
