import test from 'node:test';
import assert from 'node:assert/strict';
import {readMatrix} from '../src/matrix.ts';

test('matrix QC computes exact coverage, positive-intensity quantiles and totals', async () => {
  const qc = await readMatrix(new Blob(['Protein\trunA\trunB\nP1\t10\t0\nP2\t100\t50\nP3\t\tNA\n']), 'protein');
  assert.equal(qc.rows,3);
  assert.equal(qc.samples[0].detected,2);
  assert.equal(qc.samples[1].detected,1);
  assert.equal(qc.samples[0].completeness,2/3);
  assert.equal(qc.samples[0].median,Math.log2(10*100)/2);
  assert.equal(qc.samples[1].totalIntensity,50);
});

test('matrix reader excludes metadata and fails rather than treating text as abundance', async () => {
  const qc = await readMatrix(new Blob(['Peptide\tProtein\tSample A\nKPEPTIDEK\tP123\t34\n']), 'peptide');
  assert.equal(qc.samples.length,1);
  assert.equal(qc.samples[0].name,'Sample A');
  await assert.rejects(readMatrix(new Blob(['Protein\twrong\nP1\tnope\n']), 'protein'), /nonnumeric/i);
});

test('large matrix stores bounded samples but exact detection counts', async () => {
  const tsv = 'Protein\trun1\n' + Array.from({length:10_050},(_,i)=>`P${i}\t${i+1}\n`).join('');
  const qc = await readMatrix(new Blob([tsv]), 'protein');
  assert.equal(qc.samples[0].detected,10050);
  assert.equal(qc.samples[0].valuesSampled,10000);
});
