import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,chmodSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';
import {visibleSpectrumMax} from '../src/spectrumAxis.ts';

test('spectrum zoom uses only visible m/z intensities, never global offscreen peaks',()=>{
  const peaks=[[100,300],[120,700],[500,90000],[300,50]];
  assert.equal(visibleSpectrumMax(peaks,95,125),728);
  assert.equal(visibleSpectrumMax(peaks,490,510),93600);
  assert.equal(visibleSpectrumMax(peaks,190,210),1);
  assert.ok(Math.abs(visibleSpectrumMax([[100,.1]],90,110)-.104)<1e-12);
  const plot=readFileSync('src/RawPlot.tsx','utf8');
  assert.match(plot,/if\(spectrumPeaks\)return \{x0,x1:x0\+spanX,y0:0,y1:visibleSpectrumMax\(spectrumPeaks,x0,x0\+spanX\)\}/);
  assert.match(plot,/spectrumPeaks\?\{x0,x1:x0\+spanX,y0:0,y1:visibleSpectrumMax/);
  assert.match(plot,/svg\.addEventListener\('wheel',onWheel,\{passive:false\}\)/);
});

test('native scheme returns full exact precursor windows within selected MS1 groups, not a sampled full-run projection',t=>{
  if(spawnSync('g++',['--version']).error){t.skip('g++ unavailable for optional mock OpenMS compile');return;}
  const base=mkdtempSync(join(tmpdir(),'opendia-scheme-cpp-'));
  try{
    const inc=join(base,'OpenMS','KERNEL');mkdirSync(inc,{recursive:true});
    writeFileSync(join(inc,'OnDiscMSExperiment.h'),`#pragma once
#include <string>
#include <vector>
namespace OpenMS {
struct Precursor {
 double mz,lower,upper;
 double getMZ() const{return mz;}
 double getIsolationWindowLowerOffset() const{return lower;}
 double getIsolationWindowUpperOffset() const{return upper;}
};
struct Peak1D {double mz,intensity; double getMZ()const{return mz;} double getIntensity()const{return intensity;}};
struct MSSpectrum {
 int level;double rt;std::vector<Precursor> precursors;std::vector<Peak1D> peaks;
 int getMSLevel()const{return level;}
 double getRT()const{return rt;}
 const std::vector<Precursor>& getPrecursors()const{return precursors;}
 std::string getNativeID()const{return "mock-scan";}
 std::size_t size()const{return peaks.size();}
 auto begin()const{return peaks.begin();} auto end()const{return peaks.end();}
};
struct OnDiscMSExperiment {
 std::vector<MSSpectrum> scans;
 bool openFile(const std::string&){
 scans={
 {1,0,{},{{500,5}}},
 {2,.1,{{500,10,10}},{{90,2}}},
 {2,.2,{{520,15,8}},{{92,2}}},
 {1,1,{},{{510,5}}},
 {2,1.1,{{500,10,10}},{{90,4}}},
 {2,1.2,{{600,0,0}},{{90,2}}},
 {1,2,{},{{550,5}}},
 {2,2.1,{{525,12,12}},{{90,6}}}
 };return true;
 }
 const std::vector<MSSpectrum>* getMetaData()const{return &scans;}
 std::size_t getNrSpectra()const{return scans.size();}
 MSSpectrum getSpectrum(std::size_t i)const{return scans.at(i);}
};
}
`);
    const exe=join(base,'mock-reader');
    const compiled=spawnSync('g++',['-std=c++17','-Wall','-Wextra','-Werror','-I',base,'native/raw-explorer/main.cpp','-o',exe],{encoding:'utf8'});
    assert.equal(compiled.status,0,compiled.stderr);
    const read=(...args)=>{const r=spawnSync(exe,['scheme',join(base,'file.mzML'),...args],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);};
    const selected=read('4','0','0');
    assert.equal(selected.groupIndex,1);assert.equal(selected.groupCount,3);
    assert.deepEqual(selected.events.map(e=>[e.scanIndex,e.low,e.high,e.groupIndex]),[[4,490,510,1]]);
    assert.equal(selected.totalIsolationEvents,1);
    assert.equal(selected.truncated,false);
    assert.equal(selected.previousGroupStart,0);
    assert.equal(selected.nextGroupStart,6);
    const nearby=read('4','1','1');
    assert.deepEqual(nearby.events.map(e=>[e.scanIndex,e.low,e.high,e.groupIndex]),[
      [1,490,510,0],[2,505,528,0],[4,490,510,1],[7,513,537,2]
    ]);
    assert.equal(nearby.totalIsolationEvents,4);
    assert.equal(read('1','0','0').groupIndex,0);
    assert.equal(read('7','0','0').groupIndex,2);
    const invalid=spawnSync(exe,['scheme',join(base,'file.mzML'),'4','3','0'],{encoding:'utf8'});
    assert.notEqual(invalid.status,0);
  }finally{rmSync(base,{recursive:true,force:true});}
});

test('scheme endpoint keeps cookie/origin/path controls and bounds the neighbourhood',async()=>{
  const base=mkdtempSync(join(tmpdir(),'opendia-scheme-worker-'));
  const data=join(base,'data'),out=join(base,'out'),dist=join(base,'dist'),engine=join(base,'OpenDIA'),reader=join(base,'OpenDIARawExplorer'),file=join(data,'input.mzML');
  for(const p of [data,out,dist])mkdirSync(p);
  writeFileSync(file,'indexed test metadata');writeFileSync(engine,'#!/bin/sh\nexit 0\n');chmodSync(engine,0o755);
  writeFileSync(join(dist,'index.html'),'<html>OpenDIA</html>');
  writeFileSync(reader,`#!/usr/bin/env node
const a=process.argv.slice(2);
if(a[0]==='scheme')process.stdout.write(JSON.stringify({groupIndex:0,groupCount:1,groupStartScan:0,previousGroupStart:null,nextGroupStart:null,neighbourhoodStart:0,neighbourhoodEnd:0,totalIsolationEvents:1,truncated:false,events:[{scanIndex:1,rt:.5,low:490,high:510,groupIndex:0}]}));
else process.stdout.write(JSON.stringify({totalSpectra:2,ms1Spectra:1,ms2Spectra:1,rtStart:0,rtEnd:1,mapPoints:[[0,500,10,0]]}));
`);chmodSync(reader,0o755);
  let worker;
  try{
    worker=await createLocalWorker({engine,dataRoot:data,outputRoot:out,distRoot:dist,port:0,rawExplorerExecutable:reader});
    const cookie=(await fetch(worker.url+'/')).headers.get('set-cookie').split(';')[0];
    const request=(payload,origin=worker.url,token=cookie)=>fetch(worker.url+'/api/local/raw/preview',{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,Cookie:token},body:JSON.stringify(payload)});
    const good=await request({operation:'scheme',path:file,scanIndex:0,before:0,after:0});
    assert.equal(good.status,200);assert.equal((await good.json()).result.events[0].scanIndex,1);
    assert.equal((await request({operation:'scheme',path:file,scanIndex:0,before:10,after:0})).status,400);
    assert.equal((await request({operation:'scheme',path:file,scanIndex:-1,before:0,after:0})).status,400);
    assert.equal((await request({operation:'scheme',path:file,scanIndex:0,before:0,after:0},'https://invalid.example')).status,403);
    assert.equal((await request({operation:'scheme',path:file,scanIndex:0,before:0,after:0},worker.url,'wrong')).status,401);
  }finally{if(worker)await worker.close();rmSync(base,{recursive:true,force:true});}
});

test('acquisition scheme is a separate precursor-isolation view, retaining measured spectrum and secondary MS2 map',()=>{
  const scheme=readFileSync('src/AcquisitionScheme.tsx','utf8');
  const viewer=readFileSync('src/RawDataExplorer.tsx','utf8');
  assert.match(scheme,/DIA precursor isolation scheme/);
  assert.match(scheme,/Selected group/);
  assert.match(scheme,/Nearby groups/);
  assert.match(scheme,/Full-run sample/);
  assert.match(scheme,/mode==='full'/);
  assert.match(scheme,/onSelectScan\(e\.id\)/);
  assert.match(viewer,/loadScan\(String\(id\),schemeMode==='full'\)/);
  assert.match(viewer,/details className="raw-fragment-details"/);
  assert.match(viewer,/RawSpectrumPlot key=\{spectrum\.scanIndex\}/);
});
