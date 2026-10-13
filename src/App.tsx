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
import { buildArgs, formatCommand, splitArgs, validateAdvanced, type AnalysisConfig } from './command.ts';
import { detectFormat } from './formats.ts';
import { parseHelp, filterHelp, type HelpSection } from './help.ts';
import {filterLogLines, progressPercent, type LogKind} from './logs.ts';
import ResultsExplorer from './ResultsExplorer.tsx';
import ChromatogramViewer from './ChromatogramViewer.tsx';
import AssistantWorkspace from './AssistantWorkspace.tsx';
import GuidedTour from './GuidedTour.tsx';
import {fullTour, tourFor} from './guidedTour.ts';
import opendiaLogo from './assets/opendia-logo.svg';
import {readResults, type ResultData} from './results.ts';
import {connectWorker, startWorkerJob, pollWorkerJob, cancelWorkerJob, fetchWorkerResults, isWorkerOrigin, uploadWorkerFile, uploadWorkerDirectory, collectBrukerDirectory, collectDroppedBrukerDirectory, browserRunBlocker} from './webAnalysis.ts';
import type {BrukerMember} from './webAnalysis.ts';
import { platformCapabilities } from './browserPreview.ts';

type Workspace = 'Analysis' | 'Libraries' | 'Results' | 'Chromatograms' | 'Assistant' | 'History';
type JobStatus = 'idle' | 'preparing' | 'running' | 'cancelled' | 'completed' | 'failed';
type JobEvent = { jobId: string; status: string; message: string };
type RecentJob = { id: string; status: string; date: string; outputDir: string };

const NAV: {label:Workspace; icon: typeof Play; description:string}[] = [
  { label: 'Analysis', icon: Play, description: 'New DIA analysis' },
  { label: 'Libraries', icon: Library, description: 'Predicted libraries' },
  { label: 'Results', icon: ChartNoAxesCombined, description: 'Explore identifications' },
  { label: 'Chromatograms', icon: Activity, description: 'XIC and spectra' },
  { label: 'Assistant', icon: Bot, description: 'Optional scientific assistant' },
  { label: 'History', icon: History, description: 'Current session jobs' },
];

const DEFAULT: AnalysisConfig = {
  executable: '', rawFiles: [], reference: '', outputDir: '', libraryMode: 'auto',
  workingFormat: 'sqlite', ionMobility: 'auto', threads: null,
  keepIntermediates: false, extraArgs: '',
  rtWindow: null, ms1MzWindow: null, ms2MzWindow: null, ms1MzUnit: 'ppm', ms2MzUnit: 'ppm', maxConcurrentSwaths: null,
  writeChromatograms: false, writeMobilograms: false, resultFormat: 'tsv',
  predictionNce: null, instrumentIndex: null,
};

const isDesktop = isTauri();
const capabilities = platformCapabilities(isDesktop);
const DRAFT_KEY = 'opendia-gui-analysis-draft-v1';

