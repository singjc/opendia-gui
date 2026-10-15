import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('plot-local nonpassive wheel zoom, measured MS1/MS2 maps and nearest real scan selection',()=>{
  const plot=readFileSync('src/RawPlot.tsx','utf8');
  const view=readFileSync('src/RawDataExplorer.tsx','utf8');
  assert.match(plot,/svg\.addEventListener\('wheel',onWheel,\{passive:false\}\)/);
  assert.match(plot,/if\(event.cancelable\)event.preventDefault\(\)/);
  assert.doesNotMatch(plot,/<svg[^>]+onWheel=/);
  assert.match(plot,/let id:number\|null=null,best=24\*24/);
  assert.match(plot,/if\(id!==null\)onSelectScan\(id\)/);
  assert.match(plot,/pointMarks/);
  assert.match(plot,/isolationMarks/);
  assert.match(plot,/data-measured-scan="ms2-isolation"/);
  assert.match(view,/kind="ms1" points=\{overview\.mapPoints\}/);
  assert.match(view,/kind="ms2" points=\{overview\.ms2MapPoints\|\|\[\]\}/);
  assert.match(view,/<AcquisitionScheme mode=\{schemeMode\}/);
  assert.match(view,/selectedScan=\{spectrum\?\.scanIndex\}/);
});

test('overview keeps group proxy for compatibility while presenting cycle interval and bounded distinct windows',()=>{
  const native=readFileSync('native/raw-explorer/main.cpp','utf8');
  const view=readFileSync('src/RawDataExplorer.tsx','utf8');
  assert.match(native,/if \(groupHasMs2\)\+\+ms1Ms2Groups/);
  assert.match(native,/std::set<std::pair<double,double>> distinctWindows/);
  assert.match(native,/maxDistinctWindows=8192/);
  assert.match(native,/else windowsExact=false/);
  assert.match(native,/sampleMs2Count=std::min\(ms2,std::size_t\(320\)\)/);
  assert.match(native,/"ms2MapPoints/);
  assert.match(view,/Average cycle time \(MS1-based\)/);
  assert.match(native,/ms1CycleIntervals/);
  assert.match(view,/Distinct recorded windows/);
  assert.match(view,/distinctWindowsExact===false/);
  assert.match(view,/not definitive vendor acquisition cycles/);
});
