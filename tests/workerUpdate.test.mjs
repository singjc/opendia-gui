import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {compareReleases, latestWorker, runArgs, updateWorker} from '../scripts/worker-update.mjs';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';
import {parseArgs, restartRunning} from '../scripts/opendia-worker-lib.mjs';

const KEY = 'ab'.repeat(24);
const sha = text => createHash('sha256').update(text).digest('hex');
const program = version => `#!/bin/sh\necho "opendia-worker ${version}: run OpenDIA on this computer"\n`;

/** A GitHub API with the given releases; assets download from asset://name. */
function github(releases, files) {
  return async url => {
    if (String(url).includes('/releases?')) return new Response(JSON.stringify(releases), {status: 200});
    const name = String(url).replace('asset://', '');
    return files[name] !== undefined ? new Response(files[name], {status: 200}) : new Response('missing', {status: 404});
  };
}
const asset = (name, body, digest = true) => ({name, size: body.length, browser_download_url: `asset://${name}`, url: `asset://${name}`, ...(digest ? {digest: `sha256:${sha(body)}`} : {})});

test('versions order by number and the newest full release with a worker wins', async () => {
  assert.ok(compareReleases('0.10.0', '0.9.9') > 0);
  assert.equal(compareReleases('v0.5.0', '0.5.0'), 0);
  assert.ok(compareReleases('checkout', '0.5.0') < 0);
  const body = program('0.6.0');
  const releases = [
    {tag_name: 'engine-v0.4.0', assets: [asset('opendia-worker-linux-x64', 'x')]},
    {tag_name: 'v0.7.0', prerelease: true, assets: [asset('opendia-worker-linux-x64', 'x')]},
    {tag_name: 'v0.6.1', assets: [asset('opendia-worker-macos-arm64', 'x')]},
    {tag_name: 'v0.6.0', html_url: 'page-0.6.0', assets: [asset('opendia-worker-linux-x64', body, false), {name: 'SHA256SUMS.txt', browser_download_url: 'asset://SHA256SUMS.txt'}]},
    {tag_name: 'v0.5.0', assets: [asset('opendia-worker-linux-x64', 'old')]},
  ];
  const latest = await latestWorker({repo: 'o/r', platform: 'linux-x64', token: '', fetchImpl: github(releases, {'SHA256SUMS.txt': `${sha('other')}  opendia-worker-linux-x64.sig\n${sha(body)}  opendia-worker-linux-x64\n`})});
  assert.equal(latest.version, '0.6.0');
  assert.equal(latest.page, 'page-0.6.0');
  assert.equal(latest.sha256, sha(body));
});

test('update replaces the program only with a checked download that starts', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-update-test-'));
  try {
    const target = join(temp, 'opendia-worker-linux-x64');
    writeFileSync(target, program('0.5.0'), {mode: 0o755});
    const good = program('0.6.0');
    const options = body => ({current: '0.5.0', target, repo: 'o/r', platform: 'linux-x64', token: '',
      fetchImpl: github([{tag_name: 'v0.6.0', html_url: 'page', assets: [{...asset('opendia-worker-linux-x64', good), size: body.length}]}], {'opendia-worker-linux-x64': body})});

    // A damaged download: the old program stays, no partial file is left.
    await assert.rejects(updateWorker(options('broken')), /0\.6\.0 was not installed: The download of opendia-worker-linux-x64 is damaged \(wrong SHA-256\)\. Download opendia-worker-linux-x64 from page yourself\./);
    assert.equal(readFileSync(target, 'utf8'), program('0.5.0'));
    assert.deepEqual(readdirSync(temp), ['opendia-worker-linux-x64']);

    assert.deepEqual(await updateWorker({...options(good), check: true}), {updated: false, available: true, version: '0.5.0', latest: '0.6.0', page: 'page'});
    assert.equal(readFileSync(target, 'utf8'), program('0.5.0'));

    const progress = [];
    const result = await updateWorker({...options(good), onProgress: p => progress.push(p.phase)});
    assert.deepEqual(result, {updated: true, version: '0.6.0', previous: '0.5.0'});
    assert.equal(readFileSync(target, 'utf8'), good);
    assert.deepEqual([...new Set(progress)], ['checking', 'downloading', 'verifying']);
    assert.deepEqual(readdirSync(temp), ['opendia-worker-linux-x64']);

    // Current already.
    assert.equal((await updateWorker({...options(good), current: '0.6.0'})).updated, false);
    // A download that is not the promised version does not replace the program.
    writeFileSync(target, program('0.5.0'), {mode: 0o755});
    const wrong = program('0.4.0');
    await assert.rejects(updateWorker({...options(wrong), fetchImpl: github([{tag_name: 'v0.6.0', html_url: 'page', assets: [asset('opendia-worker-linux-x64', wrong)]}], {'opendia-worker-linux-x64': wrong})}),
      /reports "opendia-worker 0\.4\.0/);
    assert.equal(readFileSync(target, 'utf8'), program('0.5.0'));
  } finally { rmSync(temp, {recursive: true, force: true}); }
});

