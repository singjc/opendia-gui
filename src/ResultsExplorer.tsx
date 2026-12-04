import {useEffect, useMemo, useRef, useState} from 'react';
import type {ChangeEvent} from 'react';
import {invoke, isTauri} from '@tauri-apps/api/core';
import {open} from '@tauri-apps/plugin-dialog';
import {ArrowDown, ArrowUp, ArrowUpDown, BarChart3, FileText, FolderOpen, Search, TriangleAlert} from 'lucide-react';
import ScoreQCPlot from './ScoreQCPlot.tsx';
import {scienceInvoke} from './scienceService.ts';
import FdrCurve from './FdrCurve.tsx';
import ScoredCandidateTable from './ScoredCandidateTable.tsx';
import LinkedTraceDock from './LinkedTraceDock.tsx';
import type {ScoreQc, ScoredFdr, WorkflowArtifact} from './scoring.ts';
import {filterResultRows, readResults, type ResultBin, type ResultData, type ResultSort, NUMERIC_COLUMNS, type ColumnFilters, type ColumnFilter} from './results.ts';
import {readMatrix, type MatrixLevel, type MatrixQC} from './matrix.ts';
import {exampleResultsTsv, exampleMatrixTsv, EXAMPLE_RESULTS_NAME, EXAMPLE_MATRIX_NAME} from './browserPreview.ts';
import WorkerPathPicker from './WorkerPathPicker.tsx';
import {browserSelectResults} from './webControl.ts';
import {listWorkerTsvArtifacts, readWorkerTsvArtifact, indexWorkerResults, pageWorkerResults, type WorkerResultsPage} from './webAnalysis.ts';
import {pageNeedsRefresh,pageContainsViewport} from './virtualPage.ts';

type Artifact = {path:string; name:string; kind:'results' | MatrixLevel; bytes:number};
type LinkedRun = {jobId:string; outputDir:string};
const fmt = (n:number) => n.toLocaleString();
export const displayRunBasename = (path:string) => path.split(/[\\/]/).at(-1)||path;
const short = (value:string) => value.length > 46 ? `${value.slice(0,21)}…${value.slice(-21)}` : value;
const fmtLog = (n:number|null) => n===null?'—':n.toFixed(1);

function RunBars({items, selected, onSelect}: {items:ResultBin[]; selected:string; onSelect:(s:string)=>void}) {
  const max = Math.max(1,...items.map(i=>i.count));
  return <div className="qc-bars" aria-label="Features by run">{items.slice(0,14).map(item=><button className={`qc-bar-row ${selected===item.label?'selected':''}`} key={item.label} type="button" title={`${item.label}: ${fmt(item.count)} features`} onClick={()=>onSelect(selected===item.label?'':item.label)}>
    <span className="qc-bar-name" title={item.label}>{short(item.label)}</span><span className="qc-bar-bg"><span style={{width:`${100*item.count/max}%`}}/></span><strong>{fmt(item.count)}</strong>
  </button>)}{items.length>14&&<p className="muted small">First 14 runs displayed · filter the table to see all {items.length}.</p>}</div>;
}
function Histogram({bins}: {bins:ResultBin[]}) {
  const max = Math.max(1,...bins.map(b=>b.count));
  return <div className="qc-hist" role="img" aria-label="Distribution of exported positive feature intensities by log10 decade">
    <div className="qc-hist-ticks"><span>{fmt(max)}</span><span>{fmt(Math.floor(max/2))}</span><span>0</span></div>
    <div className="qc-hist-bars">{bins.map(b=><div className="qc-hist-column" key={b.label} title={`${b.label}: ${fmt(b.count)} features`}><div className="qc-hist-track"><div style={{height:`${b.count?Math.max(1,100*b.count/max):0}%`}}/></div><span>{bins.indexOf(b)===0?'<0':bins.indexOf(b)===bins.length-1?'≥11':String(bins.indexOf(b)-1)}</span></div>)}</div>
  </div>;
}
function MatrixPlots({matrix}: {matrix:MatrixQC}) {
  const displayed = matrix.samples.slice(0,18);
  const logs = displayed.flatMap(s=>[s.q1,s.median,s.q3].filter((v):v is number => v!==null));
  const min = logs.length?Math.floor(Math.min(...logs)-1):0;
  const max = logs.length?Math.ceil(Math.max(...logs)+1):1;
  const scale = (v:number) => `${100*(v-min)/(max-min||1)}%`;
  return <>
    <div className="results-plots matrix-plots">
      <section className="work-card results-plot"><div className="results-plot-title"><BarChart3 size={18}/><div><h2>{matrix.level==='protein'?'Protein':'Peptide'} completeness per run</h2><p>Nonzero quantitative rows / {fmt(matrix.rows)} total rows</p></div></div>
        <div className="qc-bars">{displayed.map(s=><div className="qc-bar-row" key={s.name} title={`${s.name}: ${fmt(s.detected)} / ${fmt(matrix.rows)} quantified`}>
          <span className="qc-bar-name">{short(s.name)}</span><span className="qc-bar-bg"><span style={{width:`${100*s.completeness}%`}}/></span><strong>{(100*s.completeness).toFixed(1)}%</strong>
        </div>)}</div></section>
      <section className="work-card results-plot"><div className="results-plot-title"><BarChart3 size={18}/><div><h2>Abundance distribution per run</h2><p>Q1–median–Q3 of log₂ positive intensity · zero and missing excluded</p></div></div>
        <div className="qc-box-axis"><span>{min}</span><span>log₂ intensity</span><span>{max}</span></div>
        <div className="qc-box-rows">{displayed.map(s=><div className="qc-box-row" key={s.name} title={`${s.name}: Q1 ${fmtLog(s.q1)}, median ${fmtLog(s.median)}, Q3 ${fmtLog(s.q3)}`}><span title={s.name}>{short(s.name)}</span><div className="qc-box-track">{s.q1!==null&&s.q3!==null&&s.median!==null&&<><div className="qc-box-iqr" style={{left:scale(s.q1),width:`${100*(s.q3-s.q1)/(max-min||1)}%`}}/><div className="qc-box-median" style={{left:scale(s.median)}}/></>}</div></div>)}</div>
      </section>
    </div>
    <div className="results-table-card work-card"><div className="results-table-header"><div><h2>{matrix.level==='protein'?'Protein':'Peptide'} quantification summary</h2><p>From matrix TSV, not the filtered feature rows</p></div></div>
      {/* Matrix QC has its own bounded run table; feature-row virtual scrolling belongs only to the Results table. */}
      <div className="results-table-scroll"><table className="results-table"><thead><tr><th>Run</th><th>Quantified rows</th><th>Completeness</th><th>Median log₂ abundance</th><th>Total intensity</th></tr></thead><tbody>{matrix.samples.map(s=><tr key={s.name}><td>{s.name}</td><td>{fmt(s.detected)}</td><td>{(100*s.completeness).toFixed(1)}%</td><td>{fmtLog(s.median)}</td><td>{fmt(s.totalIntensity)}</td></tr>)}</tbody></table></div>
    </div>
    <p className="muted small">Missing and zero matrix entries are treated as unquantified; negative/nonnumeric values are invalid. Quantiles are {matrix.samples.some(s=>s.detected>matrix.sampledLimit)?`sampled (up to ${fmt(matrix.sampledLimit)} positive rows per run)`:'exact for available positive values'}. This is descriptive QC, not differential-expression analysis.{matrix.samples.length>18?` Charts show the first 18 of ${matrix.samples.length} runs; the table includes all.`:''}</p>
  </>;
}

