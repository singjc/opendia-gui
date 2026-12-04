#!/usr/bin/env node
// One version for the app (package.json, package-lock.json, Tauri, Cargo) and one for the engine
// (engine/engine.json). See RELEASING.md.
//
//   node scripts/version.mjs                         show both versions
//   node scripts/version.mjs app 0.2.0               set the app version everywhere
//   node scripts/version.mjs engine 0.2.0 [--openms-ref <commit>]
//   node scripts/version.mjs check <tag>             v<app version> or engine-v<engine version>
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = (path) => join(root, path);
const read = (path) => readFileSync(file(path), 'utf8');
const readJson = (path) => JSON.parse(read(path));
const writeJson = (path, value) => writeFileSync(file(path), `${JSON.stringify(value, null, 2)}\n`);
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

export function appVersions() {
  const cargo = read('src-tauri/Cargo.toml').match(/^\[package\][^[]*?^version\s*=\s*"([^"]+)"/m);
  return {
    'package.json': readJson('package.json').version,
    'package-lock.json': readJson('package-lock.json').version,
    'src-tauri/tauri.conf.json': readJson('src-tauri/tauri.conf.json').version,
    'src-tauri/Cargo.toml': cargo?.[1],
  };
}

export const engineVersion = () => readJson('engine/engine.json').version;

function setApp(version) {
  for (const path of ['package.json', 'src-tauri/tauri.conf.json']) {
    const json = readJson(path);
    json.version = version;
    writeJson(path, json);
  }
  const lock = readJson('package-lock.json');
  lock.version = version;
  if (lock.packages?.['']) lock.packages[''].version = version;
  writeJson('package-lock.json', lock);
  const cargo = read('src-tauri/Cargo.toml').replace(
    /^(\[package\][^[]*?^version\s*=\s*")[^"]+(")/m, `$1${version}$2`);
  writeFileSync(file('src-tauri/Cargo.toml'), cargo);
  const cargoLock = read('src-tauri/Cargo.lock').replace(
    /(\[\[package\]\]\nname = "opendia-gui"\nversion = ")[^"]+(")/, `$1${version}$2`);
  writeFileSync(file('src-tauri/Cargo.lock'), cargoLock);
}

function setEngine(version, openmsRef) {
  const json = readJson('engine/engine.json');
  json.version = version;
  if (openmsRef) json.openmsRef = openmsRef;
  writeJson('engine/engine.json', json);
}

/** Error text when a release tag does not match the checked-in versions, else null. */
export function checkTag(tag) {
  if (tag.startsWith('engine-v')) {
    const want = engineVersion();
    return tag === `engine-v${want}` ? null : `Tag ${tag} does not match engine/engine.json version ${want}`;
  }
  if (!tag.startsWith('v')) return `Release tags are v<app version> or engine-v<engine version>, not ${tag}`;
  const wrong = Object.entries(appVersions()).filter(([, version]) => `v${version}` !== tag);
  return wrong.length ? `Tag ${tag} does not match ${wrong.map(([path, version]) => `${path} (${version})`).join(', ')}` : null;
}

function main([command, value, ...rest]) {
  if (!command) {
    console.log(`app ${JSON.stringify(appVersions())}\nengine ${engineVersion()}`);
    return 0;
  }
  if (command === 'check') {
    const problem = checkTag(value ?? '');
    if (problem) { console.error(problem); return 1; }
    console.log(`${value} matches the checked-in version`);
    return 0;
  }
  if ((command === 'app' || command === 'engine') && SEMVER.test(value ?? '')) {
    if (command === 'app') setApp(value);
    else setEngine(value, rest[0] === '--openms-ref' ? rest[1] : undefined);
    console.log(`${command} version set to ${value}`);
    return 0;
  }
  console.error('Usage: node scripts/version.mjs [app <x.y.z> | engine <x.y.z> [--openms-ref <commit>] | check <tag>]');
  return 2;
}

// Run only as `node scripts/version.mjs`, not when bundled into a test.
if (process.argv[1]?.endsWith('version.mjs') && process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
