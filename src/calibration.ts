// Calibration reports written by OpenDIA for every run. `<run>.calibration.parquet` holds the fitted models plus the
// peptides they were fitted to (summarised by the native reader into `evidence`); older `<run>.calibration.json`
// reports hold the models only.

export type PairHistogram = {lower:number; upper:number; target:number[]; decoy:number[]};
export type CountHistogram = {lower:number; upper:number; counts:number[]; total:number};
export type CalibrationEvidence = {
  panelTargets:number; panelDecoys:number; presentTargets:number; presentDecoys:number;
  anchors:number; anchorsUsed:number;
  libraryRtRange:[number,number]|null; libraryImRange:[number,number]|null;
  anchor:{
    precursorId:string[]; sequence:(string|null)[]; charge:(number|null)[];
    libraryRt:number[]; runRt:number[]; residual:number[]; q:(number|null)[]; correlation:(number|null)[]; used:boolean[];
    /** Library and measured 1/K0 (null without mobility; missing in reports written before OpenDIA stored it). */
    libraryIm?:(number|null)[]; runIm?:(number|null)[];
  };
  rtResidual:PairHistogram|null;
  ms2Ppm:CountHistogram|null;
  /** Precursor (MS1) mass errors of the anchors; missing in reports from OpenDIA versions without MS1 calibration. */
  ms1Ppm?:CountHistogram|null;
  imResidual?:PairHistogram|null;
};
export type CalibrationReportFile = {run:string; file:string; report:unknown; error:string|null; evidence?:CalibrationEvidence|null};

export type RtCalibration = {
  library:number[]; run:number[];
  toleranceS:number|null; sigmaS:number|null; anchors:number|null; p95S:number|null; runSpanS:number|null;
  stage1:{library:number[]; run:number[]}|null;
};
export type Ms2Calibration = {
  offsetPpm:number; tolerancePpm:number|null; weights:number[]; sigmas:number[];
  backgroundShare:number; searchPpm:number; points:number|null;
};
/** The MS1 mass model has the same form as the fragment mass model. */
export type MassCalibration = Ms2Calibration;
export type ImCalibration = {intercept:number; slope:number; tolerance:number|null; points:number|null};
export type BoundaryCalibration = {distance:number[]; share:number[]; cap:number|null; peaks:number|null};
export type RunCalibration = {
  run:string; error:string|null;
  rt:RtCalibration|null; ms2:Ms2Calibration|null;
  /** Precursor (MS1) mass model; null when the report has none or MS1 was not calibrated. */
  ms1:MassCalibration|null;
  /** `false` when the run has no ion mobility; `im` is then null. */
  imAvailable:boolean; im:ImCalibration|null;
  boundary:BoundaryCalibration|null;
  /** Only for Parquet reports. */
  evidence:CalibrationEvidence|null;
  /** Report format version (1: models only; 2: with evidence). */
  version:number|null;
};

type Obj = Record<string,unknown>;
const obj = (v:unknown):Obj|null => v&&typeof v==='object'&&!Array.isArray(v)?v as Obj:null;
const num = (v:unknown):number|null => typeof v==='number'&&Number.isFinite(v)?v:null;
const nums = (v:unknown):number[] => Array.isArray(v)?v.filter((x):x is number=>typeof x==='number'&&Number.isFinite(x)):[];
function pairs(a:unknown,b:unknown):{x:number[];y:number[]}|null {
  const x=nums(a),y=nums(b);
  return x.length>=2&&x.length===y.length?{x,y}:null;
}

/** A mass error model (`ms2_mz` or `ms1_mz`): Gaussian signal parts plus a flat background over the search window. */
function massModel(raw:Obj|null,options:Obj|null):MassCalibration|null {
  const offset=num(raw?.offset_ppm);
  if(!raw||offset===null)return null;
  const background=Math.min(1,Math.max(0,num(raw.background_share)??0));
  let weights=nums(raw.signal_weights),sigmas=nums(raw.signal_sigmas_ppm);
  if(!weights.length||weights.length!==sigmas.length){
    const sigma=num(raw.sigma_ppm);
    weights=sigma?[1-background]:[];sigmas=sigma?[sigma]:[];
  }
  const tolerance=num(raw.tolerance_half_width_ppm);
  const search=num(options?.search_ppm)??Math.max(10,Math.ceil(2*(tolerance??5)));
  return {offsetPpm:offset,tolerancePpm:tolerance,weights,sigmas,backgroundShare:background,searchPpm:search,points:num(raw.points)};
}

