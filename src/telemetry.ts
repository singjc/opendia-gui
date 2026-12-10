/** Anonymous usage statistics: one small record for each finished analysis. See docs/TELEMETRY.md. */
import {referenceFlag, type AnalysisConfig} from './command.ts';
import {detectFormat} from './formats.ts';

const KEY = 'opendia-telemetry-v1';
/** The public page with the totals (stats.html). */
export const STATS_PAGE_URL = 'https://singjc.github.io/opendia-gui/stats.html';
export type TelemetrySettings = {enabled: boolean; noticeSeen: boolean; installId: string; pxd: string};
export type TelemetryRecord = Record<string, string | number | null>;

/** Statistics are on until the user turns them off (opt-out). */
export function loadTelemetrySettings(storage: Pick<Storage, 'getItem'> = localStorage): TelemetrySettings {
  let saved: Partial<TelemetrySettings> = {};
  try { saved = JSON.parse(storage.getItem(KEY) ?? '{}') ?? {}; } catch { /* A broken value starts again. */ }
  return {
    enabled: saved.enabled !== false,
    noticeSeen: saved.noticeSeen === true,
    installId: typeof saved.installId === 'string' && saved.installId ? saved.installId : crypto.randomUUID(),
    pxd: typeof saved.pxd === 'string' ? saved.pxd : '',
  };
}
export const saveTelemetrySettings = (settings: TelemetrySettings, storage: Pick<Storage, 'setItem'> = localStorage) =>
  storage.setItem(KEY, JSON.stringify(settings));

/** A PRIDE / ProteomeXchange dataset ID, for example PXD017703. Empty is allowed. */
export const normalizePxd = (text: string) => text.trim().toUpperCase();
export const validPxd = (text: string) => /^(PXD\d{6})?$/.test(normalizePxd(text));

/** Numbers that OpenDIA writes to its log. Fed line by line while the analysis runs. */
export type LogStats = {
  searched: number | null; precursors: number | null; peptides: number | null; proteins: number | null;
  runs: Map<string, number>; wallSeconds: number | null; cpuSeconds: number | null; peakMemoryMb: number | null; tail: string[];
};
export const newLogStats = (): LogStats => ({searched: null, precursors: null, peptides: null, proteins: null,
  runs: new Map(), wallSeconds: null, cpuSeconds: null, peakMemoryMb: null, tail: []});

/** OpenMS writes "1d 02:16:34 h", "01:16:34 h", "03:15 m" or "12.34 s": the unit names the largest part after the days. */
const DURATION = String.raw`((?:\d+d )?[\d:.]+) [hms]`;
const seconds = (value: string) => {
  const [, days, rest] = /^(?:(\d+)d )?(.*)$/.exec(value)!;
  return Math.round(Number(days ?? 0) * 86400 + rest.split(':').map(Number).reduce((total, part) => total * 60 + part, 0));
};

export function scanLog(stats: LogStats, text: string): void {
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    stats.tail.push(line.slice(0, 300));
    if (stats.tail.length > 40) stats.tail.shift();
    let m = /\bLibrary: precursors=(\d+)/.exec(line);
    if (m) stats.searched = Number(m[1]);
    m = /\bRun (\S.*?) precursors=(\d+) peptides=\d+ proteins=\d+/.exec(line);
    if (m) stats.runs.set(m[1], Number(m[2]));
    m = /\bOverall: precursors=(\d+) peptides=(\d+) proteins=(\d+)/.exec(line);
    if (m) [stats.precursors, stats.peptides, stats.proteins] = [Number(m[1]), Number(m[2]), Number(m[3])];
    m = new RegExp(String.raw`\btook ${DURATION} \(wall\)`).exec(line);
    if (m) stats.wallSeconds = seconds(m[1]);
    m = new RegExp(String.raw`\(wall\), ${DURATION} \(CPU\)`).exec(line);
    if (m) stats.cpuSeconds = seconds(m[1]);
    m = /Peak Memory Usage: (\d+) MB/.exec(line);
    if (m) stats.peakMemoryMb = Number(m[1]);
  }
}

/** A short reason for a failed analysis, from the last log lines. Never the log text itself. */
export function errorCategory(lines: string[]): string {
  const text = lines.join('\n');
  if (/bad_alloc|out of memory|cannot allocate memory|\bkilled\b|exit code 137/i.test(text)) return 'out_of_memory';
  if (/segmentation fault|sigsegv|core dumped|access violation/i.test(text)) return 'crash';
  if (/no such file|does not exist|cannot open|unable to open|file not found/i.test(text)) return 'input_not_found';
  if (/unknown option|invalid (?:value|parameter|option)|missing required|not a valid/i.test(text)) return 'invalid_settings';
  return 'other';
}

const median = (values: number[]) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b), mid = sorted.length >> 1;
  return Math.round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2);
};
/** Two significant digits: the size of the search space, not the exact library. */
const roughly = (n: number | null) => n === null ? null : Number(n.toPrecision(2));

export type RunFacts = {
  config: AnalysisConfig; stats: LogStats; outcome: 'ok' | 'failed'; settings: TelemetrySettings;
  mode: 'desktop' | 'web'; app: string; engine: string | null; elapsedSeconds: number | null;
  system: {os?: string; arch?: string; cpuCount?: number; memoryTotal?: number} | null;
};

/** The whole record. Only these fields leave the computer. */
export function buildRecord(f: RunFacts): TelemetryRecord {
  const fasta = referenceFlag(f.config.reference) === '-fasta';
  const formats = [...new Set(f.config.rawFiles.map(path => detectFormat(path, 'raw')?.suffix.replace(/^\./, '') ?? 'other'))].sort();
  const pxd = normalizePxd(f.settings.pxd);
  return {
    schema: 1,
    id: crypto.randomUUID(),
    install: f.settings.installId,
    app: f.app,
    engine: f.engine,
    mode: f.mode,
    os: f.system?.os ?? null,
    arch: f.system?.arch ?? null,
    cores: f.system?.cpuCount ?? null,
    ram_gb: f.system?.memoryTotal ? Math.round(f.system.memoryTotal / 2 ** 30) : null,
    formats: formats.join(','),
    runs: f.config.rawFiles.length,
    reference: fasta ? 'fasta' : 'library',
    decoys: fasta ? null : f.config.libraryDecoys,
    searched_precursors: roughly(f.stats.searched),
    enzyme: fasta ? f.config.enzyme : null,
    missed_cleavages: fasta ? f.config.missedCleavages : null,
    variable_mods: fasta ? f.config.variableMods.length : null,
    max_variable_mods: fasta ? f.config.maxVariableMods : null,
    threads: f.config.threads,
    precursors: f.stats.precursors,
    peptides: f.stats.peptides,
    proteins: f.stats.proteins,
    median_run_precursors: median([...f.stats.runs.values()]),
    wall_seconds: f.stats.wallSeconds ?? (f.elapsedSeconds === null ? null : Math.round(f.elapsedSeconds)),
    cpu_seconds: f.stats.cpuSeconds,
    peak_memory_mb: f.stats.peakMemoryMb,
    outcome: f.outcome,
    error: f.outcome === 'failed' ? errorCategory(f.stats.tail) : null,
    pxd: pxd && validPxd(pxd) ? pxd : null,
  };
}
