import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, chmodSync, symlinkSync, readFileSync, readdirSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {enginePlatform, findEngine, engineEnv, installedEngineVersion, latestEngine, installEngine, installPredictionStore, predictionStoreRoot, predictionStoreInstalled, PredictionStoreError, checkStoreFolder, storeOf} from '../scripts/engine-install.mjs';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';
import {engineInstallText, engineOffer, browserRunBlocker} from '../src/webAnalysis.ts';

const posix = process.platform !== 'win32';

test('engine platforms match the release archives', () => {
  assert.equal(enginePlatform('linux', 'x64'), 'linux-x64');
  assert.equal(enginePlatform('linux', 'arm64'), 'linux-arm64');
  assert.equal(enginePlatform('darwin', 'arm64'), 'macos-arm64');
  assert.equal(enginePlatform('darwin', 'x64'), null);
  assert.equal(enginePlatform('win32', 'x64'), 'windows-x64');
});

/** A portable engine folder like engine/package.sh makes, with a fake OpenDIA. */
function fakeEngine(parent, version = '0.2.0', platform = 'linux-x64') {
  const root = join(parent, `opendia-engine-${version}-${platform}`);
  mkdirSync(join(root, 'bin'), {recursive: true});
  mkdirSync(join(root, 'dotnet'));
  mkdirSync(join(root, 'share/OpenMS/openms_thermo_bridge/managed'), {recursive: true});
  writeFileSync(join(root, 'bin/OpenDIA'), '#!/bin/sh\necho "OpenDIA fake $DOTNET_ROOT"\n');
  writeFileSync(join(root, 'OpenDIA'), '#!/bin/sh\nexec "$(dirname "$0")/bin/OpenDIA" "$@"\n');
  writeFileSync(join(root, 'install.sh'), '#!/bin/sh\necho "OpenDIA is ready."\n');
  writeFileSync(join(root, 'engine.json'), JSON.stringify({version, platform}));
  for (const file of ['bin/OpenDIA', 'OpenDIA', 'install.sh']) chmodSync(join(root, file), 0o755);
  return root;
}

test('an engine linked onto PATH resolves to its binary, with its .NET and Thermo folders', {skip: !posix}, () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-engine-find-'));
  const root = fakeEngine(temp);
  const bin = join(temp, 'home/.local/bin');
  mkdirSync(bin, {recursive: true});
  symlinkSync(join(root, 'OpenDIA'), join(bin, 'OpenDIA'));
  // Not on PATH, but where install.sh links it: apps started from a menu still find it.
  const exe = findEngine({PATH: '/usr/bin', HOME: join(temp, 'home')}, 'linux');
  assert.equal(exe, join(root, 'bin/OpenDIA'));
  assert.equal(installedEngineVersion(exe), '0.2.0');
  assert.deepEqual(engineEnv(exe, 'linux', {}), {
    DOTNET_ROOT: join(root, 'dotnet'),
    DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1',
    OPENMS_THERMO_MANAGED_DIR: join(root, 'share/OpenMS/openms_thermo_bridge/managed'),
  });
  assert.equal(engineEnv(exe, 'darwin', {}).DOTNET_SYSTEM_GLOBALIZATION_INVARIANT, undefined);
  assert.equal(findEngine({PATH: '/nonexistent'}, 'linux'), null);
  assert.equal(installedEngineVersion('/usr/bin/OpenDIA'), null);
});

/** A GitHub API stand-in serving releases and one engine archive. */
function fakeGitHub(archive, {digest = true, releases} = {}) {
  const bytes = readFileSync(archive);
  const sha = createHash('sha256').update(bytes).digest('hex');
  const name = archive.split(/[\\/]/).pop();
  const asset = {name, size: bytes.length, url: 'https://api.github.test/assets/1', browser_download_url: `https://github.test/download/${name}`, ...(digest ? {digest: `sha256:${sha}`} : {})};
  const sums = {name: 'SHA256SUMS.txt', size: 100, url: 'https://api.github.test/assets/2', browser_download_url: 'https://github.test/download/SHA256SUMS.txt'};
  const list = releases ?? [
    {tag_name: 'v0.3.0-rc1', prerelease: true, assets: [{...asset, name: name.replace('0.2.0', '0.3.0')}]},
    {tag_name: 'v0.2.1', assets: [{name: 'OpenDIA_0.2.1_amd64.AppImage', size: 1}]},
    {tag_name: 'v0.2.0', assets: [asset, sums]},
    {tag_name: 'engine-v0.1.0', assets: [{...asset, name: name.replace('0.2.0', '0.1.0')}]},
  ];
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('/releases?')) return Response.json(list);
    if (url.endsWith(name) || url.endsWith('/assets/1')) return new Response(bytes, {headers: {'content-length': String(bytes.length)}});
    if (url.endsWith('SHA256SUMS.txt') || url.endsWith('/assets/2')) return new Response(`${sha}  ${name}\n`);
    return new Response('not found', {status: 404});
  };
  return {fetchImpl, calls, sha};
}

