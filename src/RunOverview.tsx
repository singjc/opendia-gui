/** Run overview on the Raw data tab: run numbers, MS1 peak map, the DIA windows of one cycle,
 * and the MS1 and MS2 spectra of the chosen time and window. Everything is read from the raw file. */
import {useEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight} from 'lucide-react';
import {RawPeakMap} from './RawPlot';
import TracePlot from './TracePlot';
import {rawCall} from './rawApi';

export type RawInspectionRequest={path:string;nonce:number};
export type RawOverview={format?:string;totalSpectra:number;ms1Spectra:number;ms2Spectra:number;rtStart:number;rtEnd:number;sampledMs1:number;mapPoints:[number,number,number,number][];averageMs1CycleTime?:number|null;distinctIsolationWindows?:number;distinctWindowsExact?:boolean};
type Spectrum={scanIndex:number;msLevel:number;rt:number;peaks:[number,number][];totalPeaks:number};
type Window={scanIndex:number;rt:number;low:number;high:number;im:[number,number]|null};
type Cycle={groupIndex:number;groupCount:number;groupStartScan:number;previousGroupStart:number|null;nextGroupStart:number|null;events:Window[]};
export type OverviewTarget={mz:number;rt:number|null;label:string};

const num=(v:number|null|undefined,d=1)=>v===null||v===undefined||!Number.isFinite(v)?'—':v.toLocaleString(undefined,{maximumFractionDigits:d});
const winText=(w:Window)=>`${num(w.low,1)}–${num(w.high,1)} m/z${w.im?` · 1/K0 ${w.im[0].toFixed(2)}–${w.im[1].toFixed(2)}`:''}`;
/** The window that holds `mz` (the narrowest one), else the middle window. */
export const pickWindow=(events:Window[],mz:number|null)=>(mz===null?null:events.filter(e=>mz>=e.low&&mz<=e.high).sort((a,b)=>(a.high-a.low)-(b.high-b.low))[0])??events[Math.floor(events.length/2)]??null;
const nearestScan=(o:RawOverview,rt:number)=>o.mapPoints.reduce((b,p)=>Math.abs(p[0]-rt)<Math.abs(b[0]-rt)?p:b,o.mapPoints[0]??[0,0,0,0])[3];

export function RunStats({overview:o}:{overview:RawOverview}){
  return <div className="run-ov-stats" data-tour="raw-metrics">
    <span><strong>{o.totalSpectra.toLocaleString()}</strong> spectra</span>
    <span><strong>{o.ms1Spectra.toLocaleString()}</strong> MS1</span>
    <span><strong>{o.ms2Spectra.toLocaleString()}</strong> MS2</span>
    <span><strong>{num((o.rtEnd-o.rtStart)/60)}</strong> min</span>
    {typeof o.averageMs1CycleTime==='number'&&<span title="Average time between MS1 scans">cycle <strong>{num(o.averageMs1CycleTime,2)} s</strong></span>}
    {o.distinctIsolationWindows!==undefined&&<span title="Number of different isolation windows"><strong>{o.distinctWindowsExact===false?'≥':''}{o.distinctIsolationWindows}</strong> DIA windows</span>}
  </div>;
}

