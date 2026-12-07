/** Shared, interactive, read-only XIC/XIM visualization. No quantification or rescoring. */
import {useEffect,useId,useMemo,useRef,useState} from 'react';
import type {PointerEvent,ReactNode} from 'react';
import {Activity,Eye,EyeOff,RotateCcw,ZoomIn,ZoomOut,ScanSearch,Download} from 'lucide-react';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {save} from '@tauri-apps/plugin-dialog';
import type {FeaturePeak} from './traceLink.ts';
import {inspectNearest,nearestScreenPoint,restrictView} from './traceMath.ts';

export type Trace={label:string;precursorId:string|null;transitionId:string|null;x:number[];y:number[];note?:string};
export type TraceResponse={traces:Trace[];matchedRows:number;skippedRows:number;kind:string};
export type LegendControls={keys:string[];hidden:string[];focused:string|null;hovered:string|null;toggle:(key:string)=>void;focus:(key:string)=>void;hover:(key:string|null)=>void};
export function traceKeys(traces:Trace[]):string[]{return [...new Set(traces.map(t=>ionLabel(t.label)))];}
/** Spectrum peaks that match no target ion are grey. */
export const OTHER_PEAKS='Other peaks';
export const traceColor=(key:string,keys:string[])=>key===OTHER_PEAKS?'#b9c4d0':COLORS[Math.max(0,keys.indexOf(key))%COLORS.length];
export function TraceLegend({traces,controls,counts:overrideCounts}:{traces:Trace[];controls:LegendControls;counts?:Record<string,number>}){
  const counts=new Map<string,number>();
  for(const trace of traces){const key=ionLabel(trace.label);counts.set(key,(counts.get(key)??0)+1);}
  if(overrideCounts)for(const [key,count] of Object.entries(overrideCounts))counts.set(key,count);
  const highlighted=controls.hovered??controls.focused;
  return <div className="trace-legend" aria-label="Ion trace legend">{[...counts].map(([key,count])=><div key={key} className={`trace-legend-entry ${controls.hidden.includes(key)?'is-hidden':''} ${highlighted!==null&&highlighted!==key?'is-faded':''}`}>
    <button type="button" className="trace-legend-label" aria-pressed={controls.focused===key} title={`${key} · ${count} row${count===1?'':'s'} ${overrideCounts?'in one chart at most':'in this file'} · click to focus all matching traces`}
      onMouseEnter={()=>controls.hover(key)} onMouseLeave={()=>controls.hover(null)} onFocus={()=>controls.hover(key)} onBlur={()=>controls.hover(null)} onClick={()=>controls.focus(key)}>
      <i style={{background:traceColor(key,controls.keys)}}/>{key}{count>1&&<span className="trace-legend-count" title={`${count} saved rows share this ion annotation`}>×{count}</span>}
    </button><button type="button" className="trace-legend-eye" aria-label={`${controls.hidden.includes(key)?'Show':'Hide'} ${key}`} onClick={()=>controls.toggle(key)}>{controls.hidden.includes(key)?<EyeOff size={14}/>:<Eye size={14}/>}</button>
  </div>)}</div>;
}

