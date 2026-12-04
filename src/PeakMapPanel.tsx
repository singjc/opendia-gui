import {useMemo,useState} from 'react';
import {traceColor,ionLabel} from './TracePlot.tsx';
import {fragmentEvidence,rtImHeatmap,type FragmentEvidence,type PeakMapResponse,type RtRange} from './peakMap.ts';

const W=640,H=230,L=58,R=12,T=14,B=36;
const fmt=(v:number)=>Math.abs(v)>=1e4||(v!==0&&Math.abs(v)<1e-2)?v.toExponential(1):v.toFixed(v>=100?0:2);
function ticks(min:number,max:number,n=5){const step=(max-min)/n;return Array.from({length:n+1},(_,i)=>min+i*step);}
const heat=(f:number)=>`hsl(${250-220*f} 85% ${18+52*f}%)`;
const signed=(v:number,digits:number)=>`${v>0?'+':''}${v.toFixed(digits)}`;
/** Co-elution grade: fragments that do not follow the others usually carry interference. */
const grade=(r:number|null)=>r===null?'':r>=0.9?'good':r>=0.6?'fair':'poor';

/** What the XIPM peak map says about one identification: per-fragment evidence and where the signal sits in ion mobility. */
export default function PeakMapPanel({map,peak,keys,hidden=[],title}:{map:PeakMapResponse;peak:RtRange|null;keys:string[];hidden?:string[];title:string}){
  const [level,setLevel]=useState(2);
  const sequence=map.channels[0]?.modifiedSequence??'';
  const key=(label:string)=>ionLabel(`${sequence} · ${label}`);
  const shown=(label:string)=>!hidden.includes(key(label));
  const color=(label:string)=>traceColor(key(label),keys);
  const range=peak??(()=>{const c=map.channels[0];return c?.rtStart!=null&&c.rtEnd!=null?{left:c.rtStart,right:c.rtEnd}:null;})();
  const evidence=useMemo(()=>fragmentEvidence(map,range),[map,range?.left,range?.right]);
  const rows=evidence.filter(e=>shown(e.label)).sort((a,b)=>a.msLevel-b.msLevel||b.area-a.area);
  // Show the peak with one peak width of context on each side, so the map is not dominated by unrelated signal.
  const window=range?{left:range.left-(range.right-range.left),right:range.right+(range.right-range.left)}:null;
  const heatmap=useMemo(()=>rtImHeatmap(map,c=>c.msLevel===level&&shown(c.label),40,window),[map,level,hidden.join('|'),window?.left,window?.right]);
  const targetIm=map.channels.find(c=>c.msLevel===level&&c.targetIm!==null)?.targetIm??null;
  const poor=rows.filter(e=>e.msLevel===2&&grade(e.coelution)==='poor').length;
  return <div className="linked-trace-panel peak-map-panel">
    <h4 className="peak-map-heading">Fragment evidence</h4>
    <EvidenceTable rows={rows} color={color}/>
    <p className="muted small">Signal is summed over the detected peak. Co-elution compares each fragment's chromatogram with each of the other fragments (median correlation): good fragments rise and fall together, and a poor one usually has interference. Mass error and ion mobility offset should be small and similar for all fragments.{poor?` ${poor} fragment${poor>1?'s':''} co-elute poorly.`:''}{map.truncated?' Only part of the data is shown.':''}</p>
    {heatmap&&<>
      <div className="peak-map-controls">
        <h4 className="peak-map-heading">Ion mobility map</h4>
        <div className="linked-compare-toggle" role="group" aria-label="Ion mobility map MS level">
          <button type="button" className={level===2?'active':''} aria-pressed={level===2} onClick={()=>setLevel(2)}>Fragments (MS2)</button>
          <button type="button" className={level===1?'active':''} aria-pressed={level===1} onClick={()=>setLevel(1)}>Precursor (MS1)</button>
        </div>
      </div>
      <HeatmapPlot heatmap={heatmap} peak={range} targetIm={targetIm} level={level} title={title}/>
    </>}
  </div>;
}

