import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pickNativePaths} from '../scripts/native-file-dialog.mjs';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';
import {readFileSync} from 'node:fs';

test('native picker uses fixed commands, no shell, chooses OS-specific dialog and handles cancellation',async()=>{
  const seen=[];
  const run=async(command,args,options)=>{seen.push({command,args,options});return {stdout:'/safe/a.mzML\n/safe/b.mzML\n'};};
  assert.deepEqual(await pickNativePaths({kind:'raw',root:'/safe',platform:'linux',run}),['/safe/a.mzML','/safe/b.mzML']);
  assert.equal(seen[0].command,'zenity');
  assert.ok(seen[0].args.includes('--multiple'));
  assert.equal(seen[0].options.shell,undefined);
  const mac=await pickNativePaths({kind:'output',root:'/safe',platform:'darwin',run:async(cmd,args)=>{
    assert.equal(cmd,'osascript');assert.ok(args.includes('/safe'));return {stdout:'/safe/result\n'};
  }});
  assert.deepEqual(mac,['/safe/result']);
  const windows=await pickNativePaths({kind:'reference',root:'C:\\samples',platform:'win32',run:async(cmd,args,opt)=>{
    assert.equal(cmd,'powershell.exe');assert.equal(opt.env.OPENDIA_DIALOG_ROOT,'C:\\samples');
    assert.ok(args.includes('-NoProfile'));return {stdout:'C:\\samples\\ref.pqp\r\n'};
  }});
  assert.deepEqual(windows,['C:\\samples\\ref.pqp']);
  const cancelled=await pickNativePaths({kind:'raw',root:'/safe',platform:'linux',run:async()=>{throw Object.assign(new Error('Cancel'),{code:1});}});
  assert.deepEqual(cancelled,[]);
  await assert.rejects(()=>pickNativePaths({kind:'delete',root:'/safe',run}),/Unsupported/);
  const fallbackCalls=[];
  await pickNativePaths({kind:'reference',root:'/safe',platform:'linux',run:async(cmd)=>{
    fallbackCalls.push(cmd);
    if(cmd==='zenity')throw Object.assign(new Error('No helper'),{code:'ENOENT'});
    return {stdout:'/safe/ref.pqp\n'};
  }});
  assert.deepEqual(fallbackCalls,['zenity','kdialog']);
});

