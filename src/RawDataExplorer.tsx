import {useEffect,useMemo,useRef,useState} from 'react';
import {isTauri} from '@tauri-apps/api/core';
import {ArrowRight,Search} from 'lucide-react';
import {RawPeakMap,RawSpectrumPlot} from './RawPlot';
import AcquisitionScheme,{type SchemeResponse,type SchemeMode} from './AcquisitionScheme';

export type RawInspectionRequest={path:string;nonce:number};
const isIndexedMzML=(file:string)=>/\.(mzml(?:\.gz)?|d|raw)$/i.test(file); // Formats the raw reader opens.
export type RawOverview={totalSpectra:number;ms1Spectra:number;ms2Spectra:number;otherSpectra:number;rtStart:number;rtEnd:number;sampledMs1:number;sampledMs2?:number;ms2MapPoints?:[number,number,number,number][];mapPoints:[number,number,number,number][];isolationEventCount?:number;sampledIsolationEvents?:number;ms1Ms2Groups?:number;averageMs1CycleTime?:number|null;ms1CycleIntervals?:number;distinctIsolationWindows?:number;distinctWindowsExact?:boolean;isolationEvents?:[number,number,number,number][]};
export type RawSpectrum={scanIndex:number;nativeId:string;msLevel:number;rt:number;totalPeaks:number;displayPeaks:number;precursorMz:number|null;peaks:[number,number][]};
async function preview<T>(path:string,operation:'overview'|'spectrum'|'scheme',scanIndex?:number,before?:number,after?:number):Promise<T>{
  const response=await fetch('/api/local/raw/preview',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({path,operation,scanIndex,before,after})});
  const body=await response.json() as {ok?:boolean;result?:T;error?:string};
  if(!response.ok||!body.ok||!body.result)throw new Error(body.error||`Raw explorer HTTP ${response.status}`);
  return body.result;
}
const axis=(num:number)=>Number.isFinite(num)?num.toLocaleString(undefined,{maximumFractionDigits:2}):'—';

