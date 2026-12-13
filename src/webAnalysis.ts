/** Browser-to-localhost worker calls: the worker page's session cookie, or the key of the hosted web app's link. */
import {hostedWorker, workerFetch, workerTarget} from './workerLink.ts';
// Bump when the browser/worker upload contract changes; a stale worker must never
// appear "connected" while silently rejecting newer input formats.
export const LOCAL_WORKER_PROTOCOL = 34;
/** Progress of downloading OpenDIA from the latest release (worker side: scripts/engine-install.mjs). */
/** The prefilled prediction store installed with the engine (scripts/engine-install.mjs installPredictionStore). */
export type PredictionStoreResult = {state:'none'|'skipped'|'present'|'installed'|'failed'; root?:string|null; added?:number; parts?:string[]; message?:string};
/** The prediction store for one instrument: installed, or the bytes that adding it downloads. */
export type StoreInstrument = {id:string; label:string; installed:boolean; size:number};
/** A running or finished download of prediction store parts (worker, or desktop app). */
export type StoreInstallState = {state:'idle'|'working'|'done'|'failed'; phase?:string; part?:string; partIndex?:number; partCount?:number; received?:number; total?:number; message?:string; store?:PredictionStoreResult};
/** The prediction store of an OpenDIA: whether its engine names a prefilled store, where it is, and per instrument. */
export type PredictionStoreStatus = {available:boolean; root?:string; instruments?:StoreInstrument[]; install?:StoreInstallState};

/** The instruments of the prefilled store that these runs need: .d runs timsTOF, .raw runs QE (OpenDIA's choice for
 * instrument auto). An instrument set by hand is used as is; instruments the store has no MS2 for give nothing. */
export function storeInstrumentsFor(rawFiles:string[], fastaInstrument = 'auto'):string[] {
  if (fastaInstrument !== 'auto') return ['timsTOF', 'QE'].includes(fastaInstrument) ? [fastaInstrument] : [];
  const out = new Set<string>();
  for (const file of rawFiles) {
    const name = file.replace(/[\\/]+$/, '').toLowerCase();
    if (name.endsWith('.d') || name.endsWith('.d.zip')) out.add('timsTOF');
    else if (name.endsWith('.raw')) out.add('QE');
  }
  return [...out];
}
/** One line about a store download. */
export function storeInstallText(install:StoreInstallState|undefined):string {
  if (!install || install.state === 'idle') return '';
  if (install.state === 'failed') return `The prediction store could not be installed: ${install.message || 'unknown error'}`;
  if (install.state === 'done') return install.store?.state === 'present' ? 'The prediction store was already installed.' : 'The prediction store is installed: FASTA searches reuse its predictions.';
  const total = install.total || 0, received = install.received || 0;
  const part = install.partCount && install.partCount > 1 ? ` (part ${install.partIndex} of ${install.partCount})` : '';
  if (install.phase === 'store-unpacking') return `Adding the prediction store${part}…`;
  const amount = total ? ` ${Math.min(100, Math.floor(received / total * 100))}% (${megabytes(received)} of ${megabytes(total)})` : '';
  return `Downloading the prediction store${part}…${amount}`;
}
export type EngineInstallState = {state:'idle'|'working'|'done'|'failed'; phase?:'checking'|'downloading'|'unpacking'|'installing'|'store-downloading'|'store-unpacking'; part?:string; partIndex?:number; partCount?:number; received?:number; total?:number; version?:string; folder?:string; message?:string; store?:PredictionStoreResult};
export type WorkerUpdateState = {state:'idle'|'working'|'restarting'|'done'|'failed'; phase?:'checking'|'downloading'|'verifying'; received?:number; total?:number; version?:string|null; message?:string};
export type LocalWorkerStatus = {connected:boolean; mode:string; engine:string|null; engineInstalled?:boolean; engineVersion?:string|null; enginePlatform?:string|null; engineInstall?:EngineInstallState; predictionStore?:{available:boolean; installed?:boolean; instruments?:StoreInstrument[]; root?:string}; dataRoot:string; outputRoot:string; cpuCount?:number; hostname?:string; scienceAvailable?:boolean; crossRunIpfSettings?:boolean; protocolVersion:number; workerVersion?:string|null; updateCheck?:boolean; workerSelfUpdate?:boolean; workerUpdate?:WorkerUpdateState};
export type LatestEngine = {version:string; release:string; name:string; size:number; platform:string};

