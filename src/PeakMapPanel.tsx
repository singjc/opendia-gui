import {useEffect,useMemo,useState} from 'react';
import {traceColor,ionLabel} from './TracePlot.tsx';
import {nearestScan,rtImHeatmap,scanTimes,spectrumFromPeakMap,type PeakMapResponse,type RtRange} from './peakMap.ts';

const W=640,H=230,L=58,R=12,T=14,B=36;
const fmt=(v:number)=>Math.abs(v)>=1e4||(v!==0&&Math.abs(v)<1e-2)?v.toExponential(1):v.toFixed(v>=100?0:2);
function ticks(min:number,max:number,n=5){const step=(max-min)/n;return Array.from({length:n+1},(_,i)=>min+i*step);}
const heat=(f:number)=>`hsl(${250-220*f} 85% ${18+52*f}%)`;

/** Spectrum and RT x 1/K0 map of one XIPM peak map, next to the chromatograms and mobilograms derived from it. */
export default function PeakMapPanel({map,peak,keys,hidden=[],title}:{map:PeakMapResponse;peak:RtRange|null;keys:string[];hidden?:string[];title:string}){
  const [level,setLevel]=useState(2);
  const [sumPeak,setSumPeak]=useState(false);
  const scans=useMemo(()=>scanTimes(map,level),[map,level]);
  const apex=map.channels.find(c=>c.targetRt!==null)?.targetRt??null;
  const [scan,setScan]=useState<number|null>(null);
  useEffect(()=>{setScan(apex===null?scans[Math.floor(scans.length/2)]??null:nearestScan(map,level,apex));},[map,level,apex,scans]);
  const range=peak??(()=>{const c=map.channels[0];return c?.rtStart!=null&&c.rtEnd!=null?{left:c.rtStart,right:c.rtEnd}:null;})();
  // Ions hidden in the shared legend are hidden here too.
  const shown=(label:string)=>!hidden.includes(ionLabel(`${map.channels[0]?.modifiedSequence??''} · ${label}`));
  const sticks=useMemo(()=>sumPeak&&range?spectrumFromPeakMap(map,level,range):scan===null?[]:spectrumFromPeakMap(map,level,scan),[map,level,scan,sumPeak,range]).filter(s=>shown(s.channel));
  const targets=map.channels.filter(c=>c.msLevel===level&&c.targetMz!==null&&shown(c.label)).map(c=>({mz:c.targetMz!,label:c.label}));
  const heatmap=useMemo(()=>rtImHeatmap(map,c=>c.msLevel===level),[map,level]);
  const mzs=[...sticks.map(s=>s.mz),...targets.map(t=>t.mz)];
  const mzMin=mzs.length?Math.min(...mzs):0, mzMax=mzs.length?Math.max(...mzs):1;
  const pad=Math.max(1,(mzMax-mzMin)*0.04);
  const [x0,x1]=[mzMin-pad,mzMax+pad];
  const yMax=Math.max(1,...sticks.map(s=>s.intensity));
  const sx=(mz:number)=>L+(mz-x0)/(x1-x0)*(W-L-R), sy=(v:number)=>H-B-(v/yMax)*(H-T-B);
  const color=(label:string)=>traceColor(ionLabel(`${map.channels[0]?.modifiedSequence??''} · ${label}`),keys);
  const scanIndex=scan===null?-1:scans.indexOf(scan);
  return <div className="linked-trace-panel peak-map-panel">
    <div className="peak-map-controls">
      <div className="linked-compare-toggle" role="group" aria-label="Spectrum MS level">
        <button type="button" className={level===2?'active':''} aria-pressed={level===2} onClick={()=>setLevel(2)}>Fragments (MS2)</button>
        <button type="button" className={level===1?'active':''} aria-pressed={level===1} onClick={()=>setLevel(1)}>Precursor (MS1)</button>
      </div>
      <label className="checkrow"><input type="checkbox" checked={sumPeak} disabled={!range} onChange={e=>setSumPeak(e.target.checked)}/> Add up the whole peak</label>
      {!sumPeak&&scans.length>0&&<label className="muted small peak-map-scan">Time {scan!==null?`${scan.toFixed(2)} s`:''}
        <input type="range" aria-label="Spectrum scan" min={0} max={scans.length-1} value={Math.max(0,scanIndex)} onChange={e=>setScan(scans[Number(e.target.value)])}/></label>}
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} className="peak-map-svg" role="img" aria-label={`${title} extracted spectrum`}>
      <line x1={L} x2={W-R} y1={H-B} y2={H-B} stroke="currentColor" strokeOpacity={0.4}/>
      <line x1={L} x2={L} y1={T} y2={H-B} stroke="currentColor" strokeOpacity={0.4}/>
      {ticks(x0,x1).map(v=><text key={v} x={sx(v)} y={H-B+14} fontSize={10} textAnchor="middle" fill="currentColor">{v.toFixed(1)}</text>)}
      {ticks(0,yMax,4).map(v=><text key={v} x={L-4} y={sy(v)+3} fontSize={10} textAnchor="end" fill="currentColor">{fmt(v)}</text>)}
      <text x={(L+W-R)/2} y={H-4} fontSize={11} textAnchor="middle" fill="currentColor">m/z</text>
      {targets.map(t=><line key={`t${t.label}`} x1={sx(t.mz)} x2={sx(t.mz)} y1={T} y2={H-B} stroke={color(t.label)} strokeOpacity={0.35} strokeDasharray="3 3"><title>{`${t.label} target m/z ${t.mz.toFixed(4)}`}</title></line>)}
      {sticks.map((s,i)=><line key={i} x1={sx(s.mz)} x2={sx(s.mz)} y1={H-B} y2={sy(s.intensity)} stroke={color(s.channel)} strokeWidth={2}>
        <title>{`${s.channel}\nm/z ${s.mz.toFixed(4)}${s.targetMz?` (${((s.mz-s.targetMz)/s.targetMz*1e6).toFixed(1)} ppm)`:''}\nintensity ${fmt(s.intensity)}`}</title></line>)}
      {!sticks.length&&<text x={W/2} y={H/2} textAnchor="middle" fontSize={12} fill="currentColor">No signal at this time</text>}
    </svg>
    <p className="muted small">The library's fragments as measured {sumPeak?'across the whole peak':'at this time'}. Dashed lines show where each fragment is expected. Use the slider to move through the peak.{map.truncated?' Only part of the data is shown.':''}</p>
    {heatmap&&<HeatmapPlot heatmap={heatmap} peak={range} scan={sumPeak?null:scan} targetIm={map.channels.find(c=>c.msLevel===level&&c.targetIm!==null)?.targetIm??null} level={level}/>}
  </div>;
}

