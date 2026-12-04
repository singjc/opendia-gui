/** Small, dependency-free reader for OpenDIA's tab-separated filtered results export. */
export type ResultColumn = { kind: string; label: string; sourceIndex: number };
export type ResultRow = { cells: string[]; run: string; q: number | null };
export type ResultBin = { label: string; count: number };
export type ThresholdSummary = {rows:number;sequences:number|null;peptides:number|null;proteins:number|null;runs:number};
export type ResultData = {
  totalRows: number;
  thresholdCounts: {at1pct:ThresholdSummary;at5pct:ThresholdSummary} | null;
  rows: ResultRow[];
  columns: ResultColumn[];
  runs: ResultBin[];
  qBins: ResultBin[];
  intensityBins: ResultBin[];
  qCount: number;
  intensityCount: number;
  sequenceCount: number | null;
  peptideCount: number | null;
  proteinCount: number | null;
  malformedRows: number;
  sourceColumns: number;
};

// Limited to useful identification columns; no copies of hundreds of scoring fields.
// ponytail: the first 150k rows are searchable; a backend query path is needed for larger tables.
export const TABLE_LIMIT = 150_000;
const ALIASES: Record<string, string[]> = {
  run: ['filename', 'run_id', 'run_filename', 'source_file', 'file_name', 'run'],
  peptide: ['FullPeptideName', 'modified_sequence', 'modified_peptide_sequence', 'peptide_sequence', 'Sequence', 'peptide'],
  sequence: ['UnmodifiedSequence', 'unmodified_sequence', 'Sequence'],
  protein: ['ProteinName', 'protein_accession', 'protein_id', 'protein_accessions', 'protein', 'proteins', 'protein_group'],
  q: ['run_q_value', 'm_score', 'rs_peakgroup_qvalue', 'peakgroup_qvalue', 'q_value', 'qvalue', 'q-value'],
  globalQ: ['global_q_value'],
  intensity: ['Intensity', 'aggr_Peak_Area', 'peak_area', 'ms2_area', 'area'],
  rt: ['RT', 'retention_time', 'rt_apex'],
  charge: ['Charge', 'precursor_charge'],
  mz: ['m/z', 'precursor_mz'],
  decoy: ['decoy', 'is_decoy'],
  precursorId: ['precursor_id'],
  featureId: ['feature_id'],
  rtLeft: ['leftWidth', 'rt_start'],
  rtRight: ['rightWidth', 'rt_end'],
  imApex: ['EXP_IM'],
  imLeft: ['IM_leftWidth'],
  imRight: ['IM_rightWidth'],
  score: ['d_score','discriminant_score'],
};
const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const TITLES: Record<string, string> = {
  run: 'Run', peptide: 'Peptide', sequence: 'Sequence', protein: 'Protein', q: 'q-value', globalQ: 'Global q-value',
  intensity: 'Intensity', rt: 'RT (s)', charge: 'Charge', mz: 'm/z', decoy: 'Type', precursorId: 'Precursor ID',
  featureId: 'Feature ID', rtLeft: 'Peak start (s)', rtRight: 'Peak end (s)', imApex: '1/K0', imLeft: '1/K0 start', imRight: '1/K0 end', score: 'Score',
};
/** Plain column name for display; the source header stays available as `label`. */
export const columnTitle = (column: ResultColumn): string => TITLES[column.kind] ?? column.label;

