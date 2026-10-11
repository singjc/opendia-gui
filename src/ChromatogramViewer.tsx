import {useState} from 'react';
import {invoke, isTauri} from '@tauri-apps/api/core';
import {open} from '@tauri-apps/plugin-dialog';
import {FolderOpen,Search} from 'lucide-react';
import TracePlot from './TracePlot.tsx';
import type {TraceResponse} from './TracePlot.tsx';

/** The standalone workspace remains available for older/unrelated saved traces. */
export default function ChromatogramViewer(){
 const [path,setPath]=useState('');const [query,setQuery]=useState('');const [result,setResult]=useState<TraceResponse|null>(null);
 const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 async function choose(){try{const p=await open({multiple:false,filters:[{name:'OpenDIA saved traces',extensions:['xic','xim']}]});if(typeof p==='string'){setPath(p);setResult(null);setError('');}}catch(e){setError(String(e));}}
 async function load(){setBusy(true);setError('');try{setResult(await invoke<TraceResponse>('read_saved_traces',{path,query,limit:12}));}catch(e){setResult(null);setError(String(e));}finally{setBusy(false);}}
 return <main className="content results-content"><div className="page-head"><div><p className="eyebrow">SAVED EXTRACTION DATA</p><h1>Chromatograms &amp; mobilograms</h1><p>Inspect saved OpenDIA traces without raw-file re-extraction.</p></div></div>
 <section className="work-card trace-toolbar"><label>Saved `.xic` or `.xim` file</label><div className="trace-row" data-tour="trace-file"><input value={path} onChange={e=>setPath(e.target.value)} placeholder="Absolute path to saved .xic / .xim"/><button className="button secondary" onClick={()=>void choose()} disabled={!isTauri()}><FolderOpen size={15}/> Browse</button></div><label>Peptide sequence, precursor ID or transition ID</label><div className="trace-row" data-tour="trace-query"><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search e.g. YVSENEHNQLAEIR" onKeyDown={e=>{if(e.key==='Enter')void load();}}/><button className="button primary" disabled={!path||query.trim().length<2||busy||!isTauri()} onClick={()=>void load()}><Search size={15}/>{busy?'Reading…':'Read traces'}</button></div></section>
 {error&&<p className="inline-error" role="alert">{error}</p>}
 {result&&<section className="work-card" data-tour="trace-viewer"><TracePlot result={result}/></section>}
 <p className="muted small">Only matching rows are decoded. Plots use display-downsampled values; no GUI quantification or rescoring is performed.</p></main>;
}
