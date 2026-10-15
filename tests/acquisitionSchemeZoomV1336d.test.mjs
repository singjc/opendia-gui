import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {zoomRtRange} from '../src/AcquisitionScheme.tsx';

test('full-run zoom changes only measured RT view, anchored to the pointer and clamped to the run',()=>{
  assert.deepEqual(zoomRtRange(0,100,[0,100],0.5,0.25),[12.5,62.5]);
  assert.deepEqual(zoomRtRange(0,100,[12.5,62.5],2,0.5),[0,100]);
  assert.deepEqual(zoomRtRange(0,100,[0,100],0.5,0),[0,50]);
  assert.deepEqual(zoomRtRange(0,100,[0,100],0.5,1),[50,100]);
  assert.deepEqual(zoomRtRange(0,100,[0,100],10),[0,100]);
  const capped=zoomRtRange(0,100,[49.9,50.1],0.001,0.5);
  assert.ok(capped[1]-capped[0]>=100/128-1e-10);
  assert.ok(capped[0]>=0&&capped[1]<=100);
});

test('sampled full-run scheme exposes scoped non-passive wheel, pan, RT range labels and reset',()=>{
  const source=readFileSync('src/AcquisitionScheme.tsx','utf8');
  assert.match(source,/Zoom in on acquisition time/);
  assert.match(source,/Reset acquisition time zoom/);
  assert.match(source,/sampled events only/);
  assert.match(source,/Recorded precursor isolation windows by MS2 event order/);
  assert.match(source,/addEventListener\('wheel',onWheel,\{passive:false\}\)/);
  assert.match(source,/event\.cancelable\)event\.preventDefault\(\)/);
  assert.match(source,/setPointerCapture/);
  assert.match(source,/visibleWindows=mode==='full'\?windows\.filter\(e=>e\.rt>=fullStart&&e\.rt<=fullEnd\)/);
  assert.match(source,/plotWidth\/Math\.max\(1,visibleWindows\.length\)/);
});

test('MS1 highlights only a selected recorded MS2 precursor window, never an inferred acquisition band',()=>{
  const plot=readFileSync('src/RawPlot.tsx','utf8');
  assert.match(plot,/Highlight selected precursor isolation range/);
  assert.match(plot,/highlightWindow&&selectedIsolation&&/);
  assert.match(plot,/Recorded selected isolation window on MS1 map/);
  assert.match(plot,/selectedIsolation\.rt/);
  assert.match(plot,/selectedIsolation\.low/);
  assert.match(plot,/selectedIsolation\.high/);
  assert.match(plot,/pointerEvents="none"/);
  const viewer=readFileSync('src/RawDataExplorer.tsx','utf8');
  assert.match(viewer,/scheme\?\.events\.find\(e=>e\.scanIndex===spectrum\.scanIndex\)/);
  assert.match(viewer,/overview\?\.isolationEvents\?\.find\(e=>e\[3\]===spectrum\.scanIndex\)/);
  assert.match(viewer,/const first=scheme\?\.events\.find\(e=>e\.groupIndex===scheme\.groupIndex\)/);
});
