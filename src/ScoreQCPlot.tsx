import {useMemo, useState} from 'react';
import {BarChart3} from 'lucide-react';
import {scoreSeries,scoreCutoffFraction,tooltipAtPoint, type ScoreQc, type ScoredFdr} from './scoring.ts';

const fmt = (n:number) => n.toLocaleString();
const N_TICKS = 5;
export default function ScoreQCPlot({qc,fdr}:{qc:ScoreQc;fdr?:ScoredFdr|null}) {
  const [normalized,setNormalized] = useState(false);
  const [hover,setHover] = useState<number|null>(null);
  const data = useMemo(()=>scoreSeries(qc,normalized),[qc,normalized]);
  const max = Math.max(1,...data.flatMap(d=>[d.target,d.decoy]));
  const left=55, right=760, top=20, bottom=234;
  const width=(right-left)/data.length;
  const cutoff=fdr?.scoreCutoff1pct;
  const fraction=scoreCutoffFraction(qc,cutoff);
  const cutoffX=fraction===null?null:left+fraction*(right-left);
  const y=(v:number)=>bottom-(bottom-top)*v/max;
  const hoverPoint=hover===null?null:{x:left+(hover+0.5)*width,y:y(Math.max(data[hover].target,data[hover].decoy))};
  const hint=hoverPoint?tooltipAtPoint(hoverPoint.x,hoverPoint.y,254,64,left,right,top,bottom):null;
  return <section className="work-card score-qc-card">
    <div className="score-qc-head"><div className="results-plot-title"><BarChart3 size={18}/><div><h2>Target and decoy scores</h2><p>Best candidate per precursor and run, before FDR filtering</p></div></div>
      <label className="score-qc-normalize"><input type="checkbox" checked={normalized} onChange={e=>setNormalized(e.target.checked)}/> Show as % of each group</label>
    </div>
    <div className="score-qc-legend"><span><i className="score-color target"/> Targets: {fmt(qc.targetCount)}</span><span><i className="score-color decoy"/> Decoys: {fmt(qc.decoyCount)}</span><span>{normalized?'% of each group':'Count'}</span></div>
    <svg className="score-qc-svg" viewBox="0 0 790 283" role="img" aria-label="Overlaid histogram of target and decoy rank-one MS2 scores">
      {Array.from({length:N_TICKS},(_,i)=>{const v=max*i/(N_TICKS-1);return <g key={i}><line x1={left} x2={right} y1={y(v)} y2={y(v)} className="score-grid"/><text x={left-10} y={y(v)+4} textAnchor="end" className="score-axis">{normalized?v.toFixed(1):Math.round(v).toLocaleString()}</text></g>;})}
      {data.map((d,i)=>{
        const px=left+i*width;
        return <g key={i}>
          <rect x={px+0.5} y={y(d.target)} width={Math.max(0.5,width-1)} height={bottom-y(d.target)} fill="#277fb7" opacity={hover===null||hover===i?0.75:0.12}/>
          <rect x={px+0.5} y={y(d.decoy)} width={Math.max(0.5,width-1)} height={bottom-y(d.decoy)} fill="#e29a38" opacity={hover===null||hover===i?0.65:0.12}/>
          <rect x={px} y={top} width={width} height={bottom-top} fill="transparent" onMouseEnter={()=>setHover(i)} onMouseLeave={()=>setHover(null)}><title>{`Score ${d.x.toFixed(3)}\nTargets: ${fmt(qc.bins[i].target)}\nDecoys: ${fmt(qc.bins[i].decoy)}`}</title></rect>
        </g>;
      })}
      {cutoffX!==null&&<g pointerEvents="none"><line x1={cutoffX} x2={cutoffX} y1={top} y2={bottom} stroke="#b42318" strokeDasharray="6 4" strokeWidth="2.5"/><title>{`1% FDR score cutoff: ${cutoff}`}</title><text x={Math.max(left+5,Math.min(right-5,cutoffX+6))} y={top+12} textAnchor={cutoffX>right-140?'end':'start'} fill="#b42318" fontSize="12" fontWeight="700">1% FDR · {cutoff?.toPrecision(4)}</text></g>}
      {hover!==null && <line x1={left+(hover+0.5)*width} x2={left+(hover+0.5)*width} y1={top} y2={bottom} stroke="#314b65" strokeDasharray="5 4" strokeWidth="1.5" pointerEvents="none"/>}
      {hover!==null && hint && <g pointerEvents="none"><circle cx={hoverPoint!.x} cy={hoverPoint!.y} r="4" fill="#13263d" stroke="white" strokeWidth="1.5"/><rect x={hint.x} y={hint.y} width="254" height="64" rx="6" fill="#13263d"/><text x={hint.x+12} y={hint.y+25} fill="white" fontSize="16">{`Score ${(qc.lower+hover*(qc.upper-qc.lower)/data.length).toFixed(2)} – ${(qc.lower+(hover+1)*(qc.upper-qc.lower)/data.length).toFixed(2)}`}</text><text x={hint.x+12} y={hint.y+49} fill="#e9f5ff" fontSize="15">{`Targets ${qc.bins[hover].target.toLocaleString()} · Decoys ${qc.bins[hover].decoy.toLocaleString()}`}</text></g>}
      {Array.from({length:6},(_,i)=>{const v=qc.lower+(qc.upper-qc.lower)*i/5;return <text key={i} x={left+(right-left)*i/5} y="255" textAnchor="middle" className="score-axis">{v.toFixed(2)}</text>;})}
      <text x="408" y="277" textAnchor="middle" className="score-axis">Score (higher is more confident)</text>
    </svg>
    <p className="muted small">Targets are real peptides; decoys are made-up sequences that show what a random match looks like. Good separation means confident identifications. {!fdr?'':fdr.scoreCutoff1pct!==null?`Red dashed line: 1% FDR cutoff (score ${fdr.scoreCutoff1pct.toFixed(2)}). ${fdr.cutoffExplanation}`:fdr.cutoffExplanation}</p>
    {(qc.missingScore>0||qc.missingPrecursor>0)&&<p className="muted small">{fmt(qc.missingScore+qc.missingPrecursor)} candidates without a usable score were left out.</p>}
  </section>;
}
