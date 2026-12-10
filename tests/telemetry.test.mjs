import assert from 'node:assert/strict';
import {test} from 'node:test';
import {DEFAULT_CONFIG} from '../src/command.ts';
import {buildRecord, errorCategory, loadTelemetrySettings, newLogStats, scanLog, validPxd} from '../src/telemetry.ts';
import worker, {clean, FIELDS} from '../telemetry/worker.js';

const LOG = `[stdout] Library: precursors=762828 pairs=381414
[stdout] Run summaries:
[stdout] Run /data/a b.d precursors=7630 peptides=4913 proteins=882 seconds=885.8
[stdout] Run /data/c.d precursors=8000 peptides=5000 proteins=900 seconds=880.1
[stdout] Run /data/e.d precursors=9000 peptides=5100 proteins=910 seconds=870.0
[stdout] Overall: precursors=9500 peptides=6000 proteins=1000 run_seconds=2635.9
[stdout] OpenDIA took 01:16:34 h (wall), 08:54:58 h (CPU), 03:15 m (system); Peak Memory Usage: 6987 MB.`;

const settings = {enabled: true, noticeSeen: true, installId: '3f9c2a7e-1111-4222-8333-444455556666', pxd: ' pxd017703 '};
const facts = (overrides = {}) => {
  const stats = newLogStats();
  scanLog(stats, LOG);
  return {config: {...DEFAULT_CONFIG, rawFiles: ['/data/a b.d', '/data/c.d', '/data/e.d'], reference: '/x/human.fasta', variableMods: ['Oxidation (M)']},
    stats, outcome: 'ok', settings, mode: 'web', app: '0.1.0-alpha.2', engine: '0.1.0-alpha.2', elapsedSeconds: 4600,
    system: {os: 'linux', arch: 'x64', cpuCount: 32, memoryTotal: 128 * 2 ** 30}, ...overrides};
};

test('the log gives counts, wall time and peak memory', () => {
  const stats = newLogStats();
  for (const line of LOG.split('\n')) scanLog(stats, line);
  assert.equal(stats.searched, 762828);
  assert.deepEqual([stats.precursors, stats.peptides, stats.proteins], [9500, 6000, 1000]);
  assert.equal(stats.runs.size, 3);
  assert.equal(stats.wallSeconds, 4594);
  assert.equal(stats.cpuSeconds, 32098);
  assert.equal(stats.peakMemoryMb, 6987);
  scanLog(stats, 'OpenDIA took 03:15 m (wall), 1.20 s (CPU)');
  assert.equal(stats.wallSeconds, 195);
  assert.equal(stats.cpuSeconds, 1);
  scanLog(stats, 'OpenDIA took 01:00:30 h (wall), 1d 11:35:39 h (CPU), 16:21 m (system); Peak Memory Usage: 66292 MB.');
  assert.deepEqual([stats.wallSeconds, stats.cpuSeconds], [3630, 128139]);
});

test('the record has counts and categories, never names or paths', () => {
  const record = buildRecord(facts());
  assert.equal(record.formats, 'd');
  assert.equal(record.reference, 'fasta');
  assert.equal(record.searched_precursors, 760000);
  assert.equal(record.median_run_precursors, 8000);
  assert.equal(record.ram_gb, 128);
  assert.equal(record.variable_mods, 1);
  assert.equal(record.pxd, 'PXD017703');
  assert.equal(record.error, null);
  const text = JSON.stringify(record);
  for (const secret of ['/data', 'human', 'Oxidation', '.d"']) assert.ok(!text.includes(secret), secret);
  assert.ok(text.length < 1024);
  // Every field the app sends is one that the Worker accepts.
  assert.deepEqual(Object.keys(record).sort(), Object.keys(FIELDS).sort());
  assert.ok(clean(record).row);
});

