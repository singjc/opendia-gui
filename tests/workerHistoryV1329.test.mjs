import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,existsSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const analysis=(raw,reference)=>({rawFiles:[raw],reference,outputDir:'',executable:'',libraryMode:'auto',workingFormat:'sqlite',ionMobility:'auto',threads:1,keepIntermediates:true,extraArgs:'',rtWindow:null,ms1MzWindow:null,ms2MzWindow:null,ms1MzUnit:'ppm',ms2MzUnit:'ppm',maxConcurrentSwaths:null,writeChromatograms:true,writeMobilograms:true,resultFormat:'tsv',predictionNce:null,instrumentIndex:null});

test('worker persistent history survives browser and worker restarts; removing history preserves analysis files',async()=>{
  const root=mkdtempSync(join(tmpdir(),'opendia-history-'));
  const data=join(root,'data'),out=join(root,'out'),dist=join(root,'dist'),engine=join(root,'fake-openDIA');
  for(const directory of [data,out,dist])mkdirSync(directory);
  writeFileSync(join(dist,'index.html'),'<h1>OpenDIA</h1>');
  const raw=join(data,'input.mzML'),reference=join(data,'reference.pqp');
  writeFileSync(raw,'test');writeFileSync(reference,'test');
  writeFileSync(engine,`#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2);
const out=args[args.indexOf('-out_dir')+1];
fs.writeFileSync(out+'/OpenDIA.results.tsv','filename\\tm_score\\ninput.mzML\\t0.001\\n');
console.log('Finished successfully');
`);chmodSync(engine,0o755);
  let worker;
  async function boot(){
    worker=await createLocalWorker({engine,dataRoot:data,outputRoot:out,distRoot:dist,port:0});
    const cookie=(await fetch(worker.url+'/')).headers.get('set-cookie').split(';')[0];
    return async(path,body,origin=worker.url)=>fetch(worker.url+path,{method:body?'POST':'GET',headers:{Origin:origin,Cookie:cookie,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  }
  try{
    let request=await boot();
    const response=await request('/api/local/job',{config:analysis(raw,reference)});
    assert.equal(response.status,202,await response.text());
    // Follow the current job until the mock engine has completed.
    let job;
    for(let i=0;i<100;i++){
      job=(await (await request('/api/local/job')).json()).job;
      if(job?.status==='completed')break;
      await sleep(35);
    }
    assert.equal(job.status,'completed');
    const first=(await (await request('/api/local/history')).json()).jobs;
    assert.equal(first.length,1);
    assert.equal(first[0].id,job.id);
    assert.equal(first[0].status,'completed');
    assert.equal(first[0].resultAvailable,true);
    assert.equal((await (await request('/api/local/history/log?id='+encodeURIComponent(job.id))).json()).text.includes('Finished successfully'),true);
    // This test models the empty React state after a browser quit and a fresh cookie.
    const browserCookie=(await fetch(worker.url+'/')).headers.get('set-cookie').split(';')[0];
    assert.ok(browserCookie);
    assert.equal((await (await request('/api/local/history')).json()).jobs[0].id,job.id);
    await worker.close();worker=null;
    request=await boot();
    assert.equal((await (await request('/api/local/history')).json()).jobs[0].status,'completed');
    assert.equal((await request('/api/local/history/forget',{id:job.id},'https://attacker.invalid')).status,403);
    assert.equal((await request('/api/local/history/forget',{id:job.id})).status,200);
    assert.equal(existsSync(join(job.outputDir,'OpenDIA.results.tsv')),true);
    assert.equal((await (await request('/api/local/history')).json()).jobs.length,0);
    await worker.close();worker=null;
    request=await boot();
    assert.deepEqual((await (await request('/api/local/history')).json()).jobs,[]);
    assert.match(readFileSync(join(out,'.opendia-job-history-v1.json'),'utf8'),/forgotten/);
  }finally{if(worker)await worker.close();rmSync(root,{recursive:true,force:true});}
});

test('source contracts: filename display is basename-only but the selected raw field remains untouched',()=>{
  const source=readFileSync('src/ResultsExplorer.tsx','utf8');
  assert.match(source,/displayRunBasename\(cell\):formatCell\(/);
  assert.match(source,/title=\{cell\}/);
  assert.match(source,/cells=\{selected\}/);
  const app=readFileSync('src/App.tsx','utf8');
  const css=readFileSync('src/styles.css','utf8');
  assert.match(app,/raw-file-summary/);
  assert.match(app,/raw-file-table-scroll/);
  assert.match(css,/\.raw-file-table-scroll\{max-height:280px;max-width:100%;min-width:0;overflow:auto/);
});

test('score QC reuses an existing valid indexed source and worker bounds long reads',()=>{
  const scoring=readFileSync('src-tauri/src/scoring.rs','utf8');
  const worker=readFileSync('scripts/web-analysis-server.mjs','utf8');
  assert.match(scoring,/fn score_qc_from_cached_index\(/);
  assert.match(scoring,/version != SCORE_INDEX_VERSION/);
  assert.match(scoring,/if let Some\(qc\) = score_qc_from_cached_index/);
  assert.match(worker,/activeScoring===0&&activeScience<2/);
  assert.match(worker,/!LIGHT_SCIENCE\.has\(command\)\)activeScoring\+\+/);
  assert.match(worker,/10\*60\*1000/);
});