export default function ResultsExplorer({data,setData,fileName,setFileName,linkedRun,resultSelectionNonce=0,workerToken='',workerConnected=false,scienceAvailable=false}: {
  data:ResultData|null; setData:(d:ResultData|null)=>void;
  fileName:string; setFileName:(s:string)=>void; linkedRun:LinkedRun|null;resultSelectionNonce?:number;workerToken?:string;workerConnected?:boolean;scienceAvailable?:boolean;
}) {
  const [manualRoot,setManualRoot] = useState('');
  const [exampleLoaded,setExampleLoaded] = useState(false);
  const [artifacts,setArtifacts] = useState<Artifact[]>([]);
  const [selectedResultPath,setSelectedResultPath] = useState('');
  const [manualResults,setManualResults] = useState(false);
  const [indexedResults,setIndexedResults] = useState('');
  const [indexedPage,setIndexedPage] = useState<{key:string;page:WorkerResultsPage}|null>(null);
  const [indexedBusy,setIndexedBusy] = useState(false);
  const manualResultRef=useRef(false);
  const sourceRootRef=useRef('');
  const [matrices,setMatrices] = useState<Record<MatrixLevel,MatrixQC|null>>({peptide:null,protein:null});
  const [matrixNames,setMatrixNames] = useState<Record<MatrixLevel,string>>({peptide:'',protein:''});
  const [level,setLevel] = useState<MatrixLevel>('protein');
  const [manualMatrixLevel,setManualMatrixLevel] = useState<MatrixLevel>('protein');
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [note,setNote] = useState('');
  const [query,setQuery] = useState('');
  const [run,setRun] = useState('');
  const [maxQ,setMaxQ] = useState<number|null>(null);
  const [summaryQ,setSummaryQ] = useState<'0.01'|'0.05'|'all'>('0.01');
  const [tableScrollTop,setTableScrollTop] = useState(0);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [sort,setSort] = useState<ResultSort>(null);
  const [columnFilters,setColumnFilters] = useState<ColumnFilters>({});
  const [selected,setSelected] = useState<string[]|null>(null);
  const [scoreQc,setScoreQc] = useState<ScoreQc|null>(null);
  const [scorePath,setScorePath] = useState('');
  const [scoredFdr,setScoredFdr] = useState<ScoredFdr|null>(null);
  const [tableSource,setTableSource] = useState<'scored'|'exported'>('exported');
  const [scoredMetricQ,setScoredMetricQ] = useState<'1'|'5'|'10'>('1');
  const [fdrBusy,setFdrBusy] = useState(false);
  const [fdrError,setFdrError] = useState('');
  const [scoreFiles,setScoreFiles] = useState<WorkflowArtifact[]>([]);
  const [scoreError,setScoreError] = useState('');
  const [scoreBusy,setScoreBusy] = useState(false);
  const resultInput = useRef<HTMLInputElement>(null);
  const matrixInput = useRef<HTMLInputElement>(null);
  const root = manualRoot || linkedRun?.outputDir || '';
  const rowHeight=35;
  const [webFolderPicker,setWebFolderPicker]=useState(false);
  useEffect(()=>{if(resultSelectionNonce){manualResultRef.current=false;setManualRoot('');}},[resultSelectionNonce]);
  const visibleRows=52; // ponytail: ~50 DOM rows, regardless of source TSV size.

  useEffect(()=>{
    if (!root || (!isTauri() && !workerConnected && !workerToken)) return;
    let cancelled = false;
    setBusy(true);setError('');setNote('');setArtifacts([]);
    const sourceKey=JSON.stringify([root,manualRoot?'manual':linkedRun?.jobId??'',resultSelectionNonce]);
    const changedRoot=sourceRootRef.current!==sourceKey;
    sourceRootRef.current=sourceKey;
    if(changedRoot){setIndexedResults('');setIndexedPage(null);manualResultRef.current=false;setData(null);setFileName('');setSelectedResultPath('');setManualResults(false);setExampleLoaded(false);}
    setMatrices({peptide:null,protein:null});
    setQuery('');setRun('');setMaxQ(null);setColumnFilters({});setTableScrollTop(0);setSort(null);setSelected(null);
    void (async()=>{
      const found = isTauri() ? await invoke<Artifact[]>('discover_result_artifacts',{outputDir:root}) : await listWorkerTsvArtifacts(workerToken);
      if (cancelled) return;
      setArtifacts(found);
      const results = found.filter(a=>a.kind==='results');
      const matricesFound = found.filter(a=>a.kind==='protein'||a.kind==='peptide');
      const nextMatrices:Record<MatrixLevel,MatrixQC|null> = {protein:null,peptide:null};
      const nextNames:Record<MatrixLevel,string>={protein:'',peptide:''};
      const warnings:string[]=[];
      if (results.length===1) {
        try {
          const parsed = isTauri()
            ? await readResults(new Blob([await invoke<string>('read_result_artifact',{outputDir:root,path:results[0].path})]))
            : await indexWorkerResults(workerToken,results[0].name);
          if (!cancelled && !manualResultRef.current) {setIndexedResults(isTauri()?'':results[0].name);setData(parsed);setFileName(results[0].name);setSelectedResultPath(results[0].path);setManualResults(false);setExampleLoaded(false);}
        } catch(e) {warnings.push(`Results: ${String(e)}`);}
      } else if (results.length>1) warnings.push('Multiple results TSVs found: select a file below.');
      for (const kind of ['protein','peptide'] as const) {
        const matches = matricesFound.filter(a=>a.kind===kind);
        if (matches.length!==1) {if(matches.length>1) warnings.push(`Multiple ${kind} matrices found: select one below.`);continue;}
        try {
          const blob=isTauri() ? new Blob([await invoke<string>('read_result_artifact',{outputDir:root,path:matches[0].path})]) : await readWorkerTsvArtifact(workerToken,matches[0].name);
          nextMatrices[kind]=await readMatrix(blob,kind);
          nextNames[kind]=matches[0].name;
        } catch(e) {warnings.push(`${kind} matrix: ${String(e)}`);}
      }
      if (!cancelled) {
        setMatrices(nextMatrices);setMatrixNames(nextNames);
        setLevel(nextMatrices.protein?'protein':'peptide');
        setNote(warnings.join(' '));
      }
    })().catch(e=>{if(!cancelled)setError(`Cannot discover output artifacts: ${String(e)}`);})
      .finally(()=>{if(!cancelled)setBusy(false);});
    return ()=>{cancelled=true;};
  // Ponytail: read the small set of recognised final artifacts only when the Results page is opened / output selection changes.
  },[root,linkedRun?.jobId,resultSelectionNonce,workerToken,workerConnected]);

  // A scored workflow is optional. Keep the GUI usable when intermediate files were cleaned up.
  useEffect(()=>{
    setScoreQc(null);setScorePath('');setScoreFiles([]);setScoreError('');setScoredFdr(null);setTableSource('exported');
    if (!root || !(isTauri()||scienceAvailable)) return;
    let cancelled = false;
    void (async()=>{
      const workflows=await scienceInvoke<WorkflowArtifact[]>('discover_scoring_workflows',{outputDir:root});
      if(cancelled)return;
      setScoreFiles(workflows);
      const parquet=workflows.filter(f=>f.kind==='oswpq'),qpx=workflows.filter(f=>f.kind==='qpx');
      // OpenDIA's QPX feature view is the canonical scored evidence of current runs.
      const single=qpx.length===1?qpx[0]:workflows.length===1?workflows[0]:parquet.length===1?parquet[0]:null;
      if(single) {
        setScorePath(single.path);setTableSource('scored');
        setScoreBusy(true);
        try {
          const qc=await scienceInvoke<ScoreQc>('read_workflow_scores',{path:single.path});
          if(!cancelled)setScoreQc(qc);
        } catch(e){if(!cancelled)setScoreError(`Score histogram unavailable: ${String(e)}. Stored-q scoring and candidate queries may still be available.`);}
        finally {if(!cancelled)setScoreBusy(false);}
      }
    })().catch(e=>{if(!cancelled)setScoreError(String(e));});
    return ()=>{cancelled=true;};
  },[root,linkedRun?.jobId,resultSelectionNonce,scienceAvailable]);

  async function loadWorkflow(path:string) {
    setScoreBusy(true);setScoreError('');setScoreQc(null);setScorePath('');setScoredFdr(null);setTableSource('exported');
    setScorePath(path);setTableSource('scored');
    try {
      const qc=await scienceInvoke<ScoreQc>('read_workflow_scores',{path});
      setScoreQc(qc);
    } catch(e){setScoreError(String(e));}
    finally {setScoreBusy(false);}
  }
  // Load stored-q-value QC whenever a scored source becomes active. It must not
  // depend on whether the candidate table is visible.
  useEffect(()=>{
    if(!scorePath || !(isTauri()||scienceAvailable)){setScoredFdr(null);setFdrError('');setFdrBusy(false);return;}
    let cancelled=false;
    setScoredFdr(null);setFdrError('');setFdrBusy(true);
    void scienceInvoke<ScoredFdr>('read_scored_fdr',{path:scorePath})
      .then(result=>{if(!cancelled)setScoredFdr(result);})
      .catch(e=>{if(!cancelled)setFdrError(String(e));})
      .finally(()=>{if(!cancelled)setFdrBusy(false);});
    return ()=>{cancelled=true;};
  },[scorePath,scienceAvailable]);

  async function chooseWorkflow() {
    if (!isTauri()) {setScoreError('Workflow import requires the desktop application.');return;}
    try {
      const selected=await open({title:'Select scored OpenDIA workflow',filters:[{name:'OpenDIA workflow',extensions:['osw','oswpq']}]});
      if(selected && typeof selected==='string')await loadWorkflow(selected);
    } catch(e){setScoreError(String(e));}
  }

  async function loadFromArtifact(artifact:Artifact) {
    setBusy(true);setError('');
    try {
      if (artifact.kind==='results') {
        const parsed=isTauri()
          ? await readResults(new Blob([await invoke<string>('read_result_artifact',{outputDir:root,path:artifact.path})]))
          : await indexWorkerResults(workerToken,artifact.name);
        setIndexedResults(isTauri()?'':artifact.name);setIndexedPage(null);
        manualResultRef.current=false;setData(parsed);setFileName(artifact.name);setSelectedResultPath(artifact.path);setManualResults(false);setExampleLoaded(false);
        setRun('');setQuery('');setMaxQ(null);setColumnFilters({});setTableScrollTop(0);setSelected(null);
      } else {
        const blob=isTauri() ? new Blob([await invoke<string>('read_result_artifact',{outputDir:root,path:artifact.path})]) : await readWorkerTsvArtifact(workerToken,artifact.name);
        const parsed=await readMatrix(blob,artifact.kind);
        setMatrices(prev=>({...prev,[artifact.kind]:parsed}));
        setMatrixNames(prev=>({...prev,[artifact.kind]:artifact.name}));setLevel(artifact.kind);
      }
    } catch(e) {setError(String(e));} finally {setBusy(false);}
  }
  async function loadLocal(e:ChangeEvent<HTMLInputElement>,kind:'results'|'matrix') {
    const file=e.target.files?.[0];e.target.value='';
    if (!file) return;
    setBusy(true);setError('');
    try {
      if (!file.name.toLowerCase().endsWith('.tsv')) throw new Error('Use a TSV export. Parquet/OSW will need a dedicated reader.');
      if (kind==='results') {
        const parsed=await readResults(file);
        setIndexedResults('');setIndexedPage(null);manualResultRef.current=true;setData(parsed);setFileName(file.name);setSelectedResultPath('');setManualResults(true);setExampleLoaded(false);
        setQuery('');setRun('');setMaxQ(null);setColumnFilters({});setTableScrollTop(0);setSort(null);setSelected(null);
      } else {
        const parsed=await readMatrix(file,manualMatrixLevel);
        setMatrices(prev=>({...prev,[manualMatrixLevel]:parsed}));
        setMatrixNames(prev=>({...prev,[manualMatrixLevel]:`Manual: ${file.name}`}));setLevel(manualMatrixLevel);
      }
    } catch(e) {setError(String(e));} finally {setBusy(false);}
  }
  async function loadExample() {
    if (isTauri()) return;
    setBusy(true);setError('');
    try {
      const [example, proteinMatrix] = await Promise.all([
        readResults(new Blob([exampleResultsTsv()])),
        readMatrix(new Blob([exampleMatrixTsv()]), 'protein'),
      ]);
      setIndexedResults('');setIndexedPage(null);setData(example);setFileName(EXAMPLE_RESULTS_NAME);setExampleLoaded(true);
      setManualResults(true);setSelectedResultPath('');setQuery('');setRun('');setMaxQ(null);
      setColumnFilters({});setTableScrollTop(0);setSort(null);setSelected(null);
      setMatrices(prev=>({...prev,protein:proteinMatrix}));
      setMatrixNames(prev=>({...prev,protein:EXAMPLE_MATRIX_NAME}));setLevel('protein');
    } catch (e) {setError(String(e));}
    finally {setBusy(false);}
  }
  async function chooseOutputFolder() {
    try {
      const selected=await open({directory:true,title:'Select OpenDIA final output directory'});
      if (selected && typeof selected==='string') {setManualRoot(selected);setError('');}
    } catch(e) {setError(String(e));}
  }
  // Indexed browser mode keeps only the requested window; desktop/manual files retain
  // their established in-browser virtual table until native Tauri indexing is added.
  const localFiltered=useMemo(()=>data&&!indexedResults?filterResultRows(data.rows,query,run,maxQ,Number.MAX_SAFE_INTEGER,0,data.columns,sort,columnFilters):{count:0,rows:[]},[data,indexedResults,query,run,maxQ,sort,columnFilters]);
  const topRow=Math.floor(tableScrollTop/rowHeight);
  const indexedKey=JSON.stringify([workerToken,indexedResults,query,run,maxQ,sort,columnFilters]);
  const cachedPage=indexedPage?.key===indexedKey?indexedPage.page:null;
  // Request the next bounded window early; keep rendering the old one meanwhile.
  // Quantized offsets avoid cancelling a request on every mouse-wheel event.
  const remoteOffset=cachedPage&&!pageNeedsRefresh(cachedPage,topRow,20,18,cachedPage.count)
    ?cachedPage.offset:Math.max(0,Math.floor(Math.max(0,topRow-16)/40)*40);
  const indexedTotal=cachedPage?.count??data?.totalRows??0;
  const indexedHasViewport=!!indexedResults&&pageContainsViewport(cachedPage,topRow,20,indexedTotal);
  const filtered=indexedResults?{count:indexedTotal,rows:cachedPage?.rows??[]}:localFiltered;
  const firstRow=indexedResults?(indexedHasViewport?cachedPage!.offset:topRow):Math.max(0,Math.min(Math.max(0,topRow-8),Math.max(0,filtered.rows.length-visibleRows)));
  const windowRows=indexedResults?(indexedHasViewport?cachedPage!.rows:[]):filtered.rows.slice(firstRow,firstRow+visibleRows);
  const pendingRows=indexedResults&&!indexedHasViewport?Math.min(20,Math.max(0,filtered.count-firstRow)):0;
  const bottomRows=Math.max(0,filtered.count-firstRow-windowRows.length-pendingRows);
  useEffect(()=>{
    if(!indexedResults||!data||isTauri())return;
    let cancelled=false;
    const timeout=setTimeout(()=>{
      setIndexedBusy(true);
      void pageWorkerResults(workerToken,indexedResults,{offset:remoteOffset,limit:96,query,run,maxQ,sort,columnFilters})
        .then(page=>{if(!cancelled){setIndexedPage({key:indexedKey,page});setError('');}})
        .catch(e=>{if(!cancelled)setError(`Results query: ${String(e)}`);})
        .finally(()=>{if(!cancelled)setIndexedBusy(false);});
    },90);
    return ()=>{cancelled=true;clearTimeout(timeout);};
  },[indexedResults,workerToken,data,remoteOffset,query,run,maxQ,sort,columnFilters,indexedKey]);
  useEffect(()=>{if(tableScrollRef.current)tableScrollRef.current.scrollTop=0;setTableScrollTop(0);setIndexedPage(null);},[query,run,maxQ,sort,columnFilters,data]);
  const updateColumn=(kind:string,key:keyof ColumnFilter,value:string)=>{
    setColumnFilters(old=>({...old,[kind]:{...old[kind],[key]:value}}));
    setSelected(null);
  };
  const changeSort=(kind:string)=>setSort(old=>{const next:ResultSort=old?.kind!==kind?{kind,direction:'asc'}:old.direction==='asc'?{kind,direction:'desc'}:null;return next;});
  const changeRun=(value:string)=>{setRun(value);setTableScrollTop(0);setSelected(null);};
  const matrix=matrices[level];
  return <div className="content results-content">
    {webFolderPicker&&!isTauri()&&<WorkerPathPicker mode="results" onClose={()=>setWebFolderPicker(false)} onSelect={async path=>{
      await browserSelectResults(path);setManualRoot(path);setError('');
    }}/>}

    <div className="page-head" data-tour="results-content"><div><p className="eyebrow">RESULTS EXPLORER</p><h1>Identification and quantification QC</h1><p>Filtered identifications and run-level matrix quality control, linked to your analyses.</p></div>
      <div className="results-import" data-tour="results-import">
        {!isTauri()&&<button type="button" className="button secondary" disabled={busy} onClick={()=>setWebFolderPicker(true)}><FolderOpen size={16}/> Open output folder</button>}
        {isTauri()&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void chooseOutputFolder()}><FolderOpen size={16}/> Open output folder</button>}
        <button type="button" className="button secondary" disabled={busy} onClick={()=>resultInput.current?.click()}><FileText size={16}/> Results TSV</button>
        <select aria-label="Matrix level for manual import" value={manualMatrixLevel} onChange={e=>setManualMatrixLevel(e.target.value as MatrixLevel)}><option value="protein">Protein</option><option value="peptide">Peptide</option></select>
        <button type="button" className="button secondary" disabled={busy} onClick={()=>matrixInput.current?.click()}><FileText size={16}/> Matrix TSV</button>
        <input hidden ref={resultInput} type="file" accept=".tsv,text/tab-separated-values" onChange={e=>void loadLocal(e,'results')}/>
        <input hidden ref={matrixInput} type="file" accept=".tsv,text/tab-separated-values" onChange={e=>void loadLocal(e,'matrix')}/>
      </div>
    </div>
    {!isTauri()&&<div className="web-preview-banner" role="status"><strong>Browser Results:</strong> Local TSV selections stay in your browser; completed job TSV/matrix artifacts are read from the same-machine worker on request. No data is uploaded to a public server.</div>}
    {exampleLoaded&&<div className="alert amber" role="status"><TriangleAlert size={17}/><strong>SYNTHETIC EXAMPLE — no measured data or statistical inference.</strong> Replace it with your own Results TSV to inspect real exported values.</div>}
    {root&&<div className="results-file"><FolderOpen size={16}/><strong title={root}>{root}</strong><span>{manualRoot?'Manually selected folder':'Latest completed GUI analysis'}</span>{manualRoot&&linkedRun&&<button className="text-button" type="button" onClick={()=>{
      void (async()=>{try{
        // React and privileged Rust reader must target the same source after a manual folder switch.
        if(!isTauri())await browserSelectResults(linkedRun.outputDir);
        setManualRoot('');setError('');
      }catch(e){setError(`Cannot restore latest run: ${String(e)}`);}})();
    }}>Use latest run</button>}</div>}
    {busy&&<div className="alert info" role="status">Reading analysis outputs…</div>}
    {error&&<div className="alert error" role="alert"><TriangleAlert size={17}/>{error}</div>}
    {note&&<div className="alert amber"><TriangleAlert size={17}/>{note}</div>}
    {artifacts.length>0&&<div className="results-artifact-picker"><label>Analysis outputs <select value={selectedResultPath} onChange={e=>{const artifact=artifacts.find(a=>a.path===e.target.value);if(artifact)void loadFromArtifact(artifact);}}><option value="">Select a results TSV…</option>{artifacts.filter(a=>a.kind==='results').map(a=><option key={a.path} value={a.path}>{a.name}</option>)}</select></label>
      <label>Quantification matrix <select value="" onChange={e=>{const artifact=artifacts.find(a=>a.path===e.target.value);if(artifact)void loadFromArtifact(artifact);}}><option value="">Load a matrix…</option>{artifacts.filter(a=>a.kind!=='results').map(a=><option key={a.path} value={a.path}>{a.name}</option>)}</select></label></div>}
    {!data && !matrices.peptide && !matrices.protein && !scoreQc && !busy && <section className="work-card results-empty"><FileText size={32}/><h2>No TSV outputs loaded</h2><p>Completed analyses automatically link to this workspace. You can also choose an output directory, a filtered <code>*.results.tsv</code> or a peptide/protein quantification matrix TSV.</p></section>}
    {(isTauri()||scienceAvailable)?<div className="score-section">
      <div className="score-section-controls" data-tour="results-score"><div><h2>Unfiltered score QC</h2><p>Target–decoy evidence from a scored OSW or OSWPQ, independent of the filtered results TSV.</p></div><div className="score-input-actions">
        {scoreFiles.length>0&&<select aria-label="Select scoring workflow" value={scorePath} onChange={e=>void loadWorkflow(e.target.value)}><option value="">Select preserved workflow…</option>{scoreFiles.map(f=><option key={f.path} value={f.path}>{f.name} · {f.path}</option>)}</select>}
        {isTauri()&&<button type="button" className="button secondary" disabled={scoreBusy} onClick={()=>void chooseWorkflow()}><FolderOpen size={16}/> Open OSW / OSWPQ</button>}
      </div></div>
      {scoreBusy&&<div className="alert info" role="status">Reading rank-1 scores from the workflow…</div>}
      {scoreError&&<div className="alert amber" role="alert"><TriangleAlert size={16}/><span>{scoreError}</span></div>}
      {scoreQc?<div className="score-overview-grid">
        <ScoreQCPlot qc={scoreQc} fdr={scoredFdr}/>
        {scoredFdr?<FdrCurve data={scoredFdr}/>:<section className="work-card fdr-qc-card" aria-live="polite"><h2>Target IDs versus FDR threshold</h2><p className="muted small">{fdrBusy?'Loading stored MS2 q-values from the scored workflow…':fdrError?`FDR summary unavailable: ${fdrError}`:'No stored q-value summary available.'}</p></section>}
      </div>:<p className="results-scoring-note">No scored intermediate loaded. Select an OSW or OSWPQ containing post-Percolator rank-1 scores. Intermediate files must be retained by the analysis; an extraction-only OSW may contain no scored features.</p>}
    </div>
    :<div className="work-card web-preview-disabled" data-tour="results-score"><h2>Scored OSW/OSWPQ and XIC/XIM: native reader not connected in browser mode</h2><p>Unfiltered rank-1 OSW/OSWPQ tables, target–decoy histograms, stored q-value curves, and saved XIC/XIM require the existing Rust native readers. This local worker currently serves only completed TSV/matrix artifacts; it does not generate substitute FDR values. Build the read-only Rust bridge (`cargo build --release --bin opendia-science`) and restart the local worker to enable these views.</p></div>}
    {(scoreQc||data)&&<div className="feature-source-toolbar" data-tour="results-source">
      <label htmlFor="feature-table-source"><strong>Feature table source</strong></label>
      <select id="feature-table-source" value={scoreQc?tableSource:'exported'} onChange={e=>{setTableSource(e.target.value as 'scored'|'exported');setSelected(null);}}>
        {scoreQc&&<option value="scored">All scored rank-1 candidates (OSW/OSWPQ)</option>}
        {data&&<option value="exported">Exported identifications (results.tsv)</option>}
      </select>
      <span className="muted small">{scoreQc&&tableSource==='scored'?'Complete native scored index · includes decoys and candidates above FDR thresholds':indexedResults?'Filtered export · server-indexed entire TSV':'Filtered export · searchable retained TSV rows only'}</span>
    </div>}
    {scoreQc&&scorePath&&tableSource==='scored'&&scoredFdr&&<>
      <div className="results-metrics" aria-label="Stored q-value identification counts">
        <div className="work-card results-metric"><span>Target IDs · q ≤ 1%</span><strong>{fmt(scoredFdr.countAt1pct)}</strong></div>
        <div className="work-card results-metric"><span>Target IDs · q ≤ 5%</span><strong>{fmt(scoredFdr.countAt5pct)}</strong></div>
        <div className="work-card results-metric"><span>Target IDs · q ≤ 10%</span><strong>{fmt(scoredFdr.countAt10pct)}</strong></div>
        <div className="work-card results-metric"><span>Scored runs</span><strong>{fmt(scoredFdr.runs)}</strong></div>
      </div>
      <div className="results-summary-head"><strong>Unique library labels among accepted target precursors</strong>
        <label>Stored MS2 q-value threshold <select aria-label="Scored label q-value threshold" value={scoredMetricQ} onChange={e=>setScoredMetricQ(e.target.value as '1'|'5'|'10')}>
          <option value="1">q ≤ 1%</option><option value="5">q ≤ 5%</option><option value="10">q ≤ 10%</option>
        </select></label></div>
      {(()=>{const counts=scoredMetricQ==='1'?scoredFdr.labelsAt1pct:scoredMetricQ==='5'?scoredFdr.labelsAt5pct:scoredFdr.labelsAt10pct;
        return <div className="results-metrics">
          <div className="work-card results-metric"><span>Unique peptide sequences</span><strong>{counts.peptides===null?'—':fmt(counts.peptides)}</strong></div>
          <div className="work-card results-metric"><span>Unique peptidoforms</span><strong>{counts.peptidoforms===null?'—':fmt(counts.peptidoforms)}</strong></div>
          <div className="work-card results-metric"><span>Unique protein accessions</span><strong>{counts.proteins===null?'—':fmt(counts.proteins)}</strong></div>
        </div>;})()}
      <p className="muted small">Stored MS2 q-value counts represent unique target (run, precursor) pairs, not all scored target/decoy rows. Label counts are distinct known library sequences/accessions among target precursors at the selected MS2 threshold (— means unavailable). They are descriptive and do not establish peptide- or protein-level FDR. Unfiltered row totals are shown in the table.</p>
    </>}
    {scoreQc&&scorePath&&tableSource==='scored'&&<ScoredCandidateTable key={scorePath} path={scorePath} root={root} scienceAvailable={scienceAvailable}/>}
    {data&&<>
      <div className="results-file"><FileText size={16}/><strong>{fileName}</strong><span>{manualResults?'Manually loaded TSV · ':''}{fmt(data.totalRows)} exported feature rows · {data.sourceColumns} source columns</span><button type="button" className="text-button" onClick={()=>{setData(null);setIndexedResults('');setIndexedPage(null);setFileName('');setSelectedResultPath('');setExampleLoaded(false);}}>Close</button></div>
      {!indexedResults&&data.totalRows>data.rows.length&&<div className="alert amber"><TriangleAlert size={17}/>Plots summarise all {fmt(data.totalRows)} rows; table/search cover the first {fmt(data.rows.length)}.</div>}
      {data.malformedRows>0&&<div className="alert amber"><TriangleAlert size={17}/>{fmt(data.malformedRows)} malformed result rows were skipped.</div>}
      {(!scoreQc||tableSource==='exported')&&<>
        <div className="results-summary-head"><strong>Exported TSV summary</strong><label>Confidence threshold <select aria-label="Summary q-value threshold" value={data.thresholdCounts?summaryQ:'all'} disabled={!data.thresholdCounts} onChange={e=>setSummaryQ(e.target.value as '0.01'|'0.05'|'all')}>
          <option value="0.01">q ≤ 1%</option><option value="0.05">q ≤ 5%</option><option value="all">All exported rows</option>
        </select></label></div>
        {(()=>{
          const stats=summaryQ==='all'||!data.thresholdCounts?null:data.thresholdCounts[summaryQ==='0.01'?'at1pct':'at5pct'];
          return <div className="results-metrics">
            <div className="work-card results-metric"><span>{stats?'Feature rows at threshold':'All exported feature rows'}</span><strong>{fmt(stats?.rows??data.totalRows)}</strong></div>
            <div className="work-card results-metric"><span>Unique peptide sequences</span><strong>{(stats?stats.sequences:data.sequenceCount)===null?'—':fmt((stats?stats.sequences:data.sequenceCount)!)}</strong></div>
            <div className="work-card results-metric"><span>Unique peptidoform labels</span><strong>{(stats?stats.peptides:data.peptideCount)===null?'—':fmt((stats?stats.peptides:data.peptideCount)!)}</strong></div>
            <div className="work-card results-metric"><span>Unique protein labels</span><strong>{(stats?stats.proteins:data.proteinCount)===null?'—':fmt((stats?stats.proteins:data.proteinCount)!)}</strong></div>
            <div className="work-card results-metric"><span>Runs</span><strong>{!data.columns.some(c=>c.kind==='run')?'—':fmt(stats?.runs??data.runs.length)}</strong></div>
          </div>;
        })()}
        <p className="muted small">Counts are source-wide, before table search/column filters. At q-value thresholds, only rows with valid stored q-values are counted{data.columns.some(c=>c.kind==='decoy')?', excluding decoys':''}. Sequence, peptidoform and protein figures count distinct available labels, not FDR-controlled peptide/protein identifications. {fmt(data.totalRows)} total exported feature rows. A prefiltered TSV cannot recover higher-q rows that were not exported; use the scored OSW/OSWPQ for complete confidence counts.</p>
      </>}
      <div className="results-plots results-main-plots">
        <section className="work-card results-plot"><div className="results-plot-title"><BarChart3 size={18}/><div><h2>Exported features by run</h2><p>Click run to filter the identification table · post-export filtering</p></div></div>{data.columns.some(c=>c.kind==='run')?<RunBars items={data.runs} selected={run} onSelect={changeRun}/>:<p className="muted small">Run column unavailable.</p>}</section>
        <section className="work-card results-plot"><div className="results-plot-title"><BarChart3 size={18}/><div><h2>Exported positive feature intensities</h2><p>Histogram by log₁₀ decade; y-axis = all exported feature rows</p></div></div>{data.intensityCount?<Histogram bins={data.intensityBins}/>:<p className="muted small">No positive intensity column.</p>}</section>
      </div>

      {(!scoreQc||tableSource==='exported')&&<section className="work-card results-table-card" data-tour="results-table"><div className="results-table-header"><div><h2>Exported identification feature table</h2><p>{fmt(filtered.count)} matching rows{indexedResults?' in full indexed TSV':data.rows.length<data.totalRows?' in searchable subset':''}{indexedBusy?' · loading window…':''}</p></div><label className="results-search"><Search size={16}/><input type="search" value={query} onChange={e=>{setQuery(e.target.value);setTableScrollTop(0);setSelected(null);}} placeholder="Find peptide, protein, run…" aria-label="Search identification rows"/></label></div>
        <div className="results-filters"><select aria-label="Filter by run" value={run} onChange={e=>changeRun(e.target.value)}><option value="">All runs</option>{data.runs.map(r=><option key={r.label} value={r.label}>{r.label}</option>)}</select><select aria-label="Filter by q-value" disabled={!data.columns.some(c=>c.kind==='q')} value={maxQ===null?'all':String(maxQ)} onChange={e=>{setMaxQ(e.target.value==='all'?null:Number(e.target.value));setTableScrollTop(0);}}><option value="all">All exported q-values</option><option value="0.01">q ≤ 0.01</option><option value="0.05">q ≤ 0.05</option></select><button type="button" className="button secondary small-btn" onClick={()=>{setQuery('');changeRun('');setMaxQ(null);setColumnFilters({});setTableScrollTop(0);}}>Clear filters</button></div>
        <div ref={tableScrollRef} className="results-table-scroll" onScroll={e=>{const offset=e.currentTarget.scrollTop;setTableScrollTop(old=>Math.floor(old/rowHeight)===Math.floor(offset/rowHeight)?old:offset);}}><table className="results-table"><thead><tr>{data.columns.map(c=><th key={c.kind} aria-sort={sort?.kind===c.kind?(sort.direction==='asc'?'ascending':'descending'):'none'}><button type="button" className="results-sort-button" onClick={()=>changeSort(c.kind)} title={`Sort ${c.label}`}>
          {c.kind==='run'?'File basename':c.label}{sort?.kind!==c.kind?<ArrowUpDown size={13}/>:sort.direction==='asc'?<ArrowUp size={13}/>:<ArrowDown size={13}/>}
        </button></th>)}</tr><tr className="results-column-filters">{data.columns.map(c=><th key={c.kind}>
          {NUMERIC_COLUMNS.has(c.kind)?<div className="results-column-range"><input type="number" step="any" aria-label={`${c.label} minimum`} placeholder="Min" value={columnFilters[c.kind]?.min??''} onChange={e=>updateColumn(c.kind,'min',e.target.value)}/><input type="number" step="any" aria-label={`${c.label} maximum`} placeholder="Max" value={columnFilters[c.kind]?.max??''} onChange={e=>updateColumn(c.kind,'max',e.target.value)}/></div>:c.kind==='decoy'?<select aria-label={`Filter ${c.label}`} value={columnFilters[c.kind]?.text??'all'} onChange={e=>updateColumn(c.kind,'text',e.target.value)}><option value="all">All</option><option value="0">Target (0)</option><option value="1">Decoy (1)</option><option value="[empty]">Missing</option><option value="[present]">Present</option></select>:<input type="search" aria-label={`Filter ${c.label}`} placeholder={c.kind==='featureId'||c.kind==='precursorId'?'Exact ID':'Filter / [empty]'} value={columnFilters[c.kind]?.text??''} onChange={e=>updateColumn(c.kind,'text',e.target.value)}/>}
          {(columnFilters[c.kind]?.text||columnFilters[c.kind]?.min||columnFilters[c.kind]?.max)&&<button type="button" className="results-column-clear" aria-label={`Clear ${c.label} filter`} onClick={()=>setColumnFilters(old=>{const next={...old};delete next[c.kind];return next;})}>Clear</button>}
        </th>)}</tr></thead><tbody>{firstRow>0&&<tr className="results-virtual-spacer" aria-hidden="true"><td colSpan={data.columns.length} style={{height:firstRow*rowHeight}}/></tr>}{windowRows.map((row,i)=><tr key={firstRow+i} tabIndex={0} aria-selected={selected===row.cells} onClick={()=>setSelected(row.cells)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(row.cells);}}} className={selected===row.cells?'selected':''}>{row.cells.map((cell,j)=><td key={j} title={cell}>{data.columns[j]?.kind==='run'?displayRunBasename(cell):cell}</td>)}</tr>)}{pendingRows>0&&<tr className="results-window-placeholder"><td colSpan={data.columns.length} style={{height:pendingRows*rowHeight}} role="status">Loading identification rows…</td></tr>}{bottomRows>0&&<tr className="results-virtual-spacer" aria-hidden="true"><td colSpan={data.columns.length} style={{height:bottomRows*rowHeight}}/></tr>}</tbody></table>{filtered.count===0&&<p className="results-no-matches">No matching rows.</p>}</div>
        <p className="muted small results-scroll-note">{indexedResults?`Scroll through all ${fmt(filtered.count)} matching source TSV rows; only the visible window is transferred from the worker.`:`Scroll to browse ${fmt(filtered.count)} retained TSV rows (maximum ${fmt(data.rows.length)}).`} {isTauri()?'For complete rank-1 scored candidates, select the native OSW/OSWPQ table above.':'Native OSW/OSWPQ queries require the local Rust science service.'}</p>
        {selected&&<div className="results-detail"><div><h3>Selected feature</h3><button type="button" className="text-button" onClick={()=>setSelected(null)}>Close detail</button></div><dl>{data.columns.map((c,i)=><div key={c.kind}><dt>{c.label}</dt><dd>{selected[i]||'—'}</dd></div>)}</dl></div>}
      </section>}
      {(isTauri()||scienceAvailable)&&selected&&(!scoreQc||tableSource==='exported')&&<LinkedTraceDock root={root} columns={data.columns} cells={selected} enabled={!!root&&!manualResults} scienceAvailable={scienceAvailable} scoringPath={scorePath}/>}
    </>}
    {(matrices.protein||matrices.peptide)&&<section className="matrix-section"><div className="matrix-section-head"><div><h2>Quantification QC</h2><p>Run-level intensity and completeness diagnostics from exported matrices</p></div><select value={level} onChange={e=>setLevel(e.target.value as MatrixLevel)} aria-label="Quantification level">{matrices.protein&&<option value="protein">Protein matrix</option>}{matrices.peptide&&<option value="peptide">Peptide matrix</option>}</select></div>{matrix&&<><p className="muted small">{matrixNames[level]} · {fmt(matrix.rows)} rows · {fmt(matrix.samples.length)} runs{matrix.malformedRows?` · ${fmt(matrix.malformedRows)} malformed rows skipped`:''}</p><MatrixPlots matrix={matrix}/></>}</section>}
  </div>;
}
