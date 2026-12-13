/**
 * opendia-worker: runs the OpenDIA web version on this computer (a workstation or a cluster node), for use from
 * another computer through an SSH tunnel. `start` runs it in the background; `run` keeps it in the foreground.
 * The released binary embeds the app files (see build-worker.mjs); from a checkout they come from the repository.
 */
import {spawn} from 'node:child_process';
import {randomBytes, createHash} from 'node:crypto';
import {closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, chmodSync} from 'node:fs';
import {createServer} from 'node:net';
import {homedir, hostname, userInfo} from 'node:os';
import {dirname, join, resolve} from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

export const DEFAULT_PORT = 8765;
const KEY = /^[0-9a-f]{48}$/;

/* global __OPENDIA_VERSION__, __OPENDIA_RELEASE_REPO__ */
export const WORKER_VERSION = typeof __OPENDIA_VERSION__ === 'string' ? __OPENDIA_VERSION__ : 'checkout';

export const USAGE = `opendia-worker ${WORKER_VERSION}: run OpenDIA on this computer and use it from your own computer.

Usage:
  opendia-worker start [options]    Start OpenDIA in the background and show how to connect
  opendia-worker run [options]      The same, but stay in the foreground (stop with Ctrl+C)
  opendia-worker status             Show the running OpenDIA and its link again
  opendia-worker stop [--port N]    Stop OpenDIA (running analyses stop too)
  opendia-worker update [--check]   Install the newest opendia-worker in place of this one and restart the running
                                    OpenDIA with it (--check: only tell whether there is a newer one)
  opendia-worker install-engine     Download and install the newest OpenDIA engine and its prediction store
                                    (needs internet; on a cluster, run it on a login node)

Options:
  --port N           Port on this computer (default: the first free port from ${DEFAULT_PORT})
  --data-root DIR    Where the file browser opens (default: your home folder)
  --output-root DIR  Default results folder (default: ~/OpenDIA-results)
  --engine FILE      Use this OpenDIA engine (default: the installed one)
  --open             Open OpenDIA in the web browser of this computer (start, run and status)
  --prediction-store DIR  install-engine: put the prediction store (stored PeptDeep predictions; grows with use,
                     at most 20 GB) in DIR instead of $OPENDIA_PREDICTION_STORE or ~/.cache/OpenDIA/predictions
  --instruments LIST install-engine: the prediction store for these instruments: timstof (Bruker .d, about
                     0.6 GB), thermo (Thermo .raw, about 0.5 GB) or all (default, about 1 GB). Run it again
                     with another instrument to add that one to the same store.
  --no-prediction-store   install-engine: do not download the prediction store
`;

