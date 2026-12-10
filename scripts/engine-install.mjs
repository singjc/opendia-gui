/** Finds, downloads and installs the portable OpenDIA engine (see engine/package.sh) for the local worker. */
import {createHash} from 'node:crypto';
import {createWriteStream, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync} from 'node:fs';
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
  return extra;
}

function githubHeaders(token, accept = 'application/vnd.github+json') {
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
  const reply = await fetchImpl(`https://api.github.com/repos/${repo}/releases?per_page=30`, {headers: githubHeaders(token)});
  if (!reply.ok) {
    const hint = reply.status === 404 ? ' (a private repository needs GITHUB_TOKEN set for the worker)' : '';
    throw new Error(`Could not list the OpenDIA releases of ${repo}: HTTP ${reply.status}${hint}.`);
  }
  const pattern = new RegExp(`^opendia-engine-(.+)-${platform}\\.(tar\\.gz|zip)$`);
  const releases = (await reply.json()).filter((release) => !release.draft);
  for (const release of [...releases.filter((r) => !r.prerelease), ...releases.filter((r) => r.prerelease)]) {
    const asset = (release.assets || []).find((item) => pattern.test(item.name));
    if (!asset) continue;
    let sha256 = typeof asset.digest === 'string' && asset.digest.startsWith('sha256:') ? asset.digest.slice(7) : null;
    if (!sha256) {
      for (const sums of release.assets.filter((item) => /^SHA256SUMS/.test(item.name))) {
        const text = await (await download(sums, {fetchImpl, token})).text();
        const line = text.split('\n').find((row) => row.trim().endsWith(asset.name));
        if (line) { sha256 = line.trim().split(/\s+/)[0]; break; }
      }
    }
    return {version: asset.name.match(pattern)[1], release: release.tag_name, name: asset.name, size: asset.size,
      sha256, apiUrl: asset.url, url: asset.browser_download_url, platform};
  }
  throw new Error(`No OpenDIA release of ${repo} has an engine for ${platform} yet.`);
}

async function download(asset, {fetchImpl, token}) {
  // Assets of a private repository download only through the API URL with a token.
  const reply = token
    ? await fetchImpl(asset.url, {headers: githubHeaders(token, 'application/octet-stream'), redirect: 'follow'})
    : await fetchImpl(asset.browser_download_url, {headers: {'User-Agent': 'opendia-local-worker'}, redirect: 'follow'});
  if (!reply.ok || !reply.body) throw new Error(`Download of ${asset.name} failed: HTTP ${reply.status}.`);
  return reply;
}

/**
 * Downloads, checks and unpacks the engine into `installRoot`, then runs its install script so
 * OpenDIA is on PATH for terminals too. Returns the OpenDIA binary.
 */
export async function installEngine(engine, {installRoot = defaultInstallRoot(), fetchImpl = fetch, token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN, onProgress = () => {}, platform = process.platform, runInstaller = true} = {}) {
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
  return {exe, folder: target, pathMessage};
}