test('same-origin OS dialog validates each canonical selection; saved inputs re-authorize; state is not a manifest',async()=>{
  const root=mkdtempSync(join(tmpdir(),'opendia-v1328-'));
  const data=join(root,'data'),out=join(root,'out'),dist=join(root,'dist'),engine=join(root,'engine');
  for(const d of [data,out,dist])mkdirSync(d);
  const raw=join(data,'sample.mzML'),reference=join(data,'library.pqp'),outside=join(root,'outside.mzML');
  writeFileSync(raw,'data');writeFileSync(reference,'pqp');writeFileSync(outside,'not allowed');
  writeFileSync(join(dist,'index.html'),'<html>OpenDIA</html>');
  writeFileSync(engine,'#!/usr/bin/env node\nprocess.exit(0)\n');chmodSync(engine,0o755);
  symlinkSync(outside,join(data,'escape.mzML'));
  let picked=[raw],dialogCalls=0;
  let worker;
  try{
    worker=await createLocalWorker({engine,dataRoot:data,outputRoot:out,distRoot:dist,port:0,
      nativePicker:async(options)=>{dialogCalls++;assert.equal(options.root,options.kind==='output'?out:data);return picked;}});
    const first=await fetch(worker.url+'/');
    const cookie=first.headers.get('set-cookie').split(';')[0];
    const request=(path,body,origin=worker.url,cookieValue=cookie)=>fetch(worker.url+path,{method:'POST',headers:{Cookie:cookieValue,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
    let reply=await request('/api/local/dialog',{kind:'raw'});
    assert.equal(reply.status,200);assert.deepEqual((await reply.json()).paths,[raw]);
    assert.equal(dialogCalls,1);
    assert.equal((await request('/api/local/dialog',{kind:'raw'},'https://hostile.example')).status,403);
    assert.equal((await request('/api/local/dialog',{kind:'raw'},worker.url,'not-valid')).status,401);
    assert.equal(dialogCalls,1);
    // Inputs may come from anywhere on the computer; --data-root is only the start folder.
    picked=[outside];reply=await request('/api/local/dialog',{kind:'raw'});assert.equal(reply.status,200);
    assert.deepEqual((await reply.json()).paths,[outside]);
    picked=[join(data,'escape.mzML')];reply=await request('/api/local/dialog',{kind:'raw'});assert.equal(reply.status,200);
    assert.deepEqual((await reply.json()).paths,[outside]);
    picked=[join(data,'missing.mzML')];assert.equal((await request('/api/local/dialog',{kind:'raw'})).status,400);
    picked=[reference];assert.equal((await request('/api/local/dialog',{kind:'reference'})).status,200);
    picked=[out];assert.equal((await request('/api/local/dialog',{kind:'output'})).status,200);
    picked=[data];assert.equal((await request('/api/local/dialog',{kind:'output'})).status,200);
    reply=await request('/api/local/inputs/validate',{rawFiles:[raw,outside,join(data,'escape.mzML'),join(data,'missing.mzML')],reference});
    assert.equal(reply.status,200);
    const valid=await reply.json();
    assert.deepEqual(valid.rawFiles,[raw,outside]);assert.equal(valid.reference,reference);assert.equal(valid.unavailable.length,1);
    assert.equal((await request('/api/local/inputs/validate',{rawFiles:Array(65).fill(raw),reference})).status,400);
    const original={executable:'',rawFiles:[],reference:'',outputDir:'',libraryMode:'auto',workingFormat:'parquet',threads:10,extraArgs:'-TargetedDataExtraction:Calibration:qc:min_rsq 0.75'};
    reply=await request('/api/local/manifest',{name:'opendia-analysis.json',content:JSON.stringify(original)});
    assert.equal(reply.status,400);
    assert.match((await reply.json()).error,/saved OpenDIA analysis state.*Load state/);
  }finally{if(worker)await worker.close();rmSync(root,{recursive:true,force:true});}
});

test('only one privileged native chooser can be open at a time',async()=>{
  const root=mkdtempSync(join(tmpdir(),'opendia-dialog-concurrent-'));
  const data=join(root,'data'),out=join(root,'out'),dist=join(root,'dist'),engine=join(root,'engine');
  for(const dir of [data,out,dist])mkdirSync(dir);
  writeFileSync(join(dist,'index.html'),'<html>OpenDIA</html>');
  writeFileSync(engine,'#!/usr/bin/env node\nprocess.exit(0)\n');chmodSync(engine,0o755);
  const raw=join(data,'a.mzML');writeFileSync(raw,'mzML');
  let releaseDialog,started;
  const entered=new Promise(resolve=>{started=resolve;});
  let worker;
  try{
    worker=await createLocalWorker({engine,dataRoot:data,outputRoot:out,distRoot:dist,port:0,
      nativePicker:()=>new Promise(resolve=>{releaseDialog=resolve;started();})});
    const cookie=(await fetch(worker.url+'/')).headers.get('set-cookie').split(';')[0];
    const choose=()=>fetch(worker.url+'/api/local/dialog',{method:'POST',headers:{Origin:worker.url,Cookie:cookie,'Content-Type':'application/json'},body:JSON.stringify({kind:'raw'})});
    const first=choose();await entered;
    const second=await choose();assert.equal(second.status,409);
    releaseDialog([raw]);const response=await first;
    assert.equal(response.status,200);assert.deepEqual((await response.json()).paths,[raw]);
  }finally{if(worker)await worker.close();rmSync(root,{recursive:true,force:true});}
});

test('browser Save state retains chosen paths, load validates them, and protocol is 34',()=>{
  const app=readFileSync('src/App.tsx','utf8'),control=readFileSync('src/webControl.ts','utf8');
  const protocol=readFileSync('src/webAnalysis.ts','utf8');
  assert.match(app,/JSON\.stringify\(config,null,2\)/);
  assert.match(app,/browserValidateSavedInputs\(json\.rawFiles,json\.reference\)/);
  assert.match(app,/async function chooseAnalysisPath\(kind:'raw'\|'rawFolder'\|'reference'\|'output'\)/);
  assert.match(app,/if \(isDesktop\) await chooseFiles\(kind\)/);
  // The web version opens its own file dialog (OpenDIA may run on another computer); the system dialog is an option in it.
  assert.match(app,/else if \(workerConnected && !running && !uploading\) setWorkerPicker\(kind==='rawFolder'\?'raw':kind\)/);
  assert.match(app,/onSystemDialog=\{workerPicker==='fastaFolder'\?undefined:\(\)=>\{const kind=workerPicker;setWorkerPicker\(null\);void selectWithNativeDialog\(kind\);\}\}/);
  assert.match(control,/\/api\/local\/dialog/);
  assert.match(protocol,/LOCAL_WORKER_PROTOCOL = 34/);
});
