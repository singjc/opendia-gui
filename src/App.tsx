import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode, DragEvent } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import {
  Activity, ArrowRight, BookOpen, Bot, CheckCircle2, ChevronDown, CircleHelp,
  ClipboardCopy, Download, FileArchive, FilePlus2, Folder, FolderOpen, History,
  Library, LoaderCircle, Play, Plus, Settings2, Square, Terminal,
  Trash2, TriangleAlert, X, ChartNoAxesCombined, Save, Search, FileText, Maximize2, Minimize2, Server
} from 'lucide-react';
import { buildArgs, formatCommand, splitArgs, validateAdvanced, migrateConfig, referenceFlag, numberError, DEFAULT_CONFIG, ENZYMES, NUMBER_LIMITS, type AnalysisConfig, type NumberField } from './command.ts';
import ModificationSettings from './ModificationSettings.tsx';
import { detectFormat } from './formats.ts';
import { parseHelp, filterHelp, helpDefaultArgument, type HelpSection } from './help.ts';
import WorkerPathPicker from './WorkerPathPicker.tsx';
import {filterLogLines, progressPercent, nextRunTimes, elapsedLabel, NO_RUN_TIMES, type LogKind, type RunTimes} from './logs.ts';
import SystemUsagePanel from './SystemUsagePanel.tsx';
import ConnectWorkerDialog from './ConnectWorkerDialog.tsx';
import {hadHostedLink, hostedWorker, workerReachable} from './workerLink.ts';
import ResultsExplorer from './ResultsExplorer.tsx';
import ChromatogramViewer from './ChromatogramViewer.tsx';
import AssistantWorkspace from './AssistantWorkspace.tsx';
import GuidedTour from './GuidedTour.tsx';
import {fullTour, tourFor} from './guidedTour.ts';
import opendiaLogo from './assets/opendia-logo.svg';
import type {ResultData} from './results.ts';
import {connectWorker, startWorkerJob, pollWorkerJob, cancelWorkerJob, uploadWorkerFile, uploadWorkerDirectory, collectDroppedBrukerDirectory, browserRunBlocker, listWorkerHistory, forgetWorkerHistory, deleteWorkerHistoryFiles, readWorkerHistoryLog, suggestedThreads, storeInstrumentsFor} from './webAnalysis.ts';
import type {BrukerMember, PersistedWorkerJob, LocalWorkerStatus} from './webAnalysis.ts';
import {EngineInstallPanel} from './EngineInstall.tsx';
import {PredictionStoreHint, PredictionStorePanel, usePredictionStore} from './PredictionStore.tsx';
import {UpdateBanner, useUpdateNotices} from './Updates.tsx';
import {GetOpenDIA} from './GetOpenDIA.tsx';
import {loadUpdateSettings, saveUpdateSettings} from './updates.ts';
import {FastaDownloadPanel} from './FastaDownload.tsx';
import {resultText, type FastaResult} from './fastaDownload.ts';
import { platformCapabilities } from './browserPreview.ts';
import {browserHelp,browserManifest,browserSelectResults,browserNativeDialog,browserValidateSavedInputs,browserSystemUsage,browserTelemetryInfo,browserSendTelemetry} from './webControl.ts';
import {buildRecord, loadTelemetrySettings, newLogStats, saveTelemetrySettings, scanLog, type LogStats, type TelemetryRecord} from './telemetry.ts';
import {UsageNotice, UsageStatistics} from './UsageStatistics.tsx';
import {isSystemUsage} from './systemUsage.ts';
import engineInfo from '../engine/engine.json' with { type: 'json' };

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
  return <section className="coming-soon"><div className="coming-icon"><Icon size={28}/></div><Chip>Planned workspace</Chip><h2>{entry.title}</h2><p>{entry.body}</p><div className="planned-features">{entry.points.map(p=><div key={p}><CheckCircle2 size={15}/>{p}</div>)}</div><p className="muted small">Coming in a future version.</p></section>;
}

/** One titled part of Scientific settings. A line separates it from the part above. */
function SettingsGroup({title, hint, children}: {title:string; hint:string; children:ReactNode}) {
  return <section className="settings-group"><h3>{title}</h3><p className="muted small">{hint}</p>{children}</section>;
}

/**
 * A number setting with the limits of NUMBER_LIMITS (src/command.ts). Keys that cannot give an allowed value (a minus
 * sign, an exponent, a decimal point in a whole number) are ignored, and a value out of range shows its error below
 * the field. The analysis does not start while a field has an error.
 */
