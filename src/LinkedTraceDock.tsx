import {useEffect,useMemo,useState} from 'react';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {Activity,ChevronDown,Columns2,ExternalLink} from 'lucide-react';
import {WebviewWindow} from '@tauri-apps/api/webviewWindow';
import type {ResultColumn} from './results.ts';
import TracePlot from './TracePlot.tsx';
import type {TraceResponse} from './TracePlot.tsx';
import {traceFileForRun,traceRequest,type TraceArtifact} from './traceLink.ts';

type Kind='xic'|'xim';
type Slot={result:TraceResponse|null;message:string;loading:boolean};
const empty=():Slot=>({result:null,message:'',loading:false});

/** Persistent per-feature dock: trace identity is verified in Rust, not inferred here. */
export type DockSelection={root:string;columns:ResultColumn[];cells:string[];enabled:boolean};
export default function LinkedTraceDock({root,columns,cells,enabled,popup=false}:DockSelection&{popup?:boolean}) {
  const [popoutError,setPopoutError]=useState('');
  const [files,setFiles]=useState<TraceArtifact[]>([]);
  const [discoveryError,setDiscoveryError]=useState('');
  const [open,setOpen]=useState(true);
  const [sideBySide,setSideBySide]=useState(true);
  const [slots,setSlots]=useState<{xic:Slot;xim:Slot}>({xic:empty(),xim:empty()});
  const selection=useMemo(()=>traceRequest(columns,cells),[columns,cells]);
  const request=selection.request;
  const identityKey=JSON.stringify(request);
  useEffect(()=>{
    if(!enabled||!root||!isTauri())return;
    let cancelled=false;
    setFiles([]);setDiscoveryError('');
    void invoke<TraceArtifact[]>('discover_saved_traces',{outputDir:root})
      .then(result=>{if(!cancelled)setFiles(result);})
      .catch(error=>{if(!cancelled)setDiscoveryError(String(error));});
    return ()=>{cancelled=true;};
  },[root,enabled]);
  useEffect(()=>{
    let cancelled=false;
    setSlots({xic:empty(),xim:empty()});
    if(!enabled||!isTauri()||!request||!files.length)return;
    // XIC and XIM resolve independently. Slow XIM scans do not hold the XIC chart hostage.
    const load=(kind:Kind)=>{
      const found=traceFileForRun(files,request.run,kind);
      if(!found.file){setSlots(prev=>({...prev,[kind]:{result:null,message:found.error,loading:false}}));return;}
      setSlots(prev=>({...prev,[kind]:{result:null,message:'',loading:true}}));
      void invoke<TraceResponse>('read_linked_traces',{
        path:found.file.path,run:request.run,precursorId:request.precursorId,
        modifiedSequence:request.modifiedSequence,precursorCharge:request.precursorCharge,
        featureId:request.featureId,limit:16,
      }).then(result=>{
        if(!cancelled)setSlots(prev=>({...prev,[kind]:{result,message:result.matchedRows?found.file!.name:`No exact matching trace rows in ${found.file!.name}.`,loading:false}}));
      }).catch(error=>{
        if(!cancelled)setSlots(prev=>({...prev,[kind]:{result:null,message:`${found.file!.name}: ${String(error)}`,loading:false}}));
      });
    };
    load('xic');load('xim');
    return ()=>{cancelled=true;};
  },[root,files,enabled,identityKey]);
  function popout(){
    if(!isTauri())return;
    setPopoutError('');
    const payload:DockSelection={root,columns,cells,enabled};
    // Separate native, OS-draggable/resizable window. It independently reads the same verified traces.
    const viewer=new WebviewWindow(`trace-inspector-${Date.now()}`,{
      url:`index.html?traceInspector=${encodeURIComponent(JSON.stringify(payload))}`,
      title:'OpenDIA · Feature chromatograms & mobilograms', width:1220,height:780,minWidth:620,minHeight:420,
    });
    void viewer.once('tauri://error',event=>setPopoutError(String(event.payload)));
  }
  const available=(['xic','xim'] as const).filter(kind=>traceFileForRun(files,request?.run??'',kind).file!==null);
  const both=available.length===2;
  const kinds:Kind[]=['xic','xim'];
  return <section className="work-card linked-trace-dock" aria-label="Selected feature chromatograms">
    <div className="linked-trace-head">
      <button type="button" className="linked-trace-collapse" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><ChevronDown size={17} className={open?'':'collapsed'}/><Activity size={17}/><strong>Selected feature · chromatograms &amp; mobilograms</strong></button>
      <div className="linked-trace-head-actions">
        {!popup&&<button type="button" className="linked-view-toggle" onClick={popout} disabled={!isTauri()||!request} title="Open a movable, resizable native window"><ExternalLink size={15}/> Pop out</button>}
        <span className="muted small">{popup?'Native window · resize or move with the title bar':'Saved OpenDIA extraction · drag bottom edge to resize'}</span>
      </div>
    </div>
    {popoutError&&<p className="inline-error" role="alert">Cannot open inspector window: {popoutError}</p>}
    {open&&<div className="linked-trace-body">
      {(!root||!enabled)&&<p className="muted small">Load results from an analysis output directory to link saved traces. Manual viewing is available in Chromatograms.</p>}
      {selection.error&&<p className="muted small">{selection.error}</p>}
      {discoveryError&&<p className="inline-error" role="alert">Cannot discover traces: {discoveryError}</p>}
      {enabled&&request&&<>
        <div className="linked-trace-context"><p className="muted small" title={request.run}>Run: {request.run} · {request.precursorId!==null?`precursor ${request.precursorId}`:`${request.modifiedSequence} · z=${request.precursorCharge}`} · {request.featureId!==null?`feature ${request.featureId}`:'precursor-level traces; feature apex unverified'}</p>
          {both&&<button type="button" className="linked-view-toggle" aria-pressed={sideBySide} onClick={()=>setSideBySide(v=>!v)}><Columns2 size={15}/>{sideBySide?'Side by side':'Stacked charts'}</button>}
        </div>
        <div className={`linked-trace-grid ${both&&sideBySide?'is-dual':''}`}>
          {kinds.map(kind=>{
            const slot=slots[kind];
            return <div className="linked-trace-panel" key={kind}>
              <div className="linked-trace-panel-heading">{kind==='xic'?'Chromatograms (XIC)':'Mobilograms (XIM)'}</div>
              {slot.result?.traces.length?<TracePlot result={slot.result} compact={both&&sideBySide}/>:slot.loading?<p className="muted small" role="status">Reading {kind.toUpperCase()} identities and traces…</p>:
                <p className="muted small">{slot.message||'No verified saved trace loaded.'}</p>}
              {(slot.result?.traces.length ?? 0)>0&&<p className="muted small trace-file-provenance" title={slot.message}>{slot.message}</p>}
            </div>;
          })}
        </div>
      </>}
    </div>}
  </section>;
}
