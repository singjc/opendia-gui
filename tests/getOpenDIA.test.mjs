import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {arch, hostname, platform, tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {desktopDownload, detectOs, installCommand} from '../src/getOpenDIA.ts';
import {browserCommand, main, openInBrowser, parseArgs, writeState} from '../scripts/opendia-worker-lib.mjs';
import {findEngine} from '../scripts/engine-install.mjs';

test('the install panel knows the system of the browser', () => {
  const ua = userAgent => detectOs({userAgent, platform: ''});
  assert.equal(ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15'), 'macos');
  assert.equal(ua('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'), 'windows');
  assert.equal(ua('Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 Firefox/133.0'), 'linux');
  assert.equal(ua('Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile Safari/537.36'), 'other');
  assert.equal(ua('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), 'other');
  assert.equal(detectOs({userAgent: '', platform: '', userAgentData: {platform: 'macOS', mobile: false}}), 'macos');
});

test('the install command uses the script next to the page', () => {
  assert.equal(installCommand('https://singjc.github.io/opendia-gui/#worker=1'), 'curl -fsSL https://singjc.github.io/opendia-gui/install.sh | sh');
  assert.equal(installCommand('http://127.0.0.1:4173/index.html?x=1'), 'curl -fsSL http://127.0.0.1:4173/install.sh | sh');
});

test('the install panel offers the desktop app file for the system', () => {
  const asset = name => ({name, url: `https://example.org/${name}`});
  const release = {version: '0.2.0', tag: 'v0.2.0', url: '', assets: ['OpenDIA_0.2.0_x64-setup.exe', 'OpenDIA_0.2.0_aarch64.dmg', 'OpenDIA_0.2.0_amd64.AppImage', 'OpenDIA_0.2.0_amd64.deb'].map(asset)};
  assert.equal(desktopDownload(release, 'windows')?.name, 'OpenDIA_0.2.0_x64-setup.exe');
  assert.equal(desktopDownload(release, 'macos')?.name, 'OpenDIA_0.2.0_aarch64.dmg');
  assert.equal(desktopDownload(release, 'linux')?.name, 'OpenDIA_0.2.0_amd64.AppImage');
  assert.equal(desktopDownload(release, 'other'), null);
  assert.equal(desktopDownload(null, 'linux'), null);
});

test('opendia-worker --open opens the link only in a desktop session', () => {
  assert.equal(parseArgs(['start', '--open', '--port', '9000']).options.open, true);
  assert.deepEqual(browserCommand('linux', {DISPLAY: ':0'}), ['xdg-open']);
  assert.deepEqual(browserCommand('darwin', {}), ['open']);
  assert.equal(browserCommand('linux', {}), null);
  assert.equal(browserCommand('darwin', {SSH_CONNECTION: '1 2 3 4'}), null);
  assert.equal(browserCommand('linux', {DISPLAY: ':0', SLURM_JOB_ID: '7'}), null);
  const calls = [];
  const run = (command, args) => { calls.push([command, ...args]); return {unref() {}, on() {}}; };
  assert.equal(openInBrowser({port: 8770, key: 'k'.repeat(48)}, {env: {}, platform: 'darwin', run}), true);
  assert.deepEqual(calls, [['open', `http://127.0.0.1:8770/?key=${'k'.repeat(48)}`]]);
  assert.equal(openInBrowser({port: 8770, key: 'k'}, {env: {}, platform: 'linux', run}), false);
});

test('opendia-worker status --open shows the local link and opens it', async () => {
  const home = mkdtempSync(join(tmpdir(), 'opendia-open-test-'));
  try {
    const key = 'a'.repeat(48);
    writeState(home, {pid: process.pid, host: hostname(), port: 8790, key, version: 'test', startedAt: Date.now(), log: ''});
    const lines = [], opened = [];
    const code = await main(['status', '--open'], {env: {OPENDIA_WORKER_HOME: home, DISPLAY: ':0'}, out: line => lines.push(line), err: line => lines.push(line), open: state => { opened.push(state.port); return true; }});
    assert.equal(code, 0);
    assert.deepEqual(opened, [8790]);
    const text = lines.join('\n');
    if (platform() !== 'win32') {
      assert.match(text, /running on this computer, port 8790/);
      assert.match(text, new RegExp(`#worker=8790&key=${key}`));
      assert.doesNotMatch(text, /ssh -N/);
    }
    assert.match(text, /opens in your web browser now/);
  } finally { rmSync(home, {recursive: true, force: true}); }
});

// public/install.sh with a release folder on disk (file:// URLs) and a fake opendia-worker that records its commands.
test('install.sh checks the download, installs opendia-worker and starts it', {skip: platform() !== 'linux' || arch() !== 'x64'}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'opendia-install-test-'));
  try {
    const release = join(dir, 'release'), bin = join(dir, 'bin'), log = join(dir, 'calls.txt');
    mkdirSync(release);
    const worker = `#!/bin/sh\ncase "$1" in --help) echo "  --open  Open OpenDIA" ;; *) echo "$*" >> "${log}" ;; esac\n`;
    writeFileSync(join(release, 'opendia-worker-linux-x64'), worker);
    const sum = createHash('sha256').update(worker).digest('hex');
    const sums = text => writeFileSync(join(release, 'SHA256SUMS.txt'), text);
    const install = (extra = {}) => spawnSync('sh', ['public/install.sh'], {encoding: 'utf8', env: {...process.env, OPENDIA_RELEASE_BASE: pathToFileURL(release).href, OPENDIA_BIN_DIR: bin, PATH: process.env.PATH, ...extra}});

    sums(`${'0'.repeat(64)}  opendia-worker-linux-x64\n`);
    let result = install();
    assert.equal(result.status, 1);
    assert.match(result.stderr, /SHA-256 does not match/);

    sums(`${sum}  opendia-worker-linux-x64\n${'1'.repeat(64)}  opendia-worker-macos-arm64\n`);
    result = install({OPENDIA_PORT: '8799'});
    assert.equal(result.status, 0, result.stderr);
    assert.equal(readFileSync(join(bin, 'opendia-worker'), 'utf8'), worker);
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), ['install-engine', 'start --open --port 8799']);
    assert.match(result.stdout, /is not on your PATH/);
    // The engine's install.sh puts OpenDIA in the same OPENDIA_BIN_DIR; the worker must find it there.
    writeFileSync(join(bin, 'OpenDIA'), '#!/bin/sh\n', {mode: 0o755});
    assert.equal(findEngine({PATH: '/nowhere', OPENDIA_BIN_DIR: bin}, 'linux'), join(bin, 'OpenDIA'));
  } finally { rmSync(dir, {recursive: true, force: true}); }
});

