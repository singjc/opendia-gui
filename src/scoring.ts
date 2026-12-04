export type ScoreBin = {x:number; target:number; decoy:number};
export type ScoreQc = {
  source:string; targetCount:number; decoyCount:number;
  missingScore:number; missingPrecursor:number;
  lower:number; upper:number; bins:ScoreBin[];
};
export type WorkflowArtifact = {path:string;name:string;kind:'osw'|'oswpq'|'qpx'};

/** Convert each bin to counts or percent of its own population. */
export function scoreSeries(qc:ScoreQc, normalize:boolean):{x:number;target:number;decoy:number}[] {
  return qc.bins.map(b=>({
    x:b.x,
    target:normalize?100*b.target/Math.max(1,qc.targetCount):b.target,
    decoy:normalize?100*b.decoy/Math.max(1,qc.decoyCount):b.decoy,
  }));
}

/** Position of an *existing stored* score cutoff on the clipped histogram axis.
 * Null means unavailable or outside the displayed domain; never invent a value.
 */
export function scoreCutoffFraction(qc:ScoreQc,cutoff:number|null|undefined):number|null {
  return cutoff!==null&&cutoff!==undefined&&Number.isFinite(cutoff)&&qc.upper>qc.lower
    &&cutoff>=qc.lower&&cutoff<=qc.upper?(cutoff-qc.lower)/(qc.upper-qc.lower):null;
}

// All scientific confidence values are read from native OSW/OSWPQ; no FDR estimator lives here.
export type ScoredFeature = {
  featureId:string; precursorId:string; run:string; runId:string; peptide:string|null; charge:number|null;
  decoy:boolean; rank:number; score:number|null; qValue:number|null;
  rt:number|null; rtLeft:number|null; rtRight:number|null;
  imApex:number|null; imLeft:number|null; imRight:number|null;
  sequence?:string|null; protein?:string|null; intensity?:number|null; globalQ?:number|null;
};
export const SCORED_SORT_COLUMNS = ['run','feature_id','precursor_id','peptide','charge','decoy','score','q','global_q','intensity','rt','left','right'] as const;
export type ScoredSortColumn = typeof SCORED_SORT_COLUMNS[number];
export type ScoredSort = `${ScoredSortColumn}_${'asc'|'desc'}`;
/** 200-row native windows with 50-row scroll steps. Never bulk-fetch 129k rows. */
export function scoredWindowOffset(scrollTop:number,rowHeight=35):number {
  return Math.max(0,Math.floor(Math.max(0,scrollTop)/rowHeight/50)*50-50);
}
export type ScoredQuery = {
  path:string;offset:number;limit:number;search?:string;run?:string;peptide?:string;
  label?:'all'|'target'|'decoy';
  maxQ?:number;minQ?:number;minScore?:number;maxScore?:number;
  minCharge?:number;maxCharge?:number;minRt?:number;maxRt?:number;
  minLeft?:number;maxLeft?:number;minRight?:number;maxRight?:number;
  featureId?:string;precursorId?:string;sort?:ScoredSort;
};
export type ScoredPage = {total:number;rows:ScoredFeature[];offset:number;source:string};
export type LabelCounts = {peptides:number|null;peptidoforms:number|null;proteins:number|null};
export type ScoredFdr = {
  labelsAt1pct:LabelCounts;labelsAt5pct:LabelCounts;labelsAt10pct:LabelCounts;
  points:{qValue:number;accepted:number}[];countAt1pct:number;countAt5pct:number;
  countAt10pct:number;missingQ:number;duplicateRank1:number;runs:number;
  scoreCutoff1pct:number|null;cutoffExplanation:string;
};

/** Reuse Results and trace identity resolver; do not stringify an ID through Number. */
export const SCORED_TRACE_COLUMNS = [
  {kind:'run',label:'filename',sourceIndex:0},
  {kind:'peptide',label:'FullPeptideName',sourceIndex:1},
  {kind:'charge',label:'Charge',sourceIndex:2},
  {kind:'precursorId',label:'precursor_id',sourceIndex:3},
  {kind:'featureId',label:'feature_id',sourceIndex:4},
  {kind:'rt',label:'RT',sourceIndex:5},
  {kind:'rtLeft',label:'leftWidth',sourceIndex:6},
  {kind:'rtRight',label:'rightWidth',sourceIndex:7},
  {kind:'imApex',label:'EXP_IM',sourceIndex:8},
  {kind:'imLeft',label:'IM_leftWidth',sourceIndex:9},
  {kind:'imRight',label:'IM_rightWidth',sourceIndex:10},
];
export function scoredTraceCells(feature:ScoredFeature):string[] {
  const maybe=(v:number|null|undefined)=>v==null?'':String(v);
  return [feature.run,feature.peptide??'',maybe(feature.charge),feature.precursorId,
    feature.featureId,maybe(feature.rt),maybe(feature.rtLeft),maybe(feature.rtRight),
    maybe(feature.imApex),maybe(feature.imLeft),maybe(feature.imRight)];
}

/** Keep a hover annotation immediately beside its actual point, inside plot bounds. */
export function tooltipAtPoint(x:number,y:number,w:number,h:number,left:number,right:number,top:number,bottom:number):{x:number;y:number} {
  const tooltipX=x+w+12<=right?x+12:x-w-12>=left?x-w-12:Math.max(left,Math.min(right-w,x-w/2));
  const tooltipY=y-h-10>=top?y-h-10:y+10+h<=bottom?y+10:Math.max(top,Math.min(bottom-h,y-h/2));
  return {x:tooltipX,y:tooltipY};
}