function HeatmapPlot({heatmap,peak,scan,targetIm,level}:{heatmap:NonNullable<ReturnType<typeof rtImHeatmap>>;peak:RtRange|null;scan:number|null;targetIm:number|null;level:number}){
  const {rt,im:[i0,i1],bins,values,max}=heatmap;
  const r0=rt[0],r1=rt.length>1?rt[rt.length-1]:rt[0]+1;
  const half=rt.length>1?(r1-r0)/(rt.length-1)/2:0.5;
  const sx=(t:number)=>L+(t-(r0-half))/((r1+half)-(r0-half))*(W-L-R), sy=(v:number)=>H-B-(v-i0)/(i1-i0)*(H-T-B);
  const cellW=Math.max(1,(W-L-R)/rt.length), cellH=(H-T-B)/bins;
  return <><svg viewBox={`0 0 ${W} ${H}`} className="peak-map-svg" role="img" aria-label={`MS${level} retention time by ion mobility map`}>
    {values.map((column,i)=>column.map((v,j)=>v>0&&<rect key={`${i}-${j}`} x={sx(rt[i])-cellW/2} y={H-B-(j+1)*cellH} width={cellW+0.5} height={cellH+0.5} fill={heat(Math.sqrt(v/max))}>
      <title>{`RT ${rt[i].toFixed(2)} s · 1/K0 ${(i0+(j+0.5)*(i1-i0)/bins).toFixed(4)} · ${fmt(v)}`}</title></rect>))}
    <line x1={L} x2={W-R} y1={H-B} y2={H-B} stroke="currentColor" strokeOpacity={0.4}/>
    <line x1={L} x2={L} y1={T} y2={H-B} stroke="currentColor" strokeOpacity={0.4}/>
    {ticks(r0-half,r1+half).map(v=><text key={v} x={sx(v)} y={H-B+14} fontSize={10} textAnchor="middle" fill="currentColor">{v.toFixed(1)}</text>)}
    {ticks(i0,i1,4).map(v=><text key={v} x={L-4} y={sy(v)+3} fontSize={10} textAnchor="end" fill="currentColor">{v.toFixed(3)}</text>)}
    <text x={(L+W-R)/2} y={H-4} fontSize={11} textAnchor="middle" fill="currentColor">Retention time (s)</text>
    <text x={12} y={(T+H-B)/2} fontSize={11} textAnchor="middle" fill="currentColor" transform={`rotate(-90 12 ${(T+H-B)/2})`}>Ion mobility (1/K0)</text>
    {peak&&[peak.left,peak.right].map(t=><line key={t} x1={sx(t)} x2={sx(t)} y1={T} y2={H-B} stroke="currentColor" strokeDasharray="4 3" strokeOpacity={0.7}/>)}
    {scan!==null&&<line x1={sx(scan)} x2={sx(scan)} y1={T} y2={H-B} stroke="#e11d48" strokeOpacity={0.8}/>}
    {targetIm!==null&&targetIm>=i0&&targetIm<=i1&&<line x1={L} x2={W-R} y1={sy(targetIm)} y2={sy(targetIm)} stroke="#e11d48" strokeDasharray="2 3" strokeOpacity={0.8}/>}
  </svg>
  <p className="muted small">Where the signal sits in time and ion mobility. Brighter means more intense. Dashed lines mark the peak, red lines the current time and the expected ion mobility.</p></>;
}
