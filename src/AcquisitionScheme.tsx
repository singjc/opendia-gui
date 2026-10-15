import {useEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {RotateCcw,ZoomIn,ZoomOut} from 'lucide-react';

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
// Keep tick labels and rotated axis titles inside the SVG at small panel widths.
const frame={w:660,h:345,left:110,right:72,top:16,bottom:83};
const schemeWidth=frame.w-frame.left-frame.right;
const schemeHeight=frame.h-frame.top-frame.bottom;

/** Clamp pointer-centred zoom to the measured acquisition RT extent. Display only. */
export function zoomRtRange(rtStart:number,rtEnd:number,current:[number,number],factor:number,fraction=.5):[number,number]{
  const entire=Math.max(.000001,rtEnd-rtStart);
  const [start,end]=current;
  const span=Math.min(entire,Math.max(entire/128,(end-start)*factor));
  const f=Math.min(1,Math.max(0,fraction));
  const anchor=start+(end-start)*f;
  const nextStart=Math.max(rtStart,Math.min(rtEnd-span,anchor-span*f));
  return [nextStart,nextStart+span];
}

/** Display recorded precursor isolation geometry, never measured fragment m/z as a window. */
export default function AcquisitionScheme({mode,onMode,scheme,sampled,rtStart,rtEnd,selectedScan,onSelectScan,onNavigate,busy,error}:{
  mode:SchemeMode;onMode:(mode:SchemeMode)=>void;scheme:SchemeResponse|null;
  sampled:SampledWindow[];rtStart:number;rtEnd:number;
  selectedScan?:number|null;onSelectScan:(scanIndex:number)=>void;
  onNavigate:(scanIndex:number)=>void;busy:boolean;error:string;
}){
  const [hover,setHover]=useState('');
  // Full-run mode remains a sampled overview: zoom changes only the displayed RT range.
  const [rtView,setRtView]=useState<[number,number]|null>(null);
  const svgRef=useRef<SVGSVGElement|null>(null);
  const drag=useRef<{clientX:number;start:number;end:number}|null>(null);
  useEffect(()=>{setRtView(null);drag.current=null;},[rtStart,rtEnd,sampled]);
  const fullStart=rtView?.[0]??rtStart,fullEnd=rtView?.[1]??rtEnd;
  const zoomFull=(factor:number,fraction=.5)=>{
    setRtView(previous=>zoomRtRange(rtStart,rtEnd,previous??[rtStart,rtEnd],factor,fraction));
  };
  // React synthetic wheel handlers are often passive. Native non-passive listener keeps
  // wheel zoom inside the scheme instead of scrolling the surrounding page.
  useEffect(()=>{
    if(mode!=='full')return;
    const svg=svgRef.current;
    if(!svg)return;
    const onWheel=(event:WheelEvent)=>{
      const rect=svg.getBoundingClientRect();
      if(rect.width<=0||rect.height<=0)return;
      const x=(event.clientX-rect.left)/rect.width*frame.w;
      const y=(event.clientY-rect.top)/rect.height*frame.h;
      if(x<frame.left||x>frame.left+schemeWidth||y<frame.top||y>frame.top+schemeHeight)return;
      if(event.cancelable)event.preventDefault();
      zoomFull(event.deltaY>0?1.32:1/1.32,(x-frame.left)/schemeWidth);
    };
    svg.addEventListener('wheel',onWheel,{passive:false});
    return ()=>svg.removeEventListener('wheel',onWheel);
  },[mode,rtStart,rtEnd]);
  const panHandlers={
    onPointerDown:(event:ReactPointerEvent<SVGSVGElement>)=>{
      if(mode!=='full'||event.button!==0||(event.target as Element).closest('.raw-scheme-window'))return;
      const rect=event.currentTarget.getBoundingClientRect();
      const x=(event.clientX-rect.left)/rect.width*frame.w;
      const y=(event.clientY-rect.top)/rect.height*frame.h;
      if(x<frame.left||x>frame.left+schemeWidth||y<frame.top||y>frame.top+schemeHeight)return;
      drag.current={clientX:event.clientX,start:fullStart,end:fullEnd};
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove:(event:ReactPointerEvent<SVGSVGElement>)=>{
      if(!drag.current)return;
      const rect=event.currentTarget.getBoundingClientRect();
      const dx=(event.clientX-drag.current.clientX)/Math.max(1,rect.width)*(frame.w/schemeWidth)*(drag.current.end-drag.current.start);
      const span=drag.current.end-drag.current.start;
      const start=Math.min(rtEnd-span,Math.max(rtStart,drag.current.start-dx));
      setRtView([start,start+span]);
    },
    onPointerUp:()=>{drag.current=null;},
    onPointerCancel:()=>{drag.current=null;}
  };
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
  const visibleWindows=mode==='full'?windows.filter(e=>e.rt>=fullStart&&e.rt<=fullEnd):windows;
  const {w,h,left,top}=frame;
  const plotWidth=schemeWidth,plotHeight=schemeHeight;
  const lows=windows.map(e=>e.low),highs=windows.map(e=>e.high);
  const lo=lows.length?Math.min(...lows):400,hi=highs.length?Math.max(...highs):1200;
  const pad=Math.max(2,(hi-lo)*.035),yMin=lo-pad,yMax=hi+pad;
  const y=(mz:number)=>top+(yMax-mz)/(yMax-yMin)*plotHeight;
  const xPosition=(entry:Window)=>{
    if(mode==='full')return left+(entry.rt-fullStart)/Math.max(.000001,fullEnd-fullStart)*plotWidth;
    if(mode==='cycle')return left+(entry.ordinal+.5)/Math.max(1,windows.length)*plotWidth;
    return left+(entry.group-(scheme?.neighbourhoodStart||0)+(entry.ordinal+.5)/entry.groupSize)/count*plotWidth;
  };
  const barWidth=(entry:Window)=>mode==='full'?Math.max(1.5,Math.min(16,plotWidth/Math.max(1,visibleWindows.length)*.75)):
    Math.max(1.5,Math.min(28,plotWidth/(mode==='cycle'?Math.max(1,windows.length):count*entry.groupSize)*.78));
  return <div className="raw-plot-frame raw-scheme-panel" data-tour="raw-scheme">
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
    {mode==='full'&&<div className="raw-scheme-zoom-controls" aria-label="Full-run RT zoom controls">
      <span className="muted small">Wheel: RT zoom · drag empty space: pan · sampled events only</span>
      <button type="button" className="button secondary" aria-label="Zoom in on acquisition time" title="Zoom in (RT)" onClick={()=>zoomFull(1/1.6)}><ZoomIn size={14}/></button>
      <button type="button" className="button secondary" aria-label="Zoom out on acquisition time" title="Zoom out (RT)" onClick={()=>zoomFull(1.6)}><ZoomOut size={14}/></button>
      <button type="button" className="button secondary" aria-label="Reset acquisition time zoom" title="Reset RT zoom" onClick={()=>setRtView(null)}><RotateCcw size={14}/></button>
    </div>}
    {mode!=='full'&&windows.length>0&&windows.length<=512&&<label className="raw-scheme-select">Select isolation window
      <select aria-label="Select isolation window" value={windows.some(w=>w.id===selectedScan)?String(selectedScan):''} onChange={event=>{if(event.target.value)onSelectScan(Number(event.target.value));}} disabled={busy}>
        <option value="">Choose recorded MS2 event…</option>
        {windows.map(e=><option key={e.id} value={e.id}>Scan {e.id} · {fmt(e.low)}–{fmt(e.high)} m/z</option>)}
      </select>
    </label>}
    {busy&&<p className="muted small raw-scheme-message" role="status">Reading recorded isolation metadata…</p>}
    {error&&mode!=='full'&&<p className="inline-error raw-scheme-message" role="alert">{error}</p>}
    {!windows.length&&!busy?<p className="muted small raw-scheme-message">No recorded isolation windows are available for this selection. Missing isolation offsets are not inferred.</p>:null}
    {!!windows.length&&<svg ref={svgRef} {...panHandlers} onDoubleClick={()=>{if(mode==='full')setRtView(null);}} className={`raw-scheme-svg ${mode==='full'?'raw-scheme-scrollable':''}`} aria-busy={busy} style={busy?{pointerEvents:'none'}:undefined} viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Recorded precursor isolation windows by MS2 event order">
      <rect x={left} y={top} width={plotWidth} height={plotHeight} fill="#f8fbff" stroke="#d7e4ee"/>
      {[0,.25,.5,.75,1].map(f=><g key={f}>
        <line x1={left} x2={left+plotWidth} y1={top+f*plotHeight} y2={top+f*plotHeight} stroke="#dde9f1" strokeDasharray="3 5"/>
        <text x={left-15} y={top+f*plotHeight+4} textAnchor="end" className="raw-plot-tick">{fmt(yMax-f*(yMax-yMin))}</text>
      </g>)}
      <defs><clipPath id="raw-scheme-plot-clip"><rect x={left} y={top} width={plotWidth} height={plotHeight}/></clipPath></defs>
      <g clipPath="url(#raw-scheme-plot-clip)">{visibleWindows.map((e,i)=>{
        const x=xPosition(e),bw=barWidth(e),active=e.id===selectedScan;
        return <rect key={`${e.id}-${i}`} x={x-bw/2} y={y(e.high)} width={bw} height={Math.max(1,y(e.low)-y(e.high))} rx="1" fill={active?'#e89228':e.group%2?'#96bfe0':'#76a6c9'} stroke={active?'#9a4d05':'#537da2'} strokeWidth={active?2:.65} opacity={active?1:.86} className="raw-scheme-window" role="button" tabIndex={0} aria-label={`MS2 scan ${e.id}: isolation ${fmt(e.low)} to ${fmt(e.high)} m/z at ${fmt(e.rt)} seconds`} onMouseEnter={()=>setHover(`Scan ${e.id} · RT ${fmt(e.rt)} s · precursor isolation ${fmt(e.low)}–${fmt(e.high)} m/z`)} onMouseLeave={()=>setHover('')} onClick={()=>onSelectScan(e.id)} onKeyDown={event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();onSelectScan(e.id);}}}>
          <title>{`MS2 scan ${e.id} · RT ${fmt(e.rt)} s · isolation ${fmt(e.low)}–${fmt(e.high)} m/z`}</title>
        </rect>;
      })}
      </g>
      {mode==='nearby'&&Array.from({length:count-1},(_,i)=><line key={i} x1={left+(i+1)*plotWidth/count} x2={left+(i+1)*plotWidth/count} y1={top} y2={top+plotHeight} stroke="#7898b2" strokeDasharray="4 3"/>)}
      <text x={left+plotWidth/2} y={h-22} textAnchor="middle" className="raw-plot-axis">{mode==='cycle'?'Recorded MS2 event order':mode==='nearby'?'MS1 groups / recorded MS2 event order':'Retention time (s), sampled events'}</text>
      <text x="18" y={h/2} transform={`rotate(-90 18 ${h/2})`} textAnchor="middle" className="raw-plot-axis">Precursor isolation m/z</text>
      <text x={left} y={h-57} className="raw-plot-tick">{mode==='full'?fmt(fullStart):mode==='cycle'?'First event':`Group ${(scheme?.neighbourhoodStart||0)+1}`}</text>
      <text x={left+plotWidth} y={h-57} textAnchor="end" className="raw-plot-tick">{mode==='full'?fmt(fullEnd):mode==='cycle'?'Last event':`Group ${(scheme?.neighbourhoodEnd||0)+1}`}</text>
    </svg>}
    <div className="raw-plot-info" role="status">{hover||(mode==='full'?`Sampled overview: ${visibleWindows.length.toLocaleString()} of ${windows.length.toLocaleString()} recorded sample events in the visible RT range. Zoom does not retrieve additional MS2 events.`:scheme?.truncated?`WARNING: ${scheme.totalIsolationEvents.toLocaleString()} valid events, only ${scheme.events.length.toLocaleString()} displayed.`:`${windows.length} recorded events shown. Rectangle width indicates event order, not isolation duration. Click a window to inspect its MS2 scan.`)}</div>
  </div>;
}
