import {useEffect,useMemo,useState} from 'react';
import {isTauri} from '@tauri-apps/api/core';
import {scienceInvoke} from './scienceService.ts';
import {Activity,ChevronDown,Columns2,ExternalLink} from 'lucide-react';
import {WebviewWindow} from '@tauri-apps/api/webviewWindow';
import type {ResultColumn} from './results.ts';
import TracePlot,{TraceLegend,traceKeys,ionLabel} from './TracePlot.tsx';
import type {TraceBounds} from './TracePlot.tsx';
import type {TraceResponse} from './TracePlot.tsx';
import type {ScoredPage} from './scoring.ts';
import {traceFileForRun,traceRequest,selectedFeaturePeak,selectedFeatureImPeak,comparableXicRuns,comparisonScoredPeak,runKey,type TraceArtifact} from './traceLink.ts';
import {relativeXic,overlayXic} from './compareXic.ts';
import PeakMapPanel from './PeakMapPanel.tsx';
import {xicFromPeakMap,ximFromPeakMap,type PeakMapResponse} from './peakMap.ts';

type Kind='xic'|'xim';
type Slot={result:TraceResponse|null;message:string;loading:boolean};
type ComparisonSlot=Slot&{identity:string};
const empty=():Slot=>({result:null,message:'',loading:false});

