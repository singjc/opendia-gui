import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=path=>readFileSync(path,'utf8');

test('PNG export uses only an image blob URL allowed by browser and desktop CSP',()=>{
  const plot=source('src/TracePlot.tsx');
  assert.match(plot,/URL\.createObjectURL\(blob\)/);
  assert.match(plot,/image\.src=url/);
  const worker=source('scripts/web-analysis-server.mjs');
  const native=JSON.parse(source('src-tauri/tauri.conf.json')).app.security.csp;
  for(const csp of [worker,native]){
    assert.match(csp,/img-src 'self' data: blob:/);
    assert.doesNotMatch(csp,/script-src[^;]*blob:/);
  }
});

test('both virtual feature tables pin labels above the sticky filter row',()=>{
  const css=source('src/styles.css');
  assert.match(css,/\.results-table\{border-collapse:separate;border-spacing:0\}/);
  assert.match(css,/\.results-table thead tr:first-child th\{[^}]*top:0;z-index:4/);
  assert.match(css,/\.results-table thead tr\.results-column-filters th\{[^}]*top:40px;z-index:3/);
  assert.match(source('src/ResultsExplorer.tsx'),/className="results-table"/);
  assert.match(source('src/ScoredCandidateTable.tsx'),/className="results-table scored-table"/);
});

test('indexed source wide histogram bins are grouped and page counts reused per index generation',()=>{
  const reader=source('scripts/worker-results-index.mjs');
  assert.match(reader,/GROUP BY \$\{key\}/);
  assert.match(reader,/summaryCache\.get\(key\)/);
  assert.match(reader,/pageCountCache\.get\(countKey\)/);
  assert.match(reader,/String\(source\.ino\).*String\(source\.mtimeNs\)/);
  assert.match(reader,/pageCountCache\.size>=64/);
});
