import {useEffect,useMemo,useState} from 'react';
import {isTauri} from '@tauri-apps/api/core';
import {scienceInvoke} from './scienceService.ts';
import {Activity,ChevronDown,Columns2,ExternalLink} from 'lucide-react';
import {WebviewWindow} from '@tauri-apps/api/webviewWindow';
import type {ResultColumn} from './results.ts';
import TracePlot,{TraceLegend,traceKeys,ionLabel} from './TracePlot.tsx';
import type {TraceResponse} from './TracePlot.tsx';
import {traceFileForRun,traceRequest,selectedFeaturePeak,selectedFeatureImPeak,type TraceArtifact} from './traceLink.ts';

type Kind='xic'|'xim';
type Slot={result:TraceResponse|null;message:string;loading:boolean};
const empty=():Slot=>({result:null,message:'',loading:false});

/** Persistent per-feature dock: trace identity is verified in Rust, not inferred here. */
export type DockSelection={root:string;columns:ResultColumn[];cells:string[];enabled:boolean;scienceAvailable?:boolean};
export default function LinkedTraceDock({root,columns,cells,enabled,scienceAvailable=false,popup=false}:DockSelection&{popup?:boolean}) {
  const [popoutError,setPopoutError]=useState('');
  const [files,setFiles]=useState<TraceArtifact[]>([]);
  const [discoveryError,setDiscoveryError]=useState('');
  const [open,setOpen]=useState(true);
  const [sideBySide,setSideBySide]=useState(true);
  const [hiddenIons,setHiddenIons]=useState<string[]>([]);
  const [focusedIon,setFocusedIon]=useState<string|null>(null);
  const [hoveredIon,setHoveredIon]=useState<string|null>(null);
  const [slots,setSlots]=useState<{xic:Slot;xim:Slot}>({xic:empty(),xim:empty()});
  const selection=useMemo(()=>traceRequest(columns,cells),[columns,cells]);
  const request=selection.request;
  const featurePeak=useMemo(()=>selectedFeaturePeak(columns,cells),[columns,cells]);
  const mobilityPeak=useMemo(()=>selectedFeatureImPeak(columns,cells),[columns,cells]);
  const identityKey=JSON.stringify(request);
  useEffect(()=>{setHiddenIons([]);setFocusedIon(null);setHoveredIon(null);},[identityKey]);
  useEffect(()=>{
    if(!enabled||!root||!(isTauri()||scienceAvailable))return;
    let cancelled=false;
    setFiles([]);setDiscoveryError('');
    void scienceInvoke<TraceArtifact[]>('discover_saved_traces',{outputDir:root})
      .then(result=>{if(!cancelled)setFiles(result);})
      .catch(error=>{if(!cancelled)setDiscoveryError(String(error));});
    return ()=>{cancelled=true;};
  },[root,enabled,scienceAvailable]);
  useEffect(()=>{
    let cancelled=false;
    setSlots({xic:empty(),xim:empty()});
    if(!enabled||!(isTauri()||scienceAvailable)||!request||!files.length)return;
    // XIC and XIM resolve independently. Slow XIM scans do not hold the XIC chart hostage.
    const load=(kind:Kind)=>{
      const found=traceFileForRun(files,request.run,kind);
      if(!found.file){setSlots(prev=>({...prev,[kind]:{result:null,message:found.error,loading:false}}));return;}
      setSlots(prev=>({...prev,[kind]:{result:null,message:'',loading:true}}));
      void scienceInvoke<TraceResponse>('read_linked_traces',{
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
  },[root,files,enabled,identityKey,scienceAvailable]);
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
  const showXim=Boolean(slots.xim.loading||slots.xim.result?.traces.length);
  const both=Boolean(slots.xic.result?.traces.length && slots.xim.result?.traces.length);
  const kinds:Kind[]=showXim?['xic','xim']:['xic'];
  const allTraces=[...(slots.xic.result?.traces??[]),...(slots.xim.result?.traces??[])];
  const keys=traceKeys(allTraces);
  // Multiple saved rows with one annotation are grouped in the legend, NEVER discarded.
  // Counts reflect the largest multiplicity *within* one modality, not XIC + XIM combined.
  const counts:Record<string,number>={};
  for(const kind of kinds){const inKind:Record<string,number>={};for(const trace of slots[kind].result?.traces??[]){const key=ionLabel(trace.label);inKind[key]=(inKind[key]??0)+1;}for(const [key,count] of Object.entries(inKind))counts[key]=Math.max(counts[key]??0,count);}
  const legend={keys,hidden:hiddenIons,focused:focusedIon,hovered:hoveredIon,
    toggle:(key:string)=>setHiddenIons(old=>old.includes(key)?old.filter(v=>v!==key):[...old,key]),
    focus:(key:string)=>setFocusedIon(old=>old===key?null:key),hover:setHoveredIon};
  const peptideColumn=columns.findIndex(c=>c.kind==='peptide');
  const peptide=request?.modifiedSequence??(peptideColumn>=0?cells[peptideColumn]:null);
  const charge=request?.precursorCharge??(columns.findIndex(c=>c.kind==='charge')>=0?cells[columns.findIndex(c=>c.kind==='charge')]:null);
  const plotTitle=`${peptide??'Selected precursor'}${charge?` · ${charge}+`:''}`;

  return <section className="work-card linked-trace-dock" aria-label="Selected feature chromatograms">
    <div className="linked-trace-head">
      <button type="button" className="linked-trace-collapse" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><ChevronDown size={17} className={open?'':'collapsed'}/><Activity size={17}/><strong>Selected feature · chromatograms &amp; mobilograms</strong></button>
      <div className="linked-trace-head-actions">
        {!popup&&<button type="button" className="linked-view-toggle" onClick={popout} disabled={!isTauri()||!request} title="Open a movable, resizable native window"><ExternalLink size={15}/> Pop out</button>}
        <span className="muted small">{popup?'Native window · resize or move with the title bar':'Saved OpenDIA extraction · drag bottom edge to resize'}</span>
      </div>
    </div>
    {popoutError&&<p className="inline-error" role="alert">Cannot open inspector window: {popoutError}</p>}
    {open&&<div className={`linked-trace-body ${!both?'is-single':''}`}>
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
              <div className="linked-trace-panel-heading"><Activity size={16}/>{kind==='xic'?'Extracted ion chromatograms':'Ion mobilograms'}</div>
              {slot.result?.traces.length?<TracePlot result={slot.result} compact={both&&sideBySide} title={plotTitle} legend={legend} peak={kind==='xic'?featurePeak:mobilityPeak}/>:slot.loading?<p className="muted small" role="status">Reading {kind.toUpperCase()} identities and traces…</p>:
                <p className="muted small">{slot.message||'No verified saved trace loaded.'}</p>}
              {(slot.result?.traces.length ?? 0)>0&&<p className="muted small trace-file-provenance" title={slot.message}>{slot.message}</p>}
            </div>;
          })}
        </div>
        {allTraces.length>0&&<div className="shared-trace-legend"><p className="muted small">Shared ion legend · click an ion to focus; eye to hide in both charts. ×n means multiple saved rows share an annotation within a chart, not necessarily duplicate data.</p><TraceLegend traces={allTraces} controls={legend} counts={counts}/></div>}
      </>}
    </div>}
  </section>;
}
