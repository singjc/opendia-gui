import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {comparableXicRuns} from '../src/traceLink.ts';

const source=(file)=>readFileSync(join(process.cwd(),file),'utf8');
const artifacts=[
  ...Array.from({length:6},(_,i)=>({kind:'xic',name:`run${i+1}.chrom.xic`,path:`/job/run${i+1}.chrom.xic`})),
  {kind:'xim',name:'run1.mobi.xim',path:'/job/run1.mobi.xim'},
];

test('six saved XIC runs produce six candidate panels with selected run first',()=>{
  const runs=comparableXicRuns(artifacts,'/inputs/run4.raw');
  assert.equal(runs.length,6);
  assert.equal(runs[0].run,'run4');
  assert.deepEqual(runs.map(r=>r.key),['run4','run1','run2','run3','run5','run6']);
  assert.ok(runs.every(r=>r.file&&r.error===''));
});

test('ambiguous same-stem XIC cannot be selected; XIM does not count as another run',()=>{
  const runs=comparableXicRuns([...artifacts,{kind:'xic',name:'run2.chrom.xic',path:'/other/run2.chrom.xic'}],'run1.raw');
  const duplicate=runs.find(r=>r.key==='run2');
  assert.equal(duplicate.file,null);
  assert.match(duplicate.error,/Ambiguous/);
  assert.equal(runs.length,6);
});

test('multi-run reads reuse native identity checks without borrowing feature IDs or peak regions',()=>{
  const dock=source('src/LinkedTraceDock.tsx');
  assert.match(dock,/featureId:null,limit:16/);
  assert.match(dock,/precursorIdText:request!\.precursorId/);
  assert.match(dock,/sameSelectedFeature\?matchedPeak\?\.peak/);
  assert.match(dock,/Promise\.all\(\[worker\(\),worker\(\)\]\)/);
  assert.match(dock,/sharedX=\{comparisonDomain/);
  assert.match(dock,/Single run/);
  assert.match(dock,/Compare runs/);
  const plot=source('src/TracePlot.tsx');
  assert.match(plot,/sharedX\?\(sharedX\.view\?\?sharedX\.domain\)/);
  assert.match(plot,/sharedX\.onChange\(next\)/);
});

test('precursor ID transport is exact signed-64 text in desktop and worker',()=>{
  const reader=source('src-tauri/src/traces.rs');
  const bridge=source('src-tauri/src/bin/opendia-science.rs');
  assert.match(reader,/precursor_id_text: Option<String>/);
  assert.match(reader,/text\.parse::<i64>\(\)/);
  assert.match(reader,/precursor_id: precursor\.map\(\|id\| id\.to_string\(\)\)/);
  assert.match(bridge,/a\.precursor_id_text/);
});
