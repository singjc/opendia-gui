import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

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
  assert.match(ui,/Cycle time<\/span>/);
  assert.doesNotMatch(ui,/MS1→MS2 groups \(cycle proxy\)/);
});