/** Command and options from the command line. Throws a message for the user on a mistake. */
export function parseArgs(argv) {
  const names = {'--port': 'port', '--data-root': 'dataRoot', '--output-root': 'outputRoot', '--engine': 'engine', '--prediction-store': 'predictionStore', '--instruments': 'instruments'};
  const commands = new Set(['start', 'run', 'status', 'stop', 'update', 'install-engine', 'help']);
  let command = 'start';
  const options = {};
  const args = [...argv];
  if (args[0] === '--help' || args[0] === '-h') return {command: 'help', options};
  if (args[0] && !args[0].startsWith('-')) {
    command = args.shift();
    if (!commands.has(command)) throw new Error(`Unknown command "${command}".`);
  }
  while (args.length) {
    const name = args.shift();
    if (name === '--help' || name === '-h') return {command: 'help', options};
    if (name === '--open') { options.open = true; continue; }
    if (name === '--check') { options.check = true; continue; }
    if (name === '--no-prediction-store') { options.predictionStore = 'none'; continue; }
    if (!names[name]) throw new Error(`Unknown option "${name}".`);
    const value = args.shift();
    if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value.`);
    options[names[name]] = value;
  }
  if (options.port !== undefined) {
    const port = Number(options.port);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('--port must be a number from 1024 to 65535.');
    options.port = port;
  }
  return {command, options};
}

/** The batch job that runs this process, if any. On a compute node the tunnel goes through the login node. */
export function schedulerJob(env = process.env) {
  if (env.SLURM_JOB_ID) return {scheduler: 'Slurm', id: env.SLURM_JOB_ID};
  if (env.PBS_JOBID) return {scheduler: 'PBS', id: env.PBS_JOBID};
  if (env.LSB_JOBID) return {scheduler: 'LSF', id: env.LSB_JOBID};
  if (env.JOB_ID && env.SGE_ROOT) return {scheduler: 'SGE', id: env.JOB_ID};
  return null;
}

/** What the user does on their own computer to reach this worker. */
export function connectInstructions({port, key, host, user, job = null, localPort = DEFAULT_PORT, logFile = '', appUrl = ''}) {
  const forward = `-L ${localPort}:127.0.0.1:${port}`;
  const lines = [
    `OpenDIA is running on ${host}, port ${port}.${logFile ? ` Log: ${logFile}` : ''}`,
    '',
    'To use it from your own computer:',
    '  1. Open a terminal on your computer and run this command. Keep it open while you work:',
  ];
  if (job) {
    lines.push(`       ssh -N ${forward} -J ${user}@<login address> ${user}@${host}`,
      `     This computer is a compute node (${job.scheduler} job ${job.id}). Replace <login address> with the`,
      '     address that you use to log in to the cluster. OpenDIA stops when the job ends.');
  } else {
    lines.push(`       ssh -N ${forward} ${user}@${host}`,
      `     If you cannot reach ${host} directly, go through the computer that you log in to:`,
      `       ssh -N ${forward} -J ${user}@<login address> ${user}@${host}`);
  }
  lines.push('  2. Open this link in your web browser:',
    `       http://127.0.0.1:${localPort}/?key=${key}`,
    ...(appUrl ? ['     Or use the web app, which then calls OpenDIA on your computer:', `       ${appUrl}#worker=${localPort}&key=${key}`] : []),
    `     If port ${localPort} is in use on your computer, use another number in both places.`,
    '',
    'Analyses keep running when you close the browser or the terminal.',
    'Show this again: opendia-worker status    Stop OpenDIA: opendia-worker stop');
  return lines.join('\n');
}

/** The program that opens a file in the web browser, or null without a desktop (SSH session, cluster node). */
export function browserCommand(platform = process.platform, env = process.env) {
  if (env.SSH_CONNECTION || env.SSH_TTY || schedulerJob(env)) return null;
  if (platform === 'darwin') return ['open'];
  if (platform === 'win32') return ['cmd', '/c', 'start', '""'];
  return env.DISPLAY || env.WAYLAND_DISPLAY ? ['xdg-open'] : null;
}

/**
 * Opens a link in the browser of this computer. Only for a desktop session (see browserCommand): the link is on the
 * command line of the browser for a moment. A page file would hide it, but a browser installed as a snap (Ubuntu)
 * cannot read files in ~/.opendia.
 */
export function openUrl(url, {env = process.env, platform = process.platform, run = spawn} = {}) {
  const command = browserCommand(platform, env);
  if (!command) return false;
  try {
    const child = run(command[0], [...command.slice(1), url], {detached: true, stdio: 'ignore'});
    child.on?.('error', () => {});
    child.unref?.();
    return true;
  } catch { return false; }
}

/** The link that --open opens: the web app with the key (it keeps the key for the next visit), else the worker page. */
export const openLinkFor = (state, appUrl) => appUrl ? `${appUrl}#worker=${state.port}&key=${state.key}` : `http://127.0.0.1:${state.port}/?key=${state.key}`;

export function openInBrowser(state, {appUrl = '', ...options} = {}) {
  return openUrl(openLinkFor(state, appUrl), options);
}

export function stateHome(env = process.env) {
  return env.OPENDIA_WORKER_HOME ? resolve(env.OPENDIA_WORKER_HOME) : join(homedir(), '.opendia', 'worker');
}
// Home folders are often shared by all nodes of a cluster: one state file per computer and port.
const stateFile = (home, host, port) => join(home, `${host}-${port}.json`);

export function writeState(home, state) {
  mkdirSync(home, {recursive: true, mode: 0o700});
  const file = stateFile(home, state.host, state.port);
  const partial = `${file}.partial`;
  writeFileSync(partial, JSON.stringify(state, null, 2), {mode: 0o600});
  renameSync(partial, file);
  return file;
}

export function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

