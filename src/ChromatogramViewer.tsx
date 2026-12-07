import {useEffect,useState} from 'react';
import RawDataExplorer from './RawDataExplorer.tsx';
import RawPeptideView from './RawPeptideView';
import type {RawInspectionRequest} from './RawDataExplorer.tsx';
import {isTauri} from '@tauri-apps/api/core';
import type {ResultData} from './results';
import {scienceInvoke} from './scienceService.ts';
import type {TraceArtifact} from './traceLink.ts';
import {open} from '@tauri-apps/plugin-dialog';
import {FolderOpen,Search} from 'lucide-react';
import TracePlot from './TracePlot.tsx';
import type {TraceResponse} from './TracePlot.tsx';

/** The standalone workspace remains available for older/unrelated saved traces. */
export default function ChromatogramViewer({workerRoot="",scienceAvailable=false,workerConnected=false,rawFiles=[],reference='',resultsReady=false,results=null,inspectionRequest=null,onConfigureInputs}:{workerRoot?:string;scienceAvailable?:boolean;workerConnected?:boolean;rawFiles?:string[];reference?:string;resultsReady?:boolean;results?:ResultData|null;inspectionRequest?:RawInspectionRequest|null;onConfigureInputs?:()=>void}){
 const [path,setPath]=useState('');const [query,setQuery]=useState('');const [result,setResult]=useState<TraceResponse|null>(null);
 const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 const [files,setFiles]=useState<TraceArtifact[]>([]);
 useEffect(()=>{
   if(isTauri()||!scienceAvailable||!workerRoot)return;
   let alive=true;
   void scienceInvoke<TraceArtifact[]>('discover_saved_traces',{outputDir:workerRoot})
     .then(value=>{if(alive){setFiles(value);setPath(current=>value.some(f=>f.path===current)?current:(value[0]?.path||''));}})
     .catch(e=>{if(alive)setError(String(e));});
   return ()=>{alive=false;};
 },[workerRoot,scienceAvailable]);
 async function choose(){try{const p=await open({multiple:false,filters:[{name:'OpenDIA saved traces',extensions:['xic','xim']}]});if(typeof p==='string'){setPath(p);setResult(null);setError('');}}catch(e){setError(String(e));}}
 async function load(){setBusy(true);setError('');try{setResult(await scienceInvoke<TraceResponse>('read_saved_traces',{path,query,limit:12}));}catch(e){setResult(null);setError(String(e));}finally{setBusy(false);}}
 return <main className="content results-content"><div className="page-head"><div><p className="eyebrow">RAW DATA WORKSPACE</p><h1>Raw Data Explorer</h1><p>Inspect MS1/MS2 spectra and measured signal before running an analysis.</p></div></div>
 {(isTauri()||workerConnected)&&<RawPeptideView rawFiles={rawFiles} reference={reference} resultsReady={isTauri()?!!results:resultsReady} results={isTauri()?results:null}/>}
 <RawDataExplorer workerConnected={workerConnected} rawFiles={rawFiles} inspectionRequest={inspectionRequest} onConfigureInputs={onConfigureInputs}/>
 <details className="work-card raw-saved-traces" data-tour="raw-saved-traces"><summary>Previously extracted chromatograms &amp; mobilograms</summary><div className="raw-saved-traces-body">
 {!isTauri()&&!scienceAvailable&&<div className="web-preview-banner" role="status">For native XIC/XIM decoding, build the Rust science bridge and use a completed localhost-worker analysis.</div>}
 <section className="work-card trace-toolbar"><label>Saved `.xic` or `.xim` file</label><div className="trace-row" data-tour="trace-file">{isTauri()?<><input value={path} onChange={e=>setPath(e.target.value)} placeholder="Absolute path to saved .xic / .xim"/><button className="button secondary" onClick={()=>void choose()}><FolderOpen size={15}/> Browse</button></>:<select aria-label="Select saved XIC/XIM artifact" value={path} disabled={!scienceAvailable||files.length===0} onChange={e=>{setPath(e.target.value);setResult(null);}}><option value="">Select trace from completed analysis…</option>{files.map(file=><option value={file.path} key={file.path}>{file.name}</option>)}</select>}</div><label>Peptide sequence, precursor ID or transition ID</label><div className="trace-row" data-tour="trace-query"><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search e.g. YVSENEHNQLAEIR" disabled={!isTauri()&&!scienceAvailable} onKeyDown={e=>{if(e.key==='Enter')void load();}}/><button className="button primary" disabled={!path||query.trim().length<2||busy||(!isTauri()&&!scienceAvailable)} onClick={()=>void load()}><Search size={15}/>{busy?'Reading…':'Read traces'}</button></div></section>
 {error&&<p className="inline-error" role="alert">{error}</p>}
 {result&&<section className="work-card" data-tour="trace-viewer"><TracePlot result={result}/></section>}
 <p className="muted small">Only matching rows are decoded. Plots use display-downsampled values; no GUI quantification or rescoring is performed.</p></div></details></main>;
}
