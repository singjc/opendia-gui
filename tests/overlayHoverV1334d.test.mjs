import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';

test('only the cross-run overlay opts into compact hover while preserving exact values',()=>{
  const plot=readFileSync('src/TracePlot.tsx','utf8');
  const dock=readFileSync('src/LinkedTraceDock.tsx','utf8');
  assert.match(plot,/compactHover=false/);
  assert.match(plot,/hoverWidth=compactHover\?265:310/);
  assert.match(plot,/hoverHeight=compactHover\?82:101/);
  assert.match(plot,/clamp\(cursor\.px\+15,LEFT,RIGHT-hoverWidth\)/);
  assert.match(plot,/clamp\(cursor\.py-hoverHeight-16,TOP,BOTTOM-hoverHeight-6\)/);
  assert.match(dock,/exportName="multi-run-overlay" compactHover relativeIntensity=/);
  assert.match(plot,/coord\(observation\?\.x\?\?cursor\.x\)/);
  assert.match(plot,/intensity\(observation\?\.y\?\?cursor\.y\)/);
  assert.match(plot,/observation\.trace\.precursorId/);
  assert.match(plot,/observation\.trace\.transitionId/);
  assert.doesNotMatch(dock,/exportName=\{entry\.key\} compactHover/);
});
