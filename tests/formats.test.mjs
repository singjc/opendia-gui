import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectFormat, parsePaths, checkInputSelection } from '../src/formats.ts';
import { splitArgs, validateAdvanced, buildArgs, DEFAULT_CONFIG, numberError } from '../src/command.ts';

test('all reporting q-values accept the boundaries and reject values outside them', () => {
  for (const field of ['reportQ','peptideQ','proteinQ','peakmapsQ']) {
    for (const value of [null, 0, 1e-4, 1]) assert.equal(numberError(field, value), '');
    for (const value of [-1, 1.01]) {
      assert.match(numberError(field, value), /from 0 to 1/);
      assert.throws(() => buildArgs({...DEFAULT_CONFIG, [field]: value}), /q-value cut must/);
    }
  }
});

test('compound suffixes and case-insensitive detection', () => {
  assert.equal(detectFormat('/data/run.mzML.gz', 'raw')?.handling, 'gunzip');
  assert.equal(detectFormat('run.D.ZIP', 'raw')?.handling, 'unzip_d');
  assert.equal(detectFormat('C:\\data\\run.d', 'raw')?.availability, 'build_dependent');
  assert.equal(detectFormat('file.raw', 'raw')?.suffix, '.raw');
  assert.equal(detectFormat('DB.FAS', 'reference')?.handling, 'copy_to_fasta');
  assert.equal(detectFormat('db.fasta', 'reference')?.handling, 'direct');
  assert.equal(detectFormat('library.pqp', 'reference')?.suffix, '.pqp');
  assert.equal(detectFormat('library.parquet', 'reference')?.suffix, '.parquet');
  assert.equal(detectFormat('library.tsv', 'reference'), undefined);
  assert.equal(detectFormat('file.zip', 'raw'), undefined);
  assert.equal(detectFormat('library.tsv', 'raw'), undefined);
});

test('multiline inputs remove duplicates and validate kind', () => {
  assert.deepEqual(parsePaths(' a.mzML\n b.raw\n a.mzML\n\n'), ['a.mzML', 'b.raw']);
  assert.equal(checkInputSelection(['run.mzML.gz'], 'DB.FAS').length, 0);
  assert.equal(checkInputSelection(['lib.pqp'], 'run.mzML').length, 2);
});

test('advanced argument parser supports quotes and rejects managed overrides', () => {
  assert.deepEqual(splitArgs('-threads 2 -label "one two" -flag'), ['-threads','2','-label','one two','-flag']);
  assert.throws(() => splitArgs('-label "broken'), /unmatched/);
  assert.throws(() => validateAdvanced(splitArgs('-out_dir /tmp')), /managed/);
  assert.throws(() => validateAdvanced(splitArgs('-lib=foo')), /managed/);
  assert.throws(() => validateAdvanced(splitArgs('-threads 8')), /managed/);
  assert.doesNotThrow(() => validateAdvanced(splitArgs('-extraction:spectrum_cache_dir /fast')));
});

test('buildArgs makes an argument vector rather than a shell command', () => {
  const args = buildArgs({...DEFAULT_CONFIG,
    executable: '/some path/OpenDIA', rawFiles: ['/raw/run 1.mzML', '/raw/run2.raw'],
    reference: '/db/human.fasta', outputDir: '/output folder', extraArgs: '-extraction:max_peaks 3',
  });
  assert.deepEqual(args.slice(0, 5), ['-in', '/raw/run 1.mzML', '/raw/run2.raw', '-fasta', '/db/human.fasta']);
  assert.ok(args.includes('/output folder'));
  assert.ok(!args.includes('-threads'));
  assert.deepEqual(args.slice(-2), ['-extraction:max_peaks', '3']);
});


test('zero threads selects OpenMS all-cores mode and negatives are rejected', () => {
  const base = {
    executable: '/OpenDIA', rawFiles: ['/data/run.mzML'], reference: '/db/human.pqp',
    outputDir: '/out', libraryMode: 'auto', workingFormat: 'sqlite', ionMobility: 'auto',
    threads: 0, keepIntermediates: false, extraArgs: '', rtWindow: null,
    ms1MzWindow: null, ms2MzWindow: null, ms1MzUnit: 'ppm', ms2MzUnit: 'ppm',
    maxConcurrentSwaths: null, writeChromatograms: false, writeMobilograms: false,
    resultFormat: 'tsv', predictionNce: null, instrumentIndex: null,
  };
  const args = buildArgs(base);
  assert.equal(args[args.indexOf('-threads') + 1], '0');
  assert.throws(() => buildArgs({...base, threads: -1}), /CPU cores must/);
  assert.throws(() => buildArgs({...base, threads: 1.5}), /CPU cores must/);
});
