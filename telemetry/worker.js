// Cloudflare Worker that stores OpenDIA usage records in D1. See docs/TELEMETRY.md.
// It keeps only the fields below. It does not store the IP address or any request header.

const text = (max, pattern = /^[\w.+\-/, ]*$/) => value => typeof value === 'string' && value.length <= max && pattern.test(value);
const int = value => Number.isSafeInteger(value) && value >= 0;
const oneOf = (...values) => value => values.includes(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Field name: check. A field may also be null, except the required ones.
export const FIELDS = {
  schema: oneOf(1), id: text(36, UUID), install: text(36, UUID), app: text(32), engine: text(32), mode: oneOf('desktop', 'web'),
  os: text(16), arch: text(16), cores: int, ram_gb: int, formats: text(64), runs: int, reference: oneOf('fasta', 'library'),
  decoys: oneOf('library', 'predict'), searched_precursors: int, enzyme: text(32), missed_cleavages: int, variable_mods: int,
  max_variable_mods: int, threads: int, precursors: int, peptides: int, proteins: int, median_run_precursors: int,
  wall_seconds: int, peak_memory_mb: int, outcome: oneOf('ok', 'failed'), error: text(32), pxd: text(9, /^PXD\d{6}$/),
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

const reply = (status, body) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}});

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return reply(405, {error: 'Use POST.'});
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