const megabytes = (bytes:number) => `${Math.round(bytes/1024/1024)} MB`;
/** What the install button offers, given the installed and the newest published version. */
export function engineOffer(info:Pick<LocalWorkerStatus,'engineInstalled'|'engineVersion'|'predictionStore'>, latest:LatestEngine|null):{label:string; enabled:boolean} {
  if (!info.engineInstalled) return {label: latest ? `Install OpenDIA ${latest.version}` : 'Install OpenDIA', enabled: true};
  // The prediction store of a current engine is managed in Scientific settings > Library prediction.
  if (latest && info.engineVersion === latest.version) return {label: 'OpenDIA is up to date', enabled: false};
  return {label: latest ? `Update to OpenDIA ${latest.version}` : 'Install the latest OpenDIA', enabled: true};
}
/** One line about an OpenDIA installation, for people who do not know what a release asset is. */
export function engineInstallText(install:EngineInstallState|undefined):string {
  if (!install || install.state === 'idle') return '';
  if (install.state === 'failed') return `OpenDIA could not be installed: ${install.message || 'unknown error'}`;
  const version = install.version ? ` ${install.version}` : '';
  if (install.state === 'done') {
    const store = install.store;
    const storeText = store?.state === 'installed' ? `Its prediction store is in ${store.root}: FASTA searches predict only peptides that are not in it.`
      : store?.state === 'failed' ? `But its prediction store could not be installed: ${store.message}` : '';
    return [`OpenDIA${version} is installed and ready.`, install.message, storeText].filter(Boolean).join(' ');
  }
  switch (install.phase) {
    case 'downloading': {
      const total = install.total || 0, received = install.received || 0;
      const amount = total ? ` ${Math.min(100, Math.floor(received / total * 100))}% (${megabytes(received)} of ${megabytes(total)})` : received ? ` ${megabytes(received)}` : '';
      return `Downloading OpenDIA${version}…${amount}`;
    }
    case 'unpacking': return 'Unpacking OpenDIA…';
    case 'store-downloading': {
      const total = install.total || 0, received = install.received || 0;
      const amount = total ? ` ${Math.min(100, Math.floor(received / total * 100))}% (${megabytes(received)} of ${megabytes(total)})` : '';
      const part = install.partCount && install.partCount > 1 ? `, part ${install.partIndex} of ${install.partCount}` : '';
      return `Downloading the prediction store (stored PeptDeep predictions${part})…${amount}`;
    }
    case 'store-unpacking': return 'Adding the prediction store…';
    case 'installing': return 'Adding OpenDIA to your PATH…';
    default: return 'Looking for the latest OpenDIA…';
  }
}

/** Suggested OpenDIA threads: leave two logical CPUs for the system, or 0 (all) when the count is unknown. */
export const suggestedThreads = (cpus: number | null | undefined): number =>
  cpus && Number.isFinite(cpus) && cpus > 0 ? Math.max(1, Math.floor(cpus) - 2) : 0;
export function checkWorkerProtocol(info:LocalWorkerStatus):LocalWorkerStatus {
  if (info.protocolVersion !== LOCAL_WORKER_PROTOCOL) {
    if (hostedWorker()) throw new Error(`This web app and the OpenDIA on your computer are different versions (${LOCAL_WORKER_PROTOCOL} and ${info.protocolVersion ?? 'older'}). Install the newest opendia-worker, or open the link http://127.0.0.1:… that it shows.`);
    throw new Error(`Incompatible local OpenDIA worker (expected protocol ${LOCAL_WORKER_PROTOCOL}, got ${info.protocolVersion ?? 'older version'}). Stop the worker running on port 8765, restart the integrated worker from this checkout, then refresh the page.`);
  }
  return info;
}
/** Explain exactly why a localhost browser analysis cannot start. */
export function browserRunBlocker(state:{
  connected:boolean; uploading:boolean; rawFiles:string[];
  reference:string; previewError:string; outputDir?:string; engineInstalled?:boolean;
}):string|null {
  if(!state.connected) return 'OpenDIA is not running on this computer.';
  if(state.engineInstalled===false) return 'Install OpenDIA first (button under Analysis settings).';
  if(state.uploading) return 'Wait for the files to finish copying.';
  if(!state.rawFiles.length) return 'Add at least one DIA run.';
  if(!state.reference.trim()) return 'Choose a protein database (FASTA) or spectral library.';
  if(state.outputDir?.includes('\0') || (state.outputDir?.length??0)>2048) return 'The results folder name is not valid.';
  return state.previewError || null;
}