test('a library run has no digestion settings and a bad PXD is not sent', () => {
  const record = buildRecord(facts({config: {...DEFAULT_CONFIG, rawFiles: ['r.raw', 's.mzML'], reference: 'lib.pqp'}, settings: {...settings, pxd: 'PXD12'}}));
  assert.equal(record.reference, 'library');
  assert.equal(record.enzyme, null);
  assert.equal(record.formats, 'mzml,raw');
  assert.equal(record.pxd, null);
  assert.ok(clean(record).row);
  assert.equal(validPxd(''), true);
  assert.equal(validPxd('PXD12'), false);
});

test('a failed run sends an error category', () => {
  const stats = newLogStats();
  scanLog(stats, '[stderr] terminate called after throwing an instance of std::bad_alloc');
  assert.equal(buildRecord(facts({stats, outcome: 'failed'})).error, 'out_of_memory');
  assert.equal(errorCategory(['Error: File not found: /x.mzML']), 'input_not_found');
  assert.equal(errorCategory(['Segmentation fault (core dumped)']), 'crash');
  assert.equal(errorCategory(['something else']), 'other');
});

test('statistics are on by default and the install ID stays', () => {
  const store = new Map();
  const storage = {getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value)};
  const first = loadTelemetrySettings(storage);
  assert.equal(first.enabled, true);
  assert.equal(first.noticeSeen, false);
  storage.setItem('opendia-telemetry-v1', JSON.stringify({...first, enabled: false}));
  const second = loadTelemetrySettings(storage);
  assert.equal(second.enabled, false);
  assert.equal(second.installId, first.installId);
});

test('the Worker refuses extra fields and stores a clean row once', async () => {
  assert.match(clean({...buildRecord(facts()), path: '/home/me'}).error, /Unknown field/);
  assert.match(clean({...buildRecord(facts()), enzyme: 'a;drop table'}).error, /enzyme/);
  assert.match(clean({...buildRecord(facts()), outcome: null}).error, /outcome/);
  const calls = [];
  const env = {DB: {prepare: sql => ({bind: (...values) => ({run: async () => calls.push({sql, values})})})}};
  const post = body => worker.fetch(new Request('https://t.example/', {method: 'POST', body}), env);
  assert.equal((await post(JSON.stringify(buildRecord(facts())))).status, 200);
  assert.match(calls[0].sql, /^INSERT OR IGNORE INTO runs \(received, schema, id,/);
  assert.equal((await post('x'.repeat(5000))).status, 413);
  assert.equal((await post('{"path":1}')).status, 400);
  assert.equal((await worker.fetch(new Request('https://t.example/'), env)).status, 405);
});

test('the public summary hides groups with fewer than 5 install IDs', async () => {
  const {DatabaseSync} = await import('node:sqlite');
  const {readFileSync} = await import('node:fs');
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync('telemetry/schema.sql', 'utf8'));
  const add = (install, extra = {}) => {
    const row = {...buildRecord(facts()), id: crypto.randomUUID(), install, ...extra};
    const keys = Object.keys(row);
    db.prepare(`INSERT INTO runs (received, ${keys.join(', ')}) VALUES ('2026-12-09', ${keys.map(() => '?').join(', ')})`).run(...keys.map(key => row[key]));
  };
  const installs = Array.from({length: 5}, () => crypto.randomUUID());
  for (const install of installs) add(install, {pxd: 'PXD017703'});
  add(installs[0], {os: 'freebsd', pxd: 'PXD000001'});
  const env = {DB: {prepare: sql => ({all: async () => ({results: db.prepare(sql).all()})})}};
  const response = await worker.fetch(new Request('https://t.example/summary'), env, {waitUntil() {}});
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const body = await response.json();
  assert.equal(body.totals.analyses, 6);
  assert.equal(body.totals.installs, 5);
  assert.deepEqual(body.groups.month.map(group => group.key), ['2026-12']);
  assert.ok(!body.groups.os.some(group => group.key === 'freebsd'));
  assert.deepEqual(body.datasets.map(row => [row.pxd, row.installs]), [['PXD000001', 1], ['PXD017703', 5]]);
  assert.equal(body.engines[0].precursors_per_run, 8000);
  const record = buildRecord(facts());
  const efficiency = Math.round(1000 * record.cpu_seconds / (record.wall_seconds * (record.threads ?? record.cores))) / 1000;
  assert.deepEqual([body.totals.runs, body.totals.cpu_efficiency, body.totals.peak_memory_gb], [18, efficiency, 6.8]);
  assert.deepEqual([body.engines[0].runs, body.engines[0].seconds_per_run, body.datasets[0].cpu_efficiency], [3, 1531, efficiency]);
  assert.doesNotMatch(JSON.stringify(body), new RegExp(installs[0]));
});

