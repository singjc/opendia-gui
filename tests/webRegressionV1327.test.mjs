import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('a real-sized OpenDIA.results.tsv is discovered instead of reported absent',async()=>{
  const root=mkdtempSync(join(tmpdir(),'opendia-large-result-'));
  const data=join(root,'data'),out=join(root,'out'),dist=join(root,'dist');
  for(const folder of [data,out,dist])mkdirSync(folder);
  writeFileSync(join(dist,'index.html'),'<title>local OpenDIA</title>');
  writeFileSync(join(data,'a.mzML'),'raw');writeFileSync(join(data,'a.fasta'),'>protein\nACDEFG\n');
  const engine=join(root,'engine');
  // Sparse measured-size fixture: does not allocate 228 MiB in the test or transfer data.
  writeFileSync(engine,`#!/usr/bin/env node
const {writeFileSync,truncateSync}=require('node:fs');
const args=process.argv.slice(2),dir=args[args.indexOf('-out_dir')+1];
const path=dir+'/OpenDIA.results.tsv';writeFileSync(path,'filename\\tm_score\\n');truncateSync(path,228*1024*1024);
`);
  chmodSync(engine,0o755);
  let worker;
  try{
    worker=await createLocalWorker({engine,dataRoot:data,outputRoot:out,distRoot:dist,port:0});
    const headers={'X-OpenDIA-Session':worker.token,Origin:worker.url};
    const cfg={rawFiles:[join(data,'a.mzML')],reference:join(data,'a.fasta'),outputDir:'',executable:'',libraryMode:'auto',workingFormat:'sqlite',ionMobility:'auto',threads:1,keepIntermediates:true,extraArgs:'',rtWindow:null,ms1MzWindow:null,ms2MzWindow:null,ms1MzUnit:'ppm',ms2MzUnit:'ppm',maxConcurrentSwaths:null,writeChromatograms:false,writeMobilograms:false,resultFormat:'tsv',predictionNce:null,instrumentIndex:null};
    const response=await fetch(worker.url+'/api/local/job',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({config:cfg})});
    assert.equal(response.status,202);
    let job;
    for(let i=0;i<80;i++){
      job=(await (await fetch(worker.url+'/api/local/job',{headers})).json()).job;
      if(['completed','failed','cancelled'].includes(job?.status))break;
      await wait(40);
    }
    assert.equal(job?.status,'completed');
    assert.ok(job.logCount>=1,'server log cursor must be monotonic and present in poll snapshots');
    assert.equal(job.resultAvailable,true,'a 228 MiB results TSV is a valid completed Results artifact');
    const listing=await (await fetch(worker.url+'/api/local/job/artifacts',{headers})).json();
    assert.deepEqual(listing.artifacts.map(x=>x.name),['OpenDIA.results.tsv']);
    assert.equal(listing.artifacts[0].bytes,228*1024*1024);
    // A History selection must be activated on the worker before the Rust readers
    // can access it; changing only the React selected folder leaves stale readers.
    const historical=join(out,'historical');mkdirSync(historical);
    writeFileSync(join(historical,'older.results.tsv'),'filename\tm_score\nold\t0.002\n');
    const selected=await fetch(worker.url+'/api/local/results/select',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({path:historical})});
    assert.equal(selected.status,200);
    const selectedJob=(await selected.json()).job;
    assert.equal(selectedJob.outputDir,historical);
    assert.match(selectedJob.id,/^saved-/);
    const afterSelection=(await (await fetch(worker.url+'/api/local/job',{headers})).json()).job;
    assert.equal(afterSelection.id,selectedJob.id);

    const manifest=async(content)=>{
      const result=await fetch(worker.url+'/api/local/manifest',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify({name:'batch.json',content})});
      return {status:result.status,body:await result.json()};
    };
    const valid=await manifest(JSON.stringify({rawFiles:Array(17).fill('a.mzML')}));
    assert.equal(valid.status,200,'more than sixteen runs should not be rejected merely by the manifest limit');
    assert.deepEqual(valid.body.files,[join(data,'a.mzML')]);
    const tooMany=await manifest(JSON.stringify({rawFiles:Array(65).fill('a.mzML')}));
    assert.equal(tooMany.status,400);
    assert.match(tooMany.body.error,/65 paths/);
    const empty=await manifest(JSON.stringify({rawFiles:[]}));
    assert.equal(empty.status,400);assert.match(empty.body.error,/contains no raw paths/);
  }finally{if(worker)await worker.close();rmSync(root,{recursive:true,force:true});}
});

test('browser selection, log clearing, single XIC layout are anchored in shared components',()=>{
  const app=readFileSync('src/App.tsx','utf8');
  const results=readFileSync('src/ResultsExplorer.tsx','utf8');
  const dock=readFileSync('src/LinkedTraceDock.tsx','utf8');
  const plot=readFileSync('src/TracePlot.tsx','utf8');
  const css=readFileSync('src/styles.css','utf8');
  assert.match(app,/clearedLogJob\.current\?\.id===job\.id/);
  assert.match(app,/publishedCompletedWorkerJob\.current!==job\.id/);
  assert.match(results,/sourceKey=JSON\.stringify\(\[root,/);
  assert.match(results,/resultSelectionNonce/);
  assert.match(results,/await browserSelectResults\(linkedRun\.outputDir\)/);
  assert.match(app,/await browserSelectResults\(item\.outputDir\)/);
  assert.match(app,/publishedCompletedWorkerJob\.current!==job\.id/);
  assert.match(results,/if\(changedRoot\)\{setIndexedResults\(\x27\x27\);setIndexedPage\(null\);manualResultRef\.current=false;setData\(null\)/);
  assert.match(dock,/linked-trace-body \$\{compare&&availableRuns\.length>1\?'is-comparison':!both\?'is-single':''\}/);
  assert.match(css,/\.linked-trace-body\.is-single\{height:auto;max-height:none/);
  assert.match(plot,/const LEFT=122, RIGHT=884/);
});
