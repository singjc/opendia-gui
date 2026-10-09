/** Pure display helpers; coordinates and intensities remain authoritative native-reader values. */
export type TraceSamples={x:number[];y:number[]};
export type AxisRange={min:number;max:number};

export function inspectNearest(trace:TraceSamples,x:number){
  if(!trace.x.length||trace.x.length!==trace.y.length)return null;
  let lo=0,hi=trace.x.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(trace.x[mid]<x)lo=mid+1;else hi=mid;}
  const index=lo===0?0:lo>=trace.x.length?trace.x.length-1:
    Math.abs(trace.x[lo]-x)<Math.abs(trace.x[lo-1]-x)?lo:lo-1;
  return {index,x:trace.x[index],y:trace.y[index]};
}
/** All navigation remains bounded by the original sampled trace extent. */
export function restrictView(next:AxisRange,full:AxisRange):AxisRange {
  const total=Math.max(1e-12,full.max-full.min);
  const minLength=Math.max(total*1e-5,1e-12);
  const length=Math.max(minLength,Math.min(total,next.max-next.min));
  const min=Math.max(full.min,Math.min(full.max-length,next.min));
  return {min,max:min+length};
}

/** Locate the nearest actual measurement in 2D screen coordinates, within tolerance. */
export function nearestScreenPoint(traces:TraceSamples[],x:number,screenX:number,screenY:number,
  project:(x:number,y:number)=>[number,number],tolerance=28){
  let best:{traceIndex:number;index:number;x:number;y:number;distance:number}|null=null;
  for(let t=0;t<traces.length;t++){
    const trace=traces[t];const nearest=inspectNearest(trace,x);
    if(!nearest)continue;
    for(const i of [nearest.index-1,nearest.index,nearest.index+1]){
      if(i<0||i>=trace.x.length)continue;
      const [px,py]=project(trace.x[i],trace.y[i]);
      const distance=Math.hypot(px-screenX,py-screenY);
      if(!best||distance<best.distance)best={traceIndex:t,index:i,x:trace.x[i],y:trace.y[i],distance};
    }
  }
  return best&&best.distance<=tolerance?best:null;
}
