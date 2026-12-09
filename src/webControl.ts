import {workerFetch} from './workerLink.ts';
async function api<T>(path:string,body?:object):Promise<T>{
  const response=await workerFetch(path,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  const value=await response.json() as T & {error?:string};
  if(!response.ok)throw new Error(value.error||`Worker HTTP ${response.status}`);
  return value;
}
export async function browserHelp(detailed:boolean):Promise<string>{return (await api<{text:string}>(`/api/local/help?detailed=${detailed?'1':'0'}`)).text;}
export async function browserManifest(name:string,content:string):Promise<string[]>{return (await api<{files:string[]}>('/api/local/manifest',{name,content})).files;}
export async function browserOutputDirs():Promise<string[]>{return (await api<{directories:string[]}>('/api/local/output/dirs')).directories;}

/** size and modified (ms) are missing from older workers; link: the entry is a symbolic link. */
export type WorkerEntry={name:string;kind:'file'|'directory';path:string;size?:number|null;modified?:number;link?:boolean};
export type WorkerPlace={label:string;path:string};
export type WorkerListing={root:string;path:string;parent:string|null;entries:WorkerEntry[];
  home?:string;places?:WorkerPlace[];truncated?:boolean;total?:number;separator?:string};
export async function browserEntries(kind:'data'|'output',path='',hidden=false):Promise<WorkerListing>{
  return api<WorkerListing>(`/api/local/fs/entries?kind=${kind}&path=${encodeURIComponent(path)}${hidden?'&hidden=1':''}`);
}
export async function browserMakeFolder(parent:string,name:string):Promise<string>{
  return (await api<{path:string}>('/api/local/fs/mkdir',{parent,name})).path;
}
export async function browserSelectResults(path:string):Promise<{job:{id:string;outputDir:string}}>{
  return api<{job:{id:string;outputDir:string}}>('/api/local/results/select',{path});
}

/** Native OS picker is opened only by an explicit click inside the worker-served UI. */
export async function browserNativeDialog(kind:'raw'|'rawFolder'|'reference'|'output'):Promise<string[]>{
  return (await api<{paths:string[]}>('/api/local/dialog',{kind})).paths;
}
export type SavedInputsValidation={rawFiles:string[];reference:string;unavailable:{path:string;reason:string}[]};
export async function browserValidateSavedInputs(rawFiles:string[],reference:string):Promise<SavedInputsValidation>{
  return api<SavedInputsValidation>('/api/local/inputs/validate',{rawFiles,reference});
}
/** CPU and memory use of the worker's computer. Older workers do not have this endpoint (the call fails). */
export async function browserSystemUsage():Promise<unknown>{return api<unknown>('/api/local/system');}
/** System type and whether DO_NOT_TRACK or OPENDIA_TELEMETRY=0 is set where the worker runs. */
export async function browserTelemetryInfo():Promise<{os:string;arch:string;disabled:boolean}>{return api('/api/local/telemetry');}
export async function browserSendTelemetry(record:object):Promise<void>{await api('/api/local/telemetry',record);}
