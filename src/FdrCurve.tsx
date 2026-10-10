import {useState} from 'react';
import type {ScoredFdr} from './scoring.ts';

const fmt=(n:number)=>n.toLocaleString();

/** Step curve of native *stored q-values*: the GUI does not calculate an FDR model. */
export default function FdrCurve({data}:{data:ScoredFdr}) {
  const [hover,setHover]=useState<number|null>(null);
  const pts=data.points;
  if (!pts.length || !pts.some(p=>p.accepted)) return <p className="muted small">No target rank-1 features with valid stored MS2 q-values in the 0–10% range. FDR curve unavailable.</p>;
  const left=56,right=748,top=24,bottom=232;
  const max=Math.max(1,...pts.map(p=>p.accepted));
  const x=(q:number)=>left+Math.max(0,Math.min(1,q/0.1))*(right-left);
  const y=(n:number)=>bottom-(bottom-top)*n/max;
  const path=pts.map((p,i)=>`${i===0?'M':'H'}${x(p.qValue)} ${i===0?y(p.accepted):''}${i===0?'':`V${y(p.accepted)}`}`).join(' ');
  const at=hover===null?null:pts[hover];
  return <section className="work-card fdr-qc-card">
    <div className="results-plot-title"><div><h2>Rank-1 target IDs versus stored q-value threshold</h2><p>Distinct (run, precursor) target pairs · source MS2 q-values · 0–10% threshold</p></div></div>
    <div className="fdr-reference-counts"><strong>1%: {fmt(data.countAt1pct)}</strong><span>5%: {fmt(data.countAt5pct)}</span><span>10%: {fmt(data.countAt10pct)}</span></div>
    <svg viewBox="0 0 790 282" className="score-qc-svg" role="img" aria-label="Cumulative unique target precursor and run identifications at stored MS2 q-value thresholds">
      {Array.from({length:5},(_,i)=>{const n=max*i/4;return <g key={i}><line x1={left} x2={right} y1={y(n)} y2={y(n)} className="score-grid"/><text className="score-axis" x={left-9} y={y(n)+4} textAnchor="end">{fmt(Math.round(n))}</text></g>})}
      {[0,0.01,0.05,0.1].map(t=><g key={t}><line x1={x(t)} x2={x(t)} y1={top} y2={bottom} stroke="#94a3b8" strokeDasharray="4 5"/><text className="score-axis" x={x(t)} y={254} textAnchor="middle">{(t*100).toFixed(0)}%</text></g>)}
      <path d={path} stroke="#277fb7" strokeWidth="2.8" fill="none" strokeLinejoin="round"/>
      <rect x={left} y={top} width={right-left} height={bottom-top} fill="transparent" onMouseMove={e=>{
        const rect=e.currentTarget.getBoundingClientRect();
        const local=(e.clientX-rect.left)/rect.width;
        setHover(Math.round(Math.max(0,Math.min(1,local))*(pts.length-1)));
      }} onMouseLeave={()=>setHover(null)}/>
      {at&&<g pointerEvents="none">
        <line x1={x(at.qValue)} x2={x(at.qValue)} y1={top} y2={bottom} stroke="#2a4665" strokeDasharray="5 4"/>
        <circle cx={x(at.qValue)} cy={y(at.accepted)} r="5" fill="#277fb7" stroke="white" strokeWidth="2"/>
        <rect x={Math.max(left,Math.min(right-184,x(at.qValue)-92))} y={top+7} width="184" height="46" rx="5" fill="#13263d"/>
        <text x={Math.max(left+8,Math.min(right-176,x(at.qValue)-84))} y={top+25} fill="white" fontSize="12">Threshold {(at.qValue*100).toFixed(2)}%</text>
        <text x={Math.max(left+8,Math.min(right-176,x(at.qValue)-84))} y={top+43} fill="white" fontSize="12">Accepted IDs: {fmt(at.accepted)}</text>
      </g>}
      <text className="score-axis" x="402" y="276" textAnchor="middle">Stored MS2 q-value threshold</text>
    </svg>
    <p className="muted small">Duplicates among rank-1 target candidates are counted once per (run, precursor), using the minimum stored q-value. Decoys and missing q-values are excluded. {fmt(data.duplicateRank1)} extra rank-1 target rows share an ID pair; {fmt(data.missingQ)} target rows have no valid stored q-value. Counts across {data.runs} run(s) do not establish a new pooled/global FDR estimate.</p>
  </section>;
}
