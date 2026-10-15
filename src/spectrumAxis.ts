/** Display-only intensity axis for the current measured m/z viewport. */
export function visibleSpectrumMax(peaks:[number,number][],x0:number,x1:number):number{
  let max=0;
  for(const [mz,intensity] of peaks){
    if(mz>=x0&&mz<=x1&&Number.isFinite(intensity)&&intensity>max)max=intensity;
  }
  return max>0?max*1.04:1;
}
