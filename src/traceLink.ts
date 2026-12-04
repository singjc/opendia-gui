/** Exact, fail-closed mapping from a Results TSV row to saved OpenDIA traces. */
import type {ResultColumn} from './results.ts';
import type {ScoredPage,ScoredFeature} from './scoring.ts';

export type TraceArtifact = {path:string; name:string; kind:'xic'|'xim'|'xipm'};
export type TraceRequest = {run:string; precursorId:string|null; modifiedSequence:string|null; precursorCharge:number|null;featureId:string|null};

export function runKey(value:string):string {
  const name = value.trim().replaceAll('\\','/').split('/').pop()!.toLowerCase();
  return name.replace(/\.(mzml\.gz|d\.zip|mzxml|mzml|raw|d|sqmass)$/i,'');
}
export function traceRunKey(name:string):string {
  return runKey(name.replace(/\.(chrom\.xic|mobi\.xim|xic|xim|xipm)$/i,''));
}

function parsePrecursorId(value:string|undefined):string|null {
  if(!value||!/^(0|[1-9]\d*)$/.test(value.trim()))return null;
  const id=BigInt(value.trim());
  return id<=9223372036854775807n?value.trim():null;
}
function parseId(value:string|undefined):number|null {
  if (!value || !/^(0|[1-9]\d*)$/.test(value.trim())) return null;
  const numeric=Number(value);
  return Number.isSafeInteger(numeric)?numeric:null;
}
export function traceRequest(columns:ResultColumn[], cells:string[]):{request:TraceRequest|null;error:string} {
  const get=(kind:string)=>{
    const index=columns.findIndex(c=>c.kind===kind);
    return index<0?'':(cells[index]??'').trim();
  };
  const run=get('run');
  if (!run || run==='Unspecified run') return {request:null,error:'This result does not contain an exact source run identifier.'};
  const precursorId=parsePrecursorId(get('precursorId'));
  const peptideColumn=columns.find(c=>c.kind==='peptide');
  // "Sequence" can be unmodified: never equate it to MODIFIED_SEQUENCE.
  // OpenDIA's precursors table names the modified sequence `sequence`, next to `unmodified_sequence`.
  const sequenceIsModified=peptideColumn && (/^(FullPeptideName|modified_sequence|modified_peptide_sequence)$/i.test(peptideColumn.label) ||
    (/^sequence$/i.test(peptideColumn.label) && columns.some(c=>/^unmodified_sequence$/i.test(c.label))));
  const modifiedSequence=sequenceIsModified ? get('peptide') || null : null;
  const precursorCharge=parseId(get('charge'));
  // OpenDIA QPX feature IDs are signed 64-bit hashes and are often negative.
  const featureId=/^-?(0|[1-9]\d{0,18})$/.test(get('featureId')) ? get('featureId') : null;
  if (precursorId===null && (!modifiedSequence || precursorCharge===null)) {
    return {request:null,error:'Automatic matching requires PRECURSOR_ID or an explicitly modified peptide sequence with charge. Use manual viewing for this result.'};
  }
  return {request:{run,precursorId,modifiedSequence,precursorCharge,featureId},error:''};
}

export function traceFileForRun(artifacts:TraceArtifact[], run:string, kind:'xic'|'xim'|'xipm'):
  {file:TraceArtifact|null;error:string} {
  const sameKind=artifacts.filter(a=>a.kind===kind);
  // Filename correspondence is evidence, not sufficient identity validation;
  // the Rust Parquet reader additionally verifies SOURCE_FILE/RUN_ID and precursor.
  let candidates=sameKind.filter(a=>traceRunKey(a.name)===runKey(run));
  // Numeric RUN_ID lacks a filename: only consider a single candidate per type.
  if (candidates.length===0 && /^\d+$/.test(run.trim()) && sameKind.length===1) candidates=sameKind;
  if (candidates.length===1) return {file:candidates[0],error:''};
  if (candidates.length>1) return {file:null,error:`Multiple ${kind.toUpperCase()} files correspond to this run; cannot select automatically.`};
  return {file:null,error:`No exact ${kind.toUpperCase()} file matches this run in the selected analysis output.`};
}

