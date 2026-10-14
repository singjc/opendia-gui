import { checkInputSelection } from './formats.ts';

export type AnalysisConfig = {
  executable: string;
  rawFiles: string[];
  reference: string;
  outputDir: string;
  libraryMode: 'auto' | 'predicted' | 'prepared_pqp' | 'transition_list';
  workingFormat: 'sqlite' | 'parquet';
  ionMobility: 'auto' | 'disabled';
  threads: number | null;
  keepIntermediates: boolean;
  extraArgs: string;
  rtWindow: number | null;
  ms1MzWindow: number | null;
  ms1MzUnit: 'ppm' | 'Th';
  ms2MzWindow: number | null;
  ms2MzUnit: 'ppm' | 'Th';
  maxConcurrentSwaths: number | null;
  writeChromatograms: boolean;
  writeMobilograms: boolean;
  resultFormat: 'tsv' | 'parquet';
  predictionNce: number | null;
  instrumentIndex: number | null;
  readOptions?: 'cacheWorkingInMemory' | 'cache' | null;
  maxRsPeakgroupQvalue?: number | null;
  maxGlobalPeptideQvalue?: number | null;
  maxGlobalProteinQvalue?: number | null;
};

const RESERVED = new Set(['in', 'tr', 'out_dir', 'ini', 'write_ini', 'help', 'helphelp', 'version', 'threads', 'workflow:library_mode', 'workflow:working_format', 'workflow:keep_intermediate_files', 'TargetedDataExtraction:ion_mobility_mode', 'TargetedDataExtraction:rt_extraction_window', 'TargetedDataExtraction:mz_extraction_window', 'TargetedDataExtraction:mz_extraction_window_ms1', 'TargetedDataExtraction:mz_extraction_window_unit', 'TargetedDataExtraction:mz_extraction_window_ms1_unit', 'TargetedDataExtraction:maxConcurrentSwaths', 'TargetedDataExtraction:write_chromatograms', 'TargetedDataExtraction:write_mobilograms', 'Export:results:format', 'PeptideQueryParameters:LibraryPrediction:nce', 'PeptideQueryParameters:LibraryPrediction:instrument_index']);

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
    if (!token.startsWith('-')) continue;
    const key = token.replace(/^-+/, '').split('=')[0];
    if (RESERVED.has(key)) throw new Error(`-${key} is managed by the GUI and cannot be overridden.`);
    if (!key) throw new Error('Invalid advanced argument: --');
  }
}

function optionalNumber(key: string, value: number | null): string[] {
  return value === null ? [] : [key, String(value)];
}

export function buildArgs(config: AnalysisConfig): string[] {
  const errors = checkInputSelection(config.rawFiles, config.reference);
  if (!config.outputDir.trim()) errors.push('Choose an output directory.');
  if (!config.executable.trim()) errors.push('Choose an OpenDIA executable.');
  if (config.threads !== null && (!Number.isInteger(config.threads) || config.threads < 0)) {
    errors.push('Threads must be a non-negative integer (0 uses all cores), or blank for the OpenDIA default.');
  }
  for (const [name, number, min, max] of [
    ['MS1 m/z window', config.ms1MzWindow, 0, Infinity],
    ['MS2 m/z window', config.ms2MzWindow, 0, Infinity],
    ['Prediction NCE', config.predictionNce, 0, 100],
    ['RT window', config.rtWindow, -1, Infinity],
  ] as const) {
    if (number !== null && (!Number.isFinite(number) || number < min || number > max ||
      (name === 'RT window' && number !== -1 && number <= 0))) {
      errors.push(`${name} is outside the allowed range.`);
    }
  }
  if (config.maxConcurrentSwaths !== null && (!Number.isInteger(config.maxConcurrentSwaths) || (config.maxConcurrentSwaths !== -1 && config.maxConcurrentSwaths < 1))) errors.push('Concurrent SWATHs must be -1 (automatic) or at least 1.');
  if (config.instrumentIndex !== null && (!Number.isInteger(config.instrumentIndex) || config.instrumentIndex < 0 || config.instrumentIndex > 7)) errors.push('Invalid instrument index.');
  if (!['ppm','Th'].includes(config.ms1MzUnit) || !['ppm','Th'].includes(config.ms2MzUnit)) errors.push('Invalid m/z extraction window unit.');
  if (!['tsv','parquet'].includes(config.resultFormat)) errors.push('Invalid results format.');
  for (const [name,value] of [['Peak-group q-value',config.maxRsPeakgroupQvalue],['Global peptide q-value',config.maxGlobalPeptideQvalue],['Global protein q-value',config.maxGlobalProteinQvalue]] as const) {
    if (value !== undefined && value !== null && (!Number.isFinite(value) || value < 0 || value > 1)) errors.push(`${name} must be between 0 and 1.`);
  }
  if (config.readOptions != null && !['cacheWorkingInMemory','cache'].includes(config.readOptions)) errors.push('Unsupported extraction read option.');
  if (errors.length) throw new Error(errors.join('\n'));
  const extras = splitArgs(config.extraArgs);
  validateAdvanced(extras);
  return [
    '-in', ...config.rawFiles,
    '-tr', config.reference,
    '-out_dir', config.outputDir,
    '-workflow:library_mode', config.libraryMode,
    '-workflow:working_format', config.workingFormat,
    '-TargetedDataExtraction:ion_mobility_mode', config.ionMobility,
    '-workflow:keep_intermediate_files', String(config.keepIntermediates),
    ...(config.threads === null ? [] : ['-threads', String(config.threads)]),
    ...optionalNumber('-TargetedDataExtraction:rt_extraction_window', config.rtWindow),
    ...optionalNumber('-TargetedDataExtraction:mz_extraction_window_ms1', config.ms1MzWindow),
    ...optionalNumber('-TargetedDataExtraction:mz_extraction_window', config.ms2MzWindow),
    ...optionalNumber('-TargetedDataExtraction:maxConcurrentSwaths', config.maxConcurrentSwaths),
    ...(config.readOptions ? ['-TargetedDataExtraction:readOptions',config.readOptions] : []),
    ...optionalNumber('-Export:results:max_rs_peakgroup_qvalue',config.maxRsPeakgroupQvalue??null),
    ...optionalNumber('-Export:results:max_global_peptide_qvalue',config.maxGlobalPeptideQvalue??null),
    ...optionalNumber('-Export:results:max_global_protein_qvalue',config.maxGlobalProteinQvalue??null),
    ...optionalNumber('-PeptideQueryParameters:LibraryPrediction:nce', config.predictionNce),
    ...optionalNumber('-PeptideQueryParameters:LibraryPrediction:instrument_index', config.instrumentIndex),
    '-TargetedDataExtraction:mz_extraction_window_ms1_unit', config.ms1MzUnit,
    '-TargetedDataExtraction:mz_extraction_window_unit', config.ms2MzUnit,
    '-TargetedDataExtraction:write_chromatograms', String(config.writeChromatograms),
    '-TargetedDataExtraction:write_mobilograms', String(config.writeMobilograms),
    '-Export:results:format', config.resultFormat,
    ...extras,
  ];
}

export function formatCommand(exe: string, args: string[]): string {
  // Only a human-readable preview; the Rust backend always uses Command::args.
  const quote = (s: string) => /^[-\w./:=\\]+$/.test(s) ? s : JSON.stringify(s);
  return [exe, ...args].map(quote).join(' ');
}
