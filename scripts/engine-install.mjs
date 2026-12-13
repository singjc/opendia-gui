/** Finds, downloads and installs the portable OpenDIA engine (see engine/package.sh) for the local worker. */
import {createHash} from 'node:crypto';
import {createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, statfsSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {basename, dirname, join, resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {Readable, Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';

const execFileAsync = promisify(execFile);
// The opendia-worker binary has no module URL; it sets OPENDIA_RELEASE_REPO instead.
const sourceRoot = (() => { try { return resolve(dirname(fileURLToPath(import.meta.url)), '..'); } catch { return process.cwd(); } })();

/** Release platform name of this computer, or null when no engine is built for it. */
export function enginePlatform(platform = process.platform, arch = process.arch) {
  if (platform === 'linux' && (arch === 'x64' || arch === 'arm64')) return `linux-${arch}`;
  if (platform === 'darwin' && arch === 'arm64') return 'macos-arm64';
  if (platform === 'win32' && arch === 'x64') return 'windows-x64';
  return null;
}

/** GitHub repository with the releases (engine/engine.json), overridable with OPENDIA_RELEASE_REPO. */
export function releaseRepository(env = process.env) {
  if (env.OPENDIA_RELEASE_REPO) return env.OPENDIA_RELEASE_REPO;
  try { return JSON.parse(readFileSync(join(sourceRoot, 'engine/engine.json'), 'utf8')).releaseRepository; }
  catch { return 'singjc/opendia-gui'; }
}

/** Hosted web app (GitHub Pages of the release repository), overridable with OPENDIA_WEB_APP. It may call the worker. */
export function hostedAppUrl(env = process.env) {
  if (env.OPENDIA_WEB_APP) return env.OPENDIA_WEB_APP;
  const [owner, repo] = releaseRepository(env).split('/');
  return `https://${owner.toLowerCase()}.github.io/${repo}/`;
}

/** Where downloaded engines are kept: one folder per version. */
export function defaultInstallRoot(env = process.env, platform = process.platform) {
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'OpenDIA');
  return join(env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'opendia');
}

const binaryName = (platform) => (platform === 'win32' ? 'OpenDIA.exe' : 'OpenDIA');
const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };

/**
 * The OpenDIA a user installed: on PATH, in ~/.local/bin (apps started from a desktop menu do
 * not see the shell PATH) or under OPENDIA_HOME. A launcher of a portable engine folder resolves
 * to the binary in it so `engineEnv` applies; any other OpenDIA is returned as is.
 */
export function findEngine(env = process.env, platform = process.platform) {
  const separator = platform === 'win32' ? ';' : ':';
  const dirs = (env.PATH || env.Path || '').split(separator).filter(Boolean);
  if (env.HOME) dirs.push(join(env.HOME, '.local', 'bin'));
  // The engine's install.sh links OpenDIA into OPENDIA_BIN_DIR when it is set.
  if (env.OPENDIA_BIN_DIR) dirs.push(env.OPENDIA_BIN_DIR);
  if (env.OPENDIA_HOME) dirs.push(env.OPENDIA_HOME);
  const names = platform === 'win32' ? ['OpenDIA.cmd', 'OpenDIA.exe'] : ['OpenDIA'];
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = join(dir, name);
      if (!isFile(candidate)) continue;
      const real = realpathSync(candidate);
      const inner = join(dirname(real), 'bin', binaryName(platform));
      return isFile(inner) ? inner : real;
    }
  }
  // Installed, but not on PATH (the link failed, for example on a full home quota): the newest engine in the
  // install folder.
  try {
    // From `env` only (not the real home), like the PATH search above.
    const data = platform === 'win32' ? env.LOCALAPPDATA : (env.XDG_DATA_HOME || (env.HOME && join(env.HOME, '.local', 'share')));
    if (!data) return null;
    const root = join(data, platform === 'win32' ? 'OpenDIA' : 'opendia');
    const version = (name) => (name.match(/^opendia-engine-(\d+)\.(\d+)\.(\d+)/) || []).slice(1).map(Number);
    const newer = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i]; return false; };
    let best = null;
    for (const name of readdirSync(root)) {
      const exe = join(root, name, 'bin', binaryName(platform));
      if (version(name).length === 3 && isFile(exe) && (!best || newer(version(name), version(best.name)))) best = {name, exe};
    }
    if (best) return best.exe;
  } catch { /* no install folder */ }
  return null;
}

