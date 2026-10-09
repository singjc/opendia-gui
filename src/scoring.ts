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