export default function RunOverview({path,overview,error,target=null,onPickTime}:{path:string;overview:RawOverview|null;error?:string;target?:OverviewTarget|null;onPickTime?:(rt:number)=>void}){
  const [cycle,setCycle]=useState<Cycle|null>(null),[win,setWin]=useState<Window|null>(null);
  const [ms1,setMs1]=useState<Spectrum|null>(null),[ms2,setMs2]=useState<Spectrum|null>(null);
  const [busy,setBusy]=useState(false),[failed,setFailed]=useState('');
  const epoch=useRef(0),winEpoch=useRef(0);
  async function showWindow(w:Window){
    const e=++winEpoch.current;setWin(w);
    try{const s=await rawCall<Spectrum>('spectrum',{path,scanIndex:w.scanIndex});if(e===winEpoch.current)setMs2(s);}catch(x){if(e===winEpoch.current)setFailed(String(x));}
  }
  /** Open the cycle that holds scan `id`, its MS1 spectrum, and the window that holds `mz`. */
  async function showCycle(id:number,mz:number|null,fromUser:boolean){
    const e=++epoch.current;setBusy(true);setFailed('');
    try{
      const c=await rawCall<Cycle>('scheme',{path,scanIndex:id,before:0,after:0});if(e!==epoch.current)return;
      setCycle(c);
      const [s]=await Promise.all([rawCall<Spectrum>('spectrum',{path,scanIndex:c.groupStartScan}),(async()=>{const w=pickWindow(c.events,mz);if(w)await showWindow(w);else{setWin(null);setMs2(null);}})()]);
      if(e!==epoch.current)return;
      setMs1(s);if(fromUser)onPickTime?.(s.rt);
    }catch(x){if(e===epoch.current)setFailed(String(x));}
    finally{if(e===epoch.current)setBusy(false);}
  }
  // Start at the chosen peptide, else in the middle of the run.
  useEffect(()=>{
    setCycle(null);setWin(null);setMs1(null);setMs2(null);
    if(!overview||!overview.mapPoints.length)return;
    const rt=target?.rt??(overview.rtStart+overview.rtEnd)/2;
    void showCycle(nearestScan(overview,rt),target?.mz??null,false);
  },[path,overview,target?.mz,target?.rt]);
  const step=(id:number|null)=>{if(id!==null)void showCycle(id,win?(win.low+win.high)/2:null,true);};

  if(error)return <p className="inline-error" role="alert">{error}</p>;
  if(!overview)return <p className="muted small" role="status">Reading the run… The first time can take a minute for a large file.</p>;
  const spec=(s:Spectrum,label:string)=>({kind:'spectrum' as const,matchedRows:0,skippedRows:0,traces:[{label,precursorId:null,transitionId:null,x:s.peaks.map(p=>p[0]),y:s.peaks.map(p=>p[1])}]});
  return <div className="run-ov" data-tour="raw-explorer">
    <div className="run-ov-grid">
      <RawPeakMap key={path} points={overview.mapPoints} rtStart={overview.rtStart} rtEnd={overview.rtEnd} target={target}
        selected={ms1?{rt:ms1.rt,low:win?.low??null,high:win?.high??null}:null} onPick={(id,_rt,mz)=>void showCycle(id,mz,true)}/>
      <div className="raw-plot-frame" data-tour="raw-scheme">
        <div className="raw-plot-toolbar"><strong>DIA windows</strong><span className="muted small">{cycle?`${cycle.events.length} windows in this cycle · click one to see its MS2 spectrum`:''}</span></div>
        {cycle?<WindowPlot events={cycle.events} selected={win} target={target?.mz??null} onPick={w=>void showWindow(w)}/>:<p className="muted small">Loading…</p>}
      </div>
    </div>
    <div className="run-ov-nav" data-tour="raw-spectrum">
      <button type="button" className="button secondary small-btn" aria-label="Previous cycle" disabled={busy||cycle?.previousGroupStart==null} onClick={()=>step(cycle?.previousGroupStart??null)}><ChevronLeft size={15}/></button>
      <strong>{ms1?`${num(ms1.rt)} s`:'—'}</strong>
      <span className="muted small">{cycle?`cycle ${(cycle.groupIndex+1).toLocaleString()} of ${cycle.groupCount.toLocaleString()}`:''}{win?` · window ${winText(win)}`:''}</span>
      <button type="button" className="button secondary small-btn" aria-label="Next cycle" disabled={busy||cycle?.nextGroupStart==null} onClick={()=>step(cycle?.nextGroupStart??null)}><ChevronRight size={15}/></button>
      {busy&&<span className="muted small" role="status">Reading…</span>}
    </div>
    {failed&&<p className="inline-error" role="alert">{failed}</p>}
    <div className="run-ov-spectra">
      {ms1&&<TracePlot key={`ms1-${ms1.scanIndex}`} result={spec(ms1,'MS1 peaks')} compact compactHover bare title={`MS1 spectrum at ${num(ms1.rt)} s`}
        peak={win?{left:win.low,right:win.high,apex:null}:null} exportName={`ms1_scan_${ms1.scanIndex}`}/>}
      {ms2&&win&&<TracePlot key={`ms2-${ms2.scanIndex}`} result={spec(ms2,'MS2 peaks')} compact compactHover bare title={`MS2 spectrum · ${winText(win)}`} exportName={`ms2_scan_${ms2.scanIndex}`}/>}
    </div>
  </div>;
}