/** Parse one report defensively: missing or odd parts become null instead of failing the whole run. */
export function parseCalibration(file:CalibrationReportFile):RunCalibration {
  const r=obj(file.report);
  const empty:RunCalibration={run:file.run,error:file.error??(r?null:'The report is empty.'),rt:null,ms2:null,ms1:null,imAvailable:false,im:null,boundary:null,evidence:file.evidence??null,version:null};
  if(!r)return empty;
  const options=obj(r.options);
  const rtRaw=obj(r.rt),stage1=obj(r.stage1),ms1Raw=obj(r.ms1_mz),imRaw=obj(r.im),pb=obj(r.peak_boundary);

  let rt:RtCalibration|null=null;
  const map=pairs(rtRaw?.knots_library_rt,rtRaw?.knots_run_rt_s);
  if(rtRaw&&map){
    const first=pairs(stage1?.map_knots_library_rt,stage1?.map_knots_run_rt_s);
    rt={library:map.x,run:map.y,toleranceS:num(rtRaw.tolerance_half_width_s),sigmaS:num(rtRaw.sigma_s),
      anchors:num(rtRaw.anchors_used),p95S:num(rtRaw.abs_residual_p95_s),runSpanS:num(rtRaw.run_span_s),
      stage1:first?{library:first.x,run:first.y}:null};
  }

  const ms2=massModel(obj(r.ms2_mz),options);
  const ms1=ms1Raw?.available===false?null:massModel(ms1Raw,options);

  const imAvailable=imRaw?.available===true;
  const intercept=num(imRaw?.intercept_vssc),slope=num(imRaw?.slope);
  const im=imAvailable&&intercept!==null&&slope!==null
    ?{intercept,slope,tolerance:num(imRaw!.tolerance_half_width_vssc),points:num(imRaw!.points)}:null;

  const curve=pairs(pb?.distance,pb?.signal_share);
  const boundary=pb&&curve?{distance:curve.x,share:curve.y,cap:num(pb.half_widths),peaks:num(pb.peaks)}:null;

  return {...empty,error:file.error,rt,ms2,ms1,imAvailable,im,boundary,version:num(r.version)};
}

const SQRT_2PI=Math.sqrt(2*Math.PI);
/**
 * Fragment mass error model: a Gaussian signal mixture around the offset plus a flat background over the
 * search window. Densities are per ppm. The tolerance is where signal falls below background.
 */
export function ms2Model(m:Ms2Calibration,steps=161):{x:number;signal:number;background:number}[] {
  const background=m.backgroundShare/(2*m.searchPpm);
  return Array.from({length:steps},(_,i)=>{
    const x=-m.searchPpm+2*m.searchPpm*i/(steps-1);
    const signal=m.weights.reduce((sum,w,j)=>{const z=(x-m.offsetPpm)/m.sigmas[j];return sum+w*Math.exp(-0.5*z*z)/(m.sigmas[j]*SQRT_2PI);},0);
    return {x,signal,background};
  });
}

/** Linear interpolation on a sorted knot list, clamped at the ends. */
export function interpolate(xs:number[],ys:number[],x:number):number {
  if(x<=xs[0])return ys[0];
  if(x>=xs[xs.length-1])return ys[ys.length-1];
  let lo=0,hi=xs.length-1;
  while(hi-lo>1){const mid=(lo+hi)>>1;if(xs[mid]<=x)lo=mid;else hi=mid;}
  const span=xs[hi]-xs[lo];
  return span?ys[lo]+(ys[hi]-ys[lo])*(x-xs[lo])/span:ys[lo];
}

