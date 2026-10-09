/** Shared, interactive, read-only XIC/XIM visualization. No quantification or rescoring. */
import {useEffect,useId,useMemo,useRef,useState} from 'react';
import type {PointerEvent} from 'react';
import {Activity,Eye,EyeOff,RotateCcw,ZoomIn,ZoomOut,ScanSearch} from 'lucide-react';
import {inspectNearest,restrictView} from './traceMath.ts';

export type Trace={label:string;precursorId:number|null;transitionId:number|null;x:number[];y:number[]};
export type TraceResponse={traces:Trace[];matchedRows:number;skippedRows:number;kind:string};
export function ionLabel(full:string):string {
  // Rust labels are "MODIFIED_SEQUENCE · ANNOTATION"; keep the full name in tooltips.
  const marker=full.lastIndexOf(' · ');
  return marker>=0?full.slice(marker+3).trim():full;
}
const COLORS=['#247db6','#e18b24','#319976','#a96dae','#d65b73','#5976c6','#157faa','#d3a047','#359b81','#a574af','#5b6a91','#dd6843'];
const LEFT=78, RIGHT=884, TOP=24, WIDTH=RIGHT-LEFT;
type Bounds={min:number;max:number};
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v));
const coord=(value:number)=>Number.isFinite(value) ? Number(value.toPrecision(6)).toLocaleString(undefined,{maximumFractionDigits:6}) : '—';
const intensity=(value:number)=>value>=1e5?value.toExponential(2):value<1?coord(value):Math.round(value).toLocaleString();
export default function TracePlot({result,compact=false}:{result:TraceResponse;compact?:boolean}){
  const traces=result.traces;
  const BOTTOM=compact?458:341;
  const HEIGHT=BOTTOM-TOP;
  const viewHeight=compact?520:403;
  const clipId=useId().replaceAll(':','_');
  const [hidden,setHidden]=useState<number[]>([]);
  const [focus,setFocus]=useState<number|null>(null);
  const [hoverLegend,setHoverLegend]=useState<number|null>(null);
  const [view,setView]=useState<Bounds|null>(null);
  const [cursor,setCursor]=useState<number|null>(null);
  const [boxMode,setBoxMode]=useState(false);
  const [box,setBox]=useState<{a:number;b:number}|null>(null);
  const drag=useRef<{start:number;bounds:Bounds;mode:'pan'|'box';origin:number}|null>(null);
  const svg=useRef<SVGSVGElement|null>(null);
  const full=useMemo(()=>{
    let min=Infinity,max=-Infinity;
    for(const trace of traces)for(const x of trace.x){min=Math.min(min,x);max=Math.max(max,x);}
    if(!Number.isFinite(min)||!Number.isFinite(max))return {min:0,max:1};
    if(min===max)return {min:min-0.5,max:max+0.5};
    return {min,max};
  },[traces]);
  useEffect(()=>{setView(null);setHidden([]);setFocus(null);setCursor(null);setBox(null);},[result]);
  const current=view??full;
  const span=Math.max(1e-12,current.max-current.min);
  const visible=useMemo(()=>traces.map((t,i)=>({...t,index:i})).filter(t=>!hidden.includes(t.index)),[traces,hidden]);
  const yMax=useMemo(()=>{
    let max=0;
    for(const trace of visible){
      if(!trace.x.length)continue;
      let first=inspectNearest(trace,current.min)?.index??0,last=inspectNearest(trace,current.max)?.index??0;
      first=Math.max(0,first-1);last=Math.min(trace.x.length-1,last+1);
      for(let i=first;i<=last;i++)if(trace.x[i]>=current.min&&trace.x[i]<=current.max)max=Math.max(max,trace.y[i]);
    }
    return max>0?max*1.06:1;
  },[visible,current.min,current.max]);
  const px=(x:number)=>LEFT+WIDTH*(x-current.min)/span;
  const py=(y:number)=>BOTTOM-HEIGHT*y/yMax;
  const highlighted=hoverLegend??focus;
  const lines=useMemo(()=>visible.map(t=>{
    const pts:string[]=[];
    for(let j=0;j<t.x.length;j++){
      if(t.x[j]<current.min||t.x[j]>current.max)continue;
      pts.push(`${LEFT+WIDTH*(t.x[j]-current.min)/span},${BOTTOM-HEIGHT*t.y[j]/yMax}`);
    }
    return {index:t.index,points:pts.join(' ')};
  }),[visible,current.min,current.max,span,yMax]);
  const pointMarkers=useMemo(()=>visible.filter(t=>highlighted===null||highlighted===t.index).map(t=>{
    const indices:number[]=[];
    for(let i=0;i<t.x.length;i++)if(t.x[i]>=current.min&&t.x[i]<=current.max)indices.push(i);
    // Every real data point is represented when zoomed; avoid thousands of SVG circles at overview scale.
    const step=Math.max(1,Math.ceil(indices.length/(highlighted===t.index?160:55)));
    return {index:t.index,indices:indices.filter((_,i)=>i%step===0||i===indices.length-1)};
  }),[visible,highlighted,current.min,current.max]);
  const observation=useMemo(()=>{
    if(cursor===null||!visible.length)return null;
    let best:{trace:Trace;index:number;x:number;y:number}|null=null;
    for(const t of visible){
      if(highlighted!==null&&t.index!==highlighted)continue;
      const n=inspectNearest(t,cursor);
      if(n&&(!best||n.y>best.y))best={trace:t,index:t.index,x:n.x,y:n.y};
    }
    return best;
  },[cursor,visible,highlighted]);
  function zoom(factor:number,centre=(current.min+current.max)/2){
    setView(restrictView({min:centre-(centre-current.min)*factor,max:centre+(current.max-centre)*factor},full));
  }
  function eventX(e:PointerEvent<SVGSVGElement>){
    const rect=svg.current?.getBoundingClientRect();
    if(!rect)return current.min;
    const screenX=(e.clientX-rect.left)*900/rect.width;
    return current.min+clamp((screenX-LEFT)/WIDTH,0,1)*span;
  }
  function onPointerMove(e:PointerEvent<SVGSVGElement>){
    if(drag.current){
      if(drag.current.mode==='box'){
        setBox(prev=>prev?{...prev,b:eventX(e)}:null);
        return;
      }
      const rect=svg.current?.getBoundingClientRect();
      if(!rect)return;
      const delta=(e.clientX-drag.current.start)*900/rect.width/WIDTH;
      const bounds=drag.current.bounds;
      const distance=(bounds.max-bounds.min)*delta;
      setView(restrictView({min:bounds.min-distance,max:bounds.max-distance},full));
    } else setCursor(eventX(e));
  }
  const zoomLatest=useRef(zoom);
  zoomLatest.current=zoom;
  const currentLatest=useRef(current);
  currentLatest.current=current;
  useEffect(()=>{
    const target=svg.current;
    if(!target)return;
    // Native non-passive listener allows wheel zoom without also scrolling the page.
    const handle=(e:WheelEvent)=>{
      e.preventDefault();
      const rect=target.getBoundingClientRect();
      const bounds=currentLatest.current;
      const fraction=clamp(((e.clientX-rect.left)*900/rect.width-LEFT)/WIDTH,0,1);
      zoomLatest.current(e.deltaY>0?1.18:1/1.18,bounds.min+fraction*(bounds.max-bounds.min));
    };
    target.addEventListener('wheel',handle,{passive:false});
    return ()=>target.removeEventListener('wheel',handle);
  },[traces.length,result.kind]);
  function toggle(i:number){setHidden(old=>old.includes(i)?old.filter(v=>v!==i):[...old,i]);if(focus===i)setFocus(null);}
  const axis=result.kind==='xic'?'Retention time (s)':'Ion mobility (1/K₀)';
  return <section className="trace-figure">
    <div className="trace-figure-head"><div><h3><Activity size={17}/>{result.kind==='xic'?'Extracted ion chromatograms':'Ion mobilograms'}</h3><p className="muted small">Matching: {result.matchedRows.toLocaleString()} · Displayed: {traces.length} · Invalid: {result.skippedRows}</p></div>
      <div className="trace-chart-actions" aria-label="Chart navigation">
        <button type="button" title="Zoom in" aria-label="Zoom in" onClick={()=>zoom(0.65)}><ZoomIn size={16}/></button>
        <button type="button" title="Zoom out" aria-label="Zoom out" onClick={()=>zoom(1/0.65)}><ZoomOut size={16}/></button>
        <button type="button" title="Drag a box to zoom" aria-label="Box zoom mode" aria-pressed={boxMode} className={boxMode?'active':''} onClick={()=>{setBoxMode(v=>!v);setBox(null);}}><ScanSearch size={16}/></button>
        <button type="button" title="Reset axes" aria-label="Reset axes" onClick={()=>setView(null)}><RotateCcw size={16}/></button>
      </div>
    </div>
    {traces.length>0?<>
      <svg ref={svg} viewBox={`0 0 900 ${viewHeight}`} className={`trace-plot ${boxMode?'is-box-mode':''}`} role="img" aria-label={`${axis}, intensity. Wheel to zoom; drag to ${boxMode?'select a zoom rectangle':'pan'}.`}
        onPointerDown={e=>{if(e.button!==0)return;drag.current={start:e.clientX,bounds:{...current},mode:boxMode?'box':'pan',origin:eventX(e)};if(boxMode)setBox({a:eventX(e),b:eventX(e)});svg.current?.setPointerCapture(e.pointerId);}}
        onPointerUp={e=>{
          if(drag.current?.mode==='box'){
            const end=eventX(e),low=Math.min(drag.current.origin,end),high=Math.max(drag.current.origin,end);
            if(high-low>span*0.005) setView(restrictView({min:low,max:high},full));
          }
          setBox(null);drag.current=null;if(svg.current?.hasPointerCapture(e.pointerId))svg.current.releasePointerCapture(e.pointerId);
        }}
        onPointerCancel={()=>{drag.current=null;setBox(null);}} onPointerMove={onPointerMove} onPointerLeave={()=>{if(!drag.current)setCursor(null);}}>
        <defs><clipPath id={clipId}><rect x={LEFT} y={TOP} width={WIDTH} height={HEIGHT}/></clipPath></defs>
        {[0,1,2,3,4].map(i=>{
          const y=BOTTOM-HEIGHT*i/4;
          return <g key={`y-${i}`}><line x1={LEFT} x2={RIGHT} y1={y} y2={y} stroke="#e6edf4"/><text x={LEFT-10} y={y+4} textAnchor="end" className="trace-axis-tick">{intensity(i*yMax/4)}</text></g>;
        })}
        {[0,1,2,3,4,5].map(i=>{
          const x=LEFT+WIDTH*i/5;
          return <g key={`x-${i}`}><line x1={x} x2={x} y1={TOP} y2={BOTTOM} stroke="#e6edf4" strokeDasharray="3 5"/><text x={x} y={BOTTOM+18} textAnchor="middle" className="trace-axis-tick">{coord(current.min+span*i/5)}</text></g>;
        })}
        <line x1={LEFT} x2={LEFT} y1={TOP} y2={BOTTOM} stroke="#889eb1"/><line x1={LEFT} x2={RIGHT} y1={BOTTOM} y2={BOTTOM} stroke="#889eb1"/>
        <text transform={`translate(16 ${TOP+HEIGHT/2}) rotate(-90)`} className="trace-axis-label" textAnchor="middle">Intensity</text>
        <text x={(LEFT+RIGHT)/2} y={viewHeight-7} textAnchor="middle" className="trace-axis-label">{axis}</text>
        <g clipPath={`url(#${clipId})`}>
          {lines.map(line=><polyline key={line.index} fill="none" vectorEffect="non-scaling-stroke" stroke={COLORS[line.index%COLORS.length]}
            strokeWidth={highlighted===line.index?2.6:1.55} opacity={highlighted!==null&&highlighted!==line.index?0.13:1} points={line.points}/>)}
          {pointMarkers.map(item=>item.indices.map(i=><circle key={`${item.index}-${i}`} cx={px(traces[item.index].x[i])} cy={py(traces[item.index].y[i])} r={highlighted===item.index?4.5:3.6} fill="white" stroke={COLORS[item.index%COLORS.length]} strokeWidth="1.65" opacity={highlighted!==null&&highlighted!==item.index?0.1:0.9}/>))}
          {observation&&<><line x1={px(observation.x)} x2={px(observation.x)} y1={TOP} y2={BOTTOM} stroke="#667e95" strokeDasharray="4 4"/><circle cx={px(observation.x)} cy={py(observation.y)} r="5" fill="white" stroke={COLORS[observation.index%COLORS.length]} strokeWidth="2"/></>}
        </g>
        {box&&<rect className="trace-zoom-selection" x={px(Math.min(box.a,box.b))} y={TOP} width={Math.abs(px(box.b)-px(box.a))} height={HEIGHT} fill="#3a8ecd" fillOpacity="0.15" stroke="#247db6" strokeDasharray="6 4" pointerEvents="none"/>}
        {observation&&!box&&<g className="trace-hover-box" transform={`translate(${clamp(px(observation.x)+12,LEFT,RIGHT-310)},${TOP+12})`}>
          <rect x="0" y="0" width="310" height="101" rx="6" fill="#fff" stroke="#cbd8e5" opacity="0.98"/>
          <text x="9" y="22" fontSize="19" fontWeight="600" fill="#324b64">{ionLabel(observation.trace.label).slice(0,43)}</text>
          <text x="9" y="44" fontSize="17" fill="#47627a">{axis}: {coord(observation.x)}</text>
          <text x="9" y="65" fontSize="17" fill="#47627a">Intensity: {intensity(observation.y)}</text>
          <text x="9" y="88" fontSize="15" fill="#47627a">Precursor: {observation.trace.precursorId??'—'} · Transition: {observation.trace.transitionId??'MS1'}</text>
        </g>}
      </svg>
      <div className="trace-range muted small">{coord(current.min)}–{coord(current.max)} · Wheel to zoom · {boxMode?'Drag a box to zoom':'Drag to pan'} · Click a transition to focus · Eye to hide</div>
      <div className="trace-legend" aria-label="Trace legend">{traces.map((t,i)=><div className={`trace-legend-entry ${hidden.includes(i)?'is-hidden':''} ${highlighted!==null&&highlighted!==i?'is-faded':''}`} key={i}>
        <button type="button" className="trace-legend-label" aria-pressed={focus===i} title={`${t.label} · precursor ${t.precursorId??'—'} · transition ${t.transitionId??'MS1'} · click to focus`}
          onMouseEnter={()=>setHoverLegend(i)} onMouseLeave={()=>setHoverLegend(null)} onFocus={()=>setHoverLegend(i)} onBlur={()=>setHoverLegend(null)} onClick={()=>{if(hidden.includes(i))setHidden(old=>old.filter(v=>v!==i));setFocus(old=>old===i?null:i);}}>
          <i style={{background:COLORS[i%COLORS.length]}}/>{ionLabel(t.label)}
        </button><button type="button" className="trace-legend-eye" title={hidden.includes(i)?`Show ${t.label}`:`Hide ${t.label}`} aria-label={hidden.includes(i)?`Show trace ${i+1}`:`Hide trace ${i+1}`} onClick={()=>toggle(i)}>{hidden.includes(i)?<EyeOff size={14}/>:<Eye size={14}/>}</button>
      </div>)}</div>
    </>:<p className="muted small">No traces matched all identity constraints.</p>}
  </section>;
}
