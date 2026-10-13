import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const css=readFileSync('src/styles.css','utf8');
const app=readFileSync('src/App.tsx','utf8');
const results=readFileSync('src/ResultsExplorer.tsx','utf8');
const worker=readFileSync('scripts/web-analysis-server.mjs','utf8');

test('long staged paths cannot expand Analysis columns or be clipped',()=>{
  assert.match(css,/\.content-columns\s*\{\s*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(css,/\.file-item > div[^}]*overflow-wrap:\s*anywhere/);
  assert.match(css,/\.file-item strong, .file-item span, .file-item em[^}]*white-space:\s*normal/);
});
test('both raw and reference inputs describe explicit upload-versus-existing-path choices',()=>{
  assert.match(app,/Browse uploads a private copy of the FASTA\/PQP/);
  assert.match(app,/Add files \/ Add \.d folder copies selected data/);
  assert.match(app,/linkedRun=\{completedOutput\} workerConnected=/);
});
test('browser Results reuses Rust scoring and traces through the authenticated local worker',()=>{
  assert.match(results,/listWorkerTsvArtifacts\(workerToken\)/);
  assert.match(results,/readWorkerTsvArtifact\(workerToken,/);
  assert.match(results,/scienceInvoke<ScoreQc>\('read_workflow_scores'/);
  assert.match(results,/scienceInvoke<ScoredFdr>\('read_scored_fdr'/);
  assert.match(results,/scienceAvailable\)\&\&selected/);
  assert.match(worker,/function jobArtifacts\(\)/);
  assert.match(worker,/function checkedScienceFile\(/);
});