/** Persistent per-feature dock: trace identity is verified in Rust, not inferred here. */
export type DockSelection={root:string;columns:ResultColumn[];cells:string[];enabled:boolean;scienceAvailable?:boolean;scoringPath?:string};
export default function LinkedTraceDock({root,columns,cells,enabled,scienceAvailable=false,scoringPath="",popup=false}:DockSelection&{popup?:boolean}) {
  const [popoutError,setPopoutError]=useState('');
  const [files,setFiles]=useState<TraceArtifact[]>([]);
  const [discoveryError,setDiscoveryError]=useState('');
  const [open,setOpen]=useState(true);
  const [compare,setCompare]=useState(false);
  const [compareMode,setCompareMode]=useState<'grid'|'overlay'>('grid');
  const [intensityMode,setIntensityMode]=useState<'absolute'|'relative'>('absolute');
  const [runSearch,setRunSearch]=useState('');
  const [comparePage,setComparePage]=useState(0);
  const [overlayIon,setOverlayIon]=useState<string|null>(null);
  const [excludedRuns,setExcludedRuns]=useState<string[]>([]);
  const [comparison,setComparison]=useState<Record<string,ComparisonSlot>>({});
  const [scoredPeaks,setScoredPeaks]=useState<{key:string;page:ScoredPage|null;error:string;loading:boolean}|null>(null);
  const [sharedView,setSharedView]=useState<TraceBounds|null>(null);
  const [sideBySide,setSideBySide]=useState(true);
  const [hiddenIons,setHiddenIons]=useState<string[]>([]);
  const [focusedIon,setFocusedIon]=useState<string|null>(null);
  const [hoveredIon,setHoveredIon]=useState<string|null>(null);
  const [slots,setSlots]=useState<{xic:Slot;xim:Slot}>({xic:empty(),xim:empty()});
  const [peakMap,setPeakMap]=useState<PeakMapResponse|null>(null);
  const selection=useMemo(()=>traceRequest(columns,cells),[columns,cells]);
  const request=selection.request;
  const featurePeak=useMemo(()=>selectedFeaturePeak(columns,cells),[columns,cells]);
  const mobilityPeak=useMemo(()=>selectedFeatureImPeak(columns,cells),[columns,cells]);
  const identityKey=JSON.stringify(request);
  useEffect(()=>{setHiddenIons([]);setFocusedIon(null);setHoveredIon(null);setSharedView(null);},[identityKey]);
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
    setSlots({xic:empty(),xim:empty()});setPeakMap(null);
    if(compare||!enabled||!(isTauri()||scienceAvailable)||!request||!files.length)return;
    // OpenDIA peak map: chromatograms, mobilograms and spectra all derive from one exact XIPM read.
    const peakMapFile=traceFileForRun(files,request.run,'xipm').file;
    if(peakMapFile){
      const loading={result:null,message:'',loading:true};
      setSlots({xic:loading,xim:loading});
      void scienceInvoke<PeakMapResponse>('read_peak_map',{
        path:peakMapFile.path,run:request.run,precursorIdText:request.precursorId,modifiedSequence:request.modifiedSequence,
        precursorCharge:request.precursorCharge,featureId:request.featureId,limit:60,
      }).then(map=>{
        if(cancelled)return;
        const message=map.matchedRows?`${peakMapFile.name}${map.truncated?' · truncated at the point limit':''}`:`No peak map for this feature in ${peakMapFile.name} (peak maps hold run q-value winners within -report:peakmaps_q).`;
        setPeakMap(map.channels.length?map:null);
        setSlots({xic:{result:xicFromPeakMap(map),message,loading:false},
          xim:{result:ximFromPeakMap(map,featurePeak?{left:featurePeak.left,right:featurePeak.right}:null),message,loading:false}});
      }).catch(error=>{
        if(!cancelled)setSlots({xic:{result:null,message:`${peakMapFile.name}: ${String(error)}`,loading:false},xim:empty()});
      });
      return ()=>{cancelled=true;};
    }
    // XIC and XIM resolve independently. Slow XIM scans do not hold the XIC chart hostage.
    const load=(kind:Kind)=>{
      const found=traceFileForRun(files,request.run,kind);
      if(!found.file){setSlots(prev=>({...prev,[kind]:{result:null,message:found.error,loading:false}}));return;}
      setSlots(prev=>({...prev,[kind]:{result:null,message:'',loading:true}}));
      void scienceInvoke<TraceResponse>('read_linked_traces',{
        path:found.file.path,run:request.run,precursorIdText:request.precursorId,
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
  },[root,files,enabled,identityKey,scienceAvailable,compare]);
  // Comparison is limited to XIC artifacts in this output directory; filenames
  // are candidates, not proof of a match. Rust validates each run and precursor.
  const availableRuns=useMemo(()=>comparableXicRuns(files,request?.run??''),[files,request?.run]);
  const selectedRuns=availableRuns.filter(item=>!excludedRuns.includes(item.key));
  const comparisonKey=JSON.stringify({root,precursorId:request?.precursorId,modifiedSequence:request?.modifiedSequence,precursorCharge:request?.precursorCharge});
  const allSelectedKeys=selectedRuns.map(item=>item.key).join('\u0000');
  const manyRuns=selectedRuns.length>10;
  const pageCount=Math.max(1,Math.ceil(selectedRuns.length/10));
  const page=Math.min(comparePage,pageCount-1);
  const visibleRuns=manyRuns?selectedRuns.slice(page*10,(page+1)*10):selectedRuns;
  const searchedRuns=availableRuns.filter(entry=>entry.run.toLowerCase().includes(runSearch.trim().toLowerCase()));
  useEffect(()=>setComparePage(0),[allSelectedKeys,comparisonKey]);
  useEffect(()=>setSharedView(null),[page,comparisonKey]);
  useEffect(()=>{setComparison({});setExcludedRuns([]);setSharedView(null);},[comparisonKey]);
  // Query the existing scored index once per selected precursor. It returns bounded
  // candidate metadata, not large scientific arrays or newly inferred peak limits.
  const scoredKey=JSON.stringify({root,scoringPath,precursorId:request?.precursorId});
  useEffect(()=>{
    if(!compare||!enabled||!(isTauri()||scienceAvailable)||!scoringPath||!request?.precursorId)return;
    let cancelled=false;
    setScoredPeaks({key:scoredKey,page:null,error:'',loading:true});
    void scienceInvoke<ScoredPage>('query_scored_features',{
      query:{path:scoringPath,precursorId:request.precursorId,offset:0,limit:200,sort:'q_asc'},
    }).then(page=>{if(!cancelled)setScoredPeaks({key:scoredKey,page,error:'',loading:false});})
      .catch(error=>{if(!cancelled)setScoredPeaks({key:scoredKey,page:null,error:String(error),loading:false});});
    return ()=>{cancelled=true;};
  },[compare,enabled,scienceAvailable,scoredKey]);
  const selectedKeys=visibleRuns.map(item=>item.key).join('\u0000');
  useEffect(()=>{
    if(!compare||!enabled||!(isTauri()||scienceAvailable)||!request||!files.length)return;
    let cancelled=false;
    const runs=visibleRuns;
    setComparison(old=>{
      const next:Record<string,ComparisonSlot>={};
      for(const entry of runs){
        const prior=old[entry.key];
        next[entry.key]=entry.file
          ?prior?.identity===comparisonKey&&prior.result?prior:{identity:comparisonKey,result:null,message:'',loading:true}
          :{identity:comparisonKey,result:null,message:entry.error,loading:false};
      }
      return next;
    });
    // ponytail: Two in-flight readers and ten visible runs bound native and browser RAM.
    let cursor=0;
    const pending=runs.filter(entry=>entry.file&&!(comparison[entry.key]?.identity===comparisonKey&&comparison[entry.key]?.result));
    async function worker(){
      while(!cancelled&&cursor<pending.length){
        const entry=pending[cursor++];
        try{
          const result=await scienceInvoke<TraceResponse>('read_linked_traces',{
            path:entry.file!.path,run:entry.run,precursorIdText:request!.precursorId,
            modifiedSequence:request!.modifiedSequence,precursorCharge:request!.precursorCharge,
            // A FEATURE_ID belongs to its own run; never borrow the selected run's ID.
            featureId:null,limit:16,
          });
          if(!cancelled)setComparison(old=>({...old,[entry.key]:{
            identity:comparisonKey,result,message:result.matchedRows?entry.file!.name:`No matching precursor in ${entry.file!.name}.`,loading:false,
          }}));
        }catch(error){
          if(!cancelled)setComparison(old=>({...old,[entry.key]:{identity:comparisonKey,result:null,message:String(error),loading:false}}));
        }
      }
    }
    void Promise.all([worker(),worker()]);
    return ()=>{cancelled=true;};
  // Comparison results are reused while a run is toggled; a new precursor clears them above.
  },[compare,enabled,scienceAvailable,comparisonKey,files,selectedKeys]);
  const comparisonTraces=useMemo(()=>visibleRuns.flatMap(item=>comparison[item.key]?.identity===comparisonKey?comparison[item.key].result?.traces??[]:[]),[comparison,selectedKeys,comparisonKey]);
  const overlayChoices=useMemo(()=>traceKeys(comparisonTraces).sort(),[comparisonTraces]);
  const selectedIon=overlayIon&&overlayChoices.includes(overlayIon)?overlayIon:overlayChoices[0]??null;
  const displayByRun=useMemo(()=>Object.fromEntries(visibleRuns.flatMap(entry=>{
    const slot=comparison[entry.key];
    return slot?.identity===comparisonKey&&slot.result?[[entry.key,intensityMode==='relative'?relativeXic(slot.result):slot.result]]:[];
  })) as Record<string,TraceResponse>,[comparison,comparisonKey,selectedKeys,intensityMode]);
  const overlayResult=useMemo(()=>selectedIon?overlayXic(visibleRuns.flatMap(entry=>{
    const slot=comparison[entry.key];
    return slot?.identity===comparisonKey&&slot.result?[{run:entry.run,result:slot.result}]:[];
  }),selectedIon,intensityMode==='relative'):null,[comparison,comparisonKey,selectedKeys,selectedIon,intensityMode]);
  const comparisonDomain=useMemo(()=>{
    let min=Infinity,max=-Infinity;
    for(const trace of comparisonTraces)for(const x of trace.x){if(Number.isFinite(x)){min=Math.min(min,x);max=Math.max(max,x);}}
    return min<max?{min,max}:Number.isFinite(min)?{min:min-0.5,max:min+0.5}:null;
  },[comparisonTraces]);
  function popout(){
    if(!isTauri())return;
    setPopoutError('');
    const payload:DockSelection={root,columns,cells,enabled,scoringPath};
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
  const keys=compare?traceKeys(comparisonTraces).sort():traceKeys(allTraces);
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

  return <section className="work-card linked-trace-dock" data-tour="results-multirun" aria-label="Selected feature chromatograms">
    <div className="linked-trace-head">
      <button type="button" className="linked-trace-collapse" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><ChevronDown size={17} className={open?'':'collapsed'}/><Activity size={17}/><strong>Selected feature · chromatograms &amp; mobilograms</strong></button>
      <div className="linked-trace-head-actions">
        {!popup&&<button type="button" className="linked-view-toggle" onClick={popout} disabled={!isTauri()||!request} title="Open a movable, resizable native window"><ExternalLink size={15}/> Pop out</button>}
        <span className="muted small">{popup?'Native window · resize or move with the title bar':'Saved OpenDIA extraction · drag bottom edge to resize'}</span>
      </div>
    </div>
    {popoutError&&<p className="inline-error" role="alert">Cannot open inspector window: {popoutError}</p>}
    {open&&<div className={`linked-trace-body ${compare&&availableRuns.length>1?'is-comparison':!both?'is-single':''}`}>
      {(!root||!enabled)&&<p className="muted small">Load results from an analysis output directory to link saved traces. Manual viewing is available in Chromatograms.</p>}
      {selection.error&&<p className="muted small">{selection.error}</p>}
      {discoveryError&&<p className="inline-error" role="alert">Cannot discover traces: {discoveryError}</p>}
      {enabled&&request&&<>
        {availableRuns.length>1&&<div className="linked-compare-toggle" role="group" aria-label="Chromatogram view">
          <button type="button" className={!compare?'active':''} aria-pressed={!compare} onClick={()=>setCompare(false)}>Single run</button>
          <button type="button" className={compare?'active':''} aria-pressed={compare} onClick={()=>setCompare(true)}>Compare runs ({availableRuns.length})</button>
        </div>}
        {compare&&availableRuns.length>1?<>
          <p className="muted small">Same precursor across saved XIC runs. Measured retention time in seconds. Each run keeps its own scored feature boundaries; combined overlays do not imply a common peak boundary.</p>
          <div className="linked-compare-controls">
            <div className="linked-compare-toggle" role="group" aria-label="Comparison layout">
              <button type="button" className={compareMode==='grid'?'active':''} aria-pressed={compareMode==='grid'} onClick={()=>setCompareMode('grid')}>Small multiples</button>
              <button type="button" className={compareMode==='overlay'?'active':''} aria-pressed={compareMode==='overlay'} onClick={()=>setCompareMode('overlay')}>Overlay</button>
            </div>
            <label className="muted small">Intensity <select aria-label="Comparison intensity" value={intensityMode} onChange={event=>setIntensityMode(event.target.value as 'absolute'|'relative')}>
              <option value="absolute">Absolute intensity</option><option value="relative">Relative intensity (%)</option>
            </select></label>
          </div>
          <div className="linked-compare-chooser" role="group" aria-label="Choose XIC runs">
            <span className="muted small">{selectedRuns.length} of {availableRuns.length} runs selected</span>
            <button type="button" onClick={()=>setExcludedRuns([])}>All</button>
            <button type="button" onClick={()=>setExcludedRuns(availableRuns.map(r=>r.key))}>None</button>
            {availableRuns.length>10?<details className="linked-compare-run-picker">
              <summary>Choose runs · search</summary>
              <input type="search" aria-label="Search comparison runs" placeholder="Filter run names…" value={runSearch} onChange={event=>setRunSearch(event.target.value)}/>
              <div className="linked-compare-run-list">{searchedRuns.map(entry=><label key={entry.key} title={entry.run}>
                <input type="checkbox" checked={!excludedRuns.includes(entry.key)} onChange={event=>setExcludedRuns(old=>event.target.checked?old.filter(key=>key!==entry.key):[...old,entry.key])}/>
                <span>{entry.run}</span></label>)}
                {searchedRuns.length===0&&<span className="muted small">No matching runs.</span>}
              </div>
            </details>:<div className="linked-compare-run-list">{availableRuns.map(entry=><label key={entry.key} title={entry.run}>
              <input type="checkbox" checked={!excludedRuns.includes(entry.key)} onChange={event=>setExcludedRuns(old=>event.target.checked?old.filter(key=>key!==entry.key):[...old,entry.key])}/>
              <span>{entry.run}</span></label>)}</div>}
          </div>
          {manyRuns&&<div className="linked-compare-pagination">
            <span className="muted small">Showing runs {page*10+1}–{Math.min((page+1)*10,selectedRuns.length)} of {selectedRuns.length}. Only this page is loaded.</span>
            <button type="button" disabled={page===0} onClick={()=>setComparePage(page-1)}>Previous runs</button>
            <span className="muted small">Page {page+1}/{pageCount}</span>
            <button type="button" disabled={page>=pageCount-1} onClick={()=>setComparePage(page+1)}>Next runs</button>
          </div>}
          {selectedRuns.length===0?<p className="muted small">Choose runs to display chromatograms.</p>:compareMode==='overlay'?<div className="linked-compare-overlay">
            <label className="muted small">Fragment ion <select aria-label="Overlay fragment ion" value={selectedIon??''} disabled={!selectedIon} onChange={event=>setOverlayIon(event.target.value)}>
              {overlayChoices.map(key=><option key={key} value={key}>{key}</option>)}
            </select></label>
            {overlayResult?.traces.length?<TracePlot result={overlayResult} title={`${plotTitle} · ${selectedIon} · cross-run overlay`}
              exportName="multi-run-overlay" compactHover relativeIntensity={intensityMode==='relative'} colorKeys={visibleRuns.map(entry=>entry.run)}
              sharedX={comparisonDomain?{domain:comparisonDomain,view:sharedView,onChange:setSharedView}:undefined}/>
              :<p className="muted small" role="status">{comparisonTraces.length?'No measured traces match this fragment in the selected runs.':'Loading verified XICs for comparison…'}</p>}
            <p className="muted small">Each colour represents a run; multiple source rows with the same fragment annotation remain separate traces. Relative mode scales each run's selected fragment to its own measured maximum (100%).</p>
          </div>:<div className={`linked-compare-grid ${manyRuns?'is-stacked':''}`}>
            {visibleRuns.map(entry=>{
              const slot=comparison[entry.key]?.identity===comparisonKey?comparison[entry.key]:null;
              const selectedRun=entry.key===runKey(request.run);
              const matchedPeak=scoredPeaks?.key===scoredKey&&scoredPeaks.page
                ?comparisonScoredPeak(scoredPeaks.page,entry.run):null;
              // The selected run must retain the *selected feature's* identity:
              // a different same-precursor rank-1 candidate is not its peak.
              const sameSelectedFeature=!selectedRun||!request.featureId||matchedPeak?.featureId===request.featureId;
              const peak=selectedRun&&featurePeak?featurePeak:sameSelectedFeature?matchedPeak?.peak??null:null;
              const boundaryNote=peak
                ?selectedRun&&featurePeak?'Selected feature boundaries':`Stored rank-1 feature ${matchedPeak?.featureId}`
                :!scoringPath?'No scored workflow selected; other-run boundaries unavailable.'
                :!request.precursorId?'Exact precursor ID unavailable for scored-peak lookup.'
                :scoredPeaks?.key!==scoredKey||scoredPeaks.loading?'Checking scored feature boundaries…'
                :scoredPeaks.error?`Scored peak lookup: ${scoredPeaks.error}`
                :!sameSelectedFeature?'Selected feature differs from the scored rank-1 candidate.'
                :matchedPeak?.reason??'No verified run-specific boundaries.';
              return <div className="linked-trace-panel" key={entry.key}>
                <div className="linked-trace-panel-heading" title={entry.run}><Activity size={16}/>{entry.run}</div>
                {slot?.result?.traces.length?<TracePlot result={displayByRun[entry.key]} title={`${plotTitle} · ${entry.run}`} exportName={entry.key} legend={{...legend,keys}}
                  relativeIntensity={intensityMode==='relative'} peak={peak}
                  sharedX={comparisonDomain?{domain:comparisonDomain,view:sharedView,onChange:setSharedView}:undefined}/>
                  :<p className="muted small" role="status">{slot?.loading?'Loading verified XIC…':slot?.message||'Waiting to read saved XIC…'}</p>}
                {slot?.result?.traces.length&&<p className="muted small trace-file-provenance">{slot.message} · {slot.result.matchedRows} matched rows · {boundaryNote}</p>}
              </div>;
            })}
          </div>}
          {compareMode==='grid'&&comparisonTraces.length>0&&<div className="shared-trace-legend"><p className="muted small">Shared fragment-ion legend across runs. Colours identify fragment ions, not runs; missing ions are not synthesised.</p><TraceLegend traces={comparisonTraces} controls={{...legend,keys}}/></div>}
        </>:<>
        <div className="linked-trace-context"><p className="muted small" title={request.run}>Run: {request.run} · {request.precursorId!==null?`precursor ${request.precursorId}`:`${request.modifiedSequence} · z=${request.precursorCharge}`} · {request.featureId!==null?`feature ${request.featureId}`:'precursor-level traces; feature apex unverified'}</p>
          {both&&<button type="button" className="linked-view-toggle" aria-pressed={sideBySide} onClick={()=>setSideBySide(v=>!v)}><Columns2 size={15}/>{sideBySide?'Side by side':'Stacked charts'}</button>}
        </div>
        <div className={`linked-trace-grid ${both&&sideBySide?'is-dual':''}`}>
          {kinds.map(kind=>{
            const slot=slots[kind];
            return <div className="linked-trace-panel" key={kind}>
              <div className="linked-trace-panel-heading"><Activity size={16}/>{kind==='xic'?'Extracted ion chromatograms':'Ion mobilograms'}</div>
              {slot.result?.traces.length?<TracePlot result={slot.result} compact={both&&sideBySide} title={plotTitle} legend={legend} peak={kind==='xic'?featurePeak:peakMap?null:mobilityPeak}/>:slot.loading?<p className="muted small" role="status">Reading {kind.toUpperCase()} identities and traces…</p>:
                <p className="muted small">{slot.message||'No verified saved trace loaded.'}</p>}
              {(slot.result?.traces.length ?? 0)>0&&<p className="muted small trace-file-provenance" title={slot.message}>{slot.message}</p>}
            </div>;
          })}
        </div>
        {peakMap&&<PeakMapPanel map={peakMap} peak={featurePeak?{left:featurePeak.left,right:featurePeak.right}:null} keys={keys} title={plotTitle}/>}
        {allTraces.length>0&&<div className="shared-trace-legend"><p className="muted small">Shared ion legend · click an ion to focus; eye to hide in both charts. ×n means multiple saved rows share an annotation within a chart, not necessarily duplicate data.</p><TraceLegend traces={allTraces} controls={legend} counts={counts}/></div>}
        </>}
      </>}
    </div>}
  </section>;
}