test('Connect this page: OpenDIA opens the web app link with its key, and never sends the key', async () => {
  const {createLocalWorker} = await import('../scripts/web-analysis-server.mjs');
  const temp = mkdtempSync(join(tmpdir(), 'opendia-pair-test-'));
  const dist = join(temp, 'dist');
  mkdirSync(dist); writeFileSync(join(dist, 'index.html'), '<html>OpenDIA test</html>');
  const key = 'e'.repeat(48), app = 'https://singjc.github.io', opened = [];
  const workers = [];
  try {
    const make = openLink => createLocalWorker({dataRoot: temp, outputRoot: join(temp, 'out'), distRoot: dist, port: 0, sessionToken: key, requireKey: true,
      findInstalledEngine: () => null, appUrl: `${app}/opendia-gui/`, openLink});
    const worker = await make(url => { opened.push(url); return true; });
    workers.push(worker);
    const port = new URL(worker.url).port;
    const health = await (await fetch(`${worker.url}/api/local/health`, {headers: {Origin: app}})).json();
    assert.equal(health.pair, true);
    const pair = () => fetch(`${worker.url}/api/local/pair`, {method: 'POST', headers: {Origin: app, 'Sec-Fetch-Site': 'cross-site'}});
    const reply = await pair();
    assert.equal(reply.status, 202);
    const text = await reply.text();
    assert.doesNotMatch(text, new RegExp(key));
    assert.deepEqual(opened, [`${app}/opendia-gui/#worker=${port}&key=${key}`]);
    assert.equal((await pair()).status, 429, 'at most one tab every few seconds');
    assert.equal((await fetch(`${worker.url}/api/local/pair`, {method: 'POST', headers: {Origin: 'https://evil.example', 'Sec-Fetch-Site': 'cross-site'}})).status, 403);
    assert.equal((await fetch(`${worker.url}/api/local/pair`, {method: 'POST'})).status, 404, 'only the web app asks');
    assert.equal(opened.length, 1);
    // Without a desktop (SSH session, batch job) there is no pairing.
    const headless = await make(null);
    workers.push(headless);
    assert.equal((await (await fetch(`${headless.url}/api/local/health`)).json()).pair, undefined);
    assert.equal((await fetch(`${headless.url}/api/local/pair`, {method: 'POST', headers: {Origin: app, 'Sec-Fetch-Site': 'cross-site'}})).status, 404);
  } finally {
    for (const worker of workers) await worker.close();
    rmSync(temp, {recursive: true, force: true});
  }
});

test('the connect dialog also takes the web app link', async () => {
  const {parseWorkerAddress} = await import('../src/remoteWorker.ts');
  const key = 'f'.repeat(48);
  assert.deepEqual(parseWorkerAddress(`https://singjc.github.io/opendia-gui/#worker=8766&key=${key}`), {url: `http://127.0.0.1:8766/?key=${key}`, port: 8766, hasKey: true});
  assert.ok('error' in parseWorkerAddress('https://singjc.github.io/opendia-gui/#worker=8766&key=short'));
});
