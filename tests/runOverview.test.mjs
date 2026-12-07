import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pickWindow} from '../src/RunOverview.tsx';

const w=(scanIndex,low,high)=>({scanIndex,rt:1,low,high,im:null});

test('run overview opens the narrowest window holding the m/z, else the middle window',()=>{
  const events=[w(1,400,425),w(2,420,520),w(3,500,525)];
  assert.equal(pickWindow(events,421).scanIndex,1);
  assert.equal(pickWindow(events,510).scanIndex,3);
  assert.equal(pickWindow(events,900).scanIndex,2);
  assert.equal(pickWindow(events,null).scanIndex,2);
  assert.equal(pickWindow([],500),null);
});

test('run overview reads one cycle, its MS1 spectrum and one MS2 window from the raw reader',()=>{
  const ui=readFileSync('src/RunOverview.tsx','utf8'),native=readFileSync('src-tauri/src/raw/mod.rs','utf8');
  assert.match(ui,/rawCall<Cycle>\('scheme',\{path,scanIndex:id,before:0,after:0\}\)/);
  assert.match(ui,/rawCall<Spectrum>\('spectrum',\{path,scanIndex:c\.groupStartScan\}\)/);
  assert.match(ui,/peak=\{win\?\{left:win\.low,right:win\.high,apex:null\}:null\}/); // isolation window on the MS1 spectrum
  assert.match(native,/"im": s\.im/); // diaPASEF windows carry their 1\/K0 range
  assert.match(native,/let n = ids\.len\(\)\.min\(320\)/);
  assert.doesNotMatch(ui,/Scan number|Full-run sample|Nearby groups/);
});
