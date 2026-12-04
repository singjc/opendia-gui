import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, DragEvent } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  Activity, ArrowRight, BookOpen, Bot, CheckCircle2, ChevronDown, CircleHelp,
  ClipboardCopy, FileArchive, FilePlus2, Folder, FolderOpen, History,
  Library, LoaderCircle, Play, Plus, Settings2, Square, Terminal,
  Trash2, TriangleAlert, X, ChartNoAxesCombined, Save, Search, FileText, Maximize2, Minimize2
} from 'lucide-react';
import { buildArgs, formatCommand, splitArgs, validateAdvanced, migrateConfig, referenceFlag, DEFAULT_CONFIG, type AnalysisConfig } from './command.ts';
import { detectFormat } from './formats.ts';
import { parseHelp, filterHelp, helpDefaultArgument, type HelpSection } from './help.ts';
import WorkerPathPicker from './WorkerPathPicker.tsx';
import {filterLogLines, progressPercent, type LogKind} from './logs.ts';
import ResultsExplorer from './ResultsExplorer.tsx';
import ChromatogramViewer from './ChromatogramViewer.tsx';
import AssistantWorkspace from './AssistantWorkspace.tsx';
import GuidedTour from './GuidedTour.tsx';
import {fullTour, tourFor} from './guidedTour.ts';
import opendiaLogo from './assets/opendia-logo.svg';
import type {ResultData} from './results.ts';
import {connectWorker, startWorkerJob, pollWorkerJob, cancelWorkerJob, isWorkerOrigin, uploadWorkerFile, uploadWorkerDirectory, collectDroppedBrukerDirectory, browserRunBlocker, listWorkerHistory, forgetWorkerHistory, deleteWorkerHistoryFiles, readWorkerHistoryLog} from './webAnalysis.ts';
import type {BrukerMember, PersistedWorkerJob} from './webAnalysis.ts';
import { platformCapabilities } from './browserPreview.ts';
import {browserHelp,browserManifest,browserSelectResults,browserNativeDialog,browserValidateSavedInputs} from './webControl.ts';

type Workspace = 'Analysis' | 'Libraries' | 'Results' | 'Chromatograms' | 'Assistant' | 'History';
type JobStatus = 'idle' | 'preparing' | 'running' | 'cancelled' | 'completed' | 'failed';
type JobEvent = { jobId: string; status: string; message: string };
type RecentJob = { id: string; status: string; date: string; outputDir: string };

const NAV: {label:Workspace; icon: typeof Play; description:string}[] = [
  { label: 'Analysis', icon: Play, description: 'New DIA analysis' },
  { label: 'Libraries', icon: Library, description: 'Predicted libraries' },
  { label: 'Results', icon: ChartNoAxesCombined, description: 'Explore identifications' },
  { label: 'Chromatograms', icon: Activity, description: 'Raw-data exploration' },
  { label: 'Assistant', icon: Bot, description: 'Optional scientific assistant' },
  { label: 'History', icon: History, description: 'Saved local runs' },
];

const DEFAULT: AnalysisConfig = DEFAULT_CONFIG;

const isDesktop = isTauri();
const capabilities = platformCapabilities(isDesktop);
const DRAFT_KEY = 'opendia-gui-analysis-draft-v1';
// Worker upload staging is deleted on shutdown; do not save those transient paths.
function durableConfig(config:AnalysisConfig):AnalysisConfig {
  return {...config,
    rawFiles:config.rawFiles.filter(path=>!path.includes('/.browser-uploads/')),
    reference:config.reference.includes('/.browser-uploads/')?'':config.reference};
}


function initialConfig(): AnalysisConfig {
  // Browser preferences are local-only; staged upload paths do not survive worker shutdown.
  try {
    const stored = migrateConfig(JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}') as Record<string, unknown>);
    return {...stored, executable: stored.executable || localStorage.getItem('opendia-gui-executable') || ''};
  } catch { return {...DEFAULT, executable: localStorage.getItem('opendia-gui-executable') || ''}; }
}


function Chip({children, kind='neutral'}: {children:ReactNode;kind?:'neutral'|'warning'|'success'}) {
  return <span className={`chip chip-${kind}`}>{children}</span>;
}

function Field({label, hint, children}: {label:string; hint?:string;children:ReactNode}) {
  return <div className="field"><div className="field-label"><label>{label}</label>{hint && <small>{hint}</small>}</div>{children}</div>;
}

function StatusSymbol({status}: {status:JobStatus}) {
  if (status === 'running' || status === 'preparing') return <LoaderCircle className="spin" size={17} />;
  if (status === 'completed') return <CheckCircle2 size={17} />;
  if (status === 'failed') return <TriangleAlert size={17} />;
  return <Activity size={17} />;
}

function ComingSoon({page}: {page:Workspace}) {
  const meta: Record<string,{icon: typeof Library;title:string;body:string;points:string[]}> = {
    Libraries: { icon:Library, title:'Predicted library workspace', body:'Create and inspect reusable libraries using OpenMS and PeptDeep. This workspace will use the native library prediction API, not a new scientific prediction implementation.', points:['FASTA digestion and modification settings', 'Model configuration and cache management', 'Prediction and PQP export'] },
    Chromatograms: { icon:Activity, title:'Chromatogram viewer', body:'View saved XICs and, later, extract targeted traces from raw spectra using an OpenMS-backed data service.', points:['MS1/MS2 overlays', 'Peak boundaries and scored apex', 'Ion mobility traces'] },
  };
  const entry = meta[page];
  const Icon = entry.icon;
  return <section className="coming-soon"><div className="coming-icon"><Icon size={28}/></div><Chip>Planned workspace</Chip><h2>{entry.title}</h2><p>{entry.body}</p><div className="planned-features">{entry.points.map(p=><div key={p}><CheckCircle2 size={15}/>{p}</div>)}</div><p className="muted small">The analysis launcher is implemented in this first milestone; these views do not yet read scientific data.</p></section>;
}

function NumberSetting({label, value, onChange, placeholder, min, max, step}: {
  label: string; value: number | null; onChange: (value: number | null) => void;
  placeholder: string; min?: number; max?: number; step?: number;
}) {
  return <Field label={label}><input type="number" value={value ?? ''} min={min} max={max} step={step ?? 'any'}
    placeholder={placeholder} onChange={e => onChange(e.target.value === '' ? null : Number(e.target.value))}/></Field>;
}