/** Workers recorded in the state folder: the ones of this computer with `alive`, and the ones of other computers. */
export function listStates(home, host = hostname(), alive = isAlive) {
  if (!existsSync(home)) return [];
  const states = [];
  for (const name of readdirSync(home)) {
    if (!name.endsWith('.json')) continue;
    let state;
    try { state = JSON.parse(readFileSync(join(home, name), 'utf8')); } catch { continue; }
    if (typeof state?.port !== 'number' || typeof state.host !== 'string' || !KEY.test(String(state.key))) continue;
    if (state.host !== host) { states.push({...state, here: false, alive: null}); continue; }
    const running = Number.isInteger(state.pid) && alive(state.pid);
    // A stopped worker of this computer: forget it.
    if (!running) { rmSync(join(home, name), {force: true}); continue; }
    states.push({...state, here: true, alive: true});
  }
  return states.sort((a, b) => a.port - b.port);
}

export function portIsFree(port) {
  return new Promise(resolvePort => {
    const probe = createServer();
    probe.once('error', () => resolvePort(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolvePort(true)));
  });
}

/** First free port from `start`. On a shared login node other users may have taken 8765. */
export async function freePort(start = DEFAULT_PORT, tries = 50, isFree = portIsFree) {
  for (let port = start; port < start + tries; port += 1) if (await isFree(port)) return port;
  throw new Error(`No free port from ${start} to ${start + tries - 1}. Choose one with --port.`);
}

const repoRoot = () => { try { return resolve(dirname(fileURLToPath(import.meta.url)), '..'); } catch { return process.cwd(); } };

/**
 * Folder with dist/, resources/ and scripts/ for the worker, and the science helper if there is one. The binary
 * unpacks its embedded files once per content hash; a checkout uses the repository.
 */
export function appFiles(home = stateHome()) {
  // eslint-disable-next-line no-undef
  const load = typeof require === 'function' ? require : createRequire(import.meta.url);
  let sea = null;
  try { sea = load('node:sea'); } catch { sea = null; }
  if (!sea?.isSea?.()) {
    const root = repoRoot();
    if (!existsSync(join(root, 'dist', 'index.html'))) throw new Error('The app is not built. Run "npm run build" in the OpenDIA GUI folder first.');
    return {resourceRoot: root, scienceExecutable: undefined};
  }
  const manifest = JSON.parse(sea.getAsset('manifest.json', 'utf8'));
  const root = join(home, 'app', `${WORKER_VERSION}-${manifest.hash.slice(0, 12)}`);
  if (!existsSync(join(root, '.complete'))) {
    const partial = `${root}.partial-${process.pid}`;
    rmSync(partial, {recursive: true, force: true});
    for (const file of manifest.files) {
      const target = join(partial, file.name);
      mkdirSync(dirname(target), {recursive: true});
      writeFileSync(target, Buffer.from(sea.getAsset(file.name)));
      if (file.executable) chmodSync(target, 0o755);
    }
    writeFileSync(join(partial, '.complete'), manifest.hash);
    rmSync(root, {recursive: true, force: true});
    renameSync(partial, root);
  }
  const science = join(root, 'bin', 'opendia-science');
  return {resourceRoot: root, scienceExecutable: existsSync(science) ? science : undefined};
}

export function hashFiles(entries) {
  const hash = createHash('sha256');
  for (const {name, data} of entries) hash.update(name).update('\0').update(data).update('\0');
  return hash.digest('hex');
}

function currentUser() { try { return process.env.USER || userInfo().username; } catch { return 'you'; } }

const sleep = ms => new Promise(done => setTimeout(done, ms));

async function healthy(port) {
  try {
    const reply = await fetch(`http://127.0.0.1:${port}/api/local/health`);
    return reply.ok;
  } catch { return false; }
}

function tail(file, lines = 20) {
  try { return readFileSync(file, 'utf8').trim().split('\n').slice(-lines).join('\n'); } catch { return ''; }
}