function initialConfig(): AnalysisConfig {
  if (!isDesktop) return {...DEFAULT}; // No cached machine paths in a browser preview.
  try {
    const stored = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? '{}') as Partial<AnalysisConfig>;
    return {...DEFAULT, ...stored, executable: stored.executable || localStorage.getItem('opendia-gui-executable') || ''};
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

function HelpBrowser({executable, onClose}: {executable: string; onClose: () => void}) {
  const [sections, setSections] = useState<HelpSection[]>([]);
  const [query, setQuery] = useState('');
  const [heading, setHeading] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function fetchHelp(full: boolean) {
    setBusy(true); setError('');
    try {
      const text = await invoke<string>('get_opendia_help', {executable, detailed: full});
      const parsed = parseHelp(text);
      if (!parsed.length) throw new Error('No options found in OpenDIA help.');
      setSections(parsed); setHeading('');
    } catch(e) { setError(String(e)); }
    finally { setBusy(false); }
  }
  const matches = useMemo(() => filterHelp(sections, query, heading), [sections, query, heading]);
  return <div className="help-backdrop" role="presentation" onClick={onClose}>
    <section className="help-dialog" role="dialog" aria-modal="true" aria-label="OpenDIA parameter help" onClick={e=>e.stopPropagation()} onKeyDown={e=>{if(e.key==='Escape')onClose();}}>
      <div className="help-header"><div><h2>OpenDIA parameter help</h2><p>Read live options from your selected executable, including new sections.</p></div>
        <button type="button" className="icon-button" aria-label="Close help" onClick={onClose}><X size={20}/></button></div>
      <div className="help-actions">
        <button type="button" className="button secondary" disabled={busy || !isDesktop} onClick={()=>void fetchHelp(false)}>Standard help</button>
        <button type="button" className="button secondary" disabled={busy || !isDesktop} onClick={()=>void fetchHelp(true)}>All options (--helphelp)</button>
        {busy && <LoaderCircle className="spin" size={17}/>}
        <span className="muted small">{sections.reduce((n,s)=>n+s.options.length,0)} options loaded</span>
      </div>
      <div className="help-filters"><label className="help-search"><Search size={16}/><input autoFocus placeholder="Search option names, descriptions, defaults…" value={query} onChange={e=>setQuery(e.target.value)}/></label>
        <select aria-label="Filter parameter section" value={heading} onChange={e=>setHeading(e.target.value)}><option value="">All sections</option>{sections.map((s,i)=><option value={s.title} key={`${s.title}-${i}`}>{s.title}</option>)}</select></div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {sections.length === 0 && !busy && <p className="muted">Select Standard help or All options to query your local OpenDIA build.</p>}
      <div className="help-results">{matches.map((s,i)=><details key={`${s.title}-${i}`} open={!!query || !!heading || i === 0}>
        <summary>{s.title} <span>{s.options.length}</span></summary>
        <div>{s.options.map((o,j)=><div className="help-option" key={`${o.flag}-${j}`}><code>{o.flag}</code><p>{o.text}</p></div>)}</div>
      </details>)}</div>
    </section>
  </div>;
}

export default function App() {
  const [workspace,setWorkspace] = useState<Workspace>(isDesktop ? 'Analysis' : 'Results');
  const [tourMode,setTourMode] = useState<'tab'|'all'|null>(null);
  const [tourTab,setTourTab] = useState<Workspace>('Analysis');
  const tourSteps = useMemo(()=>tourMode==='all'?fullTour():tourFor(tourTab),[tourMode,tourTab]);
  const [config,setConfig] = useState<AnalysisConfig>(initialConfig);
  const [status,setStatus] = useState<JobStatus>('idle');
  const [jobId,setJobId] = useState<string|null>(null);
  const [logs,setLogs] = useState<string[]>([]);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [recent,setRecent] = useState<RecentJob[]>([]);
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
  const [bundledExecutable,setBundledExecutable] = useState('');
  const workerToken = ''; // Automatic HttpOnly cookie from same-origin local worker.
  const [workerConnected,setWorkerConnected] = useState(false);
  const [workerResultAvailable,setWorkerResultAvailable] = useState(false);
  const [workerInfo,setWorkerInfo] = useState<{engine:string;dataRoot:string;outputRoot:string;scienceAvailable?:boolean}|null>(null);
  const [webInput,setWebInput] = useState('');
  const rawFilePicker = useRef<HTMLInputElement>(null);
  const referencePicker = useRef<HTMLInputElement>(null);
  const rawFolderPicker = useRef<HTMLInputElement>(null);
  const [uploading,setUploading] = useState<{name:string;percent:number}|null>(null);
  // Set the directory-picker attribute when Analysis mounts, not only at app startup.
  const attachRawFolderPicker = (node:HTMLInputElement|null) => {
    rawFolderPicker.current=node;
    if(node){node.setAttribute('webkitdirectory','');node.setAttribute('directory','');(node as HTMLInputElement & {webkitdirectory:boolean}).webkitdirectory=true;}
  };
  const onWorkerOrigin=!isDesktop && isWorkerOrigin(window.location.hostname,window.location.protocol);

  const set = <K extends keyof AnalysisConfig>(field:K, value:AnalysisConfig[K])=>setConfig(prev=>({...prev,[field]:value}));
  const running = status === 'running' || status === 'preparing';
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
        const workerConfig = {...config, executable:workerInfo.engine, outputDir:`${workerInfo.outputRoot}/<job-id>`};
        const args = buildArgs(workerConfig);
        if (args.length > 192) throw new Error('Command exceeds the 192-token worker limit.');
        return {text:`Preview only — the worker assigns a unique job output directory.\n${formatCommand(workerConfig.executable,args)}`,error:''};
      }
      return {text:formatCommand(config.executable,buildArgs(config)),error:''};
    } catch(e) {return {text:'',error:(e as Error).message};}
  },[config,workerConnected,workerInfo]);
  const runBlocker = isDesktop ? (preview.error || null) : browserRunBlocker({
    connected:workerConnected && !!workerInfo, uploading:!!uploading,
    rawFiles:config.rawFiles, reference:config.reference, previewError:preview.error,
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
        setLogs(job.logs);
        setWorkerResultAvailable(job.resultAvailable);
        const progress=job.logs.map(progressPercent).filter((n):n is number=>n!==null).at(-1);
        if(progress!==undefined)setLatestProgress(progress);
        if(job.status==='failed')setError(`OpenDIA exited with code ${job.exitCode}; see worker logs.`);
        if(job.status==='completed')setCompletedOutput({jobId:job.id,outputDir:job.outputDir});
        if(['completed','failed','cancelled'].includes(job.status)){
          setRecent(prev=>prev.map(item=>item.id===job.id?{...item,status:job.status}:item));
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
    void connectWorker().then(info=>{
      if(!active)return;
      setWorkerInfo(info);setWorkerConnected(true);setError('');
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
  async function chooseBrukerDirectory(){
    if(!workerConnected||uploading||running)return;
    // Chromium's explicit directory picker avoids the native file-dialog
    // behaviour of opening .d directories as ordinary folders.
    const picker=(window as Window & {showDirectoryPicker?:()=>Promise<unknown>}).showDirectoryPicker;
    if(typeof picker==='function'){
      try {
        const root=await picker.call(window);
        const members=await collectBrukerDirectory(root as Parameters<typeof collectBrukerDirectory>[0]);
        await uploadChosenDirectory(members);
      }catch(error){
        if((error as DOMException)?.name!=='AbortError')setError(`Directory selection failed: ${String(error)}`);
      }
    }else{
      // Firefox and browsers without showDirectoryPicker: webkitdirectory
      // opens the native folder-selection dialog. Select the .d directory
      // once, then use the dialog's Upload / Select Folder action.
      rawFolderPicker.current?.click();
    }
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
  function addWorkerPath(){
    const path=webInput.trim();
    if(!path)return;
    set('rawFiles',[...new Set([...config.rawFiles,path])]);
    setWebInput('');
  }
  async function exploreWorkerResults(){
    try{
      const blob=await fetchWorkerResults(workerToken);
      setResultData(await readResults(blob));setResultFileName('Local worker · completed OpenDIA results TSV');
      setWorkspace('Results');setError('');
    }catch(error){setError(`Could not open worker results: ${String(error)}. Use Results TSV import if no single .results.tsv is present.`);}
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
    if (!isDesktop) return; // Never write analysis paths from the browser preview.
    // AppImage mount paths are ephemeral; treat the bundled engine as an unset override.
    const executable = config.executable === bundledExecutable ? '' : config.executable;
    localStorage.setItem('opendia-gui-executable', executable);
    localStorage.setItem(DRAFT_KEY, JSON.stringify({...config, executable}));
  },[config,bundledExecutable]);
  useEffect(()=>{if (isDesktop) localStorage.setItem('opendia-gui-latest-output-v1',JSON.stringify(completedOutput));},[completedOutput]);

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
    if (!isDesktop) return;
    try {
      const path = await open({title:'Choose raw-file manifest (TXT, TSV or JSON)', filters:[{name:'Input manifest',extensions:['txt','tsv','json']}]});
      if (!path || Array.isArray(path)) return;
      const files = await invoke<string[]>('load_manifest', {path});
      set('rawFiles', [...new Set([...config.rawFiles, ...files])]);
      setNotice(`Loaded ${files.length} distinct DIA inputs from manifest.`); setError('');
    } catch(e) {setError(String(e));}
  }
  async function saveProfile() {
    if (!isDesktop) return;
    try {
      const path = await save({defaultPath:'opendia-analysis.json', filters:[{name:'OpenDIA analysis profile',extensions:['json']}]});
      if (!path) return;
      await invoke('save_profile', {path, config});
      setNotice(`Analysis configuration saved to ${path}`);setError('');
    } catch(e) {setError(String(e));}
  }
  async function loadProfile() {
    if (!isDesktop || running) return;
    try {
      const path = await open({title:'Load OpenDIA analysis profile',filters:[{name:'OpenDIA analysis profile',extensions:['json']}]});
      if (!path || Array.isArray(path)) return;
      const loaded = await invoke<AnalysisConfig>('load_profile',{path});
      setConfig({...DEFAULT,...loaded});setNotice(`Loaded configuration from ${path}`);setError('');
    } catch(e) {setError(String(e));}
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
      setLogs([]);setLatestProgress(null);setError('');setNotice('');setStatus('preparing');setJobId(null);setWorkerResultAvailable(false);
      try{
        const id=await startWorkerJob(workerToken,config);
        setJobId(id);
        setRecent(prev=>[{id,date:new Date().toLocaleString(),status:'preparing',outputDir:'Worker job directory'},...prev].slice(0,20));
      }catch(error){setStatus('failed');setError(String(error));}
      return;
    }
    if (preview.error) {setError(preview.error);return;}
    setLogs([]);setLogPath('');setLatestProgress(null);setError('');setNotice('');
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
          <Icon size={18}/><span>{item.label}</span>{workspace===item.label&&<span className="nav-current"/>}
        </button>;
      })}</nav>
      <div className="sidebar-grow"/>
      <button type="button" className="sidebar-note tour-getting-started" onClick={()=>{setTourTab(workspace);setTourMode('all');}}><BookOpen size={18}/><div><strong>Guided walkthrough</strong><span>Explore the steps across all six tabs.</span></div></button>
      <div className="sidebar-bottom"><Chip>{isDesktop?'Desktop':'Browser preview'}</Chip><small>Prototype · v0.1.0</small></div>
    </aside>

    <main className="main">
      <header className="topbar"><div className="breadcrumb">OpenDIA <span>/</span> <strong>{workspace}</strong></div><div className="topbar-right"><span className={`dot ${running?'pulse':''}`}/>{running?'Analysis active':isDesktop?'Local workspace':workerConnected?'Browser · local worker':'Browser preview · local files'}<button type="button" className="button secondary small-btn tour-launch" onClick={()=>{setTourTab(workspace);setTourMode('tab');}}><BookOpen size={15}/> Tour this tab</button><button type="button" data-tour="analysis-help" className="icon-button" title="OpenDIA parameter help" aria-label="OpenDIA parameter help" onClick={()=>setShowHelp(true)}><CircleHelp size={18}/></button></div></header>
      {!isDesktop && workspace==='Analysis' && !workerConnected && <div className="web-preview-banner" role="status"><strong>Browser preview:</strong> launch the integrated local OpenDIA service and open its URL to run analyses. OpenDIA WebAssembly cannot yet process mzML or Bruker data. No raw files are uploaded in this preview.</div>}
      {workspace==='Analysis'?<div className="content">
        <div className="page-head"><div><p className="eyebrow">ANALYSIS WORKSPACE</p><h1>New analysis</h1><p>Configure and launch a reproducible DIA analysis using OpenMS/OpenDIA.</p></div><div className="profile-actions"><button type="button" className="button secondary small-btn" disabled={running||!isDesktop} onClick={()=>void loadProfile()}><FolderOpen size={15}/> Load state</button>
          <button type="button" className="button secondary small-btn" disabled={!isDesktop} onClick={()=>void saveProfile()}><Save size={15}/> Save state</button>
          <button type="button" className="button secondary small-btn" disabled={running} onClick={clearProfile}><Trash2 size={15}/> Clear</button>
          <Chip>{running?'Running':'Standard workflow'}</Chip></div></div>
        {!isDesktop && <section className="work-card web-worker-card" aria-label="Local OpenDIA worker">
          <h2>Full OpenDIA analysis · local engine</h2>
          <p>OpenDIA runs locally on your computer. Select data to copy into private worker staging, or enter existing paths to avoid duplicating large RAW files. Nothing is sent to a public service.</p>
          <p className="muted small" role="status">{workerConnected ? `Local engine connected automatically · Inputs under ${workerInfo?.dataRoot} · Outputs under ${workerInfo?.outputRoot}` : 'Engine unavailable in this tab. Start the integrated local service and open its URL (normally http://127.0.0.1:8765/). No token entry is needed.'}</p>
        </section>}
        <div className="content-columns">
          <div className="work-card" data-tour="analysis-inputs">
            <div className="card-title"><span className="section-number">1</span><div><h2>Input data</h2><p>Select raw DIA files and a FASTA or spectral library.</p></div></div>
            <Field label="Raw data" hint="Multiple files or Bruker directories">
              <div className="drop-panel" onDragOver={e=>{if(!isDesktop&&workerConnected)e.preventDefault();}} onDrop={e=>{void dropRawData(e);}} aria-label="Choose or drop DIA raw files and Bruker .d folders">
                <FilePlus2 size={25} strokeWidth={1.6}/><strong>Add DIA data</strong><span>{isDesktop?'mzML, mzML.gz, RAW, .d, .d.zip and more':'mzML, mzXML, sqMass, supported RAW, .d folders and .d.zip'}</span>
                <div className="inline-actions">
                  {!isDesktop && <><input hidden type="file" ref={rawFilePicker} accept=".mzML,.mzXML,.sqMass,.raw,.d.zip" multiple onChange={e=>{void uploadChosenFiles('raw',e.target.files);e.target.value='';}}/>
                    <input hidden type="file" ref={attachRawFolderPicker} {...{webkitdirectory:'',directory:''}} multiple onChange={e=>{void uploadChosenDirectory(e.target.files);e.target.value='';}}/></>}
                  <button type="button" className="button secondary small-btn" disabled={!isDesktop ? !workerConnected||!!uploading||running : false} onClick={()=>isDesktop?void chooseFiles('raw'):rawFilePicker.current?.click()}><Plus size={15}/> Add files</button><button type="button" className="button secondary small-btn" disabled={!isDesktop ? !workerConnected||!!uploading||running : false} onClick={()=>isDesktop?void chooseFiles('rawFolder'):void chooseBrukerDirectory()}><Folder size={15}/> Add .d folder</button><button type="button" className="button secondary small-btn" disabled={!isDesktop} onClick={()=>void loadManifest()}><FileText size={15}/> Load manifest</button></div>
              </div>
              {!isDesktop && <><small className="field-foot">Add files / Add .d folder copies selected data to the local worker. For existing worker-readable raw data, use Add path instead to avoid a second disk copy. Bruker .d.zip archives are extracted by the worker (Python 3 required). For a .d folder, select it once and confirm Upload / Select Folder in Firefox, or drag the complete .d directory into the box above. .mzML.gz is not yet supported.</small>
                {uploading && <div role="status" className="field-foot">Uploading {uploading.name}: {uploading.percent}% {uploading.percent===100 && uploading.name.toLowerCase().endsWith('.d.zip')?'· validating and extracting .d archive…':''} <progress aria-label="Upload progress" max={100} value={uploading.percent}/></div>}</>}
              {!isDesktop&&<div className="web-worker-path"><label htmlFor="web-worker-path">Raw file path on the worker machine</label><div className="input-with-button"><input id="web-worker-path" aria-label="Raw path on worker" placeholder="/datasets/run.mzML" value={webInput} onChange={event=>setWebInput(event.target.value)} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();addWorkerPath();}}}/><button type="button" className="button secondary" onClick={addWorkerPath}>Add path</button></div><small>Existing direct inputs only (.mzML, .raw when supported, .d directories); choose .d.zip using Add files. Worker verifies paths and limits access to its data root.</small></div>}
              {!isDesktop&&!config.rawFiles.length&&<small className="field-foot" role="status">No raw DIA inputs selected. Use Add files, Add .d folder, or Add path.</small>}
              {config.rawFiles.length>0&&<div className="file-list" aria-label="Selected raw input paths">{config.rawFiles.map(path=>{
                const format=detectFormat(path,'raw');
                return <div className="file-item" key={path}><FileArchive size={17}/><div><strong title={path}>{path.split(/[\\/]/).pop()}</strong><span title={path}>{path}</span>{format&&<em>{format.handling==='direct'?'Direct input':`Prepare: ${format.handling.replaceAll('_',' ')}`}</em>}</div><button className="icon-button" type="button" title="Remove input" aria-label={`Remove ${path}`} onClick={()=>set('rawFiles', config.rawFiles.filter(x=>x!==path))}><X size={17}/></button></div>
              })}</div>}
              <small className="field-foot">Supports future formats through a shared format registry. Vendor support depends on the OpenDIA build.</small>
            </Field>
            <div data-tour="analysis-reference"><Field label="Proteome database or spectral library" hint="One input"><div className="input-with-button"><input value={config.reference} onChange={e=>set('reference',e.target.value)} placeholder="/path/to/database.fasta or library.pqp" aria-label="FASTA or spectral library path"/>{!isDesktop && <input hidden type="file" ref={referencePicker} accept=".fasta,.pqp,.oswpq,.tsv,.traml" onChange={e=>{void uploadChosenFiles('reference',e.target.files);e.target.value='';}}/>}
              <button type="button" className="button secondary icon-and-text" disabled={!isDesktop ? !workerConnected||!!uploading||running : false} onClick={()=>isDesktop?void chooseFiles('reference'):referencePicker.current?.click()}><FolderOpen size={16}/> Browse</button></div>
              {!isDesktop&&<small className="field-foot">Browse uploads a private copy of the FASTA/PQP; alternatively, enter an existing absolute reference path under the worker data root to avoid duplication.</small>}
              {config.reference&&<small className="field-foot">{detectFormat(config.reference,'reference')?.description??'Unrecognized reference format'}</small>}
            </Field></div>
          </div>
          <div className="work-card" data-tour="analysis-settings">
            <div className="card-title"><span className="section-number">2</span><div><h2>Analysis settings</h2><p>Recommended defaults from the OpenDIA workflow.</p></div></div>
            <Field label="Output directory"><div className="input-with-button"><input value={isDesktop?config.outputDir:(workerInfo?.outputRoot||'')} disabled={!isDesktop} onChange={e=>set('outputDir',e.target.value)} placeholder="Assigned automatically by local worker" aria-label="Output directory"/><button className="button secondary icon-and-text" type="button" disabled={!isDesktop} onClick={()=>void chooseFiles('output')}><FolderOpen size={16}/> Browse</button></div></Field>
            <div className="two-col"><Field label="Library mode"><div className="select-wrap"><select value={config.libraryMode} onChange={e=>set('libraryMode',e.target.value as AnalysisConfig['libraryMode'])} aria-label="Library mode"><option value="auto">Automatic</option><option value="predicted">FASTA prediction</option><option value="prepared_pqp">Prepared PQP</option><option value="transition_list">Transition list</option></select><ChevronDown size={15}/></div></Field>
            <Field label="Working format"><div className="select-wrap"><select value={config.workingFormat} onChange={e=>set('workingFormat',e.target.value as AnalysisConfig['workingFormat'])}><option value="sqlite">SQLite / OSW</option><option value="parquet">Parquet / OSWPQ</option></select><ChevronDown size={15}/></div></Field></div>
            <div className="two-col"><Field label="Ion mobility"><div className="select-wrap"><select value={config.ionMobility} onChange={e=>set('ionMobility',e.target.value as AnalysisConfig['ionMobility'])}><option value="auto">Automatic</option><option value="disabled">Disabled</option></select><ChevronDown size={15}/></div></Field>
            <Field label="CPU threads"><input type="number" min={0} step={1} value={config.threads??''} onChange={e=>set('threads',e.target.value===''?null:Number(e.target.value))} placeholder="Default (1); 0 = all" title="Blank = OpenDIA default (1); 0 = use all available cores" aria-label="Threads"/></Field></div>
            <label className="checkrow"><input type="checkbox" checked={config.keepIntermediates} onChange={e=>set('keepIntermediates',e.target.checked)}/><span>Keep intermediate files after successful analysis</span></label>
            <div className="subtle-separator"/>
            <div data-tour="analysis-executable"><Field label="OpenDIA executable" hint="Configured locally"><div className="input-with-button"><input value={isDesktop?config.executable:(workerInfo?.engine||'')} disabled={!isDesktop} onChange={e=>set('executable',e.target.value)} placeholder="Configured by local worker" aria-label="OpenDIA executable path"/><button type="button" className="button secondary icon-and-text" disabled={!isDesktop} onClick={()=>void chooseFiles('executable')}><FolderOpen size={16}/> Browse</button></div></Field></div>
          </div>
        </div>
        <section className="work-card below-card" data-tour="analysis-scientific"><button className="expander" type="button" aria-expanded={showCommon} onClick={()=>setShowCommon(!showCommon)}>
          <div><Settings2 size={18}/><span><strong>Common scientific parameters</strong><small>Overrides are optional; blank numeric fields use OpenDIA defaults</small></span></div>
          <ChevronDown className={showCommon?'rotated':''} size={19}/></button>
          {showCommon && <div className="advanced-body">
            <div className="two-col">
              <NumberSetting label="RT extraction window (seconds; -1 = full run)" value={config.rtWindow} onChange={v=>set('rtWindow',v)} placeholder="OpenDIA default (600)"/>
              <NumberSetting label="Maximum concurrent SWATH maps (-1 = automatic)" value={config.maxConcurrentSwaths} onChange={v=>set('maxConcurrentSwaths',v)} placeholder="OpenDIA default (-1)" step={1}/>
              <Field label="MS1 extraction window"><div className="mz-input"><input aria-label="MS1 extraction window" type="number" min={0} step="any" value={config.ms1MzWindow ?? ''} placeholder="OpenDIA default (50)" onChange={e=>set('ms1MzWindow',e.target.value===''?null:Number(e.target.value))}/><select aria-label="MS1 extraction unit" value={config.ms1MzUnit} onChange={e=>set('ms1MzUnit',e.target.value as 'ppm'|'Th')}><option value="ppm">ppm</option><option value="Th">Th</option></select></div></Field>
              <Field label="MS2 extraction window"><div className="mz-input"><input aria-label="MS2 extraction window" type="number" min={0} step="any" value={config.ms2MzWindow ?? ''} placeholder="OpenDIA default (50)" onChange={e=>set('ms2MzWindow',e.target.value===''?null:Number(e.target.value))}/><select aria-label="MS2 extraction unit" value={config.ms2MzUnit} onChange={e=>set('ms2MzUnit',e.target.value as 'ppm'|'Th')}><option value="ppm">ppm</option><option value="Th">Th</option></select></div></Field>
            </div>
            <div className="two-col">
              <Field label="Filtered results format"><div className="select-wrap"><select value={config.resultFormat} onChange={e=>set('resultFormat',e.target.value as AnalysisConfig['resultFormat'])}><option value="tsv">TSV (default)</option><option value="parquet">Parquet</option></select><ChevronDown size={15}/></div></Field>
              <div className="common-checks"><label className="checkrow"><input type="checkbox" checked={config.writeChromatograms} onChange={e=>set('writeChromatograms',e.target.checked)}/> Save extracted chromatograms</label>
                <label className="checkrow"><input type="checkbox" checked={config.writeMobilograms} onChange={e=>set('writeMobilograms',e.target.checked)}/> Save ion mobilograms</label></div>
            </div>
            <p className="muted small">FASTA / PeptDeep prediction (values optional):</p>
            <div className="two-col">
              <NumberSetting label="Collision energy (NCE)" value={config.predictionNce} onChange={v=>set('predictionNce',v)} placeholder="OpenDIA default (30)" min={0} max={100}/>
              <Field label="PeptDeep instrument"><div className="select-wrap"><select value={config.instrumentIndex ?? ''} onChange={e=>set('instrumentIndex',e.target.value===''?null:Number(e.target.value))}>
                <option value="">OpenDIA default</option><option value="0">QE (0)</option><option value="1">Lumos (1)</option><option value="2">timsTOF (2)</option><option value="3">SciexTOF (3)</option><option value="4">ThermoTOF (4)</option><option value="7">Other / unknown (7)</option>
                </select><ChevronDown size={15}/></div></Field>
            </div><small className="field-foot">OpenDIA performs calibration and can estimate extraction windows. These controls set requested values, which calibration may adapt.</small>
          </div>}
        </section>
        <section className="work-card below-card"><button className="expander" type="button" aria-expanded={showAdvanced} onClick={()=>setShowAdvanced(!showAdvanced)}><div><Settings2 size={18}/><span><strong>Advanced parameters</strong><small>Pass additional OpenDIA CLI options (no shell expansion)</small></span></div><ChevronDown className={showAdvanced?'rotated':''} size={19}/></button>
          {showAdvanced&&<div className="advanced-body"><textarea rows={4} spellCheck={false} aria-label="Advanced OpenDIA arguments" value={config.extraArgs} onChange={e=>set('extraArgs',e.target.value)} placeholder={'-TargetedDataExtraction:write_debug_files true\n-TargetedDataExtraction:readOptions cache'}/><small>Input, reference, output and INI options are managed by the GUI and cannot be overridden here. Parameters are tokenized and passed directly to OpenDIA, not to a shell.</small></div>}
        </section>
        <section className="work-card below-card" data-tour="analysis-preview"><button type="button" className="expander" aria-expanded={showPreview} onClick={()=>setShowPreview(!showPreview)}><div><Terminal size={19}/><span><strong>Command preview</strong><small>Shows the requested parameters; staging may change input paths.</small></span></div><ChevronDown className={showPreview?'rotated':''} size={19}/></button>{showPreview&&<div className="advanced-body">{preview.error?<p className="inline-error">{preview.error}</p>:<><pre className="command-preview">{preview.text}</pre><button className="button secondary small-btn" type="button" onClick={()=>void copyPreview()}><ClipboardCopy size={15}/> Copy preview</button></>}</div>}</section>
        {rawSupportsWarning&&<div className="alert amber"><TriangleAlert size={19}/><span>Some inputs require a vendor-enabled OpenDIA build (.raw or Bruker .d). The GUI recognises them but cannot guarantee that the selected executable supports them.</span></div>}
        {error&&<div className="alert error" role="alert"><TriangleAlert size={19}/><span>{error}</span><button type="button" title="Dismiss error" onClick={()=>setError('')}><X size={16}/></button></div>}
        {notice&&<div className="alert info" role="status"><CheckCircle2 size={19}/><span>{notice}</span><button type="button" title="Dismiss notice" onClick={()=>setNotice('')}><X size={16}/></button></div>}
        <section className="run-panel" data-tour="analysis-run"><div><div className="run-status"><StatusSymbol status={status}/><strong>{running?'Analysis in progress':status==='completed'?'Analysis completed':status==='failed'?'Analysis failed':status==='cancelled'?'Analysis cancelled':runBlocker?'Analysis setup incomplete':'Ready to run'}</strong></div><p role={!running&&status==='idle'&&runBlocker?'status':undefined}>{running?'Follow progress and logs below.':status==='idle'?(runBlocker??'All required inputs are ready. Review the command and run OpenDIA.'):'See execution log below for details.'}</p></div><div className="run-buttons">{status==='completed' && (isDesktop||workerResultAvailable) && <button className="button secondary" type="button" onClick={()=>{if(isDesktop)setWorkspace('Results');else void exploreWorkerResults();}}>Explore results</button>}{status==='completed'&&!isDesktop&&!workerResultAvailable&&<span className="muted small">No single .results.tsv produced. Open the output directory on the worker machine.</span>}{running?<button className="button cancel" type="button" onClick={()=>void cancel()}><Square size={16}/> Cancel analysis</button>:<button className="button primary" type="button" disabled={!!runBlocker} title={runBlocker??'Start OpenDIA analysis'} onClick={()=>void start()}><Play size={16} fill="currentColor"/> Run analysis <ArrowRight size={17}/></button>}</div></section>
        {(logs.length>0||running||!!logPath)&&<section className={`work-card log-card ${logDetached?'log-popout':''}`} aria-label="Execution log viewer"><div className="log-heading"><div><Terminal size={18}/><strong>Execution log</strong>{jobId&&<small>{jobId}</small>}</div><div className="log-actions"><button type="button" className="text-button" disabled={!logPath} onClick={()=>void exportLog()}><Save size={14}/> Save log…</button><button type="button" className="text-button" onClick={()=>{setLogs([]);setLatestProgress(null);}}>Clear view</button><button type="button" className="text-button" aria-label={logDetached?'Dock log':'Detach log'} title={logDetached?'Dock log':'Expand to floating resizable window'} onClick={()=>setLogDetached(!logDetached)}>{logDetached?<Minimize2 size={15}/>:<Maximize2 size={15}/>} {logDetached?'Dock':'Expand'}</button></div></div>
          <div className="log-toolbar"><label className="log-search"><Search size={15}/><input aria-label="Search execution log" value={logQuery} onChange={e=>setLogQuery(e.target.value)} placeholder="Search log…" /></label><select aria-label="Filter log source" value={logKind} onChange={e=>setLogKind(e.target.value as LogKind)}><option value="all">All messages</option><option value="stdout">stdout</option><option value="stderr">stderr</option><option value="warnings">Warnings / errors</option><option value="gui">GUI / status</option></select><label className="log-progress-toggle"><input type="checkbox" checked={showProgress} onChange={e=>setShowProgress(e.target.checked)}/> Show percentage updates</label></div>
          <div className="log-meta"><span>{visibleLogs.length} shown / {logs.length} buffered{!showProgress&&hiddenProgress>0?` · ${hiddenProgress} progress updates hidden`:''} · complete file {logPath?'saved on disk':!isDesktop&&jobId?'saved in worker output directory':'not yet available'}</span>{latestProgress!==null&&running&&<strong>Latest progress: {latestProgress.toFixed(1)}%</strong>}</div>
          <div className="log-body" role="log" aria-live="off">{visibleLogs.length?visibleLogs.map((line,i)=><div key={i}>{line}</div>):<div className="log-empty">No matching messages. Adjust the search or filters.</div>}</div></section>}
      </div>: workspace==='History'?<div className="content"><div className="page-head" data-tour="history-overview"><div><p className="eyebrow">LOCAL JOBS</p><h1>Run history</h1><p>Jobs started in the current GUI session.</p></div></div><div className="work-card" data-tour="history-list">{recent.length===0?<p className="muted">No jobs started in this session.</p>:recent.map(j=><div className="history-row" key={j.id}><History size={17}/><div><strong>{j.id}</strong><span>{j.date} · {j.outputDir}</span></div><Chip kind={j.status==='completed'?'success':j.status==='failed'?'warning':'neutral'}>{j.status}</Chip>{j.status==='completed'&&<button type="button" className="button secondary small-btn" onClick={()=>{setCompletedOutput({jobId:j.id,outputDir:j.outputDir});setWorkspace('Results');}}>Results</button>}</div>)}</div></div>:workspace==='Results'?null:workspace==='Chromatograms'?null:workspace==='Assistant'?null:<div className="content"><div className="page-head"><div><p className="eyebrow">OPEN DIA WORKSPACE</p><h1>{workspace}</h1><p>Scientific tools in one extensible application.</p></div></div><div data-tour="libraries-overview"><ComingSoon page={workspace}/></div></div>}
      {/* Preserve manual search, loaded traces, zoom and legend state across workspace switches. */}
      <div style={{display:workspace==='Chromatograms'?'block':'none'}}><ChromatogramViewer workerRoot={completedOutput?.outputDir||''} scienceAvailable={!isDesktop&&!!workerInfo?.scienceAvailable&&workerConnected}/></div>
      <div style={{display:workspace==='Assistant'?'block':'none'}}>{capabilities.nativeAssistant?<AssistantWorkspace config={config} status={status} result={resultData} logs={logs}/>:<section className="content"><div className="work-card web-preview-disabled"><Bot size={28}/><h2>AI Assistant requires the desktop app</h2><p>The web preview does not connect to your local Ollama service or transmit scientific results to an AI provider. A permissioned web AI service is a separate milestone.</p></div></section>}</div>
      <div style={{display:workspace==='Results'?'block':'none'}}><ResultsExplorer data={resultData} setData={setResultData} fileName={resultFileName} setFileName={setResultFileName} linkedRun={completedOutput} workerConnected={!isDesktop&&workerConnected} scienceAvailable={!isDesktop&&!!workerInfo?.scienceAvailable&&workerConnected}/></div>
    </main>
    {tourMode&&<GuidedTour key={`${tourMode}-${tourTab}`} steps={tourSteps} tab={workspace} onTabChange={setWorkspace} onClose={()=>setTourMode(null)}/>}
    {showHelp && <HelpBrowser executable={config.executable} onClose={()=>setShowHelp(false)}/>}
  </div>;
}
