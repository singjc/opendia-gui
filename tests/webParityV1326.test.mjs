import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

const sleep=ms=>new Promise(done=>setTimeout(done,ms));
const config=(raw,reference)=>({rawFiles:[raw],reference,outputDir:'',executable:'',libraryMode:'auto',workingFormat:'sqlite',ionMobility:'auto',threads:1,keepIntermediates:true,extraArgs:'',rtWindow:null,ms1MzWindow:null,ms2MzWindow:null,ms1MzUnit:'ppm',ms2MzUnit:'ppm',maxConcurrentSwaths:null,writeChromatograms:true,writeMobilograms:true,resultFormat:'tsv',predictionNce:null,instrumentIndex:null});

test('browser science requests are queued and nested Results exports remain discoverable',async()=>{
 const temp=mkdtempSync(join(tmpdir(),'opendia-v1326-'));
 const dirs=['data','out','dist'];for(const d of dirs)mkdirSync(join(temp,d));
 const data=join(temp,'data'),out=join(temp,'out'),dist=join(temp,'dist'),engine=join(temp,'engine'),reader=join(temp,'reader');
 const raw=join(data,'input.mzML'),reference=join(data,'ref.fasta');
 writeFileSync(raw,'test');writeFileSync(reference,'>test\nPEPTIDE\n');writeFileSync(join(dist,'index.html'),'<html>OpenDIA</html>');
 writeFileSync(engine,`#!/usr/bin/env node
const fs=require('fs'),path=require('path'),a=process.argv.slice(2),out=a[a.indexOf('-out_dir')+1];
fs.mkdirSync(path.join(out,'nested'),{recursive:true});fs.writeFileSync(path.join(out,'test.osw'),'scored');fs.writeFileSync(path.join(out,'nested','input.results.tsv'),'filename\\tm_score\\ninput\\t0.01\\n');
`);
 writeFileSync(reader,`#!/usr/bin/env node
let chunks='';process.stdin.on('data',b=>chunks+=b);process.stdin.on('end',()=>{setTimeout(()=>console.log(JSON.stringify({ok:true,result:{countAt1pct:1}})),140);});
`);chmodSync(engine,0o755);chmodSync(reader,0o755);
 let worker;
 try{
  worker=await createLocalWorker({engine,dataRoot:data,outputRoot:out,distRoot:dist,scienceExecutable:reader,port:0});
  const auth={'X-OpenDIA-Session':worker.token,Origin:worker.url};
  const post=(path,body)=>fetch(worker.url+path,{method:'POST',headers:{...auth,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const launched=await post('/api/local/job',{config:config(raw,reference)});assert.equal(launched.status,202);
  for(let n=0;n<80;n++) {const job=await (await fetch(worker.url+'/api/local/job',{headers:auth})).json();if(job.job?.status==='completed')break;await sleep(50);}
  const artifacts=await (await fetch(worker.url+'/api/local/job/artifacts',{headers:auth})).json();
  assert.equal(artifacts.artifacts.length,1);
  assert.equal(artifacts.artifacts[0].name,'nested/input.results.tsv');
  const artifact=await fetch(worker.url+'/api/local/job/artifact?name='+encodeURIComponent('nested/input.results.tsv'),{headers:auth});
  assert.equal(artifact.status,200);assert.match(await artifact.text(),/input\t0.01/);
  const job=(await (await fetch(worker.url+'/api/local/job',{headers:auth})).json()).job;
  const responses=await Promise.all(Array.from({length:6},()=>post('/api/local/science',{command:'read_scored_fdr',args:{path:join(job.outputDir,'test.osw')}})));
  // Six valid requests complete in bounded batches rather than returning 429.
  assert(responses.every(r=>r.status===200));
  assert.equal((await post('/api/local/science',{command:'read_scored_fdr',args:{path:'/etc/passwd'}})).status,403);
 }finally{if(worker)await worker.close();rmSync(temp,{recursive:true,force:true});}
});

test('shared GUI permits browser Ollama/chat, hides absent XIM and pins sidebar',()=>{
 const gui=readFileSync('src/AssistantWorkspace.tsx','utf8');
 const traces=readFileSync('src/LinkedTraceDock.tsx','utf8');
 const css=readFileSync('src/styles.css','utf8');
 const results=readFileSync('src/ResultsExplorer.tsx','utf8');
 assert.doesNotMatch(gui,/Native AI networking requires the OpenDIA desktop app/);
 assert.match(gui,/browserAgentChat\(request,onEvent/);
 assert.match(gui,/PROVIDERS\[key\]\.label/);
 assert.match(traces,/const showXim=Boolean\(slots.xim.loading\|\|slots.xim.result\?\.traces.length\)/);
 assert.match(css,/\.sidebar\{position:sticky;top:0;height:100vh/);
 assert.match(results,/manualResultRef\.current/);
});