/** Runs one command. `out` and `err` print a line; returns the exit code. */
export async function main(argv, {env = process.env, out = console.log, err = console.error, open = openInBrowser} = {}) {
  let parsed;
  try { parsed = parseArgs(argv); } catch (error) { err(`${error.message}\n\n${USAGE}`); return 2; }
  const {command, options} = parsed;
  if (typeof __OPENDIA_RELEASE_REPO__ === 'string' && !env.OPENDIA_RELEASE_REPO) env.OPENDIA_RELEASE_REPO = __OPENDIA_RELEASE_REPO__;
  const home = stateHome(env), host = hostname(), user = currentUser(), job = schedulerJob(env);
  const appUrl = (await import('./engine-install.mjs')).hostedAppUrl(env);
  const instructions = state => connectInstructions({port: state.port, key: state.key, host: state.host, user, job, logFile: state.log, appUrl});
  // With --open on a desktop, the user works on this computer: no SSH tunnel.
  const local = options.open && browserCommand(process.platform, env) !== null;
  const show = state => local
    ? [`OpenDIA is running on this computer, port ${state.port}.${state.log ? ` Log: ${state.log}` : ''}`,
      `Link: ${openLinkFor(state, appUrl)}`,
      'Analyses keep running when you close the browser or the terminal.',
      'Show this again: opendia-worker status --open    Stop OpenDIA: opendia-worker stop'].join('\n')
    : instructions(state);
  const openApp = state => {
    if (!options.open) return;
    out(open(state, {env, appUrl}) ? '\nOpenDIA opens in your web browser now.' : '\nOpen the link above in your web browser.');
  };

  if (command === 'help') { out(USAGE); return 0; }

  if (command === 'status') {
    const states = listStates(home, host);
    if (!states.length) { out('OpenDIA is not running. Start it with: opendia-worker start'); return 1; }
    for (const state of states) {
      if (state.here) { out(`${show(state)}\n`); openApp(state); }
      else out(`OpenDIA was started on ${state.host}, port ${state.port}. Log in to ${state.host} to check or stop it.\n`);
    }
    return 0;
  }

  if (command === 'stop') {
    const states = listStates(home, host).filter(state => state.here && (options.port === undefined || state.port === options.port));
    if (!states.length) { out('OpenDIA is not running on this computer.'); return 1; }
    if (states.length > 1) { err(`OpenDIA runs on ports ${states.map(s => s.port).join(', ')}. Choose one with --port.`); return 2; }
    const [state] = states;
    process.kill(state.pid, 'SIGTERM');
    for (let i = 0; i < 100 && isAlive(state.pid); i += 1) await sleep(100);
    if (isAlive(state.pid)) { err(`OpenDIA (process ${state.pid}) did not stop. Try again, or stop the process yourself.`); return 1; }
    rmSync(stateFile(home, state.host, state.port), {force: true});
    out(`Stopped OpenDIA on port ${state.port}.`);
    return 0;
  }

  if (command === 'update') {
    if (!isSeaBinary()) { err('This opendia-worker runs from the source code. Update it with "git pull", then "npm run build".'); return 1; }
    const {updateWorker} = await import('./worker-update.mjs');
    let shown = -1;
    const onProgress = p => {
      if (p.phase === 'verifying') out('Checking the download…');
      if (p.phase !== 'downloading' || !p.total) return;
      const percent = Math.min(100, Math.floor(p.received / p.total * 10) * 10);
      if (percent !== shown) { shown = percent; out(`Downloading opendia-worker ${p.version}: ${percent}%`); }
    };
    let result;
    try { result = await updateWorker({current: WORKER_VERSION, check: options.check, onProgress}); }
    catch (error) { err(error.message); return 1; }
    if (result.available) { out(`opendia-worker ${result.latest} is available (this is ${WORKER_VERSION}). Install it with: opendia-worker update`); return 0; }
    if (!result.updated) { out(`opendia-worker ${WORKER_VERSION} is the newest version.`); return 0; }
    out(`Installed opendia-worker ${result.version} (was ${result.previous}) in ${process.execPath}.`);
    // A running OpenDIA of this computer still runs the old program: it restarts itself with the same link.
    for (const state of listStates(home, host).filter(s => s.here && s.pid !== process.pid)) out(await restartRunning(state, result.version));
    return 0;
  }

  if (command === 'install-engine') {
    const {findEngine, installedEngineVersion, latestEngine, installEngine, predictionStoreRoot, storeInstruments, storeOf} = await import('./engine-install.mjs');
    const storeRoot = predictionStoreRoot(options.predictionStore, env);
    let instruments;
    try { instruments = storeInstruments(options.instruments ?? 'all'); } catch (error) { err(error.message); return 2; }
    let shown = -1, shownStore = -1;
    let shownPart = '';
    const onProgress = ({phase, part, partIndex, partCount, received = 0, total = 0}) => {
      const percent = total ? Math.floor(received / total * 10) * 10 : -1;
      if (phase === 'downloading' && percent !== shown && percent >= 0) { shown = percent; out(`  ${percent}%`); }
      if (phase === 'store-downloading' && percent >= 0) {
        if (part !== shownPart) {
          shownPart = part; shownStore = -1;
          out(`Downloading the prediction store to ${storeRoot}: part ${partIndex} of ${partCount} (${part}, ${Math.round(total / 1e6)} MB)…`);
        }
        if (percent !== shownStore) { shownStore = percent; out(`  ${percent}%`); }
      }
    };
    const report = (store) => {
      if (store.state === 'installed') out(`The prediction store is installed in ${store.root} (${store.added} new files; parts: ${store.parts.join(', ')}). OpenDIA predicts only peptides that are not in it.`);
      else if (store.state === 'present') out(`The prediction store for ${instruments.join(' and ')} is already in ${store.root} (parts: ${store.parts.join(', ')}).`);
      else if (store.state === 'skipped') out('No prediction store (--no-prediction-store or OPENDIA_PREDICTION_STORE=none).');
      else if (store.state === 'failed') { err(`The prediction store could not be installed: ${store.message}`); return 1; }
      return 0;
    };
    try {
      const installed = findEngine(env);
      const latest = await latestEngine();
      if (installed && installedEngineVersion(installed) === latest.version) {
        out(`OpenDIA ${latest.version} is already installed: ${installed}`);
        return report(await storeOf(dirname(dirname(installed)), {root: storeRoot, instruments, onProgress}));
      }
      out(`Installing OpenDIA ${latest.version} (${Math.round((latest.size || 0) / 1e6)} MB)…`);
      const {exe, pathMessage, store} = await installEngine(latest, {predictionStore: storeRoot, instruments, onProgress});
      out(`OpenDIA ${latest.version} is installed: ${exe}${pathMessage ? `\n${pathMessage}` : ''}`);
      return report(store);
    } catch (error) {
      err(`OpenDIA could not be installed: ${error.message}\nOn a cluster, compute nodes often have no internet. Run this command on a login node.`);
      return 1;
    }
  }

  // start and run
  const existing = listStates(home, host).filter(state => state.here && (options.port === undefined || state.port === options.port));
  if (existing.length) { out(`${show(existing[0])}\n(OpenDIA was already running.)`); openApp(existing[0]); return 0; }
  let port = options.port;
  // After an update the old process frees the port a moment before this one starts.
  if (port !== undefined && env.OPENDIA_WORKER_RESTART) for (let i = 0; i < 100 && !(await portIsFree(port)); i += 1) await sleep(100);
  if (port !== undefined && !(await portIsFree(port))) { err(`Port ${port} is in use on this computer. Choose another one with --port, or leave out --port.`); return 1; }
  try { port ??= await freePort(); } catch (error) { err(error.message); return 1; }
  mkdirSync(home, {recursive: true, mode: 0o700});

  if (command === 'run') {
    const {createLocalWorker} = await import('./web-analysis-server.mjs');
    // The key reaches the child through the environment, which other users cannot read (unlike the command line).
    const key = KEY.test(String(env.OPENDIA_WORKER_KEY)) ? env.OPENDIA_WORKER_KEY : randomBytes(24).toString('hex');
    let worker, file, state;
    // The app's Update button (POST /api/local/worker/update): replace this program, then run it again in this
    // process (same process ID, so a batch job keeps running) with the same port and key.
    const {updateWorker, workerAssetName, runArgs} = await import('./worker-update.mjs');
    const restart = typeof process.execve === 'function' ? async () => {
      rmSync(file, {force: true});
      const closing = worker.close().catch(() => {});
      worker.server.closeAllConnections?.();
      await Promise.race([closing, sleep(3000)]);
      out('Restarting OpenDIA with the new opendia-worker…');
      const next = Object.fromEntries(Object.entries({...env, OPENDIA_WORKER_KEY: key, OPENDIA_WORKER_LOG: state.log, OPENDIA_WORKER_RESTART: '1'}).filter(([, v]) => typeof v === 'string'));
      process.execve(process.execPath, [process.execPath, ...(isSeaBinary() ? [] : [process.argv[1]]), ...runArgs(port, options, resolve)], next);
    } : null;
    const workerUpdater = isSeaBinary() && workerAssetName() ? {update: opts => updateWorker({current: WORKER_VERSION, ...opts}), restart} : null;
    try {
      const files = appFiles(home);
      // On a desktop, "Connect this page" in the web app asks OpenDIA to open the web app link here (no SSH session or batch job).
      const openLink = browserCommand(process.platform, env) ? url => openUrl(url, {env}) : null;
      worker = await createLocalWorker({...options, port, ...files, sessionToken: key, requireKey: true, appUrl, openLink, workerUpdater});
    } catch (error) { err(`OpenDIA could not start: ${error.message}`); return 1; }
    state = {pid: process.pid, host, port, key, version: WORKER_VERSION, startedAt: Date.now(), log: env.OPENDIA_WORKER_LOG || ''};
    file = writeState(home, state);
    out(show(state));
    const {findEngine} = await import('./engine-install.mjs');
    if (!options.engine && !findEngine(env)) out('\nThe OpenDIA engine is not installed yet. Install it with "opendia-worker install-engine", or with the button in the app.');
    openApp(state);
    await new Promise(done => {
      for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, done);
    });
    out('Stopping OpenDIA…');
    rmSync(file, {force: true});
    await worker.close().catch(error => err(`Stop failed: ${error.message}`));
    return 0;
  }

  // start: the same command with `run` in a new session that outlives the terminal.
  const key = randomBytes(24).toString('hex');
  const log = join(home, `${host}-${port}.log`);
  const fd = openSync(log, 'a', 0o600);
  const {runArgs} = await import('./worker-update.mjs');
  const args = [...process.execArgv, ...(isSeaBinary() ? [] : [process.argv[1]]), ...runArgs(port, options, resolve)];
  const child = spawn(process.execPath, args, {detached: true, stdio: ['ignore', fd, fd], env: {...env, OPENDIA_WORKER_KEY: key, OPENDIA_WORKER_LOG: log}});
  closeSync(fd);
  let exited = false;
  child.once('exit', () => { exited = true; });
  child.unref();
  for (let i = 0; i < 600 && !exited; i += 1) {
    const state = listStates(home, host).find(s => s.here && s.port === port);
    if (state && await healthy(port)) {
      out(show(state));
      const {findEngine} = await import('./engine-install.mjs');
      if (!options.engine && !findEngine(env)) out('\nThe OpenDIA engine is not installed yet. Install it with "opendia-worker install-engine", or with the button in the app.');
      openApp(state);
      return 0;
    }
    await sleep(100);
  }
  if (!exited) child.kill('SIGTERM');
  err(`OpenDIA did not start. The last lines of ${log}:\n${tail(log)}`);
  return 1;
}