/** Version of a portable engine (its engine.json), or null for any other OpenDIA. */
export function installedEngineVersion(executable) {
  if (!executable || basename(dirname(executable)) !== 'bin') return null;
  try { return JSON.parse(readFileSync(join(dirname(dirname(executable)), 'engine.json'), 'utf8')).version || null; }
  catch { return null; }
}

/** Environment a portable engine needs: its private .NET runtime and Thermo assemblies. */
export function engineEnv(executable, platform = process.platform, env = process.env) {
  if (!executable || basename(dirname(executable)) !== 'bin') return {};
  const root = dirname(dirname(executable));
  const extra = {};
  const dotnet = join(root, 'dotnet');
  if (existsSync(dotnet)) {
    extra.DOTNET_ROOT = dotnet;
    // Without libicu .NET stops on Linux; the Thermo reader does not need it.
    if (platform === 'linux' && env.DOTNET_SYSTEM_GLOBALIZATION_INVARIANT === undefined) extra.DOTNET_SYSTEM_GLOBALIZATION_INVARIANT = '1';
  }
  const managed = join(root, 'share', 'OpenMS', 'openms_thermo_bridge', 'managed');
  if (existsSync(managed)) extra.OPENMS_THERMO_MANAGED_DIR = managed;
  // The store that the engine was installed with, so jobs on every node use it (a set variable wins).
  if (!env.OPENDIA_PREDICTION_STORE) {
    try {
      const store = readFileSync(join(root, 'prediction-store.path'), 'utf8').trim();
      if (store) extra.OPENDIA_PREDICTION_STORE = store;
    } catch { /* no record: OpenDIA uses its default */ }
  }
  return extra;
}

/** The GitHub API; OPENDIA_GITHUB_API points it at a mirror (or a test server). */
export const githubApi = (env = process.env) => (env.OPENDIA_GITHUB_API || 'https://api.github.com').replace(/\/+$/, '');