export function ionLabel(full:string):string {
  // Rust labels are "MODIFIED_SEQUENCE · ANNOTATION"; keep the full name in tooltips.
  const marker=full.lastIndexOf(' · ');
  return marker>=0?full.slice(marker+3).trim():full;
}
const COLORS=['#247db6','#e18b24','#319976','#a96dae','#d65b73','#5976c6','#157faa','#d3a047','#359b81','#a574af','#5b6a91','#dd6843'];
const LEFT=122, RIGHT=884, TOP=24, WIDTH=RIGHT-LEFT;
export type TraceBounds={min:number;max:number};
type Bounds=TraceBounds;
export type SharedTraceAxis={domain:TraceBounds;view:TraceBounds|null;onChange:(view:TraceBounds|null)=>void};
const clamp=(v:number,min:number,max:number)=>Math.max(min,Math.min(max,v));
const coord=(value:number)=>Number.isFinite(value) ? Number(value.toPrecision(6)).toLocaleString(undefined,{maximumFractionDigits:6}) : '—';
const intensity=(value:number)=>value>=1e5?value.toExponential(2):value<1?coord(value):Math.round(value).toLocaleString();
export default function TracePlot({result,compact=false,legend,title,peak,sharedX,exportName,relativeIntensity=false,colorKeys,compactHover=false,onPick,marker=null,peakLabels=false,actions,bare=false}:{result:TraceResponse;compact?:boolean;legend?:LegendControls;title?:string;peak?:FeaturePeak|null;sharedX?:SharedTraceAxis;exportName?:string;relativeIntensity?:boolean;colorKeys?:string[];compactHover?:boolean;
  /** Click without dragging: report the x value (Raw data: choose the scan time). */ onPick?:(x:number)=>void;marker?:number|null;
  /** kind 'spectrum': label each matched peak with its name and m/z. */ peakLabels?:boolean;actions?:ReactNode;
  /** Hide the help line and the plot's own legend (single-trace plots). */ bare?:boolean}){
  const sticks=result.kind==='spectrum';
  const traces=result.traces;
  const BOTTOM=compact?458:341;
  const HEIGHT=BOTTOM-TOP;
  const viewHeight=compact?520:403;
  const hoverWidth=compactHover?265:310;
  const hoverHeight=compactHover?82:101;
  const clipId=useId().replaceAll(':','_');
  const [hidden,setHidden]=useState<number[]>([]);
  const [focus,setFocus]=useState<number|null>(null);
  const [hoverLegend,setHoverLegend]=useState<number|null>(null);
  const [view,setView]=useState<Bounds|null>(null);
  const [cursor,setCursor]=useState<{x:number;y:number;px:number;py:number}|null>(null);
  const [boxMode,setBoxMode]=useState(false);
  const [exportError,setExportError]=useState('');
  const [exportMessage,setExportMessage]=useState('');
  const [box,setBox]=useState<{a:number;b:number}|null>(null);
  const drag=useRef<{start:number;bounds:Bounds;mode:'pan'|'box';origin:number;moved?:boolean}|null>(null);
  const svg=useRef<SVGSVGElement|null>(null);
  const full=useMemo(()=>{
    let min=Infinity,max=-Infinity;
    for(const trace of traces)for(const x of trace.x){min=Math.min(min,x);max=Math.max(max,x);}
    if(!Number.isFinite(min)||!Number.isFinite(max))return {min:0,max:1};
    if(min===max)return {min:min-0.5,max:max+0.5};
    return {min,max};
  },[traces]);
  useEffect(()=>{setView(null);setHidden([]);setFocus(null);setCursor(null);setBox(null);},[result]);
  const keys=colorKeys??legend?.keys??traceKeys(traces);
  const activeHidden=legend?.hidden??hidden.map(i=>ionLabel(traces[i]?.label??''));
  const activeHighlight=legend?(legend.hovered??legend.focused):hoverLegend!==null?ionLabel(traces[hoverLegend]?.label??''):focus!==null?ionLabel(traces[focus]?.label??''):null;
  const ownLegend:LegendControls={keys,hidden:activeHidden,focused:focus===null?null:ionLabel(traces[focus]?.label??''),hovered:hoverLegend===null?null:ionLabel(traces[hoverLegend]?.label??''),
    toggle:(key)=>setHidden(old=>{const indices=traces.flatMap((t,i)=>ionLabel(t.label)===key?[i]:[]);return indices.every(i=>old.includes(i))?old.filter(i=>!indices.includes(i)):[...new Set([...old,...indices])];}),
    focus:(key)=>setFocus(old=>old!==null&&ionLabel(traces[old]?.label??'')===key?null:traces.findIndex(t=>ionLabel(t.label)===key)),
    hover:(key)=>setHoverLegend(key===null?null:traces.findIndex(t=>ionLabel(t.label)===key))};
  const current=sharedX?(sharedX.view??sharedX.domain):(view??full);
  const domain=sharedX?.domain??full;
  const updateView=(next:Bounds|null)=>{if(sharedX)sharedX.onChange(next);else setView(next);};
  const span=Math.max(1e-12,current.max-current.min);
  const visible=useMemo(()=>traces.map((t,i)=>({...t,index:i})).filter(t=>!activeHidden.includes(ionLabel(t.label))),[traces,activeHidden.join('\u0000')]);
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
  const highlighted=activeHighlight;
  const lines=useMemo(()=>visible.map(t=>{
    const pts:string[]=[];
    for(let j=0;j<t.x.length;j++){
      if(t.x[j]<current.min||t.x[j]>current.max)continue;
      pts.push(`${LEFT+WIDTH*(t.x[j]-current.min)/span},${BOTTOM-HEIGHT*t.y[j]/yMax}`);
    }
    return {index:t.index,points:pts.join(' ')};
  }),[visible,current.min,current.max,span,yMax]);
  const pointMarkers=useMemo(()=>sticks?[]:visible.filter(t=>highlighted===null||highlighted===ionLabel(t.label)).map(t=>{
    const indices:number[]=[];
    for(let i=0;i<t.x.length;i++)if(t.x[i]>=current.min&&t.x[i]<=current.max)indices.push(i);
    // Every real data point is represented when zoomed; avoid thousands of SVG circles at overview scale.
    const step=Math.max(1,Math.ceil(indices.length/(highlighted===ionLabel(t.label)?160:55)));
    return {index:t.index,indices:indices.filter((_,i)=>i%step===0||i===indices.length-1)};
  }),[visible,highlighted,current.min,current.max]);
  const observation=useMemo(()=>{
    if(cursor===null||!visible.length)return null;
    // Pick the nearest *measured* point in screen-space, not the tallest trace at this RT.
    // Near misses do not claim a measurement; they still show exact cursor coordinates.
    const candidate=visible.filter(t=>highlighted===null||ionLabel(t.label)===highlighted);
    const nearest=nearestScreenPoint(candidate,cursor.x,cursor.px,cursor.py,(x,y)=>[px(x),py(y)]);
    if(!nearest)return null;
    const trace=candidate[nearest.traceIndex];
    if(nearest.x<current.min||nearest.x>current.max)return null;
    return {trace,index:trace.index,x:nearest.x,y:nearest.y};
  },[cursor,visible,highlighted,current.min,current.max,yMax]);
  function zoom(factor:number,centre=(current.min+current.max)/2){
    updateView(restrictView({min:centre-(centre-current.min)*factor,max:centre+(current.max-centre)*factor},domain));
  }
  function pointerPosition(e:PointerEvent<SVGSVGElement>){
    const rect=svg.current?.getBoundingClientRect();
    return rect?{x:(e.clientX-rect.left)*900/rect.width,y:(e.clientY-rect.top)*900/rect.width}:{x:LEFT,y:TOP};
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
      if(Math.abs(e.clientX-drag.current.start)>3)drag.current.moved=true;
      const delta=(e.clientX-drag.current.start)*900/rect.width/WIDTH;
      const bounds=drag.current.bounds;
      const distance=(bounds.max-bounds.min)*delta;
      updateView(restrictView({min:bounds.min-distance,max:bounds.max-distance},domain));
    } else {const screen=pointerPosition(e);setCursor({x:eventX(e),y:Math.max(0,(BOTTOM-screen.y)*yMax/HEIGHT),px:screen.x,py:screen.y});}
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
  async function savePlot(format:'svg'|'png'){
    const element=svg.current;if(!element)return;
    try{
      setExportError('');setExportMessage('');
      const clone=element.cloneNode(true) as SVGSVGElement;
      clone.setAttribute('xmlns','http://www.w3.org/2000/svg');
      const exportKeys=keys.filter(key=>!activeHidden.includes(key));
      const exportHeight=viewHeight+48+24*Math.ceil(exportKeys.length/4);
      clone.setAttribute('viewBox',`0 0 900 ${exportHeight}`);
      clone.setAttribute('width','1200');clone.setAttribute('height',String(Math.round(exportHeight*1200/900)));
      const svgNs='http://www.w3.org/2000/svg';
      const footer=document.createElementNS(svgNs,'g');
      const heading=document.createElementNS(svgNs,'text');heading.setAttribute('x','78');heading.setAttribute('y',String(viewHeight+17));heading.setAttribute('font-size','16');heading.setAttribute('font-family','sans-serif');heading.setAttribute('font-weight','600');heading.setAttribute('fill','#34536f');heading.textContent=title??(result.kind==='xic'?'Extracted ion chromatograms':sticks?'Spectrum':'Ion mobilograms');footer.append(heading);
      exportKeys.forEach((key,i)=>{
        const x=78+(i%4)*205,y=viewHeight+38+Math.floor(i/4)*24;
        const mark=document.createElementNS(svgNs,'circle');mark.setAttribute('cx',String(x));mark.setAttribute('cy',String(y-4));mark.setAttribute('r','5');mark.setAttribute('fill',traceColor(key,keys));footer.append(mark);
        const name=document.createElementNS(svgNs,'text');name.setAttribute('x',String(x+11));name.setAttribute('y',String(y));name.setAttribute('font-size','14');name.setAttribute('font-family','sans-serif');name.setAttribute('fill','#466783');name.textContent=key.slice(0,20);footer.append(name);
      });
      clone.append(footer);
      // SVG export must be self-contained; browser CSS does not accompany saved files.
      const style=document.createElementNS('http://www.w3.org/2000/svg','style');
      style.textContent='.trace-axis-tick{font:18px sans-serif;fill:#4a647c}.trace-axis-label{font:600 19px sans-serif;fill:#385a76}.trace-peak-label{font-family:sans-serif}';
      clone.insertBefore(style,clone.firstChild);
      const data=new XMLSerializer().serializeToString(clone);
      const blob=new Blob([data],{type:'image/svg+xml;charset=utf-8'});
      const suffix=exportName?exportName.replace(/[^a-zA-Z0-9._-]/g,'_').slice(0,96):'visible';
      const file=`opendia-${result.kind}-${suffix}.${format}`;
      async function writeExport(content:Blob){
        if(isTauri()){
          const path=await save({title:`Save ${result.kind.toUpperCase()} plot as ${format.toUpperCase()}`,defaultPath:file,
            filters:[{name:format==='svg'?'SVG image':'PNG image',extensions:[format]}]});
          if(!path)return;
          // The native command writes the selected path. Browser downloads are not reliable in WebKitGTK.
          const bytes=Array.from(new Uint8Array(await content.arrayBuffer()));
          await invoke('save_plot_file',{path,format,bytes});
          setExportMessage(`Saved ${path}`);
        }else{
          const url=URL.createObjectURL(content);
          download(url);
          setExportMessage('Download requested in browser.');
        }
      }
      function download(url:string){const anchor=document.createElement('a');anchor.href=url;anchor.download=file;document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);}
      if(format==='svg'){await writeExport(blob);return;}
      const url=URL.createObjectURL(blob);
      const image=new Image();
      try{await new Promise<void>((resolve,reject)=>{image.onload=()=>resolve();image.onerror=()=>reject(new Error('Cannot render SVG for PNG export'));image.src=url;});
        const canvas=document.createElement('canvas');canvas.width=2400;canvas.height=Math.round(exportHeight*2400/900);
        const context=canvas.getContext('2d');if(!context)throw Error('Canvas unavailable');
        context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);
        const png=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed')),'image/png'));
        await writeExport(png);
      }finally{URL.revokeObjectURL(url);}
    }catch(error){setExportError(String(error));}
  }

  const axis=result.kind==='xic'?'Retention time (s)':sticks?'m/z':'Ion mobility (1/K₀)';
  const labels=useMemo(()=>{
    if(!sticks||!peakLabels)return [];
    // Highest peaks first. A label that would overlap another moves up, then is left out.
    const peaks=visible.filter(t=>t.label!==OTHER_PEAKS&&(highlighted===null||highlighted===ionLabel(t.label))).flatMap(t=>t.x.map((x,i)=>({t,x,y:t.y[i]}))).filter(p=>p.x>=current.min&&p.x<=current.max).sort((a,b)=>b.y-a.y);
    const placed:{x:number;y:number;w:number;text:string;color:string;lift:number}[]=[];
    for(const p of peaks){const text=`${ionLabel(p.t.label)} ${p.x.toFixed(2)}`,w=text.length*8.6,x=px(p.x);
      for(let lift=0;lift<3;lift++){const y=Math.max(TOP+12,py(p.y)-6-lift*19);
        if(placed.some(q=>Math.abs(q.x-x)<(q.w+w)/2+3&&Math.abs(q.y-y)<17))continue;placed.push({x,y,w,text,color:traceColor(ionLabel(p.t.label),keys),lift});break;}}
    return placed;
  },[sticks,peakLabels,visible,highlighted,current.min,current.max,yMax]);
  const valueLabel=relativeIntensity?'Relative intensity (%)':'Intensity';
  const hoverLabel=observation?ionLabel(observation.trace.label):'Cursor position';
  const displayHoverLabel=compactHover&&hoverLabel.length>31?`${hoverLabel.slice(0,30)}…`:hoverLabel;
  return <section className="trace-figure">
    <div className="trace-figure-head"><div><h3>{!title&&<Activity size={17}/>} {title??(result.kind==='xic'?'Extracted ion chromatograms':'Ion mobilograms')}</h3></div>
      <div className="trace-chart-actions" aria-label="Chart navigation">
        <button type="button" title="Zoom in" aria-label="Zoom in" onClick={()=>zoom(0.65)}><ZoomIn size={16}/></button>
        <button type="button" title="Zoom out" aria-label="Zoom out" onClick={()=>zoom(1/0.65)}><ZoomOut size={16}/></button>
        <button type="button" title="Drag a box to zoom" aria-label="Box zoom mode" aria-pressed={boxMode} className={boxMode?'active':''} onClick={()=>{setBoxMode(v=>!v);setBox(null);}}><ScanSearch size={16}/></button>
        <button type="button" title="Save visible plot as SVG" aria-label="Save SVG" onClick={()=>void savePlot('svg')}><Download size={16}/> SVG</button>
        <button type="button" title="Save visible plot as PNG" aria-label="Save PNG" onClick={()=>void savePlot('png')}><Download size={16}/> PNG</button>
        <button type="button" title="Reset axes" aria-label="Reset axes" onClick={()=>updateView(null)}><RotateCcw size={16}/></button>
        {actions}
      </div>
    </div>
    {traces.length>0?<>
      <svg ref={svg} viewBox={`0 0 900 ${viewHeight}`} className={`trace-plot ${boxMode?'is-box-mode':''}`} role="img" aria-label={`${axis}, ${valueLabel}. Scroll to zoom; drag to ${boxMode?'select a zoom rectangle':'move'}.`}
        onPointerDown={e=>{if(e.button!==0)return;drag.current={start:e.clientX,bounds:{...current},mode:boxMode?'box':'pan',origin:eventX(e)};if(boxMode)setBox({a:eventX(e),b:eventX(e)});svg.current?.setPointerCapture(e.pointerId);}}
        onPointerUp={e=>{
          if(drag.current?.mode==='box'){
            const end=eventX(e),low=Math.min(drag.current.origin,end),high=Math.max(drag.current.origin,end);
            if(high-low>span*0.005) updateView(restrictView({min:low,max:high},domain));
          }else if(drag.current&&!drag.current.moved&&onPick)onPick(eventX(e));
          setBox(null);drag.current=null;if(svg.current?.hasPointerCapture(e.pointerId))svg.current.releasePointerCapture(e.pointerId);
        }}
        onPointerCancel={()=>{drag.current=null;setBox(null);}} onPointerMove={onPointerMove} onPointerLeave={()=>{if(!drag.current)setCursor(null);}}>
        <defs><clipPath id={clipId}><rect x={LEFT} y={TOP} width={WIDTH} height={HEIGHT}/></clipPath></defs>
        {[0,1,2,3,4].map(i=>{
          const y=BOTTOM-HEIGHT*i/4;
          return <g key={`y-${i}`}><line x1={LEFT} x2={RIGHT} y1={y} y2={y} stroke="#e6edf4"/><text x={LEFT-10} y={y+4} textAnchor="end" className="trace-axis-tick">{relativeIntensity?`${coord(i*yMax/4)}%`:intensity(i*yMax/4)}</text></g>;
        })}
        {[0,1,2,3,4,5].map(i=>{
          const x=LEFT+WIDTH*i/5;
          return <g key={`x-${i}`}><line x1={x} x2={x} y1={TOP} y2={BOTTOM} stroke="#e6edf4" strokeDasharray="3 5"/><text x={x} y={BOTTOM+18} textAnchor="middle" className="trace-axis-tick">{coord(current.min+span*i/5)}</text></g>;
        })}
        <line x1={LEFT} x2={LEFT} y1={TOP} y2={BOTTOM} stroke="#889eb1"/><line x1={LEFT} x2={RIGHT} y1={BOTTOM} y2={BOTTOM} stroke="#889eb1"/>
        <text transform={`translate(22 ${TOP+HEIGHT/2}) rotate(-90)`} className="trace-axis-label" textAnchor="middle">{valueLabel}</text>
        <text x={(LEFT+RIGHT)/2} y={viewHeight-7} textAnchor="middle" className="trace-axis-label">{axis}</text>
        <g clipPath={`url(#${clipId})`}>
          {peak&&<g aria-label={result.kind==='spectrum'?'Isolation window':`Detected peak ${result.kind==='xic'?'retention time':'ion mobility'} range`}>
            <rect x={px(peak.left)} y={TOP} width={px(peak.right)-px(peak.left)} height={HEIGHT} fill="#5a99ce" fillOpacity="0.14"/>
            <line x1={px(peak.left)} x2={px(peak.left)} y1={TOP} y2={BOTTOM} stroke="#357fac" strokeDasharray="5 4"/>
            <line x1={px(peak.right)} x2={px(peak.right)} y1={TOP} y2={BOTTOM} stroke="#357fac" strokeDasharray="5 4"/>
            {peak.apex!==null&&<line x1={px(peak.apex)} x2={px(peak.apex)} y1={TOP} y2={BOTTOM} stroke="#246796" strokeWidth="1.7"/>}
            <title>{`${result.kind==='spectrum'?'Isolation window':'Detected peak'}: ${peak.left}–${peak.right} ${result.kind==='xic'?'s':result.kind==='spectrum'?'m/z':'1/K₀'}${peak.apex===null?'':` · top at ${peak.apex}`}`}</title>
          </g>}
          {sticks?visible.map(t=>t.x.map((x,i)=>x<current.min||x>current.max?null:<line key={`${t.index}-${i}`} x1={px(x)} x2={px(x)} y1={BOTTOM} y2={py(t.y[i])} stroke={traceColor(ionLabel(t.label),keys)}
            strokeWidth={t.label===OTHER_PEAKS?1.2:highlighted===ionLabel(t.label)?3.6:2.2} opacity={highlighted!==null&&highlighted!==ionLabel(t.label)&&t.label!==OTHER_PEAKS?0.15:1}/>)):lines.map(line=><polyline key={line.index} fill="none" vectorEffect="non-scaling-stroke" stroke={traceColor(ionLabel(traces[line.index].label),keys)}
            strokeWidth={highlighted===ionLabel(traces[line.index].label)?2.6:1.55} opacity={highlighted!==null&&highlighted!==ionLabel(traces[line.index].label)?0.13:1} points={line.points}/>)}
          {pointMarkers.map(item=>item.indices.map(i=><circle key={`${item.index}-${i}`} cx={px(traces[item.index].x[i])} cy={py(traces[item.index].y[i])} r={highlighted===ionLabel(traces[item.index].label)?3:2.3} fill="white" stroke={traceColor(ionLabel(traces[item.index].label),keys)} strokeWidth="1.65" opacity={highlighted!==null&&highlighted!==ionLabel(traces[item.index].label)?0.1:0.9}/>))}
          {cursor&&cursor.px>=LEFT&&cursor.px<=RIGHT&&cursor.py>=TOP&&cursor.py<=BOTTOM&&<><line x1={cursor.px} x2={cursor.px} y1={TOP} y2={BOTTOM} stroke="#667e95" strokeDasharray="4 4"/><line x1={LEFT} x2={RIGHT} y1={cursor.py} y2={cursor.py} stroke="#667e95" strokeDasharray="4 4"/></>}
          {labels.map(l=><g key={`${l.text}-${l.x}`}>{l.lift>0&&<line x1={l.x} x2={l.x} y1={l.y+3} y2={l.y+6+l.lift*19} stroke={l.color} strokeDasharray="2 3"/>}<text x={l.x} y={l.y} textAnchor="middle" fontSize="15" fontWeight="650" fill={l.color} stroke="#fff" strokeWidth="4" paintOrder="stroke" className="trace-peak-label">{l.text}</text></g>)}
          {marker!==null&&marker>=current.min&&marker<=current.max&&<g pointerEvents="none"><line x1={px(marker)} x2={px(marker)} y1={TOP} y2={BOTTOM} stroke="#176fa8" strokeWidth="1.6" strokeDasharray="6 4"/><text x={px(marker)+6} y={TOP+16} fontSize="15" fill="#176fa8">selected scan</text></g>}
          {observation&&!sticks&&<circle cx={px(observation.x)} cy={py(observation.y)} r="4.5" fill="white" stroke={traceColor(ionLabel(observation.trace.label),keys)} strokeWidth="2"/>}
        </g>
        {box&&<rect className="trace-zoom-selection" x={px(Math.min(box.a,box.b))} y={TOP} width={Math.abs(px(box.b)-px(box.a))} height={HEIGHT} fill="#3a8ecd" fillOpacity="0.15" stroke="#247db6" strokeDasharray="6 4" pointerEvents="none"/>}
        {cursor&&!box&&cursor.px>=LEFT&&cursor.px<=RIGHT&&cursor.py>=TOP&&cursor.py<=BOTTOM&&<g className="trace-hover-box" transform={`translate(${clamp(cursor.px+15,LEFT,RIGHT-hoverWidth)},${clamp(cursor.py-hoverHeight-16,TOP,BOTTOM-hoverHeight-6)})`}>
          <rect x="0" y="0" width={hoverWidth} height={hoverHeight} rx="6" fill="#fff" stroke="#cbd8e5" opacity="0.98"/>
          <text x="9" y={compactHover?18:22} fontSize={compactHover?15:19} fontWeight="600" fill="#324b64">{compactHover?displayHoverLabel:hoverLabel.slice(0,43)}</text>
          <text x="9" y={compactHover?36:44} fontSize={compactHover?13:17} fill="#47627a">{axis}: {coord(observation?.x??cursor.x)}</text>
          <text x="9" y={compactHover?53:65} fontSize={compactHover?13:17} fill="#47627a">{valueLabel}: {relativeIntensity?`${coord(observation?.y??cursor.y)}%`:intensity(observation?.y??cursor.y)}</text>
          <text x="9" y={compactHover?71:88} fontSize={compactHover?10:15} fill="#47627a">{observation?observation.trace.note??(compactHover?`P: ${observation.trace.precursorId??'—'} · T: ${observation.trace.transitionId??'MS1'}`:`Precursor: ${observation.trace.precursorId??'—'} · Transition: ${observation.trace.transitionId??'MS1'}`):'No measured point within cursor tolerance'}</text>
        </g>}
      </svg>
      {peak&&result.kind!=='spectrum'&&<p className="muted small">{(()=>{const v=(n:number)=>Number.isFinite(n)?n.toFixed(result.kind==='xic'?1:3):'—';const unit=result.kind==='xic'?' s':' 1/K₀';return `Detected peak: ${v(peak.left)}–${v(peak.right)}${unit}${peak.apex===null?'':` · top at ${v(peak.apex)}${unit}`}`;})()}</p>}
      {!bare&&<div className="trace-range muted small">Showing {coord(current.min)}–{coord(current.max)} · Scroll to zoom · {boxMode?'Drag a box to zoom':'Drag to move'} {onPick?' · Click to show the scan at that time':''} · Click a line to highlight it · Use the eye icon to hide it</div>}
      {!legend&&!bare&&<TraceLegend traces={traces} controls={ownLegend}/>}
      {exportError&&<p className="inline-error" role="alert">{exportError}</p>}
      {exportMessage&&<p className="muted small" role="status">{exportMessage}</p>}
    </>:<p className="muted small">No traces matched all identity constraints.</p>}
  </section>;
}
