import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Bot, Check, ChevronDown, ClipboardCopy, Download, LoaderCircle, RefreshCcw, Send, Trash2, TriangleAlert } from 'lucide-react';
import type { AnalysisConfig } from './command.ts';
import type { ResultData } from './results.ts';
import { buildAssistantContext, validateAssistantMessages, type AssistantContextOptions, type AssistantMessage, type AssistantProvider } from './assistant.ts';
import { assistantRequestContext, proteinFeatureEvidence, type EvidencePolicy } from './assistantEvidence.ts';
import AssistantMarkdown from './AssistantMarkdown.tsx';

type Props = {config:AnalysisConfig; status:string; result:ResultData|null; logs:string[]};

export default function AssistantWorkspace({config,status,result,logs}:Props) {
  const [provider,setProvider] = useState<AssistantProvider>('ollama');
  const [model,setModel] = useState('');
  const [installed,setInstalled] = useState<string[]>([]);
  const [customModel,setCustomModel] = useState(false);
  const [modelNotice,setModelNotice] = useState('');
  const [pulling,setPulling] = useState(false);
  const [endpoint,setEndpoint] = useState('https://api.openai.com/v1/chat/completions');
  const [apiKey,setApiKey] = useState(''); // Never persist credentials.
  const [options,setOptions] = useState<AssistantContextOptions>({analysis:false,results:false,logs:false});
  const [evidencePolicy,setEvidencePolicy] = useState<EvidencePolicy>('off');
  const [permissionOpen,setPermissionOpen] = useState(false);
  const [messages,setMessages] = useState<AssistantMessage[]>([]);
  const [draft,setDraft] = useState('');
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [copied,setCopied] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const permissionCancelRef = useRef<HTMLButtonElement>(null);
  const basicContext = useMemo(()=>buildAssistantContext(config,status,result,logs,options),[config,status,result,logs,options]);
  const evidence = useMemo(()=>proteinFeatureEvidence(result),[result]);
  const sharedContext = useMemo(()=>assistantRequestContext(basicContext, evidencePolicy==='off'||!result?'':evidence),[basicContext,evidencePolicy,result,evidence]);

  useEffect(()=>{endRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'});},[messages,pending]);
  useEffect(()=>{if(permissionOpen)permissionCancelRef.current?.focus();},[permissionOpen]);
  useEffect(()=>{
    if(provider!=='ollama'||!isTauri())return;
    let live=true;
    invoke<string[]>('assistant_ollama_models').then(names=>{
      if(!live)return;
      setInstalled(names);
      setModel(previous=>names.includes(previous)?previous:(names[0]??previous));
      setCustomModel(previous=>previous && !names.length);
      setModelNotice(names.length?`${names.length} installed model(s) found.`:'Ollama is running, but no downloaded models were found. Enter a model name to download.');
    }).catch(e=>{if(live){setInstalled([]);setCustomModel(true);setModelNotice(String(e));}});
    return ()=>{live=false;};
  },[provider]);

  async function refreshModels(prefer?:string){
    try {
      const names=await invoke<string[]>('assistant_ollama_models');
      setInstalled(names);
      if(prefer&&names.includes(prefer)){setModel(prefer);setCustomModel(false);}
      else if(names.length&&!model){setModel(names[0]);setCustomModel(false);}
      setModelNotice(names.length?`${names.length} installed model(s) found.`:'No installed models found.');
    }catch(e){setModelNotice(String(e));}
  }
  function selectProvider(next: AssistantProvider) {
    setProvider(next);setMessages([]);setApiKey('');setModel(next==='ollama'?'':'gpt-4.1-mini');
    setCustomModel(false);setError('');setPermissionOpen(false);
  }
  async function pullModel(){
    if(pulling||pending||!model.trim()||!isTauri())return;
    const choice=model.trim();
    if(!window.confirm(`Download ${choice} using local Ollama? This can use several gigabytes of disk space and network traffic.`))return;
    setPulling(true);setModelNotice(`Downloading ${choice} with Ollama. This can take several minutes; progress is not streamed yet.`);setError('');
    try {
      await invoke('assistant_ollama_pull',{model:choice});
      await refreshModels(choice);
      setModelNotice(`Downloaded ${choice}. Ready to chat.`);
    } catch(e){setModelNotice(`Download failed: ${String(e)}`);}
    finally{setPulling(false);}
  }
  async function transmit(withEvidence:boolean){
    const content=assistantRequestContext(basicContext,withEvidence&&result?evidence:'');
    const latest:AssistantMessage[]=[...messages.slice(-10),{role:'user',content:draft.trim()}];
    const validation=validateAssistantMessages(latest);
    if(validation){setError(validation);return;}
    setPermissionOpen(false);setMessages(latest);setDraft('');setPending(true);setError('');
    try {
      const answer=await invoke<string>('assistant_chat',{request:{provider,model:model.trim(),endpoint:provider==='openai_compatible'?endpoint.trim():null,
        apiKey:provider==='openai_compatible'?apiKey:null,messages:latest,context:content}});
      setMessages(previous=>[...previous,{role:'assistant',content:answer}]);
    }catch(e){setError(String(e));}
    finally{setPending(false);}
  }
  function send(){
    if(pending||pulling||permissionOpen||!draft.trim())return;
    if(!isTauri()){setError('Native AI networking requires the OpenDIA desktop app.');return;}
    if(provider==='ollama'&&installed.length&&!installed.includes(model.trim())){
      setError('The selected Ollama model is not installed. Use Download model first.');return;
    }
    if(evidencePolicy==='ask'&&result){setPermissionOpen(true);return;}
    void transmit(evidencePolicy==='allow_read_only');
  }
  async function copyConversation(){
    try{await navigator.clipboard.writeText(messages.map(m=>`${m.role.toUpperCase()}: ${m.content}`).join('\n\n'));setCopied(true);}
    catch(e){setError(String(e));}
  }
  const unavailable=provider==='ollama'&&model.trim()&&!installed.includes(model.trim());
  return <div className="content assistant-workspace">
    <div className="page-head"><div><p className="eyebrow">OPTIONAL AI ASSISTANT</p><h1>Scientific assistant</h1>
      <p>Ask about OpenDIA settings, logs and result summaries. Your local scientific engine remains the source of truth.</p></div></div>
    <section className="work-card assistant-config">
      <div className="assistant-config-head"><Bot size={19}/><strong>Model connection</strong><span className="muted small">Connects to Ollama for discovery, and to your model when you send</span></div>
      <div className="assistant-model-fields">
        <label>Provider<select aria-label="AI provider" value={provider} disabled={pending||pulling} onChange={e=>selectProvider(e.target.value as AssistantProvider)}>
          <option value="ollama">Ollama (local device)</option><option value="openai_compatible">OpenAI-compatible HTTPS (cloud)</option>
        </select></label>
        {provider==='ollama'?<div className="assistant-model-picker"><label>Installed Ollama models
          <select aria-label="Installed Ollama models" value={customModel||!installed.includes(model)?'__custom__':model} disabled={pending||pulling} onChange={e=>{
            if(e.target.value==='__custom__'){setCustomModel(true);setModel('');}else{setCustomModel(false);setModel(e.target.value);}
          }}>
            {!installed.length&&<option value="__custom__">No installed models / enter manually</option>}
            {installed.map(name=><option key={name} value={name}>{name}</option>)}
            {installed.length>0&&<option value="__custom__">Other model (download)…</option>}
          </select></label>
          <button type="button" className="button secondary small-btn" disabled={pending||pulling} onClick={()=>void refreshModels()} aria-label="Refresh Ollama models"><RefreshCcw size={14}/> Refresh</button>
          {(customModel||!installed.includes(model))&&<label className="assistant-custom-model">Model name<input aria-label="New Ollama model name" value={model} disabled={pending||pulling} placeholder="e.g. llama3.2" onChange={e=>setModel(e.target.value)}/></label>}
          {unavailable&&<button type="button" className="button secondary small-btn" disabled={pending||pulling} onClick={()=>void pullModel()}><Download size={14}/> {pulling?'Downloading…':'Download model'}</button>}
          {pulling&&<span role="status"><LoaderCircle className="spin" size={14}/> Downloading with Ollama…</span>}
        </div>:<label>Model<input aria-label="AI model" value={model} disabled={pending} spellCheck={false} onChange={e=>setModel(e.target.value)} placeholder="Provider model name"/></label>}
        {provider==='openai_compatible'&&<>
          <label className="assistant-endpoint">HTTPS chat completions URL<input aria-label="AI HTTPS endpoint" type="url" spellCheck={false} value={endpoint} disabled={pending} onChange={e=>setEndpoint(e.target.value)}/></label>
          <label className="assistant-key">API key (this session only)<input aria-label="AI API key" type="password" autoComplete="off" spellCheck={false} value={apiKey} disabled={pending} onChange={e=>setApiKey(e.target.value)} placeholder="Bearer token"/></label>
        </>}
      </div>
      {provider==='ollama'&&<p className="muted small" role="status">{modelNotice||'Checking installed models on local Ollama…'}</p>}
      <p className="muted small">{provider==='ollama'?'Ollama uses 127.0.0.1:11434. Download requires explicit confirmation; no cloud chat provider is contacted.':'Cloud mode sends your conversation and explicitly authorised context to the configured HTTPS endpoint.'}</p>
      <div className="assistant-context-header"><strong>Optional context</strong><span className="muted small">Preview exactly what is attached to each request</span></div>
      <div className="assistant-context-switches">
        <label><input type="checkbox" checked={options.analysis} disabled={pending} onChange={e=>setOptions(o=>({...o,analysis:e.target.checked}))}/> Current analysis settings (no paths)</label>
        <label><input type="checkbox" checked={options.results} disabled={pending||!result} onChange={e=>setOptions(o=>({...o,results:e.target.checked}))}/> Exported result summary{!result?' (not loaded)':''}</label>
        <label><input type="checkbox" checked={options.logs} disabled={pending||!logs.length} onChange={e=>setOptions(o=>({...o,logs:e.target.checked}))}/> Recent session logs (may contain paths)</label>
      </div>
      <div className="assistant-evidence-policy"><label>Record-level results access
        <select aria-label="Results evidence permission" value={evidencePolicy} disabled={pending} onChange={e=>setEvidencePolicy(e.target.value as EvidencePolicy)}>
          <option value="off">Strict — no feature records</option>
          <option value="ask">Ask permission for each message</option>
          <option value="allow_read_only">Allow read-only TSV evidence (this session)</option>
        </select></label><span className="muted small">Loaded Results TSV only; top protein-associated feature q-values. No arbitrary file access, command execution or protein-level FDR claims.</span></div>
      <details className="assistant-context-preview"><summary>Context preview <ChevronDown size={14}/></summary><pre>{evidencePolicy==='off'||!result?basicContext||'No application context selected. Only your messages will be sent.':sharedContext}{evidencePolicy==='ask'&&result?'\n\nRecord-level evidence requires explicit approval before each send.':''}</pre></details>
    </section>
    <section className="work-card assistant-chat">
      <div className="assistant-chat-heading"><div><h2>Conversation</h2><span className="muted small">Session only · read-only · AI suggestions never run commands</span></div>
        <div className="assistant-actions"><button type="button" className="button secondary small-btn" disabled={!messages.length} onClick={()=>void copyConversation()}>{copied?<Check size={14}/>:<ClipboardCopy size={14}/>} {copied?'Copied':'Copy'}</button>
        <button type="button" className="button secondary small-btn" disabled={pending||!messages.length} onClick={()=>{setMessages([]);setError('');setCopied(false);}}><Trash2 size={14}/> Clear</button></div></div>
      <div className="assistant-conversation" role="log" aria-live="polite">
        {!messages.length&&<div className="assistant-welcome"><Bot size={30}/><h3>What would you like to explore?</h3><p>Optional context is sent only as permitted.</p>
          <div className="assistant-suggestions">{['Explain m-score, d-score and rank-1 q-values','Which protein labels have the lowest associated feature q-values in my loaded results?','What should I check before trusting an FDR curve?'].map(q=><button type="button" key={q} disabled={pending} onClick={()=>setDraft(q)}>{q}</button>)}</div></div>}
        {messages.map((m,i)=><div className={`assistant-message assistant-${m.role}`} key={i}><div className="assistant-role">{m.role==='user'?'You':'AI assistant'}</div>{m.role==='assistant'?<AssistantMarkdown text={m.content}/>:<div>{m.content}</div>}</div>)}
        {pending&&<div className="assistant-thinking"><LoaderCircle className="spin" size={16}/> Waiting for {provider==='ollama'?'local model':'cloud model'}…</div>}
        <div ref={endRef}/>
      </div>
      {error&&<p className="inline-error assistant-error" role="alert"><TriangleAlert size={15}/> {error}</p>}
      <div className="assistant-compose"><textarea aria-label="Ask the scientific assistant" rows={3} maxLength={4000} value={draft} disabled={pending||permissionOpen} placeholder="Ask about OpenDIA or your explicitly authorised results…" onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();}}}/>
        <button type="button" className="button primary" disabled={!draft.trim()||pending||pulling||permissionOpen||!isTauri()||!model.trim()} onClick={send}><Send size={15}/> Send</button></div>
      <p className="muted small assistant-disclaimer">Feature q-values are not protein-level FDR. Record evidence is limited to retained loaded TSV rows and does not provide unrestricted filesystem access.</p>
    </section>
    {permissionOpen&&<div className="assistant-permission-backdrop" role="presentation"><div className="assistant-permission-dialog" role="dialog" aria-modal="true" aria-labelledby="assistant-permission-title" onKeyDown={e=>{if(e.key==='Escape')setPermissionOpen(false);}}>
      <h2 id="assistant-permission-title">Allow read-only results lookup?</h2>
      <p>The Assistant will receive the following record-level evidence from the Results TSV you opened. {provider==='openai_compatible'?'It will be sent to your configured cloud model.':'It will be sent to your local Ollama model.'} No other files are opened.</p>
      <pre>{evidence}</pre>
      <div className="assistant-actions"><button ref={permissionCancelRef} type="button" className="button secondary" onClick={()=>setPermissionOpen(false)}>Cancel</button>
        <button type="button" className="button secondary" onClick={()=>void transmit(false)}>Deny access and send without evidence</button>
        <button type="button" className="button primary" onClick={()=>void transmit(true)}>Allow this request</button></div>
    </div></div>}
  </div>;
}
