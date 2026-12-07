/** Raw data tab: one peptide's precursor and fragment signal, read from the raw files (not from saved results). */
import {useEffect,useMemo,useRef,useState} from 'react';
import {ArrowRight,Download,Search,X} from 'lucide-react';
import TracePlot,{TraceLegend,OTHER_PEAKS,type LegendControls,type Trace,type TraceBounds} from './TracePlot';
import {indexWorkerResults,listWorkerTsvArtifacts,pageWorkerResults} from './webAnalysis';
import type {ResultColumn,ResultData,ResultRow} from './results';
import {rawCall} from './rawApi';
import RawDataExplorer,{type RawInspectionRequest,type RawOverview} from './RawDataExplorer';

type Ion={label:string;mz:number};
type RunPeak={left:number;right:number;apex:number;q:number|null};
export type RawPeptide={sequence:string;charge:number;precursorMz:number;fragments:Ion[];im:number|null;rtCentre:number|null;source:string;peaks:Record<string,RunPeak>};
type Extract={format:string;hasIm:boolean;scansRead:number;traces:{label:string;mz:number;kind:string;x:number[];y:number[]}[]};
type Side={rt:number;scanIndex:number;msLevel:number;totalPeaks:number;peaks:[number,number][];matches:{label:string;mz:number;observedMz:number;intensity:number}[]}|null;
type ScanAt={ms1:Side;ms2:Side;mobilograms:{label:string;x:number[];y:number[]}[]|null};
type RunView={extract?:Extract;scan?:ScanAt;sel?:number;error?:string;busy?:string};
type LibraryRow={precursorId:string;sequence:string;charge:number|null;precursorMz:number;libraryRt:number|null;libraryIm:number|null;proteins:string|null};
type LibraryPrecursor=LibraryRow&{fragments:(Ion&{intensity:number|null})[]};

export const rawReadable=(f:string)=>/\.(mzml(\.gz)?|d|raw)$/i.test(f);
const fileName=(f:string)=>f.split(/[\\/]/).pop()||f;
const runLabel=(f:string)=>fileName(f).replace(/\.(mzml\.gz|mzml|d|raw)$/i,'');
const fmt=(v:number|null|undefined,d=1)=>v===null||v===undefined||!Number.isFinite(v)?'—':v.toLocaleString(undefined,{maximumFractionDigits:d,minimumFractionDigits:d});
const MS1=['MS1 M','MS1 M+1','MS1 M+2'];
const isLibrary=(p:string)=>/\.(pqp|parquet)$/i.test(p);
const span=(xs:number[][]):TraceBounds=>{let min=Infinity,max=-Infinity;for(const x of xs)for(const v of x){if(v<min)min=v;if(v>max)max=v;}return Number.isFinite(min)&&max>min?{min,max}:{min:0,max:1};};