function archiveOf(temp, platform) {
  const build = join(temp, 'build');
  mkdirSync(build, {recursive: true});
  fakeEngine(build, '0.2.0', platform);
  const archive = join(temp, `opendia-engine-0.2.0-${platform}.tar.gz`);
  execFileSync('tar', ['-czf', archive, '-C', build, `opendia-engine-0.2.0-${platform}`]);
  return archive;
}

test('the newest published release with an engine for this platform is chosen and checked', {skip: !posix}, async () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-engine-latest-'));
  const archive = archiveOf(temp, 'linux-x64');
  const {fetchImpl, sha} = fakeGitHub(archive);
  const latest = await latestEngine({repo: 'me/opendia', platform: 'linux-x64', fetchImpl, token: ''});
  assert.equal(latest.version, '0.2.0');
  assert.equal(latest.release, 'v0.2.0');
  assert.equal(latest.sha256, sha);
  // Without an asset digest the checksum comes from the release's SHA256SUMS file.
  const noDigest = fakeGitHub(archive, {digest: false});
  assert.equal((await latestEngine({repo: 'me/opendia', platform: 'linux-x64', fetchImpl: noDigest.fetchImpl, token: ''})).sha256, sha);
  await assert.rejects(latestEngine({repo: 'me/opendia', platform: 'windows-x64', fetchImpl, token: ''}), /no.*engine for windows-x64|has an engine for windows-x64/i);
  // With only pre-releases (alpha testing), the newest pre-release engine is used.
  const alpha = fakeGitHub(archive, {releases: [{tag_name: 'v0.1.0-alpha.1', prerelease: true, assets: [{name: archive.split(/[\\/]/).pop(), size: 1, url: 'https://api.github.test/assets/1', browser_download_url: 'x', digest: `sha256:${sha}`}]}]});
  assert.equal((await latestEngine({repo: 'me/opendia', platform: 'linux-x64', fetchImpl: alpha.fetchImpl, token: ''})).release, 'v0.1.0-alpha.1');
  const missing = async () => new Response('{}', {status: 404});
  await assert.rejects(latestEngine({repo: 'me/private', platform: 'linux-x64', fetchImpl: missing, token: ''}), /GITHUB_TOKEN/);
});

test('installing unpacks a checked archive into its own folder and refuses a damaged one', {skip: !posix}, async () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-engine-install-'));
  const archive = archiveOf(temp, 'linux-x64');
  const {fetchImpl} = fakeGitHub(archive);
  const latest = await latestEngine({repo: 'me/opendia', platform: 'linux-x64', fetchImpl, token: ''});
  const phases = [];
  const installRoot = join(temp, 'installed');
  const result = await installEngine(latest, {installRoot, fetchImpl, token: '', platform: 'linux', onProgress: (p) => phases.push(p.phase)});
  assert.equal(result.exe, join(installRoot, 'opendia-engine-0.2.0-linux-x64/bin/OpenDIA'));
  assert.equal(result.pathMessage, 'OpenDIA is ready.');
  assert.match(execFileSync(result.exe, {env: {...process.env, ...engineEnv(result.exe)}}).toString(), /OpenDIA fake .*dotnet/);
  assert.deepEqual([...new Set(phases)], ['downloading', 'unpacking', 'installing']);
  await assert.rejects(installEngine({...latest, sha256: '0'.repeat(64)}, {installRoot: join(temp, 'bad'), fetchImpl, token: '', platform: 'linux', runInstaller: false}), /damaged/);
  assert.equal(existsSync(join(temp, 'bad', 'opendia-engine-0.2.0-linux-x64')), false);
});

