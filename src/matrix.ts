/** Read-only QC summaries of OpenDIA precursor/peptide/protein matrix TSVs. */
export type MatrixLevel = 'precursor' | 'peptide' | 'protein';
export const MATRIX_LEVELS: MatrixLevel[] = ['precursor', 'peptide', 'protein'];
export const MATRIX_LABELS: Record<MatrixLevel, {singular: string; plural: string}> = {
  precursor: {singular: 'Precursor', plural: 'precursors'},
  peptide: {singular: 'Peptide', plural: 'peptides'},
  protein: {singular: 'Protein', plural: 'proteins'},
};
/** Level of a matrix file from its name, e.g. OpenDIA's precursor_matrix.tsv; protein by default. */
export function matrixLevelFromName(name: string): MatrixLevel {
  const n = name.toLowerCase();
  return n.includes('precursor') ? 'precursor' : n.includes('peptide') ? 'peptide' : 'protein';
}
export type MatrixSample = {
  name: string; detected: number; completeness: number;
  totalIntensity: number; q1: number | null; median: number | null; q3: number | null;
  valuesSampled: number;
};
export type MatrixQC = {
  level: MatrixLevel; rows: number; samples: MatrixSample[];
  malformedRows: number; invalidValues: number; sampledLimit: number;
};

const LIMIT = 10_000;
const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const metadata = new Set(['protein','proteinid','proteinname','peptide','peptideid','modifiedsequence',
  'fullpeptidename','sequence','charge','precursor','precursorid','gene','geneid','transitiongroupid',
  'id','rowid','feature','featureid','unmodifiedsequence','proteins','genes','proteingroup']);

export async function readMatrix(file: Blob, level: MatrixLevel): Promise<MatrixQC> {
  if (file.size > 4 * 1024 ** 3) throw new Error('Matrix exceeds the 4 GiB streaming reader limit.');
  let headers: string[] | null = null;
  let sampleColumns: number[] = [];
  const samples: {name: string; detected: number; total: number; values: number[]; seed: number}[] = [];
  let rows = 0, malformedRows = 0, invalidValues = 0;
  function onLine(raw: string) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (!line.trim() || (!headers && line.startsWith('#'))) return;
    if (!headers) {
      headers = line.replace(/^\uFEFF/, '').split('\t');
      if (headers.length < 2 || new Set(headers.map(normalize)).size !== headers.length) {
        throw new Error('Expected a matrix with distinct TSV column headers.');
      }
      // OpenSWATH matrices use identifier columns followed by numeric run columns.
      sampleColumns = headers.map((h, i) => i).filter(i => i > 0 && !metadata.has(normalize(headers![i])));
      if (!sampleColumns.length || sampleColumns.length > 200) throw new Error('Expected 1–200 numeric sample columns in the matrix.');
      for (const i of sampleColumns) samples.push({name: headers[i], detected: 0, total: 0, values: [], seed: (i + 1) * 7919});
      return;
    }
    const cells = line.split('\t');
    if (cells.length !== headers.length) {malformedRows++; return;}
    rows++;
    for (let j = 0; j < samples.length; j++) {
      const rawValue = cells[sampleColumns[j]].trim();
      if (!rawValue || /^(na|nan|null)$/i.test(rawValue)) continue;
      const value = Number(rawValue);
      if (!Number.isFinite(value) || value < 0) {invalidValues++; continue;}
      if (value === 0) continue; // zero means absent / not quantified for QC purposes
      const sample = samples[j];
      sample.detected++;
      sample.total += value;
      const log = Math.log2(value);
      if (sample.values.length < LIMIT) sample.values.push(log);
      else {
        // ponytail: deterministic bounded reservoir; query backend for exact large-matrix quantiles.
        sample.seed = (Math.imul(sample.seed, 1664525) + 1013904223) >>> 0;
        const replace = Math.floor((sample.seed / 2 ** 32) * sample.detected);
        if (replace < LIMIT) sample.values[replace] = log;
      }
    }
    if (rows > 5_000_000) throw new Error('Matrix has more than 5 million rows; use a query backend.');
  }
  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      pending += decoder.decode(value, {stream:true});
      let index = pending.indexOf('\n');
      while (index >= 0) {
        onLine(pending.slice(0,index));
        pending = pending.slice(index+1);
        index = pending.indexOf('\n');
      }
      if (pending.length > 16 * 1024 ** 2) throw new Error('Matrix contains an oversized TSV line.');
    }
    pending += decoder.decode();
    if (pending) onLine(pending);
  } finally {reader.releaseLock();}
  if (!headers || !rows) throw new Error('Matrix is empty or has no valid quantification rows.');
  if (invalidValues > rows * samples.length * 0.05) throw new Error('Matrix appears to contain nonnumeric sample columns.');
  const quantile = (arr: number[], p: number): number | null => {
    if (!arr.length) return null;
    const index = (arr.length - 1) * p, a = Math.floor(index), b = Math.ceil(index);
    return arr[a] + (arr[b] - arr[a]) * (index - a);
  };
  return {level, rows, malformedRows, invalidValues, sampledLimit: LIMIT, samples:samples.map(sample => {
    sample.values.sort((a,b)=>a-b);
    return {name: sample.name, detected: sample.detected,
      completeness: sample.detected / rows, totalIntensity: sample.total,
      q1: quantile(sample.values,.25), median: quantile(sample.values,.5), q3: quantile(sample.values,.75),
      valuesSampled: sample.values.length};
  })};
}
