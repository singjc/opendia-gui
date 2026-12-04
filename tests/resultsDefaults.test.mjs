import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {matrixLevelFromName, readMatrix} from '../src/matrix.ts';
import {suggestedThreads} from '../src/webAnalysis.ts';

test('CPU cores default leaves two threads free, or 0 (all) when unknown', () => {
  assert.equal(suggestedThreads(16), 14);
  assert.equal(suggestedThreads(2), 1);
  assert.equal(suggestedThreads(1), 1);
  assert.equal(suggestedThreads(0), 0);
  assert.equal(suggestedThreads(undefined), 0);
});

test('OpenDIA matrices map to precursor, peptide and protein levels', async () => {
  assert.equal(matrixLevelFromName('precursor_matrix.tsv'), 'precursor');
  assert.equal(matrixLevelFromName('peptide_matrix.tsv'), 'peptide');
  assert.equal(matrixLevelFromName('protein_group_matrix.tsv'), 'protein');
  // OpenDIA precursor matrix: identifier columns are not mistaken for runs.
  const qc = await readMatrix(new Blob(['precursor_id\tsequence\tunmodified_sequence\tcharge\tproteins\tgenes\trunA\n7018\tVGEAIETTQR\tVGEAIETTQR\t2\tQ6VN20\tNA\t3001.7\n']), 'precursor');
  assert.deepEqual(qc.samples.map(s => s.name), ['runA']);
  assert.equal(qc.level, 'precursor');
});

test('Results reads the fixed OpenDIA outputs without file dropdowns', () => {
  const source = readFileSync('src/ResultsExplorer.tsx', 'utf8');
  assert.match(source, /'precursors\.tsv'/);
  assert.match(source, /opendia\\\.feature\\\.parquet/);
  assert.doesNotMatch(source, /results-artifact-picker|Select scoring workflow|Matrix level for manual import/);
  const server = readFileSync('scripts/web-analysis-server.mjs', 'utf8');
  assert.match(server, /cpuCount:availableParallelism\(\)/);
});

test('All candidates use the same columns and detail as reported identifications', () => {
  const source = readFileSync('src/ScoredCandidateTable.tsx', 'utf8');
  for (const kind of ['run','peptide','sequence','protein','q','globalQ','intensity','rt','charge','decoy','precursorId','featureId','rtLeft','rtRight','score'])
    assert.match(source, new RegExp(`kind:'${kind}'`));
  assert.match(source, /columnTitle\(/);
  assert.match(source, /<dl>\{COLUMNS\.map/);
});
