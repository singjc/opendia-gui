import {useEffect,useMemo,useRef,useState} from 'react';
import {RawPeakMap,RawSpectrumPlot} from './RawPlot';
import AcquisitionScheme,{type SchemeResponse,type SchemeMode} from './AcquisitionScheme';
import {rawCall} from './rawApi';

export type RawInspectionRequest={path:string;nonce:number};
export type RawOverview={format?:string;totalSpectra:number;ms1Spectra:number;ms2Spectra:number;otherSpectra:number;rtStart:number;rtEnd:number;sampledMs1:number;sampledMs2?:number;ms2MapPoints?:[number,number,number,number][];mapPoints:[number,number,number,number][];isolationEventCount?:number;sampledIsolationEvents?:number;ms1Ms2Groups?:number;averageMs1CycleTime?:number|null;ms1CycleIntervals?:number;distinctIsolationWindows?:number;distinctWindowsExact?:boolean;isolationEvents?:[number,number,number,number][]};
export type RawSpectrum={scanIndex:number;nativeId:string;msLevel:number;rt:number;totalPeaks:number;displayPeaks:number;precursorMz:number|null;peaks:[number,number][]};
const axis=(num:number)=>Number.isFinite(num)?num.toLocaleString(undefined,{maximumFractionDigits:2}):'—';

/** Run summary numbers; shown above the overview plots and in the collapsed heading. */
export function RunMetrics({overview}:{overview:RawOverview}){
  return <div className="raw-explorer-metrics" data-tour="raw-metrics">
    <span><strong>{overview.totalSpectra.toLocaleString()}</strong>Total spectra</span>
    <span><strong>{overview.ms1Spectra.toLocaleString()}</strong>MS1 spectra</span>
    <span><strong>{overview.ms2Spectra.toLocaleString()}</strong>MS2 spectra</span>
    <span><strong>{axis((overview.rtEnd-overview.rtStart)/60)} min</strong>Run length</span>
    <span title="Average time between MS1 scans"><strong>{typeof overview.averageMs1CycleTime==='number' && Number.isFinite(overview.averageMs1CycleTime)?`${axis(overview.averageMs1CycleTime)} s`:'—'}</strong>Cycle time</span>
    <span title="Number of different isolation windows"><strong>{overview.distinctIsolationWindows===undefined?'—':`${overview.distinctWindowsExact===false?'≥':''}${overview.distinctIsolationWindows.toLocaleString()}`}</strong>DIA windows</span>
  </div>;
}

/** Overview of one run: MS1 peak map, DIA window scheme, MS2 peak map and single spectra, read from the raw file.
 * `target` marks the chosen peptide on the MS1 map. `onPickTime` passes a clicked scan's time to the peptide plots. */
