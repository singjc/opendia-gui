import {invoke,isTauri} from '@tauri-apps/api/core';
import {workerFetch} from './workerLink.ts';

/** Results run name of a raw file: the file name without its extension. */
export const runNameOf=(path:string)=>(path.split(/[\\/]/).at(-1)||path).replace(/\.(mzml|d|raw|wiff|mzxml|sqmass)$/i,'');

/** Calls the raw data reader: the desktop app's Rust command, or the worker's `opendia-science --raw`.
 * Aborting the signal stops the worker reader. */
export async function rawCall<T>(command:string,args:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
  if(isTauri()){
    if(command==='runs')return {runs:(args.paths as string[]).map(runNameOf)} as T;
    const result=await invoke<T>('raw_call',{command,args});
    if(signal?.aborted)throw new DOMException('Cancelled','AbortError');
    return result;
  }
  const response=await workerFetch('/api/local/raw',{method:'POST',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify({command,args})});
  const body=await response.json().catch(()=>({})) as {ok?:boolean;result?:T;error?:string};
  if(!response.ok||!body.ok||body.result===undefined)throw new Error(body.error||`Raw data reader HTTP ${response.status}`);
  return body.result;
}
