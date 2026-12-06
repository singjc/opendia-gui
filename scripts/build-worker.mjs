/**
 * Builds opendia-worker as one executable (a Node single executable application): the worker code, the built app
 * (dist/), the format registry, the Bruker helper and, when given, the opendia-science helper. Run `npm run build`
 * first. Usage: node scripts/build-worker.mjs [--out build/worker] [--dist dist] [--science path/to/opendia-science]
 */
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {enginePlatform} from './engine-install.mjs';
import {hashFiles} from './opendia-worker-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : fallback; };
const out = resolve(option('--out', join(root, 'build', 'worker')));
const dist = resolve(option('--dist', join(root, 'dist')));
const defaultScience = join(root, 'src-tauri', 'target', 'release', process.platform === 'win32' ? 'opendia-science.exe' : 'opendia-science');
const science = option('--science', existsSync(defaultScience) ? defaultScience : '');
const platform = enginePlatform() || `${process.platform}-${process.arch}`;
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const releaseRepository = JSON.parse(readFileSync(join(root, 'engine', 'engine.json'), 'utf8')).releaseRepository;

if (!existsSync(join(dist, 'index.html'))) throw new Error(`${dist} has no index.html. Run "npm run build" first.`);
// An old helper answers "Unknown science operation" for newer views (calibration, scores, traces): refuse it.
if (science) {
  const newest = dir => readdirSync(dir).reduce((latest, entry) => {
    const path = join(dir, entry);
    return Math.max(latest, statSync(path).isDirectory() ? newest(path) : entry.endsWith('.rs') ? statSync(path).mtimeMs : 0);
  }, 0);
  if (statSync(science).mtimeMs < newest(join(root, 'src-tauri', 'src')))
    throw new Error(`${science} is older than the Rust source in src-tauri/src. Rebuild it, or leave it out with --science ''.`);
}
rmSync(out, {recursive: true, force: true});
mkdirSync(out, {recursive: true});

const bundle = join(out, 'opendia-worker.cjs');
await build({
  entryPoints: [join(root, 'scripts', 'opendia-worker.mjs')],
  outfile: bundle, bundle: true, platform: 'node', format: 'cjs', target: 'node22',
  define: {__OPENDIA_VERSION__: JSON.stringify(version), __OPENDIA_RELEASE_REPO__: JSON.stringify(releaseRepository)},
  logOverride: {'empty-import-meta': 'silent'}, logLevel: 'warning',
});

// Files that the worker reads from its app folder (see appFiles in opendia-worker-lib.mjs).
const files = [];
const add = (name, path, executable = false) => files.push({name, path, executable});
const walk = dir => { for (const entry of readdirSync(dir)) { const path = join(dir, entry); if (statSync(path).isDirectory()) walk(path); else add(`dist/${relative(dist, path).split('\\').join('/')}`, path); } };
walk(dist);
add('resources/formats.json', join(root, 'resources', 'formats.json'));
add('scripts/stage-bruker-zip.py', join(root, 'scripts', 'stage-bruker-zip.py'));
if (science) add('bin/opendia-science', resolve(science), true);
const hash = hashFiles(files.map(({name, path}) => ({name, data: readFileSync(path)})));
const manifest = join(out, 'manifest.json');
writeFileSync(manifest, JSON.stringify({version, hash, files: files.map(({name, executable}) => ({name, executable}))}));

const blob = join(out, 'opendia-worker.blob');
const config = join(out, 'sea-config.json');
writeFileSync(config, JSON.stringify({
  main: bundle, output: blob, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false,
  assets: {'manifest.json': manifest, ...Object.fromEntries(files.map(({name, path}) => [name, path]))},
}, null, 2));
execFileSync(process.execPath, ['--experimental-sea-config', config], {stdio: 'inherit'});

const binary = join(out, `opendia-worker-${platform}${process.platform === 'win32' ? '.exe' : ''}`);
copyFileSync(process.execPath, binary);
chmodSync(binary, 0o755);
if (process.platform === 'darwin') execFileSync('codesign', ['--remove-signature', binary], {stdio: 'inherit'});
execFileSync(process.execPath, [
  join(root, 'node_modules', 'postject', 'dist', 'cli.js'), binary, 'NODE_SEA_BLOB', blob,
  '--sentinel-fuse', 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
  ...(process.platform === 'darwin' ? ['--macho-segment-name', 'NODE_SEA'] : []),
], {stdio: 'inherit'});
if (process.platform === 'darwin') execFileSync('codesign', ['--sign', '-', binary], {stdio: 'inherit'});
for (const name of [bundle, blob, config, manifest]) rmSync(name, {force: true});
console.log(`Built ${relative(root, binary)} (${Math.round(statSync(binary).size / 1e6)} MB, Node ${process.version}, ${files.length} app files${science ? ', with opendia-science' : ''}).`);
