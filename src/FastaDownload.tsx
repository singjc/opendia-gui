/** Analysis input: build the protein database (FASTA) from UniProt instead of choosing a file. */
import {useEffect, useMemo, useRef, useState} from 'react';
import type {KeyboardEvent} from 'react';
import {Check, Download, FolderOpen, LoaderCircle, Search, X} from 'lucide-react';
import {
  COMMON_ORGANISMS, CONTAMINANT_COUNT, DEFAULT_FASTA_OPTIONS, cancelDownload, countProteins, defaultFolder, downloadFasta,
  fastaEstimate, fastaRequest, formatCount, matchCommon, organismFromTaxon, progressPercent, progressText, searchTaxonomy,
  toggleOrganism, taxonDetail, typedTaxonId, type FastaCounts, type FastaProgress, type FastaResult, type Organism,
} from './fastaDownload.ts';

const PREFS_KEY = 'opendia-fasta-download-v1';
const QUICK_PICKS = [9606, 10090, 559292, 83333];

type Options = typeof DEFAULT_FASTA_OPTIONS;
type Prefs = {organisms:Organism[]; options:Options; folder:string};

function loadPrefs():Prefs {
  try {
    const value = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null') as Partial<Prefs> | null;
    if (value && Array.isArray(value.organisms) && value.options && typeof value.folder === 'string') {
      const organisms = value.organisms.filter(o => Number.isInteger(o?.taxonId) && typeof o?.name === 'string').slice(0, 20);
      return {organisms, options:{...DEFAULT_FASTA_OPTIONS, ...value.options}, folder:value.folder};
    }
  } catch { /* first use */ }
  return {organisms:[], options:DEFAULT_FASTA_OPTIONS, folder:''};
}

const OPTION_TEXT: {key:keyof Options; title:string; detail:string}[] = [
  {key:'reviewedOnly', title:'Reviewed proteins only', detail:'Swiss-Prot: curated, one canonical sequence per protein. Turn off to add unreviewed entries (much larger).'},
  {key:'isoforms', title:'Include isoforms', detail:'Alternative sequences (splice variants) of reviewed proteins.'},
  {key:'contaminants', title:'Add common contaminants', detail:`${CONTAMINANT_COUNT} common lab contaminants, such as keratins, trypsin and albumin. Marked Cont_ in the results.`},
  {key:'irt', title:'Add iRT peptides', detail:'Biognosys retention time standards, for runs spiked with them.'},
];

type MenuItem = {organism:Organism; detail:string};

