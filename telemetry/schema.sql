-- One row for each finished OpenDIA analysis. Apply with:
--   npx wrangler d1 execute opendia-telemetry --remote --file telemetry/schema.sql
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  received TEXT NOT NULL,          -- date only (UTC), set by the Worker
  schema INTEGER NOT NULL,
  install TEXT,
  app TEXT NOT NULL,
  engine TEXT,
  mode TEXT NOT NULL,              -- desktop, web or cli (the engine launcher)
  os TEXT,
  arch TEXT,
  cores INTEGER,
  ram_gb INTEGER,
  formats TEXT,                    -- for example "d" or "mzml,raw"
  runs INTEGER NOT NULL,
  reference TEXT NOT NULL,         -- fasta or library
  decoys TEXT,
  searched_precursors INTEGER,
  enzyme TEXT,
  missed_cleavages INTEGER,
  variable_mods INTEGER,
  max_variable_mods INTEGER,
  threads INTEGER,
  precursors INTEGER,
  peptides INTEGER,
  proteins INTEGER,
  median_run_precursors INTEGER,
  wall_seconds INTEGER,
  cpu_seconds INTEGER,             -- added later: ALTER TABLE runs ADD COLUMN cpu_seconds INTEGER
  peak_memory_mb INTEGER,
  outcome TEXT NOT NULL,           -- ok or failed
  error TEXT,
  pxd TEXT
);
