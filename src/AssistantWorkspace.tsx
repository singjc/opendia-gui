import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { ArrowUp, Bot, Check, ClipboardCopy, Cloud, Cpu, Download, ExternalLink, FolderOpen, Info, KeyRound, LoaderCircle, MessageSquarePlus, RefreshCcw, Search, Settings2, Sparkles, Square, TriangleAlert } from 'lucide-react';
import type { AnalysisConfig } from './command.ts';
import {
  applyEvent, DEFAULT_PREFS, draftSettingsText, EMPTY_LIVE, folderName, loadPrefs, MEMORY_CHOICES, mcpConfig, memoryLevel, memoryText,
  parentFolder, pickCloudModel, PREFS_KEY, PROVIDERS, RECOMMENDED_OLLAMA, requestMessages, suggestions, validateQuestion,
  type AgentEvent, type AgentReply, type AgentRequest, type AnswerLength, type AssistantMessage, type AssistantPrefs, type AssistantProvider, type LiveAnswer, type MemoryUse,
} from './assistant.ts';
import AssistantMarkdown from './AssistantMarkdown.tsx';
import OllamaSetup from './OllamaSetup.tsx';
import { browserAgentChat, browserCloudModels, browserMcpCommand, browserOllamaModels, browserOllamaPull } from './webAssistant.ts';

type Props = {config:AnalysisConfig; status:string; logs:string[]; analysisDir:string|null};
type OllamaState = 'checking'|'ready'|'empty'|'offline';
const desktop = isTauri();
const PROVIDER_ICONS:Record<AssistantProvider,typeof Cpu> = {ollama:Cpu, openai:Cloud, anthropic:Sparkles};
const LENGTHS:{value:AnswerLength; label:string}[] = [{value:'short',label:'Short'},{value:'normal',label:'Normal'},{value:'long',label:'Detailed'}];

function savedPrefs():AssistantPrefs {
  try{return loadPrefs(localStorage.getItem(PREFS_KEY));}catch{return DEFAULT_PREFS;}
}

