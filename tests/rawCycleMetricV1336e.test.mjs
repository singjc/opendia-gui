import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

test('raw overview reports mean measured MS1-to-MS1 cycle intervals only across intervening MS2 groups', t=>{
  if(spawnSync('g++',['--version']).error){t.skip('g++ unavailable');return;}
  const root=mkdtempSync(join(tmpdir(),'opendia-cycle-'));
  try{
    const inc=join(root,'OpenMS','KERNEL');mkdirSync(inc,{recursive:true});
    writeFileSync(join(inc,'OnDiscMSExperiment.h'),`#pragma once
#include <string>
#include <vector>
namespace OpenMS {
struct Precursor {double getMZ() const{return 500;} double getIsolationWindowLowerOffset()const{return 10;} double getIsolationWindowUpperOffset()const{return 10;}};
struct Peak1D {double getMZ()const{return 500;} double getIntensity()const{return 42;}};
struct MSSpectrum {
  int level;double rt;
  int getMSLevel()const{return level;} double getRT()const{return rt;}
  std::vector<Precursor> getPrecursors()const{return level==2?std::vector<Precursor>{{}}:std::vector<Precursor>{};}
  std::string getNativeID()const{return "scan";} std::size_t size()const{return 1;}
  auto begin()const{return peaks.begin();} auto end()const{return peaks.end();}
  std::vector<Peak1D> peaks{{}};
};
struct OnDiscMSExperiment {
  std::vector<MSSpectrum> scans;
  bool openFile(const std::string& file){
    if(file.find("no-cycles")!=std::string::npos)scans={{1,0},{1,3}};
    else scans={{1,0},{2,.4},{1,2},{2,2.2},{1,6},{2,6.1},{1,6},{2,6.2},{1,10},{1,11}};
    return true;
  }
  const std::vector<MSSpectrum>* getMetaData()const{return &scans;}
  std::size_t getNrSpectra()const{return scans.size();}
  MSSpectrum getSpectrum(std::size_t i)const{return scans.at(i);}
};
}
`);
    const exe=join(root,'reader');
    const build=spawnSync('g++',['-std=c++17','-Wall','-Wextra','-Werror','-I',root,'native/raw-explorer/main.cpp','-o',exe],{encoding:'utf8'});
    assert.equal(build.status,0,build.stderr);
    function read(name){
      const result=spawnSync(exe,['overview',join(root,name+'.mzML')],{encoding:'utf8'});
      assert.equal(result.status,0,result.stderr);
      return JSON.parse(result.stdout);
    }
    const overview=read('with-cycles');
    assert.equal(overview.ms1Spectra,6);
    assert.equal(overview.ms1CycleIntervals,3);
    assert.ok(Math.abs(overview.averageMs1CycleTime-10/3)<1e-8);
    assert.equal(overview.ms1Ms2Groups,4); // backward compatible field
    const absent=read('no-cycles');
    assert.equal(absent.ms1CycleIntervals,0);
    assert.equal(absent.averageMs1CycleTime,null);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('raw charts reserve space for axis titles and tick labels at split-panel widths',()=>{
  const raw=readFileSync('src/RawPlot.tsx','utf8');
  const scheme=readFileSync('src/AcquisitionScheme.tsx','utf8');
  const ui=readFileSync('src/RawDataExplorer.tsx','utf8');
  assert.match(raw,/margin=\{left:105,right:65,top:20,bottom:70\}/);
  assert.match(raw,/y=\{height-42\}/);
  assert.match(raw,/y=\{height-15\}/);
  assert.match(scheme,/frame=\{w:660,h:345,left:110,right:72,top:16,bottom:83\}/);
  assert.match(scheme,/y=\{h-57\}/);
  assert.match(scheme,/y=\{h-22\}/);
  assert.match(scheme,/\(x-frame\.left\)\/schemeWidth/);
  assert.match(ui,/Average cycle time \(MS1-based\)/);
  assert.doesNotMatch(ui,/MS1→MS2 groups \(cycle proxy\)/);
});
