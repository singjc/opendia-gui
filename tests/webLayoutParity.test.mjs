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
  const raw=app.split('<Field label="DIA runs"')[1].split('<div data-tour="analysis-reference">')[0];
  const reference=app.split('<div data-tour="analysis-reference">')[1].split('</Field>')[0];
  const output=app.split('<Field label="Save results to">')[1].split('</Field>')[0];
  assert.equal((raw.match(/<button\b/g)||[]).length,3); // File choices stay in the input card; selected inputs are in a separate table.
  assert.equal((reference.match(/<button\b/g)||[]).length,3); // Use a file / Download from UniProt, then Browse.
  assert.match(reference,/role="tablist" aria-label="Where the protein database comes from"/);
  assert.match(reference,/<FastaDownloadPanel /);
  assert.equal((output.match(/<button\b/g)||[]).length,1);
  for(const [section,kind] of [[raw,'raw'],[raw,'rawFolder'],[reference,'reference'],[output,'output']]){
    assert.ok(section.includes(`onClick={()=>void chooseAnalysisPath('${kind}')}`));
  }
  assert.match(raw,/> Add files<\/button>/);
  assert.match(raw,/> Add Bruker \.d folder<\/button>/);
  assert.match(raw,/> Import file list<\/button>/);
  assert.match(reference,/> Browse…<\/button>/);
  assert.match(output,/> Browse…<\/button>/);
  assert.doesNotMatch(raw,/OS picker|OS \.d folder|Choose existing/);
  assert.doesNotMatch(reference,/> OS<\/button>|>Upload<\/button>/);
  assert.doesNotMatch(output,/> OS<\/button>/);
  assert.match(app,/if \(isDesktop\) await chooseFiles\(kind\)/);
  // The web version opens its own file dialog (OpenDIA may run on another computer); the system dialog is an option in it.
  assert.match(app,/else if \(workerConnected && !running && !uploading\) setWorkerPicker\(kind==='rawFolder'\?'raw':kind\)/);
  assert.match(app,/onSystemDialog=\{workerPicker==='fastaFolder'\?undefined:\(\)=>\{const kind=workerPicker;setWorkerPicker\(null\);void selectWithNativeDialog\(kind\);\}\}/);
  assert.match(app,/Files are used where they are; nothing is uploaded/i);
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

test('selected DIA files use a vertically scrollable semantic table beneath configuration cards',()=>{
  const gridEnd=app.indexOf('<section className="work-card raw-files-card"');
  assert.ok(gridEnd>app.indexOf('data-tour="analysis-settings"'));
  assert.ok(gridEnd<app.indexOf('data-tour="analysis-scientific"'));
  const section=app.slice(gridEnd,app.indexOf('data-tour="analysis-scientific"',gridEnd));
  assert.match(section,/className="raw-file-table-scroll" role="region" tabIndex=\{0\}/);
  assert.match(section,/<table className="raw-file-table"/);
  assert.match(section,/<thead><tr>/);
  assert.match(section,/<th scope="col">File<\/th>/);
  assert.match(section,/<th scope="col">Folder<\/th>/);
  assert.match(section,/<th scope="col">Status<\/th>/);
  assert.match(section,/<tbody>\{config\.rawFiles\.map/);
  assert.match(section,/title=\{path\}/);
  assert.match(section,/aria-label=\{`Remove \$\{path\}`\}/);
  assert.match(section,/set\('rawFiles',\[\]\)/);
  assert.doesNotMatch(section,/raw-file-strip|raw-file-tile/);
  assert.match(css,/\.raw-file-table-scroll\{max-height:280px;max-width:100%;min-width:0;overflow:auto/);
  assert.match(css,/\.raw-file-table th\{position:sticky;top:0/);
  assert.match(css,/\.raw-file-table\{width:100%;min-width:650px/);
});
