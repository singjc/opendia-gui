import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('Analysis owns file selection; inspect opens Raw Data with same exact path',()=>{
  const app=readFileSync('src/App.tsx','utf8');
  const viewer=readFileSync('src/ChromatogramViewer.tsx','utf8');
  const raw=readFileSync('src/RawDataExplorer.tsx','utf8');
  assert.match(app,/function inspectSelectedRaw\(path:string\)/);
  assert.match(app,/setWorkspace\('Chromatograms'\)/);
  assert.match(app,/aria-label={`Inspect \${basename}`}/);
  assert.match(app,/rawFiles={config.rawFiles} reference={config.reference} resultsReady=\{!!completedOutput\?\.outputDir\} results=\{isDesktop\?resultData:null\} inspectionRequest={rawInspection}/);
  assert.match(viewer,/rawFiles={rawFiles} inspectionRequest={inspectionRequest}/);
  assert.match(raw,/rawFiles\.includes\(inspectionRequest\.path\)/);
  assert.match(raw,/requestHandled\.current===inspectionRequest\.nonce/);
  assert.match(raw,/requestEpoch\.current/);
  assert.match(raw,/if\(epoch===requestEpoch.current\)\{setSpectrum\(result\)/);
  assert.doesNotMatch(raw,/WorkerPathPicker|showPicker|Select an indexed \.mzML file for this preview/);
  assert.match(raw,/Choose Analysis input for raw inspection/);
  assert.match(raw,/The preview reads mzML, Bruker .d and Thermo .raw files/);
  assert.match(raw,/isIndexedMzML\(path\)/);
});
