/** Persistent, source-keyed, disk-backed TSV projection for localhost Results.
 * No complete source TSV or arbitrary number of feature rows is transferred to React.
 * SQL is used only for lookup and presentation; stored q-values are never recalibrated.
 */
import {DatabaseSync} from 'node:sqlite';
import {createReadStream,existsSync,mkdirSync,renameSync,rmSync,statSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {identifyColumns,NUMERIC_COLUMNS} from '../src/results.ts';

const active = new Map();
const asNumber = s => s?.trim() && Number.isFinite(Number(s)) ? Number(s) : null;
const qEdges=[0,.001,.005,.01,.02,.05,.1,.5,1];
const qLabels=['0–0.001','0.001–0.005','0.005–0.01','0.01–0.02','0.02–0.05','0.05–0.1','0.1–0.5','0.5–1'];
const intensityLabels=['<10^0',...Array.from({length:11},(_,i)=>`10^${i}–10^${i+1}`),'≥10^11'];
const normalize=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'');

function fingerprint(file){
  const info=statSync(file,{bigint:true});
  return createHash('sha256').update(`${file}\0${info.dev}\0${info.ino}\0${info.size}\0${info.mtimeNs}`).digest('hex');
}
function databasePath(file,root){
  const name=createHash('sha256').update(file).digest('hex');
  return join(root,`${name}.sqlite`);
}
function validIndex(db,fp){
  try{return db.prepare('SELECT value FROM meta WHERE key=?').get('fingerprint')?.value===fp;}catch{return false;}
}
async function build(file,dest,fp){
  const tmp=`${dest}.${randomUUID()}.tmp`;
  const db=new DatabaseSync(tmp);
  try{
    // A private temporary file that is deleted on failure: no journal or fsync while loading (large analyses have
    // tens of millions of rows, and a sync every few thousand rows made indexing take hours on spinning disks).
    db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-262144; CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE features(row_id INTEGER PRIMARY KEY,cells TEXT NOT NULL,run TEXT NOT NULL,q REAL,intensity REAL,qbin INTEGER,ibin INTEGER,target INTEGER,sequence TEXT,peptide TEXT,protein TEXT);');
    const insert=db.prepare('INSERT INTO features(cells,run,q,intensity,qbin,ibin,target,sequence,peptide,protein) VALUES(?,?,?,?,?,?,?,?,?,?)');
    let headers,columns,indexes={},bad=0,rows=0;
    const lines=createInterface({input:createReadStream(file,{highWaterMark:256*1024}),crlfDelay:Infinity});
    db.exec('BEGIN');
    try{
      for await (const line of lines){
        if(line.length>16*1024*1024)throw new Error('Results TSV contains an oversized row (>16 MiB).');
        if(!line.trim()||(!headers&&line.startsWith('#')&&!line.includes('\t')))continue;
        if(!headers){
          headers=line.replace(/^\uFEFF/,'').split('\t');
          if(headers.length<2||new Set(headers.map(normalize)).size!==headers.length)throw new Error('Invalid TSV header.');
          columns=identifyColumns(headers);
          if(!columns.length)throw new Error('Results TSV contains no recognised OpenDIA columns.');
          indexes=Object.fromEntries(columns.map(c=>[c.kind,c.sourceIndex]));
          continue;
        }
        const parts=line.split('\t');
        if(parts.length!==headers.length){bad++;continue;}
        const lookup=key=>indexes[key]===undefined?'':parts[indexes[key]];
        const rawq=asNumber(lookup('q'));
        const q=rawq!==null&&rawq>=0&&rawq<=1?rawq:null;
        const intensity=asNumber(lookup('intensity'));
        const positive=intensity!==null&&intensity>0?intensity:null;
        const qbin=q===null?null:Math.max(0,qEdges.findIndex((e,i)=>i>0&&q<=e)-1);
        const ibin=positive===null?null:Math.max(0,Math.min(12,Math.floor(Math.log10(positive))+1));
        const decoy=lookup('decoy').trim().toLowerCase();
        const target=indexes.decoy===undefined||['0','false','target'].includes(decoy)?1:0;
        const run=lookup('run')||'Unspecified run',sequence=lookup('sequence'),peptide=lookup('peptide'),protein=lookup('protein');
        insert.run(JSON.stringify(columns.map(c=>parts[c.sourceIndex])),run,q,positive,qbin,ibin,target,sequence,peptide,protein);
        rows++;
        if(rows%2500===0)await new Promise(resolve=>setImmediate(resolve));
      }
    }finally{db.exec('COMMIT');lines.close();}
    if(!headers)throw new Error('Results TSV is empty.');
    // Indexes are built once after loading, which is much faster than keeping them up to date row by row.
    db.exec('CREATE INDEX run_idx ON features(run); CREATE INDEX q_idx ON features(q);');
    db.prepare('INSERT INTO meta(key,value) VALUES(?,?)').run('fingerprint',fp);
    db.prepare('INSERT INTO meta(key,value) VALUES(?,?)').run('columns',JSON.stringify(columns));
    db.prepare('INSERT INTO meta(key,value) VALUES(?,?)').run('sourceColumns',String(headers.length));
    db.prepare('INSERT INTO meta(key,value) VALUES(?,?)').run('malformedRows',String(bad));
    db.exec('PRAGMA optimize');
    db.close();
    // The Results overview (distinct peptides and proteins, counts at 1% and 5%) scans every row: count it once
    // now and keep it, rather than on every worker start (minutes for tens of millions of rows).
    const overview=summarise(tmp);
    const writable=new DatabaseSync(tmp);
    writable.prepare('INSERT INTO meta(key,value) VALUES(?,?)').run('summary',JSON.stringify(overview));
    writable.close();
    // Source may change while scanning. Never publish a partial/stale index.
    if(fingerprint(file)!==fp)throw new Error('Results TSV changed while indexing; retry once writing completes.');
    renameSync(tmp,dest);
  }catch(err){try{db.close();}catch{} rmSync(tmp,{force:true});throw err;}
}
export async function ensureResultsIndex(file,root){
  mkdirSync(root,{recursive:true,mode:0o700});
  const fp=fingerprint(file), dest=databasePath(file,root);
  const key=`${dest}:${fp}`;
  if(active.has(key))return active.get(key);
  const promise=(async()=>{
    if(existsSync(dest)){
      const db=new DatabaseSync(dest,{readOnly:true});
      const good=validIndex(db,fp);db.close();
      if(good)return dest;
    }
    await build(file,dest,fp);
    return dest;
  })();
  active.set(key,promise);
  try{return await promise;}finally{active.delete(key);}
}
function withDb(path,fn){
  const db=new DatabaseSync(path,{readOnly:true});
  db.function('finite_number',{deterministic:true},value=>typeof value==='string' && value.trim()!=='' && Number.isFinite(Number(value))?1:0);
  try{return fn(db);}finally{db.close();}
}
const summaryCache=new Map();
export function indexedResultsSummary(path){
  const source=statSync(path,{bigint:true});
  const key=JSON.stringify([path,String(source.ino),String(source.mtimeNs),String(source.size)]);
  if(summaryCache.has(key))return summaryCache.get(key);
  const stored=withDb(path,db=>db.prepare('SELECT value FROM meta WHERE key=?').get('summary')?.value);
  const summary=stored?JSON.parse(stored):summarise(path);
  if(summaryCache.size>=8)summaryCache.clear();
  summaryCache.set(key,summary);
  return summary;
}
function summarise(path){
  return withDb(path,db=>{
  const value=k=>db.prepare('SELECT value FROM meta WHERE key=?').get(k)?.value;
  const aggregate=sql=>db.prepare(sql).get();
  const total=aggregate('SELECT COUNT(*) AS n,COUNT(q) AS nq,COUNT(intensity) AS ni,COUNT(DISTINCT NULLIF(sequence,\'\')) AS seq,COUNT(DISTINCT NULLIF(peptide,\'\')) AS pep,COUNT(DISTINCT NULLIF(protein,\'\')) AS prot FROM features');
  const columns=JSON.parse(value('columns'));
  const kinds=new Set(columns.map(c=>c.kind));
  const runs=db.prepare('SELECT run AS label,COUNT(*) AS count FROM features GROUP BY run ORDER BY count DESC').all();
  const bins=(key,labels)=>{
    const counts=new Map(db.prepare(`SELECT ${key} AS bucket,COUNT(*) AS n FROM features WHERE ${key} IS NOT NULL GROUP BY ${key}`).all().map(r=>[r.bucket,r.n]));
    return labels.map((label,i)=>({label,count:counts.get(i)??0}));
  };
  const threshold=q=>{
    const x=db.prepare('SELECT COUNT(*) AS rows,COUNT(DISTINCT NULLIF(sequence,\'\')) AS sequences,COUNT(DISTINCT NULLIF(peptide,\'\')) AS peptides,COUNT(DISTINCT NULLIF(protein,\'\')) AS proteins,COUNT(DISTINCT run) AS runs FROM features WHERE q<=? AND target=1').get(q);
    return {...x,sequences:kinds.has('sequence')?x.sequences:null,peptides:kinds.has('peptide')?x.peptides:null,proteins:kinds.has('protein')?x.proteins:null};
  };
  return {totalRows:total.n,rows:[],columns,sourceColumns:Number(value('sourceColumns')),malformedRows:Number(value('malformedRows')),
    thresholdCounts:kinds.has('q')&&total.nq>0?{at1pct:threshold(.01),at5pct:threshold(.05)}:null,
    sequenceCount:kinds.has('sequence')?total.seq:null,peptideCount:kinds.has('peptide')?total.pep:null,proteinCount:kinds.has('protein')?total.prot:null,
    qCount:total.nq,intensityCount:total.ni,runs,qBins:bins('qbin',qLabels),intensityBins:bins('ibin',intensityLabels)};
  });
}
const escapeLike=s=>s.replace(/[\\%_]/g,m=>`\\${m}`);
const pageCountCache=new Map(); // ponytail: bounded warm query counts; source inode/mtime separates rebuilt indexes.
export function indexedResultsPage(path,params={}){return withDb(path,db=>{
  const cols=JSON.parse(db.prepare('SELECT value FROM meta WHERE key=?').get('columns').value);
  const colMap=new Map(cols.map((c,i)=>[c.kind,i]));
  const limit=params.limit??80,offset=params.offset??0;
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>200)throw new Error('Invalid Results page bounds.');
  const where=[],args=[];
  if(params.run){where.push('run=?');args.push(params.run);}
  if(params.maxQ!==null&&params.maxQ!==undefined){if(!Number.isFinite(params.maxQ)||params.maxQ<0||params.maxQ>1)throw new Error('Invalid q-value filter.');where.push('q<=?');args.push(params.maxQ);}
  if(params.query){
    if(typeof params.query!=='string'||params.query.length>256)throw new Error('Search text too long.');
    where.push('LOWER(cells) LIKE ? ESCAPE \'\\\'');args.push(`%${escapeLike(params.query.toLowerCase())}%`);
  }
  const filters=params.columnFilters||{};
  if(Object.keys(filters).length>cols.length)throw new Error('Too many filters.');
  for(const [kind,f] of Object.entries(filters)){
    const index=colMap.get(kind);
    if(index===undefined||!f||typeof f!=='object')throw new Error('Unknown Results filter.');
    const cell=`json_extract(cells,'$[${index}]')`;
    const text=String(f.text||'').trim();
    if(text.length>256)throw new Error('Results filter is too long.');
    if(text==='[empty]')where.push(`${cell}=''`);
    else if(text==='[present]')where.push(`${cell}<>''`);
    else if(text){
      if(['featureId','precursorId'].includes(kind)){where.push(`${cell}=?`);args.push(text);}
      else if(kind==='decoy'&&text==='0')where.push(`LOWER(${cell}) IN ('0','false','target')`);
      else if(kind==='decoy'&&text==='1')where.push(`LOWER(${cell}) IN ('1','true','decoy')`);
      else{where.push(`LOWER(${cell}) LIKE ? ESCAPE '\\'`);args.push(`%${escapeLike(text.toLowerCase())}%`);}
    }
    for(const bound of ['min','max']){
      const raw=f[bound];
      if(raw===undefined||raw==='')continue;
      const num=Number(raw);
      if(!NUMERIC_COLUMNS.has(kind)||!Number.isFinite(num))throw new Error('Invalid numeric filter.');
      where.push(`finite_number(${cell})=1 AND CAST(${cell} AS REAL) ${bound==='min'?'>=':'<='} ?`);args.push(num);
    }
  }
  const predicate=where.length?`WHERE ${where.join(' AND ')}`:'';
  let order='row_id ASC';
  if(params.sort){
    const {kind,direction}=params.sort, index=colMap.get(kind);
    if(index===undefined||!['asc','desc'].includes(direction))throw new Error('Invalid Results sort.');
    const cell=`json_extract(cells,'$[${index}]')`;
    const dir=direction.toUpperCase();
    // OpenMS 64-bit IDs stay decimal strings. Sort positive IDs by digit length, then lexical value.
    const expr=['featureId','precursorId'].includes(kind)?`LENGTH(${cell}) ${dir},${cell} COLLATE BINARY ${dir}`:
      NUMERIC_COLUMNS.has(kind)?`CAST(${cell} AS REAL) ${dir}`:`${cell} COLLATE NOCASE ${dir}`;
    order=`(${cell}='') ASC, ${expr},row_id ASC`;
  }
  const source=statSync(path,{bigint:true});
  const countKey=JSON.stringify([path,String(source.ino),String(source.mtimeNs),predicate,args]);
  let count=pageCountCache.get(countKey);
  if(count===undefined){
    count=db.prepare(`SELECT COUNT(*) AS n FROM features ${predicate}`).get(...args).n;
    if(pageCountCache.size>=64)pageCountCache.clear();
    pageCountCache.set(countKey,count);
  }
  const rows=db.prepare(`SELECT cells,run,q FROM features ${predicate} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args,limit,offset)
    .map(r=>({cells:JSON.parse(r.cells),run:r.run,q:r.q}));
  return {count,offset,rows};
});}
