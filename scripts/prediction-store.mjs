#!/usr/bin/env node
// Packs a prefilled OpenDIA prediction store (a directory with v1/, SHA256SUMS and README.md) into release assets that
// the engine installers download, one per part, and points engine/engine.json at them. See RELEASING.md#prediction-store.
//
//   node scripts/prediction-store.mjs pack <store dir> --name human-2026_04 \
//     --part rt:all='0c5023427eb6422a3ab8575d230a595e/**' \
//     --part ccs:timsTOF='3fe62fb5143496fcd287080af2523266/**' \
//     --part ms2-timstof:timsTOF='28fd3b3961145180dea2e5d35b27b3ab/ms2/*cn-084*' \
//     --part ms2-qe:QE='28fd3b3961145180dea2e5d35b27b3ab/ms2/*cn-074*' [--out dist-store]
//
// A part is <id>:<instruments>=<patterns>: the instruments that need it (comma list of OpenDIA's
// -fasta_library:instrument values, or "all") and globs of its segment files below v1/. Every segment must be in
// exactly one part. A part also carries NAMESPACE.json and last_used of its namespaces.
// Then: gh release create prediction-store-<name> dist-store/*.tar.gz --title "OpenDIA prediction store <name>" \
//         --notes-file <store dir>/README.md --latest=false
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, createReadStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const [command, dir, ...rest] = process.argv.slice(2);
const option = (name, fallback) => { const at = rest.indexOf(name); return at >= 0 ? rest[at + 1] : fallback; };
const partArgs = rest.flatMap((arg, i) => arg === '--part' ? [rest[i + 1]] : []);
if (command !== 'pack' || !dir || !option('--name') || !partArgs.length) {
  console.error('Usage: node scripts/prediction-store.mjs pack <store dir> --name <name> --part <id>:<instruments>=<glob>[,<glob>]... [--out dist-store]');
  process.exit(2);
}
const store = resolve(dir), name = option('--name'), out = resolve(option('--out', join(root, 'dist-store')));
if (!/^[a-z0-9][a-z0-9._-]*$/.test(name)) throw new Error('The name may have lower-case letters, digits, ".", "_" and "-".');

const sha = (file) => new Promise((done, fail) => {
  const hash = createHash('sha256');
  createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('end', () => done(hash.digest('hex'))).on('error', fail);
});
// Every segment matches SHA256SUMS: a damaged store is never published.
const sums = new Map(readFileSync(join(store, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean)
  .map((line) => line.trim().split(/\s+/)).map(([sum, path]) => [path.replace(/^\.\//, ''), sum]));
for (const [path, sum] of sums) if (await sha(join(store, path)) !== sum) throw new Error(`${path} does not match SHA256SUMS.`);
const files = (path) => statSync(path).isDirectory() ? readdirSync(path).flatMap((entry) => files(join(path, entry))) : [path];
const segments = files(join(store, 'v1')).map((path) => path.slice(store.length + 1).replaceAll('\\', '/'))
  .filter((path) => /^v1\/[0-9a-f]{32}\/[a-z0-9]+\/seg-[^/]+\.odps$/.test(path));
for (const path of segments) if (!sums.has(path)) throw new Error(`${path} is not in SHA256SUMS.`);
const namespaces = readdirSync(join(store, 'v1')).filter((entry) => /^[0-9a-f]{32}$/.test(entry)).sort();

// '*' matches within a path part, '**' across parts.
const glob = (pattern) => new RegExp(`^v1/${pattern.split('**').map((piece) =>
  piece.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*')}$`);
const parts = partArgs.map((arg) => {
  const match = arg.match(/^([a-z0-9-]+):([A-Za-z0-9,]+)=(.+)$/);
  if (!match) throw new Error(`--part ${arg}: write <id>:<instruments>=<glob>[,<glob>].`);
  const [, id, instruments, patterns] = match;
  const tests = patterns.split(',').map(glob);
  return {id, instruments: instruments.split(','), segments: segments.filter((path) => tests.some((test) => test.test(path)))};
});
for (const path of segments) {
  const owners = parts.filter((part) => part.segments.includes(path)).map((part) => part.id);
  if (owners.length !== 1) throw new Error(`${path} is in ${owners.length ? owners.join(' and ') : 'no part'}; it must be in exactly one.`);
}

mkdirSync(out, {recursive: true});
const pointer = {name, release: `prediction-store-${name}`, namespaces, parts: []};
for (const part of parts) {
  if (!part.segments.length) throw new Error(`Part ${part.id} has no segments.`);
  // A staging copy holds exactly this part: its segments, the metadata of their namespaces and their checksums.
  const stage = mkdtempSync(join(tmpdir(), `opendia-store-${part.id}-`));
  try {
    const own = new Set(part.segments.map((path) => path.split('/')[1]));
    const members = [...part.segments, ...[...own].flatMap((ns) => ['NAMESPACE.json', 'last_used']
      .map((file) => `v1/${ns}/${file}`).filter((path) => { try { return statSync(join(store, path)).isFile(); } catch { return false; } }))];
    for (const path of members) { mkdirSync(dirname(join(stage, path)), {recursive: true}); copyFileSync(join(store, path), join(stage, path)); }
    writeFileSync(join(stage, 'SHA256SUMS'), part.segments.map((path) => `${sums.get(path)}  ${path}\n`).join(''));
    copyFileSync(join(store, 'README.md'), join(stage, 'README.md'));
    const asset = `opendia-prediction-store-${name}-${part.id}.tar.gz`;
    // gzip, not zstd: Windows' tar reads it, and the MS2 segments are zstd inside (zstd -19 gains 0.3 %).
    execFileSync('tar', ['-czf', join(out, asset), '--sort=name', '--owner=0', '--group=0', '--numeric-owner', '-C', stage,
      'README.md', 'SHA256SUMS', 'v1'], {stdio: 'inherit'});
    pointer.parts.push({id: part.id, instruments: part.instruments, asset, sha256: await sha(join(out, asset)),
      size: statSync(join(out, asset)).size, unpackedSize: part.segments.reduce((total, path) => total + statSync(join(store, path)).size, 0),
      namespaces: [...own].sort()});
  } finally { rmSync(stage, {recursive: true, force: true}); }
}
const pin = JSON.parse(readFileSync(join(root, 'engine/engine.json'), 'utf8'));
writeFileSync(join(root, 'engine/engine.json'), `${JSON.stringify({...pin, predictionStore: pointer}, null, 2)}\n`);
console.log(`${JSON.stringify(pointer, null, 2)}\nengine/engine.json now names this store.`);
