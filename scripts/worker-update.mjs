/**
 * `opendia-worker update` and the Update button of the app: replaces the opendia-worker binary with the one of the
 * newest app release (tag v<x.y.z>, not a pre-release). The download is checked against its SHA-256 and started once
 * (`--help`) before it replaces the old file, so a broken download never replaces a working worker.
 */
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import {accessSync, chmodSync, constants, createWriteStream, renameSync, rmSync} from 'node:fs';
import {dirname} from 'node:path';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {assetSha256, download, enginePlatform, githubApi, githubHeaders, releaseRepository} from './engine-install.mjs';

export const workerAssetName = (platform = enginePlatform()) => platform ? `opendia-worker-${platform}` : null;

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)$/;
/** Order of x.y.z versions; text that is not one sorts first. */
export function compareReleases(a, b) {
  const x = VERSION.exec(String(a ?? '')), y = VERSION.exec(String(b ?? ''));
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) - Number(y[i]);
  return 0;
}

/** The newest full app release with an opendia-worker for this platform, or null. */
export async function latestWorker({repo = releaseRepository(), platform = enginePlatform(), fetchImpl = fetch, token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN} = {}) {
  const name = workerAssetName(platform);
  if (!name) throw new Error(`No opendia-worker is built for ${process.platform} ${process.arch}.`);
  const reply = await fetchImpl(`${githubApi()}/repos/${repo}/releases?per_page=30`, {headers: githubHeaders(token)});
  if (!reply.ok) throw new Error(`Could not list the OpenDIA releases of ${repo}: HTTP ${reply.status}.`);
  let best = null;
  for (const release of await reply.json()) {
    const version = /^v(\d+\.\d+\.\d+)$/.exec(release.tag_name ?? '')?.[1];
    const asset = (release.assets || []).find(item => item.name === name);
    if (!version || release.draft || release.prerelease || !asset) continue;
    if (!best || compareReleases(version, best.version) > 0) best = {version, release, asset};
  }
  if (!best) return null;
  const {version, release, asset} = best;
  return {version, tag: release.tag_name, page: release.html_url, name, size: asset.size || 0,
    sha256: await assetSha256(release, asset, {fetchImpl, token}), asset};
}

/** Runs `file --help` and returns its first line. */
const firstLine = file => new Promise((resolveLine, reject) => {
  execFile(file, ['--help'], {timeout: 60_000, env: {...process.env, OPENDIA_NO_UPDATE_CHECK: '1'}}, (error, stdout) => {
    if (error) reject(new Error(`the downloaded program does not start on this computer (${String(error.message).split('\n')[0]})`));
    else resolveLine(String(stdout).split('\n')[0]);
  });
});

/**
 * Installs the newest opendia-worker in place of `target` when it is newer than `current`.
 * Returns {updated, version, previous}. Throws a message for the user; `target` is then unchanged.
 */
export async function updateWorker({current, target = process.execPath, check = false, fetchImpl = fetch, token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN,
  onProgress = () => {}, repo, platform, verify = firstLine} = {}) {
  onProgress({phase: 'checking'});
  const latest = await latestWorker({repo, platform, fetchImpl, token});
  if (!latest) throw new Error('No OpenDIA release has an opendia-worker for this computer yet.');
  if (compareReleases(latest.version, current) <= 0) return {updated: false, version: current, latest: latest.version};
  if (check) return {updated: false, available: true, version: current, latest: latest.version, page: latest.page};
  const manual = `Download ${latest.name} from ${latest.page} yourself.`;
  try { accessSync(dirname(target), constants.W_OK); accessSync(target, constants.W_OK); }
  catch { throw new Error(`No permission to replace ${target}. ${manual}`); }
  if (!latest.sha256) throw new Error(`The release ${latest.tag} has no checksum for ${latest.name}. ${manual}`);
  const partial = `${target}.download-${process.pid}`;
  try {
    const reply = await download(latest.asset, {fetchImpl, token});
    const hash = createHash('sha256');
    let received = 0;
    const total = Number(reply.headers?.get?.('content-length')) || latest.size;
    onProgress({phase: 'downloading', version: latest.version, received, total});
    const body = Readable.fromWeb(reply.body);
    body.on('data', chunk => { hash.update(chunk); received += chunk.length; onProgress({phase: 'downloading', version: latest.version, received, total}); });
    await pipeline(body, createWriteStream(partial, {mode: 0o755}));
    if (hash.digest('hex') !== latest.sha256.toLowerCase()) throw new Error(`The download of ${latest.name} is damaged (wrong SHA-256)`);
    chmodSync(partial, 0o755);
    onProgress({phase: 'verifying', version: latest.version});
    const line = await verify(partial);
    if (!line.startsWith(`opendia-worker ${latest.version}`)) throw new Error(`the downloaded program reports "${line.slice(0, 80)}" instead of version ${latest.version}`);
    // The running worker keeps its open file; the next start uses the new one.
    renameSync(partial, target);
  } catch (error) {
    rmSync(partial, {force: true});
    throw new Error(`opendia-worker ${latest.version} was not installed: ${String(error?.message || error).replace(/\.$/, '')}. ${manual}`);
  }
  return {updated: true, version: latest.version, previous: current};
}

/** Command line of a worker that runs again with the same port and folders (see `start` in opendia-worker-lib.mjs). */
export function runArgs(port, options = {}, resolvePath = p => p) {
  const args = ['run', '--port', String(port)];
  for (const [flag, name] of [['--data-root', 'dataRoot'], ['--output-root', 'outputRoot'], ['--engine', 'engine']]) if (options[name]) args.push(flag, resolvePath(options[name]));
  return args;
}