test('the restarted worker keeps its port and folders; update takes --check', () => {
  assert.deepEqual(runArgs(8766, {dataRoot: 'd', outputRoot: 'o', open: true}, p => `/abs/${p}`), ['run', '--port', '8766', '--data-root', '/abs/d', '--output-root', '/abs/o']);
  assert.deepEqual(parseArgs(['update', '--check']), {command: 'update', options: {check: true}});
});

test('the app updates the worker, which then restarts; the CLI asks a running worker to restart', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-update-server-'));
  const dist = join(temp, 'dist');
  mkdirSync(dist); writeFileSync(join(dist, 'index.html'), '<html></html>');
  let restarts = 0, release;
  const updated = new Promise(done => { release = done; });
  const workerUpdater = {update: async ({onProgress}) => { onProgress({phase: 'downloading', received: 5, total: 10, version: '9.0.0'}); await updated; return {updated: true, version: '9.0.0'}; },
    restart: async () => { restarts += 1; }};
  let worker;
  try {
    worker = await createLocalWorker({dataRoot: temp, outputRoot: join(temp, 'out'), distRoot: dist, port: 0, sessionToken: KEY, requireKey: true, findInstalledEngine: () => null, workerUpdater});
    const {url} = worker;
    const headers = {'X-OpenDIA-Session': KEY, Origin: url, 'Content-Type': 'application/json'};
    const status = async () => (await (await fetch(`${url}/api/local/status`, {headers: {'X-OpenDIA-Session': KEY}})).json());
    assert.equal((await status()).workerSelfUpdate, true);
    assert.equal((await fetch(`${url}/api/local/worker/update`, {method: 'POST', headers: {...headers, Origin: 'https://evil.example'}, body: '{}'})).status, 403);
    assert.equal((await fetch(`${url}/api/local/worker/update`, {method: 'POST', headers, body: '{}'})).status, 202);
    assert.equal((await status()).workerUpdate.phase, 'downloading');
    assert.equal((await fetch(`${url}/api/local/worker/update`, {method: 'POST', headers, body: '{}'})).status, 409);
    assert.equal((await fetch(`${url}/api/local/engine/install`, {method: 'POST', headers, body: '{}'})).status, 409);
    release();
    await new Promise(done => setTimeout(done, 50));
    assert.deepEqual((await status()).workerUpdate, {state: 'restarting', version: '9.0.0'});
    await new Promise(done => setTimeout(done, 1700));
    assert.equal(restarts, 1);

    // `opendia-worker update` in a terminal: the running worker restarts and comes back with the new version.
    const port = Number(new URL(url).port);
    let version = '0.5.0', calls = 0;
    const fake = async (address, init) => {
      if (address.endsWith('/worker/restart')) { calls += 1; assert.equal(init.headers.Origin, `http://127.0.0.1:${port}`); version = '9.0.0'; return new Response('{}', {status: 202}); }
      return new Response(JSON.stringify({workerVersion: version}), {status: 200});
    };
    assert.match(await restartRunning({port, key: KEY, version: '0.5.0'}, '9.0.0', {fetchImpl: fake}), /restarted with 9\.0\.0\. The link stays the same\./);
    assert.equal(calls, 1);
    // An older worker without the restart route.
    assert.match(await restartRunning({port, key: KEY, version: '0.5.0'}, '9.0.0', {fetchImpl: async () => new Response('{}', {status: 404})}), /still runs 0\.5\.0.*opendia-worker stop, then opendia-worker start/);
  } finally {
    await worker?.close();
    rmSync(temp, {recursive: true, force: true});
  }
});

test('a worker without self-update says so', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-update-none-'));
  const dist = join(temp, 'dist');
  mkdirSync(dist); writeFileSync(join(dist, 'index.html'), '<html></html>');
  let worker;
  try {
    worker = await createLocalWorker({dataRoot: temp, outputRoot: join(temp, 'out'), distRoot: dist, port: 0, sessionToken: KEY, requireKey: true, findInstalledEngine: () => null});
    const reply = await fetch(`${worker.url}/api/local/worker/update`, {method: 'POST', headers: {'X-OpenDIA-Session': KEY, Origin: worker.url}, body: '{}'});
    assert.equal(reply.status, 409);
    assert.match((await reply.json()).error, /cannot update itself/);
  } finally {
    await worker?.close();
    rmSync(temp, {recursive: true, force: true});
  }
});
