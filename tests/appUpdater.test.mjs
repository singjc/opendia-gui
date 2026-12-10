import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {updateManifest} from '../scripts/update-manifest.mjs';
import {downloadText} from '../src/appUpdate.ts';

const read = path => readFileSync(path, 'utf8');

test('latest.json names the signed update file of each platform', () => {
  const files = ['OpenDIA_0.3.1_amd64.AppImage', 'OpenDIA_0.3.1_amd64.AppImage.sig', 'OpenDIA_0.3.1_amd64.deb',
    'OpenDIA_0.3.1_aarch64.dmg', 'OpenDIA_0.3.1_aarch64.app.tar.gz', 'OpenDIA_0.3.1_aarch64.app.tar.gz.sig',
    'OpenDIA_0.3.1_x64-setup.exe', 'OpenDIA_0.3.1_x64-setup.exe.sig', 'opendia-worker-linux-x64', 'SHA256SUMS.txt'];
  const manifest = updateManifest({tag: 'v0.3.1', repo: 'singjc/opendia-gui', files, readSig: name => `sig of ${name}\n`, date: new Date('2026-12-10T00:00:00Z')});
  assert.equal(manifest.version, '0.3.1');
  assert.equal(manifest.pub_date, '2026-12-10T00:00:00.000Z');
  assert.deepEqual(Object.keys(manifest.platforms).sort(), ['darwin-aarch64', 'linux-x86_64', 'windows-x86_64']);
  assert.deepEqual(manifest.platforms['linux-x86_64'], {signature: 'sig of OpenDIA_0.3.1_amd64.AppImage.sig',
    url: 'https://github.com/singjc/opendia-gui/releases/download/v0.3.1/OpenDIA_0.3.1_amd64.AppImage'});
  assert.match(manifest.platforms['darwin-aarch64'].url, /OpenDIA_0\.3\.1_aarch64\.app\.tar\.gz$/);
  // A file without a signature is never offered.
  assert.throws(() => updateManifest({tag: 'v1.0.0', repo: 'r/r', files, readSig: () => ' '}), /Empty signature/);
  assert.throws(() => updateManifest({tag: 'v1.0.0', repo: 'r/r', files: ['a.AppImage'], readSig: () => 's'}), /No signed update file/);
});

test('the desktop app checks updates with its public key, and releases make signed update files', () => {
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  const updater = conf.plugins.updater;
  assert.match(Buffer.from(updater.pubkey, 'base64').toString(), /^untrusted comment: minisign public key/);
  assert.deepEqual(updater.endpoints, ['https://github.com/singjc/opendia-gui/releases/latest/download/latest.json']);
  // Release builds only: a local build has no private key.
  assert.equal(conf.bundle.createUpdaterArtifacts, undefined);
  assert.equal(JSON.parse(read('src-tauri/tauri.engine.conf.json')).bundle.createUpdaterArtifacts, true);
  const permissions = JSON.parse(read('src-tauri/capabilities/default.json')).permissions;
  assert.ok(permissions.includes('updater:default') && permissions.includes('process:allow-restart'));
  const lib = read('src-tauri/src/lib.rs');
  assert.match(lib, /tauri_plugin_updater::Builder::new\(\)\.build\(\)/);
  assert.match(lib, /generate_handler!\[[^\]]*\bapp_update_supported\b/);
  const workflow = read('.github/workflows/app.yml');
  assert.match(workflow, /TAURI_SIGNING_PRIVATE_KEY: \$\{\{ secrets\.TAURI_SIGNING_PRIVATE_KEY \}\}/);
  assert.ok(workflow.includes("github.event_name == 'release' && 'release' || 'unsigned-build'"));
  assert.match(workflow, /node scripts\/update-manifest\.mjs --tag "\$RELEASE_TAG"/);
  assert.match(read('src/Updates.tsx'), /Install and restart/);
});

test('the update download shows its progress', () => {
  assert.equal(downloadText(50, 200), 'Downloading the update: 25%');
  assert.equal(downloadText(250, 200), 'Downloading the update: 100%');
  assert.equal(downloadText(3_000_000, 0), 'Downloading the update: 3 MB');
});
