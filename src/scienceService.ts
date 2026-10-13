import {invoke, isTauri} from '@tauri-apps/api/core';

/** Same native Rust readers for desktop Tauri and authenticated localhost browser. */
export async function scienceInvoke<T>(command:string,args:Record<string,unknown>):Promise<T>{
  if(isTauri())return invoke<T>(command,args);
  if(typeof window==='undefined'||window.location.protocol!=='http:'||window.location.hostname!=='127.0.0.1')
    throw new Error('Native science access requires the local OpenDIA worker.');
  const response=await fetch('/api/local/science',{
    method:'POST',credentials:'same-origin',cache:'no-store',
    headers:{'Content-Type':'application/json'},body:JSON.stringify({command,args}),
  });
  const body=await response.json() as {ok?:boolean;result?:T;error?:string};
  if(!response.ok||!body.ok)throw new Error(body.error||`Native science HTTP ${response.status}`);
  return body.result as T;
}