export type LocalJob = {id:string;status:'preparing'|'running'|'completed'|'failed'|'cancelled';outputDir:string;logs:string[];logCount:number;exitCode:number|null;resultAvailable:boolean;
  /** Submit and end time (ms since 1970). Older workers do not send them. */
  startedAt?:number|null;finishedAt?:number|null};

/** Never send the bearer token to GitHub Pages, a remote website or a proxy host. */
export function isWorkerOrigin(hostname:string,protocol:string):boolean {
  return hostname==='127.0.0.1' && protocol==='http:';
}

async function request(token:string,path:string,body?:object):Promise<Response>{
  const response=await workerFetch(path,{
    method:body?'POST':'GET',
    headers:{...(token?{'X-OpenDIA-Session':token}:{}),...(body?{'Content-Type':'application/json'}:{})},
    body:body?JSON.stringify(body):undefined,
  });
  if(!response.ok){
    const message=await response.json().catch(()=>({error:`Worker HTTP ${response.status}`})) as {error?:string};
    throw new Error(message.error||`Worker HTTP ${response.status}`);
  }
  if(!response.headers.get('content-type')?.includes('application/json') && path==='/api/local/status')
    throw new Error('This is the frontend-only Vite preview. Start the integrated local worker and open its URL instead.');
  return response;
}
export async function connectWorker(token=''):Promise<LocalWorkerStatus>{
  if(token && !/^[0-9a-f]{48}$/.test(token))throw new Error('Invalid local worker session.');
  return checkWorkerProtocol((await (await request(token,'/api/local/status')).json()) as LocalWorkerStatus);
}
/** The newest OpenDIA engine published for this computer. */
export async function latestEngineRelease():Promise<LatestEngine>{
  return (await (await request('','/api/local/engine/latest')).json()) as LatestEngine;
}
/** Starts downloading and installing it; follow `engineInstall` in the worker status. */
/** Asks the worker to install the newest opendia-worker in place of itself and restart (same port and key). */
export async function updateLocalWorker():Promise<void>{
  await request('','/api/local/worker/update',{});
}
export function workerUpdateText(update:WorkerUpdateState|undefined):string {
  if (!update || update.state === 'idle') return '';
  if (update.state === 'failed') return `opendia-worker could not be updated: ${update.message || 'unknown error'}`;
  if (update.state === 'done') return update.message || '';
  if (update.state === 'restarting') return `Restarting OpenDIA with opendia-worker${update.version ? ` ${update.version}` : ''}…`;
  const version = update.version ? ` ${update.version}` : '';
  if (update.phase === 'downloading') {
    const total = update.total || 0, received = update.received || 0;
    return `Downloading opendia-worker${version}…${total ? ` ${Math.min(100, Math.floor(received / total * 100))}% (${megabytes(received)} of ${megabytes(total)})` : ''}`;
  }
  return update.phase === 'verifying' ? `Checking opendia-worker${version}…` : 'Looking for the newest opendia-worker…';
}
export async function installLatestEngine(instruments?:string[]):Promise<void>{
  await request('','/api/local/engine/install',instruments?{instruments}:{});
}
export async function startWorkerJob(token:string,config:object):Promise<string>{
  const result=await (await request(token,'/api/local/job',{config})).json() as {id:string};
  return result.id;
}
export async function pollWorkerJob(token:string):Promise<LocalJob|null>{
  return ((await (await request(token,'/api/local/job')).json()) as {job:LocalJob|null}).job;
}
export type PersistedWorkerJob = {id:string;status:string;createdAt:string;outputDir:string;exitCode:number|null;resultAvailable:boolean};
export async function listWorkerHistory(token=''):Promise<PersistedWorkerJob[]>{
  return ((await (await request(token,'/api/local/history')).json()) as {jobs:PersistedWorkerJob[]}).jobs;
}
export async function forgetWorkerHistory(id:string):Promise<void>{
  await request('','/api/local/history/forget',{id});
}
/** Irreversible, separately confirmed deletion; never used by Remove from History. */
export async function deleteWorkerHistoryFiles(id:string,confirmation:'DELETE'):Promise<void>{
  await request('','/api/local/history/delete-files',{id,confirmation});
}
export async function readWorkerHistoryLog(id:string):Promise<string>{
  return ((await (await request('',`/api/local/history/log?id=${encodeURIComponent(id)}`)).json()) as {text:string}).text;
}
export async function cancelWorkerJob(token:string):Promise<void>{
  await request(token,'/api/local/job/cancel',{});
}
export async function fetchWorkerResults(token:string):Promise<Blob>{
  return (await request(token,'/api/local/job/results')).blob();
}

