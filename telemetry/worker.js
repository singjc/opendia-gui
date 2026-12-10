// Cloudflare Worker that stores OpenDIA usage records in D1. See docs/TELEMETRY.md.
// It keeps only the fields below. It does not store the IP address or any request header.

const text = (max, pattern = /^[\w.+\-/, ]*$/) => value => typeof value === 'string' && value.length <= max && pattern.test(value);
const int = value => Number.isSafeInteger(value) && value >= 0;
const oneOf = (...values) => value => values.includes(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Field name: check. A field may also be null, except the required ones.
export const FIELDS = {
  schema: oneOf(1), id: text(36, UUID), install: text(36, UUID), app: text(32), engine: text(32), mode: oneOf('desktop', 'web', 'cli'),
  os: text(16), arch: text(16), cores: int, ram_gb: int, formats: text(64), runs: int, reference: oneOf('fasta', 'library'),
  decoys: oneOf('library', 'predict'), searched_precursors: int, enzyme: text(32), missed_cleavages: int, variable_mods: int,
  max_variable_mods: int, threads: int, precursors: int, peptides: int, proteins: int, median_run_precursors: int,
  wall_seconds: int, cpu_seconds: int, peak_memory_mb: int, outcome: oneOf('ok', 'failed'), error: text(32), pxd: text(9, /^PXD\d{6}$/),
};
const REQUIRED = ['schema', 'id', 'app', 'mode', 'runs', 'reference', 'outcome'];

/** The row to store, or an error message. Unknown fields are an error, so nothing extra is kept by mistake. */
export function clean(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return {error: 'Expected a JSON object.'};
  for (const key of Object.keys(record)) if (!(key in FIELDS)) return {error: `Unknown field: ${key}`};
  const row = {};
  for (const [key, check] of Object.entries(FIELDS)) {
    const value = record[key] ?? null;
    if (value === null ? REQUIRED.includes(key) : !check(value)) return {error: `Bad value for ${key}`};
    row[key] = value;
  }
  return {row};
}

const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json', ...headers}});

// The public totals show a group only when it has records from at least this many install IDs. The overall totals
// and the public datasets (PXD IDs, which are public data) show at any count.
// (Not exported: a Worker module may export only functions and handler objects.)
const MIN_INSTALLS = 5;
const GROUPS = {
  month: 'substr(received, 1, 7)', app: 'app', engine: 'engine', os: 'os', mode: 'mode',
  formats: 'formats', reference: 'reference', outcome: 'outcome', error: 'error',
};
const ENOUGH = `HAVING installs >= ${MIN_INSTALLS}`;

/** Totals for the public statistics page. It never returns rows, install IDs or small groups. */
export async function summary(db) {
  const all = sql => db.prepare(sql).all().then(result => result.results);
  // CPU efficiency: CPU time over the wall time of the threads that OpenDIA used (all cores when threads is automatic).
  const results = `COUNT(*) AS analyses, COUNT(DISTINCT install) AS installs, ROUND(AVG(runs), 1) AS runs,
    ROUND(AVG(median_run_precursors)) AS precursors_per_run, ROUND(AVG(proteins)) AS proteins,
    ROUND(AVG(1.0 * wall_seconds / runs)) AS seconds_per_run,
    ROUND(AVG(1.0 * cpu_seconds / (wall_seconds * COALESCE(threads, cores))), 3) AS cpu_efficiency,
    ROUND(AVG(peak_memory_mb) / 1024.0, 1) AS peak_memory_gb`;
  const [counts] = await all(`SELECT COUNT(*) AS analyses, COUNT(DISTINCT install) AS installs, SUM(runs) AS runs, MIN(received) AS since FROM runs`);
  const [done] = await all(`SELECT ${results} FROM runs WHERE outcome = 'ok'`);
  const totals = {...counts, seconds_per_run: done.seconds_per_run, cpu_efficiency: done.cpu_efficiency, peak_memory_gb: done.peak_memory_gb};
  const groups = {};
  for (const [name, column] of Object.entries(GROUPS)) {
    groups[name] = await all(`SELECT ${column} AS key, COUNT(*) AS analyses, COUNT(DISTINCT install) AS installs FROM runs
      WHERE ${column} IS NOT NULL GROUP BY key ${ENOUGH} ORDER BY ${name === 'month' ? 'key' : 'analyses DESC'}`);
  }
  const engines = await all(`SELECT engine AS key, ${results} FROM runs WHERE outcome = 'ok' AND engine IS NOT NULL
    GROUP BY key ${ENOUGH} ORDER BY key`);
  const datasets = await all(`SELECT pxd, engine, ${results} FROM runs WHERE outcome = 'ok' AND pxd IS NOT NULL
    GROUP BY pxd, engine ORDER BY pxd, engine`);
  return {updated: new Date().toISOString(), min_installs: MIN_INSTALLS, totals, groups, engines, datasets};
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'GET' && new URL(request.url).pathname === '/summary') {
      const cache = globalThis.caches?.default;
      const hit = await cache?.match(request);
      if (hit) return hit;
      const response = reply(200, await summary(env.DB), {'access-control-allow-origin': '*', 'cache-control': 'public, max-age=3600'});
      if (cache) ctx.waitUntil(cache.put(request, response.clone()));
      return response;
    }
    if (request.method !== 'POST') return reply(405, {error: 'Use POST, or GET /summary.'});
    const body = await request.text();
    if (body.length > 4096) return reply(413, {error: 'Too large.'});
    let record;
    try { record = JSON.parse(body); } catch { return reply(400, {error: 'Invalid JSON.'}); }
    const {row, error} = clean(record);
    if (error) return reply(400, {error});
    const keys = Object.keys(row);
    // The same id twice (a retry) keeps the first row.
    await env.DB.prepare(`INSERT OR IGNORE INTO runs (received, ${keys.join(', ')}) VALUES (date('now'), ${keys.map(() => '?').join(', ')})`)
      .bind(...keys.map(key => row[key])).run();
    return reply(200, {ok: true});
  },
};