export function FastaDownloadPanel({disabled, available, unavailableReason, chooseFolder, onDownloaded}:{
  disabled:boolean; available:boolean; unavailableReason?:string;
  chooseFolder:()=>Promise<string|null>; onDownloaded:(result:FastaResult)=>void;
}) {
  const initial = useMemo(loadPrefs, []);
  const [selected, setSelected] = useState<Organism[]>(initial.organisms);
  const [options, setOptions] = useState<Options>(initial.options);
  const [folder, setFolder] = useState(initial.folder);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<Organism[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [counts, setCounts] = useState<FastaCounts|null>(null);
  const [counting, setCounting] = useState(false);
  const [countError, setCountError] = useState('');
  const [progress, setProgress] = useState<FastaProgress|null>(null);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const picker = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const blocked = disabled || !available;

  useEffect(() => {
    localStorage.setItem(PREFS_KEY, JSON.stringify({organisms:selected, options, folder}));
  }, [selected, options, folder]);

  useEffect(() => {
    if (folder || !available) return;
    defaultFolder().then(setFolder).catch(() => {});
  }, [folder, available]);

  // Close the list when clicking elsewhere.
  useEffect(() => {
    if (!open) return;
    const close = (event:MouseEvent) => { if (!picker.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  // Search UniProt as the user types (names need 2 letters, IDs any digit).
  useEffect(() => {
    const text = query.trim();
    setSearchError('');
    if (!available || (text.length < 2 && typedTaxonId(text) === null)) { setRemote([]); setSearching(false); return; }
    let current = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      searchTaxonomy(text)
        .then(taxa => { if (current) setRemote(taxa.map(organismFromTaxon)); })
        .catch((e:Error) => { if (current) { setRemote([]); setSearchError(e.message); } })
        .finally(() => { if (current) setSearching(false); });
    }, 300);
    return () => { current = false; window.clearTimeout(timer); };
  }, [query, available]);

  // How many proteins the selection gives, before downloading.
  const countKey = `${selected.map(o => o.taxonId).join(',')}|${options.reviewedOnly}|${options.isoforms}`;
  useEffect(() => {
    setCountError('');
    if (!available || !selected.length) { setCounts(null); setCounting(false); return; }
    let current = true;
    setCounting(true);
    const timer = window.setTimeout(() => {
      countProteins(fastaRequest(selected, options))
        .then(result => { if (current) setCounts(result); })
        .catch((e:Error) => { if (current) { setCounts(null); setCountError(e.message); } })
        .finally(() => { if (current) setCounting(false); });
    }, 450);
    return () => { current = false; window.clearTimeout(timer); };
  }, [countKey, available]);

  const proteinsOf = (taxonId:number) => counts?.organisms.find(o => o.taxonId === taxonId)?.proteins;
  const isSelected = (taxonId:number) => selected.some(o => o.taxonId === taxonId);

  const common = matchCommon(query);
  const commonIds = new Set(common.map(o => o.taxonId));
  const more = remote.filter(o => !commonIds.has(o.taxonId));
  const items:MenuItem[] = [
    ...common.map(o => ({organism:o, detail:`${o.scientific ?? ''} · ID ${o.taxonId}`})),
    ...more.map(o => ({organism:o, detail:taxonDetail(o)})),
  ];
  const typedId = typedTaxonId(query);

  function choose(organism:Organism, fromMenu = true) {
    setSelected(previous => toggleOrganism(previous, organism));
    setQuery('');
    setActive(0);
    if (fromMenu) input.current?.focus();
  }

  function onKey(event:KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') { event.preventDefault(); setOpen(true); setActive(i => Math.min(i + 1, Math.max(items.length - 1, 0))); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(i => Math.max(i - 1, 0)); }
    else if (event.key === 'Enter') { event.preventDefault(); const item = items[active]; if (open && item) choose(item.organism); else setOpen(true); }
    else if (event.key === 'Escape') setOpen(false);
    else if (event.key === 'Backspace' && !query && selected.length) setSelected(previous => previous.slice(0, -1));
  }

  async function changeFolder() {
    try { const chosen = await chooseFolder(); if (chosen) setFolder(chosen); }
    catch (e) { setError((e as Error).message); }
  }

  async function start() {
    setError('');
    setProgress(null);
    setDownloading(true);
    try {
      const result = await downloadFasta(fastaRequest(selected, options), folder, setProgress);
      onDownloaded(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setDownloading(false);
      setProgress(null);
    }
  }

  const percent = progressPercent(progress);
  const estimate = fastaEstimate(counts, options);
  const emptyRemote = query.trim().length >= 2 && !searching && !searchError && !more.length && !common.length;

  return <div className="fasta-download" aria-label="Download a protein database from UniProt">
    {!available && <p className="fasta-unavailable">{unavailableReason || 'Downloading from UniProt is not available.'}</p>}

    <div className="fasta-label-row"><label htmlFor="organism-search">Organisms</label><small>One or more · species name or taxonomy ID</small></div>
    <div ref={picker} className={`organism-picker${open ? ' open' : ''}${blocked ? ' disabled' : ''}`}>
      <div className="organism-input" onMouseDown={event => { if (event.target === event.currentTarget) { event.preventDefault(); input.current?.focus(); setOpen(true); } }}>
        {selected.map(o => {
          const proteins = proteinsOf(o.taxonId);
          return <span key={o.taxonId} className="organism-chip" title={`${o.scientific ?? o.name} · taxonomy ID ${o.taxonId}`}>
            <strong>{o.name}</strong>
            <small>{proteins !== undefined ? `${formatCount(proteins)} proteins` : counting ? '…' : `ID ${o.taxonId}`}</small>
            <button type="button" aria-label={`Remove ${o.name}`} disabled={downloading} onClick={() => setSelected(previous => previous.filter(x => x.taxonId !== o.taxonId))}><X size={12}/></button>
          </span>;
        })}
        <input id="organism-search" ref={input} role="combobox" aria-expanded={open} aria-controls="organism-options" aria-autocomplete="list"
          aria-activedescendant={open && items[active] ? `organism-option-${items[active].organism.taxonId}` : undefined}
          value={query} disabled={blocked || downloading} autoComplete="off" spellCheck={false}
          placeholder={selected.length ? 'Add another organism…' : 'Search, e.g. human, yeast or 9606'}
          onChange={event => { setQuery(event.target.value); setOpen(true); setActive(0); }}
          onFocus={() => setOpen(true)} onKeyDown={onKey}/>
        <span className="organism-input-icon">{searching ? <LoaderCircle size={15} className="spin"/> : <Search size={15}/>}</span>
      </div>
      {open && !blocked && <ul id="organism-options" role="listbox" aria-multiselectable="true" className="organism-menu">
        {common.length > 0 && <li role="presentation" className="organism-menu-heading">Common organisms</li>}
        {items.flatMap((item, index) => {
          const heading = index === common.length && more.length > 0;
          const option = <li key={item.organism.taxonId} id={`organism-option-${item.organism.taxonId}`} role="option" aria-selected={isSelected(item.organism.taxonId)}
              className={`organism-option${index === active ? ' active' : ''}${isSelected(item.organism.taxonId) ? ' selected' : ''}`}
              onMouseEnter={() => setActive(index)} onMouseDown={event => { event.preventDefault(); choose(item.organism); }}>
              <span className="organism-check">{isSelected(item.organism.taxonId) && <Check size={13}/>}</span>
              <span className="organism-option-text"><strong>{item.organism.name}</strong><small>{item.detail}</small></span>
            </li>;
          return heading ? [<li key="more" role="presentation" className="organism-menu-heading">From UniProt</li>, option] : [option];
        })}
        {searching && !more.length && <li role="presentation" className="organism-menu-note">{typedId ? `Looking up taxonomy ID ${typedId}…` : 'Searching UniProt…'}</li>}
        {searchError && <li role="presentation" className="organism-menu-note error-text">{searchError}</li>}
        {emptyRemote && <li role="presentation" className="organism-menu-note">{typedId ? `UniProt has no organism with taxonomy ID ${typedId}.` : `No organism matches “${query.trim()}”.`}</li>}
      </ul>}
    </div>
    {!selected.length && !blocked && <div className="quick-picks"><span>Popular:</span>
      {QUICK_PICKS.map(id => COMMON_ORGANISMS.find(o => o.taxonId === id)!).map(o =>
        <button key={o.taxonId} type="button" className="quick-pick" onClick={() => choose(o, false)}>{o.name}</button>)}
    </div>}

    <div className="fasta-options" role="group" aria-label="What to include">
      {OPTION_TEXT.map(({key, title, detail}) =>
        <label key={key} className={`fasta-option${options[key] ? ' on' : ''}`}>
          <input type="checkbox" checked={options[key]} disabled={blocked || downloading} onChange={event => setOptions(o => ({...o, [key]:event.target.checked}))}/>
          <span><strong>{title}</strong><small>{detail}</small></span>
        </label>)}
    </div>

    <div className="fasta-save-row">
      <span className="fasta-save-label">Save in</span>
      <code title={folder}>{folder || '…'}</code>
      <button type="button" className="button secondary small-btn" disabled={blocked || downloading} onClick={() => void changeFolder()}><FolderOpen size={14}/> Change…</button>
    </div>

    <div className="fasta-footer">
      {downloading ? <div className="fasta-progress" role="status" aria-live="polite">
        <div className="fasta-progress-text"><LoaderCircle size={15} className="spin"/><span>{progressText(progress)}</span></div>
        <progress max={100} value={percent ?? undefined} aria-label="FASTA download progress"/>
      </div> : <div className="fasta-estimate" aria-live="polite">
        {selected.length === 0 ? <span className="muted">Choose at least one organism.</span>
          : counting ? <span className="muted">Counting proteins…</span>
          : countError ? <span className="error-text">{countError}</span>
          : estimate ? <><strong>{estimate}</strong>{counts?.release && <span> · UniProt release {counts.release}</span>}</> : null}
      </div>}
      {downloading
        ? <button type="button" className="button cancel small-btn" onClick={() => void cancelDownload()}><X size={14}/> Cancel</button>
        : <button type="button" className="button primary icon-and-text" disabled={blocked || !selected.length || !folder} onClick={() => void start()}><Download size={16}/> Download FASTA</button>}
    </div>
    {error && <p className="fasta-error" role="alert">{error}</p>}
  </div>;
}
