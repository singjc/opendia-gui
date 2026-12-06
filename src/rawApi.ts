/** Calls to the worker's raw data reader (`opendia-science --raw`). Aborting the signal stops the reader. */
export async function rawCall<T>(command:string,args:Record<string,unknown>,signal?:AbortSignal):Promise<T>{
  const response=await fetch('/api/local/raw',{method:'POST',credentials:'same-origin',cache:'no-store',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify({command,args})});
  const body=await response.json().catch(()=>({})) as {ok?:boolean;result?:T;error?:string};
  if(!response.ok||!body.ok||body.result===undefined)throw new Error(body.error||`Raw data reader HTTP ${response.status}`);
  return body.result;
}
