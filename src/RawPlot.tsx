import {useEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {RotateCcw,ZoomIn,ZoomOut} from 'lucide-react';
import {visibleSpectrumMax} from './spectrumAxis';

type Point=[number,number,number,number];
type Bounds={x0:number;x1:number;y0:number;y1:number};
const fmt=(v:number)=>Number.isFinite(v)?v.toLocaleString(undefined,{maximumFractionDigits:2}):'—';
const margin={left:105,right:65,top:20,bottom:70};
const width=720,height=370,plotWidth=width-margin.left-margin.right,plotHeight=height-margin.top-margin.bottom;
const inRange=(n:number,a:number,b:number)=>n>=a&&n<=b;
function validBounds(bounds:Bounds):Bounds{
  const x1=bounds.x1>bounds.x0?bounds.x1:bounds.x0+1;
  const y1=bounds.y1>bounds.y0?bounds.y1:bounds.y0+1;
  return {...bounds,x1,y1};
}
function useViewport(source:Bounds,spectrumPeaks?:[number,number][]){
  const domain=useMemo(()=>validBounds(source),[source.x0,source.x1,source.y0,source.y1]);
  const [view,setView]=useState(domain);
  const dragging=useRef<{x:number;y:number;last:Bounds}|null>(null);
  const moved=useRef(false);
  const svgRef=useRef<SVGSVGElement|null>(null);
  useEffect(()=>{setView(domain);dragging.current=null;},[domain]);
  const zoom=(factor:number,fx=.5,fy=.5)=>setView(old=>{
    const spanX=Math.max((domain.x1-domain.x0)*1e-5,Math.min((domain.x1-domain.x0),(old.x1-old.x0)*factor));
    const x0=Math.max(domain.x0,Math.min(domain.x1-spanX,old.x0+fx*(old.x1-old.x0)-fx*spanX));
    if(spectrumPeaks)return {x0,x1:x0+spanX,y0:0,y1:visibleSpectrumMax(spectrumPeaks,x0,x0+spanX)};
    const spanY=Math.max((domain.y1-domain.y0)*1e-5,Math.min((domain.y1-domain.y0),(old.y1-old.y0)*factor));
    const y0=Math.max(domain.y0,Math.min(domain.y1-spanY,old.y0+fy*(old.y1-old.y0)-fy*spanY));
    return {x0,x1:x0+spanX,y0,y1:y0+spanY};
  });
  const svgPosition=(event:{clientX:number;clientY:number},target:SVGSVGElement)=>{
    const rect=target.getBoundingClientRect();
    return {x:(event.clientX-rect.left)/rect.width*width,y:(event.clientY-rect.top)/rect.height*height};
  };
  // React attaches wheel listeners passively in browsers: preventDefault() there cannot stop page scrolling.
  // Use one native non-passive listener scoped to this SVG. No global scrolling interception.
  useEffect(()=>{
    const svg=svgRef.current;
    if(!svg)return;
    const onWheel=(event:WheelEvent)=>{
      const p=svgPosition(event,svg);
      if(!inRange(p.x,margin.left,margin.left+plotWidth)||!inRange(p.y,margin.top,margin.top+plotHeight))return;
      if(event.cancelable)event.preventDefault();
      zoom(event.deltaY>0?1.32:1/1.32,
        Math.max(0,Math.min(1,(p.x-margin.left)/plotWidth)),
        Math.max(0,Math.min(1,1-(p.y-margin.top)/plotHeight)));
    };
    svg.addEventListener('wheel',onWheel,{passive:false});
    return ()=>svg.removeEventListener('wheel',onWheel);
  },[domain]);
  const events={
    onPointerDown:(event:ReactPointerEvent<SVGSVGElement>)=>{
      if(event.button!==0||(event.target as Element).closest('[data-measured-scan]'))return;
      const p=svgPosition(event,event.currentTarget);
      if(!inRange(p.x,margin.left,margin.left+plotWidth)||!inRange(p.y,margin.top,margin.top+plotHeight))return;
      dragging.current={x:p.x,y:p.y,last:view};moved.current=false;
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove:(event:ReactPointerEvent<SVGSVGElement>)=>{
      if(!dragging.current)return;
      const p=svgPosition(event,event.currentTarget),drag=dragging.current;
      if(Math.abs(p.x-drag.x)+Math.abs(p.y-drag.y)>3)moved.current=true;
      const spanX=drag.last.x1-drag.last.x0,spanY=drag.last.y1-drag.last.y0;
      const dx=(p.x-drag.x)/plotWidth*spanX,dy=(p.y-drag.y)/plotHeight*spanY;
      const x0=Math.max(domain.x0,Math.min(domain.x1-spanX,drag.last.x0-dx));
      const y0=Math.max(domain.y0,Math.min(domain.y1-spanY,drag.last.y0+dy));
      setView(spectrumPeaks?{x0,x1:x0+spanX,y0:0,y1:visibleSpectrumMax(spectrumPeaks,x0,x0+spanX)}:{x0,x1:x0+spanX,y0,y1:y0+spanY});
    },
    onPointerUp:()=>{dragging.current=null;},
    onPointerCancel:()=>{dragging.current=null;}
  };
  return {view,zoom,reset:()=>setView(domain),events,moved,svgRef,svgPosition};
}
function PlotChrome({view,xLabel,yLabel}:{view:Bounds;xLabel:string;yLabel:string}){
  const ticks=[0,.25,.5,.75,1];
  return <>
    <rect x={margin.left} y={margin.top} width={plotWidth} height={plotHeight} fill="#f8fbff" stroke="#d9e5f0"/>
    {ticks.map(t=><g key={t}>
      <line x1={margin.left+t*plotWidth} y1={margin.top} x2={margin.left+t*plotWidth} y2={margin.top+plotHeight} stroke="#dce7f1" strokeDasharray="3 5"/>
      <line x1={margin.left} y1={margin.top+(1-t)*plotHeight} x2={margin.left+plotWidth} y2={margin.top+(1-t)*plotHeight} stroke="#dce7f1" strokeDasharray="3 5"/>
      <text x={margin.left+t*plotWidth} y={height-42} textAnchor="middle" className="raw-plot-tick">{fmt(view.x0+t*(view.x1-view.x0))}</text>
      <text x={margin.left-15} y={margin.top+(1-t)*plotHeight+4} textAnchor="end" className="raw-plot-tick">{fmt(view.y0+t*(view.y1-view.y0))}</text>
    </g>)}
    <text x={width/2} y={height-15} textAnchor="middle" className="raw-plot-axis">{xLabel}</text>
    <text x="18" y={height/2} transform={`rotate(-90 18 ${height/2})`} textAnchor="middle" className="raw-plot-axis">{yLabel}</text>
  </>;
}
function Controls({zoom,reset}:{zoom:(n:number)=>void;reset:()=>void}){
  return <div className="raw-plot-controls" aria-label="Plot controls">
    <button className="button secondary" type="button" onClick={()=>zoom(1/1.6)} title="Zoom in" aria-label="Zoom in"><ZoomIn size={15}/></button>
    <button className="button secondary" type="button" onClick={()=>zoom(1.6)} title="Zoom out" aria-label="Zoom out"><ZoomOut size={15}/></button>
    <button className="button secondary" type="button" onClick={reset} title="Reset view" aria-label="Reset plot view"><RotateCcw size={15}/></button>
  </div>;
}
/** MS1 peak map (a sample of the strongest MS1 peaks). Click a point to choose that time and m/z.
 * `selected` draws the chosen time and isolation window; `target` draws the chosen peptide's precursor. */
export function RawPeakMap({points,rtStart,rtEnd,selected=null,target=null,onPick}:{points:Point[];rtStart:number;rtEnd:number;selected?:{rt:number;low:number|null;high:number|null}|null;target?:{mz:number;rt:number|null;label:string}|null;onPick:(id:number,rt:number,mz:number)=>void}){
  const mzMin=points.length?Math.min(...points.map(p=>p[1])):0,mzMax=points.length?Math.max(...points.map(p=>p[1])):1;
  const {view,zoom,reset,events:gestures,moved,svgRef,svgPosition}=useViewport({x0:rtStart,x1:rtEnd,y0:mzMin,y1:mzMax});
  const highest=useMemo(()=>Math.max(1,...points.map(p=>p[2])),[points]);
  const x=(rt:number)=>margin.left+(rt-view.x0)/(view.x1-view.x0)*plotWidth;
  const y=(mz:number)=>margin.top+(1-(mz-view.y0)/(view.y1-view.y0))*plotHeight;
  const mapClick=(event:React.MouseEvent<SVGSVGElement>)=>{
    if(moved.current)return;
    const p=svgPosition(event,event.currentTarget);
    if(!inRange(p.x,margin.left,margin.left+plotWidth)||!inRange(p.y,margin.top,margin.top+plotHeight))return;
    // Choose the nearest measured point; never invent a scan for empty space.
    let best:Point|null=null,d=24*24;
    for(const q of points){if(!inRange(q[0],view.x0,view.x1)||!inRange(q[1],view.y0,view.y1))continue;const e=(x(q[0])-p.x)**2+(y(q[1])-p.y)**2;if(e<d){d=e;best=q;}}
    if(best)onPick(best[3],best[0],best[1]);
  };
  const marks=useMemo(()=>points.filter(([rt,mz])=>inRange(rt,view.x0,view.x1)&&inRange(mz,view.y0,view.y1)).map(([rt,mz,intensity,id],i)=>
    <circle key={`${id}-${i}`} cx={x(rt)} cy={y(mz)} r={2.1} fill="#1678b7" opacity={.15+.8*Math.log1p(intensity)/Math.log1p(highest)}><title>{`RT ${fmt(rt)} s · m/z ${fmt(mz)} · intensity ${fmt(intensity)}`}</title></circle>),[points,view,highest]);
  const win=selected&&selected.low!==null&&selected.high!==null?{lo:Math.max(view.y0,selected.low),hi:Math.min(view.y1,selected.high)}:null;
  return <div className="raw-plot-frame" data-tour="raw-ms1-map">
    <div className="raw-plot-toolbar"><strong>MS1 signal</strong><span className="muted small">Click a point to open its scans · scroll to zoom · drag to move</span><Controls zoom={zoom} reset={reset}/></div>
    <svg ref={svgRef} className="raw-interactive-plot" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="MS1 peak map" onDoubleClick={reset} onClick={mapClick} {...gestures}>
      <PlotChrome view={view} xLabel="Retention time (s)" yLabel="m/z"/>
      <svg x={margin.left} y={margin.top} width={plotWidth} height={plotHeight} viewBox={`${margin.left} ${margin.top} ${plotWidth} ${plotHeight}`} overflow="hidden">
        {marks}
        {target&&inRange(target.mz,view.y0,view.y1)&&<g pointerEvents="none" aria-label="Chosen peptide precursor">
          <line x1={margin.left} x2={margin.left+plotWidth} y1={y(target.mz)} y2={y(target.mz)} stroke="#15803d" strokeDasharray="6 4" strokeWidth="1.4"/>
          {target.rt!==null&&inRange(target.rt,view.x0,view.x1)&&<circle cx={x(target.rt)} cy={y(target.mz)} r="7" fill="none" stroke="#15803d" strokeWidth="2"/>}
          <text x={margin.left+6} y={y(target.mz)-5} fontSize="12" fontWeight="700" fill="#15803d" stroke="#fff" strokeWidth="3" paintOrder="stroke">{target.label}</text>
        </g>}
        {selected&&inRange(selected.rt,view.x0,view.x1)&&<g pointerEvents="none" aria-label="Selected scan">
          <line x1={x(selected.rt)} x2={x(selected.rt)} y1={margin.top} y2={margin.top+plotHeight} stroke="#c2410c" strokeDasharray="5 4" strokeWidth="1.5"/>
          {win&&win.hi>win.lo&&<rect x={x(selected.rt)-7} y={y(win.hi)} width="14" height={Math.max(2,y(win.lo)-y(win.hi))} fill="#f97316" fillOpacity=".3" stroke="#c2410c" strokeWidth="1.6"/>}
        </g>}
      </svg>
    </svg>
  </div>;
}
