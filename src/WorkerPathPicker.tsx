import {useEffect, useMemo, useRef, useState} from 'react';
import type {KeyboardEvent, MouseEvent, ReactNode} from 'react';
import {
  ArrowLeft, ArrowRight, ArrowUp, Clock, Database, Eye, EyeOff, File, FileArchive, Folder, FolderOpen, FolderPlus,
  FileChartLine, HardDrive, House, Link, Package, Pencil, RotateCw, Search, X,
} from 'lucide-react';
import {browserEntries, browserMakeFolder, type WorkerListing} from './webControl.ts';
import {
  breadcrumbs, entryType, filterLabel, formatModified, formatSize, isChoosable, nextSelection, opensOnActivate,
  rememberFolder, sortEntries, visibleEntries, type EntryIcon, type PickerEntry, type PickerMode, type SortKey,
} from './filePicker.ts';

const TITLES: Record<PickerMode, string> = {
  raw: 'Add DIA runs', reference: 'Choose a protein database or library', output: 'Choose a results folder', results: 'Open a results folder',
};
const ICONS: Record<EntryIcon, ReactNode> = {
  folder: <Folder size={17} className="fp-icon-folder"/>, run: <Package size={17} className="fp-icon-run"/>, spectra: <FileChartLine size={17} className="fp-icon-run"/>,
  database: <Database size={17} className="fp-icon-db"/>, archive: <FileArchive size={17} className="fp-icon-archive"/>, file: <File size={17} className="fp-icon-file"/>,
};
const PLACE_ICONS: Record<string, ReactNode> = {Home: <House size={15}/>, Computer: <HardDrive size={15}/>, 'Results folder': <FolderOpen size={15}/>};
const RECENT_KEY = 'opendia.picker.recent';

function readRecent(): string[] {
  try { const value = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); return Array.isArray(value) ? value.filter(v => typeof v === 'string') : []; }
  catch { return []; }
}
const lastName = (path: string) => path.split(/[\\/]+/).filter(Boolean).at(-1) ?? path;
const message = (e: unknown) => String(e).replace(/^Error:\s*/, '');

/**
 * File dialog of the web version, for files on the computer that runs OpenDIA (possibly through an SSH tunnel).
 * It looks and works like a desktop file dialog: places, back/forward/up, a path bar, sortable columns,
 * multiple selection for runs, a file type filter, keyboard control, and taps on a phone.
 */
