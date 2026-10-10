import {useMemo, useState} from 'react';
import {BarChart3} from 'lucide-react';
import {scoreSeries, type ScoreQc, type ScoredFdr} from './scoring.ts';

const fmt = (n:number) => n.toLocaleString();
const N_TICKS = 5;
export default function ScoreQCPlot({qc,fdr}:{qc:ScoreQc;fdr?:ScoredFdr|null}) {
  const [normalized,setNormalized] = useState(false);
  const [hover,setHover] = useState<number|null>(null);
  const data = useMemo(()=>scoreSeries(qc,normalized),[qc,normalized]);
  const max = Math.max(1,...data.flatMap(d=>[d.target,d.decoy]));
  const left=55, right=760, top=20, bottom=234;
  const width=(right-left)/data.length;
  const y=(v:number)=>bottom-(bottom-top)*v/max;
  return <section className="work-card score-qc-card">
    <div className="score-qc-head"><div className="results-plot-title"><BarChart3 size={18}/><div><h2>Rank-1 target–decoy MS2 scores</h2><p>Unfiltered, before result export · source: <strong>{qc.source}</strong></p></div></div>
      <label className="score-qc-normalize"><input type="checkbox" checked={normalized} onChange={e=>setNormalized(e.target.checked)}/> Normalize groups (%)</label>
    </div>
    <div className="score-qc-legend"><span><i className="score-color target"/> Targets: {fmt(qc.targetCount)}</span><span><i className="score-color decoy"/> Decoys: {fmt(qc.decoyCount)}</span><span>{normalized?'Percent of each population':'Rank-1 feature count'}</span></div>
    <svg className="score-qc-svg" viewBox="0 0 790 283" role="img" aria-label="Overlaid histogram of target and decoy rank-one MS2 scores">
      {Array.from({length:N_TICKS},(_,i)=>{const v=max*i/(N_TICKS-1);return <g key={i}><line x1={left} x2={right} y1={y(v)} y2={y(v)} className="score-grid"/><text x={left-10} y={y(v)+4} textAnchor="end" className="score-axis">{normalized?v.toFixed(1):Math.round(v).toLocaleString()}</text></g>;})}
      {data.map((d,i)=>{
        const px=left+i*width;
        return <g key={i}>
          <rect x={px+0.5} y={y(d.target)} width={Math.max(0.5,width-1)} height={bottom-y(d.target)} fill="#277fb7" opacity={hover===null||hover===i?0.75:0.12}/>
          <rect x={px+0.5} y={y(d.decoy)} width={Math.max(0.5,width-1)} height={bottom-y(d.decoy)} fill="#e29a38" opacity={hover===null||hover===i?0.65:0.12}/>
          <rect x={px} y={top} width={width} height={bottom-top} fill="transparent" onMouseEnter={()=>setHover(i)} onMouseLeave={()=>setHover(null)}><title>{`MS2 score ${d.x.toFixed(3)}\nTargets: ${fmt(qc.bins[i].target)}\nDecoys: ${fmt(qc.bins[i].decoy)}`}</title></rect>
        </g>;
      })}
      {fdr?.scoreCutoff1pct!==null && fdr?.scoreCutoff1pct!==undefined && fdr.scoreCutoff1pct>=qc.lower && fdr.scoreCutoff1pct<=qc.upper && <g pointerEvents="none"><line x1={left+(fdr.scoreCutoff1pct-qc.lower)/(qc.upper-qc.lower)*(right-left)} x2={left+(fdr.scoreCutoff1pct-qc.lower)/(qc.upper-qc.lower)*(right-left)} y1={top} y2={bottom} stroke="#b42318" strokeDasharray="6 4" strokeWidth="2"/><title>{`Observed 1% q-value boundary: d-score ${fdr.scoreCutoff1pct}`}</title><text x={right-6} y={top+12} textAnchor="end" fill="#b42318" fontSize="11">1% q boundary</text></g>}
      {hover!==null && <line x1={left+(hover+0.5)*width} x2={left+(hover+0.5)*width} y1={top} y2={bottom} stroke="#314b65" strokeDasharray="5 4" strokeWidth="1.5" pointerEvents="none"/>}
      {hover!==null && <g pointerEvents="none"><rect x={Math.min(right-170,Math.max(left,left+(hover+0.5)*width-80))} y={top+3} width="170" height="45" rx="6" fill="#13263d"/><text x={Math.min(right-162,Math.max(left+8,left+(hover+0.5)*width-72))} y={top+20} fill="white" fontSize="11">{`MS2 score ${(qc.lower+hover*(qc.upper-qc.lower)/data.length).toFixed(2)} – ${(qc.lower+(hover+1)*(qc.upper-qc.lower)/data.length).toFixed(2)}`}</text><text x={Math.min(right-162,Math.max(left+8,left+(hover+0.5)*width-72))} y={top+37} fill="#e9f5ff" fontSize="10">{`Targets ${qc.bins[hover].target.toLocaleString()} · Decoys ${qc.bins[hover].decoy.toLocaleString()}`}</text></g>}
      {Array.from({length:6},(_,i)=>{const v=qc.lower+(qc.upper-qc.lower)*i/5;return <text key={i} x={left+(right-left)*i/5} y="255" textAnchor="middle" className="score-axis">{v.toFixed(2)}</text>;})}
      <text x="408" y="277" textAnchor="middle" className="score-axis">MS2 rank-1 score (source value)</text>
    </svg>
    <p className="muted small">{fdr?fdr.cutoffExplanation:'Load the scored feature view to check the stored q-value cutoff. The histogram alone cannot provide a 1% FDR threshold.'} {fdr?.scoreCutoff1pct!==null && fdr?.scoreCutoff1pct!==undefined && (fdr.scoreCutoff1pct<qc.lower||fdr.scoreCutoff1pct>qc.upper)?'The cutoff is outside the displayed clipped histogram domain.':''} Scored features are not automatically accepted identifications.</p>
    <p className="muted small">Histogram range is the pooled 0.5th–99.5th percentile; extreme scores are included in the edge bins. A feature is counted only when its MS2 peak-group rank is 1, its score is finite, and its precursor target/decoy label is known.{qc.missingScore?` ${fmt(qc.missingScore)} rank-1 rows had no usable score.`:''}{qc.missingPrecursor?` ${fmt(qc.missingPrecursor)} rank-1 rows had no matching precursor label.`:''}</p>
  </section>;
}