/** Saved XIC filenames enumerate candidate runs; Rust verifies each file's row identities. */
export type ComparableXicRun = {key:string;run:string;file:TraceArtifact|null;error:string};
export function comparableXicRuns(artifacts:TraceArtifact[], selectedRun:string):ComparableXicRun[] {
  const groups=new Map<string,TraceArtifact[]>();
  // OpenDIA peak maps (.xipm) replace the former saved XICs; never mix both kinds for one comparison.
  const kind=artifacts.some(file=>file.kind==='xipm')?'xipm':'xic';
  for(const file of artifacts){
    if(file.kind!==kind)continue;
    const key=traceRunKey(file.name);
    if(!key)continue;
    groups.set(key,[...(groups.get(key)??[]),file]);
  }
  const sourceKey=runKey(selectedRun);
  return [...groups].sort(([a],[b])=>a===sourceKey?-1:b===sourceKey?1:a.localeCompare(b))
    .map(([key,candidates])=>({
      key,run:candidates[0].name.replace(/\.(?:chrom\.xic|xic|xipm)$/i,''),
      file:candidates.length===1?candidates[0]:null,
      error:candidates.length===1?'':'Ambiguous saved XIC files for this run; none selected.',
    }));
}

/** Feature boundaries belong to this exact selected run and feature, never a reconstructed trace peak. */
export type FeaturePeak = {left:number;right:number;apex:number|null};
export function selectedFeaturePeak(columns:ResultColumn[],cells:string[]):FeaturePeak|null {
  const lookup=(kind:string)=>{
    const index=columns.findIndex(c=>c.kind===kind);
    return index<0?'':(cells[index]??'').trim();
  };
  if(!/^-?[0-9]+$/.test(lookup('featureId'))||!lookup('run'))return null;
  const left=lookup('rtLeft'),right=lookup('rtRight'),apex=lookup('rt');
  if(!left||!right||!apex)return null;
  const [l,r,a]=[left,right,apex].map(Number);
  return Number.isFinite(l)&&Number.isFinite(r)&&Number.isFinite(a)&&l>=0&&l<r&&a>=l&&a<=r
    ?{left:l,right:r,apex:a}:null;
}

/** The OpenMS IM_leftWidth/IM_rightWidth values share the inverse-mobility axis
 * with saved XIM. Reject zero placeholders and unbounded/nonpositive values.
 * EXP_IM can be absent; never infer an apex from the mobilogram signal.
 */
export function selectedFeatureImPeak(columns:ResultColumn[],cells:string[]):FeaturePeak|null {
  const get=(kind:string)=>{const i=columns.findIndex(c=>c.kind===kind);return i<0?'':(cells[i]??'').trim();};
  if(!/^-?(0|[1-9]\d*)$/.test(get('featureId'))||!get('run'))return null;
  const left=get('imLeft'),right=get('imRight');
  if(!left||!right)return null;
  const l=Number(left),rr=Number(right);
  if(!Number.isFinite(l)||!Number.isFinite(rr)||l<=0||l>=rr)return null;
  const rawApex=get('imApex');
  const a=rawApex?Number(rawApex):NaN;
  return {left:l,right:rr,apex:Number.isFinite(a)&&a>=l&&a<=rr?a:null};
}

/** A scored peak belongs to one run and precursor; never choose the best-scoring
 * row when there are multiple distinct rank-1 features for the same run.
 * The native query must have filtered by the exact precursor ID first.
 */
export function comparisonScoredPeak(page:ScoredPage, run:string):
  {peak:FeaturePeak|null;featureId:string|null;reason:string} {
  if(page.total>page.rows.length)return {peak:null,featureId:null,reason:'Too many scored candidates for a complete unambiguous lookup.'};
  const candidates=page.rows.filter((row:ScoredFeature)=>row.rank===1&&runKey(row.run)===runKey(run));
  if(candidates.length===0)return {peak:null,featureId:null,reason:'No run-matched scored rank-1 feature.'};
  // Duplicate source rows or multiple features cannot silently select a peak.
  if(candidates.length!==1)return {peak:null,featureId:null,reason:'Ambiguous run-matched scored features.'};
  const row=candidates[0];
  const {rtLeft:left,rtRight:right,rt:apex}=row;
  if(left===null||right===null||!Number.isFinite(left)||!Number.isFinite(right)||left<0||left>=right||
     (apex!==null&&(!Number.isFinite(apex)||apex<left||apex>right)))
    return {peak:null,featureId:row.featureId,reason:'Scored RT boundaries unavailable or invalid.'};
  return {peak:{left,right,apex},featureId:row.featureId,reason:''};
}
