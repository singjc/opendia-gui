/**
 * How the web version reaches OpenDIA on this computer. Either the page comes from the worker itself
 * (http://127.0.0.1:<port>/, with a session cookie), or it is the hosted web app (GitHub Pages) and calls the
 * worker on 127.0.0.1 with the key from the link that the worker prints: …/opendia-gui/#worker=8765&key=…
 * The key is in the part after '#', so the browser never sends it to the web host. It goes only to 127.0.0.1.
 */
const KEY = /^[0-9a-f]{48}$/;
/** localStorage key of the port and key of OpenDIA on this computer (the hosted web app only). */
export const WORKER_STORE = 'opendia-worker';
export type HostedWorker = {port: number; key: string};

/** Port and key from `worker=8765&key=…` (with or without '#'), or null. */
export function parseWorkerLink(text: string): HostedWorker | null {
  const params = new URLSearchParams(text.replace(/^#/, ''));
  const port = Number(params.get('worker')), key = params.get('key') ?? '';
  return Number.isInteger(port) && port > 0 && port < 65536 && KEY.test(key) ? {port, key} : null;
}

const browser = typeof window !== 'undefined';
/** The page comes from the worker. */
export const onWorkerPage = () => browser && window.location.protocol === 'http:' && window.location.hostname === '127.0.0.1';

let hosted: HostedWorker | null = null;
if (browser && !onWorkerPage()) {
  const fromLink = parseWorkerLink(window.location.hash);
  // The key leaves the address bar. It is kept in this browser, so that a reload or a new tab connects again; it
  // is forgotten when OpenDIA refuses it (OpenDIA was started again with a new key).
  if (fromLink) { saveHostedWorker(fromLink); window.history.replaceState(null, '', window.location.pathname + window.location.search); }
  hosted = fromLink ?? parseWorkerLink(window.localStorage.getItem(WORKER_STORE) ?? window.sessionStorage.getItem(WORKER_STORE) ?? '');
}

export function saveHostedWorker({port, key}: HostedWorker) {
  window.localStorage.setItem(WORKER_STORE, `worker=${port}&key=${key}`);
  window.localStorage.setItem('opendia-local-used', '1'); // the install panel then looks for OpenDIA at once (GetOpenDIA.tsx)
}
export function forgetHostedWorker() {
  hosted = null;
  window.localStorage.removeItem(WORKER_STORE);
  window.sessionStorage.removeItem(WORKER_STORE);
}
export const hostedWorker = () => hosted;
/** The hosted web app had a key when the page loaded (it may be forgotten later, see forgetHostedWorker). */
export const hadHostedLink = hosted !== null;
/** The web version can call a worker: it is the worker page, or the hosted app has a link. */
export const workerReachable = () => onWorkerPage() || hosted !== null;

const NOT_CONNECTED = 'OpenDIA is not connected. Start OpenDIA on this computer (opendia-worker start) and open the link that it shows.';

/** Address and extra headers of a worker API path. */
export function workerTarget(path: string): {url: string; headers: Record<string, string>; credentials: RequestCredentials} {
  if (hosted) return {url: `http://127.0.0.1:${hosted.port}${path}`, headers: {'X-OpenDIA-Session': hosted.key}, credentials: 'omit'};
  if (onWorkerPage()) return {url: path, headers: {}, credentials: 'same-origin'};
  throw new Error(NOT_CONNECTED);
}

/** fetch() to the worker, with the session of this page. */
export async function workerFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const {url, headers, credentials} = workerTarget(path);
  let response: Response;
  try {
    response = await fetch(url, {...init, cache: 'no-store', credentials, headers: {...(init.headers as Record<string, string> | undefined), ...headers}});
  } catch (error) {
    if (!hosted || (error instanceof DOMException && error.name === 'AbortError')) throw error;
    throw new Error(`Cannot reach OpenDIA on this computer (port ${hosted.port}). Check that it runs: opendia-worker status. If the browser asked to let this site use apps on your device, choose Allow.`);
  }
  if (hosted && response.status === 401) {
    forgetHostedWorker();
    throw new Error('The link to OpenDIA is old (OpenDIA was started again). Connect again below.');
  }
  return response;
}