/** Asks a running OpenDIA (an older opendia-worker) to restart with the updated program; returns a line for the user. */
export async function restartRunning(state, version, {fetchImpl = fetch, wait = 60_000} = {}) {
  const base = `http://127.0.0.1:${state.port}`;
  const later = `OpenDIA on port ${state.port} still runs ${state.version}. To use ${version}, restart it when no analysis runs: opendia-worker stop, then opendia-worker start (this gives a new link).`;
  let reply;
  try { reply = await fetchImpl(`${base}/api/local/worker/restart`, {method: 'POST', headers: {'X-OpenDIA-Session': state.key, Origin: base, 'Content-Type': 'application/json'}, body: '{}'}); }
  catch { return later; }
  if (reply.status === 409) return `OpenDIA on port ${state.port} keeps ${state.version} for now: ${(await reply.json().catch(() => ({}))).error || 'it is busy'} Then run "opendia-worker update" again.`;
  if (!reply.ok) return later;
  for (const end = Date.now() + wait; Date.now() < end;) {
    await sleep(500);
    try {
      const status = await (await fetchImpl(`${base}/api/local/status`, {headers: {'X-OpenDIA-Session': state.key}})).json();
      if (status.workerVersion === version) return `OpenDIA on port ${state.port} restarted with ${version}. The link stays the same.`;
    } catch { /* restarting */ }
  }
  return `OpenDIA on port ${state.port} did not come back within a minute. Check ${state.log || 'its log'}, then run "opendia-worker start".`;
}

function isSeaBinary() {
  try {
    // eslint-disable-next-line no-undef
    const load = typeof require === 'function' ? require : createRequire(import.meta.url);
    return Boolean(load('node:sea').isSea());
  } catch { return false; }
}
