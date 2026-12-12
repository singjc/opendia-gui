#!/usr/bin/env node
// Packs a prefilled OpenDIA prediction store (a directory with v1/, SHA256SUMS and README.md) into the release asset
// that the engine installers download, and points engine/engine.json at it. See RELEASING.md#prediction-store.
//
//   node scripts/prediction-store.mjs pack <store dir> --name human-2026_04 [--out dist-store]
//
// Then: gh release create prediction-store-<name> dist-store/opendia-prediction-store-<name>.tar.gz \
//         --title "OpenDIA prediction store <name>" --notes-file <store dir>/README.md --latest=false
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createReadStream, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [command, dir, ...rest] = process.argv.slice(2);
const option = (name, fallback) => { const at = rest.indexOf(name); return at >= 0 ? rest[at + 1] : fallback; };
if (command !== 'pack' || !dir || !option('--name')) {
  console.error('Usage: node scripts/prediction-store.mjs pack <store dir> --name <name> [--out dist-store]');
  process.exit(2);
}
const store = resolve(dir), name = option('--name'), out = resolve(option('--out', join(root, 'dist-store')));
if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) throw new Error('The name may have lower-case letters, digits, ".", "_" and "-".');

// Every segment matches SHA256SUMS: a damaged store is never published.
const sha = (file) => new Promise((done, fail) => {
  const hash = createHash('sha256');
  createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('end', () => done(hash.digest('hex'))).on('error', fail);
});
const sums = readFileSync(join(store, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean).map((line) => line.trim().split(/\s+/));
for (const [sum, path] of sums) {
  if (await sha(join(store, path)) !== sum) throw new Error(`${path} does not match SHA256SUMS.`);
}
const namespaces = readdirSync(join(store, 'v1')).filter((entry) => /^[0-9a-f]{32}$/.test(entry)).sort();
const files = (path) => statSync(path).isDirectory() ? readdirSync(path).flatMap((entry) => files(join(path, entry))) : [path];
const unpackedSize = files(join(store, 'v1')).reduce((total, file) => total + statSync(file).size, 0);

const asset = `opendia-prediction-store-${name}.tar.gz`;
mkdirSync(out, {recursive: true});
// gzip, not zstd: Windows' tar reads it, and the MS2 segments are zstd inside (zstd -19 gains 0.3 %).
execFileSync('tar', ['-czf', join(out, asset), '--sort=name', '--owner=0', '--group=0', '--numeric-owner', '-C', store,
  'README.md', 'SHA256SUMS', 'v1'], {stdio: 'inherit'});
const archive = join(out, asset);
const pointer = {name, release: `prediction-store-${name}`, asset, sha256: await sha(archive), size: statSync(archive).size,
  unpackedSize, namespaces};
const pin = JSON.parse(readFileSync(join(root, 'engine/engine.json'), 'utf8'));
writeFileSync(join(root, 'engine/engine.json'), `${JSON.stringify({...pin, predictionStore: pointer}, null, 2)}\n`);
console.log(`${archive}\n${JSON.stringify(pointer, null, 2)}\nengine/engine.json now names this store.`);