function NumberSetting({label, field, config, set, placeholder}: {
  label: string; field: NumberField; config: AnalysisConfig;
  set: <K extends keyof AnalysisConfig>(field: K, value: AnalysisConfig[K]) => void; placeholder: string;
}) {
  const {min, max, integer} = NUMBER_LIMITS[field];
  const value = config[field];
  const error = numberError(field, value, config);
  const id = `number-${field}`;
  return <Field label={label}><input type="number" value={value ?? ''} min={min} max={max} step={integer ? 1 : 'any'} inputMode={integer ? 'numeric' : 'decimal'}
    placeholder={placeholder} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : undefined}
    onChange={e => set(field, e.target.value === '' ? null : Number(e.target.value))}/>
    {error && <small id={`${id}-error`} className="field-error" role="alert">{error}</small>}</Field>;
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
  // Usage statistics: the settings of the running analysis and the numbers from its log.
  const [telemetry,setTelemetry] = useState(()=>loadTelemetrySettings());
  const [updateSettings,setUpdateSettings] = useState(()=>loadUpdateSettings());
  const [telemetryHost,setTelemetryHost] = useState<{os:string;arch:string;disabled:boolean}|null>(null);
  const [sentRecord,setSentRecord] = useState<TelemetryRecord|null>(null);
  const [showUsage,setShowUsage] = useState(false);
  const telemetryRun = useRef<{jobId:string|null;config:AnalysisConfig;stats:LogStats;startedAt:number;seen:number}|null>(null);
  const reportRun = useRef<(status:string)=>void>(()=>{});
  const [completedOutput,setCompletedOutput] = useState<{jobId:string; outputDir:string}|null>(()=>{
    try {return isDesktop ? JSON.parse(localStorage.getItem('opendia-gui-latest-output-v1')||'null') : null;} catch {return null;}
  });
  const [showAdvanced,setShowAdvanced] = useState(false);
  const [showPreview,setShowPreview] = useState(false);
  const [showCommon,setShowCommon] = useState(false);
  const [showHelp,setShowHelp] = useState(false);
  const [showConnect,setShowConnect] = useState(false);
  const [logPath,setLogPath] = useState('');
  const [logQuery,setLogQuery] = useState('');
  const [logKind,setLogKind] = useState<LogKind>('all');
  const [showProgress,setShowProgress] = useState(false);
  const [latestProgress,setLatestProgress] = useState<number|null>(null);
  const [logDetached,setLogDetached] = useState(false);
  // Submit and end time of the analysis in the log; clock ticks each second while it runs.
  const [runTimes,setRunTimes] = useState<RunTimes>(NO_RUN_TIMES);
  const [clock,setClock] = useState(()=>Date.now());
  // Keep loaded results when switching workspaces.
  const [resultData,setResultData] = useState<ResultData|null>(null);
  const [resultFileName,setResultFileName] = useState('');
  const [resultSelectionNonce,setResultSelectionNonce] = useState(0);
  const [bundledExecutable,setBundledExecutable] = useState('');
  const workerToken = ''; // Automatic HttpOnly cookie from same-origin local worker.
  const [workerConnected,setWorkerConnected] = useState(false);
  // The first connection attempt has ended (the web version shows the install panel only then, without a flash).
  const [connectTried,setConnectTried] = useState(false);
  const [workerInfo,setWorkerInfo] = useState<LocalWorkerStatus|null>(null);
  // CPU count of the machine that runs OpenDIA: the desktop itself, or the local worker.
  const detectedCpus = isDesktop ? (navigator.hardwareConcurrency || 0) : workerInfo ? (workerInfo.cpuCount ?? navigator.hardwareConcurrency ?? 0) : null;
  const defaultThreads = detectedCpus===null ? null : suggestedThreads(detectedCpus);
  useEffect(()=>{if(defaultThreads!==null)setConfig(c=>c.threads===null?{...c,threads:defaultThreads}:c);},[defaultThreads]);
  const [workerPicker,setWorkerPicker] = useState<'raw'|'reference'|'output'|'fastaFolder'|null>(null);
  const fastaFolderAnswer = useRef<((folder:string|null)=>void)|null>(null);
  const [referenceSource,setReferenceSource] = useState<'file'|'uniprot'>('file');
  const [downloadedFasta,setDownloadedFasta] = useState<FastaResult|null>(null);
  async function chooseFastaFolder():Promise<string|null> {
    if (isDesktop) {
      const folder = await open({directory:true, multiple:false, title:'Choose where to save the FASTA file'});
      return typeof folder==='string' ? folder : null;
    }
    // The web version uses its own file dialog: OpenDIA may run on another computer (docs/REMOTE.md).
    return new Promise(resolve=>{fastaFolderAnswer.current=resolve;setWorkerPicker('fastaFolder');});
  }
  const browserProfilePicker=useRef<HTMLInputElement>(null);
  const manifestPicker = useRef<HTMLInputElement>(null);
  const [uploading,setUploading] = useState<{name:string;percent:number}|null>(null);
  const onWorkerOrigin=!isDesktop && workerReachable();

  const set = <K extends keyof AnalysisConfig>(field:K, value:AnalysisConfig[K])=>setConfig(prev=>({...prev,[field]:value}));
  const running = status === 'running' || status === 'preparing';
  // The prefilled prediction store of the OpenDIA in use (desktop: bundled or chosen engine; web: the worker's).
  const predictionStore = usePredictionStore(isDesktop, config.executable, isDesktop || (workerConnected && !!workerInfo?.engineInstalled), `${workerInfo?.engineVersion ?? ''}|${workerInfo?.engineInstall?.state ?? ''}`);
  const storeNeeded = storeInstrumentsFor(config.rawFiles, config.fastaInstrument);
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
        if (!workerInfo.crossRunIpfSettings && (!config.crossRunRt || config.ipfEnabled)) throw new Error('Update the worker to use the selected cross-run or peptidoform settings.');
        if (!config.rawFiles.length || !config.reference.trim()) return {text:'Select DIA data and a reference to preview the command.',error:''};
        const workerConfig = {...config, executable:workerInfo.engine||'OpenDIA', outputDir:`${config.outputDir.trim()?((/^(?:\/|[A-Za-z]:[\\/])/.test(config.outputDir)?config.outputDir:workerInfo.outputRoot+'/'+config.outputDir)):workerInfo.outputRoot}/<job-id>`};
        const args = buildArgs(workerConfig);
        if (args.length > 192) throw new Error('Command exceeds the 192-token worker limit.');
        return {text:`Preview only — the worker assigns a unique job output directory.\n${formatCommand(workerConfig.executable,args)}`,error:''};
      }
      return {text:formatCommand(config.executable,buildArgs(config)),error:''};
    } catch(e) {return {text:'',error:(e as Error).message};}
  },[config,workerConnected,workerInfo]);
  const runBlocker = isDesktop ? (preview.error || null) : browserRunBlocker({
    connected:workerConnected && !!workerInfo, uploading:!!uploading, engineInstalled:workerInfo?.engineInstalled,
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
        if (telemetryRun.current) scanLog(telemetryRun.current.stats, item.message);
        setLogs(prev=>[...prev.slice(-1499), item.message]);
      } else {
        if (['preparing','running','completed','failed','cancelled'].includes(item.status)) {
          setStatus(item.status as JobStatus);
          setRunTimes(prev=>nextRunTimes(prev,{status:item.status},Date.now()));
        }
        setLogs(prev=>[...prev.slice(-1499), `[${item.status}] ${item.message}`]);
        if (item.status === 'failed') setError(item.message);
        if (item.status === 'completed') {
          const outputDir = jobOutputs.current.get(item.jobId);
          if (outputDir) setCompletedOutput({jobId:item.jobId,outputDir});
        }
        if (['completed','failed','cancelled'].includes(item.status)) {
          reportRun.current(item.status);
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
        setRunTimes(prev=>nextRunTimes(prev,job,Date.now()));
        lastWorkerLogCount.current=job.logCount;
        const cleared=clearedLogJob.current?.id===job.id?clearedLogJob.current:null;
        setLogs(cleared?job.logs.slice(Math.max(0,cleared.at-(job.logCount-job.logs.length))):job.logs);
        const progress=job.logs.map(progressPercent).filter((n):n is number=>n!==null).at(-1);
        const run=telemetryRun.current;
        if(run?.jobId===job.id){
          for(const line of job.logs.slice(job.logs.length-Math.min(job.logs.length,job.logCount-run.seen)))scanLog(run.stats,line);
          run.seen=job.logCount;
        }
        if(progress!==undefined)setLatestProgress(progress);
        if(job.status==='failed')setError(`OpenDIA stopped with an error (exit code ${job.exitCode}). The log below shows what went wrong.`);
        // Publish a completed run once; polling must not overwrite an older run chosen in History.
        if(job.status==='completed' && publishedCompletedWorkerJob.current!==job.id){
          publishedCompletedWorkerJob.current=job.id;
          setCompletedOutput({jobId:job.id,outputDir:job.outputDir});
        }
        if(['completed','failed','cancelled'].includes(job.status)){
          if(run?.jobId===job.id)reportRun.current(job.status);
          setRecent(prev=>prev.map(item=>item.id===job.id?{...item,status:job.status,outputDir:job.outputDir}:item));
        }
      }catch(error){if(active){setWorkerConnected(false);setError(`Lost the connection to OpenDIA: ${String(error)}`);}}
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
      setWorkerInfo(info);setWorkerConnected(true);setError('');setConnectTried(true);
      // Reattach after a browser reload: native job state lives in the worker.
      try{
        const job=await pollWorkerJob('');
        if(!active||!job)return;
        setJobId(job.id);setStatus(job.status);
        setRunTimes(nextRunTimes(NO_RUN_TIMES,job,Date.now()));
        // An older worker has no start time in the job: use the time of its history record.
        if(job.startedAt==null)void listWorkerHistory().then(jobs=>{
          const created=Date.parse(jobs.find(item=>item.id===job.id)?.createdAt??'');
          if(active&&Number.isFinite(created))setRunTimes(prev=>prev.startedAt===null?{...prev,startedAt:created}:prev);
        }).catch(()=>{});
        lastWorkerLogCount.current=job.logCount;
        // Follow a running analysis again, so that its usage record is sent when it ends.
        if(job.status==='running'||job.status==='preparing')
          telemetryRun.current={jobId:job.id,config,stats:newLogStats(),startedAt:job.startedAt??Date.now(),seen:job.logCount-job.logs.length};
        const cleared=clearedLogJob.current?.id===job.id?clearedLogJob.current:null;
        setLogs(cleared?job.logs.slice(Math.max(0,cleared.at-(job.logCount-job.logs.length))):job.logs);
        if(job.status==='completed'){publishedCompletedWorkerJob.current=job.id;setCompletedOutput({jobId:job.id,outputDir:job.outputDir});}
      }catch{/* Empty worker history is normal. */}
      setWorkspace(current=>current==='Results'?'Analysis':current);
    }).catch(error=>{if(active){setWorkerInfo(null);setWorkerConnected(false);setConnectTried(true);setError(error instanceof Error?error.message:String(error));}});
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
        ? `Added ${selected.length} run${selected.length===1?'':'s'}.`
        : 'Library added.');
      setError('');
    }catch(error){setError(`Could not add the file: ${String(error)}`);}
    finally{setUploading(null);}
  }
  async function uploadChosenDirectory(files:FileList|BrukerMember[]|null){
    if(!files?.length||!workerConnected||uploading||running)return;
    try{
      setUploading({name:'Bruker .d folder',percent:0});
      const path=await uploadWorkerDirectory(workerToken,[...files],fraction=>setUploading({name:'Bruker .d folder',percent:Math.round(fraction*100)}));
      setConfig(prev=>({...prev,rawFiles:[...new Set([...prev.rawFiles,path])]}));
      setNotice('Bruker .d folder added.');
      setError('');
    }catch(error){setError(`Could not add the folder: ${String(error)}`);}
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
      }catch(error){setError(`Could not add the folder: ${String(error)}`);}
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
      setNotice(kind==='output'?'Results folder selected.':kind==='reference'?'Library selected.':`Added ${paths.length} run${paths.length===1?'':'s'}.`);
      setError('');
    }catch(e){
      // Native OS dialogs can be unavailable on headless machines or Linux without
      // a dialog helper. Preserve the existing safe worker directory browser.
      const reason=(e instanceof Error?e.message:String(e)).replace(/^Error:\s*/,'').replace(/\.+$/,'');
      setError(`${reason}. You can also use the built-in folder browser.`);
      setWorkerPicker(kind==='output'?'output':kind==='reference'?'reference':'raw');
    }
  }
  function chooseExistingWorkerPath(path:string){
    // Functional update: the file dialog adds several runs one after the other.
    if(workerPicker==='raw')setConfig(prev=>({...prev,rawFiles:[...new Set([...prev.rawFiles,path])]}));
    if(workerPicker==='reference')set('reference',path);
    if(workerPicker==='output')set('outputDir',path);
    if(workerPicker==='fastaFolder'){fastaFolderAnswer.current?.(path);fastaFolderAnswer.current=null;}
    setError('');
    setNotice(workerPicker==='raw'?'Runs added.':workerPicker==='reference'?'Library selected.':workerPicker==='output'?'Results folder selected.':'');
  }
  async function showHistoryResults(item:RecentJob){
    try{
      if(isDesktop)setCompletedOutput({jobId:item.id,outputDir:item.outputDir});
      else {
        // The native science bridge is scoped to the worker's selected job.
        // Selecting only React state would leave science reading the previous job.
        const selected=await browserSelectResults(item.outputDir);
        setJobId(selected.job.id);setStatus('completed');setRunTimes(NO_RUN_TIMES);
        publishedCompletedWorkerJob.current=selected.job.id;
        setCompletedOutput({jobId:selected.job.id,outputDir:selected.job.outputDir});
      }
      setResultSelectionNonce(value=>value+1);setWorkspace('Results');setError('');
    }catch(e){setError(`Could not open these results: ${String(e)}`);}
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
      setNotice('Removed from History. The files were kept.');
      setHistoryFeedback('Removed from History. The files were kept.');setError('');
    }catch(e){setError(`Could not remove the entry: ${String(e)}`);setHistoryFeedback(`Could not remove the entry: ${String(e)}`);}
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
        if(status!=='running'&&status!=='preparing'){setStatus('idle');setJobId(null);setLogs([]);setRunTimes(NO_RUN_TIMES);}
      }
      if(jobId===item.id){setJobId(null);setStatus('idle');setLogs([]);setRunTimes(NO_RUN_TIMES);}
      setDeleteCandidate(null);setDeleteConfirmation('');
      setNotice('Results folder deleted and removed from History.');
      setHistoryFeedback('Results folder deleted.');setError('');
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
    catch(e){setError(`Could not read the log: ${String(e)}`);}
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
    // The web version opens its own file dialog. A system dialog would open on the screen of the computer that
    // runs OpenDIA, which is not this screen when OpenDIA runs on a workstation or cluster.
    else if (workerConnected && !running && !uploading) setWorkerPicker(kind==='rawFolder'?'raw':kind);
  }

  async function chooseFiles(kind:'raw'|'reference'|'rawFolder'|'output'|'executable') {
    if (!isDesktop) { setNotice('Choosing files needs the desktop app or OpenDIA running on this computer.'); return; }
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
      setNotice(`Added ${files.length} runs from the list.`); setError('');
    } catch(e) {setError(String(e));}
  }
  async function loadBrowserManifest(file:File|undefined){
    if(!file||!workerConnected||running)return;
    try{
      if(file.size>60_000)throw new Error('Manifest exceeds 60 KB; split large lists.');
      const files=await browserManifest(file.name,await file.text());
      set('rawFiles',[...new Set([...config.rawFiles,...files])]);
      setNotice(`Added ${files.length} runs from the list.`);setError('');
    }catch(e){setError(`File list: ${String(e)}`);}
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
      setNotice(`Settings saved to ${path}`);setError('');
    } catch(e) {setError(String(e));}
  }
  async function loadProfile() {
    if(running)return;
    if(!isDesktop){browserProfilePicker.current?.click();return;}
    try {
      const path = await open({title:'Load OpenDIA analysis profile',filters:[{name:'OpenDIA analysis profile',extensions:['json']}]});
      if (!path || Array.isArray(path)) return;
      const loaded = await invoke<AnalysisConfig>('load_profile',{path});
      setConfig(migrateConfig(loaded as unknown as Record<string, unknown>));setNotice(`Settings loaded from ${path}`);setError('');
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
        ? `Settings loaded. ${missing} saved file${missing===1?' was':'s were'} not found; add ${missing===1?'it':'them'} again.`
        : !checked.rawFiles.length||!checked.reference
          ? 'Settings loaded. Add your runs and library before running.'
          : `Settings loaded with ${checked.rawFiles.length} run${checked.rawFiles.length===1?'':'s'} and the library.`);
      setError('');
    }catch(e){setError(`Could not load settings: ${String(e)}`);}
  }
  function clearProfile() {
    if (running) return;
    setConfig({...DEFAULT,executable:config.executable,threads:defaultThreads});
    setNotice('Settings cleared.');setError('');
  }
  async function exportLog() {
    if (!isDesktop || !logPath) return;
    try {
      const path = await save({defaultPath:`opendia-${jobId ?? 'run'}.log`,filters:[{name:'Text log',extensions:['log','txt']}]});
      if (!path) return;
      await invoke('export_log',{path});
      setNotice(`Log saved to ${path}`);setError('');
    } catch(e) {setError(String(e));}
  }

  useEffect(()=>saveTelemetrySettings(telemetry),[telemetry]);
  useEffect(()=>saveUpdateSettings(updateSettings),[updateSettings]);
  const updates = useUpdateNotices({isDesktop, workerInfo:workerConnected?workerInfo:null, settings:updateSettings});
  useEffect(()=>{
    if(!isDesktop&&!workerConnected){setTelemetryHost(null);return;}
    let active=true;
    void (isDesktop?invoke<{os:string;arch:string;disabled:boolean}>('telemetry_info'):browserTelemetryInfo())
      .then(info=>{if(active)setTelemetryHost(info);}).catch(()=>{if(active)setTelemetryHost(null);});
    return ()=>{active=false;};
  },[workerConnected]);
  const telemetryRecord=(run:{config:AnalysisConfig;stats:LogStats;startedAt:number}, outcome:'ok'|'failed', system:{cpuCount?:number;memoryTotal?:number}={})=>buildRecord({
    config:run.config, stats:run.stats, outcome, settings:telemetry, mode:isDesktop?'desktop':'web', app:__APP_VERSION__,
    engine:isDesktop?(!run.config.executable||run.config.executable===bundledExecutable?engineInfo.version:'custom'):workerInfo?.engineVersion??null,
    elapsedSeconds:run.startedAt?(Date.now()-run.startedAt)/1000:null, system:{os:telemetryHost?.os, arch:telemetryHost?.arch, ...system},
  });
  // Send one record when an analysis ends. A cancelled analysis sends nothing. Errors never reach the user.
  reportRun.current=status=>{
    const run=telemetryRun.current;telemetryRun.current=null;
    if(!run||status==='cancelled'||!telemetry.enabled||!telemetryHost||telemetryHost.disabled)return;
    void (async()=>{
      const usage=await (isDesktop?invoke<unknown>('system_usage'):browserSystemUsage()).catch(()=>null);
      const record=telemetryRecord(run,status==='completed'?'ok':'failed',isSystemUsage(usage)?{cpuCount:usage.cpuCount,memoryTotal:usage.memoryTotal}:{});
      setSentRecord(record);
      await (isDesktop?invoke('send_telemetry',{record}):browserSendTelemetry(record)).catch(()=>{});
    })();
  };
  const usageRecord=useMemo(()=>sentRecord??telemetryRecord({config,stats:newLogStats(),startedAt:0},'ok'),[sentRecord,config,telemetry,telemetryHost,workerInfo,bundledExecutable]);

  async function start() {
    if (!isDesktop){
      if(!workerConnected){setError('OpenDIA is not running. Start it before running an analysis.');return;}
      clearedLogJob.current=null;publishedCompletedWorkerJob.current=null;setLogs([]);setLatestProgress(null);setError('');setNotice('');setStatus('preparing');setJobId(null);
      setRunTimes({startedAt:Date.now(),finishedAt:null,status:'preparing'});
      const run={jobId:null as string|null,config,stats:newLogStats(),startedAt:Date.now(),seen:0};
      telemetryRun.current=run;
      try{
        const id=await startWorkerJob(workerToken,config);
        run.jobId=id;
        setJobId(id);
        setRecent(prev=>[{id,date:new Date().toLocaleString(),status:'preparing',outputDir:'Worker job directory'},...prev].slice(0,20));
      }catch(error){setStatus('failed');setError(String(error));}
      return;
    }
    if (preview.error) {setError(preview.error);return;}
    clearedLogJob.current=null;setLogs([]);setLogPath('');setLatestProgress(null);setError('');setNotice('');
    setStatus('preparing');setRunTimes({startedAt:Date.now(),finishedAt:null,status:'preparing'});
    telemetryRun.current={jobId:null,config,stats:newLogStats(),startedAt:Date.now(),seen:0};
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
      setNotice('Cancelling…');
    }
    catch(e) {setError(String(e));}
  }
  async function copyPreview() {
    try {await navigator.clipboard.writeText(preview.text);setNotice('Command copied.');}
    catch(e) {setError(String(e));}
  }

  useEffect(()=>{
    if(!running)return;
    setClock(Date.now());
    const timer=window.setInterval(()=>setClock(Date.now()),1000);
    return ()=>window.clearInterval(timer);
  },[running]);
  const elapsed = elapsedLabel(runTimes, clock);
  const visibleLogs = useMemo(() => filterLogLines(logs, logQuery, logKind, showProgress), [logs, logQuery, logKind, showProgress]);
  const hiddenProgress = useMemo(() => logs.filter(line => progressPercent(line) !== null).length, [logs]);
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
      <SystemUsagePanel source={isDesktop?'desktop':workerConnected?'worker':null}/>
      <button type="button" className="sidebar-note tour-getting-started" onClick={()=>{setTourTab(workspace);setTourMode('all');}}><BookOpen size={18}/><div><strong>Guided tour</strong><span>A quick walk through each tab.</span></div></button>
      <button type="button" className="sidebar-connect" data-tour="connect" title="Open OpenDIA that runs on a workstation or cluster, through an SSH tunnel" onClick={()=>setShowConnect(true)}><Server size={14}/> Use another computer</button>
      <div className="sidebar-bottom"><span title={workerConnected&&workerInfo?.hostname?`OpenDIA runs on ${workerInfo.hostname}`:undefined}><Chip>{isDesktop?'Desktop':workerConnected?(workerInfo?.hostname||'Local'):'Preview'}</Chip></span><small>v{__APP_VERSION__}{updates.length>0&&<span className="update-dot" title="An update is available"/>}</small></div>
    </aside>

    <main className="main">
      <header className="topbar"><div className="breadcrumb">OpenDIA <span>/</span> <strong>{workspace==='Chromatograms'?'Raw data':workspace}</strong></div><div className="topbar-right"><span className={`dot ${running?'pulse':''}`}/>{running?'Analysis running':isDesktop||workerConnected?'Connected':'Not connected'}<button type="button" className="button secondary small-btn tour-launch" onClick={()=>{setTourTab(workspace);setTourMode('tab');}}><BookOpen size={15}/> Tour this tab</button><button type="button" data-tour="analysis-help" className="icon-button" title="All OpenDIA settings" aria-label="All OpenDIA settings" onClick={()=>setShowHelp(true)}><CircleHelp size={18}/></button></div></header>
      <UpdateBanner desktop={isDesktop} notices={updates} settings={updateSettings} onSettings={setUpdateSettings} workerInfo={workerConnected?workerInfo:null} onStatus={setWorkerInfo} busy={running}/>
      {!isDesktop && workspace==='Analysis' && !workerConnected && (!onWorkerOrigin || connectTried) &&
        <div className="get-opendia-wrap"><GetOpenDIA hadLink={hadHostedLink} onOtherComputer={()=>setShowConnect(true)}/></div>}
      {workspace==='Analysis'?<div className="content">
        <div className="page-head" data-tour="analysis-profile"><div><p className="eyebrow">ANALYSIS WORKSPACE</p><h1>New analysis</h1><p>Add your DIA runs and a protein database or spectral library, then press Run.</p></div><div className="profile-actions"><button type="button" className="button secondary small-btn" disabled={running} onClick={()=>void loadProfile()}><FolderOpen size={15}/> Load settings</button>
          <button type="button" className="button secondary small-btn" onClick={()=>void saveProfile()}><Save size={15}/> Save settings</button>
          <button type="button" className="button secondary small-btn" disabled={running} onClick={clearProfile}><Trash2 size={15}/> Clear</button>
          {running&&<Chip>Running</Chip>}{!isDesktop&&<input hidden ref={browserProfilePicker} type="file" accept=".json" onChange={e=>{void importBrowserProfile(e.target.files?.[0]);e.target.value='';}}/>}</div></div>
        <UsageNotice settings={telemetry} onChange={setTelemetry} onDetails={()=>{setShowUsage(true);window.setTimeout(()=>document.getElementById('usage-statistics')?.scrollIntoView({behavior:'smooth'}),0);}}/>
        <div className="content-columns">
          <div className="work-card" data-tour="analysis-inputs">
            <div className="card-title"><span className="section-number">1</span><div><h2>Input data</h2><p>Your DIA runs and a protein database (FASTA) or spectral library. Files are used where they are; nothing is uploaded.</p></div></div>
            <Field label="DIA runs" hint="One or more">
              <div className="drop-panel" onDragOver={e=>{if(!isDesktop&&workerConnected)e.preventDefault();}} onDrop={e=>{void dropRawData(e);}} aria-label="Choose or drop DIA raw files and Bruker .d folders">
                <FilePlus2 size={25} strokeWidth={1.6}/><strong>Add DIA runs</strong><span>mzML, Thermo .raw, Bruker .d, SCIEX .wiff and more{!isDesktop&&' · or drag and drop here'}</span>
                <div className="inline-actions">
                  {!isDesktop && <input hidden type="file" ref={manifestPicker} accept=".txt,.tsv,.json" onChange={e=>{void loadBrowserManifest(e.target.files?.[0]);e.target.value='';}}/>}
                  <button type="button" className="button secondary small-btn" disabled={!isDesktop&&(!workerConnected||!!uploading||running)} onClick={()=>void chooseAnalysisPath('raw')}><Plus size={15}/> Add files</button>
                  <button type="button" className="button secondary small-btn" disabled={!isDesktop&&(!workerConnected||!!uploading||running)} onClick={()=>void chooseAnalysisPath('rawFolder')}><Folder size={15}/> Add Bruker .d folder</button>
                  <button type="button" className="button secondary small-btn" disabled={!isDesktop&&!workerConnected||running} onClick={()=>void loadManifest()}><FileText size={15}/> Import file list</button>
                </div>
              </div>
              {!isDesktop && <>{uploading && <div role="status" className="field-foot">Copying {uploading.name}: {uploading.percent}% {uploading.percent===100 && uploading.name.toLowerCase().endsWith('.d.zip')?'· unpacking…':''} <progress aria-label="Upload progress" max={100} value={uploading.percent}/></div>}</>}
              {!isDesktop&&!config.rawFiles.length&&<small className="field-foot" role="status">No runs added yet.</small>}
            </Field>
            <div data-tour="analysis-reference"><Field label="Protein database or spectral library" hint="FASTA, PQP or Parquet">
              <div className="source-switch" role="tablist" aria-label="Where the protein database comes from">
                <button type="button" role="tab" aria-selected={referenceSource==='file'} className={referenceSource==='file'?'active':''} onClick={()=>setReferenceSource('file')}><FolderOpen size={14}/> Use a file</button>
                <button type="button" role="tab" aria-selected={referenceSource==='uniprot'} className={referenceSource==='uniprot'?'active':''} onClick={()=>setReferenceSource('uniprot')}><Download size={14}/> Download from UniProt</button>
              </div>
              {referenceSource==='file'?<><div className="input-with-button"><input value={config.reference} onChange={e=>set('reference',e.target.value)} placeholder="proteome.fasta or library.pqp" aria-label="FASTA or spectral library path"/>
              <button type="button" className="button secondary icon-and-text" disabled={!isDesktop&&(!workerConnected||!!uploading||running)} onClick={()=>void chooseAnalysisPath('reference')}><FolderOpen size={16}/> Browse…</button></div>
              {config.reference&&(downloadedFasta?.path===config.reference
                ?<small className="field-foot fasta-downloaded"><CheckCircle2 size={13}/> {resultText(downloadedFasta)}</small>
                :<small className="field-foot">{detectFormat(config.reference,'reference')?.description??'Unrecognised file type. Use a FASTA, PQP or Parquet library.'}</small>)}
              {config.reference&&referenceFlag(config.reference)==='-fasta'&&<PredictionStoreHint store={predictionStore} needed={storeNeeded} busy={running}/>}</>
              :null}
              <div hidden={referenceSource!=='uniprot'}><FastaDownloadPanel disabled={running||(!isDesktop&&!!uploading)} available={isDesktop||(workerConnected&&workerInfo?.scienceAvailable!==false)}
                unavailableReason={!isDesktop&&!workerConnected?'Start OpenDIA on this computer to download from UniProt.':'Downloading from UniProt needs the OpenDIA helper program, which is missing from this installation.'}
                chooseFolder={chooseFastaFolder}
                onDownloaded={result=>{set('reference',result.path);setDownloadedFasta(result);setReferenceSource('file');}}/></div>
            </Field></div>
          </div>
          <div className="work-card" data-tour="analysis-settings">
            <div className="card-title"><span className="section-number">2</span><div><h2>Analysis settings</h2><p>The defaults suit most experiments.</p></div></div>
            <Field label="Save results to"><div className="input-with-button"><input value={config.outputDir} onChange={e=>set('outputDir',e.target.value)} placeholder={isDesktop?'Results folder':'Default results folder'} aria-label="Output directory"/><button className="button secondary icon-and-text" type="button" disabled={!isDesktop&&(!workerConnected||running)} onClick={()=>void chooseAnalysisPath('output')}><FolderOpen size={16}/> Browse…</button></div>{!isDesktop&&<small className="field-foot">Each analysis gets its own subfolder.</small>}</Field>
            <div className="two-col">
            <Field label="CPU cores"><input type="number" min={0} step={1} inputMode="numeric" aria-invalid={!!numberError('threads',config.threads)} value={config.threads??''} onChange={e=>set('threads',e.target.value===''?null:Number(e.target.value))} placeholder={defaultThreads?`${defaultThreads} suggested (0 = all cores)`:'0 = all cores'} title={`How many CPU cores to use. 0 uses all of them.${detectedCpus?` This computer has ${detectedCpus}; the suggestion leaves 2 free.`:''}`} aria-label="Threads"/>{numberError('threads',config.threads)&&<small className="field-error" role="alert">{numberError('threads',config.threads)}</small>}</Field>
            <Field label="Result table format"><div className="select-wrap"><select aria-label="Report table format" value={config.outputFormat} onChange={e=>set('outputFormat',e.target.value as AnalysisConfig['outputFormat'])}><option value="tsv">TSV (opens in Excel)</option><option value="parquet">Parquet (compact)</option><option value="both">Both</option></select><ChevronDown size={15}/></div></Field></div>
            <label className="checkrow"><input type="checkbox" checked={config.peakmapsOut} onChange={e=>set('peakmapsOut',e.target.checked)}/><span>Save chromatograms and spectra so you can inspect each identification</span></label>
            <div className="subtle-separator"/>
            <div data-tour="analysis-executable"><Field label="OpenDIA program"><div className="input-with-button"><input value={isDesktop?config.executable:(workerInfo?.engine||'')} disabled={!isDesktop} onChange={e=>set('executable',e.target.value)} placeholder={isDesktop||workerInfo?.engineInstalled!==false?'Set when OpenDIA was started':'Not installed yet'} aria-label="OpenDIA executable path"/><button type="button" className="button secondary icon-and-text" disabled={!isDesktop} onClick={()=>void chooseFiles('executable')}><FolderOpen size={16}/> Browse</button></div>{!isDesktop&&workerConnected&&workerInfo&&<EngineInstallPanel info={workerInfo} onStatus={setWorkerInfo} busy={running}/>}</Field></div>
          </div>
        </div>
        {config.rawFiles.length>0&&<section className="work-card raw-files-card" data-tour="analysis-selected-inputs" aria-label="Selected DIA inputs">
          <div className="raw-file-summary"><div><strong>{config.rawFiles.length} run{config.rawFiles.length===1?'':'s'} added</strong><span>Inspect a run to check its data before analysing it.</span></div>
            <button type="button" className="button secondary small-btn" disabled={running} onClick={()=>set('rawFiles',[])}>Remove all</button></div>
          <div className="raw-file-table-scroll" role="region" tabIndex={0} aria-label={`Selected DIA input files (${config.rawFiles.length}), vertically scrollable`}>
            <table className="raw-file-table" aria-label="Selected DIA input file list">
              <thead><tr><th scope="col">#</th><th scope="col">File</th><th scope="col">Folder</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
              <tbody>{config.rawFiles.map((path,index)=>{
                const format=detectFormat(path,'raw');
                const basename=path.split(/[\\/]/).pop()||path;
                const folder=path.slice(0,Math.max(0,path.length-basename.length)).replace(/[\\/]$/,'')||'—';
                return <tr key={path}>
                  <td className="raw-file-row-number">{index+1}</td>
                  <td><div className="raw-file-name"><FileArchive size={16}/><strong title={path}>{basename}</strong></div></td>
                  <td className="raw-file-folder" title={folder}>{folder}</td>
                  <td className="raw-file-kind">{format?(format.handling==='direct'?'Ready':'Unpacked before the run'):'Unknown file type'}</td>
                  <td className="raw-file-action"><button className="button secondary small-btn" type="button" title={`Look at the spectra in ${basename}`} aria-label={`Inspect ${basename}`} onClick={()=>inspectSelectedRaw(path)}><Search size={13}/> Inspect</button><button className="icon-button" type="button" title="Remove run" aria-label={`Remove ${path}`} disabled={running} onClick={()=>setConfig(previous=>({...previous,rawFiles:previous.rawFiles.filter(x=>x!==path)}))}><X size={17}/></button></td>
                </tr>;
              })}</tbody>
            </table>
          </div>
        </section>}
        <section className="work-card below-card" data-tour="analysis-scientific"><button className="expander" type="button" aria-expanded={showCommon} onClick={()=>setShowCommon(!showCommon)}>
          <div><Settings2 size={18}/><span><strong>Scientific settings</strong><small>Optional. Leave a field blank to use the OpenDIA default.</small></span></div>
          <ChevronDown className={showCommon?'rotated':''} size={19}/></button>
          {showCommon && <div className="advanced-body">
            {referenceFlag(config.reference)==='-fasta'?<>
            <SettingsGroup title="Protein database (FASTA)" hint="How OpenDIA cuts your proteins into peptides, and the modifications that the peptides can carry.">
              <h4>Digestion</h4>
              <div className="two-col">
                <Field label="Enzyme"><div className="select-wrap"><select aria-label="Enzyme" value={config.enzyme} onChange={e=>set('enzyme',e.target.value)}>{ENZYMES.map(name=><option key={name} value={name}>{name}{name===DEFAULT_CONFIG.enzyme?' (default)':''}</option>)}</select><ChevronDown size={15}/></div></Field>
                <NumberSetting label="Missed cleavages" field="missedCleavages" config={config} set={set} placeholder="1"/>
                <NumberSetting label="Minimum peptide length" field="minLength" config={config} set={set} placeholder="7"/>
                <NumberSetting label="Maximum peptide length" field="maxLength" config={config} set={set} placeholder="30"/>
              </div>
              <h4>Modifications</h4>
              <ModificationSettings fixed={config.fixedMods} variable={config.variableMods} onChange={(fixedMods,variableMods)=>setConfig(previous=>({...previous,fixedMods,variableMods}))}/>
              <div className="two-col"><NumberSetting label="Maximum variable modifications per peptide" field="maxVariableMods" config={config} set={set} placeholder="1"/></div>
            </SettingsGroup>
            <SettingsGroup title="Library prediction" hint="How OpenDIA predicts the spectral library of these peptides, and how many it keeps after a quick survey of your runs.">
              <div className="two-col">
                <NumberSetting label="Peptides kept after the quick survey (0 = keep all)" field="prefilterPairs" config={config} set={set} placeholder="1,600,000"/>
                <NumberSetting label="Runs used for the survey (0 = all)" field="surveyRuns" config={config} set={set} placeholder="All"/>
                <NumberSetting label="Fragments per peptide in the library" field="fragments" config={config} set={set} placeholder="12"/>
                <NumberSetting label="Minimum precursor charge" field="minCharge" config={config} set={set} placeholder="2"/>
                <NumberSetting label="Maximum precursor charge" field="maxCharge" config={config} set={set} placeholder="4"/>
                <Field label="Instrument (for prediction)"><div className="select-wrap"><select aria-label="PeptDeep instrument" value={config.fastaInstrument} onChange={e=>set('fastaInstrument',e.target.value as AnalysisConfig['fastaInstrument'])}>
                  <option value="auto">Automatic (from the file type)</option><option value="QE">QE</option><option value="Lumos">Lumos</option><option value="timsTOF">timsTOF</option><option value="SciexTOF">SciexTOF</option><option value="ThermoTOF">ThermoTOF</option>
                </select><ChevronDown size={15}/></div></Field>
                <NumberSetting label="Collision energy (NCE)" field="fastaNce" config={config} set={set} placeholder="30"/>
                <Field label="Predicted ion mobility"><div className="select-wrap"><select aria-label="Predicted ion mobility" value={config.libraryIm} onChange={e=>set('libraryIm',e.target.value as AnalysisConfig['libraryIm'])}><option value="auto">Automatic (on for timsTOF)</option><option value="on">On</option><option value="off">Off</option></select><ChevronDown size={15}/></div></Field>
              </div>
              <PredictionStorePanel store={predictionStore} busy={running} suggested={storeNeeded}/>
            </SettingsGroup></>
            :<SettingsGroup title="Spectral library" hint="Options for the library that you chose.">
              <div className="two-col">
                <Field label="Second library for scoring (optional)"><input aria-label="Scoring library" value={config.scoringLibrary} onChange={e=>set('scoringLibrary',e.target.value)} placeholder="Same peptides, more fragments"/></Field>
                <Field label="Decoys"><div className="select-wrap"><select aria-label="Library decoys" value={config.libraryDecoys} onChange={e=>set('libraryDecoys',e.target.value as AnalysisConfig['libraryDecoys'])}><option value="library">Use the decoys in the library</option><option value="predict">Generate new decoys (PQP only)</option></select><ChevronDown size={15}/></div></Field>
              </div>
            </SettingsGroup>}
            <SettingsGroup title="Calibration" hint="How OpenDIA learns retention time, mass accuracy and ion mobility from each run.">
              <div className="common-checks">
                <label className="checkrow"><input type="checkbox" checked={config.noRtRefine} onChange={e=>set('noRtRefine',e.target.checked)}/> Faster analysis: skip retention-time refinement (about half the time, fewer identifications)</label>
                <label className="checkrow"><input type="checkbox" checked={config.imArrayAsVssc} onChange={e=>set('imArrayAsVssc',e.target.checked)}/> Treat unlabelled ion-mobility values in mzML files as 1/K0</label>
              </div>
            </SettingsGroup>
            <SettingsGroup title="Cross-run retention time" hint="With two or more runs, OpenDIA can use a confident identification in one run to narrow the search in another. This adds analysis time.">
              <label className="checkrow"><input type="checkbox" checked={config.crossRunRt} onChange={e=>set('crossRunRt',e.target.checked)}/> Use retention times from other runs</label>
            </SettingsGroup>
            <SettingsGroup title="Inference of peptidoforms (IPF)" hint="Use fragment ions to identify which residue carries a modification. By default, OpenDIA localizes phosphorylation on S, T and Y.">
              <label className="checkrow"><input type="checkbox" checked={config.ipfEnabled} onChange={e=>set('ipfEnabled',e.target.checked)}/> Infer modification sites and save peptidoform tables</label>
              {config.ipfEnabled && <>
                <label className="checkrow"><input type="checkbox" checked={config.ipfPropagate} onChange={e=>set('ipfPropagate',e.target.checked)}/> Use fragment-ion evidence from aligned runs</label>
                <NumberSetting label="Maximum posterior error probability (PEP) to report" field="ipfMaxReportPep" config={config} set={set} placeholder="0.4"/>
              </>}
            </SettingsGroup>
            <SettingsGroup title="False discovery rate (FDR)" hint="Cut-offs for the reported results.">
              <div className="two-col">
                <NumberSetting label="Precursor FDR" field="reportQ" config={config} set={set} placeholder="0.01 (1%)"/>
                <NumberSetting label="Peptide FDR" field="peptideQ" config={config} set={set} placeholder="0.01 (1%)"/>
                <NumberSetting label="Protein FDR" field="proteinQ" config={config} set={set} placeholder="0.01 (1%)"/>
                <Field label="Peptide and protein FDR applies"><div className="select-wrap"><select aria-label="Inference context" value={config.inferenceContext} onChange={e=>set('inferenceContext',e.target.value as AnalysisConfig['inferenceContext'])}><option value="run-specific">Per run (default)</option><option value="experiment-wide">Across all runs</option></select><ChevronDown size={15}/></div></Field>
              </div>
            </SettingsGroup>
            <SettingsGroup title="Output and log" hint="What OpenDIA saves besides the result tables, and how much it writes to the log.">
              {config.peakmapsOut&&<><h4>Chromatograms and spectra</h4><div className="two-col">
                <NumberSetting label="Save for identifications up to FDR" field="peakmapsQ" config={config} set={set} placeholder="0.01 (1%)"/>
                <NumberSetting label="Extra time either side of each peak (s)" field="peakmapsRtPadding" config={config} set={set} placeholder="15"/>
              </div>
              <label className="checkrow"><input type="checkbox" checked={config.peakmapsDecoys} onChange={e=>set('peakmapsDecoys',e.target.checked)}/> Also save decoys (for quality control)</label></>}
              <div className="common-checks">
                <label className="checkrow"><input type="checkbox" checked={config.featuresOut} onChange={e=>set('featuresOut',e.target.checked)}/> Save every scoring feature per run (for method development; files can be several GB)</label>
              </div>
              <div className="two-col"><NumberSetting label="Log detail (0 = summary, 10 = everything)" field="debugLevel" config={config} set={set} placeholder="0"/></div>
            </SettingsGroup>
          </div>}
        </section>
        <section className="work-card below-card"><button className="expander" type="button" aria-expanded={showAdvanced} onClick={()=>setShowAdvanced(!showAdvanced)}><div><Settings2 size={18}/><span><strong>Advanced options</strong><small>Extra OpenDIA command-line options</small></span></div><ChevronDown className={showAdvanced?'rotated':''} size={19}/></button>
          {showAdvanced&&<div className="advanced-body"><textarea rows={4} spellCheck={false} aria-label="Advanced OpenDIA arguments" value={config.extraArgs} onChange={e=>set('extraArgs',e.target.value)} placeholder={'-extraction:spectrum_cache_dir /fast/disk\n-scoring:seed 1'}/><small>Runs, library and results folder are set above and can't be changed here. Click the ? at the top right to browse every option.</small></div>}
        </section>
        <UsageStatistics settings={telemetry} onChange={setTelemetry} disabledHere={!!telemetryHost?.disabled} record={usageRecord} sent={!!sentRecord} open={showUsage} setOpen={setShowUsage} updates={updateSettings} onUpdates={setUpdateSettings}/>
        <section className="work-card below-card" data-tour="analysis-preview"><button type="button" className="expander" aria-expanded={showPreview} onClick={()=>setShowPreview(!showPreview)}><div><Terminal size={19}/><span><strong>Command preview</strong><small>The OpenDIA command that will run.</small></span></div><ChevronDown className={showPreview?'rotated':''} size={19}/></button>{showPreview&&<div className="advanced-body">{preview.error?<p className="inline-error">{preview.error}</p>:<><pre className="command-preview">{preview.text}</pre><button className="button secondary small-btn" type="button" onClick={()=>void copyPreview()}><ClipboardCopy size={15}/> Copy command</button></>}</div>}</section>
        {error&&<div className="alert error" role="alert"><TriangleAlert size={19}/><span>{error}</span><button type="button" title="Dismiss error" onClick={()=>setError('')}><X size={16}/></button></div>}
        {notice&&<div className="alert info" role="status"><CheckCircle2 size={19}/><span>{notice}</span><button type="button" title="Dismiss notice" onClick={()=>setNotice('')}><X size={16}/></button></div>}
        <section className="run-panel" data-tour="analysis-run"><div><div className="run-status"><StatusSymbol status={status}/><strong>{running?'Analysis running':status==='completed'?'Analysis finished':status==='failed'?'Analysis failed':status==='cancelled'?'Analysis cancelled':runBlocker?'Not ready yet':'Ready to run'}</strong></div><p role={!running&&status==='idle'&&runBlocker?'status':undefined}>{running?'Progress appears in the log below.':status==='idle'?(runBlocker??'Everything is set. Press Run analysis to start.'):status==='completed'?'Open the results, or check the log below.':status==='failed'?'The log below shows what went wrong.':'Change the settings and run again.'}</p></div><div className="run-buttons">{status==='completed' && (isDesktop||!!completedOutput) && <button className="button secondary" type="button" onClick={()=>{if(isDesktop)setWorkspace('Results');else {setResultSelectionNonce(value=>value+1);setWorkspace('Results');}}}>Explore results</button>}{status==='completed'&&!isDesktop&&!completedOutput&&<span className="muted small">Open Results to choose which output to view.</span>}{running?<button className="button cancel" type="button" onClick={()=>void cancel()}><Square size={16}/> Cancel analysis</button>:<button className="button primary" type="button" disabled={!!runBlocker} title={runBlocker??'Start the analysis'} onClick={()=>void start()}><Play size={16} fill="currentColor"/> Run analysis <ArrowRight size={17}/></button>}</div></section>
        {(logs.length>0||running||!!logPath||!!jobId)&&<section className={`work-card log-card ${logDetached?'log-popout':''}`} aria-label="Execution log viewer"><div className="log-heading"><div><Terminal size={18}/><strong>Log</strong>{elapsed&&<span className="log-elapsed" role="timer" title="Time since the analysis was submitted">{elapsed}</span>}{jobId&&<small>{jobId}</small>}</div><div className="log-actions"><button type="button" className="text-button" disabled={!logPath} onClick={()=>void exportLog()}><Save size={14}/> Save log…</button><button type="button" className="text-button" onClick={()=>{clearedLogJob.current={id:jobId,at:lastWorkerLogCount.current};setLogs([]);setLatestProgress(null);}}>Clear view</button><button type="button" className="text-button" aria-label={logDetached?'Dock log':'Detach log'} title={logDetached?'Dock log':'Expand to floating resizable window'} onClick={()=>setLogDetached(!logDetached)}>{logDetached?<Minimize2 size={15}/>:<Maximize2 size={15}/>} {logDetached?'Dock':'Expand'}</button></div></div>
          <div className="log-toolbar"><label className="log-search"><Search size={15}/><input aria-label="Search execution log" value={logQuery} onChange={e=>setLogQuery(e.target.value)} placeholder="Search log…" /></label><select aria-label="Filter log source" value={logKind} onChange={e=>setLogKind(e.target.value as LogKind)}><option value="all">All messages</option><option value="warnings">Warnings and errors</option><option value="stdout">OpenDIA output</option><option value="stderr">OpenDIA error output</option><option value="gui">App messages</option></select><label className="log-progress-toggle"><input type="checkbox" checked={showProgress} onChange={e=>setShowProgress(e.target.checked)}/> Show progress lines</label></div>
          <div className="log-meta"><span>Showing {visibleLogs.length} of {logs.length} lines{!showProgress&&hiddenProgress>0?` · ${hiddenProgress} progress lines hidden`:''}{logPath||(!isDesktop&&jobId)?' · full log saved with the results':''}</span>{latestProgress!==null&&running&&<strong>Progress: {latestProgress.toFixed(1)}%</strong>}</div>
          <div className="log-body" role="log" aria-live="off">{visibleLogs.length?visibleLogs.map((line,i)=><div key={i}>{line}</div>):<div className="log-empty">{clearedLogJob.current?.id===jobId?'View cleared. New messages will appear here.':'No matching messages.'}</div>}</div></section>}
      </div> :workspace==='History'?<div className="content">
        <div className="page-head" data-tour="history-overview"><div><p className="eyebrow">HISTORY</p><h1>Previous analyses</h1>
          <p>{isDesktop?'Analyses started in this session.':'Every analysis run on this computer.'}</p>
        </div></div>
        {historyFeedback&&<p className="history-feedback" role="status">{historyFeedback}</p>}
        <section className="work-card" data-tour="history-list">
          {!isDesktop&&<p className="muted small">Closing the browser does not stop a running analysis. Removing an entry keeps its files. Deleting files removes only that analysis's results folder, never your raw data or library.</p>}
          {(isDesktop?recent:workerHistory).length===0?<p className="muted">No analyses yet.</p>:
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
      </div>:workspace==='Results'?null:workspace==='Chromatograms'?null:workspace==='Assistant'?null:<div className="content"><div className="page-head"><div><p className="eyebrow">COMING SOON</p><h1>{workspace}</h1><p>Not available yet.</p></div></div><div data-tour="libraries-overview"><ComingSoon page={workspace}/></div></div>}
      {/* Preserve manual search, loaded traces, zoom and legend state across workspace switches. */}
      <div style={{display:workspace==='Chromatograms'?'block':'none'}}><ChromatogramViewer workerConnected={!isDesktop&&workerConnected} rawFiles={config.rawFiles} reference={config.reference} resultsReady={!!completedOutput?.outputDir} results={isDesktop?resultData:null} inspectionRequest={rawInspection} onConfigureInputs={()=>setWorkspace('Analysis')}/></div>
      <div style={{display:workspace==='Assistant'?'block':'none'}}>{isDesktop||workerConnected?<AssistantWorkspace config={config} status={status} logs={logs} analysisDir={completedOutput?.outputDir||null}/>:<section className="content"><div className="work-card web-preview-disabled"><Bot size={28}/><h2>The assistant needs OpenDIA running on this computer</h2><p>Start OpenDIA on this computer (opendia-worker start) and open the link that it shows to chat about your analysis.</p></div></section>}</div>
      <div style={{display:workspace==='Results'?'block':'none'}}><ResultsExplorer data={resultData} setData={setResultData} fileName={resultFileName} setFileName={setResultFileName} linkedRun={completedOutput} resultSelectionNonce={resultSelectionNonce} workerConnected={!isDesktop&&workerConnected} scienceAvailable={!isDesktop&&!!workerInfo?.scienceAvailable&&workerConnected}/></div>
    </main>
    {deleteCandidate&&!isDesktop&&<div className="history-delete-backdrop">
      <section ref={deleteDialogRef} className="history-delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby="history-delete-title" aria-describedby="history-delete-description">
        <div className="history-delete-heading"><TriangleAlert size={30} aria-hidden="true"/><div><h2 id="history-delete-title">Permanently delete this run?</h2><p id="history-delete-description"><strong>This can't be undone.</strong> The whole results folder is deleted, including result tables, saved chromatograms and logs. Files do not go to the trash.</p></div></div>
        <div className="history-delete-path"><strong>Results folder</strong><code>{deleteCandidate.outputDir}</code></div>
        <p className="history-delete-scope">Your raw data and library are not deleted.</p>
        <label className="history-delete-label" htmlFor="confirm-permanent-run-delete">Type <strong>DELETE</strong> to confirm:</label>
        <input id="confirm-permanent-run-delete" autoFocus autoComplete="off" spellCheck={false} value={deleteConfirmation} onChange={e=>setDeleteConfirmation(e.target.value)} disabled={historyBusy}/>
        {deleteError&&<p className="inline-error" role="alert">{deleteError}</p>}
        <div className="history-delete-actions"><button type="button" className="button secondary" disabled={historyBusy} onClick={closeDeleteDialog}>Cancel</button>
          <button type="button" className="button history-delete-confirm" disabled={historyBusy||deleteConfirmation!=='DELETE'} onClick={()=>void permanentlyDeleteHistoryRun()}><Trash2 size={16}/> {historyBusy?'Deleting…':'Permanently delete files'}</button></div>
      </section>
    </div>}
    {showConnect&&<ConnectWorkerDialog desktop={isDesktop} current={!isDesktop&&workerConnected?(workerInfo?.hostname||'this computer'):null} onClose={()=>setShowConnect(false)}/>}
    {tourMode&&<GuidedTour key={`${tourMode}-${tourTab}`} steps={tourSteps} tab={workspace} onTabChange={setWorkspace} onClose={()=>setTourMode(null)}/>}
    {showHelp && <HelpBrowser executable={config.executable} onClose={()=>setShowHelp(false)} onInsert={argument=>{
      try{const next=[config.extraArgs.trim(),argument].filter(Boolean).join('\n');validateAdvanced(splitArgs(next));set('extraArgs',next);setNotice(`Added ${argument} to Advanced options.`);setError('');}
      catch(e){setError(String(e));}
    }}/>}
    {workerPicker&&!isDesktop&&<WorkerPathPicker mode={workerPicker==='fastaFolder'?'output':workerPicker} title={workerPicker==='fastaFolder'?'Choose where to save the FASTA file':undefined}
      onClose={()=>{fastaFolderAnswer.current?.(null);fastaFolderAnswer.current=null;setWorkerPicker(null);}} onSelect={chooseExistingWorkerPath}
      onSystemDialog={workerPicker==='fastaFolder'?undefined:()=>{const kind=workerPicker;setWorkerPicker(null);void selectWithNativeDialog(kind);}}/>}
  </div>;
}
