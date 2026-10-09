import assert from 'node:assert/strict';
import {test} from 'node:test';
import {filterLogLines, progressPercent} from '../src/logs.ts';

test('OpenMS percentage-only progress is condensed without hiding real messages', () => {
  assert.equal(progressPercent('[stdout] 30.41 %   32.66 %  34.12 %'), 34.12);
  assert.equal(progressPercent('[stdout] 47.9 %'), 47.9);
  assert.equal(progressPercent('[stdout] Warning: 10 % of spectra failed'), null);
  assert.equal(progressPercent('[stdout] Progress of Loading Bruker frames:'), null);
  const rows = ['[stdout] 3.1 %  5.8 %', '[stdout] Finished extraction', '[stderr] Warning: cache slow', '[completed] OK'];
  assert.deepEqual(filterLogLines(rows, '', 'all', false), rows.slice(1));
  assert.deepEqual(filterLogLines(rows, 'warning', 'warnings', true), [rows[2]]);
  assert.deepEqual(filterLogLines(rows, '', 'stdout', false), [rows[1]]);
  assert.deepEqual(filterLogLines(rows, '', 'gui', false), [rows[3]]);
});
