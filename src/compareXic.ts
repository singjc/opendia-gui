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
