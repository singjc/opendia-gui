/** Same-origin calls to the localhost worker's assistant endpoints. */
import {isWorkerOrigin} from './webAnalysis.ts';
import type {AgentEvent, AgentReply, AgentRequest, AssistantProvider} from './assistant.ts';

function checkOrigin(){
  if(!isWorkerOrigin(window.location.hostname,window.location.protocol))
    throw new Error('Open OpenDIA on this computer (http://127.0.0.1:8765/) to use the assistant.');
}

async function api(path:string, body?:object):Promise<Record<string,unknown>> {
  checkOrigin();
  const response=await fetch(`/api/local/assistant/${path}`,{
    method:body?'POST':'GET',
    headers:body?{'Content-Type':'application/json'}:{},
    body:body?JSON.stringify(body):undefined,credentials:'same-origin',cache:'no-store',
  });
  const reply=await response.json() as Record<string,unknown>&{error?:string};
  if(!response.ok)throw new Error(reply.error||`Assistant service HTTP ${response.status}`);
  return reply;
}

export async function browserOllamaModels():Promise<string[]>{
  return (await api('models')).models as string[];
}
export async function browserOllamaPull(model:string):Promise<void>{await api('pull',{model});}
export async function browserCloudModels(provider:AssistantProvider, apiKey:string):Promise<string[]>{
  return (await api('cloud-models',{provider,apiKey})).models as string[];
}
export async function browserMcpCommand():Promise<{command:string; folder:string}>{
  const reply=await api('mcp');
  return {command:String(reply.command||''), folder:String(reply.folder||'')};
}

/** Streams `{event}` lines, then resolves with the final `{ok,result|error}` line. */
export async function browserAgentChat(request:AgentRequest, onEvent:(event:AgentEvent)=>void, signal:AbortSignal):Promise<AgentReply>{
  checkOrigin();
  const response=await fetch('/api/local/assistant/chat',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({request}),
    credentials:'same-origin',cache:'no-store',signal,
  });
  if(!response.ok||!response.body){
    let message=`Assistant service HTTP ${response.status}`;
    try{message=((await response.json()) as {error?:string}).error||message;}catch{/* keep status */}
    throw new Error(message);
  }
  const reader=response.body.getReader();
  const decoder=new TextDecoder();
  let buffer='';
  for(;;){
    const {done,value}=await reader.read();
    buffer+=decoder.decode(value??new Uint8Array(),{stream:!done});
    let newline:number;
    while((newline=buffer.indexOf('\n'))>=0){
      const line=buffer.slice(0,newline).trim();
      buffer=buffer.slice(newline+1);
      if(!line)continue;
      const message=JSON.parse(line) as {event?:AgentEvent; ok?:boolean; result?:AgentReply; error?:string};
      if(message.event)onEvent(message.event);
      else if(message.ok===true&&message.result)return message.result;
      else if(message.ok===false)throw new Error(message.error||'The assistant failed.');
    }
    if(done)break;
  }
  throw new Error('The assistant stopped without an answer.');
}
