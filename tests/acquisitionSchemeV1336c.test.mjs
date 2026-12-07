import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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

// The scheme and overview logic now lives in Rust (src-tauri/src/raw/mod.rs tests); the worker route in rawExplorerV1335.
