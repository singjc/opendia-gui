import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync,symlinkSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

test('raw preview uses a fixed executable, enforces local authentication and a canonical data root, and works without an analysis job',async()=>{
  const base=mkdtempSync(join(tmpdir(),'opendia-raw-'));
  const data=join(base,'data'),out=join(base,'out'),dist=join(base,'dist'),exe=join(base,'OpenDIA'),raw=join(data,'measured.mzML'),lowercase=join(data,'measured.mzml'),thermo=join(data,'measured.raw'),outside=join(base,'outside.mzML');
  const helper=join(base,'OpenDIARawExplorer');
  for (const path of [data,out,dist])mkdirSync(path);
  writeFileSync(exe,'#!/bin/sh\nexit 0\n');chmodSync(exe,0o755);
  writeFileSync(raw,'indexed sample');writeFileSync(lowercase,'indexed sample');writeFileSync(thermo,'vendor sample');writeFileSync(outside,'outside');
  symlinkSync(outside,join(data,'escape.mzML'));
  writeFileSync(join(dist,'index.html'),'<html><title>OpenDIA</title></html>');
  writeFileSync(helper,`#!/usr/bin/env node
const args=process.argv.slice(2);
if(args[0]==='overview')process.stdout.write(JSON.stringify({totalSpectra:10,ms1Spectra:5,ms2Spectra:5,otherSpectra:0,rtStart:1,rtEnd:10,sampledMs1:2,mapPoints:[[1,500,1000,0]]}));
else if(args[0]==='spectrum')process.stdout.write(JSON.stringify({scanIndex:Number(args[2]),nativeId:'scan=4',msLevel:2,rt:5,totalPeaks:1,displayPeaks:1,precursorMz:500,peaks:[[500,1000]]}));
else process.exit(3);
`);chmodSync(helper,0o755);
  let worker;
  try{
    worker=await createLocalWorker({engine:exe,dataRoot:data,outputRoot:out,distRoot:dist,port:0,rawExplorerExecutable:helper});
    const cookie=(await fetch(worker.url+'/')).headers.get('set-cookie').split(';')[0];
    const request=(operation,path,scanIndex,origin=worker.url,auth=cookie)=>fetch(worker.url+'/api/local/raw/preview',{method:'POST',headers:{Cookie:auth,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({operation,path,scanIndex})});
    assert.equal((await (await fetch(worker.url+'/api/local/status',{headers:{Cookie:cookie}})).json()).rawAvailable,true);
    assert.equal((await request('overview',raw)).status,200);
    assert.equal((await request('overview',lowercase)).status,200);
    assert.equal((await request('overview',thermo)).status,403); // Vendor RAW not passed to indexed-mzML reader.
    const good=await (await request('spectrum',raw,4)).json();
    assert.equal(good.result.scanIndex,4);assert.equal(good.result.msLevel,2);
    assert.equal((await request('overview',outside)).status,403);
    assert.equal((await request('overview',join(data,'escape.mzML'))).status,403);
    assert.equal((await request('overview',raw,undefined,'https://malicious.invalid')).status,403);
    assert.equal((await request('overview',raw,undefined,worker.url,'bad')).status,401);
    assert.equal((await request('spectrum',raw,-1)).status,400);
    assert.equal((await request('spectrum',raw,1.5)).status,400);
    assert.equal((await request('delete',raw)).status,400);
  }finally{if(worker)await worker.close();rmSync(base,{recursive:true,force:true});}
});

test('raw explorer stays separate from scored Results and reports sampled peak-map provenance',()=>{
  const frontend=readFileSync('src/RawDataExplorer.tsx','utf8');
  const viewer=readFileSync('src/ChromatogramViewer.tsx','utf8');
  const native=readFileSync('native/raw-explorer/main.cpp','utf8');
  assert.match(frontend,/sampled MS1 scans/);
  assert.match(frontend,/not<\/strong> a complete peak map|sampled MS1 scans/);
  assert.match(viewer,/Previously extracted chromatograms/);
  assert.match(native,/OnDiscMSExperiment/);
  assert.match(native,/const std::size_t sampleCount=std::min\(ms1.size\(\),std::size_t\(320\)\)/);
});