function EvidenceTable({rows,color}:{rows:FragmentEvidence[];color:(label:string)=>string}){
  if(!rows.length)return <p className="muted small">All fragments are hidden in the legend.</p>;
  return <div className="results-table-scroll evidence-scroll"><table className="results-table evidence-table">
    <thead><tr><th>Fragment</th><th title="Share of the fragment (MS2) signal in the peak">Share of signal</th><th title="Correlation with the other fragments inside the peak">Co-elution</th><th>Mass error (ppm)</th><th>Mobility offset (1/K0)</th></tr></thead>
    <tbody>{rows.map(e=><tr key={e.label}>
      <td><span className="evidence-dot" style={{background:color(e.label)}}/>{e.label}</td>
      <td>{e.msLevel===2?<span className="evidence-bar"><span style={{width:`${Math.round(70*e.share)}px`,background:color(e.label)}}/><em>{(100*e.share).toFixed(0)}%</em></span>:<span className="muted">precursor</span>}</td>
      <td>{e.coelution===null?'—':<span className={`evidence-grade ${grade(e.coelution)}`}>{e.coelution.toFixed(2)} · {grade(e.coelution)}</span>}</td>
      <td>{e.ppm===null?'—':signed(e.ppm,1)}</td>
      <td>{e.imOffset===null?'—':signed(e.imOffset,4)}</td>
    </tr>)}</tbody>
  </table></div>;
}

function HeatmapPlot({heatmap,peak,targetIm,level,title}:{heatmap:NonNullable<ReturnType<typeof rtImHeatmap>>;peak:RtRange|null;targetIm:number|null;level:number;title:string}){
  const {rt,im:[i0,i1],bins,values,max}=heatmap;
  const r0=rt[0],r1=rt.length>1?rt[rt.length-1]:rt[0]+1;
  const half=rt.length>1?(r1-r0)/(rt.length-1)/2:0.5;
  const sx=(t:number)=>L+(t-(r0-half))/((r1+half)-(r0-half))*(W-L-R), sy=(v:number)=>H-B-(v-i0)/(i1-i0)*(H-T-B);
  const cellW=Math.max(1,(W-L-R)/rt.length), cellH=(H-T-B)/bins;
  return <><svg viewBox={`0 0 ${W} ${H}`} className="peak-map-svg" role="img" aria-label={`${title}: MS${level} retention time by ion mobility map`}>
    <rect x={L} y={T} width={W-L-R} height={H-T-B} fill={heat(0)}/>
    {values.map((column,i)=>column.map((v,j)=>v>0&&<rect key={`${i}-${j}`} x={sx(rt[i])-cellW/2} y={H-B-(j+1)*cellH} width={cellW+0.5} height={cellH+0.5} fill={heat(Math.sqrt(v/max))}>
      <title>{`RT ${rt[i].toFixed(2)} s · 1/K0 ${(i0+(j+0.5)*(i1-i0)/bins).toFixed(4)} · ${fmt(v)}`}</title></rect>))}
    <line x1={L} x2={W-R} y1={H-B} y2={H-B} stroke="currentColor" strokeOpacity={0.4}/>
    <line x1={L} x2={L} y1={T} y2={H-B} stroke="currentColor" strokeOpacity={0.4}/>
    {ticks(r0-half,r1+half).map(v=><text key={v} x={sx(v)} y={H-B+14} fontSize={10} textAnchor="middle" fill="currentColor">{v.toFixed(1)}</text>)}
    {ticks(i0,i1,4).map(v=><text key={v} x={L-4} y={sy(v)+3} fontSize={10} textAnchor="end" fill="currentColor">{v.toFixed(3)}</text>)}
    <text x={(L+W-R)/2} y={H-4} fontSize={11} textAnchor="middle" fill="currentColor">Retention time (s)</text>
    <text x={12} y={(T+H-B)/2} fontSize={11} textAnchor="middle" fill="currentColor" transform={`rotate(-90 12 ${(T+H-B)/2})`}>Ion mobility (1/K0)</text>
    {peak&&[peak.left,peak.right].map(t=><line key={t} x1={sx(t)} x2={sx(t)} y1={T} y2={H-B} stroke="#ffffff" strokeDasharray="4 3" strokeOpacity={0.85}/>)}
    {targetIm!==null&&targetIm>=i0&&targetIm<=i1&&<line x1={L} x2={W-R} y1={sy(targetIm)} y2={sy(targetIm)} stroke="#ff4d6d" strokeWidth={1.5} strokeDasharray="2 3" strokeOpacity={0.95}/>}
  </svg>
  <p className="muted small">Signal of the {level===2?'visible fragments':'precursor'} around the peak. Brighter means more intense. Dashed white lines mark the detected peak and the red line the expected ion mobility: a real peptide forms one bright spot where they cross, and spots elsewhere are other peptides.</p></>;
}