/** Round tick values covering [min, max]. */
export function niceTicks(min:number,max:number,count=5):number[] {
  if(!Number.isFinite(min)||!Number.isFinite(max))return [];
  if(max<=min)return [min];
  const raw=(max-min)/Math.max(1,count-1);
  const power=10**Math.floor(Math.log10(raw));
  // Smallest round step that gives at most `count + 1` intervals, so axes are neither sparse nor crowded.
  const candidates=[0.1,0.2,0.25,0.5,1,2,2.5,5,10].map(f=>f*power);
  const step=candidates.filter(s=>(max-min)/s<=count+1).at(0)??10*power;
  const ticks:number[]=[];
  for(let v=Math.ceil(min/step-1e-9)*step;v<=max+step*1e-9;v+=step)ticks.push(Number(v.toPrecision(12)));
  return ticks;
}

/** Usual timsTOF 1/K0 range; the report has no library range, so the ion mobility plot uses this. */
export const IM_RANGE:[number,number]=[0.6,1.6];

export function rtUnit(rt:RtCalibration):{divisor:number;label:string} {
  const span=rt.runSpanS??(Math.max(...rt.run)-Math.min(...rt.run));
  return span>900?{divisor:60,label:'min'}:{divisor:1,label:'s'};
}

export function signed(v:number,digits:number):string {
  const text=v.toFixed(digits);
  return v>0&&Number(text)!==0?`+${text}`:text;
}

/**
 * Short labels that still tell runs apart: name parts shared by every run are dropped, e.g.
 * `2026_HeLa_A_rep_01` and `2026_HeLa_B_rep_02` become `A_01` and `B_02`. Falls back to the full names.
 */
export function distinctRunLabels(names:string[]):string[] {
  if(names.length<2)return names;
  const parts=names.map(n=>n.split(/[_\-. ]+/).filter(Boolean));
  let labels:string[];
  if(parts.every(p=>p.length===parts[0].length)){
    const keep=parts[0].map((_,i)=>parts.some(p=>p[i]!==parts[0][i]));
    labels=parts.map(p=>p.filter((_,i)=>keep[i]).join('_'));
  } else {
    let start=0,end=0;
    const shortest=Math.min(...parts.map(p=>p.length));
    while(start<shortest-1&&parts.every(p=>p[start]===parts[0][start]))start++;
    while(end<shortest-1-start&&parts.every(p=>p[p.length-1-end]===parts[0][parts[0].length-1-end]))end++;
    labels=parts.map(p=>p.slice(start,p.length-end).join('_'));
  }
  return labels.every(Boolean)&&new Set(labels).size===labels.length?labels:names;
}

/** Anchor peptides ordered by distance from the map, largest first (outliers first). */
export function anchorRows(e:CalibrationEvidence):{id:string;sequence:string|null;charge:number|null;libraryRt:number;runRt:number;residual:number;q:number|null;used:boolean}[] {
  const a=e.anchor;
  return a.precursorId.map((id,i)=>({id,sequence:a.sequence[i]??null,charge:a.charge[i]??null,libraryRt:a.libraryRt[i],runRt:a.runRt[i],
    residual:a.residual[i],q:a.q[i]??null,used:a.used[i]}))
    .sort((x,y)=>Math.abs(y.residual)-Math.abs(x.residual));
}

/** Histogram counts as a density per unit of x, so it can be drawn under a fitted density. */
export function densities(h:CountHistogram):{x0:number;x1:number;density:number}[] {
  const width=(h.upper-h.lower)/h.counts.length;
  return h.counts.map((c,i)=>({x0:h.lower+i*width,x1:h.lower+(i+1)*width,density:h.total?c/(h.total*width):0}));
}

/** Evenly thinned indices, at most @p max, so large point clouds stay quick to draw. */
export function thin(count:number,max:number):number[] {
  const step=Math.max(1,Math.ceil(count/max));
  const out:number[]=[];
  for(let i=0;i<count;i+=step)out.push(i);
  return out;
}

/** Anchors with both library and measured 1/K0, as [library, measured − library, used]. */
export function mobilityPoints(e:CalibrationEvidence|null):[number,number,boolean][] {
  const a=e?.anchor, lib=a?.libraryIm, run=a?.runIm;
  if(!a||!lib||!run)return [];
  const out:[number,number,boolean][]=[];
  lib.forEach((x,i)=>{const y=run[i];if(x!==null&&y!==null&&x>0&&y>0)out.push([x,y-x,a.used[i]]);});
  return out;
}