test('the worker starts without OpenDIA, blocks runs, then installs it from the latest release', {skip: !posix || !enginePlatform()}, async () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-engine-worker-'));
  const dist = join(temp, 'dist');
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), '<html></html>');
  const archive = archiveOf(temp, enginePlatform());
  const {fetchImpl} = fakeGitHub(archive);
  const previousToken = [process.env.GITHUB_TOKEN, process.env.GH_TOKEN];
  delete process.env.GITHUB_TOKEN; delete process.env.GH_TOKEN;
  const worker = await createLocalWorker({dataRoot: temp, outputRoot: join(temp, 'out'), distRoot: dist, port: 0,
    findInstalledEngine: () => null, releaseFetch: fetchImpl, engineInstallRoot: join(temp, 'engines')});
  const call = async (path, body) => {
    const reply = await fetch(worker.url + path, {method: body ? 'POST' : 'GET', headers: {'X-OpenDIA-Session': worker.token, Origin: worker.url, ...(body ? {'Content-Type': 'application/json'} : {})}, body: body ? JSON.stringify(body) : undefined});
    return {status: reply.status, body: await reply.json()};
  };
  try {
    let status = (await call('/api/local/status')).body;
    assert.equal(status.engineInstalled, false);
    assert.equal(status.engine, null);
    assert.equal((await call('/api/local/help')).status, 409);
    assert.match((await call('/api/local/job', {config: {rawFiles: ['x.mzML'], reference: 'y.fasta', extraArgs: ''}})).body.error, /Install OpenDIA/);
    const latest = (await call('/api/local/engine/latest')).body;
    assert.equal(latest.version, '0.2.0');
    assert.equal((await call('/api/local/engine/install', {})).status, 202);
    for (let i = 0; i < 100 && status.engineInstall?.state !== 'done' && status.engineInstall?.state !== 'failed'; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      status = (await call('/api/local/status')).body;
    }
    assert.equal(status.engineInstall.state, 'done', status.engineInstall.message);
    assert.equal(status.engineInstalled, true);
    assert.equal(status.engineVersion, '0.2.0');
    assert.match((await call('/api/local/help')).body.text, /OpenDIA fake/);
  } finally {
    await worker.close();
    if (previousToken[0] !== undefined) process.env.GITHUB_TOKEN = previousToken[0];
    if (previousToken[1] !== undefined) process.env.GH_TOKEN = previousToken[1];
  }
});

test('install progress and the install button read plainly', () => {
  assert.equal(engineInstallText({state: 'idle'}), '');
  assert.equal(engineInstallText({state: 'working', phase: 'checking'}), 'Looking for the latest OpenDIA…');
  assert.equal(engineInstallText({state: 'working', phase: 'downloading', version: '0.2.0', received: 50 * 1048576, total: 200 * 1048576}), 'Downloading OpenDIA 0.2.0… 25% (50 MB of 200 MB)');
  assert.equal(engineInstallText({state: 'done', version: '0.2.0', message: 'Open a new terminal.'}), 'OpenDIA 0.2.0 is installed and ready. Open a new terminal.');
  assert.match(engineInstallText({state: 'failed', message: 'HTTP 404'}), /could not be installed: HTTP 404/);
  const latest = {version: '0.2.0', release: 'v0.2.0', name: 'x', size: 1, platform: 'linux-x64'};
  assert.deepEqual(engineOffer({engineInstalled: false}, latest), {label: 'Install OpenDIA 0.2.0', enabled: true});
  assert.deepEqual(engineOffer({engineInstalled: true, engineVersion: '0.2.0'}, latest), {label: 'OpenDIA is up to date', enabled: false});
  assert.deepEqual(engineOffer({engineInstalled: true, engineVersion: '0.1.0'}, latest), {label: 'Update to OpenDIA 0.2.0', enabled: true});
  assert.deepEqual(engineOffer({engineInstalled: true, engineVersion: null}, null), {label: 'Install the latest OpenDIA', enabled: true});
  const ready = {connected: true, uploading: false, rawFiles: ['a.raw'], reference: 'b.fasta', previewError: ''};
  assert.match(browserRunBlocker({...ready, engineInstalled: false}), /Install OpenDIA first/);
  assert.equal(browserRunBlocker({...ready, engineInstalled: true}), null);
});

