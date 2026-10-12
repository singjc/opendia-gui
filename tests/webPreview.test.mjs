import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {platformCapabilities,exampleResultsTsv,exampleMatrixTsv,EXAMPLE_RESULTS_NAME} from '../src/browserPreview.ts';
import {readResults,filterResultRows} from '../src/results.ts';
import {readMatrix} from '../src/matrix.ts';

const source=(path)=>readFileSync(join(process.cwd(),path),'utf8');

test('browser preview never advertises native execution or local installer capabilities',()=>{
  assert.deepEqual(platformCapabilities(false),{
    desktop:false,localTsvImport:true,nativeAnalysis:false,scoredWorkflowQueries:false,
    nativeTraceDecode:false,nativeAssistant:false,installerManagement:false,
  });
  assert.equal(platformCapabilities(true).nativeAnalysis,true);
});

test('synthetic preview uses the actual Results parser and exact decimal feature IDs',async()=>{
  const rows=await readResults(new Blob([exampleResultsTsv()]));
  assert.match(EXAMPLE_RESULTS_NAME,/SYNTHETIC/);
  assert.equal(rows.totalRows,48);
  assert.equal(rows.rows.length,48);
  const f=rows.columns.find(c=>c.kind==='featureId');
  assert.ok(f);
  assert.equal(rows.rows[0].cells[f.sourceIndex],'9007199254741001');
  assert.equal(rows.runs.length,2);
  assert.ok(rows.thresholdCounts);
  assert.ok(rows.thresholdCounts.at1pct.rows>0);
  assert.ok(rows.thresholdCounts.at1pct.rows<48);
  assert.equal(filterResultRows(rows.rows,'','',0.01).rows.every(r=>r.q!==null&&r.q<=0.01),true);
});

test('synthetic matrix exercises the same readMatrix QC path as user TSVs',async()=>{
  const m=await readMatrix(new Blob([exampleMatrixTsv()]),'protein');
  assert.equal(m.rows,18);
  assert.equal(m.samples.length,2);
  assert.ok(m.samples.some(s=>s.detected>0));
});

test('web surface does not expose fake OSW scores or an unrestricted browser AI client',()=>{
  const app=source('src/App.tsx');
  const results=source('src/ResultsExplorer.tsx');
  const main=source('src/main.tsx');
  assert.match(app,/capabilities\.nativeAssistant\?<AssistantWorkspace/);
  assert.match(app,/No raw files are uploaded/);
  assert.match(results,/isTauri\(\)\?<div className="score-section"/);
  assert.match(results,/SYNTHETIC EXAMPLE/);
  assert.match(main,/const popup = isTauri\(\)/);
});

test('GitHub Pages preview requires explicit approval and never bundles C++ engine',()=>{
  const yaml=source('.github/workflows/web-preview.yml');
  assert.match(yaml,/workflow_dispatch/);
  assert.match(yaml,/docs\/WEB_PREVIEW_READY\.md/);
  assert.match(yaml,/upload-pages-artifact/);
  assert.doesNotMatch(yaml,/cargo build|build-appimage/);
});
