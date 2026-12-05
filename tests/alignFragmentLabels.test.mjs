import test from 'node:test';
import assert from 'node:assert/strict';
import {alignFragmentLabels} from '../src/compareXic.ts';

const trace=(label,transitionId,precursorId='7')=>({label,precursorId,transitionId,x:[1,2],y:[3,4]});

test('one label per fragment across runs, keyed by transition ID', ()=>{
  // Without annotations the label is the calibrated target m/z, which differs slightly per run.
  const runA={kind:'xic',matchedRows:3,skippedRows:0,traces:[trace('PEPTIDE · MS1 931.9400',null),trace('PEPTIDE · MS2 550.2355','11'),trace('PEPTIDE · MS2 777.3633','12')]};
  const runB={kind:'xic',matchedRows:3,skippedRows:0,traces:[trace('PEPTIDE · MS1 931.9400',null),trace('PEPTIDE · MS2 550.2338','11'),trace('PEPTIDE · MS2 777.3608','12'),trace('PEPTIDE · MS2 900.1','13')]};
  const [a,b]=alignFragmentLabels([runA,runB]);
  assert.deepEqual(b.traces.map(t=>t.label),['PEPTIDE · MS1 931.9400','PEPTIDE · MS2 550.2355','PEPTIDE · MS2 777.3633','PEPTIDE · MS2 900.1']);
  assert.deepEqual(a.traces.map(t=>t.label),runA.traces.map(t=>t.label));
  assert.deepEqual(b.traces[1].y,[3,4],'only labels change');
});

test('annotated labels are already the same and stay unchanged', ()=>{
  const runA={kind:'xic',matchedRows:1,skippedRows:0,traces:[trace('PEPTIDE · y7^1','11')]};
  const runB={kind:'xic',matchedRows:1,skippedRows:0,traces:[trace('PEPTIDE · y7^1','11')]};
  const [,b]=alignFragmentLabels([runA,runB]);
  assert.equal(b.traces[0],runB.traces[0]);
});
