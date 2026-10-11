import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { Bot, Check, ChevronDown, ClipboardCopy, Download, LoaderCircle, RefreshCcw, Send, Trash2, TriangleAlert } from 'lucide-react';
import type { AnalysisConfig } from './command.ts';
import type { ResultData } from './results.ts';
import { buildAssistantContext, validateAssistantMessages, type AssistantContextOptions, type AssistantMessage, type AssistantProvider } from './assistant.ts';
import { assistantRequestContext, proteinFeatureEvidence, type EvidencePolicy } from './assistantEvidence.ts';
import AssistantMarkdown from './AssistantMarkdown.tsx';
import { planBiologyLookup } from './assistantBiologyPlan.ts';

type Props = {config:AnalysisConfig; status:string; result:ResultData|null; logs:string[]};
type BiologyEvidence = {text:string; sourceUrls:string[]};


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
  const [streamed,setStreamed] = useState('');
  const [biologyMode,setBiologyMode] = useState<'uniprot'|'string'>('uniprot');
  const [biologyIds,setBiologyIds] = useState('');
  const [biologyTaxon,setBiologyTaxon] = useState('9606');
  const [biologyBusy,setBiologyBusy] = useState(false);
  const [biologyResult,setBiologyResult] = useState<BiologyEvidence|null>(null);
  const [biologyResultSource,setBiologyResultSource] = useState<'manual'|'automatic'|null>(null);
  const [biologyInclude,setBiologyInclude] = useState(true);
  const [biologyError,setBiologyError] = useState('');
  const [autoBiology,setAutoBiology] = useState(true);
  const [lookupStatus,setLookupStatus] = useState('');
  const [answerSources,setAnswerSources] = useState<Record<number,string[]>>({});
  const [error,setError] = useState('');
  const [copied,setCopied] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const permissionCancelRef = useRef<HTMLButtonElement>(null);
  const basicContext = useMemo(()=>buildAssistantContext(config,status,result,logs,options),[config,status,result,logs,options]);
  const evidence = useMemo(()=>proteinFeatureEvidence(result),[result]);
  const scientificEvidence = [evidencePolicy==='off'||!result?'':evidence,biologyInclude?biologyResult?.text??'':''].filter(Boolean).join('\n\n');
  const sharedContext = assistantRequestContext(basicContext,scientificEvidence);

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
    setProvider(next);setMessages([]);setAnswerSources({});setApiKey('');setModel(next==='ollama'?'':'gpt-4.1-mini');
    setCustomModel(false);setError('');setPermissionOpen(false);setBiologyResult(null);setBiologyResultSource(null);setBiologyInclude(false);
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
  async function lookupBiology(){
    if(!isTauri()||biologyBusy||pending)return;
    const ids=biologyIds.trim();
    const species=Number(biologyTaxon);
    if(!ids){setBiologyError('Enter a UniProt accession or up to 10 identifiers.');return;}
    if(biologyMode==='string'&&(!Number.isSafeInteger(species)||species<1||species>100_000_000)){
      setBiologyError('Enter a valid NCBI taxonomy identifier.');return;
    }
    const service=biologyMode==='uniprot'?'UniProt':'STRING';
    const permission=`Look up ${ids} at ${service}?\n\nThis sends the identifier(s)${biologyMode==='string'?` and taxonomy ${species}`:''} to the public ${service} website. It does not upload raw spectra, feature rows or analysis filenames.`;
    if(!window.confirm(permission))return;
    setBiologyBusy(true);setBiologyError('');setBiologyResult(null);
    try {
      const answer=await invoke<BiologyEvidence>('assistant_biology_lookup',{
        mode:biologyMode,identifiers:ids,species:biologyMode==='string'?species:null,
      });
      setBiologyResult(answer);setBiologyResultSource('manual');setBiologyInclude(true);
    }catch(e){setBiologyError(String(e));}
    finally{setBiologyBusy(false);}
  }
  async function transmit(withEvidence:boolean){
    const question=draft.trim();
    const potentialPlan=planBiologyLookup(question,messages,withEvidence?evidence:'');
    const manualEvidenceReady=biologyResultSource==='manual'&&biologyInclude&&biologyResult!==null;
    const plan=autoBiology&&!manualEvidenceReady?potentialPlan:null;
    if(!autoBiology&&potentialPlan&&!manualEvidenceReady){
      setPermissionOpen(false);setError('Biological identity or function requires sourced evidence. Enable automatic research or fetch a manual UniProt/STRING annotation first.');return;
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
        setBiologyResult(fetched);setBiologyResultSource('automatic');setBiologyInclude(true);setLookupStatus('');setBiologyBusy(false);
      }
      // A new lookup always replaces prior annotations. Never mix evidence for different proteins.
      const selectedEvidence=[withEvidence&&result?evidence:'',fetched?.text??(biologyResultSource==='manual'&&biologyInclude?biologyResult?.text??'':'')].filter(Boolean).join('\n\n');
      const content=assistantRequestContext(basicContext,selectedEvidence);
      if(content.length>6000)throw new Error('Verified evidence exceeds the 6,000-character request limit. Select fewer proteins.');
      const transcript:AssistantMessage[]=[...messages,{role:'user',content:question}];
      // Avoid letting earlier hallucinated assistant messages override newly verified annotation.
      const requestMessages:AssistantMessage[]=fetched?[{role:'user',content:question}]:transcript.slice(-10);
      const validation=validateAssistantMessages(requestMessages);
      if(validation)throw new Error(validation);
      setMessages(transcript);setDraft('');
      const requestId=crypto.randomUUID();
      if(provider==='ollama'){
        unlisten=await listen<{requestId:string;text:string}>('opendia-assistant-token',event=>{
          if(event.payload.requestId===requestId)setStreamed(previous=>previous+event.payload.text);
        });
      }
      const answer=await invoke<string>('assistant_chat',{request:{provider,model:model.trim(),endpoint:provider==='openai_compatible'?endpoint.trim():null,
        apiKey:provider==='openai_compatible'?apiKey:null,messages:requestMessages,context:content},requestId});
      if(fetched)setAnswerSources(previous=>({...previous,[transcript.length]:fetched.sourceUrls}));
      setMessages(previous=>[...previous,{role:'assistant',content:answer}]);setStreamed('');
    }catch(e){setError(`${String(e)}${provider==='ollama'&&streamed?' Partial text above is unfinished.':''}`);}
    finally{unlisten?.();setLookupStatus('');setBiologyBusy(false);setPending(false);}
  }
  function send(){
    if(pending||biologyBusy||pulling||permissionOpen||!draft.trim())return;
    if(!isTauri()){setError('Native AI networking requires the OpenDIA desktop app.');return;}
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
      <div className="assistant-biology">
        <div className="assistant-context-header"><strong>Automatic biological research</strong><span className="muted small">Fixed UniProt / STRING APIs · read-only · explicit consent per lookup</span></div>
        <label className="assistant-auto-lookup"><input type="checkbox" checked={autoBiology} disabled={pending} onChange={event=>setAutoBiology(event.target.checked)}/> Automatically resolve proteins from my question or authorised Results evidence, then ask permission to retrieve sourced annotations.</label>
        <p className="muted small">The Assistant never treats alphabetical tied feature q-values as a unique protein ranking. Database evidence is retrieved before inference, and previous unsourced model claims are excluded from the new request.</p>
        <label className="assistant-taxon">STRING taxonomy (NCBI): <input aria-label="Automatic STRING species taxon" value={biologyTaxon} disabled={pending||biologyBusy} onChange={e=>setBiologyTaxon(e.target.value)} inputMode="numeric"/> <span className="muted small">Default 9606 (human); verify for your dataset before approval.</span></label>
        <details className="assistant-manual-biology"><summary>Manual protein lookup (optional)</summary>
        <div className="assistant-biology-fields">
          <label>Source<select aria-label="Biology source" disabled={pending||biologyBusy} value={biologyMode} onChange={e=>{setBiologyMode(e.target.value as 'uniprot'|'string');setBiologyResult(null);}}>
            <option value="uniprot">UniProt protein function</option><option value="string">STRING associations / network</option>
          </select></label>
          <label>{biologyMode==='uniprot'?'UniProt accession':'1–10 protein identifiers (comma-separated)'}
            <input aria-label="Biology identifiers" disabled={pending||biologyBusy} spellCheck={false} placeholder={biologyMode==='uniprot'?'e.g. A0AVT1':'e.g. A0AVT1, P05067'} value={biologyIds} onChange={e=>{setBiologyIds(e.target.value);setBiologyResult(null);}}/></label>
          {biologyMode==='string'&&<label>NCBI species taxon<input aria-label="STRING species taxon" disabled={pending||biologyBusy} value={biologyTaxon} onChange={e=>{setBiologyTaxon(e.target.value);setBiologyResult(null);}} inputMode="numeric"/></label>}
          <button type="button" className="button secondary small-btn" disabled={pending||biologyBusy||!biologyIds.trim()} onClick={()=>void lookupBiology()}>{biologyBusy?'Looking up…':'Fetch sourced evidence'}</button>
        </div>
        <p className="muted small">Manual lookups also require confirmation. STRING associations are not necessarily physical interactions; verify taxonomy. No general browser, arbitrary URL requests, or file access.</p>
        </details>
        {lookupStatus&&<p className="muted small" role="status">{lookupStatus}</p>}
        {biologyError&&<p className="inline-error" role="alert">{biologyError}</p>}
        {biologyResult&&<div className="assistant-biology-evidence">
          <div className="assistant-biology-evidence-head"><strong>Fetched database evidence</strong>{biologyResultSource==='manual'?<label><input type="checkbox" disabled={pending} checked={biologyInclude} onChange={e=>setBiologyInclude(e.target.checked)}/> Include in next AI request</label>:<span className="muted small">Used for the associated question only; future automatic lookups refresh it</span>}</div>
          <pre>{biologyResult.text}</pre>
          <div className="assistant-biology-links">{biologyResult.sourceUrls.map(url=><a key={url} href={url} target="_blank" rel="noopener noreferrer">{url}</a>)}</div>
        </div>}
      </div>
      <details className="assistant-context-preview"><summary>Context preview <ChevronDown size={14}/></summary><pre>{sharedContext||'No application context selected. Only your messages will be sent.'}{evidencePolicy==='ask'&&result?'\n\nRecord-level evidence requires explicit approval before each send.':''}</pre></details>
    </section>
    <section className="work-card assistant-chat">
      <div className="assistant-chat-heading"><div><h2>Conversation</h2><span className="muted small">Session only · read-only · AI suggestions never run commands</span></div>
        <div className="assistant-actions"><button type="button" className="button secondary small-btn" disabled={!messages.length} onClick={()=>void copyConversation()}>{copied?<Check size={14}/>:<ClipboardCopy size={14}/>} {copied?'Copied':'Copy'}</button>
        <button type="button" className="button secondary small-btn" disabled={pending||!messages.length} onClick={()=>{setMessages([]);setAnswerSources({});setError('');setCopied(false);}}><Trash2 size={14}/> Clear</button></div></div>
      <div className="assistant-conversation" role="log" aria-live="polite">
        {!messages.length&&<div className="assistant-welcome"><Bot size={30}/><h3>What would you like to explore?</h3><p>Optional context is sent only as permitted.</p>
          <div className="assistant-suggestions">{['Explain m-score, d-score and rank-1 q-values','Which protein labels have the lowest associated feature q-values in my loaded results?','What should I check before trusting an FDR curve?'].map(q=><button type="button" key={q} disabled={pending} onClick={()=>setDraft(q)}>{q}</button>)}</div></div>}
        {messages.map((m,i)=><div className={`assistant-message assistant-${m.role}`} key={i}><div className="assistant-role">{m.role==='user'?'You':'AI assistant'}</div>{m.role==='assistant'?<><AssistantMarkdown text={m.content}/>{(answerSources[i]?.length??0)>0&&<div className="assistant-answer-sources"><strong>Sources consulted (model interpretation unverified):</strong> {answerSources[i].map(url=><a key={url} href={url} target="_blank" rel="noopener noreferrer">{url}</a>)}</div>}</>:<div>{m.content}</div>}</div>)}
        {(pending||streamed)&&<div className="assistant-message assistant-assistant assistant-partial" aria-live="off">
          <div className="assistant-role">{pending?'AI assistant · generating':'AI assistant · incomplete response'}</div>
          {streamed?<AssistantMarkdown text={streamed}/>:<div className="assistant-thinking"><LoaderCircle className="spin" size={16}/> {lookupStatus||`Waiting for ${provider==='ollama'?'first local token':'cloud model'}…`}</div>}
        </div>}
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
