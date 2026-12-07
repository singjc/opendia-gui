import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('Analysis owns file selection; inspect opens Raw Data with same exact path',()=>{
  const app=readFileSync('src/App.tsx','utf8');
  const viewer=readFileSync('src/ChromatogramViewer.tsx','utf8');
  const raw=readFileSync('src/RawDataExplorer.tsx','utf8');
  const view=readFileSync('src/RawPeptideView.tsx','utf8');
  assert.match(app,/function inspectSelectedRaw\(path:string\)/);
  assert.match(app,/setWorkspace\('Chromatograms'\)/);
  assert.match(app,/aria-label={`Inspect \${basename}`}/);
  assert.match(app,/rawFiles={config.rawFiles} reference={config.reference} resultsReady=\{!!completedOutput\?\.outputDir\} results=\{isDesktop\?resultData:null\} inspectionRequest={rawInspection}/);
  assert.match(viewer,/inspectionRequest={inspectionRequest} onConfigureInputs={onConfigureInputs}/);
  // The inspected run is selected, shown alone and opened in the run overview, once per request.
  assert.match(view,/handled\.current===r\.nonce\|\|!files\.includes\(r\.path\)/);
  assert.match(view,/setSingle\(r\.path\);setMode\('single'\);setOvRun\(r\.path\);setOvOpen\(true\)/);
  assert.match(view,/Convert them to mzML to look at them here/);
  assert.match(raw,/requestEpoch\.current/);
  assert.match(raw,/if\(epoch===requestEpoch.current\)\{setSpectrum\(result\)/);
  assert.doesNotMatch(raw,/WorkerPathPicker|showPicker|Select an indexed \.mzML file for this preview/);
});