export function githubHeaders(token, accept = 'application/vnd.github+json') {
  const headers = {Accept: accept, 'User-Agent': 'opendia-local-worker', 'X-GitHub-Api-Version': '2022-11-28'};
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/**
 * Newest published release with an engine for this platform. Returns the archive and its
 * SHA-256 (from the asset digest or a SHA256SUMS file of the release). Pre-releases are used only
 * when no full release has an engine (alpha and beta testing).
 */
export async function latestEngine({repo = releaseRepository(), platform = enginePlatform(), fetchImpl = fetch, token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN} = {}) {
  if (!platform) throw new Error(`No OpenDIA engine is built for ${process.platform} ${process.arch}.`);
  const reply = await fetchImpl(`${githubApi()}/repos/${repo}/releases?per_page=30`, {headers: githubHeaders(token)});
  if (!reply.ok) {
    const hint = reply.status === 404 ? ' (a private repository needs GITHUB_TOKEN set for the worker)' : '';
    throw new Error(`Could not list the OpenDIA releases of ${repo}: HTTP ${reply.status}${hint}.`);
  }
  const pattern = new RegExp(`^opendia-engine-(.+)-${platform}\\.(tar\\.gz|zip)$`);
  const releases = (await reply.json()).filter((release) => !release.draft);
  for (const release of [...releases.filter((r) => !r.prerelease), ...releases.filter((r) => r.prerelease)]) {
    const asset = (release.assets || []).find((item) => pattern.test(item.name));
    if (!asset) continue;
    const sha256 = await assetSha256(release, asset, {fetchImpl, token});
    return {version: asset.name.match(pattern)[1], release: release.tag_name, name: asset.name, size: asset.size,
      sha256, apiUrl: asset.url, url: asset.browser_download_url, platform};
  }
  throw new Error(`No OpenDIA release of ${repo} has an engine for ${platform} yet.`);
}

/** SHA-256 of a release asset: its digest from GitHub, else its line in a SHA256SUMS file of the release. */
export async function assetSha256(release, asset, {fetchImpl = fetch, token} = {}) {
  if (typeof asset.digest === 'string' && asset.digest.startsWith('sha256:')) return asset.digest.slice(7);
  for (const sums of (release.assets || []).filter((item) => /^SHA256SUMS/.test(item.name))) {
    const text = await (await download(sums, {fetchImpl, token})).text();
    const line = text.split('\n').find((row) => row.trim().split(/\s+/)[1]?.replace(/^\*/, '') === asset.name);
    if (line) return line.trim().split(/\s+/)[0];
  }
  return null;
}

export async function download(asset, {fetchImpl = fetch, token} = {}) {
  // Assets of a private repository download only through the API URL with a token.
  const reply = token
    ? await fetchImpl(asset.url, {headers: githubHeaders(token, 'application/octet-stream'), redirect: 'follow'})
    : await fetchImpl(asset.browser_download_url, {headers: {'User-Agent': 'opendia-local-worker'}, redirect: 'follow'});
  if (!reply.ok || !reply.body) throw new Error(`Download of ${asset.name} failed: HTTP ${reply.status}.`);
  return reply;
}

/**
 * Downloads, checks and unpacks the engine into `installRoot`, then runs its install script so
 * OpenDIA is on PATH for terminals too, and adds the prefilled prediction store that the engine names
 * (`predictionStore`: a store directory, null for none) for `instruments`. A store that cannot be installed does not undo the engine:
 * the result then has `store.state` 'failed' and `store.message` says what to do.
 */
export async function installEngine(engine, {installRoot = defaultInstallRoot(), fetchImpl = fetch, token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN, onProgress = () => {}, platform = process.platform, runInstaller = true, predictionStore = predictionStoreRoot(), instruments = storeInstruments('all')} = {}) {
  if (!engine.sha256) throw new Error('The release has no checksum for the engine; not installing it.');
  mkdirSync(installRoot, {recursive: true});
  const name = engine.name.replace(/\.(tar\.gz|zip)$/, '');
  const archive = join(installRoot, `.${engine.name}.partial`);
  const unpack = join(installRoot, `.${name}.unpacking`);
  const target = join(installRoot, name);
  rmSync(unpack, {recursive: true, force: true});
  try {
    const reply = await download({url: engine.apiUrl, browser_download_url: engine.url, name: engine.name}, {fetchImpl, token});
    const total = Number(reply.headers.get('content-length')) || engine.size || 0;
    const hash = createHash('sha256');
    let received = 0;
    const meter = new Transform({transform(chunk, _encoding, done) {
      hash.update(chunk); received += chunk.length; onProgress({phase: 'downloading', received, total}); done(null, chunk);
    }});
    await pipeline(Readable.fromWeb(reply.body), meter, createWriteStream(archive));
    if (hash.digest('hex') !== engine.sha256.toLowerCase()) throw new Error('The downloaded engine is damaged (checksum mismatch). Try again.');
    onProgress({phase: 'unpacking', received, total});
    mkdirSync(unpack);
    // tar handles .tar.gz everywhere and .zip on Windows 10 and later (Windows' own tar, not
    // a GNU tar from Git that may come first on PATH).
    const systemTar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const tar = platform === 'win32' && isFile(systemTar) ? systemTar : 'tar';
    await execFileAsync(tar, [engine.name.endsWith('.zip') ? '-xf' : '-xzf', archive, '-C', unpack], {windowsHide: true, maxBuffer: 16 * 1024 * 1024});
    const unpacked = join(unpack, name);
    const exe = join(unpacked, 'bin', binaryName(platform));
    if (!isFile(exe)) throw new Error('The engine archive does not contain OpenDIA.');
    rmSync(target, {recursive: true, force: true});
    renameSync(unpacked, target);
  } finally {
    rmSync(archive, {force: true});
    rmSync(unpack, {recursive: true, force: true});
  }
  const exe = join(target, 'bin', binaryName(platform));
  let pathMessage = '';
  if (runInstaller) {
    onProgress({phase: 'installing'});
    try {
      const {stdout} = platform === 'win32'
        ? await execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(target, 'install.ps1')], {windowsHide: true})
        : await execFileAsync('sh', [join(target, 'install.sh')]);
      pathMessage = stdout.trim();
    } catch (error) {
      // OpenDIA still works here; only the terminal command is missing.
      pathMessage = `OpenDIA works in this app, but could not be added to PATH: ${String(error.stderr || error.message).trim().slice(0, 300)}`;
    }
  }
  const store = await storeOf(target, {root: predictionStore, instruments, fetchImpl, token, onProgress});
  return {exe, folder: target, pathMessage, store};
}

/** installPredictionStore, with failures as a result: {state: 'failed', message, root}. */
export async function storeOf(folder, options) {
  try { return await installPredictionStore(folder, options); }
  catch (error) { return {state: 'failed', root: options.root, message: String(error.message || error).slice(0, 900)}; }
}