export default function WorkerPathPicker({mode, title, onSelect, onClose, onSystemDialog}: {
  mode: PickerMode; title?: string; onSelect: (path: string) => void | Promise<void>; onClose: () => void;
  /** Opens the system file dialog of the computer that runs OpenDIA instead (useful only when you sit at it). */
  onSystemDialog?: () => void;
}) {
  const kind = mode === 'raw' || mode === 'reference' ? 'data' : 'output';
  const lastKey = `opendia.picker.${kind}`;
  const multiple = mode === 'raw';
  const folderMode = mode === 'output' || mode === 'results';
  const [listing, setListing] = useState<WorkerListing | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<{stack: string[]; index: number}>({stack: [], index: -1});
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  const [focus, setFocus] = useState(0);
  const [sort, setSort] = useState<{key: SortKey; ascending: boolean}>({key: 'name', ascending: true});
  const [search, setSearch] = useState('');
  const [allFiles, setAllFiles] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState('');
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>(readRecent);
  const list = useRef<HTMLDivElement>(null);
  const pathInput = useRef<HTMLInputElement>(null);
  const crumbs = useRef<HTMLElement>(null);
  const rows = useRef(new Map<number, HTMLDivElement>());
  const typeAhead = useRef({text: '', time: 0});

  /** Opens a folder. Returns the error message, or null. */
  async function load(path: string, {push = true, showHidden = hidden} = {}): Promise<string | null> {
    setBusy(true); setError('');
    try {
      const next = await browserEntries(kind, path, showHidden);
      setListing(next); setSelected([]); setAnchor(null); setFocus(0); setSearch(''); setEditing(false); setNewFolder(null);
      if (push) setHistory(h => ({stack: [...h.stack.slice(0, h.index + 1), next.path], index: h.index + 1}));
      try { localStorage.setItem(lastKey, next.path); } catch { /* private mode */ }
      return null;
    } catch (e) {
      setError(message(e));
      return message(e);
    } finally { setBusy(false); }
  }
  useEffect(() => {
    let last = '';
    try { last = localStorage.getItem(lastKey) ?? ''; } catch { /* private mode */ }
    void load(last).then(failed => { if (failed && last) void load(''); });
  }, [kind]);
  useEffect(() => { if (editing) pathInput.current?.select(); }, [editing]);
  // Long paths: keep the current folder (the end of the path bar) in view.
  useEffect(() => { if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth; }, [listing, editing]);

  const entries = useMemo(() => listing
    ? sortEntries(mode, visibleEntries(mode, listing.entries, {allFiles, search}), sort.key, sort.ascending) : [], [listing, mode, allFiles, search, sort]);
  const choosableOrder = useMemo(() => entries.filter(e => isChoosable(mode, e) && (folderMode || !opensOnActivate(mode, e))).map(e => e.path), [entries, mode, folderMode]);
  useEffect(() => { rows.current.get(focus)?.scrollIntoView({block: 'nearest'}); }, [focus]);

  const chosen = entries.filter(e => selected.includes(e.path) && isChoosable(mode, e) && (folderMode || !opensOnActivate(mode, e)));
  const selectedFolder = entries.find(e => selected.length === 1 && e.path === selected[0] && opensOnActivate(mode, e));
  const folderTarget = folderMode ? (chosen.length === 1 ? chosen[0].path : listing?.path ?? '') : '';

  async function choose(paths: string[]) {
    if (!paths.length || !listing) return;
    setBusy(true); setError('');
    try {
      for (const path of paths) await onSelect(path);
      const next = rememberFolder(recent, folderMode ? paths[0] : listing.path);
      setRecent(next);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* private mode */ }
      onClose();
    } catch (e) { setError(message(e)); }
    finally { setBusy(false); }
  }
  function activate(entry: PickerEntry) {
    if (opensOnActivate(mode, entry)) void load(entry.path);
    else if (isChoosable(mode, entry)) void choose([entry.path]);
  }
  function primary() {
    if (folderMode) { void choose([folderTarget]); return; }
    if (selectedFolder) { void load(selectedFolder.path); return; }
    void choose(chosen.map(e => e.path));
  }
  function click(entry: PickerEntry, index: number, event: MouseEvent) {
    setFocus(index);
    const touch = (event.nativeEvent as PointerEvent).pointerType === 'touch';
    // A phone has no double-click: a tap opens a folder and selects a file.
    if (touch && opensOnActivate(mode, entry)) { void load(entry.path); return; }
    const choosable = isChoosable(mode, entry) && (folderMode || !opensOnActivate(mode, entry));
    if (!choosable) { setSelected([entry.path]); setAnchor(null); return; }
    const toggle = touch || event.ctrlKey || event.metaKey;
    setSelected(current => nextSelection(current.filter(p => choosableOrder.includes(p)), entry.path, choosableOrder,
      {multiple, toggle, range: event.shiftKey, anchor}));
    if (!event.shiftKey) setAnchor(entry.path);
  }
  function go(delta: number) {
    const index = history.index + delta;
    if (index < 0 || index >= history.stack.length) return;
    void load(history.stack[index], {push: false}).then(failed => { if (!failed) setHistory(h => ({...h, index})); });
  }
  async function submitPath() {
    const value = typed.trim();
    if (!value) return;
    const failed = await load(value);
    // A typed file path chooses the file, as in a desktop dialog.
    if (failed?.startsWith('Not a folder') && !folderMode && isChoosable(mode, {name: lastName(value), kind: 'file'})) {
      setError(''); void choose([value]);
    }
  }
  const creating = useRef(false);
  async function createFolder() {
    // A fast double click or Enter plus click must create the folder only once.
    if (!listing || newFolder === null || creating.current) return;
    creating.current = true; setBusy(true);
    try { const path = await browserMakeFolder(listing.path, newFolder); await load(listing.path, {push: false}); setSelected([path]); }
    catch (e) { setError(message(e)); setBusy(false); }
    finally { creating.current = false; }
  }
  function onListKey(event: KeyboardEvent<HTMLDivElement>) {
    // Keys typed in the new-folder name box belong to that box, not to the file list.
    if (event.target !== event.currentTarget || !entries.length) return;
    const move = (to: number) => {
      const index = Math.max(0, Math.min(entries.length - 1, to));
      setFocus(index);
      const entry = entries[index];
      const choosable = choosableOrder.includes(entry.path);
      if (event.shiftKey && multiple && choosable) setSelected(current => nextSelection(current, entry.path, choosableOrder, {multiple, toggle: false, range: true, anchor: anchor ?? entry.path}));
      else { setSelected([entry.path]); if (choosable) setAnchor(entry.path); }
    };
    if (event.key === 'ArrowDown') { event.preventDefault(); move(focus + 1); }
    else if (event.key === 'ArrowUp' && !event.altKey) { event.preventDefault(); move(focus - 1); }
    else if (event.key === 'Home') { event.preventDefault(); move(0); }
    else if (event.key === 'End') { event.preventDefault(); move(entries.length - 1); }
    else if (event.key === 'PageDown') { event.preventDefault(); move(focus + 10); }
    else if (event.key === 'PageUp') { event.preventDefault(); move(focus - 10); }
    else if (event.key === 'Enter') { event.preventDefault(); if (chosen.length > 1) primary(); else if (entries[focus]) activate(entries[focus]); }
    else if (event.key === 'Backspace') { event.preventDefault(); if (listing?.parent) void load(listing.parent); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && multiple) { event.preventDefault(); setSelected(choosableOrder); }
    else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      // Type the first letters of a name to jump to it.
      const now = Date.now(), state = typeAhead.current;
      state.text = now - state.time > 800 ? event.key.toLowerCase() : state.text + event.key.toLowerCase();
      state.time = now;
      const index = entries.findIndex(e => e.name.toLowerCase().startsWith(state.text));
      if (index >= 0) move(index);
    }
  }
  function onDialogKey(event: KeyboardEvent<HTMLElement>) {
    if (event.key === 'Escape') { event.preventDefault(); if (editing) setEditing(false); else if (newFolder !== null) setNewFolder(null); else onClose(); }
    else if (event.altKey && event.key === 'ArrowLeft') { event.preventDefault(); go(-1); }
    else if (event.altKey && event.key === 'ArrowRight') { event.preventDefault(); go(1); }
    else if (event.altKey && event.key === 'ArrowUp') { event.preventDefault(); if (listing?.parent) void load(listing.parent); }
    else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'l') { event.preventDefault(); setTyped(listing?.path ?? ''); setEditing(true); }
  }

  const places = listing?.places ?? (listing ? [{label: 'Start folder', path: listing.root}] : []);
  const sortHeader = (key: SortKey, label: string, className = '') =>
    <button type="button" className={`fp-col ${className}`} aria-sort={sort.key === key ? (sort.ascending ? 'ascending' : 'descending') : undefined}
      onClick={() => setSort(s => ({key, ascending: s.key === key ? !s.ascending : true}))}>
      {label}{sort.key === key && <span aria-hidden="true">{sort.ascending ? ' ▲' : ' ▼'}</span>}
    </button>;
  const folders = listing?.entries.filter(e => e.kind === 'directory').length ?? 0;
  const files = (listing?.entries.length ?? 0) - folders;
  const primaryLabel = folderMode ? `Select ${folderTarget ? `“${lastName(folderTarget)}”` : 'folder'}`
    : selectedFolder ? 'Open' : multiple ? (chosen.length > 1 ? `Add ${chosen.length} runs` : 'Add') : 'Choose';

  return <div className="help-backdrop" role="presentation" onClick={onClose}>
    <section className="file-dialog" role="dialog" aria-modal="true" aria-label={title ?? TITLES[mode]} onClick={e => e.stopPropagation()} onKeyDown={onDialogKey}>
      <header className="fp-title"><h2>{title ?? TITLES[mode]}</h2><button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={18}/></button></header>
      <div className="fp-toolbar">
        <button type="button" className="fp-tool" title="Back (Alt+Left)" aria-label="Back" disabled={busy || history.index <= 0} onClick={() => go(-1)}><ArrowLeft size={16}/></button>
        <button type="button" className="fp-tool" title="Forward (Alt+Right)" aria-label="Forward" disabled={busy || history.index >= history.stack.length - 1} onClick={() => go(1)}><ArrowRight size={16}/></button>
        <button type="button" className="fp-tool" title="Up one folder (Alt+Up)" aria-label="Up one folder" disabled={busy || !listing?.parent} onClick={() => listing?.parent && void load(listing.parent)}><ArrowUp size={16}/></button>
        {editing
          ? <form className="fp-path" onSubmit={e => { e.preventDefault(); void submitPath(); }}>
              <input ref={pathInput} aria-label="Folder or file path" value={typed} spellCheck={false} autoComplete="off" onChange={e => setTyped(e.target.value)} onBlur={() => { if (!busy) setEditing(false); }}/>
            </form>
          : <nav ref={crumbs} className="fp-path fp-crumbs" aria-label="Folder path" onDoubleClick={() => { setTyped(listing?.path ?? ''); setEditing(true); }}>
              {listing && breadcrumbs(listing.path).map((crumb, i, all) => <span key={crumb.path} className="fp-crumb">
                {i > 0 && i < all.length && <span className="fp-sep" aria-hidden="true">›</span>}
                <button type="button" aria-current={i === all.length - 1 ? 'location' : undefined} onClick={() => void load(crumb.path)}>{crumb.label}</button>
              </span>)}
              <button type="button" className="fp-edit" title="Type a path (Ctrl+L)" aria-label="Type a path" onClick={() => { setTyped(listing?.path ?? ''); setEditing(true); }}><Pencil size={13}/></button>
            </nav>}
        <button type="button" className="fp-tool" title="Reload" aria-label="Reload" disabled={busy || !listing} onClick={() => listing && void load(listing.path, {push: false})}><RotateCw size={15} className={busy ? 'spin' : undefined}/></button>
        <label className="fp-search"><Search size={14}/><input aria-label="Search this folder" placeholder="Search" value={search} onChange={e => { setSearch(e.target.value); setFocus(0); }}/></label>
      </div>
      <div className="fp-body">
        <aside className="fp-places" aria-label="Places">
          <p>PLACES</p>
          {places.map(place => <button type="button" key={place.path} title={place.path} className={listing?.path === place.path ? 'fp-place-active' : ''} onClick={() => void load(place.path)}>
            {PLACE_ICONS[place.label] ?? <Folder size={15}/>}<span>{place.label}</span></button>)}
          {recent.length > 0 && <><p>RECENT</p>
            {recent.map(path => <button type="button" key={path} title={path} className={listing?.path === path ? 'fp-place-active' : ''} onClick={() => void load(path)}><Clock size={15}/><span>{lastName(path)}</span></button>)}</>}
        </aside>
        <div className="fp-main">
          <select className="fp-places-select" aria-label="Places" value="" onChange={e => { if (e.target.value) void load(e.target.value); }}>
            <option value="">Go to…</option>
            {places.map(place => <option key={place.path} value={place.path}>{place.label}</option>)}
            {recent.map(path => <option key={`r-${path}`} value={path}>Recent: {lastName(path)}</option>)}
          </select>
          <div className="fp-head" role="presentation">{sortHeader('name', 'Name', 'fp-name')}{sortHeader('type', 'Type', 'fp-type')}{sortHeader('size', 'Size', 'fp-size')}{sortHeader('modified', 'Modified', 'fp-modified')}</div>
          <div className="fp-list" ref={list} role="listbox" tabIndex={0} aria-label="Files" aria-multiselectable={multiple || undefined}
            aria-activedescendant={entries[focus] ? `fp-row-${focus}` : undefined} onKeyDown={onListKey}>
            {newFolder !== null && <form className="fp-row fp-new" onSubmit={e => { e.preventDefault(); void createFolder(); }}>
              <span className="fp-name"><FolderPlus size={17} className="fp-icon-folder"/><input autoFocus aria-label="New folder name" value={newFolder} onChange={e => setNewFolder(e.target.value)}/></span>
              <span className="fp-new-actions"><button type="submit" className="button primary small-btn" disabled={busy || !newFolder.trim()}>Create</button><button type="button" className="button secondary small-btn" onClick={() => setNewFolder(null)}>Cancel</button></span>
            </form>}
            {entries.map((entry, index) => {
              const type = entryType(entry);
              const dim = !isChoosable(mode, entry) && !opensOnActivate(mode, entry);
              return <div key={entry.path} id={`fp-row-${index}`} ref={el => { if (el) rows.current.set(index, el); else rows.current.delete(index); }}
                role="option" aria-selected={selected.includes(entry.path)} title={entry.path}
                className={`fp-row${selected.includes(entry.path) ? ' fp-selected' : ''}${index === focus ? ' fp-focus' : ''}${dim ? ' fp-dim' : ''}`}
                onClick={e => { list.current?.focus(); click(entry, index, e); }} onDoubleClick={() => activate(entry)}>
                <span className="fp-name">{ICONS[type.icon]}<span className="fp-label">{entry.name}</span>{entry.link && <Link size={12} className="fp-link" aria-label="link"/>}</span>
                <span className="fp-type">{type.label}</span>
                <span className="fp-size">{formatSize(entry.size)}</span>
                <span className="fp-modified">{formatModified(entry.modified)}</span>
              </div>;
            })}
            {listing && !entries.length && !busy && <p className="fp-empty">{search ? `Nothing in this folder matches “${search}”.` : folderMode ? 'This folder has no subfolders.' : 'No folders or matching files here.'}{!allFiles && !folderMode && listing.entries.length > 0 && <> <button type="button" className="text-button" onClick={() => setAllFiles(true)}>Show all files</button></>}</p>}
          </div>
          <div className="fp-status">
            <span>{listing ? `${folders} folder${folders === 1 ? '' : 's'}, ${files} file${files === 1 ? '' : 's'}${listing.truncated ? ` (showing ${listing.entries.length} of ${listing.total})` : ''}` : busy ? 'Loading…' : ''}{selected.length > 1 ? ` · ${chosen.length} selected` : ''}</span>
            <button type="button" className="text-button" aria-pressed={hidden} onClick={() => { const next = !hidden; setHidden(next); if (listing) void load(listing.path, {push: false, showHidden: next}); }}>
              {hidden ? <EyeOff size={13}/> : <Eye size={13}/>} {hidden ? 'Hide hidden files' : 'Show hidden files'}</button>
          </div>
        </div>
      </div>
      {error && <p className="inline-error fp-error" role="alert">{error}</p>}
      <footer className="fp-footer">
        <div className="fp-footer-left">
          {mode === 'output' && <button type="button" className="button secondary small-btn" disabled={busy || !listing || newFolder !== null} onClick={() => setNewFolder('')}><FolderPlus size={14}/> New folder</button>}
          {!folderMode && <select aria-label="File types" value={allFiles ? 'all' : 'supported'} onChange={e => setAllFiles(e.target.value === 'all')}>
            <option value="supported">{filterLabel(mode)}</option><option value="all">All files</option></select>}
          <span className="fp-selection" title={folderMode ? folderTarget : chosen.map(e => e.path).join('\n')}>
            {folderMode ? folderTarget : chosen.length ? chosen.map(e => e.name).join(', ') : multiple ? 'Select several runs with Ctrl+click or Shift+click (on a phone: tap each run)' : ''}</span>
        </div>
        <div className="fp-footer-right">
          {onSystemDialog && <button type="button" className="text-button fp-system" title="Open the file dialog of the computer that runs OpenDIA. It appears on that computer's screen, so use it only when you sit at that computer." onClick={onSystemDialog}>System dialog…</button>}
          <button type="button" className="button secondary small-btn" onClick={onClose}>Cancel</button>
          <button type="button" className="button primary small-btn" disabled={busy || !listing || (folderMode ? !folderTarget : !selectedFolder && !chosen.length)} onClick={primary}>{primaryLabel}</button>
        </div>
      </footer>
    </section>
  </div>;
}
