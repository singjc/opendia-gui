import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync,symlinkSync,chmodSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

const config=(raw,ref)=>({
  rawFiles:[raw],reference:ref,outputDir:'',executable:'',libraryMode:'auto',workingFormat:'sqlite',ionMobility:'auto',
  threads:1,keepIntermediates:false,extraArgs:'',rtWindow:null,ms1MzWindow:null,ms2MzWindow:null,
  ms1MzUnit:'ppm',ms2MzUnit:'ppm',maxConcurrentSwaths:null,writeChromatograms:false,writeMobilograms:false,
  resultFormat:'tsv',predictionNce:null,instrumentIndex:null,
});

async function request(base,token,path,body,origin=base){
  const response=await fetch(base+path,{method:body?'POST':'GET',headers:{'X-OpenDIA-Session':token,Origin:origin,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
  return {status:response.status,body:await response.json()};
}

const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function terminal(base,token){
  for(let i=0;i<90;i++){
    const job=(await request(base,token,'/api/local/job')).body.job;
    if(job&&['completed','failed','cancelled'].includes(job.status))return job;
    await delay(40);
  }
  throw new Error('Timed out polling fake engine');
}

test('localhost analysis executes real argv without a shell, validates input roots and token, and serves actual output TSV',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'opendia-worker-test-'));
  const data=join(temp,'data'),outputs=join(temp,'outputs'),dist=join(temp,'dist');
  mkdirSync(data);mkdirSync(outputs);mkdirSync(dist);
  writeFileSync(join(dist,'index.html'),'<html>OpenDIA test</html>');
  const raw=join(data,'sample.mzML'),slow=join(data,'slow.mzML'),reference=join(data,'db.fasta');
  writeFileSync(raw,'mzML');writeFileSync(slow,'mzML');writeFileSync(reference,'>test\nPEPTIDE\n');
  const elsewhere=join(temp,'private.mzML');writeFileSync(elsewhere,'private');
  symlinkSync(elsewhere,join(data,'linked.mzML'));
  const engine=join(temp,'fake-opendia');
  writeFileSync(engine,`#!/usr/bin/env node
const {writeFileSync}=require('node:fs');
const args=process.argv.slice(2);
const out=args[args.indexOf('-out_dir')+1];
console.log('FAKE_NATIVE_ENGINE ' + args.join(' '));
if(args.some(x=>x.includes('slow.mzML'))) setTimeout(()=>{},10000);
else {writeFileSync(out+'/run.results.tsv','filename\\tFullPeptideName\\tm_score\\tfeature_id\\nrun\\tPEPTIDEK\\t0.001\\t9007199254741001\\n');}
`);
  chmodSync(engine,0o755);
  let worker;
  try{
    worker=await createLocalWorker({engine,dataRoot:data,outputRoot:outputs,distRoot:dist,port:0});
    const {url,token}=worker;
    assert.equal((await request(url,'bad','/api/local/status')).status,401);
    assert.equal((await request(url,token,'/api/local/status',null,'https://evil.example')).status,403);
    assert.equal((await request(url,token,'/api/local/status')).body.connected,true);
    assert.equal((await request(url,token,'/api/local/job',{config:config(elsewhere,reference)})).status,400);
    assert.equal((await request(url,token,'/api/local/job',{config:config(join(data,'linked.mzML'),reference)})).status,400);
    assert.equal((await request(url,token,'/api/local/job',{config:{...config(raw,reference),extraArgs:'-ini /tmp/evil'}})).status,400);
    assert.equal((await request(url,token,'/api/local/job',{config:{...config(raw,reference),extraArgs:'-out_dir=/tmp/evil'}})).status,400);
    assert.equal((await request(url,token,'/api/local/job',{config:{...config(raw,reference),extraArgs:'-threads 64'}})).status,400);
    assert.equal((await request(url,token,'/api/local/job',{config:{...config(raw,reference),extraArgs:'-TargetedDataExtraction:write_debug_files \"unclosed'}})).status,400);
    assert.equal((await request(url,token,'/api/local/job',{config:{...config(raw,reference),extraArgs:'-TargetedDataExtraction:readOptions cache '.repeat(200)}})).status,400);
    assert.equal((await request(url,token,'/api/local/job',{config:{...config(raw,reference),extraArgs:Array(129).fill('-placeholder').join(' ')}})).status,400);
    // Native browser file-picker uploads are binary streams, not worker-machine paths.
    async function put(path, bytes, suppliedToken=token, origin=url){
      return fetch(url+path,{method:'POST',headers:{'X-OpenDIA-Session':suppliedToken,'Origin':origin,'Content-Type':'application/octet-stream'},body:bytes});
    }
    assert.equal((await put('/api/local/upload?kind=raw&name=blocked.mzML',Buffer.from('test'),'wrong')).status,401);
    assert.equal((await put('/api/local/upload?kind=raw&name=blocked.mzML',Buffer.from('test'),token,'https://evil.test')).status,403);
    assert.equal((await put('/api/local/upload?kind=raw&name=run.mzML.gz',Buffer.from('bad'))).status,400);
    // Bruker .d.zip is ZIP64-capable staging, not a direct .zip argument to OpenDIA.
    const zipped=join(temp,'run.d.zip');
    const unsafe=join(temp,'unsafe.d.zip');
    const linkZip=join(temp,'link.d.zip');
    const python=process.platform==='win32'?'py':'python3';
    const prefix=process.platform==='win32'?['-3']:[];
    execFileSync(python,[...prefix,'-c',`import sys, zipfile
with zipfile.ZipFile(sys.argv[1],'w') as z:
 z.writestr('run.d/analysis.tdf','TDFZIP')
 z.writestr('run.d/sub/frame.bin','FRAMEZIP')
with zipfile.ZipFile(sys.argv[2],'w') as z:
 z.writestr('../escape','BAD')
with zipfile.ZipFile(sys.argv[3],'w') as z:
 info=zipfile.ZipInfo('run.d/unsafe-link')
 info.create_system=3
 info.external_attr=(0o120777 << 16)
 z.writestr(info,'/etc/passwd')
`,zipped,unsafe,linkZip]);
    assert.equal((await put('/api/local/upload?kind=raw&name=unsafe.d.zip',readFileSync(unsafe))).status,400);
    assert.equal((await put('/api/local/upload?kind=raw&name=links.d.zip',readFileSync(linkZip))).status,400);
    assert.equal((await put('/api/local/upload?kind=raw&name=bad.d.zip',Buffer.from('not a zip'))).status,400);
    const zippedResponse=await put('/api/local/upload?kind=raw&name=run.d.zip',readFileSync(zipped));
    const zippedBody=await zippedResponse.json();
    assert.equal(zippedResponse.status,201,JSON.stringify(zippedBody));
    assert.match(zippedBody.path,/input\.d$/);
    assert.equal(readFileSync(join(zippedBody.path,'analysis.tdf'),'utf8'),'TDFZIP');
    assert.equal(readFileSync(join(zippedBody.path,'sub','frame.bin'),'utf8'),'FRAMEZIP');
    // A staged .d path, not a ZIP path, is handed back to the shared native argument builder.
    // Extracted files are accessible by their paths and never by a public asset URL.
    assert.equal((await put('/api/local/upload?kind=raw&name=..%2Foutside.mzML',Buffer.from('bad'))).status,400);
    const uploadedRaw=await (await put('/api/local/upload?kind=raw&name=browser.mzML',Buffer.from('BROWSER_MZML'))).json();
    const uploadedRef=await (await put('/api/local/upload?kind=reference&name=browser.fasta',Buffer.from('>sp|P12345\nPEPTIDE\n'))).json();
    assert.equal(readFileSync(uploadedRaw.path,'utf8'),'BROWSER_MZML');
    assert.equal(readFileSync(uploadedRef.path,'utf8'),'>sp|P12345\nPEPTIDE\n');
    assert.match(uploadedRaw.path,/\.browser-uploads/);
    assert.equal((await request(url,token,'/api/local/job',{config:config(uploadedRaw.path,elsewhere)})).status,400);
    const folderStarted=await request(url,token,'/api/local/directory/start',{name:'sample.d',expectedFiles:2});
    assert.equal(folderStarted.status,201);
    const folderId=folderStarted.body.id;
    assert.equal((await put(`/api/local/directory/file?id=${folderId}&path=..%2Fescape`,Buffer.from('bad'))).status,400);
    assert.equal((await put(`/api/local/directory/file?id=${folderId}&path=analysis.tdf`,Buffer.from('TDF'))).status,201);
    assert.equal((await request(url,token,'/api/local/directory/finish',{id:folderId})).status,400);
    assert.equal((await put(`/api/local/directory/file?id=${folderId}&path=sub%2Fframe.bin`,Buffer.from('FRAME'))).status,201);
    const folderFinished=await request(url,token,'/api/local/directory/finish',{id:folderId});
    assert.equal(folderFinished.status,201);
    assert.equal(readFileSync(join(folderFinished.body.path,'sub','frame.bin'),'utf8'),'FRAME');
    assert.equal((await request(url,token,'/api/local/directory/finish',{id:folderId})).status,400);
    assert.equal((await put(`/api/local/directory/file?id=${folderId}&path=late.bin`,Buffer.from('late'))).status,400);
    const zippedRun=await request(url,token,'/api/local/job',{config:config(zippedBody.path,uploadedRef.path)});
    assert.equal(zippedRun.status,202,JSON.stringify(zippedRun.body));
    assert.equal((await terminal(url,token)).status,'completed');
    const uploadedRun=await request(url,token,'/api/local/job',{config:config(folderFinished.body.path,uploadedRef.path)});
    assert.equal(uploadedRun.status,202,JSON.stringify(uploadedRun.body));
    assert.equal((await terminal(url,token)).status,'completed');
    const advanced = '-TargetedDataExtraction:write_debug_files true -TargetedDataExtraction:readOptions cache';
    const started=await request(url,token,'/api/local/job',{config:{...config(raw,reference),extraArgs:advanced}});
    assert.equal(started.status,202,JSON.stringify(started.body));
    const completed=await terminal(url,token);
    assert.equal(completed.status,'completed',completed.logs.join('\n'));
    assert.ok(completed.logs.some(line=>line.includes('-TargetedDataExtraction:write_debug_files true')));
    assert.ok(completed.logs.some(line=>line.includes('-TargetedDataExtraction:readOptions cache')));
    assert.equal(completed.resultAvailable,true);
    assert.ok(completed.logs.some(line=>line.includes('FAKE_NATIVE_ENGINE')));
    assert.match(completed.outputDir,/outputs/);
    const response=await fetch(url+'/api/local/job/results',{headers:{'X-OpenDIA-Session':token}});
    assert.equal(response.status,200);
    const content=await response.text();
    assert.match(content,/9007199254741001/);
    assert.ok(readFileSync(join(completed.outputDir,'opendia.log'),'utf8').includes('FAKE_NATIVE_ENGINE'));
    const startedSlow=await request(url,token,'/api/local/job',{config:config(slow,reference)});
    assert.equal(startedSlow.status,202);
    assert.equal((await request(url,token,'/api/local/job',{config:config(raw,reference)})).status,409);
    assert.equal((await request(url,token,'/api/local/job/cancel',{})).status,200);
    assert.equal((await terminal(url,token)).status,'cancelled');
  }finally{
    if(worker)await worker.close();
    rmSync(temp,{recursive:true,force:true});
  }
});
