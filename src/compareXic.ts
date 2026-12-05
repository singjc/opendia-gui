/** Display-only XIC comparison transformations. Never change stored trace arrays. */
import type {TraceResponse} from './TracePlot.tsx';
import {ionLabel} from './TracePlot.tsx';

export function relativeXic(result:TraceResponse):TraceResponse {
  const max=Math.max(0,...result.traces.map(trace=>trace.y.reduce((m,y)=>Number.isFinite(y)?Math.max(m,y):m,0)));
  return {...result,traces:result.traces.map(trace=>({...trace,y:trace.y.map(y=>max>0?100*y/max:0)}))};
}

/** A run may have more than one saved row for the same ion annotation: retain all. */
export function overlayXic(runs:{run:string;result:TraceResponse}[],ion:string,relative:boolean):TraceResponse {
  const traces=runs.flatMap(({run,result})=>{
    const selected=result.traces.filter(trace=>ionLabel(trace.label)===ion);
    const source=relative?relativeXic({...result,traces:selected}).traces:selected;
    return source.map(trace=>({...trace,label:run}));
  });
  return {kind:'xic',traces,matchedRows:traces.length,skippedRows:0};
}

/**
 * One label per fragment across runs. Peak maps without fragment annotations label a fragment by its target m/z,
 * which carries each run's mass calibration (e.g. 523.2712 in one run, 523.2738 in the next), so the same fragment
 * would get a different legend entry per run. The library transition ID is the same in every run: every trace of a
 * transition takes the label it has in the first run (the order of @p results).
 */
export function alignFragmentLabels(results:TraceResponse[]):TraceResponse[] {
  const labels=new Map<string,string>();
  for(const result of results)for(const trace of result.traces){
    const key=trace.transitionId===null?null:`${trace.precursorId??''}|${trace.transitionId}`;
    if(key!==null&&!labels.has(key))labels.set(key,trace.label);
  }
  return results.map(result=>({...result,traces:result.traces.map(trace=>{
    const label=trace.transitionId===null?undefined:labels.get(`${trace.precursorId??''}|${trace.transitionId}`);
    return label&&label!==trace.label?{...trace,label}:trace;
  })}));
}
