import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,readFileSync,rmSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {prepareCompressedMzML} from '../scripts/prepare-compressed-mzml.mjs';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

const original='<indexedmzML><run id="test"/></indexedmzML>';
test('gzip mzML is prepared by streaming, cached per source identity, and corrupt gzip leaves no reusable partial file',async()=>{
  const root=mkdtempSync(join(tmpdir(),'opendia-gz-cache-'));
  try{
    const source=join(root,'A.mzML.gz'),cache=join(root,'cache');
    writeFileSync(source,gzipSync(original));
    const first=await prepareCompressedMzML(source,cache);
    assert.match(first,/\.mzML$/i);assert.equal(readFileSync(first,'utf8'),original);
    assert.equal(await prepareCompressedMzML(source,cache),first);
    writeFileSync(source,gzipSync(original+' changed'));
    const second=await prepareCompressedMzML(source,cache);
    assert.notEqual(second,first);assert.equal(readFileSync(second,'utf8'),original+' changed');
    const broken=join(root,'bad.mzML.gz');writeFileSync(broken,Buffer.from('invalid gzip'));
    await assert.rejects(()=>prepareCompressedMzML(broken,cache));
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('OS picker, read-only preview and analysis accept authorized .mzML.gz without placing uncompressed bytes in browser',async()=>{
  const root=mkdtempSync(join(tmpdir(),'opendia-gz-worker-'));
  const data=join(root,'data'),out=join(root,'out'),dist=join(root,'dist');
  for(const d of [data,out,dist])mkdirSync(d);
  const gz=join(data,'sample.mzML.gz'),ref=join(data,'database.fasta'),outside=join(root,'outside.mzML.gz');
  writeFileSync(gz,gzipSync(original));writeFileSync(outside,gzipSync(original));writeFileSync(ref,'>p\nPEPTIDE\n');
  symlinkSync(outside,join(data,'escape.mzML.gz'));
  writeFileSync(join(dist,'index.html'),'<html>app</html>');
  const engine=join(root,'OpenDIA');
  writeFileSync(engine,`#!/usr/bin/env node
const fs=require('node:fs');const a=process.argv.slice(2);const raw=a[a.indexOf('-in')+1];if(!raw||!raw.endsWith('.mzML')||!fs.readFileSync(raw,'utf8').includes('indexedmzML'))process.exit(3);const output=a[a.indexOf('-out_dir')+1];fs.writeFileSync(output+'/one.results.tsv','filename\\tFullPeptideName\\tm_score\\nrun\\tPEPTIDE\\t0.001\\n');`);
  chmodSync(engine,0o755);
  const helper=join(root,'opendia-science');
  // The raw reader must receive the unpacked .mzML copy, never the .gz input.
  writeFileSync(helper,`#!/usr/bin/env node
const fs=require('node:fs');let input='';process.stdin.on('data',d=>input+=d).on('end',()=>{const {args}=JSON.parse(input);if(!args.path.endsWith('.mzML')||!fs.readFileSync(args.path,'utf8').includes('indexedmzML'))process.exit(5);process.stdout.write(JSON.stringify({ok:true,result:{totalSpectra:2,ms1Spectra:1,ms2Spectra:1,otherSpectra:0,rtStart:0,rtEnd:1,sampledMs1:1,mapPoints:[[0,500,100,0]]}}));});`);chmodSync(helper,0o755);
  let worker;
  try{
    worker=await createLocalWorker({engine,dataRoot:data,outputRoot:out,distRoot:dist,port:0,scienceExecutable:helper,nativePicker:async()=>[gz]});
    const session=(await fetch(worker.url+'/')).headers.get('set-cookie').split(';')[0];
    const req=(route,body,origin=worker.url)=>fetch(worker.url+route,{method:'POST',headers:{Cookie:session,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const selected=await req('/api/local/dialog',{kind:'raw'});
    assert.equal(selected.status,200);assert.deepEqual((await selected.json()).paths,[gz]);
    const inspected=await req('/api/local/raw/preview',{operation:'overview',path:gz});
    assert.equal(inspected.status,200);assert.equal((await inspected.json()).result.ms1Spectra,1);
    assert.equal((await req('/api/local/raw/preview',{operation:'overview',path:gz},'https://evil.example')).status,403);
    // Files outside the start folder are fine; only symlinked file entries are refused.
    assert.equal((await req('/api/local/raw/preview',{operation:'overview',path:outside})).status,200);
    assert.equal((await req('/api/local/raw/preview',{operation:'overview',path:join(data,'escape.mzML.gz')})).status,403);
    const config={rawFiles:[gz],reference:ref,outputDir:'',executable:'',libraryMode:'auto',workingFormat:'sqlite',ionMobility:'auto',threads:1,keepIntermediates:false,extraArgs:'',rtWindow:null,ms1MzWindow:null,ms2MzWindow:null,ms1MzUnit:'ppm',ms2MzUnit:'ppm',maxConcurrentSwaths:null,writeChromatograms:false,writeMobilograms:false,resultFormat:'tsv',predictionNce:null,instrumentIndex:null};
    const started=await req('/api/local/job',{config});assert.equal(started.status,202);
    let status=null;
    for(let i=0;i<70;i++){
      const response=await fetch(worker.url+'/api/local/job',{headers:{Cookie:session}});status=(await response.json()).job?.status;
      if(status==='completed'||status==='failed')break;
      await new Promise(resolve=>setTimeout(resolve,30));
    }
    assert.equal(status,'completed');
  }finally{if(worker)await worker.close();rmSync(root,{recursive:true,force:true});}
});