function HelpBrowser({executable, onClose, onInsert}: {executable: string; onClose: () => void; onInsert:(argument:string)=>void}) {
  const [sections, setSections] = useState<HelpSection[]>([]);
  const [query, setQuery] = useState('');
  const [heading, setHeading] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function fetchHelp(full: boolean) {
    setBusy(true); setError('');
    try {
      const text = isDesktop ? await invoke<string>('get_opendia_help', {executable, detailed: full}) : await browserHelp(full);
      const parsed = parseHelp(text);
      if (!parsed.length) throw new Error('No options found in OpenDIA help.');
      setSections(parsed); setHeading('');
    } catch(e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  useEffect(()=>{void fetchHelp(false);},[executable]);
  const matches = useMemo(() => filterHelp(sections, query, heading), [sections, query, heading]);
  return <div className="help-backdrop" role="presentation" onClick={onClose}>
    <section className="help-dialog" role="dialog" aria-modal="true" aria-label="OpenDIA parameter help" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape')onClose();}}>
      <div className="help-header"><div><h2>OpenDIA parameter help</h2><p>Read live options from your selected executable, including new sections.</p></div>
        <button type="button" className="icon-button" aria-label="Close help" onClick={onClose}><X size={20}/></button></div>
      <div className="help-actions">
        <button type="button" className="button secondary" disabled={busy} onClick={()=>void fetchHelp(false)}>Standard help</button>
        <button type="button" className="button secondary" disabled={busy} onClick={()=>void fetchHelp(true)}>All options (--helphelp)</button>
        {busy && <LoaderCircle className="spin" size={17}/>}
        <span className="muted small">{sections.reduce((n,s)=>n+s.options.length,0)} options loaded</span>
      </div>
      <div className="help-filters"><label className="help-search"><Search size={16}/><input autoFocus placeholder="Search option names, descriptions, defaults…" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <select aria-label="Filter parameter section" value={heading} onChange={e=>setHeading(e.target.value)}><option value="">All sections</option>{sections.map((s,i)=><option value={s.title} key={`${s.title}-${i}`}>{s.title}</option>)}</select></div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {sections.length === 0 && !busy && <p className="muted">Loading standard help from OpenDIA…</p>}
      <div className="help-results">{matches.map((s,i)=><details key={`${s.title}-${i}`} open={!!query || !!heading || i === 0}>
        <summary>{s.title} <span>{s.options.length}</span></summary>
        <div>{s.options.map((o,j)=><div className="help-option" key={`${o.flag}-${j}`}><code>{o.flag}</code><p>{o.text}</p>{helpDefaultArgument(o)&&<button type="button" className="button secondary small-btn" onClick={()=>onInsert(helpDefaultArgument(o)!)}>Insert default</button>}</div>)}</div>
      </details>)}</div>
    </section>
  </div>;
}

export default function App() {
  // Start in Analysis in both Tauri and localhost browser; explicit Results/History actions still navigate normally.
  const [workspace,setWorkspace] = useState<Workspace>('Analysis');
  // Explicit Analysis-to-Raw Data navigation; never duplicate the file chooser.
  const [rawInspection,setRawInspection] = useState<{path:string;nonce:number}|null>(null);
  const [tourMode,setTourMode] = useState<'tab'|'all'|null>(null);
  const [tourTab,setTourTab] = useState<Workspace>('Analysis');
  const tourSteps = useMemo(()=>tourMode==='all'?fullTour():tourFor(tourTab),[tourMode,tourTab]);
  const [config,setConfig] = useState<AnalysisConfig>(initialConfig);
  const [status,setStatus] = useState<JobStatus>('idle');
  const [jobId,setJobId] = useState<string|null>(null);
  const [logs,setLogs] = useState<string[]>([]);
  const clearedLogJob=useRef<{id:string|null;at:number}|null>(null);
  const lastWorkerLogCount=useRef(0);
  const publishedCompletedWorkerJob=useRef<string|null>(null);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [recent,setRecent] = useState<RecentJob[]>([]);
  const [workerHistory,setWorkerHistory] = useState<PersistedWorkerJob[]>([]);
  const [historicalLog,setHistoricalLog] = useState<{id:string;text:string}|null>(null);
  const [historyBusy,setHistoryBusy] = useState(false);
  const [deleteCandidate,setDeleteCandidate] = useState<PersistedWorkerJob|null>(null);
  const [deleteConfirmation,setDeleteConfirmation] = useState('');
  const [deleteError,setDeleteError] = useState('');
  const [historyFeedback,setHistoryFeedback] = useState('');
  const deleteDialogRef=useRef<HTMLElement|null>(null);
  const deleteTriggerRef=useRef<HTMLButtonElement|null>(null);
  const jobOutputs = useRef(new Map<string,string>());
  const [completedOutput,setCompletedOutput] = useState<{jobId:string; outputDir:string}|null>(()=>{
    try {return isDesktop ? JSON.parse(localStorage.getItem('opendia-gui-latest-output-v1')||'null') : null;} catch {return null;}
  });
  const [showAdvanced,setShowAdvanced] = useState(false);
  const [showPreview,setShowPreview] = useState(false);
  const [showCommon,setShowCommon] = useState(false);
  const [showHelp,setShowHelp] = useState(false);
  const [logPath,setLogPath] = useState('');
  const [logQuery,setLogQuery] = useState('');
  const [logKind,setLogKind] = useState<LogKind>('all');
  const [showProgress,setShowProgress] = useState(false);
  const [latestProgress,setLatestProgress] = useState<number|null>(null);
  const [logDetached,setLogDetached] = useState(false);
  // Keep loaded results when switching workspaces.
  const [resultData,setResultData] = useState<ResultData|null>(null);
  const [resultFileName,setResultFileName] = useState('');
  const [resultSelectionNonce,setResultSelectionNonce] = useState(0);
  const [bundledExecutable,setBundledExecutable] = useState('');
  const workerToken = ''; // Automatic HttpOnly cookie from same-origin local worker.
  const [workerConnected,setWorkerConnected] = useState(false);
  const [workerInfo,setWorkerInfo] = useState<{engine:string;dataRoot:string;outputRoot:string;scienceAvailable?:boolean}|null>(null);
  const [workerPicker,setWorkerPicker] = useState<'raw'|'reference'|'output'|null>(null);
  const browserProfilePicker=useRef<HTMLInputElement>(null);
  const manifestPicker = useRef<HTMLInputElement>(null);
  const [uploading,setUploading] = useState<{name:string;percent:number}|null>(null);
  const onWorkerOrigin=!isDesktop && isWorkerOrigin(window.location.hostname,window.location.protocol);

  const set = <K extends keyof AnalysisConfig>(field:K, value:AnalysisConfig[K])=>setConfig(prev=>({...prev,[field]:value}));
  const running = status === 'running' || status === 'preparing';
  function inspectSelectedRaw(path:string){
    setRawInspection(previous=>({path,nonce:(previous?.nonce??0)+1}));
    setWorkspace('Chromatograms');
  }
  const preview = useMemo(()=>{
    try {
      if (!isDesktop) {
        // Validate browser flags before a run even when file selection is incomplete.
        const advancedTokens = splitArgs(config.extraArgs);
        validateAdvanced(advancedTokens);
        if (config.extraArgs.length > 4096) throw new Error('Advanced arguments exceed the 4096-character worker limit.');
        if (advancedTokens.length > 128) throw new Error('Advanced arguments exceed the 128-token worker limit.');
        if (!workerConnected || !workerInfo) return {text:'Connect the local worker to preview the OpenDIA command.',error:''};
        if (!config.rawFiles.length || !config.reference.trim()) return {text:'Select DIA data and a reference to preview the command.',error:''};
        const workerConfig = {...config, executable:workerInfo.engine, outputDir:`${config.outputDir.trim()?((/^(?:\/|[A-Za-z]:[\\/])/.test(config.outputDir)?config.outputDir:workerInfo.outputRoot+'/'+config.outputDir)):workerInfo.outputRoot}/<job-id>`};
        const args = buildArgs(workerConfig);
        if (args.length > 192) throw new Error('Command exceeds the 192-token worker limit.');
        return {text:`Preview only — the worker assigns a unique job output directory.\n${formatCommand(workerConfig.executable,args)}`,error:''};
      }
      return {text:formatCommand(config.executable,buildArgs(config)),error:''};
    } catch(e) {return {text:'',error:(e as Error).message};}
  },[config,workerConnected,workerInfo]);
  const runBlocker = isDesktop ? (preview.error || null) : browserRunBlocker({
    connected:workerConnected && !!workerInfo, uploading:!!uploading,
    rawFiles:config.rawFiles, reference:config.reference, outputDir:config.outputDir, previewError:preview.error,
  });

  useEffect(() => {
    if (!isDesktop) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listen<JobEvent>('opendia-job-event', event => {
      const item = event.payload;
      if (item.status === 'log_location') { setLogPath(item.message);
      } else if (item.status === 'log') {
        const percent = progressPercent(item.message);
        if (percent !== null) setLatestProgress(percent);
        setLogs(prev=>[...prev.slice(-1499), item.message]);
      } else {
        if (['preparing','running','completed','failed','cancelled'].includes(item.status)) setStatus(item.status as JobStatus);
        setLogs(prev=>[...prev.slice(-1499), `[${item.status}] ${item.message}`]);
        if (item.status === 'failed') setError(item.message);
        if (item.status === 'completed') {
          const outputDir = jobOutputs.current.get(item.jobId);
          if (outputDir) setCompletedOutput({jobId:item.jobId,outputDir});
        }
        if (['completed','failed','cancelled'].includes(item.status)) {
          setRecent(prev => prev.map(j=>j.id===item.jobId ? {...j,status:item.status}:j));
        }
      }
    }).then(fn=>{if(disposed) fn(); else unlisten = fn;}).catch(e=>setError(String(e)));
    return ()=>{disposed=true;unlisten?.();};
  },[]);

  // Poll only after the same-origin local worker has authenticated the browser.
  useEffect(()=>{
    if(isDesktop || !workerConnected || !jobId) return;
    let active=true;
    async function update(){
      try{
        const job=await pollWorkerJob(workerToken);
        if(!active || !job || job.id!==jobId) return;
        setStatus(job.status);
        lastWorkerLogCount.current=job.logCount;
        const cleared=clearedLogJob.current?.id===job.id?clearedLogJob.current:null;
        setLogs(cleared?job.logs.slice(Math.max(0,cleared.at-(job.logCount-job.logs.length))):job.logs);
        const progress=job.logs.map(progressPercent).filter((n):n is number=>n!==null).at(-1);
        if(progress!==undefined)setLatestProgress(progress);
        if(job.status==='failed')setError(`OpenDIA exited with code ${job.exitCode}; see worker logs.`);
        // Publish a completed run once; polling must not overwrite an older run chosen in History.
        if(job.status==='completed' && publishedCompletedWorkerJob.current!==job.id){
          publishedCompletedWorkerJob.current=job.id;
          setCompletedOutput({jobId:job.id,outputDir:job.outputDir});
        }
        if(['completed','failed','cancelled'].includes(job.status)){
          setRecent(prev=>prev.map(item=>item.id===job.id?{...item,status:job.status,outputDir:job.outputDir}:item));
        }
      }catch(error){if(active){setWorkerConnected(false);setError(`Worker connection lost: ${String(error)}`);}}
    }
    void update();
    const timer=window.setInterval(()=>void update(),1200);
    return ()=>{active=false;window.clearInterval(timer);};
  },[jobId,workerConnected,workerToken]);

  // Opening the worker-served React app establishes the session automatically.
  // A standalone Vite preview remains read-only: it cannot launch a native process.
  useEffect(()=>{
    if(isDesktop || !onWorkerOrigin)return;
    let active=true;
    void connectWorker().then(async info=>{
      if(!active)return;
      setWorkerInfo(info);setWorkerConnected(true);setError('');
      // Reattach after a browser reload: native job state lives in the worker.
      try{
        const job=await pollWorkerJob('');
        if(!active||!job)return;
        setJobId(job.id);setStatus(job.status);
        lastWorkerLogCount.current=job.logCount;
        const cleared=clearedLogJob.current?.id===job.id?clearedLogJob.current:null;
        setLogs(cleared?job.logs.slice(Math.max(0,cleared.at-(job.logCount-job.logs.length))):job.logs);
        if(job.status==='completed'){publishedCompletedWorkerJob.current=job.id;setCompletedOutput({jobId:job.id,outputDir:job.outputDir});}
      }catch{/* Empty worker history is normal. */}
      setWorkspace(current=>current==='Results'?'Analysis':current);
    }).catch(()=>{if(active){setWorkerInfo(null);setWorkerConnected(false);}});
    return ()=>{active=false;};
  },[onWorkerOrigin]);
  async function uploadChosenFiles(kind:'raw'|'reference', files:FileList|null){
    if(!files?.length||!workerConnected||uploading||running)return;
    const selected=[...files];
    try{
      for(const file of selected){
        setUploading({name:file.name,percent:0});
        const path=await uploadWorkerFile(workerToken,file,kind,fraction=>setUploading({name:file.name,percent:Math.round(fraction*100)}));
        if(kind==='raw')setConfig(prev=>({...prev,rawFiles:[...new Set([...prev.rawFiles,path])]}));
        else set('reference',path);
      }
      setNotice(kind==='raw'
        ? `${selected.length} DIA input file(s) added to Raw data and copied to the worker.`
        : 'Reference library/database uploaded to the worker. Add raw DIA data separately before running.');
      setError('');
    }catch(error){setError(`Input upload failed: ${String(error)}`);}
    finally{setUploading(null);}
  }
  async function uploadChosenDirectory(files:FileList|BrukerMember[]|null){
    if(!files?.length||!workerConnected||uploading||running)return;
    try{
      setUploading({name:'Bruker .d folder',percent:0});
      const path=await uploadWorkerDirectory(workerToken,[...files],fraction=>setUploading({name:'Bruker .d folder',percent:Math.round(fraction*100)}));
      setConfig(prev=>({...prev,rawFiles:[...new Set([...prev.rawFiles,path])]}));
      setNotice('Bruker .d directory copied to the local worker. The entire directory was selected for analysis.');
      setError('');
    }catch(error){setError(`Directory upload failed: ${String(error)}`);}
    finally{setUploading(null);}
  }
  async function dropRawData(event:DragEvent<HTMLDivElement>){
    event.preventDefault();
    if(isDesktop||!workerConnected||uploading||running)return;
    const entries=Array.from(event.dataTransfer.items).map(item=>
      (item as DataTransferItem & {webkitGetAsEntry?:()=>unknown}).webkitGetAsEntry?.()
    ).filter(Boolean) as Parameters<typeof collectDroppedBrukerDirectory>[0][];
    const directories=entries.filter(entry=>entry.isDirectory);
    if(directories.length){
      try{
        if(directories.length!==1||entries.length!==1)
          throw new Error('Drop one complete .d directory at a time.');
        await uploadChosenDirectory(await collectDroppedBrukerDirectory(directories[0]));
      }catch(error){setError(`Directory upload failed: ${String(error)}`);}
    }else{
      await uploadChosenFiles('raw',event.dataTransfer.files);
    }
  }
  async function selectWithNativeDialog(kind:'raw'|'rawFolder'|'reference'|'output'){
    if(!workerConnected || running || uploading)return;
    try{
      const paths=await browserNativeDialog(kind);
      if(!paths.length)return; // Native picker cancelled; leave form unchanged.
      if(kind==='raw'||kind==='rawFolder')
        setConfig(previous=>({...previous,rawFiles:[...new Set([...previous.rawFiles,...paths])]}));
      else if(kind==='reference')set('reference',paths[0]);
      else set('outputDir',paths[0]);
      setNotice(`Selected ${paths.length} existing ${kind==='output'?'output folder':kind==='reference'?'reference file':'DIA input(s)'} using the OS dialog; no data copied.`);
      setError('');
    }catch(e){
      // Native OS dialogs can be unavailable on headless machines or Linux without
      // a dialog helper. Preserve the existing safe worker directory browser.
      const reason=(e instanceof Error?e.message:String(e)).replace(/^Error:\s*/,'').replace(/\.+$/,'');
      setError(`OS file picker: ${reason}. You can use the existing folder browser instead.`);
      setWorkerPicker(kind==='output'?'output':kind==='reference'?'reference':'raw');
    }
  }
  function chooseExistingWorkerPath(path:string){
    if(workerPicker==='raw')set('rawFiles',[...new Set([...config.rawFiles,path])]);
    if(workerPicker==='reference')set('reference',path);
    if(workerPicker==='output')set('outputDir',path);
    setError('');
    setNotice('Using an existing local path without copying data.');
  }
  async function showHistoryResults(item:RecentJob){
    try{
      if(isDesktop)setCompletedOutput({jobId:item.id,outputDir:item.outputDir});
      else {
        // The native science bridge is scoped to the worker's selected job.
        // Selecting only React state would leave science reading the previous job.
        const selected=await browserSelectResults(item.outputDir);
        setJobId(selected.job.id);setStatus('completed');
        publishedCompletedWorkerJob.current=selected.job.id;
        setCompletedOutput({jobId:selected.job.id,outputDir:selected.job.outputDir});
      }
      setResultSelectionNonce(value=>value+1);setWorkspace('Results');setError('');
    }catch(e){setError(`Unable to open historical Results: ${String(e)}`);}
  }

  // Worker-side history survives browser reloads; polling this tab never restarts a job.
  useEffect(()=>{
    if(isDesktop||!workerConnected||workspace!=='History')return;
    let active=true;
    const refresh=async()=>{
      try{const jobs=await listWorkerHistory();if(active)setWorkerHistory(jobs);}
      catch(error){if(active)setError(`History could not be loaded: ${String(error)}`);}
    };
    void refresh();
    const interval=window.setInterval(()=>void refresh(),5000);
    return ()=>{active=false;window.clearInterval(interval);};
  },[workspace,workerConnected]);
  async function removeHistoryEntry(id:string){
    if(!window.confirm('Remove this entry from History? OpenDIA output files and logs will be preserved.'))return;
    setHistoryBusy(true);
    try{
      await forgetWorkerHistory(id);
      setWorkerHistory(await listWorkerHistory());
      if(historicalLog?.id===id)setHistoricalLog(null);
      setNotice('History entry removed. Output files and logs were not deleted.');
      setHistoryFeedback('History entry removed; its output files and logs are still on disk.');setError('');
    }catch(e){setError(`Could not remove history entry: ${String(e)}`);setHistoryFeedback(`Unable to remove History entry: ${String(e)}`);}
    finally{setHistoryBusy(false);}
  }
  async function permanentlyDeleteHistoryRun(){
    const item=deleteCandidate;
    if(!item||deleteConfirmation!=='DELETE'||historyBusy)return;
    setHistoryBusy(true);setDeleteError('');
    try{
      await deleteWorkerHistoryFiles(item.id,'DELETE');
      setWorkerHistory(await listWorkerHistory());
      if(historicalLog?.id===item.id)setHistoricalLog(null);
      // Invalidate any linked Results/trace source that was just removed from disk.
      if(completedOutput?.outputDir===item.outputDir){
        setCompletedOutput(null);setResultData(null);setResultFileName('');
        setResultSelectionNonce(value=>value+1);
        if(status!=='running'&&status!=='preparing'){setStatus('idle');setJobId(null);setLogs([]);}
      }
      if(jobId===item.id){setJobId(null);setStatus('idle');setLogs([]);}
      setDeleteCandidate(null);setDeleteConfirmation('');
      setNotice('Run output directory permanently deleted and History entry removed.');
      setHistoryFeedback('Permanently deleted the selected run output directory, results and logs.');setError('');
    }catch(e){setDeleteError(`Could not delete run files: ${String(e)}`);}
    finally{setHistoryBusy(false);}
  }
  function closeDeleteDialog(){
    if(historyBusy)return;
    setDeleteCandidate(null);setDeleteConfirmation('');setDeleteError('');
    const trigger=deleteTriggerRef.current;
    window.requestAnimationFrame(()=>{if(trigger?.isConnected)trigger.focus();});
  }
  useEffect(()=>{
    if(!deleteCandidate)return;
    const dialog=deleteDialogRef.current;
    dialog?.querySelector<HTMLInputElement>('#confirm-permanent-run-delete')?.focus();
    const onKey=(event:KeyboardEvent)=>{
      if(event.key==='Escape'&&!historyBusy){event.preventDefault();closeDeleteDialog();}
      if(event.key!=='Tab'||!dialog)return;
      const controls=[...dialog.querySelectorAll<HTMLElement>('input:not(:disabled), button:not(:disabled)')];
      if(!controls.length)return;
      const first=controls[0],last=controls[controls.length-1];
      if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus();}
      else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus();}
      else if(!dialog.contains(document.activeElement)){event.preventDefault();first.focus();}
    };
    window.addEventListener('keydown',onKey);
    return ()=>window.removeEventListener('keydown',onKey);
  },[deleteCandidate,historyBusy]);
  async function showHistoryLog(id:string){
    if(historicalLog?.id===id){setHistoricalLog(null);return;}
    try{setHistoricalLog({id,text:await readWorkerHistoryLog(id)});setError('');}
    catch(e){setError(`Could not read historical log: ${String(e)}`);}
  }

  // Packaged releases can use a bundled engine without requiring an OpenDIA installation.
  useEffect(() => {
    if (!isDesktop || config.executable) return;
    void invoke<string | null>('get_bundled_opendia').then(path => {
      if (path) {
        setBundledExecutable(path);
        setConfig(previous => previous.executable ? previous : {...previous, executable:path});
      }
    }).catch(() => {});
  }, [config.executable]);
  useEffect(()=>{
    // Auto-save GUI settings in this browser; never persist temporary uploaded file paths.
    // AppImage mount paths are ephemeral; treat the bundled engine as an unset override.
    const executable = config.executable === bundledExecutable ? '' : config.executable;
    if(isDesktop)localStorage.setItem('opendia-gui-executable', executable);
    try{localStorage.setItem(DRAFT_KEY, JSON.stringify(durableConfig({...config,executable})));}catch{/* browser storage disabled */}
  },[config,bundledExecutable]);
  useEffect(()=>{if (isDesktop) localStorage.setItem('opendia-gui-latest-output-v1',JSON.stringify(completedOutput));},[completedOutput]);

  // Keep identical desktop/browser controls; only the implementation changes.
  // Browser picks existing files in place via the authenticated localhost worker.
  // Tauri uses the pre-existing desktop system dialog.
  async function chooseAnalysisPath(kind:'raw'|'rawFolder'|'reference'|'output') {
    if (isDesktop) await chooseFiles(kind);
    else await selectWithNativeDialog(kind);
  }

  async function chooseFiles(kind:'raw'|'reference'|'rawFolder'|'output'|'executable') {
    if (!isDesktop) { setNotice('File dialogs and local processing require the Tauri desktop application. The browser currently offers a UI preview only.'); return; }
    try {
      const result = await open({ multiple:kind==='raw', directory:kind==='rawFolder'||kind==='output',
        title: kind==='raw'?'Choose DIA files':kind==='reference'?'Choose FASTA or spectral library':kind==='executable'?'Choose OpenDIA executable':kind==='output'?'Choose output directory':'Choose a Bruker .d folder' });
      if (!result) return;
      const paths = Array.isArray(result) ? result : [result];
      if (kind==='raw' || kind==='rawFolder') set('rawFiles', [...new Set([...config.rawFiles,...paths])]);
      else if (kind==='reference') set('reference',paths[0]);
      else if (kind==='output') set('outputDir',paths[0]);
      else set('executable',paths[0]);
      setNotice('');
    } catch(e) {setError(String(e));}
  }

  async function loadManifest() {
    if (!isDesktop) {manifestPicker.current?.click();return;}
    try {
      const path = await open({title:'Choose raw-file manifest (TXT, TSV or JSON)', filters:[{name:'Input manifest',extensions:['txt','tsv','json']}]});
      if (!path || Array.isArray(path)) return;
      const files = await invoke<string[]>('load_manifest', {path});
      set('rawFiles', [...new Set([...config.rawFiles, ...files])]);
      setNotice(`Loaded ${files.length} distinct DIA inputs from manifest.`); setError('');
    } catch(e) {setError(String(e));}
  }
  async function loadBrowserManifest(file:File|undefined){
    if(!file||!workerConnected||running)return;
    try{
      if(file.size>60_000)throw new Error('Manifest exceeds 60 KB; split large lists.');
      const files=await browserManifest(file.name,await file.text());
      set('rawFiles',[...new Set([...config.rawFiles,...files])]);
      setNotice(`Loaded ${files.length} worker-readable raw inputs from manifest (no data copied).`);setError('');
    }catch(e){setError(`Manifest: ${String(e)}`);}
  }
  async function saveProfile() {
    if(!isDesktop){
      // A downloaded profile is an explicit snapshot. Retain paths, including
      // temporary uploads, but always revalidate them with the worker on import.
      const blob=new Blob([JSON.stringify(config,null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='opendia-analysis.json';link.click();URL.revokeObjectURL(url);
      setNotice(config.rawFiles.some(path=>path.includes('/.browser-uploads/'))||config.reference.includes('/.browser-uploads/')
        ? 'Analysis state downloaded with selected input paths. Browser-upload paths are temporary: reload works only while the same worker retains those files; missing inputs are reported on import.'
        : 'Analysis state downloaded with input paths and scientific settings. Draft settings also save locally.');return;
    }
    try {
      const path = await save({defaultPath:'opendia-analysis.json', filters:[{name:'OpenDIA analysis profile',extensions:['json']}]});
      if (!path) return;
      await invoke('save_profile', {path, config});
      setNotice(`Analysis configuration saved to ${path}`);setError('');
    } catch(e) {setError(String(e));}
  }
  async function loadProfile() {
    if(running)return;
    if(!isDesktop){browserProfilePicker.current?.click();return;}
    try {
      const path = await open({title:'Load OpenDIA analysis profile',filters:[{name:'OpenDIA analysis profile',extensions:['json']}]});
      if (!path || Array.isArray(path)) return;
      const loaded = await invoke<AnalysisConfig>('load_profile',{path});
      setConfig(migrateConfig(loaded as unknown as Record<string, unknown>));setNotice(`Loaded configuration from ${path}`);setError('');
    } catch(e) {setError(String(e));}
  }
  async function importBrowserProfile(file:File|undefined){
    if(!file)return;
    try{
      if(file.size>64_000)throw new Error('State file too large.');
      const json=JSON.parse(await file.text()) as Partial<AnalysisConfig>;
      if(!json||typeof json!=='object'||Array.isArray(json)||!Array.isArray(json.rawFiles)||typeof json.extraArgs!=='string')throw new Error('Not an OpenDIA analysis state.');
      if(json.rawFiles.length>64 || json.rawFiles.some(p=>typeof p!=='string'||p.length>2048) ||
         typeof json.reference!=='string' || json.reference.length>2048)
        throw new Error('Saved state contains invalid or excessive input paths.');
      // Fail closed when the worker is unavailable. Do not claim an input was restored
      // simply because it was listed in JSON: it may have been a deleted upload.
      const checked=workerConnected
        ? await browserValidateSavedInputs(json.rawFiles,json.reference)
        : {rawFiles:[],reference:'',unavailable:[...json.rawFiles,...(json.reference?[json.reference]:[])].map(path=>({path,reason:'Worker disconnected'}))};
      setConfig({...migrateConfig(json as Record<string, unknown>),executable:'',rawFiles:checked.rawFiles,reference:checked.reference});
      const missing=checked.unavailable.length;
      setNotice(missing
        ? `Loaded analysis settings and ${checked.rawFiles.length} raw input(s); ${missing} saved input path(s) are unavailable. Rechoose the missing files, or restart the worker with the appropriate --data-root.`
        : !checked.rawFiles.length||!checked.reference
          ? 'Loaded analysis settings, but the saved JSON contains no complete raw/reference input selection. Choose DIA data and a FASTA/PQP before running.'
          : `Loaded analysis settings, ${checked.rawFiles.length} verified raw input(s), and a verified reference. No files copied.`);
      setError('');
    }catch(e){setError(`Load state: ${String(e)}`);}
  }
  function clearProfile() {
    if (running) return;
    setConfig({...DEFAULT,executable:config.executable});
    setNotice('Analysis settings cleared; OpenDIA executable preserved.');setError('');
  }
  async function exportLog() {
    if (!isDesktop || !logPath) return;
    try {
      const path = await save({defaultPath:`opendia-${jobId ?? 'run'}.log`,filters:[{name:'Text log',extensions:['log','txt']}]});
      if (!path) return;
      await invoke('export_log',{path});
      setNotice(`Complete log saved to ${path}`);setError('');
    } catch(e) {setError(String(e));}
  }

  async function start() {
    if (!isDesktop){
      if(!workerConnected){setError('Connect the localhost OpenDIA worker before running analysis.');return;}
      clearedLogJob.current=null;publishedCompletedWorkerJob.current=null;setLogs([]);setLatestProgress(null);setError('');setNotice('');setStatus('preparing');setJobId(null);
      try{
        const id=await startWorkerJob(workerToken,config);
        setJobId(id);
        setRecent(prev=>[{id,date:new Date().toLocaleString(),status:'preparing',outputDir:'Worker job directory'},...prev].slice(0,20));
      }catch(error){setStatus('failed');setError(String(error));}
      return;
    }
    if (preview.error) {setError(preview.error);return;}
    clearedLogJob.current=null;setLogs([]);setLogPath('');setLatestProgress(null);setError('');setNotice('');
    setStatus('preparing');
    try {
      const id = await invoke<string>('start_analysis',{config});
      setJobId(id);
      jobOutputs.current.set(id,config.outputDir);
      setRecent(prev=>[{id,date:new Date().toLocaleString(),status:'preparing',outputDir:config.outputDir},...prev].slice(0,20));
    } catch(e) {setError(String(e));setStatus('failed');}
  }
  async function cancel() {
    try {
      if(isDesktop)await invoke('cancel_analysis');
      else await cancelWorkerJob(workerToken);
      setNotice('Cancellation requested.');
    }
    catch(e) {setError(String(e));}
  }
  async function copyPreview() {
    try {await navigator.clipboard.writeText(preview.text);setNotice('Command preview copied.');}
    catch(e) {setError(String(e));}
  }

  const visibleLogs = useMemo(() => filterLogLines(logs, logQuery, logKind, showProgress), [logs, logQuery, logKind, showProgress]);
  const hiddenProgress = useMemo(() => logs.filter(line => progressPercent(line) !== null).length, [logs]);
  const rawSupportsWarning = config.rawFiles.some(p=>detectFormat(p,'raw')?.availability==='build_dependent');
  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-logo"><img src={opendiaLogo} alt="OpenDIA logo"/></div><div><strong>OpenDIA</strong><span>Proteomics workspace</span></div></div>
      <div className="sidebar-divider"/>
      <p className="nav-heading">WORKSPACE</p>
      <nav aria-label="Main navigation">{NAV.map(item => {
        const Icon = item.icon;
        return <button key={item.label} data-tour={`nav-${item.label}`} type="button" title={item.description} aria-current={workspace===item.label?'page':undefined}
          className={`nav-item ${workspace===item.label?'nav-active':''}`} onClick={()=>setWorkspace(item.label)}>
          <Icon size={18}/><span>{item.label==='Chromatograms'?'Raw data':item.label}</span>{workspace===item.label&&<span className="nav-current"/>}
        </button>;
      })}</nav>
      <div className="sidebar-grow"/>
      <button type="button" className="sidebar-note tour-getting-started" onClick={()=>{setTourTab(workspace);setTourMode('all');}}><BookOpen size={18}/><div><strong>Guided walkthrough</strong><span>Explore the steps across all six tabs.</span></div></button>
      <div className="sidebar-bottom"><Chip>{isDesktop?'Desktop':'Browser preview'}</Chip><small>Prototype · v0.1.0</small></div>
    </aside>

    <main className="main">
      <header className="topbar"><div className="breadcrumb">OpenDIA <span>/</span> <strong>{workspace==='Chromatograms'?'Raw data':workspace}</strong></div><div className="topbar-right"><span className={`dot ${running?'pulse':''}`}/>{running?'Analysis active':isDesktop?'Local workspace':workerConnected?'Browser · local worker':'Browser preview · local files'}<button type="button" className="button secondary small-btn tour-launch" onClick={()=>{setTourTab(workspace);setTourMode('tab');}}><BookOpen size={15}/> Tour this tab</button><button type="button" data-tour="analysis-help" className="icon-button" title="OpenDIA parameter help" aria-label="OpenDIA parameter help" onClick={()=>setShowHelp(true)}><CircleHelp size={18}/></button></div></header>
      {!isDesktop && workspace==='Analysis' && !workerConnected && <div className="web-preview-banner" role="status"><strong>Browser preview:</strong> launch the integrated local OpenDIA service and open its URL to run analyses. OpenDIA WebAssembly cannot yet process mzML or Bruker data. No raw files are uploaded in this preview.</div>}
      {workspace==='Analysis'?<div className="content">
        <div className="page-head" data-tour="analysis-profile"><div><p className="eyebrow">ANALYSIS WORKSPACE</p><h1>New analysis</h1><p>Configure and launch a reproducible DIA analysis using OpenMS/OpenDIA.</p></div><div className="profile-actions"><button type="button" className="button secondary small-btn" disabled={running} onClick={()=>void loadProfile()}><FolderOpen size={15}/> Load state</button>
          <button type="button" className="button secondary small-btn" onClick={()=>void saveProfile()}><Save size={15}/> Save state</button>
          <button type="button" className="button secondary small-btn" disabled={running} onClick={clearProfile}><Trash2 size={15}/> Clear</button>
          <Chip>{running?'Running':'Standard workflow'}</Chip>{!isDesktop&&<input hidden ref={browserProfilePicker} type="file" accept=".json" onChange={e=>{void importBrowserProfile(e.target.files?.[0]);e.target.value='';}}/>}</div></div>
        {!isDesktop && <section className="work-card web-worker-card" aria-label="Local OpenDIA worker">
          <h2>Full OpenDIA analysis · local engine</h2>
          <p>OpenDIA runs locally on your computer. Choose files with the native system picker without copying large RAW data, or drag and drop files for private staging when needed. Nothing is sent to a public service.</p>
          <p className="muted small" role="status">{workerConnected ? `Local engine connected automatically · Inputs under ${workerInfo?.dataRoot} · Outputs under ${workerInfo?.outputRoot}` : 'Engine unavailable in this tab. Start the integrated local service and open its URL (normally http://127.0.0.1:8765/). No token entry is needed.'}</p>
        </section>}
        <div className="content-columns">
          <div className="work-card" data-tour="analysis-inputs">
            <div className="card-title"><span className="section-number">1</span><div><h2>Input data</h2><p>Select raw DIA files and a FASTA or spectral library.</p></div></div>
            <Field label="Raw data" hint="Multiple files or Bruker directories">
              <div className="drop-panel" onDragOver={e=>{if(!isDesktop&&workerConnected)e.preventDefault();}} onDrop={e=>{void dropRawData(e);}} aria-label="Choose or drop DIA raw files and Bruker .d folders">
                <FilePlus2 size={25} strokeWidth={1.6}/><strong>Add DIA data</strong><span>{isDesktop?'mzML, mzML.gz, RAW, .d, .d.zip and more':'mzML, mzXML, sqMass, supported RAW, .d folders and .d.zip'}</span>
                <div className="inline-actions">
                  {!isDesktop && <input hidden type="file" ref={manifestPicker} accept=".txt,.tsv,.json" onChange={e=>{void loadBrowserManifest(e.target.files?.[0]);e.target.value='';}}/>}
                  <button type="button" className="button secondary small-btn" disabled={!isDesktop&&(!workerConnected||!!uploading||running)} onClick={()=>void chooseAnalysisPath('raw')}><Plus size={15}/> Upload Files</button>
                  <button type="button" className="button secondary small-btn" disabled={!isDesktop&&(!workerConnected||!!uploading||running)} onClick={()=>void chooseAnalysisPath('rawFolder')}><Folder size={15}/> Add .d folder</button>
                  <button type="button" className="button secondary small-btn" disabled={!isDesktop&&!workerConnected||running} onClick={()=>void loadManifest()}><FileText size={15}/> Load manifest</button>
                </div>
              </div>
              {!isDesktop && <><small className="field-foot">Upload Files and Add .d folder open the system picker in both desktop and localhost browser modes. Browser OS selections use existing files under the worker data root without copying; drop files or a complete .d folder here to stage a private copy when needed. Compressed .d.zip inputs still require drag-and-drop staging/extraction (Python 3 required). .mzML.gz is streamed to a private on-disk mzML cache when read; large files need enough temporary disk space.</small>
                {uploading && <div role="status" className="field-foot">Uploading {uploading.name}: {uploading.percent}% {uploading.percent===100 && uploading.name.toLowerCase().endsWith('.d.zip')?'· validating and extracting .d archive…':''} <progress aria-label="Upload progress" max={100} value={uploading.percent}/></div>}</>}
              {!isDesktop&&!config.rawFiles.length&&<small className="field-foot" role="status">No raw DIA inputs selected. Use Upload Files or Add .d folder.</small>}
              <small className="field-foot">Supports future formats through a shared format registry. Vendor support depends on the OpenDIA build.</small>
            </Field>
            <div data-tour="analysis-reference"><Field label="Proteome database or spectral library" hint="One input"><div className="input-with-button"><input value={config.reference} onChange={e=>set('reference',e.target.value)} placeholder="/path/to/database.fasta or library.pqp" aria-label="FASTA or spectral library path"/>
              <button type="button" className="button secondary icon-and-text" disabled={!isDesktop&&(!workerConnected||!!uploading||running)} onClick={()=>void chooseAnalysisPath('reference')}><FolderOpen size={16}/> Browse existing</button></div>
              {!isDesktop&&<small className="field-foot">Browse existing uses the native file picker in both modes. In the browser, the selected FASTA/PQP is used in place under the authorised worker data root; no copy is made.</small>}
              {config.reference&&<small className="field-foot">{detectFormat(config.reference,'reference')?.description??'Unrecognized reference format'}</small>}
            </Field></div>
          </div>
          <div className="work-card" data-tour="analysis-settings">
            <div className="card-title"><span className="section-number">2</span><div><h2>Analysis settings</h2><p>Recommended defaults from the OpenDIA workflow.</p></div></div>
            <Field label="Output directory"><div className="input-with-button"><input value={config.outputDir} onChange={e=>set('outputDir',e.target.value)} placeholder={isDesktop?'Output directory':`Directory within ${workerInfo?.outputRoot||'worker output root'}`} aria-label="Output directory"/><button className="button secondary icon-and-text" type="button" disabled={!isDesktop&&(!workerConnected||running)} onClick={()=>void chooseAnalysisPath('output')}><FolderOpen size={16}/> Browse folders</button></div>{!isDesktop&&<small className="field-foot">Choose any folder under the authorised output root; a unique directory is created for each run. For another disk/location, start the local worker with that location as --output-root.</small>}</Field>
            <div className="two-col">
            <Field label="CPU threads"><input type="number" min={0} step={1} value={config.threads??''} onChange={e=>set('threads',e.target.value===''?null:Number(e.target.value))} placeholder="Default (1); 0 = all" title="Blank = OpenDIA default (1); 0 = use all available cores" aria-label="Threads"/></Field>
            <Field label="Report tables"><div className="select-wrap"><select aria-label="Report table format" value={config.outputFormat} onChange={e=>set('outputFormat',e.target.value as AnalysisConfig['outputFormat'])}><option value="tsv">TSV (default)</option><option value="parquet">Parquet</option><option value="both">TSV and Parquet</option></select><ChevronDown size={15}/></div></Field></div>
            <label className="checkrow"><input type="checkbox" checked={config.peakmapsOut} onChange={e=>set('peakmapsOut',e.target.checked)}/><span>Export peak maps (.xipm) for the chromatogram, mobilogram and spectrum viewer</span></label>
            <small className="field-foot">{config.reference?referenceFlag(config.reference)==='-fasta'?'FASTA: OpenDIA digests the database and predicts a target-decoy library with PeptDeep (needs a WITH_ONNX build).':'Spectral library (PQP or OpenDIA Parquet) with DECOY_ assays.':'OpenDIA uses -fasta for a FASTA database and -lib for a PQP or Parquet library.'}</small>
            <div className="subtle-separator"/>
            <div data-tour="analysis-executable"><Field label="OpenDIA executable" hint="Configured locally"><div className="input-with-button"><input value={isDesktop?config.executable:(workerInfo?.engine||'')} disabled={!isDesktop} onChange={e=>set('executable',e.target.value)} placeholder="Configured by local worker" aria-label="OpenDIA executable path"/><button type="button" className="button secondary icon-and-text" disabled={!isDesktop} onClick={()=>void chooseFiles('executable')}><FolderOpen size={16}/> Browse</button></div></Field></div>
          </div>
        </div>
        {config.rawFiles.length>0&&<section className="work-card raw-files-card" data-tour="analysis-selected-inputs" aria-label="Selected DIA inputs">
          <div className="raw-file-summary"><div><strong>{config.rawFiles.length} DIA input{config.rawFiles.length===1?'':'s'} selected</strong><span>Review selected files below. The complete paths are retained for OpenDIA.</span></div>
            <button type="button" className="button secondary small-btn" disabled={running} onClick={()=>set('rawFiles',[])}>Remove all</button></div>
          <div className="raw-file-table-scroll" role="region" tabIndex={0} aria-label={`Selected DIA input files (${config.rawFiles.length}), vertically scrollable`}>
            <table className="raw-file-table" aria-label="Selected DIA input file list">
              <thead><tr><th scope="col">#</th><th scope="col">Filename</th><th scope="col">Folder</th><th scope="col">Input type</th><th scope="col">Actions</th></tr></thead>
              <tbody>{config.rawFiles.map((path,index)=>{
                const format=detectFormat(path,'raw');
                const basename=path.split(/[\\/]/).pop()||path;
                const folder=path.slice(0,Math.max(0,path.length-basename.length)).replace(/[\\/]$/,'')||'—';
                return <tr key={path}>
                  <td className="raw-file-row-number">{index+1}</td>
                  <td><div className="raw-file-name"><FileArchive size={16}/><strong title={path}>{basename}</strong></div></td>
                  <td className="raw-file-folder" title={folder}>{folder}</td>
                  <td className="raw-file-kind">{format?(format.handling==='direct'?'Direct input':`Prepare: ${format.handling.replaceAll('_',' ')}`):'Unrecognised'}</td>
                  <td className="raw-file-action"><button className="button secondary small-btn" type="button" title={`Inspect ${basename} in Raw Data Explorer`} aria-label={`Inspect ${basename}`} onClick={()=>inspectSelectedRaw(path)}><Search size={13}/> Inspect</button><button className="icon-button" type="button" title="Remove input" aria-label={`Remove ${path}`} disabled={running} onClick={()=>setConfig(previous=>({...previous,rawFiles:previous.rawFiles.filter(x=>x!==path)}))}><X size={17}/></button></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </section>}
        <section className="work-card below-card" data-tour="analysis-scientific"><button className="expander" type="button" aria-expanded={showCommon} onClick={()=>setShowCommon(!showCommon)}>
          <div><Settings2 size={18}/><span><strong>Common scientific parameters</strong><small>Overrides are optional; blank numeric fields use OpenDIA defaults</small></span></div>
          <ChevronDown className={showCommon?'rotated':''} size={19}/></button>
          {showCommon && <div className="advanced-body">
            <p className="muted small">Reporting cuts (filter reports and quantities, not the candidate evidence):</p>
            <div className="two-col">
              <NumberSetting label="Precursor q-value (run and global)" value={config.reportQ} onChange={v=>set('reportQ',v)} placeholder="OpenDIA default (0.01)" min={0} max={1}/>
              <NumberSetting label="Peptide q-value" value={config.peptideQ} onChange={v=>set('peptideQ',v)} placeholder="OpenDIA default (0.01)" min={0} max={1}/>
              <NumberSetting label="Protein q-value" value={config.proteinQ} onChange={v=>set('proteinQ',v)} placeholder="OpenDIA default (0.01)" min={0} max={1}/>
              <Field label="Peptide/protein reporting context"><div className="select-wrap"><select aria-label="Inference context" value={config.inferenceContext} onChange={e=>set('inferenceContext',e.target.value as AnalysisConfig['inferenceContext'])}><option value="run-specific">Run-specific (default)</option><option value="experiment-wide">Experiment-wide</option></select><ChevronDown size={15}/></div></Field>
            </div>
            {config.peakmapsOut&&<><p className="muted small">Peak-map export (.xipm):</p>
            <div className="two-col">
              <NumberSetting label="Peak-map run q-value cut" value={config.peakmapsQ} onChange={v=>set('peakmapsQ',v)} placeholder="OpenDIA default (0.01)" min={0} max={1}/>
              <NumberSetting label="RT padding around each peak (s)" value={config.peakmapsRtPadding} onChange={v=>set('peakmapsRtPadding',v)} placeholder="OpenDIA default (15)" min={0}/>
            </div>
            <label className="checkrow"><input type="checkbox" checked={config.peakmapsDecoys} onChange={e=>set('peakmapsDecoys',e.target.checked)}/> Include passing decoys in peak maps</label></>}
            <div className="common-checks">
              <label className="checkrow"><input type="checkbox" checked={config.noRtRefine} onChange={e=>set('noRtRefine',e.target.checked)}/> Skip the RT refinement pass (about half the run time, fewer IDs)</label>
              <label className="checkrow"><input type="checkbox" checked={config.featuresOut} onChange={e=>set('featuresOut',e.target.checked)}/> Write per-run scorer features (&lt;run&gt;.features.tsv, can be several GB)</label>
              <label className="checkrow"><input type="checkbox" checked={config.imArrayAsVssc} onChange={e=>set('imArrayAsVssc',e.target.checked)}/> Read an ion-mobility array without a CCS unit as 1/K0</label>
            </div>
            <div className="two-col"><NumberSetting label="Log detail (-debug 0 to 10)" value={config.debugLevel} onChange={v=>set('debugLevel',v)} placeholder="0 (concise summary)" min={0} max={10} step={1}/></div>
            {referenceFlag(config.reference)==='-fasta'&&<><p className="muted small">FASTA library (digestion, survey prefilter and PeptDeep prediction):</p>
            <div className="two-col">
              <NumberSetting label="Survey prefilter pairs (0 = predict all)" value={config.prefilterPairs} onChange={v=>set('prefilterPairs',v)} placeholder="OpenDIA default (1600000)" min={0} step={1}/>
              <NumberSetting label="Survey runs (0 = every run)" value={config.surveyRuns} onChange={v=>set('surveyRuns',v)} placeholder="OpenDIA default" min={0} step={1}/>
              <NumberSetting label="Missed cleavages" value={config.missedCleavages} onChange={v=>set('missedCleavages',v)} placeholder="OpenDIA default (1)" min={0} step={1}/>
              <NumberSetting label="Library fragments per precursor" value={config.fragments} onChange={v=>set('fragments',v)} placeholder="OpenDIA default (12)" min={5} max={99} step={1}/>
              <NumberSetting label="Minimum peptide length" value={config.minLength} onChange={v=>set('minLength',v)} placeholder="OpenDIA default (7)" min={4} step={1}/>
              <NumberSetting label="Maximum peptide length" value={config.maxLength} onChange={v=>set('maxLength',v)} placeholder="OpenDIA default (30)" min={4} step={1}/>
              <NumberSetting label="Minimum precursor charge" value={config.minCharge} onChange={v=>set('minCharge',v)} placeholder="OpenDIA default (2)" min={1} step={1}/>
              <NumberSetting label="Maximum precursor charge" value={config.maxCharge} onChange={v=>set('maxCharge',v)} placeholder="OpenDIA default (4)" min={1} step={1}/>
              <Field label="PeptDeep instrument"><div className="select-wrap"><select aria-label="PeptDeep instrument" value={config.fastaInstrument} onChange={e=>set('fastaInstrument',e.target.value as AnalysisConfig['fastaInstrument'])}>
                <option value="auto">Automatic (timsTOF for .d, SciexTOF for .wiff, else QE)</option><option value="QE">QE</option><option value="Lumos">Lumos</option><option value="timsTOF">timsTOF</option><option value="SciexTOF">SciexTOF</option><option value="ThermoTOF">ThermoTOF</option>
              </select><ChevronDown size={15}/></div></Field>
              <NumberSetting label="Collision energy (NCE)" value={config.fastaNce} onChange={v=>set('fastaNce',v)} placeholder="OpenDIA default (30)" min={0} max={100}/>
              <Field label="Predicted ion mobility"><div className="select-wrap"><select aria-label="Predicted ion mobility" value={config.libraryIm} onChange={e=>set('libraryIm',e.target.value as AnalysisConfig['libraryIm'])}><option value="auto">Automatic (for .d runs)</option><option value="on">On</option><option value="off">Off</option></select><ChevronDown size={15}/></div></Field>
            </div><small className="field-foot">Enzyme and modifications use OpenDIA defaults (Trypsin/P, Carbamidomethyl (C), Oxidation (M)); change them under Advanced parameters, e.g. -fasta_library:variable_mods.</small></>}
            {referenceFlag(config.reference)==='-lib'&&<><p className="muted small">Spectral library:</p>
            <div className="two-col">
              <Field label="Scoring library (optional, up to 12 fragments)"><input aria-label="Scoring library" value={config.scoringLibrary} onChange={e=>set('scoringLibrary',e.target.value)} placeholder="/path/to/library12.pqp (same precursor IDs)"/></Field>
              <Field label="Decoys"><div className="select-wrap"><select aria-label="Library decoys" value={config.libraryDecoys} onChange={e=>set('libraryDecoys',e.target.value as AnalysisConfig['libraryDecoys'])}><option value="library">Use the library decoys</option><option value="predict">Predict pseudo-reversed decoys (PQP, WITH_ONNX)</option></select><ChevronDown size={15}/></div></Field>
            </div></>}
          </div>}
        </section>
        <section className="work-card below-card"><button className="expander" type="button" aria-expanded={showAdvanced} onClick={()=>setShowAdvanced(!showAdvanced)}><div><Settings2 size={18}/><span><strong>Advanced parameters</strong><small>Pass additional OpenDIA CLI options (no shell expansion)</small></span></div><ChevronDown className={showAdvanced?'rotated':''} size={19}/></button>
          {showAdvanced&&<div className="advanced-body"><textarea rows={4} spellCheck={false} aria-label="Advanced OpenDIA arguments" value={config.extraArgs} onChange={e=>set('extraArgs',e.target.value)} placeholder={'-extraction:spectrum_cache_dir /fast/disk\n-scoring:seed 1'}/><small>Input, reference, output and INI options are managed by the GUI and cannot be overridden here. Parameters are tokenized and passed directly to OpenDIA, not to a shell.</small></div>}
        </section>
        <section className="work-card below-card" data-tour="analysis-preview"><button type="button" className="expander" aria-expanded={showPreview} onClick={()=>setShowPreview(!showPreview)}><div><Terminal size={19}/><span><strong>Command preview</strong><small>Shows the requested parameters; staging may change input paths.</small></span></div><ChevronDown className={showPreview?'rotated':''} size={19}/></button>{showPreview&&<div className="advanced-body">{preview.error?<p className="inline-error">{preview.error}</p>:<><pre className="command-preview">{preview.text}</pre><button className="button secondary small-btn" type="button" onClick={()=>void copyPreview()}><ClipboardCopy size={15}/> Copy preview</button></>}</div>}</section>
        {rawSupportsWarning&&<div className="alert amber"><TriangleAlert size={19}/><span>Some inputs require a vendor-enabled OpenDIA build (.raw or Bruker .d). The GUI recognises them but cannot guarantee that the selected executable supports them.</span></div>}
        {error&&<div className="alert error" role="alert"><TriangleAlert size={19}/><span>{error}</span><button type="button" title="Dismiss error" onClick={()=>setError('')}><X size={16}/></button></div>}
        {notice&&<div className="alert info" role="status"><CheckCircle2 size={19}/><span>{notice}</span><button type="button" title="Dismiss notice" onClick={()=>setNotice('')}><X size={16}/></button></div>}
        <section className="run-panel" data-tour="analysis-run"><div><div className="run-status"><StatusSymbol status={status}/><strong>{running?'Analysis in progress':status==='completed'?'Analysis completed':status==='failed'?'Analysis failed':status==='cancelled'?'Analysis cancelled':runBlocker?'Analysis setup incomplete':'Ready to run'}</strong></div><p role={!running&&status==='idle'&&runBlocker?'status':undefined}>{running?'Follow progress and logs below.':status==='idle'?(runBlocker??'All required inputs are ready. Review the command and run OpenDIA.'):'See execution log below for details.'}</p></div><div className="run-buttons">{status==='completed' && (isDesktop||!!completedOutput) && <button className="button secondary" type="button" onClick={()=>{if(isDesktop)setWorkspace('Results');else {setResultSelectionNonce(value=>value+1);setWorkspace('Results');}}}>Explore results</button>}{status==='completed'&&!isDesktop&&!completedOutput&&<span className="muted small">No unique Results TSV detected. Open Results to select available output artifacts.</span>}{running?<button className="button cancel" type="button" onClick={()=>void cancel()}><Square size={16}/> Cancel analysis</button>:<button className="button primary" type="button" disabled={!!runBlocker} title={runBlocker??'Start OpenDIA analysis'} onClick={()=>void start()}><Play size={16} fill="currentColor"/> Run analysis <ArrowRight size={17}/></button>}</div></section>
        {(logs.length>0||running||!!logPath||!!jobId)&&<section className={`work-card log-card ${logDetached?'log-popout':''}`} aria-label="Execution log viewer"><div className="log-heading"><div><Terminal size={18}/><strong>Execution log</strong>{jobId&&<small>{jobId}</small>}</div><div className="log-actions"><button type="button" className="text-button" disabled={!logPath} onClick={()=>void exportLog()}><Save size={14}/> Save log…</button><button type="button" className="text-button" onClick={()=>{clearedLogJob.current={id:jobId,at:lastWorkerLogCount.current};setLogs([]);setLatestProgress(null);}}>Clear view</button><button type="button" className="text-button" aria-label={logDetached?'Dock log':'Detach log'} title={logDetached?'Dock log':'Expand to floating resizable window'} onClick={()=>setLogDetached(!logDetached)}>{logDetached?<Minimize2 size={15}/>:<Maximize2 size={15}/>} {logDetached?'Dock':'Expand'}</button></div></div>
          <div className="log-toolbar"><label className="log-search"><Search size={15}/><input aria-label="Search execution log" value={logQuery} onChange={e=>setLogQuery(e.target.value)} placeholder="Search log…" /></label><select aria-label="Filter log source" value={logKind} onChange={e=>setLogKind(e.target.value as LogKind)}><option value="all">All messages</option><option value="stdout">stdout</option><option value="stderr">stderr</option><option value="warnings">Warnings / errors</option><option value="gui">GUI / status</option></select><label className="log-progress-toggle"><input type="checkbox" checked={showProgress} onChange={e=>setShowProgress(e.target.checked)}/> Show percentage updates</label></div>
          <div className="log-meta"><span>{visibleLogs.length} shown / {logs.length} buffered{!showProgress&&hiddenProgress>0?` · ${hiddenProgress} progress updates hidden`:''} · complete file {logPath?'saved on disk':!isDesktop&&jobId?'saved in worker output directory':'not yet available'}</span>{latestProgress!==null&&running&&<strong>Latest progress: {latestProgress.toFixed(1)}%</strong>}</div>
          <div className="log-body" role="log" aria-live="off">{visibleLogs.length?visibleLogs.map((line,i)=><div key={i}>{line}</div>):<div className="log-empty">{clearedLogJob.current?.id===jobId?'Log view cleared; new messages will appear here. Full log remains on disk.':'No matching messages. Adjust the search or filters.'}</div>}</div></section>}
      </div> :workspace==='History'?<div className="content">
        <div className="page-head" data-tour="history-overview"><div><p className="eyebrow">LOCAL JOBS</p><h1>Run history</h1>
          <p>{isDesktop?'Jobs started in the current desktop session.':'Saved runs from this local worker, including previous browser sessions.'}</p>
        </div></div>
        {historyFeedback&&<p className="history-feedback" role="status">{historyFeedback}</p>}
        <section className="work-card" data-tour="history-list">
          {!isDesktop&&<p className="muted small">History is stored under this worker’s authorised output root. Reopening your browser does not interrupt an active analysis. You can remove a History entry without deleting its output, or permanently delete a run’s output folder after explicit confirmation. Original RAW data and reference files are never targeted.</p>}
          {(isDesktop?recent:workerHistory).length===0?<p className="muted">{isDesktop?'No jobs started in this desktop session.':'No local analysis runs recorded under this worker output root.'}</p>:
          (isDesktop?recent:workerHistory).map(item=>{
            const created='createdAt' in item ? item.createdAt : item.date;
            const canOpen=item.status==='completed'||(!isDesktop&&item.status==='unverified'&&'resultAvailable' in item&&item.resultAvailable);
            return <div key={item.id}>
              <div className="history-row"><History size={17}/><div><strong>{item.id}</strong><span>{created?new Date(created).toLocaleString(): 'Unknown date'} · {item.outputDir}</span></div>
              <Chip kind={item.status==='completed'?'success':item.status==='failed'?'warning':'neutral'}>{item.status}</Chip>
              <div className="history-actions">
                {canOpen&&<button type="button" className="button secondary small-btn" onClick={()=>void showHistoryResults({...item,date:created||'',outputDir:item.outputDir})}>Results</button>}
                {!isDesktop&&<><button type="button" className="button secondary small-btn" aria-expanded={historicalLog?.id===item.id} onClick={()=>void showHistoryLog(item.id)}>Log</button>
                <button type="button" className="button secondary small-btn" disabled={historyBusy||item.status==='running'||item.status==='preparing'} onClick={()=>void removeHistoryEntry(item.id)}>Remove from History</button>
                <button type="button" className="button history-delete-trigger small-btn" disabled={historyBusy||item.status==='running'||item.status==='preparing'} onClick={e=>{if(!isDesktop){deleteTriggerRef.current=e.currentTarget;setDeleteCandidate(item as PersistedWorkerJob);setDeleteConfirmation('');setDeleteError('');}}}><Trash2 size={14}/> Delete files…</button></>}
              </div></div>
              {historicalLog?.id===item.id&&<div className="history-details"><strong>Recent log output</strong><pre className="history-log">{historicalLog.text}</pre></div>}
            </div>;
          })}
        </section>
      </div>:workspace==='Results'?null:workspace==='Chromatograms'?null:workspace==='Assistant'?null:<div className="content"><div className="page-head"><div><p className="eyebrow">OPEN DIA WORKSPACE</p><h1>{workspace}</h1><p>Scientific tools in one extensible application.</p></div></div><div data-tour="libraries-overview"><ComingSoon page={workspace}/></div></div>}
      {/* Preserve manual search, loaded traces, zoom and legend state across workspace switches. */}
      <div style={{display:workspace==='Chromatograms'?'block':'none'}}><ChromatogramViewer workerRoot={completedOutput?.outputDir||''} scienceAvailable={!isDesktop&&!!workerInfo?.scienceAvailable&&workerConnected} workerConnected={!isDesktop&&workerConnected} rawFiles={config.rawFiles} inspectionRequest={rawInspection} onConfigureInputs={()=>setWorkspace('Analysis')}/></div>
      <div style={{display:workspace==='Assistant'?'block':'none'}}>{isDesktop||workerConnected?<AssistantWorkspace config={config} status={status} result={resultData} logs={logs}/>:<section className="content"><div className="work-card web-preview-disabled"><Bot size={28}/><h2>Open the local OpenDIA service for AI chat</h2><p>The static website cannot access Ollama. Start the integrated local worker to use the existing Assistant interface.</p></div></section>}</div>
      <div style={{display:workspace==='Results'?'block':'none'}}><ResultsExplorer data={resultData} setData={setResultData} fileName={resultFileName} setFileName={setResultFileName} linkedRun={completedOutput} resultSelectionNonce={resultSelectionNonce} workerConnected={!isDesktop&&workerConnected} scienceAvailable={!isDesktop&&!!workerInfo?.scienceAvailable&&workerConnected}/></div>
    </main>
    {deleteCandidate&&!isDesktop&&<div className="history-delete-backdrop">
      <section ref={deleteDialogRef} className="history-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="history-delete-title" aria-describedby="history-delete-description">
        <div className="history-delete-heading"><TriangleAlert size={30} aria-hidden="true"/><div><h2 id="history-delete-title">Permanently delete this run?</h2><p id="history-delete-description"><strong>Warning: irreversible deletion.</strong> This permanently removes the entire output directory, including results, intermediate OSW/OSWPQ files and logs. It does not move files to the trash.</p></div></div>
        <div className="history-delete-path"><strong>Output directory</strong><code>{deleteCandidate.outputDir}</code></div>
        <p className="history-delete-scope">Your original DIA RAW inputs and FASTA/PQP reference outside this run folder will not be deleted. Only a validated, inactive run directory within the worker output root can be removed.</p>
        <label className="history-delete-label" htmlFor="confirm-permanent-run-delete">Type <strong>DELETE</strong> to confirm:</label>
        <input id="confirm-permanent-run-delete" autoFocus autoComplete="off" spellCheck={false} value={deleteConfirmation} onChange={e=>setDeleteConfirmation(e.target.value)} disabled={historyBusy}/>
        {deleteError&&<p className="inline-error" role="alert">{deleteError}</p>}
        <div className="history-delete-actions"><button type="button" className="button secondary" disabled={historyBusy} onClick={closeDeleteDialog}>Cancel</button>
          <button type="button" className="button history-delete-confirm" disabled={historyBusy||deleteConfirmation!=='DELETE'} onClick={()=>void permanentlyDeleteHistoryRun()}><Trash2 size={16}/> {historyBusy?'Deleting…':'Permanently delete files'}</button></div>
      </section>
    </div>}
    {tourMode&&<GuidedTour key={`${tourMode}-${tourTab}`} steps={tourSteps} tab={workspace} onTabChange={setWorkspace} onClose={()=>setTourMode(null)}/>}
    {showHelp && <HelpBrowser executable={config.executable} onClose={()=>setShowHelp(false)} onInsert={argument=>{
      try{const next=[config.extraArgs.trim(),argument].filter(Boolean).join('\n');validateAdvanced(splitArgs(next));set('extraArgs',next);setNotice(`Added ${argument} to Advanced parameters.`);setError('');}
      catch(e){setError(String(e));}
    }}/>}
    {workerPicker&&!isDesktop&&<WorkerPathPicker mode={workerPicker} onClose={()=>setWorkerPicker(null)} onSelect={chooseExistingWorkerPath}/>}
  </div>;
}