// ---- prediction store -----------------------------------------------------------------------------------------------
// OpenDIA keeps PeptDeep predictions in a store that all runs share (OpenMS src/topp/OpenDIA, PredictionStore.h):
// <root>/v1/<namespace>/<kind>/seg-*.odps, one namespace per model. Segments are immutable files; OpenDIA reads all
// segments of a kind (newest first) and merges them itself above 8. So a store is extended by adding segment files,
// and parts of a prefilled store can be added in any order, to a new store or to one that runs already wrote to.
//
// An engine names its prefilled store in engine.json ("predictionStore": release, namespaces, parts). Each part is
// one release asset with the segments that some instruments need (-fasta_library:instrument values: RT for all,
// CCS and MS2 for timsTOF, MS2 for QE...).

/** Name of the file in an engine folder that records the store directory that the engine was installed with. */
export const STORE_RECORD = 'prediction-store.path';

/** Instruments that a user can choose, as OpenDIA names them, with the data files they come from. */
export const STORE_INSTRUMENTS = {timsTOF: 'Bruker timsTOF (.d)', QE: 'Thermo Orbitrap (.raw)'};

/** Instrument names from user input: "timstof", "thermo", "qe", "all" (comma list). Throws on an unknown one. */
export function storeInstruments(text = 'all') {
  const names = {timstof: 'timsTOF', bruker: 'timsTOF', d: 'timsTOF', qe: 'QE', thermo: 'QE', raw: 'QE', orbitrap: 'QE'};
  const out = new Set();
  for (const word of String(text).toLowerCase().split(',').map((s) => s.trim()).filter(Boolean)) {
    if (word === 'all') Object.keys(STORE_INSTRUMENTS).forEach((name) => out.add(name));
    else if (names[word]) out.add(names[word]);
    else throw new Error(`Unknown instrument "${word}". Use timstof, thermo or all.`);
  }
  return [...out];
}

/** The store directory that OpenDIA uses (same rule as PredStore::root): `option`, else $OPENDIA_PREDICTION_STORE, else
 * the user cache directory. Returns null for "none" (no store). */
export function predictionStoreRoot(option = '', env = process.env, platform = process.platform) {
  const chosen = option || env.OPENDIA_PREDICTION_STORE || '';
  if (chosen === 'none') return null;
  if (chosen) return resolve(chosen);
  if (platform === 'win32') return join(env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'OpenDIA', 'predictions');
  if (platform === 'darwin') return join(env.HOME || homedir(), 'Library', 'Caches', 'OpenDIA', 'predictions');
  return join(env.XDG_CACHE_HOME || join(env.HOME || homedir(), '.cache'), 'OpenDIA', 'predictions');
}

/** The prefilled store that an engine folder names in its engine.json, or null. */
export function enginePredictionStore(folder) {
  try {
    const store = JSON.parse(readFileSync(join(folder, 'engine.json'), 'utf8')).predictionStore;
    const valid = store && typeof store.release === 'string' && Array.isArray(store.parts) && store.parts.length &&
      store.parts.every((part) => /^[a-z0-9-]+$/.test(part.id) && typeof part.asset === 'string' && /^[0-9a-f]{64}$/.test(part.sha256) &&
        Array.isArray(part.instruments) && Array.isArray(part.namespaces));
    return valid ? store : null;
  } catch { return null; }
}

/** The parts that the instruments need. */
export const partsFor = (store, instruments) =>
  store.parts.filter((part) => part.instruments.includes('all') || part.instruments.some((name) => instruments.includes(name)));

const markerOf = (part) => `.opendia-installed-${part.asset.replace(/\.(tar\.gz|tgz)$/, '')}`;

/** Whether a part is in the store `root`. Its marker counts only while its namespaces are there: the store's upkeep can
 * remove an unused namespace (above 20 GB), and its segments are then gone. Merged segments keep the marker valid. */
export function storePartInstalled(part, root) {
  return Boolean(root) && isFile(join(root, 'v1', markerOf(part))) &&
    part.namespaces.every((ns) => existsSync(join(root, 'v1', ns)));
}

/** Per part of the engine's store: id, instruments, size and whether it is installed in `root`. */
export function predictionStoreParts(store, root) {
  return store.parts.map((part) => ({id: part.id, instruments: part.instruments, size: part.size, installed: storePartInstalled(part, root)}));
}

/** An error about the store directory, with what the user can do. */
export class PredictionStoreError extends Error {}