/** `results` holds the desktop app's loaded Results; the web version pages them from the worker. */
export default function RawPeptideView({rawFiles,reference,resultsReady,results=null,inspectionRequest=null,onConfigureInputs}:{rawFiles:string[];reference:string;resultsReady:boolean;results?:ResultData|null;inspectionRequest?:RawInspectionRequest|null;onConfigureInputs?:()=>void}){
  const files=useMemo(()=>rawFiles.filter(rawReadable),[rawFiles]);
  const [chosen,setChosen]=useState<string[]>([]);
  useEffect(()=>setChosen(old=>{const kept=old.filter(f=>files.includes(f));return kept.length?kept:files.slice(0,2);}),[files]);
  const [runNames,setRunNames]=useState<Record<string,string>>({});
  useEffect(()=>{if(!files.length)return;void rawCall<{runs:(string|null)[]}>('runs',{paths:files}).then(r=>setRunNames(Object.fromEntries(files.map((f,i)=>[f,r.runs[i]??runLabel(f)])))).catch(()=>{});},[files]);
  const [source,setSource]=useState<'results'|'library'|'typed'>(resultsReady?'results':isLibrary(reference)?'library':'typed');
  const [pep,setPep]=useState<RawPeptide|null>(null);
  const [pepError,setPepError]=useState('');
  // Settings
  const [ppm,setPpm]=useState(20),[rtWin,setRtWin]=useState(60),[imWin,setImWin]=useState(0.05),[topN,setTopN]=useState(6);
  // View
  const [mode,setMode]=useState<'single'|'compare'>('single'),[layout,setLayout]=useState<'grid'|'overlay'>('grid');
  const [single,setSingle]=useState('');
  const [rel,setRel]=useState(false),[labels,setLabels]=useState(false),[level,setLevel]=useState<'ms2'|'ms1'>('ms2');
  const [overlayIon,setOverlayIon]=useState('');
  const shown=mode==='compare'?chosen:[chosen.includes(single)?single:chosen[0]].filter(Boolean);
  const [views,setViews]=useState<Record<string,RunView>>({});
  const controllers=useRef<Record<string,AbortController>>({});
  const fragments=useMemo(()=>pep?(topN?pep.fragments.slice(0,topN):pep.fragments):[],[pep,topN]);
  const keys=useMemo(()=>[...fragments.map(f=>f.label),...MS1],[fragments]);
  const [hidden,setHidden]=useState<string[]>([]),[focused,setFocused]=useState<string|null>(null),[hovered,setHovered]=useState<string|null>(null);
  const legend:LegendControls={keys,hidden,focused,hovered,toggle:k=>setHidden(h=>h.includes(k)?h.filter(x=>x!==k):[...h,k]),focus:k=>setFocused(f=>f===k?null:k),hover:setHovered};
  const [rtView,setRtView]=useState<TraceBounds|null>(null),[imView,setImView]=useState<TraceBounds|null>(null),[mzView,setMzView]=useState<TraceBounds|null>(null);
  const settingsKey=pep?JSON.stringify([pep.sequence,pep.charge,pep.precursorMz,fragments,ppm,rtWin,imWin,pep.rtCentre]):'';
  const runOf=(f:string)=>runNames[f]??runLabel(f);
  const rtRange=(f:string):[number,number]|null=>{const c=pep?.peaks[runOf(f)]?.apex??pep?.rtCentre??null;return rtWin&&c!==null?[c-rtWin,c+rtWin]:null;};
  const imRange=():[number,number]|null=>pep&&pep.im!==null&&imWin?[pep.im-imWin,pep.im+imWin]:null;
  const target=(f:string)=>({path:f,precursorMz:pep!.precursorMz,charge:pep!.charge,fragments,ppm,rt:rtRange(f),im:imRange()});
  const update=(f:string,v:Partial<RunView>)=>setViews(old=>({...old,[f]:{...old[f],...v}}));
  function abort(key:string){controllers.current[key]?.abort();const c=new AbortController();controllers.current[key]=c;return c.signal;}
  function stopAll(){for(const c of Object.values(controllers.current))c.abort();controllers.current={};setViews(old=>Object.fromEntries(Object.entries(old).map(([k,v])=>[k,{...v,busy:undefined}])));}
  async function loadScan(f:string,at:number){
    const signal=abort(`scan:${f}`);
    update(f,{sel:at,busy:'Reading the spectrum…'});
    try{const scan=await rawCall<ScanAt>('scan_at',{...target(f),at},signal);if(!signal.aborted)update(f,{scan,busy:undefined});}
    catch(e){if(!signal.aborted)update(f,{error:String(e),busy:undefined});}
  }
  async function loadRun(f:string){
    const signal=abort(`xic:${f}`);
    update(f,{busy:'Reading the run…',error:undefined});
    try{
      const extract=await rawCall<Extract>('extract',target(f),signal);
      if(signal.aborted)return;
      // Start at OpenDIA's peak top; else at the time of the highest summed fragment signal.
      let sel=pep?.peaks[runOf(f)]?.apex??null;
      if(sel===null){const ms2=extract.traces.filter(t=>t.kind==='ms2');let best=-1;ms2[0]?.x.forEach((x,i)=>{const s=ms2.reduce((a,t)=>a+t.y[i],0);if(s>best){best=s;sel=x;}});}
      update(f,{extract,busy:undefined});
      if(sel!==null)await loadScan(f,sel);
    }catch(e){if(!signal.aborted)update(f,{error:String(e),busy:undefined});}
  }
  // A new peptide or setting clears all runs; stale answers are dropped by the aborted signals.
  useEffect(()=>{stopAll();setViews({});setRtView(null);setImView(null);setMzView(null);},[settingsKey]);
  useEffect(()=>{if(!pep)return;for(const f of shown)if(!views[f])void loadRun(f);},[settingsKey,shown.join('\n'),views]);
  useEffect(()=>()=>stopAll(),[]);
  // Run overview of one run (shared with the single-run choice). Overviews are kept per file.
  const [ovRun,setOvRun]=useState(''),[ovOpen,setOvOpen]=useState(true);
  const [overviews,setOverviews]=useState<Record<string,{ov?:RawOverview;error?:string}>>({});
  const ovFile=files.includes(ovRun)?ovRun:(shown[0]??files[0]??'');
  useEffect(()=>{if(!ovFile||overviews[ovFile])return;setOverviews(o=>({...o,[ovFile]:{}}));
    rawCall<RawOverview>('overview',{path:ovFile}).then(ov=>setOverviews(o=>({...o,[ovFile]:{ov}}))).catch(e=>setOverviews(o=>({...o,[ovFile]:{error:String(e)}})));},[ovFile,overviews]);
  const handled=useRef<number|null>(null);
  useEffect(()=>{const r=inspectionRequest;if(!r||handled.current===r.nonce||!files.includes(r.path))return;handled.current=r.nonce;
    setChosen(c=>c.includes(r.path)?c:[...c,r.path]);setSingle(r.path);setMode('single');setOvRun(r.path);setOvOpen(true);},[inspectionRequest,files]);
  const ovTarget=pep?{mz:pep.precursorMz,rt:pep.peaks[runOf(ovFile)]?.apex??pep.rtCentre,label:`${pep.sequence} ${pep.charge}+`}:null;
  useEffect(()=>{setHidden([]);setFocused(null);setOverlayIon(fragments[0]?.label??'');},[pep]);

  const busyRuns=shown.filter(f=>views[f]?.busy);
  const [elapsed,setElapsed]=useState(0);
  useEffect(()=>{if(!busyRuns.length){setElapsed(0);return;}const start=Date.now();const t=setInterval(()=>setElapsed(Math.round((Date.now()-start)/1000)),1000);return ()=>clearInterval(t);},[busyRuns.length>0]);
  const anyIm=shown.some(f=>views[f]?.extract?.hasIm)||files.some(f=>/\.d$/i.test(f));
  const scale=(f:string,kind:string,y:number[])=>{if(!rel)return y;const tr=views[f]?.extract?.traces.filter(t=>t.kind===kind)??[];const m=Math.max(1e-12,...tr.flatMap(t=>t.y));return y.map(v=>100*v/m);};
  const xicTraces=(f:string):Trace[]=>(views[f]?.extract?.traces??[]).map(t=>({label:t.label,precursorId:null,transitionId:null,x:t.x,y:scale(f,t.kind,t.y),note:`m/z ${t.mz.toFixed(4)} · ${t.kind==='ms1'?'MS1':'MS2'} · ${runLabel(f)}`}));
  const ximTraces=(f:string):Trace[]=>(views[f]?.scan?.mobilograms??[]).filter(t=>level==='ms1'?MS1.includes(t.label):!MS1.includes(t.label)).map(t=>({label:t.label,precursorId:null,transitionId:null,x:t.x,y:t.y,note:`${level==='ms1'?'MS1':'MS2'} · ${runLabel(f)}`}));
  const specTraces=(f:string):Trace[]=>{
    const side=level==='ms1'?views[f]?.scan?.ms1:views[f]?.scan?.ms2;if(!side)return [];
    const matched=new Set(side.matches.map(m=>m.observedMz));
    const other=side.peaks.filter(p=>!matched.has(p[0]));
    return [{label:OTHER_PEAKS,precursorId:null,transitionId:null,x:other.map(p=>p[0]),y:other.map(p=>p[1]),note:'No target ion'},
      ...side.matches.map(m=>({label:m.label,precursorId:null,transitionId:null,x:[m.observedMz],y:[m.intensity],note:`Expected m/z ${m.mz.toFixed(4)} · ${((m.observedMz-m.mz)/m.mz*1e6).toFixed(1)} ppm`}))];
  };
  const rtDomain=span(shown.flatMap(f=>views[f]?.extract?.traces.map(t=>t.x)??[]));
  const imDomain=span(shown.flatMap(f=>views[f]?.scan?.mobilograms?.map(t=>t.x)??[]));
  const mzDomain=span(shown.flatMap(f=>{const s=level==='ms1'?views[f]?.scan?.ms1:views[f]?.scan?.ms2;return s?[s.peaks.map(p=>p[0])]:[];}));
  const viewRef=useRef<HTMLDivElement|null>(null);
  const exportBase=pep?`${pep.sequence.replace(/[^A-Za-z0-9]+/g,'_').replace(/^_|_$/g,'')}_${pep.charge}_${mode==='compare'?'all_runs':runLabel(shown[0]??'run')}`:'raw';

  function exportTsv(){
    const lines=['run\tion\tlevel\tmz\trt_s\tintensity'];
    for(const f of shown)for(const t of views[f]?.extract?.traces??[])t.x.forEach((x,i)=>lines.push([runLabel(f),t.label,t.kind,t.mz.toFixed(5),x.toFixed(3),t.y[i]].join('\t')));
    download(new Blob([lines.join('\n')+'\n'],{type:'text/tab-separated-values'}),`${exportBase}_traces.tsv`);
  }

  const ov=overviews[ovFile]?.ov;
  if(!files.length)return <section className="work-card raw-pep" data-tour="raw-peptide"><h2>Raw data</h2>
    <p className="muted small">{rawFiles.length?'None of the runs is in a format this page reads (mzML, Bruker .d, Thermo .raw). Convert them to mzML to look at them here.':'Add runs on the Analysis tab first.'}</p>
    <button type="button" className="button secondary" disabled={!onConfigureInputs} onClick={onConfigureInputs}><ArrowRight size={15}/> {rawFiles.length?'Add or remove runs':'Add runs'}</button></section>;
  return <section className="work-card raw-pep" data-tour="raw-peptide">
    <h2>Look at your raw data</h2>
    <p className="muted small">Check a run, then pick a peptide to see its precursor and fragment signal in each run. Reads mzML, Bruker .d and Thermo .raw files.</p>
    <div className="raw-pep-step"><span className="section-number">1</span><div><strong>Runs</strong>
      <div className="raw-pep-chips">{files.map(f=><button type="button" key={f} className={`raw-pep-chip ${chosen.includes(f)?'on':''}`} aria-pressed={chosen.includes(f)}
        onClick={()=>setChosen(c=>c.includes(f)?c.filter(x=>x!==f):[...c,f])}>{chosen.includes(f)?'✓ ':''}{runLabel(f)}</button>)}
        <button type="button" className="button secondary small-btn" disabled={!onConfigureInputs} onClick={onConfigureInputs}><ArrowRight size={13}/> Add or remove runs</button></div>
      {rawFiles.length>files.length&&<p className="muted small">{rawFiles.length-files.length} run(s) in another format are not shown. Convert them to mzML to look at them here.</p>}
      <details className="raw-pep-overview" open={ovOpen} onToggle={e=>setOvOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary><strong>Run overview</strong> <span className="muted small">{runLabel(ovFile)}{ov?` · ${ov.totalSpectra.toLocaleString()} spectra · ${fmt((ov.rtEnd-ov.rtStart)/60)} min${ov.distinctIsolationWindows?` · ${ov.distinctWindowsExact===false?'≥':''}${ov.distinctIsolationWindows} DIA windows`:''}`:''}</span></summary>
        <div className="raw-pep-row" data-tour="raw-input"><label>Run<select aria-label="Run for the overview" value={ovFile} onChange={e=>{setOvRun(e.target.value);if(mode==='single'&&chosen.includes(e.target.value))setSingle(e.target.value);}}>{files.map(f=><option key={f} value={f}>{runLabel(f)}</option>)}</select></label></div>
        {ovOpen&&<RawDataExplorer path={ovFile} overview={ov??null} error={overviews[ovFile]?.error} target={ovTarget}
          onPickTime={pep&&views[ovFile]?.extract?(rt=>void loadScan(ovFile,rt)):undefined}/>}
      </details></div></div>
    <div className="raw-pep-step"><span className="section-number">2</span><div style={{minWidth:0,flex:1}}><strong>Peptide</strong>
      <div className="raw-pep-tabs" role="tablist">{([['results','From the results'],['library','From the library'],['typed','Type a peptide']] as const).map(([k,t])=>
        <button type="button" role="tab" key={k} aria-selected={source===k} className={source===k?'on':''} onClick={()=>setSource(k)}>{t}</button>)}</div>
      {source==='results'&&<ResultsPicker ready={resultsReady} local={results} reference={reference} onPick={setPep} onError={setPepError}/>}
      {source==='library'&&<LibraryPicker reference={reference} onPick={setPep} onError={setPepError}/>}
      {source==='typed'&&<TypedPeptide onPick={setPep} onError={setPepError}/>}
      {pepError&&<p className="inline-error" role="alert">{pepError}</p>}</div></div>
    {pep&&<div className="raw-pep-step"><span className="section-number">3</span><div style={{minWidth:0,flex:1}}>
      <strong>Signal of {pep.sequence}, charge {pep.charge}</strong> <span className="muted small">· precursor m/z {pep.precursorMz.toFixed(4)}{pep.im!==null?` · 1/K0 ${pep.im.toFixed(3)}`:''} · {pep.source}</span>
      <div className="raw-pep-row">
        <label>m/z tolerance<select value={ppm} onChange={e=>setPpm(+e.target.value)}>{[10,20,50].map(v=><option key={v} value={v}>{v} ppm</option>)}</select></label>
        <label>RT window<select value={rtWin} onChange={e=>setRtWin(+e.target.value)}>{[30,60,120,300].map(v=><option key={v} value={v}>± {v} s</option>)}<option value={0}>Whole run</option></select></label>
        {anyIm&&<label>1/K0 window<select value={imWin} onChange={e=>setImWin(+e.target.value)} disabled={pep.im===null} title={pep.im===null?'This peptide has no 1/K0 value':''}>{[0.03,0.05,0.1].map(v=><option key={v} value={v}>± {v}</option>)}<option value={0}>All</option></select></label>}
        <label>Fragments<select value={topN} onChange={e=>setTopN(+e.target.value)}>{[6,10].map(v=><option key={v} value={v}>{pep.source.startsWith('library')||pep.source.startsWith('results')?`Top ${v} from library`:`First ${v}`}</option>)}<option value={0}>All ({pep.fragments.length})</option></select></label>
        <button type="button" className="button secondary small-btn" onClick={exportTsv} disabled={!shown.some(f=>views[f]?.extract)}><Download size={14}/> Traces (TSV)</button>
        <span className="muted small">Save whole view</span>
        <button type="button" className="button secondary small-btn" title="Save all plots and the legend as one PNG image" onClick={()=>void saveView(viewRef.current,`Signal of ${pep.sequence}, charge ${pep.charge}`,`${ppm} ppm · ${rel?'relative':'absolute'} intensity`,`${exportBase}_view`,'png')}>PNG</button>
        <button type="button" className="button secondary small-btn" title="Save all plots and the legend as one SVG image" onClick={()=>void saveView(viewRef.current,`Signal of ${pep.sequence}, charge ${pep.charge}`,`${ppm} ppm · ${rel?'relative':'absolute'} intensity`,`${exportBase}_view`,'svg')}>SVG</button>
      </div>
      <div className="raw-pep-row">
        <div className="raw-pep-seg">{(['single','compare'] as const).map(m=><button type="button" key={m} className={mode===m?'on':''} onClick={()=>setMode(m)}>{m==='single'?'Single run':`Compare runs (${chosen.length})`}</button>)}</div>
        {mode==='compare'&&<div className="raw-pep-seg">{(['grid','overlay'] as const).map(m=><button type="button" key={m} className={layout===m?'on':''} onClick={()=>setLayout(m)}>{m==='grid'?'Side by side':'Overlay'}</button>)}</div>}
        {mode==='single'&&<label>Run<select aria-label="Run to show" value={shown[0]??''} onChange={e=>{setSingle(e.target.value);setOvRun(e.target.value);}}>{chosen.map(f=><option key={f} value={f}>{runLabel(f)}</option>)}</select></label>}
        <label>Intensity<select value={rel?'rel':'abs'} onChange={e=>setRel(e.target.value==='rel')}><option value="abs">Absolute</option><option value="rel">Relative to each run's maximum (%)</option></select></label>
        <label>Spectrum<select value={level} onChange={e=>{setLevel(e.target.value as 'ms1'|'ms2');setMzView(null);setImView(null);}}><option value="ms2">MS2 (fragments)</option><option value="ms1">MS1 (precursor)</option></select></label>
        {mode==='compare'&&layout==='overlay'&&<label>Ion<select value={overlayIon} onChange={e=>setOverlayIon(e.target.value)}>{keys.map(k=><option key={k}>{k}</option>)}</select></label>}
      </div>
      {busyRuns.length>0&&<p className="raw-pep-busy" role="status">{busyRuns.map(f=>`${runLabel(f)}: ${views[f]?.busy}`).join(' · ')} {elapsed}s <button type="button" className="button secondary small-btn" onClick={stopAll}><X size={13}/> Cancel</button></p>}
      <p className="muted small">The signal is read from the raw file now. The shaded peak and q-value come from the OpenDIA results. Click a time in a chromatogram to show the spectrum and ion mobility at that time.</p>
      <div ref={viewRef}>
        {mode==='compare'&&layout==='overlay'?<div className="raw-pep-panel"><h3 className="raw-run-head">{overlayIon} · all runs</h3>
          <TracePlot result={{kind:'xic',matchedRows:0,skippedRows:0,traces:shown.flatMap(f=>xicTraces(f).filter(t=>t.label===overlayIon).map(t=>({...t,label:runLabel(f)})))}} relativeIntensity={rel} exportName={`${exportBase}_${overlayIon}`} title="Chromatogram" sharedX={{domain:rtDomain,view:rtView,onChange:setRtView}}/>
        </div>:<div className={shown.length>1?'raw-pep-grid':''}>{shown.map(f=>{const v=views[f]??{};const peak=pep.peaks[runOf(f)];return <div className="raw-pep-panel" key={f}>
          <h3 className="raw-run-head">{runLabel(f)} <span className="chip">{v.extract?.format??(/\.d$/i.test(f)?'Bruker .d':/\.raw$/i.test(f)?'Thermo .raw':'mzML')}</span></h3>
          <p className="raw-run-meta muted small">{peak?`Peak found by OpenDIA ${fmt(peak.left,0)}–${fmt(peak.right,0)} s${peak.q!==null?` · q = ${peak.q.toExponential(1)}`:''} · `:''}{v.sel!==undefined?`Selected scan at ${fmt(v.sel)} s`:''}{v.extract?` · ${v.extract.scansRead.toLocaleString()} scans read`:''}</p>
          {v.error&&<p className="inline-error" role="alert">{v.error}</p>}
          {v.extract&&<TracePlot result={{kind:'xic',matchedRows:0,skippedRows:0,traces:xicTraces(f)}} legend={legend} colorKeys={keys} relativeIntensity={rel} title="Chromatogram" exportName={`${exportBase}_${runLabel(f)}`}
            peak={peak?{left:peak.left,right:peak.right,apex:peak.apex}:null} sharedX={{domain:rtDomain,view:rtView,onChange:setRtView}} marker={v.sel??null} onPick={x=>void loadScan(f,x)}/>}
          {v.scan&&<div className={v.scan.mobilograms?'raw-pep-grid':''}>
            {v.scan.mobilograms&&<TracePlot result={{kind:'xim',matchedRows:0,skippedRows:0,traces:ximTraces(f)}} legend={legend} colorKeys={keys} compact title={`Ion mobility at ${fmt(v.sel)} s`} exportName={`${exportBase}_${runLabel(f)}_im`} sharedX={{domain:imDomain,view:imView,onChange:setImView}} compactHover/>}
            <TracePlot result={{kind:'spectrum',matchedRows:0,skippedRows:0,traces:specTraces(f)}} legend={legend} colorKeys={keys} compact compactHover peakLabels={labels}
              title={`${level==='ms1'?'MS1':'MS2'} spectrum at ${fmt((level==='ms1'?v.scan.ms1:v.scan.ms2)?.rt)} s`} exportName={`${exportBase}_${runLabel(f)}_${level}`} sharedX={{domain:mzDomain,view:mzView,onChange:setMzView}}
              actions={<button type="button" className={labels?'active':''} aria-pressed={labels} title="Show the ion name and m/z at the top of each matched peak" onClick={()=>setLabels(l=>!l)}>Labels</button>}/>
          </div>}
        </div>;})}</div>}
        {!(mode==='compare'&&layout==='overlay')&&<TraceLegend traces={keys.map(k=>({label:k,precursorId:null,transitionId:null,x:[],y:[]}))} controls={legend}/>}
      </div>
    </div></div>}
  </section>;
}

function useDebounced<T>(value:T,ms=300){const [v,setV]=useState(value);useEffect(()=>{const t=setTimeout(()=>setV(value),ms);return ()=>clearTimeout(t);},[value,ms]);return v;}

/** Fragments for a precursor: from the library when the analysis used one, else computed b and y ions. */
async function withFragments(reference:string,id:string|null,sequence:string,charge:number):Promise<{precursorMz:number;fragments:Ion[];im:number|null;source:string}>{
  if(id&&isLibrary(reference)){
    const p=await rawCall<LibraryPrecursor>('library_precursor',{path:reference,precursorId:id});
    return {precursorMz:p.precursorMz,fragments:p.fragments.map(f=>({label:f.label,mz:f.mz})),im:p.libraryIm!==null&&p.libraryIm>0?p.libraryIm:null,source:'library fragments'};
  }
  const p=await rawCall<{precursorMz:number;fragments:Ion[]}>('peptide',{sequence,charge});
  return {...p,im:null,source:'computed b and y ions'};
}

function ResultsPicker({ready,local,reference,onPick,onError}:{ready:boolean;local:ResultData|null;reference:string;onPick:(p:RawPeptide)=>void;onError:(e:string)=>void}){
  const [query,setQuery]=useState(''),[rows,setRows]=useState<ResultRow[]>([]),[columns,setColumns]=useState<ResultColumn[]>([]),[name,setName]=useState(''),[busy,setBusy]=useState(false);
  const q=useDebounced(query);
  useEffect(()=>{if(local){setColumns(local.columns);setName('local');return;}if(!ready)return;void (async()=>{try{const a=(await listWorkerTsvArtifacts('')).find(x=>x.kind==='results');if(!a)return;setName(a.name);setColumns((await indexWorkerResults('',a.name)).columns);}catch(e){onError(String(e));}})();},[ready,local]);
  // Desktop: filter the loaded rows the same way as the worker query.
  const localRows=(f:(r:ResultRow)=>boolean)=>{const d=local!.columns.findIndex(c=>c.kind==='decoy');return local!.rows.filter(r=>(d<0||!/^(1|true)$/i.test(r.cells[d]??''))&&f(r));};
  useEffect(()=>{if(!name)return;let live=true;setBusy(true);
    if(local){const t=q.trim().toLowerCase();setRows(localRows(r=>r.q!==null&&r.q<=0.01&&(!t||r.cells.some(c=>String(c).toLowerCase().includes(t)))).slice(0,60));setBusy(false);return;}
    void pageWorkerResults('',name,{offset:0,limit:60,query:q,run:'',maxQ:0.01,sort:null,columnFilters:{decoy:{text:'0'}}})
      .then(p=>{if(live)setRows(p.rows);}).catch(e=>onError(String(e))).finally(()=>{if(live)setBusy(false);});return ()=>{live=false;};},[name,q,local]);
  const col=(row:ResultRow,kind:string)=>{const i=columns.findIndex(c=>c.kind===kind);return i<0?'':row.cells[i]??'';};
  const seen=new Set<string>();
  const unique=rows.filter(r=>{const k=col(r,'precursorId')||`${col(r,'peptide')}/${col(r,'charge')}`;if(seen.has(k))return false;seen.add(k);return true;});
  async function pick(row:ResultRow){
    onError('');
    try{
      const id=col(row,'precursorId')||null,sequence=col(row,'peptide')||col(row,'sequence'),charge=Number(col(row,'charge'))||2;
      // Every run's peak for this precursor.
      const all=id&&local?localRows(r=>col(r,'precursorId')===id):id?(await pageWorkerResults('',name,{offset:0,limit:64,query:'',run:'',maxQ:null,sort:null,columnFilters:{precursorId:{text:id},decoy:{text:'0'}}})).rows:[row];
      const peaks:Record<string,RunPeak>={};
      for(const r of all){const left=Number(col(r,'rtLeft')),right=Number(col(r,'rtRight')),apex=Number(col(r,'rt'));if(Number.isFinite(apex))peaks[r.run]={left:Number.isFinite(left)?left:apex,right:Number.isFinite(right)?right:apex,apex,q:r.q};}
      onPick({sequence,charge,rtCentre:Number(col(row,'rt'))||null,peaks,...await withFragments(reference,id,sequence,charge)});
    }catch(e){onError(String(e));}
  }
  if(!ready)return <p className="muted small">Complete an analysis to choose a peptide that OpenDIA found.</p>;
  return <div className="raw-pep-picker">
    <div className="raw-pep-row"><label className="grow"><span><Search size={13}/> Search a peptide or protein</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="e.g. CDTDVPFQLK"/></label><span className="muted small">{busy?'Searching…':`Identified (q ≤ 1%) · ${unique.length} shown`}</span></div>
    <PickTable heads={['Peptide','Charge','RT (s)','Protein','q-value']} rows={unique.map(r=>[col(r,'peptide'),col(r,'charge'),fmt(Number(col(r,'rt'))),col(r,'protein'),r.q===null?'—':r.q.toExponential(1)])} onPick={i=>void pick(unique[i])}/>
  </div>;
}

function LibraryPicker({reference,onPick,onError}:{reference:string;onPick:(p:RawPeptide)=>void;onError:(e:string)=>void}){
  const [query,setQuery]=useState(''),[rows,setRows]=useState<LibraryRow[]>([]),[busy,setBusy]=useState(false);
  const q=useDebounced(query);
  useEffect(()=>{if(!isLibrary(reference))return;let live=true;setBusy(true);
    void rawCall<{rows:LibraryRow[]}>('library_search',{path:reference,query:q,limit:60}).then(r=>{if(live)setRows(r.rows);}).catch(e=>onError(String(e))).finally(()=>{if(live)setBusy(false);});return ()=>{live=false;};},[reference,q]);
  async function pick(r:LibraryRow){onError('');try{onPick({sequence:r.sequence,charge:r.charge??2,rtCentre:null,peaks:{},...await withFragments(reference,r.precursorId,r.sequence,r.charge??2)});}catch(e){onError(String(e));}}
  if(!isLibrary(reference))return <p className="muted small">The analysis uses a FASTA file, not a spectral library. Choose a peptide from the results or type one.</p>;
  return <div className="raw-pep-picker">
    <div className="raw-pep-row"><label className="grow"><span><Search size={13}/> Search {fileName(reference)}</span><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Peptide or protein"/></label><span className="muted small">{busy?'Searching…':`${rows.length} shown`}</span></div>
    <PickTable heads={['Peptide','Charge','Precursor m/z','Library RT','Protein']} rows={rows.map(r=>[r.sequence,String(r.charge??''),fmt(r.precursorMz,4),fmt(r.libraryRt),r.proteins??''])} onPick={i=>void pick(rows[i])}/>
    <p className="muted small">The library RT is not in seconds of your run, so the whole run is read. This takes longer than a peptide from the results.</p>
  </div>;
}

function TypedPeptide({onPick,onError}:{onPick:(p:RawPeptide)=>void;onError:(e:string)=>void}){
  const [seq,setSeq]=useState(''),[charge,setCharge]=useState(2),[rt,setRt]=useState(''),[im,setIm]=useState(''),[mzText,setMzText]=useState('');
  async function go(){
    onError('');
    try{
      const nums=mzText.split(/[\s,;]+/).map(Number).filter(v=>v>0);
      const base=nums.length>=2?{precursorMz:nums[0],fragments:nums.slice(1).map(mz=>({label:`m/z ${mz}`,mz})),im:null,source:'typed m/z values'}:await withFragments('',null,seq,charge);
      onPick({sequence:nums.length>=2?`m/z ${nums[0]}`:seq.trim(),charge,rtCentre:rt?Number(rt):null,peaks:{},...base,im:im?Number(im):base.im});
    }catch(e){onError(String(e));}
  }
  return <div className="raw-pep-row">
    <label className="grow">Peptide (UniMod names allowed)<input value={seq} onChange={e=>setSeq(e.target.value)} placeholder="e.g. PEPTIDEK or C(UniMod:4)DTDVPFQLK" onKeyDown={e=>{if(e.key==='Enter')void go();}}/></label>
    <label>Charge<select value={charge} onChange={e=>setCharge(+e.target.value)}>{[1,2,3,4,5].map(z=><option key={z}>{z}</option>)}</select></label>
    <label>RT centre (s)<input value={rt} onChange={e=>setRt(e.target.value)} placeholder="Whole run" inputMode="decimal"/></label>
    <label>1/K0 (timsTOF)<input value={im} onChange={e=>setIm(e.target.value)} placeholder="All" inputMode="decimal"/></label>
    <label className="grow">Or m/z values: precursor, then fragments<input value={mzText} onChange={e=>setMzText(e.target.value)} placeholder="e.g. 582.319, 951.48, 822.43"/></label>
    <button type="button" className="button primary small-btn" disabled={!seq.trim()&&!mzText.trim()} onClick={()=>void go()}>Show signal</button>
  </div>;
}

function PickTable({heads,rows,onPick}:{heads:string[];rows:string[][];onPick:(i:number)=>void}){
  const [sel,setSel]=useState<number|null>(null);
  return <div className="raw-pep-table"><table><thead><tr>{heads.map(h=><th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((r,i)=><tr key={i} className={sel===i?'on':''} tabIndex={0} onClick={()=>{setSel(i);onPick(i);}} onKeyDown={e=>{if(e.key==='Enter'){setSel(i);onPick(i);}}}>{r.map((c,j)=><td key={j}>{c}</td>)}</tr>)}</tbody></table>
    {!rows.length&&<p className="muted small">No peptides match.</p>}</div>;
}

function download(blob:Blob,name:string){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);}

/** One image of the whole view: title, every run panel and the legend, laid out as on screen. */
async function saveView(root:HTMLElement|null,title:string,subtitle:string,name:string,format:'png'|'svg'){
  if(!root)return;
  const o=root.getBoundingClientRect(),top=40,W=Math.ceil(o.width),H=Math.ceil(o.height)+top+8;
  const esc=(t:string)=>t.replace(/&/g,'&amp;').replace(/</g,'&lt;');
  let s=`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><style>text{font-family:Inter,Arial,sans-serif}.trace-axis-tick{font:18px sans-serif;fill:#4a647c}.trace-axis-label{font:600 19px sans-serif;fill:#385a76}</style><rect width="100%" height="100%" fill="#fff"/>`;
  s+=`<text x="0" y="16" font-size="16" font-weight="700" fill="#152338">${esc(title)}</text><text x="0" y="32" font-size="11" fill="#7d8da0">${esc(subtitle)}</text>`;
  const at=(r:DOMRect)=>({x:r.left-o.left,y:r.top-o.top+top});
  root.querySelectorAll<HTMLElement>('.raw-pep-panel').forEach(p=>{const {x,y}=at(p.getBoundingClientRect());s+=`<rect x="${x}" y="${y}" width="${p.offsetWidth}" height="${p.offsetHeight}" rx="10" fill="none" stroke="#e6edf4"/>`;});
  root.querySelectorAll<HTMLElement>('.raw-run-head,.raw-run-meta,.trace-figure-head h3,.trace-legend-label').forEach(el=>{
    const r=el.getBoundingClientRect(),cs=getComputedStyle(el),{x,y}=at(r);if(!r.width)return;
    const sw=el.querySelector('i');if(sw){const b=sw.getBoundingClientRect(),p=at(b);s+=`<rect x="${p.x}" y="${p.y}" width="${b.width}" height="${Math.max(3,b.height)}" rx="2" fill="${getComputedStyle(sw).backgroundColor}"/>`;}
    s+=`<text x="${x+(sw?sw.getBoundingClientRect().width+6:0)}" y="${y+r.height*0.72}" font-size="${cs.fontSize}" font-weight="${cs.fontWeight}" fill="${cs.color}">${esc(el.textContent?.trim()??'')}</text>`;});
  root.querySelectorAll<SVGSVGElement>('svg.trace-plot').forEach(el=>{const r=el.getBoundingClientRect(),{x,y}=at(r),c=el.cloneNode(true) as SVGSVGElement;c.setAttribute('x',String(x));c.setAttribute('y',String(y));c.setAttribute('width',String(r.width));c.setAttribute('height',String(r.height));s+=new XMLSerializer().serializeToString(c);});
  const blob=new Blob([s+'</svg>'],{type:'image/svg+xml;charset=utf-8'});
  if(format==='svg'){download(blob,`${name}.svg`);return;}
  const url=URL.createObjectURL(blob),img=new Image();
  await new Promise<void>((ok,bad)=>{img.onload=()=>ok();img.onerror=()=>bad(new Error('Cannot draw the image'));img.src=url;});
  const cv=document.createElement('canvas');cv.width=W*2;cv.height=H*2;const g=cv.getContext('2d')!;g.scale(2,2);g.drawImage(img,0,0);URL.revokeObjectURL(url);
  cv.toBlob(b=>{if(b)download(b,`${name}.png`);},'image/png');
}
