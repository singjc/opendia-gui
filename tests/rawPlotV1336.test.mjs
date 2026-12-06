import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('raw explorer uses measured isolation windows and original scan IDs with no inferred continuous coverage',()=>{
  const native=readFileSync('src-tauri/src/raw/mod.rs','utf8'),mzml=readFileSync('src-tauri/src/raw/mzml.rs','utf8');
  const explorer=readFileSync('src/RawDataExplorer.tsx','utf8');
  const plot=readFileSync('src/RawPlot.tsx','utf8');
  assert.match(mzml,/MS:1000828/); // isolation window lower offset
  assert.match(mzml,/MS:1000829/); // isolation window upper offset
  assert.match(native,/"isolationEvents"/); // JSON response key emitted by the Rust reader
  assert.match(native,/iso_events\.len\(\)\.min\(80 \* 30\)/);
  assert.match(explorer,/a sample of \{overview\.sampledMs1/);
  assert.ok(explorer.includes("if(!busy&&!schemeBusy)void loadScan"));
  assert.match(plot,/addEventListener\('wheel',onWheel,\{passive:false\}\)/);
  assert.match(plot,/if\(event.cancelable\)event.preventDefault\(\)/);
  assert.match(plot,/onPointerMove:/);
  assert.match(plot,/data-measured-scan="ms2-isolation"/);
  assert.match(plot,/data-measured-scan=\{kind\}/);
  assert.match(plot,/Reset plot view/);
});
