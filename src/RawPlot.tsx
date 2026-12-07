import {useEffect,useMemo,useRef,useState,type PointerEvent as ReactPointerEvent} from 'react';
import {RotateCcw,ZoomIn,ZoomOut} from 'lucide-react';
import {visibleSpectrumMax} from './spectrumAxis';

type Point=[number,number,number,number];
type Isolation=[number,number,number,number];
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
/** Two distinct scientific views: MS1 observed peaks, or MS2 isolation events at the midpoint of measured bounds. */
export function RawPeakMap({points,events=[],rtStart,rtEnd,kind='ms1',showIsolation=false,selectedIsolation=null,onSelectScan,selectedScan,target=null}:{points:Point[];target?:{mz:number;rt:number|null;label:string}|null;events?:Isolation[];rtStart:number;rtEnd:number;kind?:'ms1'|'ms2';showIsolation?:boolean;selectedIsolation?:{rt:number;low:number;high:number;scanIndex:number}|null;onSelectScan:(id:number)=>void;selectedScan?:number|null}){
  const ms2=kind==='ms2';
  const mzValues=points.map(p=>p[1]);
  if(ms2&&showIsolation)for(const [,lo,hi] of events)mzValues.push(lo,hi);
  const mzMin=mzValues.length?Math.min(...mzValues):0,mzMax=mzValues.length?Math.max(...mzValues):1;
  const {view,zoom,reset,events:gestures,moved,svgRef,svgPosition}=useViewport({x0:rtStart,x1:rtEnd,y0:mzMin,y1:mzMax});
  const [hover,setHover]=useState('');
  const [focusedScan,setFocusedScan]=useState<number|null>(null);
  const [highlightWindow,setHighlightWindow]=useState(true);
  const highest=useMemo(()=>Math.max(1,...points.map(p=>p[2])),[points]);
  const x=(rt:number)=>margin.left+(rt-view.x0)/(view.x1-view.x0)*plotWidth;
  const y=(mz:number)=>margin.top+(1-(mz-view.y0)/(view.y1-view.y0))*plotHeight;
  const measured=useMemo(()=>[
    ...points.map(([rt,mz,,id])=>({rt,mz,id})),
    ...(ms2&&showIsolation?events.map(([rt,lo,hi,id])=>({rt,mz:(lo+hi)/2,id})):[])
  ],[ms2,events,points,showIsolation]);
  const mapClick=(event:React.MouseEvent<SVGSVGElement>)=>{
    if(moved.current||(event.target as Element).closest('[data-measured-scan]'))return;
    const p=svgPosition(event,event.currentTarget);
    if(!inRange(p.x,margin.left,margin.left+plotWidth)||!inRange(p.y,margin.top,margin.top+plotHeight))return;
    // Only select a nearby *measured* sampled scan; never synthesize a scan for empty space.
    let id:number|null=null,best=24*24;
    for(const item of measured){
      if(!inRange(item.rt,view.x0,view.x1)||!inRange(item.mz,view.y0,view.y1))continue;
      const distance=(x(item.rt)-p.x)**2+(y(item.mz)-p.y)**2;
      if(distance<best){best=distance;id=item.id;}
    }
    if(id!==null)onSelectScan(id);
  };
  const pointMarks=useMemo(()=>points.filter(([rt,mz])=>inRange(rt,view.x0,view.x1)&&inRange(mz,view.y0,view.y1)).map(([rt,mz,intensity,id],i)=><circle data-measured-scan={kind} key={`${id}-${i}`} cx={x(rt)} cy={y(mz)} r={selectedScan===id?3.4:2.1} fill={selectedScan===id?'#125b95':'#1678b7'} opacity={selectedScan===id?1:.15+.8*Math.log1p(intensity)/Math.log1p(highest)} onMouseEnter={()=>setHover(`MS${ms2?2:1} scan ${id} · RT ${fmt(rt)} s · m/z ${fmt(mz)} · intensity ${fmt(intensity)}`)} onClick={()=>{if(!moved.current)onSelectScan(id);}}><title>{`MS${ms2?2:1} scan ${id} · RT ${fmt(rt)} s · m/z ${fmt(mz)} · intensity ${fmt(intensity)}`}</title></circle>),[points,view,highest,onSelectScan,selectedScan,ms2,kind]);
  const isolationMarks=useMemo(()=>ms2&&showIsolation?events.filter(([rt,lo,hi])=>inRange(rt,view.x0,view.x1)&&hi>=view.y0&&lo<=view.y1).map(([rt,lo,hi,id],i)=>{
    const centre=(lo+hi)/2,active=focusedScan===id||selectedScan===id;
    return <g key={`w${id}-${i}`} data-measured-scan="ms2-isolation" onMouseEnter={()=>{setFocusedScan(id);setHover(`MS2 scan ${id} · RT ${fmt(rt)} s · isolation ${fmt(lo)}–${fmt(hi)} m/z`);}} onMouseLeave={()=>setFocusedScan(old=>old===id?null:old)} onClick={()=>{if(!moved.current)onSelectScan(id);}}>
      {active&&<line x1={x(rt)} x2={x(rt)} y1={y(hi)} y2={y(lo)} stroke="#b45309" strokeWidth="2.2" opacity=".9"/>}
      <circle cx={x(rt)} cy={y(centre)} r={active?4.5:2.1} fill={active?'#b45309':'#df861f'} opacity={active?1:.45}/>
      <title>{`Measured MS2 isolation event · scan ${id} · RT ${fmt(rt)} s · isolation ${fmt(lo)}–${fmt(hi)} m/z`}</title>
    </g>;
  }):[],[ms2,showIsolation,events,view,onSelectScan,selectedScan,focusedScan]);
  return <div className="raw-plot-frame" data-tour={ms2?"raw-ms2-map":"raw-ms1-map"}>
    <div className="raw-plot-toolbar"><strong>{ms2?'MS2 measured peak map':'MS1 measured peak map'}</strong><span className="muted small">Wheel: zoom · drag: pan · click a point: spectrum</span><Controls zoom={zoom} reset={reset}/></div>
    <svg ref={svgRef} className="raw-interactive-plot" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={ms2?'Interactive sampled MS2 fragment peak map with optional isolation events':'Interactive sampled MS1 peak map'} onDoubleClick={reset} onClick={mapClick} {...gestures}>
      <PlotChrome view={view} xLabel="Retention time (s)" yLabel="m/z"/>
      <svg x={margin.left} y={margin.top} width={plotWidth} height={plotHeight} viewBox={`${margin.left} ${margin.top} ${plotWidth} ${plotHeight}`} overflow="hidden">
        {pointMarks}{isolationMarks}
        {!ms2&&highlightWindow&&selectedIsolation&&selectedIsolation.high>=view.y0&&selectedIsolation.low<=view.y1&&selectedIsolation.rt>=view.x0&&selectedIsolation.rt<=view.x1&&<g pointerEvents="none" aria-label="Recorded selected isolation window on MS1 map">
          <line x1={x(selectedIsolation.rt)} x2={x(selectedIsolation.rt)} y1={margin.top} y2={margin.top+plotHeight} stroke="#c68124" strokeDasharray="5 5" strokeWidth="1.6"/>
          <rect x={x(selectedIsolation.rt)-10} y={y(Math.min(view.y1,selectedIsolation.high))} width="20" height={Math.max(1,y(Math.max(view.y0,selectedIsolation.low))-y(Math.min(view.y1,selectedIsolation.high)))} fill="#f3ac48" fillOpacity=".23" stroke="#b87519" strokeDasharray="4 3" strokeWidth="1.8"/>
        </g>}
        {!ms2&&target&&inRange(target.mz,view.y0,view.y1)&&<g pointerEvents="none" aria-label="Chosen peptide precursor">
          <line x1={margin.left} x2={margin.left+plotWidth} y1={y(target.mz)} y2={y(target.mz)} stroke="#15803d" strokeDasharray="6 4" strokeWidth="1.4"/>
          {target.rt!==null&&inRange(target.rt,view.x0,view.x1)&&<circle cx={x(target.rt)} cy={y(target.mz)} r="7" fill="none" stroke="#15803d" strokeWidth="2"/>}
          <text x={margin.left+6} y={y(target.mz)-5} fontSize="12" fontWeight="700" fill="#15803d" stroke="#fff" strokeWidth="3" paintOrder="stroke">{target.label}</text>
        </g>}
      </svg>
    </svg>
    {!ms2&&<label className="raw-isolation-toggle raw-isolation-highlight"><input type="checkbox" checked={highlightWindow} onChange={event=>setHighlightWindow(event.target.checked)}/> Highlight selected precursor isolation range {selectedIsolation?<span className="muted small">({fmt(selectedIsolation.low)}–{fmt(selectedIsolation.high)} m/z · MS2 scan {selectedIsolation.scanIndex})</span>:<span className="muted small">(select an MS2 window in the scheme)</span>}<span className="muted small">Event marker width is illustrative; it does not represent isolation duration.</span></label>}
    <div className="raw-plot-info" role="status">{hover||(ms2?'Blue: measured MS2 fragment peaks. Orange: sampled isolation-window midpoints; hover for the recorded bounds.':'Click a measured peak or nearby sampled region to inspect its original scan.')}</div>
  </div>;
}
export function RawSpectrumPlot({peaks}:{peaks:[number,number][]}){
  const maxMz=Math.max(1,...peaks.map(p=>p[0])),maxI=Math.max(0,...peaks.map(p=>p[1]));
  const {view,zoom,reset,events,svgRef}=useViewport({x0:0,x1:maxMz,y0:0,y1:(maxI>0?maxI:1)*1.04},peaks);
  const [hover,setHover]=useState('');
  const x=(mz:number)=>margin.left+(mz-view.x0)/(view.x1-view.x0)*plotWidth;
  const y=(i:number)=>margin.top+(1-(i-view.y0)/(view.y1-view.y0))*plotHeight;
  return <div className="raw-plot-frame">
    <div className="raw-plot-toolbar"><strong>Measured mass spectrum</strong><span className="muted small">Wheel: m/z zoom · drag: horizontal pan · intensity auto-scales</span><Controls zoom={zoom} reset={reset}/></div>
    <svg ref={svgRef} className="raw-interactive-plot" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Interactive measured spectrum" onDoubleClick={reset} {...events}>
      <PlotChrome view={view} xLabel="m/z" yLabel="Intensity"/>
      <svg x={margin.left} y={margin.top} width={plotWidth} height={plotHeight} viewBox={`${margin.left} ${margin.top} ${plotWidth} ${plotHeight}`} overflow="hidden">
        {peaks.filter(([mz,intensity])=>inRange(mz,view.x0,view.x1)&&intensity>=view.y0).map(([mz,intensity],i)=><line key={`${mz}-${i}`} x1={x(mz)} x2={x(mz)} y1={y(Math.max(view.y0,0))} y2={y(intensity)} stroke="#277db5" strokeWidth="1.5" onMouseEnter={()=>setHover(`m/z ${fmt(mz)} · intensity ${fmt(intensity)}`)}><title>{`m/z ${mz}, measured intensity ${intensity}`}</title></line>)}
      </svg>
    </svg>
    <div className="raw-plot-info" role="status">{hover||'Hover over a measured spectral peak for its m/z and intensity.'}</div>
  </div>;
}