export default function RawDataExplorer({path,overview,error:loadError,target=null,onPickTime}:{path:string;overview:RawOverview|null;error?:string;target?:{mz:number;rt:number|null;label:string}|null;onPickTime?:(rt:number)=>void}){
  const requestEpoch=useRef(0);
  const [spectrum,setSpectrum]=useState<RawSpectrum|null>(null);
  const [scan,setScan]=useState('0'),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [schemeMode,setSchemeMode]=useState<SchemeMode>('cycle');
  const [scheme,setScheme]=useState<SchemeResponse|null>(null);
  const [schemeBusy,setSchemeBusy]=useState(false),[schemeError,setSchemeError]=useState('');
  const schemeEpoch=useRef(0);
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
  // A new run or overview clears the old scan and loads the first DIA cycle.
  useEffect(()=>{
    requestEpoch.current++;schemeEpoch.current++;
    setSpectrum(null);setScheme(null);setSchemeError('');setSchemeBusy(false);setError('');setBusy(false);
    if(overview){const firstScan=overview.mapPoints[0]?.[3]??0;setScan(String(firstScan));void loadScheme(path,firstScan,schemeMode);}
  },[path,overview]);
  async function loadScheme(file:string,id:number,mode:SchemeMode){
    if(mode==='full')return;
    const epoch=++schemeEpoch.current;
    setSchemeBusy(true);setSchemeError('');
    try{
      const result=await rawCall<SchemeResponse>('scheme',{path:file,scanIndex:id,before:mode==='nearby'?1:0,after:mode==='nearby'?1:0});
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
  async function loadScan(value=scan,updateScheme=true){
    const id=Number(value);
    if(!Number.isSafeInteger(id)||id<0||!overview||id>=overview.totalSpectra){setError('Choose a valid zero-based spectrum index.');return;}
    const epoch=++requestEpoch.current;
    setBusy(true);setError('');
    try{const result=await rawCall<RawSpectrum>('spectrum',{path,scanIndex:id});if(epoch===requestEpoch.current){setSpectrum(result);setScan(String(id));onPickTime?.(result.rt);if(updateScheme&&schemeMode!=='full')await loadScheme(path,id,schemeMode);}}
    catch(e){if(epoch===requestEpoch.current)setError(String(e));}
    finally{if(epoch===requestEpoch.current)setBusy(false);}
  }
  if(loadError)return <p className="inline-error" role="alert">{loadError}</p>;
  if(!overview)return <p className="muted small" role="status">Reading the run… The first time can take a minute for a large file.</p>;
  return <div className="raw-explorer-card" data-tour="raw-explorer">
    <RunMetrics overview={overview}/>
    {error&&<p className="inline-error" role="alert">{error}</p>}
    <p className="muted small">Left: the strongest MS1 peaks over time (a sample of {overview.sampledMs1.toLocaleString()} of {overview.ms1Spectra.toLocaleString()} scans){target?'. The green line is the chosen peptide':''}. Right: which m/z window each MS2 scan isolated. Click either plot to open that scan's spectrum{onPickTime?' and move the peptide plots to its time':''}.</p>
    <div className="raw-map-grid">
      <RawPeakMap key={`${path}-ms1`} kind="ms1" points={overview.mapPoints} rtStart={overview.rtStart} rtEnd={overview.rtEnd} selectedScan={spectrum?.scanIndex} selectedIsolation={selectedIsolation} target={target} onSelectScan={id=>{if(!busy&&!schemeBusy)void loadScan(String(id));}}/>
      <AcquisitionScheme mode={schemeMode} onMode={changeSchemeMode} scheme={scheme} sampled={overview.isolationEvents||[]} rtStart={overview.rtStart} rtEnd={overview.rtEnd} selectedScan={selectedIsolation?.scanIndex} busy={schemeBusy} error={schemeError} onSelectScan={id=>{if(!busy&&!schemeBusy)void loadScan(String(id),schemeMode==='full');}} onNavigate={navigateScheme}/>
    </div>
    <details className="raw-fragment-details"><summary>Fragment signal (MS2) · {overview.sampledMs2?.toLocaleString()||0} sampled scans</summary>
      <RawPeakMap key={`${path}-ms2`} kind="ms2" points={overview.ms2MapPoints||[]} rtStart={overview.rtStart} rtEnd={overview.rtEnd} selectedScan={spectrum?.scanIndex} onSelectScan={id=>{if(!busy&&!schemeBusy)void loadScan(String(id));}}/>
      <p className="muted small">The strongest fragment peaks over time.</p>
    </details>
    <div className="raw-explorer-row"><label>Scan number<input type="number" min="0" max={Math.max(0,overview.totalSpectra-1)} step="1" value={scan} onChange={e=>setScan(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')void loadScan();}}/></label>
      <button className="button secondary" disabled={busy} onClick={()=>void loadScan()}>Show spectrum</button>
      <span className="muted small">Scans are numbered from 0.</span></div>
    {spectrum&&<section className="raw-spectrum" data-tour="raw-spectrum">
      <h3>Measured spectrum · scan {spectrum.scanIndex} (MS{spectrum.msLevel})</h3>
      <p className="muted small">RT {axis(spectrum.rt)} s · {spectrum.nativeId} · {spectrum.totalPeaks.toLocaleString()} source peaks {spectrum.precursorMz!=null?`· precursor m/z ${axis(spectrum.precursorMz)}`:''}</p>
      <RawSpectrumPlot key={spectrum.scanIndex} peaks={spectrum.peaks}/>
      <p className="muted small">Showing {spectrum.displayPeaks.toLocaleString()} most intense source peaks, plotted at their original m/z and intensity. No centroiding, normalization, or invented ions.</p>
    </section>}
  </div>;
}