/** Read only recognised TSVs in the latest completed worker job. This is not OSW scoring. */
export type WorkerTsvArtifact = {name:string;kind:'results'|'protein'|'peptide';path:string;bytes:number};
export async function listWorkerTsvArtifacts(token:string):Promise<WorkerTsvArtifact[]> {
  return (await (await request(token,'/api/local/job/artifacts')).json() as {artifacts:WorkerTsvArtifact[]}).artifacts;
}
// Indexed Results TSV API: source-wide summaries + bounded database queries.
// Never download the original multi-GB TSV or retain all feature rows in React.
import type {ResultData,ResultRow,ResultSort,ColumnFilters} from './results.ts';
export async function indexWorkerResults(token:string,name:string):Promise<ResultData> {
  const result=await (await request(token,`/api/local/results/index?name=${encodeURIComponent(name)}`)).json() as {summary:ResultData};
  return result.summary;
}
export type WorkerResultsPage = {count:number;offset:number;rows:ResultRow[]};
export async function pageWorkerResults(token:string,name:string,query:{offset:number;limit:number;query:string;run:string;maxQ:number|null;sort:ResultSort;columnFilters:ColumnFilters}):Promise<WorkerResultsPage>{
  return await (await request(token,'/api/local/results/page',{name,...query})).json() as WorkerResultsPage;
}
export async function readWorkerTsvArtifact(token:string,name:string):Promise<Blob> {
  return (await request(token,`/api/local/job/artifact?name=${encodeURIComponent(name)}`)).blob();
}

/** Stream selected browser files to the local worker; the browser cannot disclose local disk paths. */
export function uploadWorkerFile(token:string, file:File, kind:'raw'|'reference', onProgress?:(fraction:number)=>void):Promise<string> {
  return binaryUpload(token,`/api/local/upload?kind=${kind}&name=${encodeURIComponent(file.name)}`,file,onProgress).then(result=>result.path);
}

