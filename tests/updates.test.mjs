import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cachedDaily, compareVersions, loadUpdateSettings, newestAppRelease, updateNotices} from '../src/updates.ts';

const memory = () => { const data = new Map(); return {getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, String(v)), data}; };

test('versions sort as semantic versions, pre-releases before the release', () => {
  const sorted = ['0.1.0', '0.1.0-alpha.10', '0.2.0', '0.1.0-alpha.3', '0.1.1', '0.1.0-alpha.3.1', '0.1.0-beta.1'].sort(compareVersions);
  assert.deepEqual(sorted, ['0.1.0-alpha.3', '0.1.0-alpha.3.1', '0.1.0-alpha.10', '0.1.0-beta.1', '0.1.0', '0.1.1', '0.2.0']);
  assert.equal(compareVersions('v1.2.3', '1.2.3'), 0);
  assert.ok(compareVersions('0.1.0', 'custom') > 0);
});

test('the newest app release ignores engine releases, pre-releases and drafts', () => {
  const releases = [
    {tag_name: 'engine-v0.3.0', html_url: 'e'}, {tag_name: 'v0.3.0-alpha.1', prerelease: true}, {tag_name: 'v0.4.0', draft: true},
    {tag_name: 'v0.1.0', html_url: 'u1'}, {tag_name: 'v0.2.0', html_url: 'u2'}, {tag_name: 'v0.1.0-alpha.3', prerelease: true},
  ];
  assert.deepEqual(newestAppRelease(releases), {version: '0.2.0', url: 'u2', assets: []});
  assert.deepEqual(newestAppRelease([{tag_name: 'v0.2.0', html_url: 'u', assets: [{name: 'a.dmg', browser_download_url: 'd'}, {name: 'x'}]}]).assets, [{name: 'a.dmg', url: 'd'}]);
  assert.equal(newestAppRelease([]), null);
});

test('desktop is told about a newer app; web about a newer worker and engine', () => {
  const app = {version: '0.2.0', url: 'https://example/v0.2.0'};
  const engine = {version: '0.2.0', release: 'v0.2.0'};
  const base = {appVersion: '0.1.0', app, engine, dismissed: []};
  assert.deepEqual(updateNotices({...base, isDesktop: true}).map(n => n.id), ['app:0.2.0']);
  assert.deepEqual(updateNotices({...base, isDesktop: true, appVersion: '0.2.0'}), []);
  const web = updateNotices({...base, isDesktop: false, workerVersion: '0.1.0', engineVersion: '0.1.0-alpha.3'});
  assert.deepEqual(web.map(n => [n.id, n.installed]), [['worker:0.2.0', '0.1.0'], ['engine:0.2.0', '0.1.0-alpha.3']]);
  assert.equal(web[1].url, 'https://github.com/singjc/opendia-gui/releases/tag/v0.2.0');
  // A source checkout (no worker version) and a custom engine are not compared; hidden versions stay hidden.
  assert.deepEqual(updateNotices({...base, isDesktop: false, workerVersion: null, engineVersion: 'custom'}), []);
  assert.deepEqual(updateNotices({...base, isDesktop: false, workerVersion: '0.1.0', engineVersion: '0.1.0', dismissed: ['worker:0.2.0']}).map(n => n.id), ['engine:0.2.0']);
});

test('the release check runs at most once a day and keeps the last answer when offline', async () => {
  const storage = memory();
  let calls = 0;
  const load = async () => { calls++; return {version: `0.${calls}.0`}; };
  const day = 24 * 3600 * 1000;
  assert.deepEqual(await cachedDaily('k', load, {storage, now: 0}), {version: '0.1.0'});
  assert.deepEqual(await cachedDaily('k', load, {storage, now: day - 1}), {version: '0.1.0'});
  assert.equal(calls, 1);
  assert.deepEqual(await cachedDaily('k', async () => { throw new Error('offline'); }, {storage, now: day}), {version: '0.1.0'});
  assert.deepEqual(await cachedDaily('k', load, {storage, now: day + 10}), {version: '0.1.0'}, 'a failed check also waits a day');
  assert.deepEqual(await cachedDaily('k', load, {storage, now: 2 * day + 10}), {version: '0.2.0'});
});

test('update settings default to on and survive bad storage', () => {
  const storage = memory();
  assert.deepEqual(loadUpdateSettings(storage), {enabled: true, dismissed: []});
  storage.setItem('opendia-update-settings-v1', '{"enabled":false,"dismissed":["app:0.2.0",3]}');
  assert.deepEqual(loadUpdateSettings(storage), {enabled: false, dismissed: ['app:0.2.0']});
  storage.setItem('opendia-update-settings-v1', 'not json');
  assert.deepEqual(loadUpdateSettings(storage), {enabled: true, dismissed: []});
});

test('the desktop window opens web links ("What is new", "Download") in the system browser', async () => {
  const {readFileSync} = await import('node:fs');
  const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
  assert.match(main, /if \(isTauri\(\)\) document\.addEventListener\('click'/);
  assert.match(main, /invoke\('open_web_link', \{url: link\.href\}\)/);
  const lib = readFileSync(new URL('../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.match(lib, /generate_handler!\[[^\]]*\bopen_web_link\b/);
});