function storeHelp(root, what) {
  return `${what} OpenDIA still works without it, but predicts every peptide in the first FASTA search. To use another folder, ` +
    'choose one that you can write to and that has 2 GB free (on a cluster: a project or scratch folder that the compute nodes ' +
    `also see, not node-local /tmp), then run: opendia-worker install-engine --prediction-store /path/to/folder ` +
    `(or set OPENDIA_PREDICTION_STORE=/path/to/folder before starting OpenDIA and install again). Current folder: ${root}`;
}

/** Throws a PredictionStoreError unless `root` can be created and written and has `needed` bytes free. */
export function checkStoreFolder(root, needed = 0) {
  const v1 = join(root, 'v1');
  const probe = join(v1, `.tmp-write-check-${process.pid}`);
  try {
    mkdirSync(v1, {recursive: true});
    writeFileSync(probe, '');
    rmSync(probe, {force: true});
  } catch (error) {
    const why = ['EACCES', 'EPERM'].includes(error.code) ? 'you have no permission to write there'
      : error.code === 'EROFS' ? 'the file system is read-only'
      : error.code === 'EDQUOT' ? 'your disk quota is full'
      : error.code === 'ENOSPC' ? 'the disk is full'
      : `${error.code || 'error'}: ${error.message}`;
    throw new PredictionStoreError(storeHelp(root, `The prediction store cannot be written to ${root} (${why}).`));
  }
  try {
    const fs = statfsSync(v1);
    const free = Number(fs.bavail) * Number(fs.bsize);
    if (needed && free < needed) {
      throw new PredictionStoreError(storeHelp(root,
        `The prediction store needs ${Math.ceil(needed / 1e8) / 10} GB free in ${root}, but there are only ${Math.floor(free / 1e8) / 10} GB.`));
    }
  } catch (error) {
    if (error instanceof PredictionStoreError) throw error;
    // statfs is not available everywhere; the copy below still reports a full disk.
  }
}

/** Every regular file below `dir`, as paths relative to it ('/'-separated). */
function filesBelow(dir, prefix = '') {
  const out = [];
  for (const entry of readdirSync(join(dir, prefix), {withFileTypes: true})) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...filesBelow(dir, rel));
    else if (entry.isFile()) out.push(rel);
  }
  return out;
}

const sha256File = (path) => new Promise((done, fail) => {
  const hash = createHash('sha256');
  createReadStream(path).on('data', (chunk) => hash.update(chunk)).on('end', () => done(hash.digest('hex'))).on('error', fail);
});

/** Downloads one part into `root`: checked archive, checked segments, each added under a temporary name and renamed
 * (as OpenDIA's own writers do), never replacing a file that is there. Returns the number of segments added. */
