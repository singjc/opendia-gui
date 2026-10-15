import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,existsSync,rmSync,symlinkSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const config=(raw,reference)=>({rawFiles:[raw],reference,outputDir:'',executable:'',libraryMode:'auto',workingFormat:'sqlite',ionMobility:'auto',threads:1,keepIntermediates:true,extraArgs:'',rtWindow:null,ms1MzWindow:null,ms2MzWindow:null,ms1MzUnit:'ppm',ms2MzUnit:'ppm',maxConcurrentSwaths:null,writeChromatograms:true,writeMobilograms:true,resultFormat:'tsv',predictionNce:null,instrumentIndex:null});

test('permanent History deletion requires same-origin typed confirmation, valid completed UUID folder, and never touches original inputs',async()=>{
  const root=mkdtempSync(join(tmpdir(),'opendia-delete-'));
  const data=join(root,'inputs'),out=join(root,'jobs'),dist=join(root,'dist'),engine=join(root,'fake-openDIA');
  for(const dir of [data,out,dist])mkdirSync(dir);
  writeFileSync(join(dist,'index.html'),'<h1>Test</h1>');
  const raw=join(data,'input.mzML'),reference=join(data,'library.pqp'),privateFile=join(data,'valuable.txt');
  writeFileSync(raw,'original spectra');writeFileSync(reference,'original library');writeFileSync(privateFile,'KEEP');
  writeFileSync(engine,`#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2);const dir=args[args.indexOf('-out_dir')+1];
setTimeout(()=>{fs.writeFileSync(dir+'/OpenDIA.results.tsv','filename\\tm_score\\ninput.mzML\\t0.001\\n'); console.log('Finished successfully');},220);
`);
  chmodSync(engine,0o755);
  let worker;
  try {
    worker=await createLocalWorker({engine,dataRoot:data,outputRoot:out,distRoot:dist,port:0});
    const cookie=(await fetch(worker.url+'/')).headers.get('set-cookie').split(';')[0];
    const request=(path,body,origin=worker.url,headers={})=>fetch(worker.url+path,{method:body?'POST':'GET',headers:{Origin:origin,Cookie:cookie,...headers,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const start=await request('/api/local/job',{config:config(raw,reference)});
    const payload=await start.json();assert.equal(start.status,202,JSON.stringify(payload));
    const {id}=payload;
    assert.match(id,/^[0-9a-f-]{36}$/);
    const dir=join(out,id);
    // No active run may be removed, even after typing the confirmation phrase.
    assert.equal((await request('/api/local/history/delete-files',{id,confirmation:'DELETE'})).status,409);
    let completed=false;
    for(let i=0;i<120;i++){
      const job=(await (await request('/api/local/job')).json()).job;
      if(job?.status==='completed'){completed=true;break;}
      await sleep(25);
    }
    assert.equal(completed,true);
    assert.equal(existsSync(join(dir,'OpenDIA.results.tsv')),true);
    // Foreign Origin/CSRF, missing authorization, wrong confirmation, forged IDs all fail.
    assert.equal((await request('/api/local/history/delete-files',{id,confirmation:'DELETE'},'https://attacker.invalid')).status,403);
    assert.equal((await fetch(worker.url+'/api/local/history/delete-files',{method:'POST',headers:{Origin:worker.url,'Content-Type':'application/json'},body:JSON.stringify({id,confirmation:'DELETE'})})).status,401);
    assert.equal((await request('/api/local/history/delete-files',{id,confirmation:'yes'})).status,400);
    assert.equal((await request('/api/local/history/delete-files',{id:'../inputs',confirmation:'DELETE'})).status,404);
    assert.equal(existsSync(dir),true);
    // A symlink nested in a valid run is unlinked, never followed to its original data.
    symlinkSync(data,join(dir,'external-input-link'));
    const deleted=await request('/api/local/history/delete-files',{id,confirmation:'DELETE'});
    assert.equal(deleted.status,200,await deleted.text());
    assert.equal(existsSync(dir),false);
    assert.equal(readFileSync(privateFile,'utf8'),'KEEP');
    assert.equal(readFileSync(raw,'utf8'),'original spectra');
    assert.equal(readFileSync(reference,'utf8'),'original library');
    assert.equal(existsSync(out),true);
    assert.deepEqual((await (await request('/api/local/history')).json()).jobs,[]);
    assert.equal((await request('/api/local/history/delete-files',{id,confirmation:'DELETE'})).status,404);
    assert.match(readFileSync(join(out,'.opendia-job-history-v1.json'),'utf8'),/forgotten/);
  }finally {if(worker)await worker.close();rmSync(root,{recursive:true,force:true});}
});

test('layout and destructive History actions remain separate and bounded',()=>{
  const app=readFileSync('src/App.tsx','utf8');
  const css=readFileSync('src/styles.css','utf8');
  const worker=readFileSync('scripts/web-analysis-server.mjs','utf8');
  const protocol=readFileSync('src/webAnalysis.ts','utf8');
  const gridEnd=app.indexOf('<section className="work-card raw-files-card"');
  assert.ok(gridEnd>app.indexOf('data-tour="analysis-settings"'));
  assert.ok(gridEnd<app.indexOf('data-tour="analysis-scientific"'));
  assert.match(app,/raw-file-table-scroll/);
  assert.match(css,/\.raw-file-table-scroll\{max-height:280px;max-width:100%;min-width:0;overflow:auto/);
  assert.match(app,/>Remove from History<\/button>/);
  assert.match(app,/> Delete files…<\/button>/);
  assert.match(app,/role="alertdialog" aria-modal="true"/);
  assert.match(app,/deleteConfirmation!=='DELETE'/);
  assert.match(worker,/if\(confirmation!=='DELETE'\)/);
  assert.match(worker,/runName!==id/);
  assert.match(worker,/await removeDirectory\(dir,\{recursive:true,force:false,maxRetries:0\}\)/);
  assert.match(protocol,/LOCAL_WORKER_PROTOCOL = 30/);
});
