/** Pure helpers of the in-browser file browser (WorkerPathPicker): file types, filters, sorting and paths. */
import {detectFormat, SUPPORTED_FORMATS} from './formats.ts';

export type PickerMode = 'raw' | 'reference' | 'output' | 'results';
export type PickerEntry = {name: string; kind: 'file' | 'directory'; path: string; size?: number | null; modified?: number; link?: boolean};
export type EntryIcon = 'folder' | 'run' | 'spectra' | 'database' | 'archive' | 'file';
export type SortKey = 'name' | 'size' | 'modified' | 'type';

const TYPE_LABELS: Record<string, string> = {
  '.mzml.gz': 'mzML (compressed)', '.mzml': 'mzML', '.mzxml': 'mzXML', '.sqmass': 'sqMass', '.raw': 'Thermo raw',
  '.wiff': 'SCIEX wiff', '.d.zip': 'Bruker run (zipped)', '.d': 'Bruker timsTOF run',
  '.fasta': 'FASTA', '.fas': 'FASTA', '.fa': 'FASTA', '.pqp': 'Spectral library (PQP)', '.parquet': 'Parquet',
};

/** The supported format of an entry, if any. A .d is a folder; every other format is a file. */
function format(entry: Pick<PickerEntry, 'name' | 'kind'>) {
  const found = detectFormat(entry.name);
  if (!found) return undefined;
  return (found.suffix === '.d') === (entry.kind === 'directory') ? found : undefined;
}

/** Type column text and icon. */
export function entryType(entry: Pick<PickerEntry, 'name' | 'kind'>): {label: string; icon: EntryIcon} {
  const found = format(entry);
  if (found) {
    const icon: EntryIcon = found.kind === 'reference' ? 'database' : found.handling === 'gunzip' || found.handling === 'unzip_d' ? 'archive' : found.suffix === '.d' ? 'run' : 'spectra';
    return {label: TYPE_LABELS[found.suffix] ?? found.suffix, icon};
  }
  if (entry.kind === 'directory') return {label: 'Folder', icon: 'folder'};
  const dot = entry.name.lastIndexOf('.');
  return {label: dot > 0 ? `${entry.name.slice(dot + 1).toUpperCase()} file` : 'File', icon: /\.(zip|gz|tar|tgz|bz2|xz|7z)$/i.test(entry.name) ? 'archive' : 'file'};
}

/** True when the entry is something this dialog can choose. Folders of the folder modes are chosen too. */
export function isChoosable(mode: PickerMode, entry: Pick<PickerEntry, 'name' | 'kind'>): boolean {
  if (mode === 'output' || mode === 'results') return entry.kind === 'directory';
  return format(entry)?.kind === (mode === 'raw' ? 'raw' : 'reference');
}

/** Double-click on a folder opens it, except a Bruker .d run in "Add DIA runs", which is chosen like a file. */
export function opensOnActivate(mode: PickerMode, entry: Pick<PickerEntry, 'name' | 'kind'>): boolean {
  return entry.kind === 'directory' && !(mode === 'raw' && isChoosable(mode, entry));
}

/** Text of the file type filter. */
export function filterLabel(mode: PickerMode): string {
  if (mode === 'output' || mode === 'results') return 'Folders';
  const kind = mode === 'raw' ? 'raw' : 'reference';
  const suffixes = [...new Set(SUPPORTED_FORMATS.filter(f => f.kind === kind).map(f => f.suffix))].sort();
  return `${mode === 'raw' ? 'DIA runs' : 'Databases and libraries'} (${suffixes.join(', ')})`;
}

/** Entries to show: folders always, files only when they match the filter (or all files). */
export function visibleEntries(mode: PickerMode, entries: PickerEntry[], {allFiles = false, search = ''} = {}): PickerEntry[] {
  const needle = search.trim().toLowerCase();
  return entries.filter(entry =>
    (!needle || entry.name.toLowerCase().includes(needle)) &&
    (entry.kind === 'directory' || allFiles || isChoosable(mode, entry)));
}

const collator = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'});

/** Folders first (as in most file dialogs), then by the column. Runs (.d) sort with the files. */
export function sortEntries(mode: PickerMode, entries: PickerEntry[], key: SortKey, ascending: boolean): PickerEntry[] {
  const group = (e: PickerEntry) => (opensOnActivate(mode, e) ? 0 : 1);
  const value = (e: PickerEntry): number | string =>
    key === 'size' ? (e.size ?? -1) : key === 'modified' ? (e.modified ?? 0) : key === 'type' ? entryType(e).label : e.name;
  return [...entries].sort((a, b) => {
    if (group(a) !== group(b)) return group(a) - group(b);
    const x = value(a), y = value(b);
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(x), String(y));
    return (ascending ? order : -order) || collator.compare(a.name, b.name);
  });
}

export function formatSize(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return '';
  if (bytes < 1000) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1000, unit = 0;
  while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit += 1; }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** "14:05" today, "3 Dec" this year, "3 Dec 2024" before. */
export function formatModified(ms: number | undefined, now = Date.now()): string {
  if (!ms) return '';
  const date = new Date(ms), today = new Date(now);
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
  return date.toLocaleDateString(undefined, date.getFullYear() === today.getFullYear() ? {day: 'numeric', month: 'short'} : {day: 'numeric', month: 'short', year: 'numeric'});
}

/** Clickable parts of a path: "/", "home", "ana" or "C:\", "Data". */
export function breadcrumbs(path: string): {label: string; path: string}[] {
  const windows = /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\');
  const separator = windows ? '\\' : '/';
  const parts = path.split(/[\\/]+/).filter(Boolean);
  if (!windows) return [{label: '/', path: '/'}, ...parts.map((part, i) => ({label: part, path: `/${parts.slice(0, i + 1).join('/')}`}))];
  const [drive, ...rest] = parts;
  const root = path.startsWith('\\\\') ? `\\\\${drive}` : `${drive}\\`;
  return [{label: root, path: root}, ...rest.map((part, i) => ({label: part, path: `${root}${root.endsWith('\\') ? '' : separator}${rest.slice(0, i + 1).join(separator)}`}))];
}

/**
 * Selection after a click. `multiple` allows Ctrl/Cmd (toggle) and Shift (range from the anchor).
 * `order` is the visible order of paths.
 */
export function nextSelection(current: string[], clicked: string, order: string[], {multiple, toggle, range, anchor}: {multiple: boolean; toggle: boolean; range: boolean; anchor: string | null}): string[] {
  if (!multiple) return [clicked];
  if (range && anchor && order.includes(anchor)) {
    const [a, b] = [order.indexOf(anchor), order.indexOf(clicked)].sort((x, y) => x - y);
    const span = order.slice(a, b + 1);
    return toggle ? [...new Set([...current, ...span])] : span;
  }
  if (toggle) return current.includes(clicked) ? current.filter(p => p !== clicked) : [...current, clicked];
  return [clicked];
}

/** Recently used folders, newest first, without duplicates. */
export function rememberFolder(list: string[], folder: string, limit = 6): string[] {
  return [folder, ...list.filter(item => item !== folder)].slice(0, limit);
}
