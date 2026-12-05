import type { AnalysisConfig } from './command.ts';

/** `openai` is any OpenAI-compatible chat API (OpenAI by default). */
export type AssistantProvider = 'ollama' | 'openai' | 'anthropic';
export type AnswerLength = 'short' | 'normal' | 'long';
export type MemoryUse = {used:number; limit:number};
export type AssistantMessage = {
  role:'user'|'assistant'; content:string;
  /** What the assistant looked at, in plain language. */
  steps?:string[]; sources?:string[]; notices?:string[];
};
export type AgentEvent =
  | {kind:'status'; text:string}
  | {kind:'tool'; label:string}
  | {kind:'token'; text:string}
  | {kind:'discard'}
  | {kind:'memory'; used:number; limit:number};
export type AgentReply = {answer:string; steps:string[]; sources:string[]; notices:string[]; memory:MemoryUse|null};
export type AgentRequest = {
  provider:AssistantProvider; model:string; endpoint:string|null; apiKey:string|null;
  messages:{role:'user'|'assistant'; content:string}[];
  readAnalysis:boolean; onlineLookups:boolean; answerLength:AnswerLength; memory:number|null;
  analysisDir:string|null; sessionLog:string[]; draftSettings:string;
};

export const PROVIDERS:Record<AssistantProvider,{label:string; name:string; cloud:boolean; keyUrl:string; keyHint:string}> = {
  ollama:{label:'This computer', name:'Ollama', cloud:false, keyUrl:'', keyHint:''},
  openai:{label:'OpenAI', name:'OpenAI', cloud:true, keyUrl:'https://platform.openai.com/api-keys', keyHint:'sk-…'},
  anthropic:{label:'Claude', name:'Claude', cloud:true, keyUrl:'https://console.anthropic.com/settings/keys', keyHint:'sk-ant-…'},
};

/** Local models that handle tools well, smallest first. */
export const RECOMMENDED_OLLAMA = [
  {name:'qwen3:4b', size:'2.5 GB', note:'Fast, works on most computers'},
  {name:'qwen3:8b', size:'5.2 GB', note:'Better answers, needs 8 GB of free memory'},
  {name:'llama3.1:8b', size:'4.9 GB', note:'Good alternative'},
];

export const MEMORY_CHOICES:{value:number|null; label:string}[] = [
  {value:null, label:'Automatic (8k)'},
  {value:16384, label:'Large (16k)'},
  {value:32768, label:'Very large (32k)'},
];

export type AssistantPrefs = {
  provider:AssistantProvider;
  models:Partial<Record<AssistantProvider,string>>;
  endpoint:string;
  answerLength:AnswerLength;
  memory:number|null;
  /** Reading the analysis is on by default for local models and off for cloud models. */
  readAnalysis:{local:boolean; cloud:boolean};
  onlineLookups:boolean;
};
export const PREFS_KEY = 'opendia-assistant-v2';
export const DEFAULT_PREFS:AssistantPrefs = {
  provider:'ollama', models:{}, endpoint:'', answerLength:'normal', memory:null,
  readAnalysis:{local:true, cloud:false}, onlineLookups:true,
};

/** Saved preferences, with anything invalid replaced by the default. API keys are never saved. */
export function loadPrefs(raw:string|null):AssistantPrefs {
  let value:Partial<AssistantPrefs>={};
  try{value=JSON.parse(raw||'{}')??{};}catch{/* use defaults */}
  const provider=value.provider&&value.provider in PROVIDERS?value.provider:DEFAULT_PREFS.provider;
  const models:AssistantPrefs['models']={};
  for(const key of Object.keys(PROVIDERS) as AssistantProvider[]){
    const m=value.models?.[key];
    if(typeof m==='string'&&m.length<=120)models[key]=m;
  }
  return {
    provider, models,
    endpoint:typeof value.endpoint==='string'&&value.endpoint.length<=512?value.endpoint:'',
    answerLength:['short','normal','long'].includes(value.answerLength as string)?value.answerLength as AnswerLength:'normal',
    memory:MEMORY_CHOICES.some(c=>c.value===value.memory)?value.memory??null:null,
    readAnalysis:{local:value.readAnalysis?.local!==false, cloud:value.readAnalysis?.cloud===true},
    onlineLookups:value.onlineLookups!==false,
  };
}

