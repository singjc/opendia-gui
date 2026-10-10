import {useEffect,useMemo,useState} from 'react';
import type {ChangeEvent} from 'react';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {ArrowLeft,ArrowRight,Search} from 'lucide-react';
import type {ScoredFeature,ScoredFdr,ScoredPage,ScoredQuery} from './scoring.ts';
import {SCORED_TRACE_COLUMNS,scoredTraceCells} from './scoring.ts';
import LinkedTraceDock from './LinkedTraceDock.tsx';
import FdrCurve from './FdrCurve.tsx';

const SIZE=100;
const fmt=(n:number)=>n.toLocaleString();
const display=(v:number|null)=>v===null?'—':Number(v).toPrecision(6);

/** Native queries cover the complete scored source; never filter an arbitrary React page. */
export default function ScoredCandidateTable({path,root,onFdr}:{path:string;root:string;onFdr:(value:ScoredFdr|null)=>void}) {
  const [search,setSearch]=useState('');
  const [run,setRun]=useState('');
  const [label,setLabel]=useState<'all'|'target'|'decoy'>('all');
  const [maxQ,setMaxQ]=useState('');
  const [minScore,setMinScore]=useState('');
  const [maxScore,setMaxScore]=useState('');
  const [featureId,setFeatureId]=useState('');
  const [precursorId,setPrecursorId]=useState('');
  const [sort,setSort]=useState<ScoredQuery['sort']>('q_asc');
  const [page,setPage]=useState(0);
  const [data,setData]=useState<ScoredPage|null>(null);
  const [selected,setSelected]=useState<ScoredFeature|null>(null);
  const [fdr,setFdr]=useState<ScoredFdr|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  // Debounce text input: each native query is cancellable at UI level.
  const [querySearch,setQuerySearch]=useState('');
  useEffect(()=>{const handle=setTimeout(()=>setQuerySearch(search),250);return ()=>clearTimeout(handle);},[search]);
  const reset=()=>{setPage(0);setSelected(null);};
  useEffect(()=>{setSearch('');setRun('');setLabel('all');setMaxQ('');setMinScore('');setMaxScore('');setFeatureId('');setPrecursorId('');setPage(0);setData(null);setSelected(null);setFdr(null);onFdr(null);},[path]);
  useEffect(()=>{
    if(!path||!isTauri())return;
    let cancelled=false;
    setFdr(null);onFdr(null);
    void invoke<ScoredFdr>('read_scored_fdr',{path}).then(result=>{if(!cancelled){setFdr(result);onFdr(result);}})
      .catch(e=>{if(!cancelled)setError(`Stored q-value summary: ${String(e)}`);});
    return ()=>{cancelled=true;};
  },[path]);
  const query=useMemo<ScoredQuery>(()=>{
    const request:ScoredQuery={path,offset:page*SIZE,limit:SIZE,label,sort};
    if(querySearch.trim())request.search=querySearch.trim();
    if(run.trim())request.run=run.trim();
    if(maxQ.trim()&&Number.isFinite(Number(maxQ)))request.maxQ=Number(maxQ);
    if(minScore.trim()&&Number.isFinite(Number(minScore)))request.minScore=Number(minScore);
    if(maxScore.trim()&&Number.isFinite(Number(maxScore)))request.maxScore=Number(maxScore);
    if(featureId.trim())request.featureId=featureId.trim();
    if(precursorId.trim())request.precursorId=precursorId.trim();
    return request;
  },[path,page,label,sort,querySearch,run,maxQ,minScore,maxScore,featureId,precursorId]);
  useEffect(()=>{
    if(!path||!isTauri())return;
    let cancelled=false;
    setLoading(true);setError('');
    void invoke<ScoredPage>('query_scored_features',{query}).then(result=>{if(!cancelled)setData(result);})
      .catch(e=>{if(!cancelled){setData(null);setError(String(e));}})
      .finally(()=>{if(!cancelled)setLoading(false);});
    return ()=>{cancelled=true;};
  },[query]);
  const set=(setter:(v:string)=>void)=>(event:ChangeEvent<HTMLInputElement|HTMLSelectElement>)=>{setter(event.target.value);reset();};
  const selectedCells=selected?scoredTraceCells(selected):null;
  return <div className="scored-explorer">
    {fdr&&<FdrCurve data={fdr}/>}
    <section className="work-card results-table-card"><div className="results-table-header"><div><h2>All scored rank-1 candidates</h2><p>Target and decoy candidates, including those above the reporting threshold · native indexed, bounded queries</p></div></div>
      <div className="scored-filter-grid">
        <label><Search size={14}/> Text <input type="search" value={search} onChange={set(setSearch)} placeholder="Peptide / run"/></label>
        <label>Run (exact) <input value={run} onChange={set(setRun)} placeholder="Filename or run ID"/></label>
        <label>Target / decoy <select value={label} onChange={e=>{setLabel(e.target.value as typeof label);reset();}}><option value="all">Both</option><option value="target">Targets</option><option value="decoy">Decoys</option></select></label>
        <label>Max q-value <input type="number" min="0" max="1" step="any" value={maxQ} onChange={set(setMaxQ)} placeholder="No limit"/></label>
        <label>Min d-score <input type="number" step="any" value={minScore} onChange={set(setMinScore)}/></label>
        <label>Max d-score <input type="number" step="any" value={maxScore} onChange={set(setMaxScore)}/></label>
        <label>Feature ID (exact) <input value={featureId} inputMode="numeric" onChange={set(setFeatureId)} placeholder="64-bit decimal"/></label>
        <label>Precursor ID (exact) <input value={precursorId} inputMode="numeric" onChange={set(setPrecursorId)} placeholder="64-bit decimal"/></label>
        <label>Sort <select value={sort} onChange={e=>{setSort(e.target.value as typeof sort);reset();}}><option value="q_asc">q ascending</option><option value="q_desc">q descending</option><option value="score_desc">Score descending</option><option value="score_asc">Score ascending</option><option value="feature_id">Feature ID</option></select></label>
        <button className="button secondary small-btn" type="button" onClick={()=>{setSearch('');setRun('');setLabel('all');setMaxQ('');setMinScore('');setMaxScore('');setFeatureId('');setPrecursorId('');setSort('q_asc');reset();}}>Clear filters</button>
      </div>
      {loading&&<p role="status" className="muted small">Querying complete scored source…</p>}
      {error&&<p role="alert" className="alert amber">{error}</p>}
      {data&&<><p className="muted small">{fmt(data.total)} matching rank-1 scored candidates · page {page+1} of {Math.max(1,Math.ceil(data.total/SIZE))} · identifiers preserved as decimal text</p>
        <div className="results-table-scroll"><table className="results-table scored-table"><thead><tr>{['Run','Feature ID','Precursor ID','Peptidoform','z','Target/decoy','d-score','MS2 q-value','RT','Left','Right'].map(c=><th key={c}>{c}</th>)}</tr></thead><tbody>{data.rows.map((row,i)=><tr key={`${row.run}:${row.featureId}:${i}`} tabIndex={0} aria-selected={selected===row} className={selected===row?'selected':''} onClick={()=>setSelected(row)} onKeyDown={e=>{if(e.key==='Enter'){setSelected(row);}}}>
          <td title={`Source: ${row.run}; run ID: ${row.runId}`}>{row.run||'—'}</td><td>{row.featureId}</td><td>{row.precursorId}</td><td>{row.peptide||'—'}</td><td>{row.charge??'—'}</td><td>{row.decoy?'Decoy':'Target'}</td><td>{display(row.score)}</td><td>{display(row.qValue)}</td><td>{display(row.rt)}</td><td>{display(row.rtLeft)}</td><td>{display(row.rtRight)}</td>
        </tr>)}</tbody></table>{data.rows.length===0&&<p className="results-no-matches">No matching scored candidates.</p>}</div>
        <div className="scored-pager"><button type="button" className="button secondary small-btn" disabled={page===0||loading} onClick={()=>{setPage(p=>p-1);setSelected(null);}}><ArrowLeft size={15}/> Previous</button><span>{fmt(Math.min(data.total,page*SIZE+1))}–{fmt(Math.min(data.total,(page+1)*SIZE))} of {fmt(data.total)}</span><button type="button" className="button secondary small-btn" disabled={loading||(page+1)*SIZE>=data.total} onClick={()=>{setPage(p=>p+1);setSelected(null);}}>Next <ArrowRight size={15}/></button></div>
      </>}
      {selected&&<div className="results-detail"><div><h3>Selected scored candidate</h3><button className="text-button" type="button" onClick={()=>setSelected(null)}>Close</button></div><p>Stored rank {selected.rank}, {selected.decoy?'decoy':'target'}. A scored candidate is not an accepted identification solely because it has a discriminant score. {selected.qValue===null?'No valid stored q-value.':`Stored MS2 q-value ${selected.qValue}.`}</p></div>}
    </section>
    {selectedCells&&<LinkedTraceDock root={root} columns={SCORED_TRACE_COLUMNS} cells={selectedCells} enabled={!!root}/>}
    {!root&&<p className="muted small">To link a scored candidate to saved XIC/XIM, select its corresponding OpenDIA output directory above.</p>}
  </div>;
}