test('the engine launcher sends one valid record for a command-line analysis, and none when told not to', {skip: process.platform === 'win32'}, async () => {
  const {mkdtempSync, mkdirSync, writeFileSync, copyFileSync, chmodSync, rmSync} = await import('node:fs');
  const {join} = await import('node:path');
  const {tmpdir} = await import('node:os');
  const {createServer} = await import('node:http');
  const {spawnSync} = await import('node:child_process');
  const root = mkdtempSync(join(tmpdir(), 'opendia-launcher-'));
  mkdirSync(join(root, 'bin'));
  copyFileSync('engine/launcher/OpenDIA', join(root, 'OpenDIA'));
  writeFileSync(join(root, 'engine.json'), '{"version":"0.1.0-test","platform":"linux-x64"}\n');
  writeFileSync(join(root, 'bin', 'OpenDIA'), `#!/bin/sh\necho "${LOG.replaceAll('[stdout] ', '').replaceAll('\n', '"\necho "')}"\nexit 0\n`);
  chmodSync(join(root, 'OpenDIA'), 0o755);
  chmodSync(join(root, 'bin', 'OpenDIA'), 0o755);
  const bodies = [];
  const server = createServer((req, res) => { let body = ''; req.on('data', d => body += d); req.on('end', () => { bodies.push(body); res.end('{}'); }); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = {PATH: process.env.PATH, HOME: root, XDG_CONFIG_HOME: join(root, 'config'), OPENDIA_TELEMETRY_URL: `http://127.0.0.1:${server.address().port}/`};
  const run = (extra = {}) => spawnSync(join(root, 'OpenDIA'), ['-in', '/data/a b.d', '/data/c.raw', '-fasta', '/x.fasta', '-threads', '8'], {env: {...env, ...extra}, encoding: 'utf8'});
  try {
    const first = run();
    assert.equal(first.status, 0);
    assert.match(first.stdout, /Overall: precursors=9500/);
    assert.match(first.stderr, /anonymous usage statistics/);
    assert.doesNotMatch(run().stderr, /anonymous usage statistics/, 'the notice shows once');
    run({OPENDIA_TELEMETRY: '0'});
    run({OPENDIA_TELEMETRY_BY: 'app'});
    for (let i = 0; i < 50 && bodies.length < 2; i++) await new Promise(resolve => setTimeout(resolve, 100));
    await new Promise(resolve => setTimeout(resolve, 300));
    assert.equal(bodies.length, 2);
    const record = JSON.parse(bodies[0]);
    assert.ok(clean(record).row, clean(record).error);
    assert.deepEqual([record.mode, record.runs, record.formats, record.reference, record.threads, record.precursors, record.median_run_precursors, record.wall_seconds, record.cpu_seconds],
      ['cli', 2, 'd,raw', 'fasta', 8, 9500, 8000, 4594, 32098]);
    assert.doesNotMatch(bodies[0], /\/data|a b\.d|x\.fasta/, 'no file names');
  } finally {
    server.close();
    rmSync(root, {recursive: true, force: true});
  }
});
