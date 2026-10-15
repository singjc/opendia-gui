import {useEffect,useMemo,useRef,useState} from 'react';
import {scienceInvoke} from './scienceService.ts';
import {ArrowDown,ArrowUp,ArrowUpDown,Search} from 'lucide-react';
import type {ScoredFeature,ScoredPage,ScoredQuery,ScoredSort,ScoredSortColumn} from './scoring.ts';
import {SCORED_TRACE_COLUMNS,scoredTraceCells,scoredWindowOffset} from './scoring.ts';
import LinkedTraceDock from './LinkedTraceDock.tsx';
import {pageNeedsRefresh,pageContainsViewport} from './virtualPage.ts';

const WINDOW=200;
const ROW_HEIGHT=35;
const VIEW_ROWS=20;
const fmt=(n:number)=>n.toLocaleString();
const display=(v:number|null)=>v===null?'—':Number(v).toPrecision(6);
type Range={min:string;max:string};
type Filters={search:string;run:string;peptide:string;featureId:string;precursorId:string;
  label:'all'|'target'|'decoy';charge:Range;score:Range;q:Range;rt:Range;left:Range;right:Range};
const empty=():Filters=>({search:'',run:'',peptide:'',featureId:'',precursorId:'',label:'all',
  charge:{min:'',max:''},score:{min:'',max:''},q:{min:'',max:''},rt:{min:'',max:''},
  left:{min:'',max:''},right:{min:'',max:''}});
const HEADERS:{key:ScoredSortColumn;title:string}[]=[
  {key:'run',title:'filename'},{key:'feature_id',title:'feature_id'},
  {key:'precursor_id',title:'precursor_id'},{key:'peptide',title:'FullPeptideName'},
  {key:'charge',title:'Charge'},{key:'decoy',title:'decoy'},
  {key:'score',title:'d_score'},{key:'q',title:'m_score (MS2 q)'},
  {key:'rt',title:'RT'},{key:'left',title:'leftWidth'},{key:'right',title:'rightWidth'},
];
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
    if(key==='charge'||key==='score'||key==='q'||key==='rt'||key==='left'||key==='right')return range(key,title);
    const field=key==='feature_id'?'featureId':key==='precursor_id'?'precursorId':key;
    return <input type="search" aria-label={`Filter ${title}`} placeholder={key==='feature_id'||key==='precursor_id'?'Exact ID':'Filter / [empty]'} value={filters[field]} onChange={e=>update(field,e.target.value)}/>;
  };
  return <div className="scored-explorer">
    <section className="work-card results-table-card" data-tour="results-table">
      <div className="results-table-header"><div><h2>All scored rank-1 candidates</h2><p>{fmt(total)} matching target and decoy candidates · complete native source</p></div><label className="results-search"><Search size={16}/><input type="search" value={filters.search} onChange={e=>update('search',e.target.value)} placeholder="Find peptide or run…" aria-label="Search scored candidates"/></label></div>
      <div className="results-filters"><button type="button" className="button secondary small-btn" onClick={()=>{setFilters(empty());setSort('q_asc');resetPosition();}}>Clear filters</button><span className="muted small">Filter beneath each column · click a header to sort</span></div>
      {error&&<p role="alert" className="alert amber">{error}</p>}
      <div ref={scrollRef} className="results-table-scroll scored-table-scroll" onScroll={e=>onVirtualScroll(e.currentTarget.scrollTop)}>
        <table className="results-table scored-table"><thead><tr>{HEADERS.map(h=><th key={h.key} aria-sort={sort===`${h.key}_asc`?'ascending':sort===`${h.key}_desc`?'descending':'none'}><button type="button" className="results-sort-button" onClick={()=>orderBy(h.key)} title={`Sort ${h.title}`}>
          {h.title}{sort===`${h.key}_asc`?<ArrowUp size={13}/>:sort===`${h.key}_desc`?<ArrowDown size={13}/>:<ArrowUpDown size={13}/>}
        </button></th>)}</tr><tr className="results-column-filters">{HEADERS.map(h=><th key={h.key}>{filterCell(h.key,h.title)}</th>)}</tr></thead>
        <tbody>{above>0&&<tr className="results-virtual-spacer" aria-hidden="true"><td colSpan={HEADERS.length} style={{height:above*ROW_HEIGHT}}/></tr>}
          {shown.map((row,i)=><tr key={`${row.runId}:${row.featureId}:${above+i}`} tabIndex={0} aria-selected={selected?.runId===row.runId&&selected?.featureId===row.featureId} onClick={()=>setSelected(row)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setSelected(row);}}} className={selected?.runId===row.runId&&selected?.featureId===row.featureId?'selected':''}>
            <td title={`${row.run} · run ID: ${row.runId}`}>{row.run}</td><td>{row.featureId}</td><td>{row.precursorId}</td><td title={row.peptide??'No library modified sequence'}>{row.peptide||'—'}</td><td>{row.charge??'—'}</td><td>{row.decoy?'Decoy':'Target'}</td><td>{display(row.score)}</td><td>{display(row.qValue)}</td><td>{display(row.rt)}</td><td>{display(row.rtLeft)}</td><td>{display(row.rtRight)}</td>
          </tr>)}
          {pending&&<tr className="results-window-placeholder"><td colSpan={HEADERS.length} style={{height:pendingRows*ROW_HEIGHT}} role="status">Loading scored feature rows…</td></tr>}
          {below>0&&<tr className="results-virtual-spacer" aria-hidden="true"><td colSpan={HEADERS.length} style={{height:below*ROW_HEIGHT}}/></tr>}
        </tbody></table>
        {loading&&!pending&&<p role="status" className="scored-window-status">Fetching more scored rows…</p>}
        {!loading&&total===0&&<p className="results-no-matches">No matching scored candidates.</p>}
      </div>
      <p className="muted small results-scroll-note">Scroll to browse {fmt(total)} scored rows. Native queries filter and sort all candidates before displaying at most {WINDOW} rows. Feature and precursor IDs remain exact decimal strings.</p>
      {selected&&<div className="results-detail"><div><h3>Selected scored candidate</h3><button className="text-button" type="button" onClick={()=>setSelected(null)}>Close detail</button></div><p>Rank {selected.rank} · {selected.decoy?'Decoy':'Target'} · {selected.qValue===null?'No stored MS2 q-value':`Stored MS2 q-value ${selected.qValue}`}. Scored candidates are not automatically accepted identifications.</p></div>}
    </section>
    {selectedCells&&<LinkedTraceDock root={root} columns={SCORED_TRACE_COLUMNS} cells={selectedCells} enabled={!!root} scienceAvailable={scienceAvailable} scoringPath={path}/>}
    {!root&&<p className="muted small">Select the matching OpenDIA output directory to link saved XIC/XIM.</p>}
  </div>;
}
