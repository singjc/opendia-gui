import {useEffect,useMemo,useRef,useState} from 'react';
import {scienceInvoke} from './scienceService.ts';
import {ArrowDown,ArrowUp,ArrowUpDown,Search} from 'lucide-react';
import type {ScoredFeature,ScoredPage,ScoredQuery,ScoredSort,ScoredSortColumn} from './scoring.ts';
import {SCORED_TRACE_COLUMNS,scoredTraceCells,scoredWindowOffset} from './scoring.ts';
import LinkedTraceDock from './LinkedTraceDock.tsx';
import {pageNeedsRefresh,pageContainsViewport} from './virtualPage.ts';
import {columnTitle,formatCell} from './results.ts';

const WINDOW=200;
const ROW_HEIGHT=35;
const VIEW_ROWS=20;
const fmt=(n:number)=>n.toLocaleString();
type Range={min:string;max:string};
type Filters={search:string;run:string;peptide:string;featureId:string;precursorId:string;
  label:'all'|'target'|'decoy';charge:Range;score:Range;q:Range;rt:Range;left:Range;right:Range};
const empty=():Filters=>({search:'',run:'',peptide:'',featureId:'',precursorId:'',label:'all',
  charge:{min:'',max:''},score:{min:'',max:''},q:{min:'',max:''},rt:{min:'',max:''},
  left:{min:'',max:''},right:{min:'',max:''}});
// Same columns, order and titles as the reported identifications table.
type Column={kind:string;sort?:ScoredSortColumn;value:(r:ScoredFeature)=>string|number|boolean|null|undefined};
const COLUMNS:Column[]=[
  {kind:'run',sort:'run',value:r=>r.run},
  {kind:'peptide',sort:'peptide',value:r=>r.peptide},
  {kind:'sequence',value:r=>r.sequence},
  {kind:'protein',value:r=>r.protein},
  {kind:'q',sort:'q',value:r=>r.qValue},
  {kind:'globalQ',sort:'global_q',value:r=>r.globalQ},
  {kind:'intensity',sort:'intensity',value:r=>r.intensity},
  {kind:'rt',sort:'rt',value:r=>r.rt},
  {kind:'charge',sort:'charge',value:r=>r.charge},
  {kind:'decoy',sort:'decoy',value:r=>r.decoy},
  {kind:'precursorId',sort:'precursor_id',value:r=>r.precursorId},
  {kind:'featureId',sort:'feature_id',value:r=>r.featureId},
  {kind:'rtLeft',sort:'left',value:r=>r.rtLeft},
  {kind:'rtRight',sort:'right',value:r=>r.rtRight},
  {kind:'score',sort:'score',value:r=>r.score},
];
const title=(c:Column)=>columnTitle({kind:c.kind,label:c.kind,sourceIndex:0});
const raw=(c:Column,r:ScoredFeature)=>{const v=c.value(r);return v===null||v===undefined?'':typeof v==='boolean'?(v?'1':'0'):String(v);};
const cellText=(c:Column,r:ScoredFeature)=>{const v=raw(c,r);return !v?'—':c.kind==='run'?v.split(/[\\/]/).at(-1)||v:formatCell(c.kind,v);};
const number=(v:string):number|undefined=>v.trim()&&Number.isFinite(Number(v))?Number(v):undefined;
const exact=(v:string):string|undefined=>v.trim()||undefined;
function asQuery(path:string,filters:Filters,sort:ScoredSort,offset:number):ScoredQuery {
  return {path,offset,limit:WINDOW,sort,label:filters.label,
    search:exact(filters.search),run:exact(filters.run),peptide:exact(filters.peptide),
    featureId:exact(filters.featureId),precursorId:exact(filters.precursorId),
    minQ:number(filters.q.min),maxQ:number(filters.q.max),
    minScore:number(filters.score.min),maxScore:number(filters.score.max),
    minCharge:number(filters.charge.min),maxCharge:number(filters.charge.max),
    minRt:number(filters.rt.min),maxRt:number(filters.rt.max),
    minLeft:number(filters.left.min),maxLeft:number(filters.left.max),
    minRight:number(filters.right.min),maxRight:number(filters.right.max)};
}