/** Pre-analysis inspection of measured indexed mzML data; never converts XICs into a fake peak map. */
export default function RawDataExplorer({workerConnected,rawFiles=[],inspectionRequest=null,onConfigureInputs}:{workerConnected:boolean;rawFiles?:string[];inspectionRequest?:RawInspectionRequest|null;onConfigureInputs?:()=>void}){
  const [path,setPath]=useState('');
  const requestHandled=useRef<number|null>(null),requestEpoch=useRef(0);
  const [overview,setOverview]=useState<RawOverview|null>(null),[spectrum,setSpectrum]=useState<RawSpectrum|null>(null);
  const [scan,setScan]=useState('0'),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [rawAvailable,setRawAvailable]=useState(false);
  const [schemeMode,setSchemeMode]=useState<SchemeMode>('cycle');
  const [scheme,setScheme]=useState<SchemeResponse|null>(null);
  const [schemeBusy,setSchemeBusy]=useState(false),[schemeError,setSchemeError]=useState('');
  const schemeEpoch=useRef(0);
  const available=workerConnected&&!isTauri();
  const selectedIsolation=useMemo(()=>{
    if(spectrum){
      const exact=scheme?.events.find(e=>e.scanIndex===spectrum.scanIndex);
      if(exact)return {rt:exact.rt,low:exact.low,high:exact.high,scanIndex:exact.scanIndex};
      const sample=overview?.isolationEvents?.find(e=>e[3]===spectrum.scanIndex);
      if(sample)return {rt:sample[0],low:sample[1],high:sample[2],scanIndex:sample[3]};
      if(spectrum.msLevel===2)return null; // Never replace a selected MS2 scan's missing metadata with another window.
    }
    if(schemeMode==='full'){
      const sample=overview?.isolationEvents?.[0];
      return sample?{rt:sample[0],low:sample[1],high:sample[2],scanIndex:sample[3]}:null;
    }
    const first=scheme?.events.find(e=>e.groupIndex===scheme.groupIndex);
    return first?{rt:first.rt,low:first.low,high:first.high,scanIndex:first.scanIndex}:null;
  },[spectrum,scheme,overview,schemeMode]);
  // Inputs are owned by Analysis. Never preserve a path removed from that selection.
  useEffect(()=>{
    setPath(current=>rawFiles.includes(current)?current:(rawFiles.find(isIndexedMzML)||rawFiles[0]||''));
    requestEpoch.current++;schemeEpoch.current++;
    setOverview(null);setSpectrum(null);setScheme(null);setSchemeError('');setSchemeBusy(false);setError('');
  },[rawFiles]);
  useEffect(()=>{
    if(!inspectionRequest||requestHandled.current===inspectionRequest.nonce||!rawFiles.includes(inspectionRequest.path))return;
    const file=inspectionRequest.path;
    setPath(file);setOverview(null);setSpectrum(null);setScheme(null);setSchemeError('');setError('');
    requestEpoch.current++;schemeEpoch.current++;
    if(!isIndexedMzML(file)){requestHandled.current=inspectionRequest.nonce;return;}
    if(available&&rawAvailable){requestHandled.current=inspectionRequest.nonce;void inspect(file);}
  },[inspectionRequest,rawFiles,available,rawAvailable]);
  useEffect(()=>{
    if(!available){setRawAvailable(false);return;}
    let live=true;
    void fetch('/api/local/status',{credentials:'same-origin',cache:'no-store'})
      .then(response=>response.ok?response.json():Promise.reject(new Error('Worker unavailable')))
      .then((status:{rawAvailable?:boolean})=>{if(live)setRawAvailable(!!status.rawAvailable);})
      .catch(()=>{if(live)setRawAvailable(false);});
    return ()=>{live=false;};
  },[available]);
  async function loadScheme(file:string,id:number,mode:SchemeMode){
    if(mode==='full')return;
    const epoch=++schemeEpoch.current;
    setSchemeBusy(true);setSchemeError('');
    try{
      const result=await preview<SchemeResponse>(file,'scheme',id,mode==='nearby'?1:0,mode==='nearby'?1:0);
      if(epoch===schemeEpoch.current){setScheme(result);}
    }catch(e){if(epoch===schemeEpoch.current){setScheme(null);setSchemeError(String(e));}}
    finally{if(epoch===schemeEpoch.current)setSchemeBusy(false);}
  }
  function changeSchemeMode(next:SchemeMode){
    setSchemeMode(next);
    if(next!=='full'&&overview&&!busy)void loadScheme(path,scheme?.groupStartScan??Number(scan),next);
  }
  function navigateScheme(id:number){
    setSpectrum(null);setScan(String(id));
    void loadScheme(path,id,schemeMode);
  }
  async function inspect(file=path){
    if(!isIndexedMzML(file))return;
    const epoch=++requestEpoch.current;schemeEpoch.current++;
    setScheme(null);setSchemeError('');setBusy(true);setError('');setOverview(null);setSpectrum(null);
    try{const result=await preview<RawOverview>(file,'overview');if(epoch===requestEpoch.current){setOverview(result);const firstScan=result.mapPoints[0]?.[3]??0;setScan(String(firstScan));await loadScheme(file,firstScan,schemeMode);}}
    catch(e){if(epoch===requestEpoch.current)setError(String(e));}
    finally{if(epoch===requestEpoch.current)setBusy(false);}
  }
  async function loadScan(value=scan,updateScheme=true){
    const id=Number(value);
    if(!Number.isSafeInteger(id)||id<0||!overview||id>=overview.totalSpectra){setError('Choose a valid zero-based spectrum index.');return;}
    const epoch=++requestEpoch.current;
    setBusy(true);setError('');
    try{const result=await preview<RawSpectrum>(path,'spectrum',id);if(epoch===requestEpoch.current){setSpectrum(result);setScan(String(id));if(updateScheme&&schemeMode!=='full')await loadScheme(path,id,schemeMode);}}
    catch(e){if(epoch===requestEpoch.current)setError(String(e));}
    finally{if(epoch===requestEpoch.current)setBusy(false);}
  }
  return <>
    <section className="work-card raw-explorer-card" data-tour="raw-explorer">
      <h2>Run overview</h2>
      <p className="muted small">Look at the spectra and the DIA window scheme of a run. This preview reads mzML and Bruker .d files.</p>
      {!available&&<p className="web-preview-banner" role="status">The data preview needs OpenDIA running on this computer.</p>}
      {available&&!rawAvailable&&<p className="web-preview-banner" role="status">The data preview is not installed with this copy of OpenDIA.</p>}
      <div className="raw-explorer-row" data-tour="raw-input"><label className="raw-explorer-grow">Run
        <select aria-label="Choose Analysis input for raw inspection" value={rawFiles.includes(path)?path:''} onChange={e=>{requestEpoch.current++;schemeEpoch.current++;setPath(e.target.value);setOverview(null);setSpectrum(null);setScheme(null);setSchemeError('');setSchemeBusy(false);setError('');setBusy(false);}} disabled={!rawFiles.length}>
          {!rawFiles.length&&<option value="">No runs added yet</option>}
          {rawFiles.map(file=><option key={file} value={file}>{file.split(/[\\/]/).pop()||file}</option>)}
        </select></label>
        <button type="button" className="button secondary" disabled={!onConfigureInputs} onClick={onConfigureInputs}><ArrowRight size={15}/> {rawFiles.length?'Add or remove runs':'Add runs'}</button>
        <button type="button" className="button primary" disabled={!available||!rawAvailable||busy||!isIndexedMzML(path)} onClick={()=>void inspect()}><Search size={15}/>{busy?'Loading…':'Show data'}</button></div>
      {path&&!isIndexedMzML(path)&&<p className="web-preview-banner" role="status">The preview reads mzML, Bruker .d and Thermo .raw files. This run can still be analysed.</p>}
      {!rawFiles.length&&<p className="muted small">Add runs on the Analysis tab first.</p>}
      {error&&<p className="inline-error" role="alert">{error}</p>}
      {overview&&<>
        <div className="raw-explorer-metrics" data-tour="raw-metrics">
          <span><strong>{overview.totalSpectra.toLocaleString()}</strong>Total spectra</span>
          <span><strong>{overview.ms1Spectra.toLocaleString()}</strong>MS1 spectra</span>
          <span><strong>{overview.ms2Spectra.toLocaleString()}</strong>MS2 spectra</span>
          <span><strong>{axis(overview.rtEnd-overview.rtStart)} s</strong>Run length</span>
          <span title="Average time between MS1 scans"><strong>{typeof overview.averageMs1CycleTime==='number' && Number.isFinite(overview.averageMs1CycleTime)?`${axis(overview.averageMs1CycleTime)} s`:'—'}</strong>Cycle time</span>
          <span title="Number of different isolation windows"><strong>{overview.distinctIsolationWindows===undefined?'—':`${overview.distinctWindowsExact===false?'≥':''}${overview.distinctIsolationWindows.toLocaleString()}`}</strong>DIA windows</span>
        </div>
        <div className="raw-plot-heading"><h3>Precursor signal (MS1) and DIA windows</h3></div>
        <p className="muted small">Left: the strongest MS1 peaks over time (a sample of {overview.sampledMs1.toLocaleString()} of {overview.ms1Spectra.toLocaleString()} scans). Right: which m/z window each MS2 scan isolated. Click either plot to open that scan's spectrum.</p>
        <div className="raw-map-grid">
          <RawPeakMap key={`${path}-ms1`} kind="ms1" points={overview.mapPoints} rtStart={overview.rtStart} rtEnd={overview.rtEnd} selectedScan={spectrum?.scanIndex} selectedIsolation={selectedIsolation} onSelectScan={id=>{if(!busy&&!schemeBusy)void loadScan(String(id));}}/>
          <AcquisitionScheme mode={schemeMode} onMode={changeSchemeMode} scheme={scheme} sampled={overview.isolationEvents||[]} rtStart={overview.rtStart} rtEnd={overview.rtEnd} selectedScan={selectedIsolation?.scanIndex} busy={schemeBusy} error={schemeError} onSelectScan={id=>{if(!busy&&!schemeBusy)void loadScan(String(id),schemeMode==='full');}} onNavigate={navigateScheme}/>
        </div>
        <details className="raw-fragment-details"><summary>Fragment signal (MS2) · {overview.sampledMs2?.toLocaleString()||0} sampled scans</summary>
          <RawPeakMap key={`${path}-ms2`} kind="ms2" points={overview.ms2MapPoints||[]} rtStart={overview.rtStart} rtEnd={overview.rtEnd} selectedScan={spectrum?.scanIndex} onSelectScan={id=>{if(!busy&&!schemeBusy)void loadScan(String(id));}}/>
          <p className="muted small">The strongest fragment peaks over time.</p>
        </details>
        <div className="raw-explorer-row"><label>Scan number<input type="number" min="0" max={Math.max(0,overview.totalSpectra-1)} step="1" value={scan} onChange={e=>setScan(e.target.value)} /></label>
          <button className="button secondary" disabled={busy} onClick={()=>void loadScan()}>Show spectrum</button>
          <span className="muted small">Scans are numbered from 0.</span></div>
      </>}
      {spectrum&&<section className="raw-spectrum" data-tour="raw-spectrum">
        <h3>Measured spectrum · scan {spectrum.scanIndex} (MS{spectrum.msLevel})</h3>
        <p className="muted small">RT {axis(spectrum.rt)} s · {spectrum.nativeId} · {spectrum.totalPeaks.toLocaleString()} source peaks {spectrum.precursorMz!=null?`· precursor m/z ${axis(spectrum.precursorMz)}`:''}</p>
        <RawSpectrumPlot key={spectrum.scanIndex} peaks={spectrum.peaks}/>
        <p className="muted small">Showing {spectrum.displayPeaks.toLocaleString()} most intense source peaks, plotted at their original m/z and intensity. No centroiding, normalization, or invented ions.</p>
      </section>}
    </section>

  </>;
}
