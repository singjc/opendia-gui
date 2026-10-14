/** Same-origin local worker transport; never reach Ollama directly from a remote web page. */
import {isWorkerOrigin} from './webAnalysis.ts';

async function api(path:string, body?:object):Promise<unknown> {
  if(!isWorkerOrigin(window.location.hostname,window.location.protocol))
    throw new Error('Open the integrated localhost OpenDIA service to use local Ollama.');
  const response=await fetch(`/api/local/assistant/${path}`,{
    method:body?'POST':'GET',
    headers:body?{'Content-Type':'application/json'}:{},
    body:body?JSON.stringify(body):undefined,credentials:'same-origin',cache:'no-store',
  });
  const reply=await response.json() as {error?:string; models?:string[];answer?:string};
  if(!response.ok)throw new Error(reply.error||`Assistant service HTTP ${response.status}`);
  return reply;
}
export async function browserOllamaModels():Promise<string[]>{
  return ((await api('models')) as {models:string[]}).models;
}
export async function browserOllamaPull(model:string):Promise<void>{await api('pull',{model});}
export async function browserAssistantChat(request:object):Promise<string>{
  return ((await api('chat',{request})) as {answer:string}).answer;
}
