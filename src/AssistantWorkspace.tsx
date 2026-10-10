import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Bot, Check, ChevronDown, ClipboardCopy, LoaderCircle, Send, Trash2, TriangleAlert } from 'lucide-react';
import type { AnalysisConfig } from './command.ts';
import type { ResultData } from './results.ts';
import { buildAssistantContext, validateAssistantMessages, type AssistantContextOptions, type AssistantMessage, type AssistantProvider } from './assistant.ts';

type Props = {config:AnalysisConfig; status:string; result:ResultData|null; logs:string[]};

export default function AssistantWorkspace({config,status,result,logs}:Props) {
  const [provider,setProvider] = useState<AssistantProvider>('ollama');
  const [model,setModel] = useState('llama3.2');
  const [endpoint,setEndpoint] = useState('https://api.openai.com/v1/chat/completions');
  const [apiKey,setApiKey] = useState(''); // Never persist credentials.
  const [options,setOptions] = useState<AssistantContextOptions>({analysis:false,results:false,logs:false});
  const [messages,setMessages] = useState<AssistantMessage[]>([]);
  const [draft,setDraft] = useState('');
  const [pending,setPending] = useState(false);
  const [error,setError] = useState('');
  const [copied,setCopied] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const context = useMemo(()=>buildAssistantContext(config,status,result,logs,options),[config,status,result,logs,options]);
  useEffect(()=>{endRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'});},[messages,pending]);

  function selectProvider(next: AssistantProvider) {
    setProvider(next);
    setMessages([]); // Never forward conversation history across providers implicitly.
    setApiKey('');
    setModel(next==='ollama'?'llama3.2':'gpt-4.1-mini');
    setError('');
  }
  async function send() {
    if(pending || !draft.trim())return;
    if(!isTauri()){setError('Native AI networking requires the OpenDIA desktop app.');return;}
    const latest:AssistantMessage[] = [...messages.slice(-10),{role:'user',content:draft.trim()}];
    const validation = validateAssistantMessages(latest);
    if(validation){setError(validation);return;}
    setMessages(latest);setDraft('');setPending(true);setError('');
    try {
      const answer = await invoke<string>('assistant_chat',{
        request:{provider,model:model.trim(),endpoint:provider==='openai_compatible'?endpoint.trim():null,
          apiKey:provider==='openai_compatible'?apiKey:null,messages:latest,context},
      });
      setMessages(previous=>[...previous,{role:'assistant',content:answer}]);
    } catch(e) {
      // Preserve the unsent user message so it can be retried after fixing the provider.
      setError(String(e));
    } finally {setPending(false);}
  }
  function changeContext(key:keyof AssistantContextOptions, checked:boolean) {
    setOptions(old=>({...old,[key]:checked}));
  }
  async function copyConversation() {
    try {
      await navigator.clipboard.writeText(messages.map(m=>`${m.role.toUpperCase()}: ${m.content}`).join('\n\n'));
      setCopied(true);
    } catch(e){setError(String(e));}
  }
  return <div className="content assistant-workspace">
    <div className="page-head"><div><p className="eyebrow">OPTIONAL AI ASSISTANT</p><h1>Scientific assistant</h1>
      <p>Ask about OpenDIA settings, logs and result summaries. Your local scientific engine remains the source of truth.</p></div></div>
    <section className="work-card assistant-config">
      <div className="assistant-config-head"><Bot size={19}/><strong>Model connection</strong><span className="muted small">Only connects when you send a message</span></div>
      <div className="assistant-model-fields">
        <label>Provider<select aria-label="AI provider" value={provider} disabled={pending} onChange={e=>selectProvider(e.target.value as AssistantProvider)}>
          <option value="ollama">Ollama (local device)</option><option value="openai_compatible">OpenAI-compatible HTTPS (cloud)</option>
        </select></label>
        <label>Model<input aria-label="AI model" value={model} disabled={pending} spellCheck={false} onChange={e=>setModel(e.target.value)} placeholder="Installed or provider model name"/></label>
        {provider==='openai_compatible'&&<>
          <label className="assistant-endpoint">HTTPS chat completions URL<input aria-label="AI HTTPS endpoint" type="url" spellCheck={false} value={endpoint} disabled={pending} onChange={e=>setEndpoint(e.target.value)}/></label>
          <label className="assistant-key">API key (this session only)<input aria-label="AI API key" type="password" autoComplete="off" spellCheck={false} value={apiKey} disabled={pending} onChange={e=>setApiKey(e.target.value)} placeholder="Bearer token"/></label>
        </>}
      </div>
      <p className="muted small">{provider==='ollama'?'Uses http://127.0.0.1:11434/api/chat. Install Ollama and pull the selected model separately. No cloud provider is contacted.': 'Cloud mode sends the text of your chat and any selected context to the HTTPS endpoint above. Requests are not redirected. API keys and chat history are not written to local storage.'}</p>
      <div className="assistant-context-header"><strong>Optional context</strong><span className="muted small">Preview exactly what is attached to each request</span></div>
      <div className="assistant-context-switches">
        <label><input type="checkbox" checked={options.analysis} disabled={pending} onChange={e=>changeContext('analysis',e.target.checked)}/> Current analysis settings (no paths)</label>
        <label><input type="checkbox" checked={options.results} disabled={pending||!result} onChange={e=>changeContext('results',e.target.checked)}/> Exported result summary{!result?' (not loaded)':''}</label>
        <label><input type="checkbox" checked={options.logs} disabled={pending||!logs.length} onChange={e=>changeContext('logs',e.target.checked)}/> Recent session logs (may contain paths)</label>
      </div>
      <details className="assistant-context-preview"><summary>Context preview <ChevronDown size={14}/></summary><pre>{context||'No application context selected. Only your chat messages will be sent.'}</pre></details>
    </section>
    <section className="work-card assistant-chat">
      <div className="assistant-chat-heading"><div><h2>Conversation</h2><span className="muted small">Session only · read-only · AI suggestions never run commands</span></div>
        <div className="assistant-actions"><button type="button" className="button secondary small-btn" disabled={!messages.length} onClick={()=>void copyConversation()}>{copied?<Check size={14}/>:<ClipboardCopy size={14}/>} {copied?'Copied':'Copy'}</button>
        <button type="button" className="button secondary small-btn" disabled={pending||!messages.length} onClick={()=>{setMessages([]);setError('');setCopied(false);}}><Trash2 size={14}/> Clear</button></div></div>
      <div className="assistant-conversation" role="log" aria-live="polite">
        {!messages.length&&<div className="assistant-welcome"><Bot size={30}/><h3>What would you like to explore?</h3><p>Choose a prompt or write your own question. Optional context is shared only after you select it.</p>
          <div className="assistant-suggestions">{['Explain m-score, d-score and rank-1 q-values','Help interpret a failed OpenDIA run','What should I check before trusting an FDR curve?'].map(q=><button type="button" key={q} disabled={pending} onClick={()=>setDraft(q)}>{q}</button>)}</div></div>}
        {messages.map((m,i)=><div className={`assistant-message assistant-${m.role}`} key={i}><div className="assistant-role">{m.role==='user'?'You':'AI assistant'}</div><div>{m.content}</div></div>)}
        {pending&&<div className="assistant-thinking"><LoaderCircle className="spin" size={16}/> Waiting for {provider==='ollama'?'local model':'cloud model'}…</div>}
        <div ref={endRef}/>
      </div>
      {error&&<p className="inline-error assistant-error" role="alert"><TriangleAlert size={15}/> {error}</p>}
      <div className="assistant-compose"><textarea aria-label="Ask the scientific assistant" rows={3} maxLength={4000} value={draft} disabled={pending} placeholder="Ask about an OpenDIA workflow, a scientific score or your selected context…" onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();void send();}}}/>
        <button type="button" className="button primary" disabled={!draft.trim()||pending||!isTauri()} onClick={()=>void send()}><Send size={15}/> Send</button></div>
      <p className="muted small assistant-disclaimer">Responses are model-generated explanations, not verified OpenMS measurements. No files are read and no analyses are executed by this assistant.</p>
    </section>
  </div>;
}
