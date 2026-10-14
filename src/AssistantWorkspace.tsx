import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { Bot, Check, ChevronDown, ClipboardCopy, Download, LoaderCircle, RefreshCcw, Send, Trash2, TriangleAlert } from 'lucide-react';
import type { AnalysisConfig } from './command.ts';
import type { ResultData } from './results.ts';
import { buildAssistantContext, validateAssistantMessages, type AssistantContextOptions, type AssistantMessage, type AssistantProvider } from './assistant.ts';
import { assistantRequestContext, proteinFeatureEvidence, type EvidencePolicy } from './assistantEvidence.ts';
import AssistantMarkdown from './AssistantMarkdown.tsx';
import OllamaSetup from './OllamaSetup.tsx';
import { planBiologyLookup } from './assistantBiologyPlan.ts';
import {browserOllamaModels,browserOllamaPull,browserAssistantChat} from './webAssistant.ts';

type Props = {config:AnalysisConfig; status:string; result:ResultData|null; logs:string[]};
type BiologyEvidence = {text:string; sourceUrls:string[]};


export default function AssistantWorkspace({config,status,result,logs}:Props) {
  const [provider,setProvider] = useState<AssistantProvider>('ollama');
  const [model,setModel] = useState('');
  const [installed,setInstalled] = useState<string[]>([]);
  const [customModel,setCustomModel] = useState(false);
  const [modelNotice,setModelNotice] = useState('');
  const [maxOutputTokens,setMaxOutputTokens] = useState<512|1024|2048>(1024);
  const [pulling,setPulling] = useState(false);
  const [endpoint,setEndpoint] = useState('https://api.openai.com/v1/chat/completions');
  const [apiKey,setApiKey] = useState(''); // Never persist credentials.
  const [options,setOptions] = useState<AssistantContextOptions>({analysis:false,results:false,logs:false});
  const [evidencePolicy,setEvidencePolicy] = useState<EvidencePolicy>('off');
  const [permissionOpen,setPermissionOpen] = useState(false);
  const [messages,setMessages] = useState<AssistantMessage[]>([]);
  const [draft,setDraft] = useState('');
  const [pending,setPending] = useState(false);
  const [streamed,setStreamed] = useState('');
  const [biologyTaxon,setBiologyTaxon] = useState('9606');
  const [biologyBusy,setBiologyBusy] = useState(false);
  const [autoBiology,setAutoBiology] = useState(isTauri());
  const [lookupStatus,setLookupStatus] = useState('');
  const [answerSources,setAnswerSources] = useState<Record<number,string[]>>({});
  const [error,setError] = useState('');
  const [copied,setCopied] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const permissionCancelRef = useRef<HTMLButtonElement>(null);
  const basicContext = useMemo(()=>buildAssistantContext(config,status,result,logs,options),[config,status,result,logs,options]);
  const evidence = useMemo(()=>proteinFeatureEvidence(result),[result]);
  // Context preview includes only selected TSV evidence, never stale biological annotations.
  const scientificEvidence = evidencePolicy==='off'||!result?'':evidence;
  const sharedContext = assistantRequestContext(basicContext,scientificEvidence);

  useEffect(()=>{endRef.current?.scrollIntoView({behavior:'smooth',block:'nearest'});},[messages,pending]);
  useEffect(()=>{if(permissionOpen)permissionCancelRef.current?.focus();},[permissionOpen]);
  useEffect(()=>{
    if(provider!=='ollama')return;
    let live=true;
    (isTauri()?invoke<string[]>('assistant_ollama_models'):browserOllamaModels()).then(names=>{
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
      const names=await (isTauri()?invoke<string[]>('assistant_ollama_models'):browserOllamaModels());
      setInstalled(names);
      if(prefer&&names.includes(prefer)){setModel(prefer);setCustomModel(false);}
      else if(names.length&&!model){setModel(names[0]);setCustomModel(false);}
      setModelNotice(names.length?`${names.length} installed model(s) found.`:'No installed models found.');
    }catch(e){setModelNotice(String(e));}
  }
  function selectProvider(next: AssistantProvider) {
    setProvider(next);setMessages([]);setAnswerSources({});setApiKey('');setModel(next==='ollama'?'':'gpt-4.1-mini');
    setCustomModel(false);setError('');setPermissionOpen(false);
  }
  async function pullModel(){
    if(pulling||pending||!model.trim())return;
    const choice=model.trim();
    if(!window.confirm(`Download ${choice} using local Ollama? This can use several gigabytes of disk space and network traffic.`))return;
    setPulling(true);setModelNotice(`Downloading ${choice} with Ollama. This can take several minutes; progress is not streamed yet.`);setError('');
    try {
      if(isTauri())await invoke('assistant_ollama_pull',{model:choice});
      else await browserOllamaPull(choice);
      await refreshModels(choice);
      setModelNotice(`Downloaded ${choice}. Ready to chat.`);
    } catch(e){setModelNotice(`Download failed: ${String(e)}`);}
    finally{setPulling(false);}
  }
  async function transmit(withEvidence:boolean){
    const question=draft.trim();
    const potentialPlan=planBiologyLookup(question,messages,withEvidence?evidence:'');
    const plan=autoBiology?potentialPlan:null;
    if(!autoBiology&&potentialPlan){
      setPermissionOpen(false);setError('Biological identity or function requires sourced evidence. Enable automatic biological research to request a read-only UniProt/STRING lookup.');return;
    }
    if(plan?.kind==='unresolved'){
      setPermissionOpen(false);
      setError(plan.reason);
      return;
    }
    let fetched:BiologyEvidence|null=null;
    if(plan?.kind==='lookup'){
      const ids=plan.identifiers.join(', ');
      const taxon=Number(biologyTaxon);
      if(plan.mode==='string'&&(!Number.isSafeInteger(taxon)||taxon<1||taxon>100_000_000)){
        setError('Choose a valid NCBI taxonomy ID before a STRING lookup.');setPermissionOpen(false);return;
      }
      const service=plan.mode==='uniprot'?'UniProt':'STRING';
      const consent=`Retrieve authoritative ${service} evidence for ${ids}?\n\n${plan.selectionNotice}\n\nOnly these identifier(s)${plan.mode==='string'?` and NCBI taxonomy ${taxon} (verify species)`:''} will be sent to ${service}. No spectra, feature rows, filenames or chat history will be uploaded to the database.\n\nThe retrieved annotation and this question will then be sent to ${provider==='openai_compatible'?'your selected cloud AI model':'local Ollama'}${withEvidence?' along with the authorised TSV evidence':''}.\n\nAllow this read-only internet lookup?`;
      if(!window.confirm(consent)){
        setPermissionOpen(false);
        setError('Biological lookup was not authorised. No biological answer was generated without a verifiable source.');
        return;
      }
    }
    setPermissionOpen(false);setPending(true);setError('');setStreamed('');setLookupStatus('');
    let unlisten:UnlistenFn|undefined;
    try {
      if(plan?.kind==='lookup'){
        setBiologyBusy(true);
        setLookupStatus(`Retrieving ${plan.mode==='uniprot'?'UniProt':'STRING'} annotations for ${plan.identifiers.join(', ')}…`);
        const lookups=plan.mode==='string'?[plan.identifiers.join(', ')]:plan.identifiers;
        const replies=await Promise.all(lookups.map(identifiers=>invoke<BiologyEvidence>('assistant_biology_lookup',{
          mode:plan.mode,identifiers,species:plan.mode==='string'?Number(biologyTaxon):null,
        })));
        fetched={text:[`AUTO-RETRIEVED SOURCE EVIDENCE. Selection: ${plan.selectionNotice}`,...replies.map(r=>r.text)].join('\n\n'),
          sourceUrls:[...new Set(replies.flatMap(r=>r.sourceUrls))]};
        setLookupStatus('');setBiologyBusy(false);
      }
      // Use only evidence retrieved for this question; no carryover to a different protein.
      const selectedEvidence=[withEvidence&&result?evidence:'',fetched?.text??''].filter(Boolean).join('\n\n');
      const content=assistantRequestContext(basicContext,selectedEvidence);
      if(content.length>6000)throw new Error('Verified evidence exceeds the 6,000-character request limit. Select fewer proteins.');
      const transcript:AssistantMessage[]=[...messages,{role:'user',content:question}];
      // Avoid letting earlier hallucinated assistant messages override newly verified annotation.
      const requestMessages:AssistantMessage[]=fetched?[{role:'user',content:question}]:transcript.slice(-10);
      const validation=validateAssistantMessages(requestMessages);
      if(validation)throw new Error(validation);
      setMessages(transcript);setDraft('');
      const requestId=crypto.randomUUID();
      if(provider==='ollama'&&isTauri()){
        unlisten=await listen<{requestId:string;text:string}>('opendia-assistant-token',event=>{
          if(event.payload.requestId===requestId)setStreamed(previous=>previous+event.payload.text);
        });
      }
      const chatRequest={provider,model:model.trim(),endpoint:provider==='openai_compatible'?endpoint.trim():null,
        apiKey:provider==='openai_compatible'?apiKey:null,messages:requestMessages,context:content,
        maxOutputTokens:provider==='ollama'?maxOutputTokens:null};
      const answer= isTauri()?await invoke<string>('assistant_chat',{request:chatRequest,requestId})
        :await browserAssistantChat(chatRequest);
      // Capture the source array before entering the state callback (TS null narrowing).
      const sourceUrls=fetched?.sourceUrls;
      if(sourceUrls)setAnswerSources(previous=>({...previous,[transcript.length]:sourceUrls}));
      setMessages(previous=>[...previous,{role:'assistant',content:answer}]);setStreamed('');
    }catch(e){setError(`${String(e)}${provider==='ollama'&&streamed?' Partial text above is unfinished.':''}`);}
    finally{unlisten?.();setLookupStatus('');setBiologyBusy(false);setPending(false);}
  }
  function send(){
    if(pending||biologyBusy||pulling||permissionOpen||!draft.trim())return;
    if(provider==='ollama'&&installed.length&&!installed.includes(model.trim())){
      setError('The selected Ollama model is not installed. Use Download model first.');return;
    }
    const groundedWithoutRows=planBiologyLookup(draft,messages,'');
    if(evidencePolicy==='ask'&&result&&(!groundedWithoutRows||groundedWithoutRows.kind==='unresolved')){setPermissionOpen(true);return;}
    void transmit(evidencePolicy==='allow_read_only');
  }
  async function copyConversation(){
    try{await navigator.clipboard.writeText(messages.map((m,i)=>`${m.role.toUpperCase()}: ${m.content}${answerSources[i]?.length?'\nSources: '+answerSources[i].join(', '):''}`).join('\n\n'));setCopied(true);}
    catch(e){setError(String(e));}
  }
  const unavailable=provider==='ollama'&&model.trim()&&!installed.includes(model.trim());
  return <div className="content assistant-workspace">
    <div className="page-head"><div><p className="eyebrow">OPTIONAL AI ASSISTANT</p><h1>Scientific assistant</h1>
      <p>Ask about OpenDIA settings, logs and result summaries. Your local scientific engine remains the source of truth.</p></div></div>
    <section className="work-card assistant-config">
      <div className="assistant-config-head"><Bot size={19}/><strong>Model connection</strong><span className="muted small">Connects to Ollama for discovery, and to your model when you send</span></div>
      <div className="assistant-model-fields" data-tour="assistant-model">
        <label>Provider<select aria-label="AI provider" value={provider} disabled={pending||pulling} onChange={e=>selectProvider(e.target.value as AssistantProvider)}>
          <option value="ollama">Ollama (local device)</option><option value="openai_compatible">OpenAI HTTPS API (cloud)</option>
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
          <label className="assistant-endpoint">HTTPS chat completions URL<input aria-label="AI HTTPS endpoint" type="url" spellCheck={false} value={endpoint} disabled={pending||!isTauri()} onChange={e=>setEndpoint(e.target.value)}/></label>
          <label className="assistant-key">API key (this session only)<input aria-label="AI API key" type="password" autoComplete="off" spellCheck={false} value={apiKey} disabled={pending} onChange={e=>setApiKey(e.target.value)} placeholder="Bearer token"/></label>
        </>}
      </div>
      {provider==='ollama'&&<OllamaSetup onReady={()=>{void refreshModels();}}/>}
      {!isTauri()&&provider==='openai_compatible'&&<p className="muted small">Cloud chat uses only the official OpenAI HTTPS endpoint via this localhost service. Your chat and explicitly selected context leave your computer; the API key is used for this request and is never stored. Other arbitrary compatible endpoints remain desktop-only.</p>}
      {!isTauri()&&provider==='ollama'&&<p className="muted small">Browser chat uses Ollama running on the same machine as the OpenDIA service. <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">Download Ollama</a> and start its local service before refreshing models. No model output is sent to an external AI service.</p>}
      {provider==='ollama'&&<div className="assistant-output-setting" data-tour="assistant-output"><label>Response length
        <select aria-label="Ollama response length" value={maxOutputTokens} disabled={pending||pulling} onChange={e=>setMaxOutputTokens(Number(e.target.value) as 512|1024|2048)}>
          <option value={512}>Brief (512 tokens)</option>
          <option value={1024}>Standard (1,024 tokens)</option>
          <option value={2048}>Detailed (2,048 tokens)</option>
        </select></label><span className="muted small">Longer answers take more time; local Ollama still has a five-minute request timeout.</span></div>}
      {provider==='ollama'&&<p className="muted small" role="status">{modelNotice||'Checking installed models on local Ollama…'}</p>}
      <p className="muted small">{provider==='ollama'?'Ollama uses 127.0.0.1:11434. Download requires explicit confirmation; no cloud chat provider is contacted.':'Cloud mode sends your conversation and explicitly authorised context to the configured HTTPS endpoint.'}</p>
      <div className="assistant-context-header"><strong>Optional context</strong><span className="muted small">Preview exactly what is attached to each request</span></div>
      <div className="assistant-context-switches" data-tour="assistant-context">
        <label><input type="checkbox" checked={options.analysis} disabled={pending} onChange={e=>setOptions(o=>({...o,analysis:e.target.checked}))}/> Current analysis settings (no paths)</label>
        <label><input type="checkbox" checked={options.results} disabled={pending||!result} onChange={e=>setOptions(o=>({...o,results:e.target.checked}))}/> Exported result summary{!result?' (not loaded)':''}</label>
        <label><input type="checkbox" checked={options.logs} disabled={pending||!logs.length} onChange={e=>setOptions(o=>({...o,logs:e.target.checked}))}/> Recent session logs (may contain paths)</label>
      </div>
      <div className="assistant-evidence-policy" data-tour="assistant-permission"><label>Record-level results access
        <select aria-label="Results evidence permission" value={evidencePolicy} disabled={pending} onChange={e=>setEvidencePolicy(e.target.value as EvidencePolicy)}>
          <option value="off">Strict — no feature records</option>
          <option value="ask">Ask permission for each message</option>
          <option value="allow_read_only">Allow read-only TSV evidence (this session)</option>
        </select></label><span className="muted small">Loaded Results TSV only; top protein-associated feature q-values. No arbitrary file access, command execution or protein-level FDR claims.</span></div>
      <div className="assistant-biology" data-tour="assistant-biology">
        <div className="assistant-context-header"><strong>Automatic biological research</strong><span className="muted small">Fixed UniProt / STRING APIs · read-only · explicit consent per lookup</span></div>
        <label className="assistant-auto-lookup"><input type="checkbox" checked={autoBiology} disabled={pending||!isTauri()} onChange={event=>setAutoBiology(event.target.checked)}/> Automatically resolve proteins from my question or authorised Results evidence, then ask permission to retrieve sourced annotations.</label>
        <p className="muted small">{!isTauri()&&"Automatic UniProt/STRING retrieval is not yet connected to the browser; source-dependent questions fail closed. "}The Assistant never treats alphabetical tied feature q-values as a unique protein ranking. Database evidence is retrieved before inference, and previous unsourced model claims are excluded from the new request.</p>
        <label className="assistant-taxon">STRING taxonomy (NCBI): <input aria-label="Automatic STRING species taxon" value={biologyTaxon} disabled={pending||biologyBusy} onChange={e=>setBiologyTaxon(e.target.value)} inputMode="numeric"/> <span className="muted small">Default 9606 (human); verify for your dataset before approval.</span></label>
        {lookupStatus&&<p className="muted small" role="status">{lookupStatus}</p>}
      </div>
      <details className="assistant-context-preview"><summary>Context preview <ChevronDown size={14}/></summary><pre>{sharedContext||'No application context selected. Only your messages will be sent.'}{evidencePolicy==='ask'&&result?'\n\nRecord-level evidence requires explicit approval before each send.':''}</pre></details>
    </section>
    <section className="work-card assistant-chat" data-tour="assistant-chat">
      <div className="assistant-chat-heading"><div><h2>Conversation</h2><span className="muted small">Session only · read-only · AI suggestions never run commands</span></div>
        <div className="assistant-actions"><button type="button" className="button secondary small-btn" disabled={!messages.length} onClick={()=>void copyConversation()}>{copied?<Check size={14}/>:<ClipboardCopy size={14}/>} {copied?'Copied':'Copy'}</button>
        <button type="button" className="button secondary small-btn" disabled={pending||!messages.length} onClick={()=>{setMessages([]);setAnswerSources({});setError('');setCopied(false);}}><Trash2 size={14}/> Clear</button></div></div>
      <div className="assistant-conversation" role="log" aria-live="polite">
        {!messages.length&&<div className="assistant-welcome"><Bot size={30}/><h3>What would you like to explore?</h3><p>Optional context is sent only as permitted.</p>
          <div className="assistant-suggestions">{['Explain m-score, d-score and rank-1 q-values','Which protein labels have the lowest associated feature q-values in my loaded results?','What should I check before trusting an FDR curve?'].map(q=><button type="button" key={q} disabled={pending} onClick={()=>setDraft(q)}>{q}</button>)}</div></div>}
        {messages.map((m,i)=><div className={`assistant-message assistant-${m.role}`} key={i}><div className="assistant-role">{m.role==='user'?'You':'AI assistant'}</div>{m.role==='assistant'?<><AssistantMarkdown text={m.content}/>{(answerSources[i]?.length??0)>0&&<div className="assistant-answer-sources"><strong>Sources consulted (model interpretation unverified):</strong> {answerSources[i].map(url=><a key={url} href={url} target="_blank" rel="noopener noreferrer">{url}</a>)}</div>}</>:<div>{m.content}</div>}</div>)}
        {(pending||streamed)&&<div className="assistant-message assistant-assistant assistant-partial" aria-live="off">
          <div className="assistant-role">{pending?'AI assistant · generating':'AI assistant · incomplete response'}</div>
          {streamed?<AssistantMarkdown text={streamed}/>:<div className="assistant-thinking"><LoaderCircle className="spin" size={16}/> {lookupStatus||`Waiting for ${provider==='ollama'?(isTauri()?'first local token':'local Ollama response'):'cloud model'}…`}</div>}
        </div>}
        <div ref={endRef}/>
      </div>
      {error&&<p className="inline-error assistant-error" role="alert"><TriangleAlert size={15}/> {error}</p>}
      <div className="assistant-compose"><textarea aria-label="Ask the scientific assistant" rows={3} maxLength={4000} value={draft} disabled={pending||permissionOpen} placeholder="Ask about OpenDIA or your explicitly authorised results…" onChange={e=>setDraft(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();send();}}}/>
        <button type="button" className="button primary" disabled={!draft.trim()||pending||pulling||permissionOpen||!model.trim()} onClick={send}><Send size={15}/> Send</button></div>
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
