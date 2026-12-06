// Display-only processing. Raw OpenDIA output is preserved by the Rust log writer.
export type LogKind = 'all' | 'stdout' | 'stderr' | 'warnings' | 'gui';

export function progressPercent(line: string): number | null {
  const stripped = line.replace(/^\[(?:stdout|stderr)\]\s*/, '').trim();
  // OpenMS progress output may contain many terminal percentage updates per line.
  const tokens = [...stripped.matchAll(/(\d{1,3}(?:\.\d+)?)\s*%/g)];
  if (!tokens.length || stripped.replace(/\d{1,3}(?:\.\d+)?\s*%/g, '').trim()) return null;
  const value = Number(tokens[tokens.length - 1][1]);
  return value >= 0 && value <= 100 ? value : null;
}

export function filterLogLines(lines: string[], query: string, kind: LogKind, includeProgress: boolean): string[] {
  const needle = query.trim().toLocaleLowerCase();
  return lines.filter(line => {
    if (!includeProgress && progressPercent(line) !== null) return false;
    if (kind === 'stdout' && !line.startsWith('[stdout]')) return false;
    if (kind === 'stderr' && !line.startsWith('[stderr]')) return false;
    if (kind === 'gui' && !/^\[(?:gui|completed|failed|cancelled|running|preparing)\]/.test(line)) return false;
    if (kind === 'warnings' && !/\b(?:warn(?:ing)?|error|failed|exception|fatal)\b/i.test(line)) return false;
    return !needle || line.toLocaleLowerCase().includes(needle);
  });
}

// Elapsed time of an analysis, from the moment it was submitted. Units grow with the time: seconds below one
// minute, then minutes, then hours, then days. Each label keeps the next smaller unit ("2 h 05 min").
export const MINUTE_S = 60;
export const HOUR_S = 60 * MINUTE_S;
export const DAY_S = 24 * HOUR_S;

export function formatElapsed(seconds: number): string {
  const s = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const pad = (n: number) => String(n).padStart(2, '0');
  if (s < MINUTE_S) return `${s} s`;
  if (s < HOUR_S) return `${Math.floor(s / MINUTE_S)} min ${pad(s % MINUTE_S)} s`;
  if (s < DAY_S) return `${Math.floor(s / HOUR_S)} h ${pad(Math.floor((s % HOUR_S) / MINUTE_S))} min`;
  return `${Math.floor(s / DAY_S)} d ${pad(Math.floor((s % DAY_S) / HOUR_S))} h`;
}

/** Submit and end time (ms) of the analysis shown in the log. */
export type RunTimes = { startedAt: number | null; finishedAt: number | null; status: string };
export const NO_RUN_TIMES: RunTimes = { startedAt: null, finishedAt: null, status: 'idle' };
const DONE = ['completed', 'failed', 'cancelled'];

/**
 * Merge a status update into the run times. The worker sends startedAt and finishedAt. An older worker does not:
 * then the end is the moment this page saw the run stop, and an unknown end stays unknown.
 */
export function nextRunTimes(prev: RunTimes, job: { status: string; startedAt?: number | null; finishedAt?: number | null }, now: number): RunTimes {
  const done = DONE.includes(job.status);
  const sawRun = prev.status === 'running' || prev.status === 'preparing';
  const finishedAt = !done ? null : job.finishedAt ?? prev.finishedAt ?? (sawRun && prev.startedAt !== null ? now : null);
  return { startedAt: job.startedAt ?? prev.startedAt, finishedAt, status: job.status };
}

/** "Running for 3 min 07 s", "Ran for 2 h 05 min", or null if the submit time is unknown. */
export function elapsedLabel(times: RunTimes, now: number): string | null {
  if (times.startedAt === null) return null;
  const done = DONE.includes(times.status);
  if (done && times.finishedAt === null) return null;
  const end = done ? times.finishedAt! : now;
  return `${done ? 'Ran for' : 'Running for'} ${formatElapsed((end - times.startedAt) / 1000)}`;
}
