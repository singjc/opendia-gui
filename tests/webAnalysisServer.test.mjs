import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync,symlinkSync,chmodSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {request as httpRequest, createServer} from 'node:http';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';
import {LOCAL_WORKER_PROTOCOL, checkWorkerProtocol, collectBrukerDirectory, collectDroppedBrukerDirectory} from '../src/webAnalysis.ts';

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
    // A single worker URL serves the React app and grants a same-origin,
    // HttpOnly session cookie; users never copy or paste a token.
    const page=await fetch(url+'/');
    assert.equal(page.status,200);
    const cookieHeader=page.headers.get('set-cookie');
    // One cookie name per port: workers on other ports of 127.0.0.1 keep their own session.
    assert.match(cookieHeader,new RegExp(`^opendia_session_${new URL(url).port}=[0-9a-f]{48}; Path=/; HttpOnly; SameSite=Strict$`));
    const cookie=cookieHeader.split(';')[0];
    const cookieRequest=(path,options={})=>fetch(url+path,{
      ...options,headers:{Cookie:cookie,Origin:url,...options.headers},
    });
    assert.equal((await cookieRequest('/api/local/status')).status,200);
    const otherPort=cookie.replace(/^opendia_session_\d+/,'opendia_session_1');
    assert.equal((await fetch(url+'/api/local/status',{headers:{Cookie:otherPort,Origin:url}})).status,401);
    assert.equal((await cookieRequest('/api/local/job',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({config:config(raw,reference)})})).status,202);
    const finished=await terminal(url,token);
    assert.equal(finished.status,'completed');
    assert.ok(Number.isFinite(finished.startedAt)&&finished.finishedAt>=finished.startedAt,'job submit and end time');
    // An SSH tunnel can use another local port (ssh -L 9000:127.0.0.1:<port>). Other host names stay rejected.
    const viaHost=(host,origin)=>new Promise((resolveRequest,reject)=>{
      const port=new URL(url).port;
      const req=httpRequest({host:'127.0.0.1',port,path:'/api/local/status',headers:{Host:host,Origin:origin,'X-OpenDIA-Session':token}},res=>{res.resume();resolveRequest(res.statusCode);});
      req.on('error',reject);req.end();
    });
    assert.equal(await viaHost('127.0.0.1:9000','http://127.0.0.1:9000'),200);
    assert.equal(await viaHost('127.0.0.1:9000',url),403);
    assert.equal(await viaHost('evil.example:9000','http://evil.example:9000'),403);
    assert.equal(await viaHost('localhost:9000','http://localhost:9000'),403);
    const usage=(await request(url,token,'/api/local/system')).body;
    assert.ok(usage.memoryTotal>0&&usage.memoryUsed<=usage.memoryTotal&&usage.cpuCount>0,'system memory and cores');
    assert.ok(usage.cpuPercent===null||(usage.cpuPercent>=0&&usage.cpuPercent<=100),'system CPU use');
    assert.equal((await fetch(url+'/api/local/system')).status,401);
    // Usage statistics go through the worker; DO_NOT_TRACK stops them on this computer.
    const received=[];
    const sink=createServer((req,res)=>{let text='';req.on('data',c=>text+=c);req.on('end',()=>{received.push(JSON.parse(text));res.end('{}');});});
    await new Promise(r=>sink.listen(0,'127.0.0.1',r));
    process.env.OPENDIA_TELEMETRY_URL=`http://127.0.0.1:${sink.address().port}/`;
    try{
      assert.deepEqual((await request(url,token,'/api/local/telemetry',{schema:1,runs:2})).body,{sent:true});
      assert.deepEqual(received,[{schema:1,runs:2}]);
      assert.equal((await request(url,token,'/api/local/telemetry',{schema:1},'https://evil.example')).status,403);
      process.env.DO_NOT_TRACK='1';
      assert.equal((await request(url,token,'/api/local/telemetry')).body.disabled,true);
      assert.deepEqual((await request(url,token,'/api/local/telemetry',{schema:1})).body,{sent:false});
      assert.equal(received.length,1);
    }finally{delete process.env.DO_NOT_TRACK;delete process.env.OPENDIA_TELEMETRY_URL;sink.close();}
    assert.equal((await request(url,token,'/api/local/telemetry')).body.disabled,false);
    assert.equal((await cookieRequest('/api/local/status',{headers:{Origin:'https://evil.example'}})).status,403);
    assert.equal((await cookieRequest('/api/local/status',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403);
    assert.equal((await fetch(url+'/api/local/status')).status,401);
    assert.equal((await request(url,'bad','/api/local/status')).status,401);
    assert.equal((await request(url,token,'/api/local/status',null,'https://evil.example')).status,403);
    // The hosted web app (GitHub Pages) calls the API with CORS and the key in a header, never with the cookie.
    const app='https://singjc.github.io';
    const preflight=await fetch(url+'/api/local/job',{method:'OPTIONS',headers:{Origin:app,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'content-type,x-opendia-session','Access-Control-Request-Private-Network':'true'}});
    assert.equal(preflight.status,204);
    assert.equal(preflight.headers.get('access-control-allow-origin'),app);
    assert.match(preflight.headers.get('access-control-allow-headers'),/X-OpenDIA-Session/);
    assert.equal(preflight.headers.get('access-control-allow-private-network'),'true');
    const hosted=await fetch(url+'/api/local/status',{headers:{Origin:app,'Sec-Fetch-Site':'cross-site','X-OpenDIA-Session':token}});
    assert.equal(hosted.status,200);
    assert.equal(hosted.headers.get('access-control-allow-origin'),app);
    assert.equal((await fetch(url+'/api/local/status',{headers:{Origin:app,'Sec-Fetch-Site':'cross-site',Cookie:cookie}})).status,401);
    assert.equal((await request(url,'bad','/api/local/status',null,app)).status,401);
    assert.equal((await request(url,token,'/api/local/job/cancel',{},app)).status,409,'hosted POST passes the origin check');
    assert.equal((await fetch(url+'/',{headers:{Origin:app,'Sec-Fetch-Site':'cross-site'}})).status,403);
    assert.equal((await fetch(url+'/api/local/status',{method:'OPTIONS',headers:{Origin:'https://evil.example'}})).status,405);
    assert.equal((await fetch(url+'/api/local/status',{headers:{Origin:'https://evil.example','Sec-Fetch-Site':'cross-site','X-OpenDIA-Session':token}})).headers.get('access-control-allow-origin'),null);
    assert.match(worker.appLink,new RegExp(`^https://singjc\\.github\\.io/opendia-gui/#worker=${new URL(url).port}&key=${token}$`));
    const workerStatus=(await request(url,token,'/api/local/status')).body;
    assert.equal(workerStatus.connected,true);
    assert.equal(workerStatus.protocolVersion,LOCAL_WORKER_PROTOCOL);
    assert.equal(checkWorkerProtocol(workerStatus),workerStatus);
    assert.throws(()=>checkWorkerProtocol({...workerStatus,protocolVersion:undefined}),/Incompatible local OpenDIA worker/);
    // Inputs may live anywhere, but they must exist and use a supported format.
    assert.equal((await request(url,token,'/api/local/job',{config:config(join(data,'missing.mzML'),reference)})).status,400);
    assert.equal((await request(url,token,'/api/local/job',{config:config(reference,reference)})).status,400);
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
    // Compressed mzML is accepted as a selected source, then streamed into worker staging.
    assert.equal((await put('/api/local/upload?kind=raw&name=run.mzML.gz',Buffer.from('bad'))).status,201);
    // Empty standalone mzML/FASTA/PQP/ZIP inputs remain invalid.
    for(const [kind,name] of [['raw','empty.mzML'],['reference','empty.fasta'],['reference','empty.pqp'],['raw','empty.d.zip']]){
      const empty=await put(`/api/local/upload?kind=${kind}&name=${name}`,Buffer.alloc(0));
      assert.equal(empty.status,400,`Empty ${name} should be rejected`);
    }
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
    const folderStarted=await request(url,token,'/api/local/directory/start',{name:'sample.d',expectedFiles:3});
    assert.equal(folderStarted.status,201);
    const folderId=folderStarted.body.id;
    assert.equal((await put(`/api/local/directory/file?id=${folderId}&path=..%2Fescape`,Buffer.from('bad'))).status,400);
    assert.equal((await put(`/api/local/directory/file?id=${folderId}&path=analysis.tdf`,Buffer.from('TDF'))).status,201);
    assert.equal((await request(url,token,'/api/local/directory/finish',{id:folderId})).status,400);
    // Reproduce real Bruker .d folders that contain a zero-byte metadata/lock file.
    const marker=await put(`/api/local/directory/file?id=${folderId}&path=AcquisitionLock`,Buffer.alloc(0));
    assert.equal(marker.status,201,await marker.text());
    assert.equal((await request(url,token,'/api/local/directory/finish',{id:folderId})).status,400);
    assert.equal((await put(`/api/local/directory/file?id=${folderId}&path=sub%2Fframe.bin`,Buffer.from('FRAME'))).status,201);
    const folderFinished=await request(url,token,'/api/local/directory/finish',{id:folderId});
    assert.equal(folderFinished.status,201);
    assert.equal(readFileSync(join(folderFinished.body.path,'sub','frame.bin'),'utf8'),'FRAME');
    assert.equal(readFileSync(join(folderFinished.body.path,'AcquisitionLock')).length,0);
    // A directory consisting solely of empty marker files is still not a usable dataset.
    const emptyFolder=await request(url,token,'/api/local/directory/start',{name:'empty.d',expectedFiles:1});
    assert.equal(emptyFolder.status,201);
    assert.equal((await put(`/api/local/directory/file?id=${emptyFolder.body.id}&path=empty.marker`,Buffer.alloc(0))).status,201);
    assert.equal((await request(url,token,'/api/local/directory/finish',{id:emptyFolder.body.id})).status,400);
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
    // Browser results reuse the desktop's bounded final-artifact convention.
    writeFileSync(join(completed.outputDir,'run.protein_matrix.tsv'),'Protein\trun\nP12345\t100\n');
    writeFileSync(join(completed.outputDir,'unrelated.tsv'),'private');
    writeFileSync(join(completed.outputDir,'run.osw'),'not a TSV export');
    symlinkSync(elsewhere,join(completed.outputDir,'linked.results.tsv'));
    const artifactsResponse=await request(url,token,'/api/local/job/artifacts');
    assert.equal(artifactsResponse.status,200);
    assert.deepEqual(artifactsResponse.body.artifacts.map(a=>[a.name,a.kind]),[
      ['run.protein_matrix.tsv','protein'],['run.results.tsv','results'],
    ]);
    const denied=await request(url,'invalid','/api/local/job/artifacts');
    assert.equal(denied.status,401);
    const stolen=await fetch(url+'/api/local/job/artifact?name=..%2Fprivate.mzML',{
      headers:{'X-OpenDIA-Session':token,Origin:url}});
    assert.equal(stolen.status,404);
    const outside=await fetch(url+'/api/local/job/artifact?name=linked.results.tsv',{
      headers:{'X-OpenDIA-Session':token,Origin:url}});
    assert.equal(outside.status,404);
    const matrix=await fetch(url+'/api/local/job/artifact?name=run.protein_matrix.tsv',{
      headers:{'X-OpenDIA-Session':token,Origin:url}});
    assert.equal(matrix.status,200);
    assert.match(await matrix.text(),/P12345/);
    const unsupported=await fetch(url+'/api/local/job/artifact?name=run.osw',{
      headers:{'X-OpenDIA-Session':token,Origin:url}});
    assert.equal(unsupported.status,404);

    const startedSlow=await request(url,token,'/api/local/job',{config:config(slow,reference)});
    assert.equal(startedSlow.status,202);
    assert.equal((await request(url,token,'/api/local/job/artifacts')).status,409);
    assert.equal((await request(url,token,'/api/local/job',{config:config(raw,reference)})).status,409);
    assert.equal((await request(url,token,'/api/local/job/cancel',{})).status,200);
    assert.equal((await terminal(url,token)).status,'cancelled');
  }finally{
    if(worker)await worker.close();
    rmSync(temp,{recursive:true,force:true});
  }
});