/** A small prefilled store archive (v1/<namespace>/<kind>/seg-*.odps, SHA256SUMS) and the engine.json pointer to it. */
function storeArchive(temp, {damaged = false} = {}) {
  const src = join(temp, 'store-src');
  const ns = 'a'.repeat(32);
  mkdirSync(join(src, 'v1', ns, 'rt'), {recursive: true});
  writeFileSync(join(src, 'v1', ns, 'rt', 'seg-1-host-1-1.odps'), 'segment one');
  writeFileSync(join(src, 'v1', ns, 'rt', 'seg-2-host-1-2.odps'), 'segment two');
  writeFileSync(join(src, 'v1', ns, 'NAMESPACE.json'), '{"model":"rt"}');
  writeFileSync(join(src, 'v1', ns, 'last_used'), '');
  const sum = (text) => createHash('sha256').update(text).digest('hex');
  writeFileSync(join(src, 'SHA256SUMS'), [`${sum(damaged ? 'other' : 'segment one')}  v1/${ns}/rt/seg-1-host-1-1.odps`,
    `${sum('segment two')}  v1/${ns}/rt/seg-2-host-1-2.odps`, ''].join('\n'));
  const asset = 'opendia-prediction-store-test.tar.gz';
  const archive = join(temp, asset);
  execFileSync('tar', ['-czf', archive, '-C', src, 'SHA256SUMS', 'v1']);
  const bytes = readFileSync(archive);
  const pointer = {name: 'test', release: 'prediction-store-test', asset, sha256: sum(bytes), size: bytes.length, unpackedSize: 100, namespaces: [ns]};
  const fetchImpl = async (url) => url.endsWith(`/prediction-store-test/${asset}`)
    ? new Response(bytes, {headers: {'content-length': String(bytes.length)}}) : new Response('not found', {status: 404});
  return {pointer, fetchImpl, ns};
}

