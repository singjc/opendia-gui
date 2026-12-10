/** The address of an OpenDIA worker that the user pastes: a link from `opendia-worker`, or only a port. */
export type WorkerAddress = {url: string; port: number; hasKey: boolean} | {error: string};

const KEY = /^[0-9a-f]{48}$/;

/**
 * Checks a pasted link or port and gives the address to open. Only this computer (127.0.0.1) is allowed: another
 * computer is reached through an SSH tunnel that ends here. localhost becomes 127.0.0.1, which the worker requires.
 */
export function parseWorkerAddress(text: string): WorkerAddress {
  const value = text.trim();
  if (!value) return {error: 'Paste the link that opendia-worker shows, or type a port number.'};
  const portOnly = /^\d{1,5}$/.test(value) ? Number(value) : null;
  let port: number, key: string | null = null;
  if (portOnly !== null) {
    port = portOnly;
  } else {
    let url: URL;
    try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `http://${value}`); }
    catch { return {error: 'This is not a link or a port number.'}; }
    if (url.protocol === 'https:' && /(^|[#&])worker=\d+&key=/.test(url.hash)) {
      // The web app link: https://…/opendia-gui/#worker=8765&key=…
      const params = new URLSearchParams(url.hash.slice(1));
      return parseWorkerAddress(`http://127.0.0.1:${params.get('worker')}/?key=${params.get('key') ?? ''}`);
    }
    if (url.protocol !== 'http:') return {error: 'The link must start with http://127.0.0.1.'};
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost')
      return {error: `The link must go to 127.0.0.1 (this computer), not to ${url.hostname}. To use another computer, open an SSH tunnel first, then use the link with 127.0.0.1.`};
    if (!url.port) return {error: 'The link has no port. It looks like http://127.0.0.1:8765/?key=…'};
    port = Number(url.port);
    key = url.searchParams.get('key');
    if (key !== null && !KEY.test(key)) return {error: 'The key in the link is not complete. Copy the whole link.'};
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) return {error: 'The port must be a number from 1 to 65535.'};
  return {url: `http://127.0.0.1:${port}/${key ? `?key=${key}` : ''}`, port, hasKey: key !== null};
}

/** The pasted link (or port) with another port on this computer, for a tunnel that uses another local port. */
export function withLocalPort(text: string, port: string): string {
  const value = text.trim();
  if (/^\d{1,5}$/.test(value)) return port;
  return value.replace(/^((?:http:\/\/)?(?:127\.0\.0\.1|localhost))(?::\d+)?/i, `$1:${port}`);
}