/** The settings currently on screen, in plain words, for questions asked before an analysis ran. */
export function draftSettingsText(config:AnalysisConfig):string {
  const reference=config.reference?(/\.(fasta|fas|fa|faa)$/i.test(config.reference)?'protein database (FASTA); OpenDIA predicts the library':'spectral library'):'not chosen yet';
  return [
    `Input runs selected: ${config.rawFiles.length}`,
    `Reference: ${reference}`,
    `Threads: ${config.threads ?? 'OpenDIA default'}`,
    `Report q-value cutoffs: precursor ${config.reportQ ?? 0.01}, peptide ${config.peptideQ ?? 0.01}, protein ${config.proteinQ ?? 0.01}`,
    `FDR context: ${config.inferenceContext}`,
    `Result tables: ${config.outputFormat}`,
    `Peak maps saved: ${config.peakmapsOut ? 'yes' : 'no'}; retention time refinement: ${config.noRtRefine ? 'off' : 'on'}`,
  ].join('\n');
}

/** Conversation sent with a question: the newest 24 messages, starting with a question. */
export function requestMessages(messages:AssistantMessage[]):{role:'user'|'assistant'; content:string}[] {
  const recent=messages.slice(-24).map(m=>({role:m.role, content:m.content.slice(0,8000)}));
  while(recent.length&&recent[0].role!=='user')recent.shift();
  return recent;
}

export function validateQuestion(text:string):string|null {
  const trimmed=text.trim();
  if(!trimmed)return 'Type a question first.';
  if(trimmed.length>8000)return 'Questions can be at most 8,000 characters.';
  return null;
}

/** The provider's suggested default from its model list. */
export function pickCloudModel(provider:AssistantProvider, ids:string[], previous?:string):string {
  if(previous&&ids.includes(previous))return previous;
  const prefer=provider==='anthropic'?['sonnet','haiku']:['mini','gpt-'];
  for(const word of prefer){
    const hit=ids.find(id=>id.includes(word));
    if(hit)return hit;
  }
  return ids[0]??previous??'';
}

export function memoryText(m:MemoryUse):string {
  const k=(n:number)=>n>=1000?`${(n/1000).toFixed(n>=10000?0:1)}k`:String(n);
  return `${k(m.used)} of ${k(m.limit)}`;
}

export function memoryLevel(m:MemoryUse):'ok'|'high'|'full' {
  const share=m.used/Math.max(1,m.limit);
  return share>=0.92?'full':share>=0.75?'high':'ok';
}

export function suggestions(hasAnalysis:boolean):string[] {
  return hasAnalysis
    ? ['Summarize my analysis','How many proteins were identified in each run?','Were there any warnings or errors?','Which settings controlled the FDR?']
    : ['How does OpenDIA find peptides?','What does a q-value mean?','Which settings should I check before running?','What files does an analysis produce?'];
}

/** Live state of an answer being written. */
export type LiveAnswer = {status:string; steps:string[]; text:string; memory:MemoryUse|null};
export const EMPTY_LIVE:LiveAnswer = {status:'', steps:[], text:'', memory:null};

export function applyEvent(live:LiveAnswer, event:AgentEvent):LiveAnswer {
  switch(event.kind){
    case 'status': return {...live, status:event.text};
    case 'tool': return {...live, status:`${event.label}…`, steps:[...live.steps, event.label]};
    case 'token': return {...live, text:live.text+event.text};
    case 'discard': return {...live, text:''};
    case 'memory': return {...live, memory:{used:event.used, limit:event.limit}};
    default: return live;
  }
}

/** Claude Desktop style MCP configuration for the read-only OpenDIA tools. */
export function mcpConfig(command:string, folder:string):string {
  const args=['--mcp',...(folder?['--dir',folder]:[])];
  return JSON.stringify({mcpServers:{opendia:{command, args}}}, null, 2);
}

export function parentFolder(path:string):string {
  const trimmed=path.replace(/[\\/]+$/,'');
  const cut=Math.max(trimmed.lastIndexOf('/'),trimmed.lastIndexOf('\\'));
  return cut>0?trimmed.slice(0,cut):trimmed;
}

export function folderName(path:string):string {
  const trimmed=path.replace(/[\\/]+$/,'');
  return trimmed.slice(Math.max(trimmed.lastIndexOf('/'),trimmed.lastIndexOf('\\'))+1);
}