/** Existing Results table presentation; native filtering/sorting precedes virtual scrolling. */
export default function ScoredCandidateTable({path,root,scienceAvailable=false}:{path:string;root:string;scienceAvailable?:boolean}) {
  const [filters,setFilters]=useState<Filters>(empty);
  const [debounced,setDebounced]=useState<Filters>(filters);
  const [sort,setSort]=useState<ScoredSort>('q_asc');
  const [scrollTop,setScrollTop]=useState(0);
  const scrollRef=useRef<HTMLDivElement|null>(null);
  const scrollTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const [response,setResponse]=useState<{key:string;page:ScoredPage}|null>(null);
  const [selected,setSelected]=useState<ScoredFeature|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  useEffect(()=>{const timer=setTimeout(()=>setDebounced(filters),250);return ()=>clearTimeout(timer);},[filters]);
  useEffect(()=>()=>{if(scrollTimer.current!==null)clearTimeout(scrollTimer.current);},[]);
  const topRow=Math.floor(scrollTop/ROW_HEIGHT);
  const filterKey=JSON.stringify(asQuery(path,debounced,sort,0));
  const cachedPage=response?.key===filterKey&&debounced===filters?response.page:null;
  // Prefetch before the viewport reaches the end of the 200-row native window.
  // Keeping the current page mounted avoids white flashes during normal scrolling.
  const offset=cachedPage&&!pageNeedsRefresh(cachedPage,topRow,VIEW_ROWS,40,cachedPage.total)
    ?cachedPage.offset:scoredWindowOffset(scrollTop,ROW_HEIGHT);
  const query=useMemo(()=>asQuery(path,debounced,sort,offset),[path,debounced,sort,offset]);
  useEffect(()=>{
    if(!path)return;
    let cancelled=false;
    setLoading(true);setError('');
    void scienceInvoke<ScoredPage>('query_scored_features',{query})
      .then(result=>{if(!cancelled)setResponse({key:filterKey,page:result});})
      .catch(e=>{if(!cancelled){setError(String(e));setResponse(null);}})
      .finally(()=>{if(!cancelled)setLoading(false);});
    return ()=>{cancelled=true;};
  },[query,filterKey]);
  function resetPosition(){
    if(scrollTimer.current!==null){clearTimeout(scrollTimer.current);scrollTimer.current=null;}
    setSelected(null);setScrollTop(0);
    if(scrollRef.current)scrollRef.current.scrollTop=0;
  }
  function onVirtualScroll(top:number){
    // ponytail: do not enqueue a native SQLite query for every scrollbar step.
    // Bounded window requests run after rapid scroll activity settles.
    if(scrollTimer.current!==null)clearTimeout(scrollTimer.current);
    scrollTimer.current=setTimeout(()=>{scrollTimer.current=null;setScrollTop(top);},90);
  }
  function update<K extends keyof Filters>(key:K,value:Filters[K]){setFilters(old=>({...old,[key]:value}));resetPosition();}
  function updateRange(key:'charge'|'score'|'q'|'rt'|'left'|'right',which:keyof Range,value:string){
    setFilters(old=>({...old,[key]:{...old[key],[which]:value}}));resetPosition();
  }
  function orderBy(key:ScoredSortColumn){setSort(old=>old===`${key}_asc`?`${key}_desc`:`${key}_asc`);resetPosition();}
  // A prior page at the same offset must never be presented as a new
  // target/decoy filter or sort result while its native query is pending.
  const total=cachedPage?.total??response?.page.total??0;
  const hasViewport=pageContainsViewport(cachedPage,topRow,VIEW_ROWS,total);
  const shown=hasViewport?cachedPage!.rows:[];
  const pending=!!path&&!hasViewport&&total>0;
  const above=hasViewport?cachedPage!.offset:topRow;
  const pendingRows=pending?Math.min(VIEW_ROWS,Math.max(0,total-above)):0;
  const below=Math.max(0,total-above-shown.length-pendingRows);
  const selectedCells=selected?scoredTraceCells(selected):null;
  const range=(key:'charge'|'score'|'q'|'rt'|'left'|'right',title:string)=><div className="results-column-range">
    <input type="number" step={key==='charge'?'1':'any'} aria-label={`${title} minimum`} placeholder="Min" value={filters[key].min} onChange={e=>updateRange(key,'min',e.target.value)}/>
    <input type="number" step={key==='charge'?'1':'any'} aria-label={`${title} maximum`} placeholder="Max" value={filters[key].max} onChange={e=>updateRange(key,'max',e.target.value)}/>
  </div>;
  const filterCell=(key:ScoredSortColumn,title:string)=>{
    if(key==='decoy')return <select aria-label={`Filter ${title}`} value={filters.label} onChange={e=>update('label',e.target.value as Filters['label'])}><option value="all">All</option><option value="target">Target</option><option value="decoy">Decoy</option></select>;
    if(key==='global_q'||key==='intensity')return null;
    if(key==='charge'||key==='score'||key==='q'||key==='rt'||key==='left'||key==='right')return range(key,title);
    const field=key==='feature_id'?'featureId':key==='precursor_id'?'precursorId':key;
    return <input type="search" aria-label={`Filter ${title}`} placeholder={key==='feature_id'||key==='precursor_id'?'Exact ID':'Filter'} value={filters[field]} onChange={e=>update(field,e.target.value)}/>;
  };
  return <div className="scored-explorer">
    <section className="work-card results-table-card" data-tour="results-table">
      <div className="results-table-header"><div><h2>All candidates</h2><p>{fmt(total)} targets and decoys, before FDR filtering</p></div><label className="results-search"><Search size={16}/><input type="search" value={filters.search} onChange={e=>update('search',e.target.value)} placeholder="Find peptide or run…" aria-label="Search scored candidates"/></label></div>
      <div className="results-filters"><button type="button" className="button secondary small-btn" onClick={()=>{setFilters(empty());setSort('q_asc');resetPosition();}}>Clear filters</button><span className="muted small">Filter under each column · click a header to sort · click a row to see its chromatograms</span></div>
      {error&&<p role="alert" className="alert amber">{error}</p>}
      <div ref={scrollRef} className="results-table-scroll scored-table-scroll" onScroll={e=>onVirtualScroll(e.currentTarget.scrollTop)}>
        <table className="results-table scored-table"><thead><tr>{COLUMNS.map(c=><th key={c.kind} aria-sort={c.sort&&sort===`${c.sort}_asc`?'ascending':c.sort&&sort===`${c.sort}_desc`?'descending':'none'}>{c.sort?<button type="button" className="results-sort-button" onClick={()=>orderBy(c.sort!)} title={`Sort ${title(c)}`}>
          {title(c)}{sort===`${c.sort}_asc`?<ArrowUp size={13}/>:sort===`${c.sort}_desc`?<ArrowDown size={13}/>:<ArrowUpDown size={13}/>}
        </button>:<span className="results-sort-button">{title(c)}</span>}</th>)}</tr><tr className="results-column-filters">{COLUMNS.map(c=><th key={c.kind}>{c.sort?filterCell(c.sort,title(c)):null}</th>)}</tr></thead>
        <tbody>{above>0&&<tr className="results-virtual-spacer" aria-hidden="true"><td colSpan={COLUMNS.length} style={{height:above*ROW_HEIGHT}}/></tr>}
          {shown.map((row,i)=><tr key={`${row.runId}:${row.featureId}:${above+i}`} tabIndex={0} aria-selected={selected?.runId===row.runId&&selected?.featureId===row.featureId} onClick={()=>setSelected(row)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(row);}}} className={selected?.runId===row.runId&&selected?.featureId===row.featureId?'selected':''}>
            {COLUMNS.map(c=><td key={c.kind} title={raw(c,row)}>{cellText(c,row)}</td>)}
          </tr>)}
          {pending&&<tr className="results-window-placeholder"><td colSpan={COLUMNS.length} style={{height:pendingRows*ROW_HEIGHT}} role="status">Loading rows…</td></tr>}
          {below>0&&<tr className="results-virtual-spacer" aria-hidden="true"><td colSpan={COLUMNS.length} style={{height:below*ROW_HEIGHT}}/></tr>}
        </tbody></table>
        {loading&&!pending&&<p role="status" className="scored-window-status">Loading more rows…</p>}
        {!loading&&total===0&&<p className="results-no-matches">No matching candidates.</p>}
      </div>
      {selected&&<div className="results-detail"><div><h3>Selected candidate</h3><button className="text-button" type="button" onClick={()=>setSelected(null)}>Close detail</button></div><dl>{COLUMNS.map(c=><div key={c.kind}><dt>{title(c)}</dt><dd title={raw(c,selected)}>{cellText(c,selected)}</dd></div>)}</dl>{selected.qValue!==null&&selected.qValue>0.01&&<p className="muted small">Above 1% FDR, so not among the reported identifications.</p>}</div>}
    </section>
    {selectedCells&&<LinkedTraceDock root={root} columns={SCORED_TRACE_COLUMNS} cells={selectedCells} enabled={!!root} scienceAvailable={scienceAvailable} scoringPath={path}/>}
    {!root&&<p className="muted small">Open the results folder to see chromatograms.</p>}
  </div>;
}