function binaryUpload(token:string,path:string,file:File,onProgress?:(fraction:number)=>void):Promise<{path:string}> {
  let target:ReturnType<typeof workerTarget>;
  try{target=workerTarget(path);}catch(error){return Promise.reject(error);}
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    xhr.open('POST',target.url);
    if(token) xhr.setRequestHeader('X-OpenDIA-Session',token);
    for(const [name,value] of Object.entries(target.headers))xhr.setRequestHeader(name,value);
    xhr.withCredentials=target.credentials==='same-origin'; // The worker page's HttpOnly cookie; the hosted app sends the key.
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

/** A native directory picker returns file handles, not webkitRelativePath strings. */
export type BrukerMember = {file:File; relativePath:string};
type PickerEntry = {name:string; kind:'file'|'directory'; getFile?:()=>Promise<File>; values?:()=>AsyncIterable<PickerEntry>};

/** Recursively enumerate a selected .d folder while bounding the number of files. */
export async function collectBrukerDirectory(root:PickerEntry):Promise<BrukerMember[]> {
  if (root.kind !== 'directory' || !root.name.toLowerCase().endsWith('.d'))
    throw new Error('Select the Bruker .d folder itself.');
  const members:BrukerMember[]=[];
  async function visit(directory:PickerEntry,prefix:string):Promise<void> {
    if(!directory.values)throw new Error('The browser could not read the selected directory.');
    for await(const entry of directory.values()){
      if(!entry.name || entry.name==='.' || entry.name==='..' || /[\/\\]/.test(entry.name))
        throw new Error('Invalid file name in selected Bruker directory.');
      const relativePath=`${prefix}${entry.name}`;
      if(entry.kind==='directory') await visit(entry,`${relativePath}/`);
      else {
        if(!entry.getFile)throw new Error('The browser could not read a file in the directory.');
        const file=await entry.getFile();
        if(file.size>32*1024**3)throw new Error(`Bruker member exceeds 32 GiB: ${relativePath}`);
        members.push({file,relativePath:`${root.name}/${relativePath}`});
        if(members.length>10000)throw new Error('The selected .d directory exceeds 10,000 files.');
      }
    }
  }
  await visit(root,'');
  if(!members.length)throw new Error('The selected Bruker .d directory contains no files.');
  return members;
}

/** Directory drag/drop fallback for Firefox's native folder-selection dialogs. */
type DropEntry = {
  name:string; isDirectory:boolean; isFile:boolean;
  file?:(done:(file:File)=>void,fail:(error:Error)=>void)=>void;
  createReader?:()=>{readEntries:(done:(entries:DropEntry[])=>void,fail:(error:Error)=>void)=>void};
};
export async function collectDroppedBrukerDirectory(root:DropEntry):Promise<BrukerMember[]> {
  function adapt(entry:DropEntry):PickerEntry {
    if(entry.isDirectory) return {name:entry.name,kind:'directory',async *values(){
      if(!entry.createReader)throw new Error('Directory drag-and-drop is not supported by this browser.');
      const reader=entry.createReader();
      while(true){
        const batch=await new Promise<DropEntry[]>((resolve,reject)=>reader.readEntries(resolve,reject));
        if(!batch.length)break;
        for(const member of batch)yield adapt(member);
      }
    }};
    return {name:entry.name,kind:'file',getFile:()=>new Promise<File>((resolve,reject)=>{
      if(!entry.file)reject(new Error('File drag-and-drop is not supported by this browser.'));
      else entry.file(resolve,reject);
    })};
  }
  return collectBrukerDirectory(adapt(root));
}

/** Restore a chosen Bruker .d directory on the worker without browser disk paths. */
export async function uploadWorkerDirectory(token:string,input:(File|BrukerMember)[],onProgress?:(fraction:number)=>void):Promise<string>{
  if(!input.length)throw new Error('Choose a non-empty Bruker .d directory.');
  const members=input.map(item=>('file' in item?item:{file:item,relativePath:item.webkitRelativePath}));
  const paths=members.map(item=>item.relativePath);
  const root=paths[0]?.split('/')[0];
  if(!root?.toLowerCase().endsWith('.d')||paths.some(path=>!path.startsWith(root+'/')))
    throw new Error('Choose one complete .d directory, not its parent directory.');
  const {id}=await (await request(token,'/api/local/directory/start',{name:root,expectedFiles:members.length})).json() as {id:string};
  const total=members.reduce((n,item)=>n+item.file.size,0);
  let completed=0;
  for(const {file,relativePath} of members){
    const path=relativePath.slice(root.length+1);
    await binaryUpload(token,`/api/local/directory/file?id=${encodeURIComponent(id)}&path=${encodeURIComponent(path)}`,file,fraction=>onProgress?.((completed+file.size*fraction)/Math.max(1,total)));
    completed+=file.size;
    onProgress?.(completed/Math.max(1,total));
  }
  const finished=await (await request(token,'/api/local/directory/finish',{id})).json() as {path:string};
  return finished.path;
}

/** The prediction store of the worker's OpenDIA, with a running download (scripts/web-analysis-server.mjs). Null when
 * the worker is older than this view. */
export async function workerPredictionStore():Promise<PredictionStoreStatus|null>{
  try { return await (await request('','/api/local/prediction-store')).json() as PredictionStoreStatus; }
  catch (error) { if (/HTTP 404|Not found/i.test((error as Error).message)) return null; throw error; }
}
/** Starts adding the store parts of these instruments; follow `install` in workerPredictionStore(). */
export async function installWorkerPredictionStore(instruments:string[]):Promise<void>{
  await request('','/api/local/prediction-store/install',{instruments});
}