/** The isolation windows of one cycle: m/z against 1/K0 (diaPASEF) or against acquisition order. */
function WindowPlot({events,selected,target,onPick}:{events:Window[];selected:Window|null;target:number|null;onPick:(w:Window)=>void}){
  const W=520,H=300,L=56,R=12,T=12,B=40,pw=W-L-R,ph=H-T-B;
  const hasIm=events.some(e=>e.im);
  const lo=Math.min(...events.map(e=>e.low)),hi=Math.max(...events.map(e=>e.high));
  const y0=hasIm?Math.min(...events.map(e=>e.im?.[0]??Infinity)):0,y1=hasIm?Math.max(...events.map(e=>e.im?.[1]??-Infinity)):events.length;
  const x=(mz:number)=>L+(mz-lo)/Math.max(1e-9,hi-lo)*pw;
  const y=(v:number)=>T+(hasIm?1-(v-y0)/Math.max(1e-9,y1-y0):v/Math.max(1,y1))*ph;
  const ticks=[0,.25,.5,.75,1];
  const same=(a:Window|null,b:Window)=>a?.scanIndex===b.scanIndex;
  if(!events.length)return <p className="muted small">This cycle has no MS2 windows.</p>;
  return <svg className="run-ov-windows" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="DIA isolation windows of the selected cycle">
    <rect x={L} y={T} width={pw} height={ph} fill="#f8fbff" stroke="#d9e5f0"/>
    {ticks.map(t=><g key={t}><text x={L+t*pw} y={H-B+16} textAnchor="middle" className="raw-plot-tick">{num(lo+t*(hi-lo),0)}</text>
      {hasIm&&<text x={L-6} y={T+(1-t)*ph+4} textAnchor="end" className="raw-plot-tick">{(y0+t*(y1-y0)).toFixed(2)}</text>}</g>)}
    <text x={L+pw/2} y={H-6} textAnchor="middle" className="raw-plot-axis">Isolation m/z</text>
    <text x="14" y={T+ph/2} transform={`rotate(-90 14 ${T+ph/2})`} textAnchor="middle" className="raw-plot-axis">{hasIm?'1/K0':'Order in cycle'}</text>
    {events.map((e,i)=>{const on=same(selected,e);const [a,b]=hasIm&&e.im?[y(e.im[1]),y(e.im[0])]:[y(i)+1,y(i+1)-1];
      return <rect key={e.scanIndex} x={x(e.low)} y={a} width={Math.max(2,x(e.high)-x(e.low))} height={Math.max(2,b-a)} rx="2"
        fill={on?'#f97316':'#8bbbe0'} fillOpacity={on?.85:.55} stroke={on?'#c2410c':'#4f8fc0'} strokeWidth={on?2:1} style={{cursor:'pointer'}} onClick={()=>onPick(e)}>
        <title>{`${winText(e)} · scan ${e.scanIndex}`}</title></rect>;})}
    {target!==null&&target>=lo&&target<=hi&&<line x1={x(target)} x2={x(target)} y1={T} y2={T+ph} stroke="#15803d" strokeDasharray="6 4" strokeWidth="1.6" pointerEvents="none"/>}
  </svg>;
}