async function installStorePart(part, store, root, {repo, fetchImpl, token, onProgress}) {
  const archive = join(root, `.opendia-download-${process.pid}-${part.id}.tar.gz`);
  const unpack = join(root, `.opendia-unpack-${process.pid}-${part.id}`);
  let added = 0;
  try {
    const url = `https://github.com/${repo}/releases/download/${encodeURIComponent(store.release)}/${encodeURIComponent(part.asset)}`;
    let asset = {name: part.asset, browser_download_url: url, url};
    if (token) {
      // A private repository serves assets only through the API.
      const reply = await fetchImpl(`${githubApi()}/repos/${repo}/releases/tags/${encodeURIComponent(store.release)}`, {headers: githubHeaders(token)});
      const found = reply.ok ? (await reply.json()).assets?.find((item) => item.name === part.asset) : null;
      if (found) asset = found;
    }
    const reply = await download(asset, {fetchImpl, token});
    const total = Number(reply.headers.get('content-length')) || part.size || 0;
    const hash = createHash('sha256');
    let received = 0;
    const meter = new Transform({transform(chunk, _encoding, done) {
      hash.update(chunk); received += chunk.length; onProgress({phase: 'store-downloading', part: part.id, received, total}); done(null, chunk);
    }});
    try {
      await pipeline(Readable.fromWeb(reply.body), meter, createWriteStream(archive));
    } catch (error) {
      if (['ENOSPC', 'EDQUOT'].includes(error.code)) throw new PredictionStoreError(storeHelp(root, `The disk became full while downloading the prediction store (${error.code}).`));
      throw error;
    }
    if (hash.digest('hex') !== part.sha256) throw new Error(`The downloaded prediction store (${part.id}) is damaged (checksum mismatch). Try again.`);
    onProgress({phase: 'store-unpacking', part: part.id, received, total});
    mkdirSync(unpack);
    const systemTar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const tar = process.platform === 'win32' && isFile(systemTar) ? systemTar : 'tar';
    await execFileAsync(tar, ['-xzf', archive, '-C', unpack], {windowsHide: true, maxBuffer: 16 * 1024 * 1024});
    // The archive lists the checksum of each segment: a damaged segment never enters the store.
    const sums = new Map(readFileSync(join(unpack, 'SHA256SUMS'), 'utf8').split('\n').filter(Boolean)
      .map((line) => line.trim().split(/\s+/)).map(([sum, path]) => [path.replace(/^\.\//, ''), sum]));
    const files = filesBelow(unpack).filter((path) => path.startsWith('v1/'));
    for (const rel of files) {
      const parts = rel.split('/');
      if (parts.length === 4 && /^seg-.+\.odps$/.test(parts[3]) && await sha256File(join(unpack, rel)) !== sums.get(rel)) {
        throw new Error(`The prediction store segment ${rel} is damaged.`);
      }
    }
    for (const rel of files) {
      const parts = rel.split('/');
      // v1/<namespace>/NAMESPACE.json | last_used | <kind>/seg-*.odps; nothing else is the store's.
      if (!/^[0-9a-f]{32}$/.test(parts[1] ?? '')) continue;
      const segment = parts.length === 4 && /^seg-.+\.odps$/.test(parts[3]);
      if (!segment && parts.length !== 3) continue;
      const dest = join(root, ...parts);
      if (existsSync(dest)) continue;
      mkdirSync(dirname(dest), {recursive: true});
      const temporary = join(dirname(dest), `.tmp-${parts.at(-1)}`);
      renameSync(join(unpack, rel), temporary);
      renameSync(temporary, dest);
      if (segment) added += 1;
    }
    writeFileSync(join(root, 'v1', markerOf(part)), `${part.sha256}\n`);
  } finally {
    rmSync(archive, {force: true});
    rmSync(unpack, {recursive: true, force: true});
  }
  return added;
}

/**
 * Adds the parts of the engine's prefilled store that `instruments` need to the store directory `root` (default: the
 * one OpenDIA uses). Parts already there are skipped; other parts (another instrument, later) are added the same way,
 * and segments that runs wrote stay. Records the directory in the engine folder (`prediction-store.path`) so jobs on
 * other nodes use the same store.
 * Returns {state: 'none' | 'skipped' | 'present' | 'installed', root, added, parts}: `parts` are the ids now installed.
 * Throws PredictionStoreError when the folder cannot be written or is too small.
 */
export async function installPredictionStore(folder, {root = predictionStoreRoot(), instruments = storeInstruments('all'),
  repo = releaseRepository(), fetchImpl = fetch, token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN, onProgress = () => {}} = {}) {
  const store = enginePredictionStore(folder);
  if (!store) return {state: 'none', root, added: 0, parts: []};
  if (!root || !instruments.length) return {state: 'skipped', root, added: 0, parts: []};
  const record = () => { try { writeFileSync(join(folder, STORE_RECORD), `${root}\n`); } catch { /* the launcher then uses the default */ } };
  const wanted = partsFor(store, instruments);
  const missing = wanted.filter((part) => !storePartInstalled(part, root));
  const installedIds = () => store.parts.filter((part) => storePartInstalled(part, root)).map((part) => part.id);
  if (!missing.length) { record(); return {state: 'present', root, added: 0, parts: installedIds()}; }
  checkStoreFolder(root, missing.reduce((total, part) => total + (part.size || 0) + (part.unpackedSize || 0) * 1.1, 0));
  let added = 0;
  try {
    for (const [index, part] of missing.entries()) {
      added += await installStorePart(part, store, root, {repo, fetchImpl, token,
        onProgress: (progress) => onProgress({...progress, partIndex: index + 1, partCount: missing.length})});
    }
  } catch (error) {
    if (error instanceof PredictionStoreError) throw error;
    if (['EACCES', 'EPERM', 'EROFS', 'ENOSPC', 'EDQUOT'].includes(error.code)) {
      throw new PredictionStoreError(storeHelp(root, `The prediction store could not be written to ${root} (${error.code}).`));
    }
    throw error;
  } finally {
    // Parts installed before a failure stay: OpenDIA uses them, and a new install adds only the rest.
    record();
  }
  return {state: 'installed', root, added, parts: installedIds()};
}
