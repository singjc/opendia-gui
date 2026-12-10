// Checks for newer OpenDIA versions: the desktop app, the opendia-worker and the engine that the worker runs.
// One request to the GitHub releases API a day at most (cached in localStorage). Nothing is sent about the user.
// See docs/GUI.md (Updates).

export const RELEASES_API = 'https://api.github.com/repos/singjc/opendia-gui/releases?per_page=30';
export const RELEASES_PAGE = 'https://github.com/singjc/opendia-gui/releases';
const SETTINGS_KEY = 'opendia-update-settings-v1';
/** localStorage key of the newest app release (with its files), shared by the update notice and the install panel. */
export const APP_RELEASE_CACHE = 'opendia-update-app-v2';
const DAY = 24 * 3600 * 1000;

export type UpdateSettings = {enabled: boolean; dismissed: string[]};
export type AppRelease = {version: string; url: string; assets?: {name: string; url: string}[]};
export type UpdateNotice = {id: string; kind: 'app' | 'worker' | 'engine'; version: string; installed: string; url: string};

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

export function loadUpdateSettings(storage: Storage = localStorage): UpdateSettings {
  try {
    const saved = JSON.parse(storage.getItem(SETTINGS_KEY) ?? '{}') as Partial<UpdateSettings>;
    return {enabled: saved.enabled !== false, dismissed: Array.isArray(saved.dismissed) ? saved.dismissed.filter(id => typeof id === 'string').slice(-20) : []};
  } catch { return {enabled: true, dismissed: []}; }
}
export const saveUpdateSettings = (settings: UpdateSettings, storage: Storage = localStorage) => {
  try { storage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* browser storage disabled */ }
};

/** Semantic version order: 0.1.0-alpha.3 < 0.1.0 < 0.1.1. Text that is not a version sorts first. */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(v.trim());
    return m ? {core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] ? m[4].split('.') : []} : null;
  };
  const x = parse(a), y = parse(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (!x.pre.length || !y.pre.length) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined || q === undefined) return p === undefined ? -1 : 1;
    if (p === q) continue;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) - Number(q);
    if (pn !== qn) return pn ? -1 : 1;
    return p < q ? -1 : 1;
  }
  return 0;
}

type GithubRelease = {tag_name?: string; html_url?: string; draft?: boolean; prerelease?: boolean; assets?: {name?: string; browser_download_url?: string}[]};

/** The newest full app release (tag v<x.y.z>). Engine releases (engine-v…) and pre-releases do not count. */
export function newestAppRelease(releases: GithubRelease[]): AppRelease | null {
  let best: AppRelease | null = null;
  for (const release of releases) {
    const m = /^v(\d+\.\d+\.\d+\S*)$/.exec(release.tag_name ?? '');
    if (!m || release.draft || release.prerelease) continue;
    if (!best || compareVersions(m[1], best.version) > 0) best = {version: m[1], url: release.html_url || `${RELEASES_PAGE}/tag/${release.tag_name}`,
      assets: (release.assets ?? []).flatMap(a => a.name && a.browser_download_url ? [{name: a.name, url: a.browser_download_url}] : [])};
  }
  return best;
}

/** A value from `load`, kept for a day. A failed check keeps the last answer and tries again the next day. */
export async function cachedDaily<T>(key: string, load: () => Promise<T>, {storage = localStorage as Storage, now = Date.now()} = {}): Promise<T | null> {
  let saved: {at: number; value: T} | null = null;
  try { saved = JSON.parse(storage.getItem(key) ?? 'null'); } catch { /* ignore */ }
  if (saved && now - saved.at < DAY) return saved.value;
  try {
    const value = await load();
    try { storage.setItem(key, JSON.stringify({at: now, value})); } catch { /* ignore */ }
    return value;
  } catch {
    try { storage.setItem(key, JSON.stringify({at: now, value: saved?.value ?? null})); } catch { /* ignore */ }
    return saved?.value ?? null;
  }
}

export async function latestAppRelease(fetchImpl: typeof fetch = fetch): Promise<AppRelease | null> {
  const reply = await fetchImpl(RELEASES_API, {headers: {Accept: 'application/vnd.github+json'}});
  if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
  return newestAppRelease(await reply.json() as GithubRelease[]);
}

/**
 * What to tell the user. Desktop: the app (the engine is inside it). Web: the page is always the newest, so
 * the opendia-worker and the engine that it runs. A worker started from a source checkout has no version.
 */
export function updateNotices({isDesktop, appVersion, app, workerVersion, engineVersion, engine, dismissed}: {
  isDesktop: boolean; appVersion: string; app: AppRelease | null; workerVersion?: string | null;
  engineVersion?: string | null; engine: {version: string; release: string} | null; dismissed: string[];
}): UpdateNotice[] {
  const notices: UpdateNotice[] = [];
  const add = (kind: UpdateNotice['kind'], version: string, installed: string, url: string) => {
    const id = `${kind}:${version}`;
    // A custom or source-checkout build has no version to compare.
    if (!/^v?\d+\.\d+\.\d+/.test(installed)) return;
    if (compareVersions(version, installed) > 0 && !dismissed.includes(id)) notices.push({id, kind, version, installed, url});
  };
  if (isDesktop) {
    if (app) add('app', app.version, appVersion, app.url);
  } else {
    if (app && workerVersion) add('worker', app.version, workerVersion, app.url);
    if (engine && engineVersion) add('engine', engine.version, engineVersion, `${RELEASES_PAGE}/tag/${engine.release}`);
  }
  return notices;
}
