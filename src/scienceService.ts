import {invoke, isTauri} from '@tauri-apps/api/core';
import {workerFetch} from './workerLink.ts';

/** Same native Rust readers for desktop Tauri and authenticated localhost browser. */
export async function scienceInvoke<T>(command:string,args:Record<string,unknown>):Promise<T>{
  if(isTauri())return invoke<T>(command,args);
  const response=await workerFetch('/api/local/science',{
    method:'POST',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({command,args}),
  });
  const body=await response.json() as {ok?:boolean;result?:T;error?:string};
  if(!response.ok||!body.ok)throw new Error(body.error||`Native science HTTP ${response.status}`);
  return body.result as T;
}
