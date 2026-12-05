import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

const fakeAnalysis=(body, ref)=>({
  rawFiles:[body],reference:ref,outputDir:'',executable:'',libraryMode:'auto',workingFormat:'sqlite',ionMobility:'auto',
  threads:1,keepIntermediates:true,extraArgs:'',rtWindow:null,ms1MzWindow:null,ms2MzWindow:null,
  ms1MzUnit:'ppm',ms2MzUnit:'ppm',maxConcurrentSwaths:null,writeChromatograms:true,writeMobilograms:true,
  resultFormat:'tsv',predictionNce:null,instrumentIndex:null,
});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));

test('same-origin science route reuses a read-only binary and rejects arbitrary paths',async()=>{
  const temp=mkdtempSync(join(tmpdir(),'opendia-science-http-'));
  const data=join(temp,'data'),outputs=join(temp,'output'),dist=join(temp,'dist');
  for(const dir of [data,outputs,dist])mkdirSync(dir);
  writeFileSync(join(dist,'index.html'),'<html>OpenDIA</html>');
  const raw=join(data,'run.mzML'),ref=join(data,'ref.fasta');
  writeFileSync(raw,'mzml');writeFileSync(ref,'>test\nPEPTIDEK\n');
  const engine=join(temp,'fake-engine'),reader=join(temp,'fake-science');
  writeFileSync(engine,`#!/usr/bin/env node
const fs=require('fs');const a=process.argv.slice(2);const dir=a[a.indexOf('-out_dir')+1];
fs.writeFileSync(dir+'/test.osw','scored');fs.writeFileSync(dir+'/test.xic','saved');
fs.writeFileSync(dir+'/run.results.tsv','filename\\tFullPeptideName\\tm_score\\nrun\\tPEPTIDEK\\t0.01\\n');
`);
  writeFileSync(reader,`#!/usr/bin/env node
let payload='';process.stdin.on('data',b=>payload+=b);process.stdin.on('end',()=>{
const request=JSON.parse(payload);const {command,args}=request;
if(command==='discover_scoring_workflows')console.log(JSON.stringify({ok:true,result:[{path:args.outputDir+'/test.osw',name:'test.osw',kind:'osw'}]}));
else if(command==='discover_calibration')console.log(JSON.stringify({ok:true,result:[{run:'run',file:'run.calibration.json',report:{dir:args.outputDir},error:null}]}));
else if(command==='read_scored_fdr')console.log(JSON.stringify({ok:true,result:{countAt1pct:1}}));
else console.log(JSON.stringify({ok:true,result:[]}));
});
`);
  chmodSync(engine,0o755);chmodSync(reader,0o755);
  let worker;
  try{
    worker=await createLocalWorker({engine,dataRoot:data,outputRoot:outputs,distRoot:dist,scienceExecutable:reader,port:0});
    const status=await fetch(worker.url+'/api/local/status',{headers:{'X-OpenDIA-Session':worker.token}});
    assert.equal((await status.json()).scienceAvailable,true);
    const req=(command,args,origin=worker.url,token=worker.token)=>fetch(worker.url+'/api/local/science',{
      method:'POST',headers:{Origin:origin,'Content-Type':'application/json','X-OpenDIA-Session':token},body:JSON.stringify({command,args}),
    });
    assert.equal((await req('discover_scoring_workflows',{outputDir:'/etc'})).status,409);
    const analysis=fakeAnalysis(raw,ref);
    const launch=await fetch(worker.url+'/api/local/job',{method:'POST',headers:{Origin:worker.url,'Content-Type':'application/json','X-OpenDIA-Session':worker.token},body:JSON.stringify({config:analysis})});
    assert.equal(launch.status,202,await launch.text());
    await sleep(250);
    const discovered=await req('discover_scoring_workflows',{outputDir:'/etc'});
    assert.equal(discovered.status,200,await discovered.clone().text());
    const objects=(await discovered.json()).result;
    assert.equal(objects.length,1);
    assert.match(objects[0].path,/test\.osw$/);
    // Calibration reports are always read from the completed analysis folder, never a caller-chosen one.
    const calibration=await req('discover_calibration',{outputDir:'/etc'});
    assert.equal(calibration.status,200,await calibration.clone().text());
    const reports=(await calibration.json()).result;
    assert.equal(reports[0].run,'run');
    assert.notEqual(reports[0].report.dir,'/etc');
    assert.ok(reports[0].report.dir.startsWith(outputs));
    const fdr=await req('read_scored_fdr',{path:objects[0].path});
    assert.equal(fdr.status,200,await fdr.clone().text());
    assert.equal((await fdr.json()).result.countAt1pct,1);
    assert.equal((await req('read_scored_fdr',{path:'/etc/passwd'})).status,403);
    assert.equal((await req('read_scored_fdr',{path:objects[0].path},'https://evil.example')).status,403);
    assert.equal((await req('read_scored_fdr',{path:objects[0].path},worker.url,'wrong')).status,401);
    assert.equal((await req('something_else',{path:objects[0].path})).status,400);
    assert.equal((await req('query_scored_features',{query:{path:objects[0].path,offset:0,limit:2000}})).status,400);
  }finally{if(worker)await worker.close();rmSync(temp,{recursive:true,force:true});}
});