test('the prediction store is added to the store directory, recorded for jobs on other nodes, and kept', {skip: !posix}, async () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-store-'));
  const {pointer, fetchImpl, ns} = storeArchive(temp);
  const engine = fakeEngine(temp, '0.3.0');
  writeFileSync(join(engine, 'engine.json'), JSON.stringify({version: '0.3.0', platform: 'linux-x64', predictionStore: pointer}));
  assert.equal(predictionStoreRoot('', {HOME: '/h'}, 'linux'), '/h/.cache/OpenDIA/predictions');
  assert.equal(predictionStoreRoot('', {HOME: '/h', XDG_CACHE_HOME: '/c'}, 'linux'), '/c/OpenDIA/predictions');
  assert.equal(predictionStoreRoot('', {HOME: '/h'}, 'darwin'), '/h/Library/Caches/OpenDIA/predictions');
  assert.equal(predictionStoreRoot('', {OPENDIA_PREDICTION_STORE: '/project/store'}, 'linux'), '/project/store');
  assert.equal(predictionStoreRoot('none', {}, 'linux'), null);
  assert.equal(predictionStoreRoot('', {OPENDIA_PREDICTION_STORE: 'none'}, 'linux'), null);

  // A store that runs already wrote to: its own segment stays, the prefilled ones are added next to it.
  const root = join(temp, 'shared', 'store');
  mkdirSync(join(root, 'v1', ns, 'rt'), {recursive: true});
  writeFileSync(join(root, 'v1', ns, 'rt', 'seg-1-host-1-1.odps'), 'written by a run');
  const phases = [];
  const result = await installPredictionStore(engine, {root, repo: 'me/opendia', fetchImpl, token: '', onProgress: (p) => phases.push(p.phase)});
  assert.deepEqual(result, {state: 'installed', root, added: 1});
  assert.equal(readFileSync(join(root, 'v1', ns, 'rt', 'seg-1-host-1-1.odps'), 'utf8'), 'written by a run');
  assert.equal(readFileSync(join(root, 'v1', ns, 'rt', 'seg-2-host-1-2.odps'), 'utf8'), 'segment two');
  assert.ok(existsSync(join(root, 'v1', ns, 'NAMESPACE.json')));
  assert.deepEqual([...new Set(phases)], ['store-downloading', 'store-unpacking']);
  assert.deepEqual(readdirSync(root).filter((name) => name.startsWith('.opendia-')), [], 'no download or unpack leftovers');
  assert.ok(predictionStoreInstalled(pointer, root));
  // Jobs get the recorded store, unless they set their own.
  const exe = join(engine, 'bin/OpenDIA');
  assert.equal(engineEnv(exe, 'linux', {}).OPENDIA_PREDICTION_STORE, root);
  assert.equal(engineEnv(exe, 'linux', {OPENDIA_PREDICTION_STORE: '/mine'}).OPENDIA_PREDICTION_STORE, undefined);
  const launcher = join(engine, 'OpenDIA');
  writeFileSync(launcher, readFileSync('engine/launcher/OpenDIA', 'utf8').replace(/^# ---- usage statistics[\s\S]*$/m, 'echo "store=$OPENDIA_PREDICTION_STORE"\n'));
  assert.equal(execFileSync('sh', [launcher], {env: {PATH: process.env.PATH, HOME: temp}}).toString().trim(), `store=${root}`);
  assert.equal(execFileSync('sh', [launcher], {env: {PATH: process.env.PATH, HOME: temp, OPENDIA_PREDICTION_STORE: '/mine'}}).toString().trim(), 'store=/mine');

  // Installed once: a new engine version or a second worker does not download it again.
  const again = await installPredictionStore(engine, {root, repo: 'me/opendia', fetchImpl: async () => { throw new Error('no download'); }, token: ''});
  assert.equal(again.state, 'present');
  assert.equal((await installPredictionStore(engine, {root: null, fetchImpl, token: ''})).state, 'skipped');
  assert.equal((await installPredictionStore(fakeEngine(join(temp, 'old')), {root, fetchImpl, token: ''})).state, 'none');
});

test('a prediction store that cannot be written or is damaged fails with what to do, and the engine still installs', {skip: !posix || process.getuid?.() === 0}, async () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-store-bad-'));
  const {pointer, fetchImpl} = storeArchive(temp);
  const engine = fakeEngine(temp, '0.3.0');
  writeFileSync(join(engine, 'engine.json'), JSON.stringify({version: '0.3.0', platform: 'linux-x64', predictionStore: pointer}));
  const locked = join(temp, 'locked');
  mkdirSync(locked);
  chmodSync(locked, 0o555);
  try {
    await assert.rejects(installPredictionStore(engine, {root: join(locked, 'store'), fetchImpl, token: ''}), (error) =>
      error instanceof PredictionStoreError && /no permission to write/.test(error.message) &&
      /--prediction-store \/path\/to\/folder/.test(error.message) && /OPENDIA_PREDICTION_STORE/.test(error.message) && /compute nodes/.test(error.message));
    const failed = await storeOf(engine, {root: join(locked, 'store'), fetchImpl, token: ''});
    assert.equal(failed.state, 'failed');
    assert.match(failed.message, /cannot be written/);
  } finally { chmodSync(locked, 0o755); }
  assert.throws(() => checkStoreFolder(join(temp, 'roomy'), 1e18), /needs .* GB free/);
  // A checksum mismatch never enters the store.
  const bad = storeArchive(join(temp, 'b'), {damaged: true});
  mkdirSync(join(temp, 'b'), {recursive: true});
  writeFileSync(join(engine, 'engine.json'), JSON.stringify({version: '0.3.0', platform: 'linux-x64', predictionStore: bad.pointer}));
  const root = join(temp, 'store');
  await assert.rejects(installPredictionStore(engine, {root, fetchImpl: bad.fetchImpl, token: ''}), /damaged/);
  assert.ok(!predictionStoreInstalled(bad.pointer, root));
});

test('store progress, success and failure read plainly, and a missing store can be installed again', () => {
  assert.match(engineInstallText({state: 'working', phase: 'store-downloading', received: 512 * 1048576, total: 1024 * 1048576}), /prediction store.*50% \(512 MB of 1024 MB\)/);
  assert.match(engineInstallText({state: 'done', version: '0.3.0', store: {state: 'installed', root: '/s'}}), /installed and ready\. Its prediction store is in \/s/);
  assert.match(engineInstallText({state: 'done', version: '0.3.0', store: {state: 'failed', message: 'No permission.'}}), /could not be installed: No permission\./);
  const latest = {version: '0.3.0', release: 'engine-v0.3.0', name: 'x', size: 1, platform: 'linux-x64'};
  assert.deepEqual(engineOffer({engineInstalled: true, engineVersion: '0.3.0', predictionStore: {available: true, installed: false}}, latest), {label: 'Install the prediction store', enabled: true});
  assert.deepEqual(engineOffer({engineInstalled: true, engineVersion: '0.3.0', predictionStore: {available: true, installed: true}}, latest), {label: 'OpenDIA is up to date', enabled: false});
});