export default function AssistantWorkspace({config,status,logs,analysisDir}:Props) {
  const [prefs,setPrefs] = useState<AssistantPrefs>(savedPrefs);
  const [apiKeys,setApiKeys] = useState<Partial<Record<AssistantProvider,string>>>({}); // never saved
  const [installed,setInstalled] = useState<string[]>([]);
  const [ollama,setOllama] = useState<OllamaState>('checking');
  const [cloudModels,setCloudModels] = useState<Partial<Record<AssistantProvider,string[]>>>({});
  const [cloudNote,setCloudNote] = useState('');
  const [pulling,setPulling] = useState('');
  const [customModel,setCustomModel] = useState('');
  const [messages,setMessages] = useState<AssistantMessage[]>([]);
  const [draft,setDraft] = useState('');
  const [pending,setPending] = useState(false);
  const [live,setLive] = useState<LiveAnswer>(EMPTY_LIVE);
  const [memory,setMemory] = useState<MemoryUse|null>(null);
  const [error,setError] = useState('');
  const [settingsOpen,setSettingsOpen] = useState(false);
  const [copied,setCopied] = useState('');
  const [mcp,setMcp] = useState<{command:string; folder:string}|null>(null);
  const abortRef = useRef<AbortController|null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const provider = prefs.provider;
  const info = PROVIDERS[provider];
  const model = prefs.models[provider] ?? '';
  const apiKey = apiKeys[provider] ?? '';
  const readAnalysis = info.cloud ? prefs.readAnalysis.cloud : prefs.readAnalysis.local;
  const analysisName = analysisDir ? folderName(analysisDir) : '';
  const busy = pending || !!pulling;
  const needsKey = info.cloud && !apiKey.trim();
  const modelChoices = provider==='ollama' ? installed : (cloudModels[provider] ?? []);
  const ready = !!model.trim() && !needsKey && (provider!=='ollama' || ollama==='ready');
  const prompts = useMemo(()=>suggestions(readAnalysis&&!!analysisDir),[readAnalysis,analysisDir]);

  useEffect(()=>{try{localStorage.setItem(PREFS_KEY,JSON.stringify(prefs));}catch{/* private mode */}},[prefs]);
  useEffect(()=>{endRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'});},[messages,live.text,live.steps.length]);
  useEffect(()=>{if(provider==='ollama')void refreshOllama();},[provider]);
  useEffect(()=>{
    // Load the provider's model list once a key is typed.
    if(!info.cloud||!apiKey.trim())return;
    const timer=setTimeout(()=>void refreshCloud(),700);
    return ()=>clearTimeout(timer);
  },[provider,apiKey,prefs.endpoint]);
  useEffect(()=>{
    if(!settingsOpen||mcp)return;
    (desktop?invoke<string>('assistant_mcp_command').then(command=>({command,folder:analysisDir?parentFolder(analysisDir):''})):browserMcpCommand())
      .then(setMcp).catch(()=>setMcp({command:'',folder:''}));
  },[settingsOpen]);

  function update(patch:Partial<AssistantPrefs>){setPrefs(previous=>({...previous,...patch}));}
  function setModel(name:string){setPrefs(previous=>({...previous,models:{...previous.models,[previous.provider]:name}}));}

  async function refreshOllama(prefer?:string){
    setOllama(current=>current==='ready'?current:'checking');
    try{
      const names=await (desktop?invoke<string[]>('assistant_ollama_models'):browserOllamaModels());
      setInstalled(names);
      setOllama(names.length?'ready':'empty');
      setPrefs(previous=>{
        const current=previous.models.ollama;
        const next=prefer&&names.includes(prefer)?prefer:current&&names.includes(current)?current:names[0];
        return next===current?previous:{...previous,models:{...previous.models,ollama:next}};
      });
    }catch{setInstalled([]);setOllama('offline');}
  }

  async function refreshCloud(){
    setCloudNote('Loading models…');
    try{
      const ids=await (desktop
        ?invoke<string[]>('assistant_cloud_models',{provider,endpoint:provider==='openai'?prefs.endpoint||null:null,apiKey})
        :browserCloudModels(provider,apiKey));
      setCloudModels(previous=>({...previous,[provider]:ids}));
      setPrefs(previous=>({...previous,models:{...previous.models,[provider]:pickCloudModel(provider,ids,previous.models[provider])}}));
      setCloudNote(ids.length?'':'No chat models were found for this key.');
    }catch(e){setCloudNote(String(e).replace(/^Error: /,''));}
  }

  async function pull(name:string){
    const choice=name.trim();
    if(!choice||busy)return;
    setPulling(choice);setError('');
    try{
      if(desktop)await invoke('assistant_ollama_pull',{model:choice});
      else await browserOllamaPull(choice);
      setCustomModel('');
      await refreshOllama(choice);
    }catch(e){setError(`Could not download ${choice}: ${String(e).replace(/^Error: /,'')}`);}
    finally{setPulling('');}
  }

  async function send(text=draft){
    const problem=validateQuestion(text);
    if(problem||!ready||busy){if(problem&&text)setError(problem);return;}
    const question=text.trim();
    const transcript:AssistantMessage[]=[...messages,{role:'user',content:question}];
    setMessages(transcript);setDraft('');setError('');setPending(true);setLive(EMPTY_LIVE);
    const request:AgentRequest={
      provider, model:model.trim(), endpoint:provider==='openai'&&desktop&&prefs.endpoint.trim()?prefs.endpoint.trim():null,
      apiKey:info.cloud?apiKey.trim():null, messages:requestMessages(transcript),
      readAnalysis, onlineLookups:prefs.onlineLookups, answerLength:prefs.answerLength, memory:prefs.memory,
      analysisDir:readAnalysis?analysisDir:null, sessionLog:readAnalysis?logs.slice(-2000):[],
      draftSettings:readAnalysis?draftSettingsText(config):'',
    };
    const onEvent=(event:AgentEvent)=>{
      setLive(previous=>applyEvent(previous,event));
      if(event.kind==='memory')setMemory({used:event.used,limit:event.limit});
    };
    let unlisten:UnlistenFn|undefined;
    try{
      let reply:AgentReply;
      if(desktop){
        const requestId=crypto.randomUUID();
        unlisten=await listen<{requestId:string; event:AgentEvent}>('assistant-agent-event',e=>{if(e.payload.requestId===requestId)onEvent(e.payload.event);});
        reply=await invoke<AgentReply>('assistant_agent_chat',{request,requestId});
      }else{
        abortRef.current=new AbortController();
        reply=await browserAgentChat(request,onEvent,abortRef.current.signal);
      }
      if(reply.memory)setMemory(reply.memory);
      setMessages(previous=>[...previous,{role:'assistant',content:reply.answer,steps:reply.steps,sources:reply.sources,notices:reply.notices}]);
    }catch(e){
      const message=String(e).replace(/^(Error|AbortError): /,'');
      setError(/Stopped|aborted/i.test(message)?'Stopped.':message);
    }finally{
      unlisten?.();abortRef.current=null;setPending(false);setLive(EMPTY_LIVE);
      setTimeout(()=>inputRef.current?.focus(),0);
    }
  }

  function stop(){
    if(desktop)void invoke('assistant_agent_cancel');
    else abortRef.current?.abort();
  }

  function newChat(){
    if(pending)return;
    setMessages([]);setError('');setMemory(null);setCopied('');
    inputRef.current?.focus();
  }

  async function copy(text:string, what:string){
    try{await navigator.clipboard.writeText(text);setCopied(what);setTimeout(()=>setCopied(''),1800);}
    catch{setError('Copying to the clipboard is not allowed here.');}
  }
  const transcriptText=()=>messages.map(m=>`${m.role==='user'?'You':'Assistant'}: ${m.content}${m.sources?.length?`\nSources: ${m.sources.join(', ')}`:''}`).join('\n\n');

  const setupNeeded = provider==='ollama' && ollama!=='ready';
  const placeholder = !ready
    ? (provider==='ollama'?'Set up a model above to start…':needsKey?`Enter your ${info.name} API key to start…`:'Choose a model to start…')
    : 'Ask about OpenDIA, your results, settings or log…';

  return <div className="content assistant-workspace">
    <div className="page-head"><div><p className="eyebrow">ASSISTANT</p><h1>Ask about your analysis</h1>
      <p>Questions about OpenDIA, your results, the settings used and the log. The assistant reads, it never changes or runs anything.</p></div></div>

    <section className="work-card assistant-panel" data-tour="assistant-chat">
      <header className="assistant-bar" data-tour="assistant-model">
        <div className="assistant-providers" role="radiogroup" aria-label="Where the AI model runs">
          {(Object.keys(PROVIDERS) as AssistantProvider[]).map(key=>{const Icon=PROVIDER_ICONS[key];return <button key={key} type="button" role="radio" aria-checked={provider===key} className={provider===key?'active':''} disabled={busy} onClick={()=>{update({provider:key});setError('');setCloudNote('');}}>
            <Icon size={14}/> {PROVIDERS[key].label}</button>;})}
        </div>
        <label className="assistant-model">
          <span className="sr-only">Model</span>
          {modelChoices.length
            ? <select aria-label="Model" value={modelChoices.includes(model)?model:''} disabled={busy} onChange={e=>setModel(e.target.value)}>
                {!modelChoices.includes(model)&&<option value="">Choose a model</option>}
                {modelChoices.map(name=><option key={name} value={name}>{name}</option>)}
              </select>
            : <input aria-label="Model" value={model} disabled={busy||provider==='ollama'} spellCheck={false} placeholder={provider==='ollama'?'No model yet':needsKey?'Enter the API key first':'Model name'} onChange={e=>setModel(e.target.value)}/>}
        </label>
        {provider==='ollama'&&<button type="button" className="icon-button" title="Check for models again" aria-label="Check for models again" disabled={busy} onClick={()=>void refreshOllama()}><RefreshCcw size={15}/></button>}
        <div className="assistant-bar-actions">
          <button type="button" className={`button secondary small-btn ${settingsOpen?'pressed':''}`} aria-expanded={settingsOpen} onClick={()=>setSettingsOpen(open=>!open)}><Settings2 size={14}/> Settings</button>
          <button type="button" className="button secondary small-btn" disabled={pending||!messages.length} onClick={newChat}><MessageSquarePlus size={14}/> New chat</button>
        </div>
      </header>

      {info.cloud&&<div className="assistant-key">
        <KeyRound size={15}/>
        <input aria-label={`${info.name} API key`} type="password" autoComplete="off" spellCheck={false} value={apiKey} disabled={busy}
          placeholder={`${info.name} API key (${info.keyHint})`} onChange={e=>setApiKeys(keys=>({...keys,[provider]:e.target.value}))}/>
        <a href={info.keyUrl} target="_blank" rel="noopener noreferrer">Get a key <ExternalLink size={12}/></a>
        <span className="muted small">{cloudNote||'Kept only while the app is open.'}</span>
      </div>}

      {setupNeeded&&<div className="assistant-setup" role="status">
        {ollama==='checking'&&<p><LoaderCircle className="spin" size={15}/> Looking for Ollama on this computer…</p>}
        {ollama==='offline'&&<>
          <p><strong>Ollama is not running.</strong> It runs AI models privately on this computer. Install or start it, then press <RefreshCcw size={12}/>.</p>
          {desktop?<OllamaSetup onReady={()=>void refreshOllama()}/>:<p><a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">Download Ollama <ExternalLink size={12}/></a></p>}
        </>}
        {ollama==='empty'&&<>
          <p><strong>Download a model to start.</strong> Models that can look things up in your results work best:</p>
          <div className="assistant-recommended">
            {RECOMMENDED_OLLAMA.map(m=><button key={m.name} type="button" disabled={busy} onClick={()=>void pull(m.name)}>
              {pulling===m.name?<LoaderCircle className="spin" size={15}/>:<Download size={15}/>}
              <span><strong>{m.name}</strong><small>{m.size} · {m.note}</small></span></button>)}
          </div>
          <form className="assistant-custom-model" onSubmit={e=>{e.preventDefault();void pull(customModel);}}>
            <input aria-label="Other Ollama model" value={customModel} disabled={busy} placeholder="Other model, e.g. mistral-small" onChange={e=>setCustomModel(e.target.value)}/>
            <button type="submit" className="button secondary small-btn" disabled={busy||!customModel.trim()}>Download</button>
          </form>
          {pulling&&<p className="muted small"><LoaderCircle className="spin" size={13}/> Downloading {pulling}. This can take several minutes.</p>}
        </>}
      </div>}

      {settingsOpen&&<div className="assistant-settings" data-tour="assistant-settings">
        <div className="assistant-setting">
          <span>Answer length</span>
          <div className="segmented small">{LENGTHS.map(l=><button key={l.value} type="button" className={prefs.answerLength===l.value?'active':''} onClick={()=>update({answerLength:l.value})}>{l.label}</button>)}</div>
        </div>
        {provider==='ollama'&&<div className="assistant-setting">
          <span>Model memory</span>
          <select aria-label="Model memory" value={String(prefs.memory)} onChange={e=>update({memory:e.target.value==='null'?null:Number(e.target.value)})}>
            {MEMORY_CHOICES.map(c=><option key={String(c.value)} value={String(c.value)}>{c.label}</option>)}
          </select>
          <small>How much of the conversation the model can keep in mind. More uses more of your computer's memory.</small>
        </div>}
        {provider==='ollama'&&<div className="assistant-setting">
          <span>Other model</span>
          <form className="assistant-custom-model" onSubmit={e=>{e.preventDefault();void pull(customModel);}}>
            <input aria-label="Download another Ollama model" value={customModel} disabled={busy} placeholder="e.g. qwen3:8b" onChange={e=>setCustomModel(e.target.value)}/>
            <button type="submit" className="button secondary small-btn" disabled={busy||!customModel.trim()}>{pulling?<LoaderCircle className="spin" size={13}/>:<Download size={13}/>} Download</button>
          </form>
        </div>}
        {provider==='openai'&&desktop&&<div className="assistant-setting">
          <span>API address</span>
          <input aria-label="OpenAI-compatible API address" type="url" spellCheck={false} value={prefs.endpoint} placeholder="https://api.openai.com/v1/chat/completions" onChange={e=>update({endpoint:e.target.value})}/>
          <small>Leave empty for OpenAI. Any OpenAI-compatible service works, for example LM Studio on this computer.</small>
        </div>}
        <label className="assistant-toggle">
          <input type="checkbox" checked={readAnalysis} onChange={e=>update({readAnalysis:{...prefs.readAnalysis,[info.cloud?'cloud':'local']:e.target.checked}})}/>
          <span><strong>Let the assistant read my analysis</strong><small>{info.cloud?`Results, settings and log excerpts are sent to ${info.name} when needed.`:'Results, settings and log stay on this computer.'}</small></span>
        </label>
        <label className="assistant-toggle">
          <input type="checkbox" checked={prefs.onlineLookups} onChange={e=>update({onlineLookups:e.target.checked})}/>
          <span><strong>Look up proteins online</strong><small>Sends protein accessions (nothing else) to UniProt and STRING.</small></span>
        </label>
        <details className="assistant-mcp">
          <summary><Info size={14}/> Use OpenDIA in other AI apps (MCP)</summary>
          <p>Apps such as Claude Desktop, Cursor or jcode can use the same read-only tools. Add this to the app's MCP settings{mcp?.folder?'; it points to your results folder':''}:</p>
          {mcp?.command?<><pre>{mcpConfig(mcp.command,mcp.folder)}</pre>
            <button type="button" className="button secondary small-btn" onClick={()=>void copy(mcpConfig(mcp.command,mcp.folder),'mcp')}>{copied==='mcp'?<Check size={13}/>:<ClipboardCopy size={13}/>} {copied==='mcp'?'Copied':'Copy'}</button></>
            :<p className="muted small">{mcp?'Build the OpenDIA reader (opendia-science) to use this.':'Loading…'}</p>}
        </details>
      </div>}

      <div className={`assistant-context ${readAnalysis&&analysisDir?'on':''}`} data-tour="assistant-context">
        {readAnalysis
          ? analysisDir
            ? <><FolderOpen size={14}/> Reading <strong title={analysisDir}>{analysisName}</strong>{status==='running'||status==='preparing'?' (still running)':''}</>
            : <><Info size={14}/> No finished analysis yet. Answers cover OpenDIA and the settings on screen.</>
          : <><Info size={14}/> Not reading your analysis. Turn it on in Settings.</>}
        {memory&&provider==='ollama'&&<span className={`assistant-memory ${memoryLevel(memory)}`} title="How full the model's memory is. Start a new chat when it gets full.">
          <span className="assistant-memory-bar"><span style={{width:`${Math.min(100,100*memory.used/memory.limit)}%`}}/></span> Memory {memoryText(memory)}</span>}
      </div>

      <div className="assistant-conversation" role="log" aria-live="polite">
        {!messages.length&&!pending&&<div className="assistant-welcome">
          <Bot size={30}/><h3>{readAnalysis&&analysisDir?'What would you like to know about this analysis?':'What would you like to know?'}</h3>
          <div className="assistant-suggestions">{prompts.map(q=><button type="button" key={q} disabled={!ready||busy} onClick={()=>void send(q)}>{q}</button>)}</div>
        </div>}
        {messages.map((m,i)=><div className={`assistant-message assistant-${m.role}`} key={i}>
          {m.role==='assistant'?<>
            {!!m.steps?.length&&<div className="assistant-steps" aria-label="What the assistant checked">{m.steps.map((s,j)=><span key={j}><Search size={11}/> {s}</span>)}</div>}
            <AssistantMarkdown text={m.content}/>
            {!!m.sources?.length&&<div className="assistant-answer-sources"><strong>Sources:</strong> {m.sources.map(url=><a key={url} href={url} target="_blank" rel="noopener noreferrer">{url.replace(/^https?:\/\/(www\.)?/,'').split(/[/?]/)[0]}</a>)}</div>}
            {m.notices?.map((n,j)=><p key={j} className="assistant-notice"><Info size={13}/> {n}</p>)}
            <button type="button" className="assistant-copy" title="Copy answer" aria-label="Copy answer" onClick={()=>void copy(m.content,`m${i}`)}>{copied===`m${i}`?<Check size={13}/>:<ClipboardCopy size={13}/>}</button>
          </>:<div>{m.content}</div>}
        </div>)}
        {pending&&<div className="assistant-message assistant-assistant assistant-live">
          {!!live.steps.length&&<div className="assistant-steps">{live.steps.map((s,j)=><span key={j}>{j===live.steps.length-1&&!live.text?<LoaderCircle className="spin" size={11}/>:<Search size={11}/>} {s}</span>)}</div>}
          {live.text?<AssistantMarkdown text={live.text}/>:<div className="assistant-thinking"><LoaderCircle className="spin" size={15}/> {live.status||'Thinking…'}</div>}
        </div>}
        <div ref={endRef}/>
      </div>

      {error&&<p className="inline-error assistant-error" role="alert"><TriangleAlert size={15}/> {error}</p>}
      <div className="assistant-compose">
        <textarea ref={inputRef} aria-label="Ask the assistant" rows={2} maxLength={8000} value={draft} disabled={!ready&&!draft} placeholder={placeholder}
          onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void send();}}}/>
        {pending
          ? <button type="button" className="button secondary assistant-send" onClick={stop} aria-label="Stop"><Square size={14} fill="currentColor"/> Stop</button>
          : <button type="button" className="button primary assistant-send" disabled={!ready||busy||!draft.trim()} onClick={()=>void send()} aria-label="Send"><ArrowUp size={16}/> Send</button>}
      </div>
      <footer className="assistant-footer">
        <span>{info.cloud?`Questions${readAnalysis?' and the parts of your analysis the assistant reads':''} are sent to ${info.name}.`:'Everything stays on this computer.'} Answers can be wrong; check important numbers in Results.</span>
        {!!messages.length&&<button type="button" className="link-button" onClick={()=>void copy(transcriptText(),'all')}>{copied==='all'?'Copied':'Copy conversation'}</button>}
      </footer>
    </section>
  </div>;
}