test('browser folder picker enumerates nested Bruker members, including empty metadata files',async()=>{
  const leaf=(name,data)=>({kind:'file',name,getFile:async()=>new File([data],name)});
  const folder=(name,...entries)=>({kind:'directory',name,async *values(){yield* entries;}});
  const selected=folder('run.d',leaf('analysis.tdf','TDF'),folder('sub',leaf('marker',''),leaf('frame.bin','FRAME')));
  const members=await collectBrukerDirectory(selected);
  assert.deepEqual(members.map(m=>m.relativePath),['run.d/analysis.tdf','run.d/sub/marker','run.d/sub/frame.bin']);
  assert.deepEqual(members.map(m=>m.file.size),[3,0,5]);
  await assert.rejects(()=>collectBrukerDirectory(folder('parent',selected)),/Select the Bruker .d folder/);
});


test('dropped .d folders read all file batches, including zero-byte members',async()=>{
  const file=(name,content)=>({name,isFile:true,isDirectory:false,file:done=>done(new File([content],name))});
  const directory=(name,batches)=>({name,isFile:false,isDirectory:true,createReader:()=>{
    let i=0;
    return {readEntries:done=>done(batches[i++]??[])};
  }});
  const selected=directory('run.d',[[file('analysis.tdf','TDF')],[directory('sub',[[file('marker',''),file('frame.bin','FRAME')]])]]);
  const members=await collectDroppedBrukerDirectory(selected);
  assert.deepEqual(members.map(member=>member.relativePath),['run.d/analysis.tdf','run.d/sub/marker','run.d/sub/frame.bin']);
  assert.equal(members[1].file.size,0);
});
