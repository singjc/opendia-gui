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
import {filterResultRows, readResults, columnTitle, formatCell, type ResultBin, type ResultData, type ResultSort, NUMERIC_COLUMNS, type ColumnFilters, type ColumnFilter} from './results.ts';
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
      <section className="work-card results-plot"><div className="results-plot-title"><BarChart3 size={18}/><div><h2>{matrix.level==='protein'?'Protein':'Peptide'} completeness per run</h2><p>Share of the {fmt(matrix.rows)} {matrix.level==='protein'?'proteins':'peptides'} with a measured value in each run</p></div></div>
        <div className="qc-bars">{displayed.map(s=><div className="qc-bar-row" key={s.name} title={`${s.name}: ${fmt(s.detected)} / ${fmt(matrix.rows)} quantified`}>
          <span className="qc-bar-name">{short(s.name)}</span><span className="qc-bar-bg"><span style={{width:`${100*s.completeness}%`}}/></span><strong>{(100*s.completeness).toFixed(1)}%</strong>
        </div>)}</div></section>
      <section className="work-card results-plot"><div className="results-plot-title"><BarChart3 size={18}/><div><h2>Intensity spread per run</h2><p>Box shows the middle half of intensities (log₂); the line is the median. Missing values are left out.</p></div></div>
        <div className="qc-box-axis"><span>{min}</span><span>log₂ intensity</span><span>{max}</span></div>
        <div className="qc-box-rows">{displayed.map(s=><div className="qc-box-row" key={s.name} title={`${s.name}: Q1 ${fmtLog(s.q1)}, median ${fmtLog(s.median)}, Q3 ${fmtLog(s.q3)}`}><span title={s.name}>{short(s.name)}</span><div className="qc-box-track">{s.q1!==null&&s.q3!==null&&s.median!==null&&<><div className="qc-box-iqr" style={{left:scale(s.q1),width:`${100*(s.q3-s.q1)/(max-min||1)}%`}}/><div className="qc-box-median" style={{left:scale(s.median)}}/></>}</div></div>)}</div>
      </section>
    </div>
    <div className="results-table-card work-card"><div className="results-table-header"><div><h2>{matrix.level==='protein'?'Protein':'Peptide'} quantification summary</h2><p>From the quantification table, so it ignores the filters above</p></div></div>
      {/* Matrix QC has its own bounded run table; feature-row virtual scrolling belongs only to the Results table. */}
      <div className="results-table-scroll"><table className="results-table"><thead><tr><th>Run</th><th>Quantified</th><th>Completeness</th><th>Median log₂ intensity</th><th>Total intensity</th></tr></thead><tbody>{matrix.samples.map(s=><tr key={s.name}><td>{s.name}</td><td>{fmt(s.detected)}</td><td>{(100*s.completeness).toFixed(1)}%</td><td>{fmtLog(s.median)}</td><td>{fmt(s.totalIntensity)}</td></tr>)}</tbody></table></div>
    </div>
    <p className="muted small">Empty or zero values count as not quantified.{matrix.samples.some(s=>s.detected>matrix.sampledLimit)?` Medians are estimated from up to ${fmt(matrix.sampledLimit)} values per run.`:''} This is a quality overview, not a statistical comparison between groups.{matrix.samples.length>18?` Charts show the first 18 of ${matrix.samples.length} runs; the table includes all.`:''}</p>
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
  // Start at the usual 1% FDR so the table lists confident identifications, not every candidate.
  useEffect(()=>{setMaxQ(data?.columns.some(c=>c.kind==='q')?0.01:null);},[data]);
  const [summaryQ,setSummaryQ] = useState<'0.01'|'0.05'|'all'>('0.01');
  const [tableScrollTop,setTableScrollTop] = useState(0);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const [sort,setSort] = useState<ResultSort>(null);
  const [columnFilters,setColumnFilters] = useState<ColumnFilters>({});
  const [selected,setSelected] = useState<string[]|null>(null);
  const [scoreQc,setScoreQc] = useState<ScoreQc|null>(null);
  const [scorePath,setScorePath] = useState('');
  const [scoredFdr,setScoredFdr] = useState<ScoredFdr|null>(null);
  const [chosenSource,setTableSource] = useState<'scored'|'exported'>('exported');
  // Reported identifications first; all candidates only when no results table is open.
  const tableSource = data ? chosenSource : 'scored';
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
    })().catch(e=>{if(!cancelled)setError(`Could not read the results folder: ${String(e)}`);})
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
        setScorePath(single.path);
        setScoreBusy(true);
        try {
          const qc=await scienceInvoke<ScoreQc>('read_workflow_scores',{path:single.path});
          if(!cancelled)setScoreQc(qc);
        } catch(e){if(!cancelled)setScoreError(`Could not draw the score plot: ${String(e)}. The rest of the page may still work.`);}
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
    if (!isTauri()) {setScoreError('Opening a score file needs the desktop app.');return;}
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
        .catch(e=>{if(!cancelled)setError(`Could not load the table: ${String(e)}`);})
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

    <div className="page-head" data-tour="results-content"><div><p className="eyebrow">RESULTS</p><h1>Identifications and quantification</h1><p>What OpenDIA found, how confident it is, and how each run compares.</p></div>
      <div className="results-import" data-tour="results-import">
        {!isTauri()&&<button type="button" className="button secondary" disabled={busy} onClick={()=>setWebFolderPicker(true)}><FolderOpen size={16}/> Open results folder</button>}
        {isTauri()&&<button type="button" className="button secondary" disabled={busy} onClick={()=>void chooseOutputFolder()}><FolderOpen size={16}/> Open results folder</button>}
        <button type="button" className="button secondary" disabled={busy} onClick={()=>resultInput.current?.click()}><FileText size={16}/> Open results table</button>
        <select aria-label="Matrix level for manual import" value={manualMatrixLevel} onChange={e=>setManualMatrixLevel(e.target.value as MatrixLevel)}><option value="protein">Protein</option><option value="peptide">Peptide</option></select>
        <button type="button" className="button secondary" disabled={busy} onClick={()=>matrixInput.current?.click()}><FileText size={16}/> Open quantification table</button>
        <input hidden ref={resultInput} type="file" accept=".tsv,text/tab-separated-values" onChange={e=>void loadLocal(e,'results')}/>
        <input hidden ref={matrixInput} type="file" accept=".tsv,text/tab-separated-values" onChange={e=>void loadLocal(e,'matrix')}/>
      </div>
    </div>
    {!isTauri()&&<div className="web-preview-banner" role="status">Your results stay on this computer. Nothing is uploaded.</div>}
    {exampleLoaded&&<div className="alert amber" role="status"><TriangleAlert size={17}/><strong>Example data, not a real measurement.</strong> Open your own results to see real values.</div>}
    {root&&<div className="results-file"><FolderOpen size={16}/><strong title={root}>{root}</strong><span>{manualRoot?'Opened folder':'Latest analysis'}</span>{manualRoot&&linkedRun&&<button className="text-button" type="button" onClick={()=>{
      void (async()=>{try{
        // React and privileged Rust reader must target the same source after a manual folder switch.
        if(!isTauri())await browserSelectResults(linkedRun.outputDir);
        setManualRoot('');setError('');
      }catch(e){setError(`Could not go back to the latest analysis: ${String(e)}`);}})();
    }}>Back to latest analysis</button>}</div>}
    {busy&&<div className="alert info" role="status">Loading results… large analyses can take a minute.</div>}
    {error&&<div className="alert error" role="alert"><TriangleAlert size={17}/>{error}</div>}
    {note&&<div className="alert amber"><TriangleAlert size={17}/>{note}</div>}
    {artifacts.length>0&&<div className="results-artifact-picker"><label>Results table <select value={selectedResultPath} onChange={e=>{const artifact=artifacts.find(a=>a.path===e.target.value);if(artifact)void loadFromArtifact(artifact);}}><option value="">Choose a table…</option>{artifacts.filter(a=>a.kind==='results').map(a=><option key={a.path} value={a.path}>{a.name}</option>)}</select></label>
      <label>Quantification <select value="" onChange={e=>{const artifact=artifacts.find(a=>a.path===e.target.value);if(artifact)void loadFromArtifact(artifact);}}><option value="">Choose a table…</option>{artifacts.filter(a=>a.kind!=='results').map(a=><option key={a.path} value={a.path}>{a.name}</option>)}</select></label></div>}
    {!data && !matrices.peptide && !matrices.protein && !scoreQc && !busy && <section className="work-card results-empty"><FileText size={32}/><h2>No results open</h2><p>Results from your latest analysis open here automatically. You can also open a results folder, or a single results or quantification table.</p></section>}
    {(isTauri()||scienceAvailable)?<div className="score-section">
      <div className="score-section-controls" data-tour="results-score"><div><h2>Identification confidence</h2><p>How well real peptides (targets) separate from decoys, before any FDR filter.</p></div><div className="score-input-actions">
        {scoreFiles.length>0&&<select aria-label="Select scoring workflow" value={scorePath} onChange={e=>void loadWorkflow(e.target.value)}><option value="">Choose a score file…</option>{scoreFiles.map(f=><option key={f.path} value={f.path}>{f.name}</option>)}</select>}
        {isTauri()&&<button type="button" className="button secondary" disabled={scoreBusy} onClick={()=>void chooseWorkflow()}><FolderOpen size={16}/> Open score file</button>}
      </div></div>
      {scoreBusy&&<div className="alert info" role="status">Loading scores…</div>}
      {scoreError&&<div className="alert amber" role="alert"><TriangleAlert size={16}/><span>{scoreError}</span></div>}
      {scoreQc?<div className="score-overview-grid">
        <ScoreQCPlot qc={scoreQc} fdr={scoredFdr}/>
        {scoredFdr?<FdrCurve data={scoredFdr}/>:<section className="work-card fdr-qc-card" aria-live="polite"><h2>Identifications by FDR</h2><p className="muted small">{fdrBusy?'Loading…':fdrError?`Not available: ${fdrError}`:'Not available for this file.'}</p></section>}
      </div>:<p className="results-scoring-note">No score file found. Score files are saved in the results folder (qpx/opendia.feature.parquet).</p>}
    </div>
    :<div className="work-card web-preview-disabled" data-tour="results-score"><h2>Score plots and chromatograms are not available</h2><p>These views need OpenDIA's result reader, which was not found next to this copy of OpenDIA. The results tables below still work.</p></div>}
    {(scoreQc||data)&&<div className="feature-source-toolbar" data-tour="results-source">
      <label htmlFor="feature-table-source"><strong>Show</strong></label>
      <select id="feature-table-source" value={scoreQc?tableSource:'exported'} onChange={e=>{setTableSource(e.target.value as 'scored'|'exported');setSelected(null);}}>
        {scoreQc&&<option value="scored">All candidates, including decoys and low-confidence matches</option>}
        {data&&<option value="exported">Reported identifications</option>}
      </select>
      <span className="muted small">{scoreQc&&tableSource==='scored'?'Every best-scoring candidate per run, before FDR filtering':'Identifications that passed the FDR filter'}</span>
    </div>}
    {scoreQc&&scorePath&&tableSource==='scored'&&scoredFdr&&<>
      <div className="results-metrics" aria-label="Stored q-value identification counts">
        <div className="work-card results-metric"><span>Precursors at 1% FDR</span><strong>{fmt(scoredFdr.countAt1pct)}</strong></div>
        <div className="work-card results-metric"><span>Precursors at 5% FDR</span><strong>{fmt(scoredFdr.countAt5pct)}</strong></div>
        <div className="work-card results-metric"><span>Precursors at 10% FDR</span><strong>{fmt(scoredFdr.countAt10pct)}</strong></div>
        <div className="work-card results-metric"><span>Runs</span><strong>{fmt(scoredFdr.runs)}</strong></div>
      </div>
      <div className="results-summary-head"><strong>Peptides and proteins</strong>
        <label>At FDR <select aria-label="Scored label q-value threshold" value={scoredMetricQ} onChange={e=>setScoredMetricQ(e.target.value as '1'|'5'|'10')}>
          <option value="1">1%</option><option value="5">5%</option><option value="10">10%</option>
        </select></label></div>
      {(()=>{const counts=scoredMetricQ==='1'?scoredFdr.labelsAt1pct:scoredMetricQ==='5'?scoredFdr.labelsAt5pct:scoredFdr.labelsAt10pct;
        return <div className="results-metrics">
          <div className="work-card results-metric"><span>Peptide sequences</span><strong>{counts.peptides===null?'—':fmt(counts.peptides)}</strong></div>
          <div className="work-card results-metric"><span>Modified peptides</span><strong>{counts.peptidoforms===null?'—':fmt(counts.peptidoforms)}</strong></div>
          <div className="work-card results-metric"><span>Proteins</span><strong>{counts.proteins===null?'—':fmt(counts.proteins)}</strong></div>
        </div>;})()}
      <p className="muted small">Counts use the precursor FDR. Peptide and protein numbers count distinct sequences and accessions among those precursors; they are not peptide- or protein-level FDR.</p>
    </>}
    {scoreQc&&scorePath&&tableSource==='scored'&&<ScoredCandidateTable key={scorePath} path={scorePath} root={root} scienceAvailable={scienceAvailable}/>}
    {data&&<>
      <div className="results-file"><FileText size={16}/><strong>{fileName}</strong><span>{fmt(data.totalRows)} rows</span><button type="button" className="text-button" onClick={()=>{setData(null);setIndexedResults('');setIndexedPage(null);setFileName('');setSelectedResultPath('');setExampleLoaded(false);}}>Close</button></div>
      {!indexedResults&&data.totalRows>data.rows.length&&<div className="alert amber"><TriangleAlert size={17}/>Charts include all {fmt(data.totalRows)} rows; the table shows the first {fmt(data.rows.length)}.</div>}
      {data.malformedRows>0&&<div className="alert amber"><TriangleAlert size={17}/>{fmt(data.malformedRows)} unreadable rows were skipped.</div>}
      {(!scoreQc||tableSource==='exported')&&<>
        <div className="results-summary-head"><strong>Summary</strong><label>At FDR <select aria-label="Summary q-value threshold" value={data.thresholdCounts?summaryQ:'all'} disabled={!data.thresholdCounts} onChange={e=>setSummaryQ(e.target.value as '0.01'|'0.05'|'all')}>
          <option value="0.01">1%</option><option value="0.05">5%</option><option value="all">All rows</option>
        </select></label></div>
        {(()=>{
          const stats=summaryQ==='all'||!data.thresholdCounts?null:data.thresholdCounts[summaryQ==='0.01'?'at1pct':'at5pct'];
          return <div className="results-metrics">
            <div className="work-card results-metric"><span>Precursors</span><strong>{fmt(stats?.rows??data.totalRows)}</strong></div>
            <div className="work-card results-metric"><span>Peptide sequences</span><strong>{(stats?stats.sequences:data.sequenceCount)===null?'—':fmt((stats?stats.sequences:data.sequenceCount)!)}</strong></div>
            <div className="work-card results-metric"><span>Modified peptides</span><strong>{(stats?stats.peptides:data.peptideCount)===null?'—':fmt((stats?stats.peptides:data.peptideCount)!)}</strong></div>
            <div className="work-card results-metric"><span>Proteins</span><strong>{(stats?stats.proteins:data.proteinCount)===null?'—':fmt((stats?stats.proteins:data.proteinCount)!)}</strong></div>
            <div className="work-card results-metric"><span>Runs</span><strong>{!data.columns.some(c=>c.kind==='run')?'—':fmt(stats?.runs??data.runs.length)}</strong></div>
          </div>;
        })()}
        <p className="muted small">Counts are for the whole table, before search and filters{data.columns.some(c=>c.kind==='decoy')?', without decoys':''}. Peptide and protein numbers count distinct names; they are not peptide- or protein-level FDR.</p>
      </>}
      <div className="results-plots results-main-plots">
        <section className="work-card results-plot"><div className="results-plot-title"><BarChart3 size={18}/><div><h2>Identifications per run</h2><p>Click a run to show only its rows</p></div></div>{data.columns.some(c=>c.kind==='run')?<RunBars items={data.runs} selected={run} onSelect={changeRun}/>:<p className="muted small">No run column in this table.</p>}</section>
        <section className="work-card results-plot"><div className="results-plot-title"><BarChart3 size={18}/><div><h2>Intensity distribution</h2><p>Number of identifications per intensity range (log₁₀)</p></div></div>{data.intensityCount?<Histogram bins={data.intensityBins}/>:<p className="muted small">No intensity column in this table.</p>}</section>
      </div>

      {(!scoreQc||tableSource==='exported')&&<section className="work-card results-table-card" data-tour="results-table"><div className="results-table-header"><div><h2>Identifications</h2><p>{fmt(filtered.count)} matching rows{indexedBusy?' · loading…':''} · click a row to see its chromatograms and spectrum</p></div><label className="results-search"><Search size={16}/><input type="search" value={query} onChange={e=>{setQuery(e.target.value);setTableScrollTop(0);setSelected(null);}} placeholder="Find peptide, protein, run…" aria-label="Search identification rows"/></label></div>
        <div className="results-filters"><select aria-label="Filter by run" value={run} onChange={e=>changeRun(e.target.value)}><option value="">All runs</option>{data.runs.map(r=><option key={r.label} value={r.label}>{r.label}</option>)}</select><select aria-label="Filter by q-value" disabled={!data.columns.some(c=>c.kind==='q')} value={maxQ===null?'all':String(maxQ)} onChange={e=>{setMaxQ(e.target.value==='all'?null:Number(e.target.value));setTableScrollTop(0);}}><option value="all">Any FDR</option><option value="0.01">FDR ≤ 1%</option><option value="0.05">FDR ≤ 5%</option></select><button type="button" className="button secondary small-btn" onClick={()=>{setQuery('');changeRun('');setMaxQ(null);setColumnFilters({});setTableScrollTop(0);}}>Clear filters</button></div>
        <div ref={tableScrollRef} className="results-table-scroll" onScroll={e=>{const offset=e.currentTarget.scrollTop;setTableScrollTop(old=>Math.floor(old/rowHeight)===Math.floor(offset/rowHeight)?old:offset);}}><table className="results-table"><thead><tr>{data.columns.map(c=><th key={c.kind} aria-sort={sort?.kind===c.kind?(sort.direction==='asc'?'ascending':'descending'):'none'}><button type="button" className="results-sort-button" onClick={()=>changeSort(c.kind)} title={`Sort by ${columnTitle(c)} (${c.label})`}>
          {columnTitle(c)}{sort?.kind!==c.kind?<ArrowUpDown size={13}/>:sort.direction==='asc'?<ArrowUp size={13}/>:<ArrowDown size={13}/>}
        </button></th>)}</tr><tr className="results-column-filters">{data.columns.map(c=><th key={c.kind}>
          {NUMERIC_COLUMNS.has(c.kind)?<div className="results-column-range"><input type="number" step="any" aria-label={`${c.label} minimum`} placeholder="Min" value={columnFilters[c.kind]?.min??''} onChange={e=>updateColumn(c.kind,'min',e.target.value)}/><input type="number" step="any" aria-label={`${c.label} maximum`} placeholder="Max" value={columnFilters[c.kind]?.max??''} onChange={e=>updateColumn(c.kind,'max',e.target.value)}/></div>:c.kind==='decoy'?<select aria-label={`Filter ${c.label}`} value={columnFilters[c.kind]?.text??'all'} onChange={e=>updateColumn(c.kind,'text',e.target.value)}><option value="all">All</option><option value="0">Target</option><option value="1">Decoy</option><option value="[empty]">Missing</option><option value="[present]">Present</option></select>:<input type="search" aria-label={`Filter ${c.label}`} placeholder={c.kind==='featureId'||c.kind==='precursorId'?'Exact ID':'Filter'} value={columnFilters[c.kind]?.text??''} onChange={e=>updateColumn(c.kind,'text',e.target.value)}/>}
          {(columnFilters[c.kind]?.text||columnFilters[c.kind]?.min||columnFilters[c.kind]?.max)&&<button type="button" className="results-column-clear" aria-label={`Clear ${c.label} filter`} onClick={()=>setColumnFilters(old=>{const next={...old};delete next[c.kind];return next;})}>Clear</button>}
        </th>)}</tr></thead><tbody>{firstRow>0&&<tr className="results-virtual-spacer" aria-hidden="true"><td colSpan={data.columns.length} style={{height:firstRow*rowHeight}}/></tr>}{windowRows.map((row,i)=><tr key={firstRow+i} tabIndex={0} aria-selected={selected===row.cells} onClick={()=>setSelected(row.cells)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(row.cells);}}} className={selected===row.cells?'selected':''}>{row.cells.map((cell,j)=><td key={j} title={cell}>{data.columns[j]?.kind==='run'?displayRunBasename(cell):formatCell(data.columns[j]?.kind??'',cell)}</td>)}</tr>)}{pendingRows>0&&<tr className="results-window-placeholder"><td colSpan={data.columns.length} style={{height:pendingRows*rowHeight}} role="status">Loading rows…</td></tr>}{bottomRows>0&&<tr className="results-virtual-spacer" aria-hidden="true"><td colSpan={data.columns.length} style={{height:bottomRows*rowHeight}}/></tr>}</tbody></table>{filtered.count===0&&<p className="results-no-matches">No matching rows.</p>}</div>
        {!indexedResults&&data.rows.length<data.totalRows&&<p className="muted small results-scroll-note">The table shows the first {fmt(data.rows.length)} rows.</p>}
        {selected&&<div className="results-detail"><div><h3>Selected identification</h3><button type="button" className="text-button" onClick={()=>setSelected(null)}>Close detail</button></div><dl>{data.columns.map((c,i)=><div key={c.kind}><dt title={c.label}>{columnTitle(c)}</dt><dd title={selected[i]}>{selected[i]?formatCell(c.kind,selected[i]):'—'}</dd></div>)}</dl></div>}
      </section>}
      {(isTauri()||scienceAvailable)&&selected&&(!scoreQc||tableSource==='exported')&&<LinkedTraceDock root={root} columns={data.columns} cells={selected} enabled={!!root&&!manualResults} scienceAvailable={scienceAvailable} scoringPath={scorePath}/>}
    </>}
    {(matrices.protein||matrices.peptide)&&<section className="matrix-section"><div className="matrix-section-head"><div><h2>Quantification</h2><p>Intensity and completeness of each run</p></div><select value={level} onChange={e=>setLevel(e.target.value as MatrixLevel)} aria-label="Quantification level">{matrices.protein&&<option value="protein">Proteins</option>}{matrices.peptide&&<option value="peptide">Peptides</option>}</select></div>{matrix&&<><p className="muted small">{matrixNames[level]} · {fmt(matrix.rows)} rows · {fmt(matrix.samples.length)} {matrix.samples.length===1?'run':'runs'}{matrix.malformedRows?` · ${fmt(matrix.malformedRows)} unreadable rows skipped`:''}</p><MatrixPlots matrix={matrix}/></>}</section>}
  </div>;
}
