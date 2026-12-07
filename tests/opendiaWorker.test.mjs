import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';
import {parseArgs, schedulerJob, connectInstructions, listStates, writeState, freePort, hashFiles, DEFAULT_PORT} from '../scripts/opendia-worker-lib.mjs';

const KEY = 'ab'.repeat(24);

test('a worker with requireKey gives its session only to the link with the key', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-key-test-'));
  const dist = join(temp, 'dist'), outputs = join(temp, 'outputs');
  mkdirSync(dist); writeFileSync(join(dist, 'index.html'), '<html>OpenDIA test</html>');
  let worker;
  try {
    worker = await createLocalWorker({dataRoot: temp, outputRoot: outputs, distRoot: dist, port: 0, sessionToken: KEY, requireKey: true, findInstalledEngine: () => null});
    const {url} = worker, port = new URL(url).port;
    // Another user of a shared computer can reach 127.0.0.1 too: no key, no session.
    const plain = await fetch(`${url}/`, {redirect: 'manual'});
    assert.equal(plain.status, 401);
    assert.equal(plain.headers.get('set-cookie'), null);
    assert.match(await plain.text(), /opendia-worker status/);
    const wrong = await fetch(`${url}/?key=${'cd'.repeat(24)}`, {redirect: 'manual'});
    assert.equal(wrong.status, 401);
    assert.equal(wrong.headers.get('set-cookie'), null);
    assert.equal((await fetch(`${url}/?key=short`, {redirect: 'manual'})).status, 401);
    // The key becomes the cookie and leaves the address bar.
    const keyed = await fetch(`${url}/?key=${KEY}`, {redirect: 'manual'});
    assert.equal(keyed.status, 303);
    assert.equal(keyed.headers.get('location'), '/');
    assert.match(keyed.headers.get('set-cookie'), new RegExp(`^opendia_session_${port}=${KEY}; Path=/; HttpOnly; SameSite=Strict$`));
    const cookie = `opendia_session_${port}=${KEY}`;
    const page = await fetch(`${url}/`, {headers: {cookie}});
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('set-cookie'), null);
    // A session that opens the link again also loses the key from the address bar.
    const again = await fetch(`${url}/?key=${KEY}`, {headers: {cookie}, redirect: 'manual'});
    assert.equal(again.status, 303);
    const stale = await fetch(`${url}/?key=${'cd'.repeat(24)}`, {headers: {cookie}, redirect: 'manual'});
    assert.equal(stale.status, 303);
    assert.equal(stale.headers.get('set-cookie'), null);
    assert.equal((await fetch(`${url}/api/local/status`)).status, 401);
    const status = await (await fetch(`${url}/api/local/status`, {headers: {cookie}})).json();
    assert.equal(typeof status.hostname, 'string');
    assert.ok(status.hostname.length > 0);
  } finally {
    await worker?.close();
    rmSync(temp, {recursive: true, force: true});
  }
});

test('opendia-worker reads its command line', () => {
  assert.deepEqual(parseArgs([]), {command: 'start', options: {}});
  assert.deepEqual(parseArgs(['run', '--port', '9001', '--data-root', '/data']), {command: 'run', options: {port: 9001, dataRoot: '/data'}});
  assert.deepEqual(parseArgs(['--port', '9001']), {command: 'start', options: {port: 9001}});
  assert.equal(parseArgs(['--help']).command, 'help');
  assert.equal(parseArgs(['status', '-h']).command, 'help');
  assert.throws(() => parseArgs(['launch']), /Unknown command "launch"/);
  assert.throws(() => parseArgs(['start', '--prot', '1']), /Unknown option "--prot"/);
  assert.throws(() => parseArgs(['start', '--port']), /--port needs a value/);
  assert.throws(() => parseArgs(['start', '--port', '--engine']), /--port needs a value/);
  assert.throws(() => parseArgs(['start', '--port', '80']), /from 1024 to 65535/);
  assert.throws(() => parseArgs(['start', '--port', 'abc']), /from 1024 to 65535/);
});

test('opendia-worker finds the batch job that runs it', () => {
  assert.equal(schedulerJob({}), null);
  assert.deepEqual(schedulerJob({SLURM_JOB_ID: '42'}), {scheduler: 'Slurm', id: '42'});
  assert.deepEqual(schedulerJob({PBS_JOBID: '7.server'}), {scheduler: 'PBS', id: '7.server'});
  assert.deepEqual(schedulerJob({LSB_JOBID: '9'}), {scheduler: 'LSF', id: '9'});
  assert.equal(schedulerJob({JOB_ID: '3'}), null, 'JOB_ID alone is too common to mean SGE');
  assert.deepEqual(schedulerJob({JOB_ID: '3', SGE_ROOT: '/sge'}), {scheduler: 'SGE', id: '3'});
});