const DECIMALS: Record<string, number> = { intensity: 0, rt: 1, rtLeft: 1, rtRight: 1, mz: 4, imApex: 3, imLeft: 3, imRight: 3, score: 2 };
/** Readable cell text: rounded numbers and Target/Decoy words. The raw value stays in the file. */
export function formatCell(kind: string, cell: string): string {
  const text = cell.trim();
  if (kind === 'decoy') {
    const label = text.toLowerCase();
    return ['0', 'false', 'target'].includes(label) ? 'Target' : ['1', 'true', 'decoy'].includes(label) ? 'Decoy' : cell;
  }
  const value = text === '' ? NaN : Number(text);
  if (!Number.isFinite(value)) return cell;
  if (kind === 'q' || kind === 'globalQ') return value === 0 ? '0' : value < 0.001 ? value.toExponential(1) : String(Number(value.toPrecision(3)));
  const digits = DECIMALS[kind];
  return digits === undefined ? cell : value.toLocaleString('en-US', { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function identifyColumns(headers: string[]): ResultColumn[] {
  const matched = new Set<number>();
  const selected: ResultColumn[] = [];
  for (const [kind, aliases] of Object.entries(ALIASES)) {
    for (const alias of aliases) {
      const index = headers.findIndex((h, i) => !matched.has(i) && normalize(h) === normalize(alias));
      if (index >= 0) {
        matched.add(index);
        selected.push({kind, label: headers[index], sourceIndex: index});
        break;
      }
    }
  }
  return selected;
}

const qEdges = [0, 0.001, 0.005, 0.01, 0.02, 0.05, 0.1, 0.5, 1];
const qLabels = ['0–0.001', '0.001–0.005', '0.005–0.01', '0.01–0.02', '0.02–0.05', '0.05–0.1', '0.1–0.5', '0.5–1'];
const intensityLabels = ['<10^0', ...Array.from({length: 11}, (_, i) => `10^${i}–10^${i+1}`), '≥10^11'];
const numberValue = (value: string): number | null => {
  if (!value.trim()) return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
};

export async function readResults(file: Blob, tableLimit = TABLE_LIMIT): Promise<ResultData> {
  if (file.size > 4 * 1024 * 1024 * 1024) throw new Error('TSV exceeds the 4 GiB viewer safety limit. Use a query backend for larger exports.');
  let headers: string[] | null = null;
  let columns: ResultColumn[] = [];
  const rows: ResultRow[] = [];
  const runCounts = new Map<string, number>();
  const sequences = new Set<string>();
  const peptides = new Set<string>();
  const proteins = new Set<string>();
  const thresholdStats = [0.01,0.05].map(()=>({rows:0,sequences:new Set<string>(),peptides:new Set<string>(),proteins:new Set<string>(),runs:new Set<string>()}));
  const qCounts = new Array<number>(qLabels.length).fill(0);
  const intensityCounts = new Array<number>(intensityLabels.length).fill(0);
  let totalRows = 0, malformedRows = 0, qCount = 0, intensityCount = 0, sourceColumns = 0;
  let indexes: Record<string, number> = {};

  function onLine(raw: string) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (!line.trim() || (!headers && line.startsWith('#') && !line.includes('\t'))) return;
    if (!headers) {
      headers = line.replace(/^\uFEFF/, '').split('\t');
      if (headers.length < 2 || new Set(headers.map(normalize)).size !== headers.length) {
        throw new Error('Expected a tab-separated results table with distinct column headers.');
      }
      sourceColumns = headers.length;
      columns = identifyColumns(headers);
      if (!columns.length) throw new Error('No recognised OpenDIA results columns were found.');
      indexes = Object.fromEntries(columns.map(c => [c.kind, c.sourceIndex]));
      return;
    }
    const cells = line.split('\t');
    if (cells.length !== headers.length) { malformedRows++; return; }
    totalRows++;
    const lookup = (kind: string) => indexes[kind] === undefined ? '' : cells[indexes[kind]];
    const run = lookup('run') || 'Unspecified run';
    runCounts.set(run, (runCounts.get(run) ?? 0) + 1);
    if (lookup('sequence')) sequences.add(lookup('sequence'));
    if (lookup('peptide')) peptides.add(lookup('peptide'));
    if (lookup('protein')) proteins.add(lookup('protein'));
    const q = numberValue(lookup('q'));
    if (q !== null && q >= 0 && q <= 1) {
      // Keep source-wide identification-threshold summaries separate from the
      // potentially unfiltered (100%-FDR) exported row count.
      const label=lookup('decoy').trim().toLowerCase();
      const target=indexes.decoy===undefined || ['0','false','target'].includes(label);
      if(target) thresholdStats.forEach((bucket,i)=>{
        if(q>[0.01,0.05][i])return;
        bucket.rows++;
        if(lookup('sequence'))bucket.sequences.add(lookup('sequence'));
        if(lookup('peptide'))bucket.peptides.add(lookup('peptide'));
        if(lookup('protein'))bucket.proteins.add(lookup('protein'));
        bucket.runs.add(run);
      });
      qCount++;
      const i = qEdges.findIndex((edge, j) => j > 0 && q <= edge);
      if (i > 0) qCounts[i-1]++;
    }
    const intensity = numberValue(lookup('intensity'));
    if (intensity !== null && intensity > 0) {
      intensityCount++;
      intensityCounts[Math.max(0, Math.min(12, Math.floor(Math.log10(intensity)) + 1))]++;
    }
    if (rows.length < tableLimit) rows.push({cells: columns.map(c => cells[c.sourceIndex]), run, q});
  }

  const reader = file.stream().getReader();
  const decoder = new TextDecoder();
  let pending = '';
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      pending += decoder.decode(value, {stream: true});
      let newline = pending.indexOf('\n');
      while (newline >= 0) {
        onLine(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        newline = pending.indexOf('\n');
      }
      if (pending.length > 16 * 1024 * 1024) throw new Error('Results file contains an oversized TSV row.');
    }
    pending += decoder.decode();
    if (pending) onLine(pending);
  } finally { reader.releaseLock(); }
  if (!headers) throw new Error('Results file is empty.');
  return {
    totalRows, rows, columns, sourceColumns, malformedRows,
    thresholdCounts:indexes.q===undefined||qCount===0?null:{
      at1pct:{rows:thresholdStats[0].rows,sequences:indexes.sequence===undefined?null:thresholdStats[0].sequences.size,peptides:indexes.peptide===undefined?null:thresholdStats[0].peptides.size,
        proteins:indexes.protein===undefined?null:thresholdStats[0].proteins.size,runs:thresholdStats[0].runs.size},
      at5pct:{rows:thresholdStats[1].rows,sequences:indexes.sequence===undefined?null:thresholdStats[1].sequences.size,peptides:indexes.peptide===undefined?null:thresholdStats[1].peptides.size,
        proteins:indexes.protein===undefined?null:thresholdStats[1].proteins.size,runs:thresholdStats[1].runs.size},
    },
    sequenceCount: indexes.sequence === undefined ? null : sequences.size,
    peptideCount: indexes.peptide === undefined ? null : peptides.size,
    proteinCount: indexes.protein === undefined ? null : proteins.size,
    qCount, intensityCount,
    runs: [...runCounts].sort((a, b) => b[1] - a[1]).map(([label, count]) => ({label, count})),
    qBins: qLabels.map((label, i) => ({label, count: qCounts[i]})),
    intensityBins: intensityLabels.map((label, i) => ({label, count: intensityCounts[i]})),
  };
}

export type ResultSort = {kind:string;direction:'asc'|'desc'} | null;
export const NUMERIC_COLUMNS = new Set(['q','globalQ','intensity','rt','charge','mz','rtLeft','rtRight','imApex','imLeft','imRight','score']);
const SORT_NUMERIC = new Set([...NUMERIC_COLUMNS,'decoy','precursorId','featureId']);
const SORT_INTEGER = new Set(['precursorId','featureId']);
const COLLATOR = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'});

export function sortResultRows(rows:ResultRow[],columns:ResultColumn[],sort:ResultSort):ResultRow[] {
  if(!sort)return rows;
  const idx=columns.findIndex(c=>c.kind===sort.kind);
  if(idx<0)return rows;
  const sign=sort.direction==='asc'?1:-1;
  return [...rows].sort((a,b)=>{
    const x=a.cells[idx]?.trim()??'', y=b.cells[idx]?.trim()??'';
    if(!x||!y)return x===y?0:!x?1:-1; // Empty values last in both directions.
    if(SORT_INTEGER.has(sort.kind)&&x.length<=20&&y.length<=20&&/^[+-]?\d+$/.test(x)&&/^[+-]?\d+$/.test(y)){
      const nx=BigInt(x),ny=BigInt(y);
      return sign*(nx<ny?-1:nx>ny?1:0);
    }
    if(SORT_NUMERIC.has(sort.kind)){
      const nx=Number(x),ny=Number(y);
      if(Number.isFinite(nx)&&Number.isFinite(ny))return sign*(nx-ny);
    }
    return sign*COLLATOR.compare(x,y);
  });
}

export type ColumnFilter = {text?:string; min?:string; max?:string};
export type ColumnFilters = Record<string,ColumnFilter>;

/** Apply the complete filter set before sorting or choosing the visible row window. */
export function matchesColumnFilters(cells:string[],columns:ResultColumn[],filters:ColumnFilters):boolean {
  return columns.every((column,index)=>{
    const filter=filters[column.kind];
    if(!filter)return true;
    const cell=(cells[index]??'').trim();
    const text=(filter.text??'').trim();
    if(text){
      if(text==='[empty]'){
        if(cell!=='')return false;
      } else if(text==='[present]'){
        if(cell==='')return false;
      } else if(column.kind==='featureId'||column.kind==='precursorId'){
        // Identifiers must never pass through IEEE-754 numeric conversions.
        if(cell!==text)return false;
      } else if(column.kind==='decoy'){
        const label=cell.toLowerCase();
        if(text==='0'&&!['0','false','target'].includes(label))return false;
        if(text==='1'&&!['1','true','decoy'].includes(label))return false;
      } else if(!cell.toLowerCase().includes(text.toLowerCase()))return false;
    }
    if(filter.min?.trim()||filter.max?.trim()){
      if(!cell)return false;
      const value=Number(cell);
      if(!Number.isFinite(value))return false;
      if(filter.min?.trim()){
        const low=Number(filter.min.trim());
        if(!Number.isFinite(low)||value<low)return false;
      }
      if(filter.max?.trim()){
        const high=Number(filter.max.trim());
        if(!Number.isFinite(high)||value>high)return false;
      }
    }
    return true;
  });
}

export function filterResultRows(rows: ResultRow[], query: string, run: string, maxQ: number | null, limit = 100, offset = 0, columns:ResultColumn[] = [], sort:ResultSort = null, columnFilters:ColumnFilters = {}) {
  const text = query.trim().toLowerCase();
  const filtered = rows.filter(row => (!run || row.run === run) && (maxQ === null || (row.q !== null && row.q <= maxQ)) && (!text || row.cells.some(c => c.toLowerCase().includes(text))) && matchesColumnFilters(row.cells,columns,columnFilters));
  return {count: filtered.length, rows: sortResultRows(filtered,columns,sort).slice(offset, offset + limit)};
}
