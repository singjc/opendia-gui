import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync,symlinkSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

test('raw data reads use the fixed helper (opendia-science --raw), local authentication and checked paths, without an analysis job',async()=>{
  const base=mkdtempSync(join(tmpdir(),'opendia-raw-'));
  const data=join(base,'data'),out=join(base,'out'),dist=join(base,'dist'),exe=join(base,'OpenDIA'),raw=join(data,'measured.mzML'),lowercase=join(data,'measured.mzml'),outside=join(base,'outside.mzML');
  const helper=join(base,'opendia-science');
  for (const path of [data,out,dist])mkdirSync(path);
  writeFileSync(exe,'#!/bin/sh\nexit 0\n');chmodSync(exe,0o755);
  writeFileSync(raw,'sample');writeFileSync(join(data,'notes.txt'),'text');writeFileSync(lowercase,'sample');writeFileSync(outside,'outside');
  symlinkSync(outside,join(data,'escape.mzML'));
  writeFileSync(join(dist,'index.html'),'<html><title>OpenDIA</title></html>');
  // Stub helper: echoes the operation; the worker must pass only --raw and a checked path.
  writeFileSync(helper,`#!/usr/bin/env node
let input='';process.stdin.on('data',d=>input+=d).on('end',()=>{
  const {command,args}=JSON.parse(input);
  if(process.argv[2]!=='--raw')process.exit(3);
  if(command==='overview')process.stdout.write(JSON.stringify({ok:true,result:{totalSpectra:10,path:args.path}}));
  else if(command==='spectrum')process.stdout.write(JSON.stringify({ok:true,result:{scanIndex:args.scanIndex,msLevel:2}}));
  else process.stdout.write(JSON.stringify({ok:false,error:'not supported'}));
});
`);chmodSync(helper,0o755);
  let worker;
  try{
    worker=await createLocalWorker({engine:exe,dataRoot:data,outputRoot:out,distRoot:dist,port:0,scienceExecutable:helper});
    const cookie=(await fetch(worker.url+'/')).headers.get('set-cookie').split(';')[0];
    const request=(command,args,origin=worker.url,auth=cookie)=>fetch(worker.url+'/api/local/raw',{method:'POST',headers:{Cookie:auth,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({command,args})});
    assert.equal((await (await fetch(worker.url+'/api/local/status',{headers:{Cookie:cookie}})).json()).rawAvailable,true);
    assert.equal((await (await request('overview',{path:raw})).json()).result.path,raw);
    assert.equal((await request('overview',{path:lowercase})).status,200);
    // Older clients still use /raw/preview with {operation,path,scanIndex}.
    const old=await fetch(worker.url+'/api/local/raw/preview',{method:'POST',headers:{Cookie:cookie,Origin:worker.url,'Content-Type':'application/json'},body:JSON.stringify({operation:'spectrum',path:raw,scanIndex:4})});
    assert.equal((await old.json()).result.scanIndex,4);
    assert.equal((await request('overview',{path:join(data,'escape.mzML')})).status,403);
    assert.equal((await request('overview',{path:join(data,'notes.txt')})).status,400);
    assert.equal((await request('overview',{path:join(data,'missing.mzML')})).status,404);
    assert.equal((await request('overview',{path:raw},'https://malicious.invalid')).status,403);
    assert.equal((await request('overview',{path:raw},worker.url,'bad')).status,401);
    assert.equal((await request('spectrum',{path:raw,scanIndex:-1})).status,400);
    assert.equal((await request('spectrum',{path:raw,scanIndex:1.5})).status,400);
    assert.equal((await request('delete',{path:raw})).status,400);
    assert.equal((await request('extract',{path:raw})).status,422);
  }finally{if(worker)await worker.close();rmSync(base,{recursive:true,force:true});}
});

test('raw data tab stays separate from scored Results and reports sampled peak-map provenance',()=>{
  const frontend=readFileSync('src/RawDataExplorer.tsx','utf8');
  const viewer=readFileSync('src/ChromatogramViewer.tsx','utf8');
  const reader=readFileSync('src-tauri/src/raw/mod.rs','utf8');
  assert.match(frontend,/a sample of \{overview\.sampledMs1/);
  assert.doesNotMatch(viewer,/Previously extracted chromatograms|read_saved_traces/);
  assert.match(reader,/let n = ids\.len\(\)\.min\(320\)/);
});
