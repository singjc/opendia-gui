import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {relativeXic,overlayXic} from '../src/compareXic.ts';

const mk=(ion,y,precursor='9007199254740997')=>({label:`PEPTIDE · ${ion}`,precursorId:precursor,transitionId:'9007199254740995',x:[100,101,102],y});
const first={kind:'xic',matchedRows:3,skippedRows:0,traces:[mk('y4',[0,20,10]),mk('y4',[0,4,3]),mk('y5',[0,10,2])]};
const second={kind:'xic',matchedRows:1,skippedRows:0,traces:[mk('y4',[0,100,50])]};

test('relative intensity is display-only and normalized per run; original arrays remain intact',()=>{
  const relative=relativeXic(first);
  assert.deepEqual(relative.traces[0].y,[0,100,50]);
  assert.deepEqual(relative.traces[1].y,[0,20,15]);
  assert.deepEqual(first.traces[0].y,[0,20,10]);
  assert.equal(relative.traces[0].precursorId,'9007199254740997');
  assert.deepEqual(relativeXic({...first,traces:[mk('y4',[0,0,0])]}).traces[0].y,[0,0,0]);
});

test('overlay compares the same fragment, preserves duplicate measurements and normalizes per-run',()=>{
  const runs=[{run:'run1',result:first},{run:'run2',result:second}];
  const absolute=overlayXic(runs,'y4',false);
  assert.equal(absolute.traces.length,3);
  assert.deepEqual(absolute.traces.map(t=>t.label),['run1','run1','run2']);
  assert.deepEqual(absolute.traces.map(t=>t.y[1]),[20,4,100]);
  assert.equal(absolute.traces[0].precursorId,'9007199254740997');
  const relative=overlayXic(runs,'y4',true);
  assert.deepEqual(relative.traces.map(t=>t.y[1]),[100,20,100]);
  assert.equal(overlayXic(runs,'nonexistent',true).traces.length,0);
  assert.deepEqual(first.traces[0].y,[0,20,10]);
});

