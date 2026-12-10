import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ensureResultsIndex,indexedResultsSummary,indexedResultsPage} from '../scripts/worker-results-index.mjs';
import {readResults,filterResultRows} from '../src/results.ts';

const HEAD='filename\tFullPeptideName\tSequence\tProteinName\tm_score\tIntensity\tfeature_id\tprecursor_id\tRT\tdecoy';
const ROWS=[
 ['/root/A.raw','P[+16]EPTIDE','PEPTIDE','P1','0.005','1000','9007199254740993','8','100.5','0'],
 ['/root/B.raw','PEPTIDE','PEPTIDE','P1','0.02','1200','9007199254740995','8','110','0'],
 ['/root/B.raw','SECOND','SECOND','P2','0.009','300','9223372036854775807','9','111','1'],
 ['/root/C.raw','SECOND','SECOND','P2','not_available','0','9223372036854775806','9','112','0'],
];
test('disk-backed full Results TSV index preserves feature IDs, summaries, filters and source changes',async()=>{
 const root=mkdtempSync(join(tmpdir(),'opendia-results-index-'));
 try{
  const file=join(root,'full.results.tsv'),storage=join(root,'index');
  const txt=[HEAD,...ROWS.map(r=>r.join('\t'))].join('\n')+'\n';
  writeFileSync(file,txt);
  const path=await ensureResultsIndex(file,storage);
  const indexed=indexedResultsSummary(path);
  const original=await readResults(new Blob([txt]));
  for(const key of ['totalRows','sourceColumns','malformedRows','sequenceCount','peptideCount','proteinCount','qCount','intensityCount','thresholdCounts','runs','qBins','intensityBins'])
    assert.deepEqual(JSON.parse(JSON.stringify(indexed[key])),JSON.parse(JSON.stringify(original[key])),key);
  assert.deepEqual(indexed.rows,[],'source feature rows must not be copied into React');
  // The overview stored at build time matches the one counted by SQL from the index (older indexes).
  const {DatabaseSync}=await import('node:sqlite');
  const {copyFileSync}=await import('node:fs');
  const legacy=join(root,'legacy.sqlite');copyFileSync(path,legacy);
  const db=new DatabaseSync(legacy);db.prepare("DELETE FROM meta WHERE key='summary'").run();db.close();
  assert.deepEqual(JSON.parse(JSON.stringify(indexedResultsSummary(legacy))),indexed);
  const fid=indexed.columns.findIndex(c=>c.kind==='featureId');
  const all=indexedResultsPage(path,{offset:0,limit:2});
  assert.equal(all.count,4);assert.equal(all.rows.length,2);
  assert.equal(all.rows[0].cells[fid],'9007199254740993');
  assert.equal(indexedResultsPage(path,{offset:3,limit:2}).rows[0].cells[fid],'9223372036854775806');
  assert.equal(indexedResultsPage(path,{offset:0,limit:2,columnFilters:{featureId:{text:'9223372036854775807'}}}).rows[0].cells[fid],'9223372036854775807');
  assert.equal(indexedResultsPage(path,{offset:0,limit:2,query:'second',run:'/root/C.raw'}).count,1);
  const filt=indexedResultsPage(path,{offset:0,limit:2,maxQ:.01});
  assert.equal(filt.count,2,'stored q-value filtering is row-level and does not manufacture FDR');
  assert.deepEqual(indexedResultsPage(path,{offset:0,limit:2,sort:{kind:'featureId',direction:'desc'}}).rows.map(r=>r.cells[fid]),['9223372036854775807','9223372036854775806']);
  assert.throws(()=>indexedResultsPage(path,{offset:0,limit:1000}),/bounds/);
  assert.throws(()=>indexedResultsPage(path,{offset:0,limit:2,sort:{kind:'missing',direction:'asc'}}),/sort/);
  writeFileSync(file,txt+ROWS[0].join('\t')+'\n');
  const rebuilt=await ensureResultsIndex(file,storage);
  assert.equal(rebuilt,path);
  assert.equal(indexedResultsSummary(path).totalRows,5,'changed source invalidates cached index');
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('selected XIC rows are each decoded once, no dataset-size row ceiling remains',()=>{
 const src=readFileSync('src-tauri/src/traces.rs','utf8');
 assert.doesNotMatch(src,/MAX_SCAN_ROWS/);
 assert.match(src,/exact_stat_includes\(group,"FEATURE_ID",id\)/);
 assert.doesNotMatch(src,/positions\.next\(\);\s*positions\.next\(\);/);
});

test('authenticated worker indexes an authorised saved TSV and serves bounded pages only',async()=>{
 const {mkdirSync,chmodSync}=await import('node:fs');
 const {createLocalWorker}=await import('../scripts/web-analysis-server.mjs');
 const root=mkdtempSync(join(tmpdir(),'opendia-results-http-'));
 const data=join(root,'data'),out=join(root,'out'),dist=join(root,'dist'),engine=join(root,'fakeOpenDIA');
 [data,out,dist].forEach(dir=>mkdirSync(dir));
 const run=join(out,'saved-001');mkdirSync(run);
 writeFileSync(join(run,'OpenDIA.results.tsv'),[HEAD,...ROWS.map(r=>r.join('\t'))].join('\n')+'\n');
 writeFileSync(join(dist,'index.html'),'<html>OpenDIA</html>');
 writeFileSync(engine,'#!/usr/bin/env node\nprocess.exit(0);\n');chmodSync(engine,0o755);
 let worker;
 try{
  worker=await createLocalWorker({engine,dataRoot:data,outputRoot:out,distRoot:dist,port:0});
  const cookie=(await fetch(worker.url+'/')).headers.get('set-cookie').split(';')[0];
  const headers={Origin:worker.url,Cookie:cookie};
  const auth=(path,body,origin=worker.url)=>fetch(worker.url+path,{method:body?'POST':'GET',headers:{...headers,Origin:origin,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  const selected=await auth('/api/local/results/select',{path:run});
  assert.equal(selected.status,200,await selected.text());
  const res=await auth('/api/local/results/index?name=OpenDIA.results.tsv');
  assert.equal(res.status,200,await res.text());
  assert.equal((await (await auth('/api/local/results/index?name=OpenDIA.results.tsv')).json()).summary.totalRows,4);
  const page=await auth('/api/local/results/page',{name:'OpenDIA.results.tsv',limit:2,offset:2});
  assert.equal(page.status,200,await page.text());
  assert.equal((await (await auth('/api/local/results/page',{name:'OpenDIA.results.tsv',limit:2,offset:2})).json()).rows.length,2);
  assert.equal((await auth('/api/local/results/page',{name:'OpenDIA.results.tsv',limit:2,offset:0},'https://attacker.invalid')).status,403);
  assert.equal((await auth('/api/local/results/index?name=../../data/escape.tsv')).status,404);
  assert.equal((await auth('/api/local/results/page',{name:'OpenDIA.results.tsv',limit:201,offset:0})).status,400);
  const status=await (await auth('/api/local/status')).json();assert.equal(status.protocolVersion,34);
 }finally{if(worker)await worker.close();rmSync(root,{recursive:true,force:true});}
});
