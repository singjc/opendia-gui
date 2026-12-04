import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync,statSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const config=(raw,ref,dir='')=>({rawFiles:[raw],reference:ref,outputDir:dir,executable:'',libraryMode:'auto',workingFormat:'sqlite',ionMobility:'auto',threads:1,keepIntermediates:true,extraArgs:'',rtWindow:null,ms1MzWindow:null,ms2MzWindow:null,ms1MzUnit:'ppm',ms2MzUnit:'ppm',maxConcurrentSwaths:null,writeChromatograms:true,writeMobilograms:true,resultFormat:'tsv',predictionNce:null,instrumentIndex:null});

test('local browser controls: live help, bounded manifest/output and Ollama chat with session checks',async()=>{
  const root=mkdtempSync(join(tmpdir(),'opendia-control-'));
  const data=join(root,'data'),outputs=join(root,'out'),dist=join(root,'dist'),engine=join(root,'fake-engine');
  for(const d of [data,outputs,dist])mkdirSync(d);
  writeFileSync(join(dist,'index.html'),'<html>OpenDIA</html>');
  const raw=join(data,'a.mzML'),ref=join(data,'a.fasta');
  writeFileSync(raw,'mzML');writeFileSync(ref,'>a\nPEPTIDE\n');
  writeFileSync(engine,`#!/usr/bin/env node
const fs=require('fs');const args=process.argv.slice(2);
if(args.includes('--help')||args.includes('--helphelp')){console.log('Options:\\n  -in  Input raw file');process.exit(0);}
const out=args[args.indexOf('-out_dir')+1];fs.writeFileSync(out+'/a.results.tsv','filename\\tm_score\\na\\t0.01\\n');
`);chmodSync(engine,0o755);
  const ollama=createServer(async(req,res)=>{
    let data='';for await(const b of req)data+=b;
    res.setHeader('Content-Type','application/json');
    if(req.url==='/api/tags')res.end(JSON.stringify({models:[{name:'test:latest'}]}));
    else if(req.url==='/api/chat'){
      const json=JSON.parse(data);
      res.end(JSON.stringify({message:{content:'TEST MODEL ANSWER '+json.model}}));
    }else if(req.url==='/api/pull')res.end(JSON.stringify({status:'success'}));
    else{res.statusCode=404;res.end('{}');}
  });
  await new Promise(resolve=>ollama.listen(0,'127.0.0.1',resolve));
  let worker;
  try{
    worker=await createLocalWorker({engine,dataRoot:data,outputRoot:outputs,distRoot:dist,port:0,ollamaPort:ollama.address().port});
    const home=await fetch(worker.url+'/');assert.equal(home.status,200);
    const cookie=home.headers.get('set-cookie').split(';')[0];
    const request=(path,body,origin=worker.url,authCookie=cookie)=>fetch(worker.url+path,{method:body?'POST':'GET',headers:{Origin:origin,Cookie:authCookie,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    assert.equal((await request('/api/local/help')).status,200);
    assert.match((await (await request('/api/local/help?detailed=1')).json()).text,/Input raw file/);
    assert.equal((await request('/api/local/help',null,'https://other.example')).status,403);
    assert.equal((await request('/api/local/help',null,worker.url,'wrong')).status,401);
    const valid=await request('/api/local/manifest',{name:'runs.json',content:JSON.stringify(['a.mzML'])});
    assert.deepEqual((await valid.json()).files,[raw]);
    assert.equal((await request('/api/local/manifest',{name:'runs.txt',content:'../../etc/passwd'})).status,400);
    assert.equal((await request('/api/local/manifest',{name:'runs.tsv',content:'unrelated\\tlabel\\na\\tb'})).status,400);
    const dirs=await (await request('/api/local/output/dirs')).json();assert.deepEqual(dirs.directories,[]);
    const existing=await (await request('/api/local/fs/entries?kind=data')).json();
    assert.equal(existing.path,data);assert.deepEqual(existing.entries.filter(e=>e.kind==='file').map(e=>e.name).sort(),['a.fasta','a.mzML']);
    // The browser can leave the start folder, but only with absolute paths.
    assert.equal((await request('/api/local/fs/entries?kind=data&path='+encodeURIComponent(root))).status,200);
    assert.equal((await request('/api/local/fs/entries?kind=data&path=relative')).status,400);
    assert.equal((await request('/api/local/fs/entries?kind=output')).status,200);

    const listing=await (await request('/api/local/assistant/models')).json();assert.deepEqual(listing.models,['test:latest']);
    const result=await request('/api/local/assistant/chat',{request:{provider:'ollama',model:'test:latest',maxOutputTokens:1024,context:'',messages:[{role:'user',content:'Hello'}]}});
    assert.equal((await result.json()).answer,'TEST MODEL ANSWER test:latest');
    assert.equal((await request('/api/local/assistant/chat',{request:{provider:'openai_compatible'}})).status,400);
    assert.equal((await request('/api/local/assistant/models',null,'https://other.example')).status,403);
    assert.equal((await request('/api/local/assistant/pull',{model:'test:latest'})).status,200);
    const launch=await request('/api/local/job',{config:config(raw,ref,'project-A')});assert.equal(launch.status,202,await launch.text());
    await sleep(250);
    const snapshot=(await (await request('/api/local/job')).json()).job;
    assert.equal(snapshot.status,'completed');assert.match(snapshot.outputDir,/project-A/);
    assert.equal(statSync(snapshot.outputDir).isDirectory(),true);
    assert.equal((await request('/api/local/results/select',{path:root})).status,400);
    assert.equal((await request('/api/local/results/select',{path:snapshot.outputDir})).status,200);
    assert.equal((await request('/api/local/job',{config:config(raw,ref,raw)})).status,400);
    assert.equal((await request('/api/local/job',{config:config(raw,ref,outputs+'/nested/path')})).status,202);
    await sleep(250);
    assert.equal((await (await request('/api/local/job')).json()).job.status,'completed');
  }finally{if(worker)await worker.close();await new Promise(resolve=>ollama.close(resolve));rmSync(root,{recursive:true,force:true});}
});

test('one React UI enables localhost Assistant/help/manifest/output without opening remote execution',async()=>{
  const {readFileSync}=await import('node:fs');
  const app=readFileSync('src/App.tsx','utf8'),chat=readFileSync('src/AssistantWorkspace.tsx','utf8');
  assert.match(app,/isDesktop\|\|workerConnected\?<AssistantWorkspace/);
  assert.match(app,/browserHelp\(full\)/);
  assert.match(app,/loadBrowserManifest/);
  assert.match(app,/WorkerPathPicker/);
  assert.match(app,/setWorkerPicker\(kind==='output'\?'output'/);
  assert.match(chat,/browserOllamaModels\(\)/);
  assert.match(chat,/browserAssistantChat\(chatRequest\)/);
  assert.match(chat,/disabled=\{pending\|\|!isTauri\(\)\}/);
  assert.doesNotMatch(chat,/disabled=\{!draft\.trim\(\)\|\|pending\|\|pulling\|\|permissionOpen\|\|!isTauri\(\)/);
});
