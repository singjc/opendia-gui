/** Browser-to-localhost worker calls: session token stays in React memory. */
export type LocalWorkerStatus = {connected:boolean; mode:string; engine:string; dataRoot:string; outputRoot:string};
/** Explain exactly why a localhost browser analysis cannot start. */
export function browserRunBlocker(state:{
  connected:boolean; uploading:boolean; rawFiles:string[];
  reference:string; previewError:string;
}):string|null {
  if(!state.connected) return 'Connect the local OpenDIA worker.';
  if(state.uploading) return 'Finish uploading the selected inputs.';
  if(!state.rawFiles.length) return 'Add at least one raw DIA file or Bruker .d dataset under Raw data.';
  if(!state.reference.trim()) return 'Select a FASTA database or spectral library under Proteome database or spectral library.';
  return state.previewError || null;
}

export type LocalJob = {id:string;status:'preparing'|'running'|'completed'|'failed'|'cancelled';outputDir:string;logs:string[];exitCode:number|null;resultAvailable:boolean};

/** Never send the bearer token to GitHub Pages, a remote website or a proxy host. */
export function isWorkerOrigin(hostname:string,protocol:string):boolean {
  return hostname==='127.0.0.1' && protocol==='http:';
}

async function request(token:string,path:string,body?:object):Promise<Response>{
  if(typeof window==='undefined'||!isWorkerOrigin(window.location.hostname,window.location.protocol))
    throw new Error('Local analysis requires opening the worker at http://127.0.0.1:<port>/; never enter a worker token on a public site.');
  const response=await fetch(path,{
    method:body?'POST':'GET',
    headers:{'X-OpenDIA-Session':token,...(body?{'Content-Type':'application/json'}:{})},
    body:body?JSON.stringify(body):undefined,
    cache:'no-store',credentials:'omit',
  });
  if(!response.ok){
    const message=await response.json().catch(()=>({error:`Worker HTTP ${response.status}`})) as {error?:string};
    throw new Error(message.error||`Worker HTTP ${response.status}`);
  }
  return response;
}
export async function connectWorker(token:string):Promise<LocalWorkerStatus>{
  if(!/^[0-9a-f]{48}$/.test(token))throw new Error('Paste the 48-character session token from the worker terminal.');
  return (await (await request(token,'/api/local/status')).json()) as LocalWorkerStatus;
}
export async function startWorkerJob(token:string,config:object):Promise<string>{
  const result=await (await request(token,'/api/local/job',{config})).json() as {id:string};
  return result.id;
}
export async function pollWorkerJob(token:string):Promise<LocalJob|null>{
  return ((await (await request(token,'/api/local/job')).json()) as {job:LocalJob|null}).job;
}
export async function cancelWorkerJob(token:string):Promise<void>{
  await request(token,'/api/local/job/cancel',{});
}
export async function fetchWorkerResults(token:string):Promise<Blob>{
  return (await request(token,'/api/local/job/results')).blob();
}

/** Stream selected browser files to the local worker; the browser cannot disclose local disk paths. */
export function uploadWorkerFile(token:string, file:File, kind:'raw'|'reference', onProgress?:(fraction:number)=>void):Promise<string> {
  return binaryUpload(token,`/api/local/upload?kind=${kind}&name=${encodeURIComponent(file.name)}`,file,onProgress).then(result=>result.path);
}

function binaryUpload(token:string,path:string,file:File,onProgress?:(fraction:number)=>void):Promise<{path:string}> {
  if(typeof window==='undefined'||!isWorkerOrigin(window.location.hostname,window.location.protocol))
    return Promise.reject(new Error('Uploads are only permitted in the localhost worker browser.'));
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    xhr.open('POST',path);
    xhr.setRequestHeader('X-OpenDIA-Session',token);
    xhr.setRequestHeader('Content-Type','application/octet-stream');
    xhr.upload.onprogress=e=>{if(e.lengthComputable)onProgress?.(e.loaded/e.total);};
    xhr.onerror=()=>reject(new Error(`Upload failed: ${file.name}`));
    xhr.onabort=()=>reject(new Error(`Upload cancelled: ${file.name}`));
    xhr.onload=()=>{
      let response:{path?:string;error?:string};
      try{response=JSON.parse(xhr.responseText) as typeof response;}catch{reject(new Error('Invalid worker upload response.'));return;}
      if(xhr.status<200||xhr.status>=300){reject(new Error(response.error||`Upload HTTP ${xhr.status}`));return;}
      resolve({path:response.path||''});
    };
    xhr.send(file);
  });
}

/** Restore a chosen Bruker .d directory on the worker without accessing browser filesystem paths. */
export async function uploadWorkerDirectory(token:string,files:File[],onProgress?:(fraction:number)=>void):Promise<string>{
  if(!files.length)throw new Error('Choose a non-empty Bruker .d directory.');
  const paths=files.map(file=>file.webkitRelativePath);
  const root=paths[0]?.split('/')[0];
  if(!root?.toLowerCase().endsWith('.d')||paths.some(path=>!path.startsWith(root+'/')))
    throw new Error('Choose one complete .d directory, not its parent directory.');
  const {id}=await (await request(token,'/api/local/directory/start',{name:root,expectedFiles:files.length})).json() as {id:string};
  const total=files.reduce((n,file)=>n+file.size,0);
  let completed=0;
  for(let i=0;i<files.length;i++){
    const file=files[i];
    const relativePath=paths[i].slice(root.length+1);
    await binaryUpload(token,`/api/local/directory/file?id=${encodeURIComponent(id)}&path=${encodeURIComponent(relativePath)}`,file,fraction=>onProgress?.((completed+file.size*fraction)/Math.max(1,total)));
    completed+=file.size;
    onProgress?.(completed/Math.max(1,total));
  }
  const finished=await (await request(token,'/api/local/directory/finish',{id})).json() as {path:string};
  return finished.path;
}