test('comparison view keeps native identity checks and bounded paged loading',()=>{
  const source=readFileSync('src/LinkedTraceDock.tsx','utf8');
  assert.match(source,/visibleRuns=manyRuns\?selectedRuns\.slice\(page\*10,\(page\+1\)\*10\)/);
  assert.match(source,/const runs=visibleRuns/);
  assert.match(source,/featureId:null,limit:16/);
  assert.match(source,/compareMode==='overlay'/);
  assert.match(source,/Search comparison runs/);
  assert.match(source,/linked-compare-grid \$\{manyRuns\?'is-stacked'/);
  assert.match(source,/Relative to each run's maximum \(%\)/);
  assert.match(source,/setSharedView\(null\),\[page,comparisonKey\]/);
  const worker=readFileSync('scripts/web-analysis-server.mjs','utf8');
  assert.match(worker,/activeScience<2/);
  assert.match(worker,/activeScoring===0/);
  assert.match(worker,/waitingScience\.length===0&&canStartScience\(command\)/);
  assert.match(worker,/if\(!LIGHT_SCIENCE\.has\(command\)\)activeScoring--/);
});

test('localhost allows two XIC reads concurrently but keeps scoring reads exclusive',async()=>{
  const {mkdtempSync,mkdirSync,writeFileSync,chmodSync,readFileSync:read,rmSync}=await import('node:fs');
  const {tmpdir}=await import('node:os');
  const {join}=await import('node:path');
  const {createLocalWorker}=await import('../scripts/web-analysis-server.mjs');
  const dir=mkdtempSync(join(tmpdir(),'opendia-parallel-science-'));
  const data=join(dir,'data'),output=join(dir,'output'),dist=join(dir,'dist');
  [data,output,dist].forEach(path=>mkdirSync(path));
  const raw=join(data,'run.mzML'),reference=join(data,'library.pqp'),engine=join(dir,'engine'),science=join(dir,'science'),log=join(dir,'native-access.log');
  writeFileSync(raw,'raw');writeFileSync(reference,'pqp');writeFileSync(join(dist,'index.html'),'<div>OK</div>');
  writeFileSync(engine,`#!/usr/bin/env node
const fs=require('node:fs');const args=process.argv.slice(2);const out=args[args.indexOf('-out_dir')+1];
for (const file of ['a.xic','b.xic','workflow.oswpq'])fs.writeFileSync(out+'/'+file,'fixture');
fs.writeFileSync(out+'/OpenDIA.results.tsv','filename\\tm_score\\nrun.mzML\\t0.01\\n');
`);
  writeFileSync(science,`#!/usr/bin/env node
const fs=require('node:fs');let data='';process.stdin.on('data',x=>data+=x).on('end',()=>{
const {command}=JSON.parse(data);const type=command==='read_linked_traces'?'xic':'score';
fs.appendFileSync(${JSON.stringify(log)},'start '+type+' '+Date.now()+'\\n');
setTimeout(()=>{fs.appendFileSync(${JSON.stringify(log)},'end '+type+' '+Date.now()+'\\n');
console.log(JSON.stringify({ok:true,result:{traces:[],kind:'xic',matchedRows:0,skippedRows:0}}));},240);
});
`);
  chmodSync(engine,0o755);chmodSync(science,0o755);
  let server;
  try{
    server=await createLocalWorker({engine,scienceExecutable:science,dataRoot:data,outputRoot:output,distRoot:dist,port:0});
    const cookie=(await fetch(server.url+'/')).headers.get('set-cookie').split(';')[0];
    const get=(path,body)=>fetch(server.url+path,{method:body?'POST':'GET',headers:{Origin:server.url,Cookie:cookie,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const config={rawFiles:[raw],reference,outputDir:'',executable:'',libraryMode:'auto',workingFormat:'sqlite',ionMobility:'auto',threads:1,keepIntermediates:true,extraArgs:'',rtWindow:null,ms1MzWindow:null,ms2MzWindow:null,ms1MzUnit:'ppm',ms2MzUnit:'ppm',maxConcurrentSwaths:null,writeChromatograms:true,writeMobilograms:false,resultFormat:'tsv',predictionNce:null,instrumentIndex:null};
    assert.equal((await get('/api/local/job',{config})).status,202);
    let job;
    for(let i=0;i<120;i++){
      job=(await (await get('/api/local/job')).json()).job;
      if(job?.status==='completed')break;
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    assert.equal(job?.status,'completed');
    const request=(command,file)=>get('/api/local/science',{command,args:{path:join(job.outputDir,file),run:'run',limit:16,precursorIdText:'9007199254740997',featureId:null,modifiedSequence:null,precursorCharge:null}});
    const [a,b,c]=await Promise.all([request('read_linked_traces','a.xic'),request('read_linked_traces','b.xic'),request('read_workflow_scores','workflow.oswpq')]);
    assert.deepEqual([a.status,b.status,c.status],[200,200,200]);
    const events=read(log,'utf8').trim().split('\n').map(line=>{
      const [action,type,when]=line.split(' ');return {action,type,when:Number(when)};
    });
    assert.equal(events.filter(e=>e.action==='start'&&e.type==='xic').length,2);
    const xicEnd=Math.min(...events.filter(e=>e.action==='end'&&e.type==='xic').map(e=>e.when));
    const xicLastEnd=Math.max(...events.filter(e=>e.action==='end'&&e.type==='xic').map(e=>e.when));
    const scoreStart=events.find(e=>e.action==='start'&&e.type==='score').when;
    assert.ok(Math.max(...events.filter(e=>e.action==='start'&&e.type==='xic').map(e=>e.when))<xicEnd,'Both XIC reads started before either finished');
    assert.ok(scoreStart>=xicLastEnd,'Scoring cannot compete with two active XIC reads');
  }finally{if(server)await server.close();rmSync(dir,{recursive:true,force:true});}
});
