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
test('Analysis uses desktop-identical file buttons with zero-copy local browser picker',()=>{
  const raw=app.split('<Field label="Raw data"')[1].split('<div data-tour="analysis-reference">')[0];
  const reference=app.split('<div data-tour="analysis-reference">')[1].split('</Field>')[0];
  const output=app.split('<Field label="Output directory">')[1].split('</Field>')[0];
  assert.equal((raw.match(/<button\b/g)||[]).length,3); // File choices stay in the input card; selected inputs are in a separate rail.
  assert.equal((reference.match(/<button\b/g)||[]).length,1);
  assert.equal((output.match(/<button\b/g)||[]).length,1);
  for(const [section,kind] of [[raw,'raw'],[raw,'rawFolder'],[reference,'reference'],[output,'output']]){
    assert.ok(section.includes(`onClick={()=>void chooseAnalysisPath('${kind}')}`));
  }
  assert.match(raw,/> Upload Files<\/button>/);
  assert.match(raw,/> Add \.d folder<\/button>/);
  assert.match(raw,/> Load manifest<\/button>/);
  assert.match(reference,/> Browse existing<\/button>/);
  assert.match(output,/> Browse folders<\/button>/);
  assert.doesNotMatch(raw,/OS picker|OS \.d folder|Choose existing/);
  assert.doesNotMatch(reference,/> OS<\/button>|>Upload<\/button>/);
  assert.doesNotMatch(output,/> OS<\/button>/);
  assert.match(app,/if \(isDesktop\) await chooseFiles\(kind\)/);
  assert.match(app,/else await selectWithNativeDialog\(kind\)/);
  assert.match(app,/browser OS selections use existing files/i);
  assert.match(app,/linkedRun=\{completedOutput\} resultSelectionNonce=\{resultSelectionNonce\} workerConnected=/);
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
