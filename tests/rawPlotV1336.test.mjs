import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('raw explorer uses measured isolation windows and original scan IDs with no inferred continuous coverage',()=>{
  const native=readFileSync('native/raw-explorer/main.cpp','utf8');
  const explorer=readFileSync('src/RawDataExplorer.tsx','utf8');
  const plot=readFileSync('src/RawPlot.tsx','utf8');
  assert.match(native,/precursor\.getIsolationWindowLowerOffset\(\)/);
  assert.match(native,/precursor\.getIsolationWindowUpperOffset\(\)/);
  assert.match(native,/\"isolationEvents/); // JSON response key emitted by native metadata reader
  assert.match(native,/retained=std::min\(isolationEventCount,groups\*perGroup\)/);
  assert.match(explorer,/full-run view is explicitly sampled/);
  assert.ok(explorer.includes("if(!busy&&!schemeBusy)void loadScan"));
  assert.match(plot,/addEventListener\('wheel',onWheel,\{passive:false\}\)/);
  assert.match(plot,/if\(event.cancelable\)event.preventDefault\(\)/);
  assert.match(plot,/onPointerMove:/);
  assert.match(plot,/data-measured-scan="ms2-isolation"/);
  assert.match(plot,/data-measured-scan=\{kind\}/);
  assert.match(plot,/Reset plot view/);
});
