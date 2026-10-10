export type ScoreBin = {x:number; target:number; decoy:number};
export type ScoreQc = {
  source:string; targetCount:number; decoyCount:number;
  missingScore:number; missingPrecursor:number;
  lower:number; upper:number; bins:ScoreBin[];
};
export type WorkflowArtifact = {path:string;name:string;kind:'osw'|'oswpq'};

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
};
export type ScoredQuery = {
  path:string;offset:number;limit:number;search?:string;run?:string;label?:'all'|'target'|'decoy';
  maxQ?:number;minScore?:number;maxScore?:number;featureId?:string;precursorId?:string;
  sort?:'q_asc'|'q_desc'|'score_asc'|'score_desc'|'feature_id';
};
export type ScoredPage = {total:number;rows:ScoredFeature[];offset:number;source:string};
export type ScoredFdr = {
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
];
export function scoredTraceCells(feature:ScoredFeature):string[] {
  const maybe=(v:number|null)=>v===null?'':String(v);
  return [feature.run,feature.peptide??'',maybe(feature.charge),feature.precursorId,
    feature.featureId,maybe(feature.rt),maybe(feature.rtLeft),maybe(feature.rtRight)];
}
