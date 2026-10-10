/** Exact, fail-closed mapping from a Results TSV row to saved OpenDIA traces. */
import type {ResultColumn} from './results.ts';

export type TraceArtifact = {path:string; name:string; kind:'xic'|'xim'};
export type TraceRequest = {run:string; precursorId:number|null; modifiedSequence:string|null; precursorCharge:number|null;featureId:string|null};

export function runKey(value:string):string {
  const name = value.trim().replaceAll('\\','/').split('/').pop()!.toLowerCase();
  return name.replace(/\.(mzml\.gz|d\.zip|mzxml|mzml|raw|d|sqmass)$/i,'');
}
export function traceRunKey(name:string):string {
  return runKey(name.replace(/\.(chrom\.xic|mobi\.xim|xic|xim)$/i,''));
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
  const precursorId=parseId(get('precursorId'));
  const peptideColumn=columns.find(c=>c.kind==='peptide');
  // "Sequence" can be unmodified: never equate it to MODIFIED_SEQUENCE.
  const sequenceIsModified=peptideColumn && /^(FullPeptideName|modified_sequence|modified_peptide_sequence)$/i.test(peptideColumn.label);
  const modifiedSequence=sequenceIsModified ? get('peptide') || null : null;
  const precursorCharge=parseId(get('charge'));
  const featureId=/^(0|[1-9]\d*)$/.test(get('featureId')) ? get('featureId') : null;
  if (precursorId===null && (!modifiedSequence || precursorCharge===null)) {
    return {request:null,error:'Automatic matching requires PRECURSOR_ID or an explicitly modified peptide sequence with charge. Use manual viewing for this result.'};
  }
  return {request:{run,precursorId,modifiedSequence,precursorCharge,featureId},error:''};
}

export function traceFileForRun(artifacts:TraceArtifact[], run:string, kind:'xic'|'xim'):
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

/** Feature boundaries belong to this exact selected run and feature, never a reconstructed trace peak. */
export type FeaturePeak = {left:number;right:number;apex:number|null};
export function selectedFeaturePeak(columns:ResultColumn[],cells:string[]):FeaturePeak|null {
  const lookup=(kind:string)=>{
    const index=columns.findIndex(c=>c.kind===kind);
    return index<0?'':(cells[index]??'').trim();
  };
  if(!/^[0-9]+$/.test(lookup('featureId'))||!lookup('run'))return null;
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
  if(!/^(0|[1-9]\d*)$/.test(get('featureId'))||!get('run'))return null;
  const left=get('imLeft'),right=get('imRight');
  if(!left||!right)return null;
  const l=Number(left),rr=Number(right);
  if(!Number.isFinite(l)||!Number.isFinite(rr)||l<=0||l>=rr)return null;
  const rawApex=get('imApex');
  const a=rawApex?Number(rawApex):NaN;
  return {left:l,right:rr,apex:Number.isFinite(a)&&a>=l&&a<=rr?a:null};
}
