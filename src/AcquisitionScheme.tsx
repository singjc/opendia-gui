import {useMemo,useState} from 'react';

export type SchemeMode='cycle'|'nearby'|'full';
export type RecordedWindow={scanIndex:number;rt:number;low:number;high:number;groupIndex:number};
export type SchemeResponse={
  groupIndex:number;groupCount:number;groupStartScan:number;
  previousGroupStart:number|null;nextGroupStart:number|null;
  neighbourhoodStart:number;neighbourhoodEnd:number;
  totalIsolationEvents:number;truncated:boolean;events:RecordedWindow[];
};
type SampledWindow=[number,number,number,number];
type Window={id:number;rt:number;low:number;high:number;group:number;ordinal:number;groupSize:number};
const fmt=(value:number)=>value.toLocaleString(undefined,{maximumFractionDigits:2});

/** Display recorded precursor isolation geometry, never measured fragment m/z as a window. */
export default function AcquisitionScheme({mode,onMode,scheme,sampled,rtStart,rtEnd,selectedScan,onSelectScan,onNavigate,busy,error}:{
  mode:SchemeMode;onMode:(mode:SchemeMode)=>void;scheme:SchemeResponse|null;
  sampled:SampledWindow[];rtStart:number;rtEnd:number;
  selectedScan?:number|null;onSelectScan:(scanIndex:number)=>void;
  onNavigate:(scanIndex:number)=>void;busy:boolean;error:string;
}){
  const [hover,setHover]=useState('');
  const {windows,count}=useMemo(()=>{
    if(mode==='full'){
      return {windows:sampled.map(([rt,low,high,id],ordinal)=>({rt,low,high,id,group:0,ordinal,groupSize:1})),count:1};
    }
    const events=(scheme?.events||[]).filter(event=>mode==='nearby'||event.groupIndex===scheme?.groupIndex);
    const groupIds=[...new Set(events.map(e=>e.groupIndex))].sort((a,b)=>a-b);
    const sizes=new Map(groupIds.map(g=>[g,events.filter(e=>e.groupIndex===g).length]));
    const offsets=new Map<number,number>();
    return {windows:events.map(e=>{
      const ordinal=offsets.get(e.groupIndex)||0;
      offsets.set(e.groupIndex,ordinal+1);
      return {rt:e.rt,low:e.low,high:e.high,id:e.scanIndex,group:e.groupIndex,ordinal,groupSize:sizes.get(e.groupIndex)||1};
    }),count:Math.max(1,(scheme?.neighbourhoodEnd||0)-(scheme?.neighbourhoodStart||0)+1)};
  },[mode,scheme,sampled]);
  const w=660,h=300,left=60,right=18,top=14,bottom=44;
  const plotWidth=w-left-right,plotHeight=h-top-bottom;
  const lows=windows.map(e=>e.low),highs=windows.map(e=>e.high);
  const lo=lows.length?Math.min(...lows):400,hi=highs.length?Math.max(...highs):1200;
  const pad=Math.max(2,(hi-lo)*.035),yMin=lo-pad,yMax=hi+pad;
  const y=(mz:number)=>top+(yMax-mz)/(yMax-yMin)*plotHeight;
  const xPosition=(entry:Window)=>{
    if(mode==='full')return left+(entry.rt-rtStart)/Math.max(.001,rtEnd-rtStart)*plotWidth;
    if(mode==='cycle')return left+(entry.ordinal+.5)/Math.max(1,windows.length)*plotWidth;
    return left+(entry.group-(scheme?.neighbourhoodStart||0)+(entry.ordinal+.5)/entry.groupSize)/count*plotWidth;
  };
  const barWidth=(entry:Window)=>mode==='full'?Math.max(1.5,Math.min(4,plotWidth/Math.max(1,windows.length))):
    Math.max(1.5,Math.min(28,plotWidth/(mode==='cycle'?Math.max(1,windows.length):count*entry.groupSize)*.78));
  return <div className="raw-plot-frame raw-scheme-panel">
    <div className="raw-plot-toolbar"><strong>DIA precursor isolation scheme</strong><span className="muted small">Recorded precursor isolation bounds (not fragment ions)</span></div>
    <div className="raw-scheme-controls" aria-label="Acquisition scheme view">
      <div className="raw-scheme-modes">
        {([['cycle','Selected group'],['nearby','Nearby groups'],['full','Full-run sample']] as const).map(([value,label])=><button key={value} type="button" disabled={busy} className={`button ${mode===value?'primary':'secondary'}`} aria-pressed={mode===value} onClick={()=>onMode(value)}>{label}</button>)}
      </div>
      {mode!=='full'&&<div className="raw-scheme-navigation">
        <button className="button secondary" type="button" disabled={busy||scheme?.previousGroupStart==null} onClick={()=>scheme?.previousGroupStart!=null&&onNavigate(scheme.previousGroupStart)}>Previous</button>
        <span className="muted small">MS1 group {scheme?`${fmt(scheme.groupIndex+1)} of ${fmt(scheme.groupCount)}`:'—'}</span>
        <button className="button secondary" type="button" disabled={busy||scheme?.nextGroupStart==null} onClick={()=>scheme?.nextGroupStart!=null&&onNavigate(scheme.nextGroupStart)}>Next</button>
      </div>}
    </div>
    {busy&&<p className="muted small raw-scheme-message" role="status">Reading recorded isolation metadata…</p>}
    {error&&mode!=='full'&&<p className="inline-error raw-scheme-message" role="alert">{error}</p>}
    {!windows.length&&!busy?<p className="muted small raw-scheme-message">No recorded isolation windows are available for this selection. Missing isolation offsets are not inferred.</p>:null}
    {!!windows.length&&<svg className="raw-scheme-svg" aria-busy={busy} style={busy?{pointerEvents:'none'}:undefined} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Recorded precursor isolation windows by MS2 event order">
      <rect x={left} y={top} width={plotWidth} height={plotHeight} fill="#f8fbff" stroke="#d7e4ee"/>
      {[0,.25,.5,.75,1].map(f=><g key={f}>
        <line x1={left} x2={left+plotWidth} y1={top+f*plotHeight} y2={top+f*plotHeight} stroke="#dde9f1" strokeDasharray="3 5"/>
        <text x={left-7} y={top+f*plotHeight+4} textAnchor="end" className="raw-plot-tick">{fmt(yMax-f*(yMax-yMin))}</text>
      </g>)}
      {windows.map((e,i)=>{
        const x=xPosition(e),bw=barWidth(e),active=e.id===selectedScan;
        return <rect key={`${e.id}-${i}`} x={x-bw/2} y={y(e.high)} width={bw} height={Math.max(1,y(e.low)-y(e.high))} rx="1" fill={active?'#e89228':e.group%2?'#96bfe0':'#76a6c9'} stroke={active?'#9a4d05':'#537da2'} strokeWidth={active?2:.65} opacity={active?1:.86} className="raw-scheme-window" role="button" tabIndex={0} aria-label={`MS2 scan ${e.id}: isolation ${fmt(e.low)} to ${fmt(e.high)} m/z at ${fmt(e.rt)} seconds`} onMouseEnter={()=>setHover(`Scan ${e.id} · RT ${fmt(e.rt)} s · precursor isolation ${fmt(e.low)}–${fmt(e.high)} m/z`)} onMouseLeave={()=>setHover('')} onClick={()=>onSelectScan(e.id)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onSelectScan(e.id);}}}>
          <title>{`MS2 scan ${e.id} · RT ${fmt(e.rt)} s · isolation ${fmt(e.low)}–${fmt(e.high)} m/z`}</title>
        </rect>;
      })}
      {mode==='nearby'&&Array.from({length:count-1},(_,i)=><line key={i} x1={left+(i+1)*plotWidth/count} x2={left+(i+1)*plotWidth/count} y1={top} y2={top+plotHeight} stroke="#7898b2" strokeDasharray="4 3"/>)}
      <text x={left+plotWidth/2} y={h-6} textAnchor="middle" className="raw-plot-axis">{mode==='cycle'?'Recorded MS2 event order':mode==='nearby'?'MS1 groups / recorded MS2 event order':'Retention time (s), sampled events'}</text>
      <text x="16" y={h/2} transform={`rotate(-90 16 ${h/2})`} textAnchor="middle" className="raw-plot-axis">Precursor isolation m/z</text>
      <text x={left} y={h-28} className="raw-plot-tick">{mode==='full'?fmt(rtStart):mode==='cycle'?'First event':`Group ${(scheme?.neighbourhoodStart||0)+1}`}</text>
      <text x={left+plotWidth} y={h-28} textAnchor="end" className="raw-plot-tick">{mode==='full'?fmt(rtEnd):mode==='cycle'?'Last event':`Group ${(scheme?.neighbourhoodEnd||0)+1}`}</text>
    </svg>}
    <div className="raw-plot-info" role="status">{hover||(mode==='full'?`Sampled overview: ${windows.length.toLocaleString()} recorded events. Not complete cycle geometry.`:scheme?.truncated?`WARNING: ${scheme.totalIsolationEvents.toLocaleString()} valid events, only ${scheme.events.length.toLocaleString()} displayed.`:`${windows.length} recorded events shown. Rectangle width indicates event order, not isolation duration. Click a window to inspect its MS2 scan.`)}</div>
  </div>;
}
