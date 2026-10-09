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