test('opendia-worker tells the user how to connect', () => {
  const plain = connectInstructions({port: 8766, key: KEY, host: 'login2', user: 'ana'});
  assert.match(plain, /ssh -N -L 8765:127\.0\.0\.1:8766 ana@login2\n/);
  assert.match(plain, /-J ana@<login address> ana@login2/);
  assert.match(plain, new RegExp(`http://127\\.0\\.0\\.1:${DEFAULT_PORT}/\\?key=${KEY}`));
  const job = connectInstructions({port: 8765, key: KEY, host: 'node042', user: 'ana', job: {scheduler: 'Slurm', id: '42'}, localPort: 9000});
  assert.match(job, /ssh -N -L 9000:127\.0\.0\.1:8765 -J ana@<login address> ana@node042/);
  assert.match(job, /Slurm job 42/);
  assert.match(job, /stops when the job ends/);
  assert.match(job, /http:\/\/127\.0\.0\.1:9000\/\?key=/);
  const web = connectInstructions({port: 8765, key: KEY, host: 'node042', user: 'ana', localPort: 9000, appUrl: 'https://singjc.github.io/opendia-gui/'});
  assert.match(web, new RegExp(`https://singjc\\.github\\.io/opendia-gui/#worker=9000&key=${KEY}`), 'web app link uses the local tunnel port');
  assert.doesNotMatch(plain, /github\.io/);
});

test('opendia-worker keeps one state file per computer and port, and forgets stopped workers', () => {
  const home = mkdtempSync(join(tmpdir(), 'opendia-state-test-'));
  try {
    assert.deepEqual(listStates(join(home, 'missing'), 'here'), []);
    writeState(home, {pid: 11, host: 'here', port: 8766, key: KEY});
    const stopped = writeState(home, {pid: 12, host: 'here', port: 8765, key: KEY});
    writeState(home, {pid: 13, host: 'node042', port: 8765, key: KEY});
    writeFileSync(join(home, 'broken.json'), '{');
    writeFileSync(join(home, 'nokey.json'), JSON.stringify({pid: 1, host: 'here', port: 1, key: 'x'}));
    const states = listStates(home, 'here', pid => pid === 11);
    assert.deepEqual(states.map(s => [s.host, s.port, s.here]), [['node042', 8765, false], ['here', 8766, true]]);
    assert.equal(existsSync(stopped), false);
  } finally { rmSync(home, {recursive: true, force: true}); }
});

test('opendia-worker takes the first free port', async () => {
  assert.equal(await freePort(8765, 5, async port => port === 8767), 8767);
  await assert.rejects(freePort(8765, 2, async () => false), /No free port from 8765 to 8766/);
});

test('the embedded app files are hashed by name and content', () => {
  const a = hashFiles([{name: 'dist/index.html', data: Buffer.from('x')}]);
  assert.equal(a, hashFiles([{name: 'dist/index.html', data: Buffer.from('x')}]));
  assert.notEqual(a, hashFiles([{name: 'dist/other.html', data: Buffer.from('x')}]));
  assert.notEqual(a, hashFiles([{name: 'dist/index.html', data: Buffer.from('y')}]));
});

test('the connect dialog accepts the opendia-worker link or a port, and only on this computer', async () => {
  const {parseWorkerAddress, withLocalPort} = await import('../src/remoteWorker.ts');
  assert.deepEqual(parseWorkerAddress(`http://127.0.0.1:8765/?key=${KEY}`), {url: `http://127.0.0.1:8765/?key=${KEY}`, port: 8765, hasKey: true});
  assert.deepEqual(parseWorkerAddress(`  localhost:9000/?key=${KEY} `), {url: `http://127.0.0.1:9000/?key=${KEY}`, port: 9000, hasKey: true});
  assert.deepEqual(parseWorkerAddress('8777'), {url: 'http://127.0.0.1:8777/', port: 8777, hasKey: false});
  assert.match(parseWorkerAddress('').error, /Paste the link/);
  assert.match(parseWorkerAddress(`http://cluster.example.org:8765/?key=${KEY}`).error, /not to cluster\.example\.org.*SSH tunnel/);
  assert.match(parseWorkerAddress(`https://127.0.0.1:8765/?key=${KEY}`).error, /must start with http:\/\/127\.0\.0\.1/);
  assert.match(parseWorkerAddress('http://127.0.0.1/').error, /no port/);
  assert.match(parseWorkerAddress(`http://127.0.0.1:8765/?key=${KEY.slice(0, 40)}`).error, /not complete/);
  assert.match(parseWorkerAddress('70000').error, /from 1 to 65535/);
  assert.match(parseWorkerAddress('0').error, /from 1 to 65535/);
  assert.match(parseWorkerAddress('http://[bad').error, /not a link/);
  // Another port on this computer, when the ssh command used another number.
  assert.equal(withLocalPort(`http://127.0.0.1:8765/?key=${KEY}`, '9000'), `http://127.0.0.1:9000/?key=${KEY}`);
  assert.equal(withLocalPort(`127.0.0.1:8765/?key=${KEY}`, '9000'), `127.0.0.1:9000/?key=${KEY}`);
  assert.equal(withLocalPort('8765', '9000'), '9000');
});
