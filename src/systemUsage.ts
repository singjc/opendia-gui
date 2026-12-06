// CPU and memory use of the computer that runs OpenDIA: the desktop app's own computer, or the computer of the
// browser worker (which can be a remote workstation reached through an SSH tunnel).
export type SystemUsage = { cpuPercent: number | null; cpuCount: number; memoryUsed: number; memoryTotal: number };

export function isSystemUsage(value: unknown): value is SystemUsage {
  const v = value as Partial<SystemUsage> | null;
  return !!v && (v.cpuPercent === null || typeof v.cpuPercent === 'number') && typeof v.cpuCount === 'number'
    && typeof v.memoryUsed === 'number' && typeof v.memoryTotal === 'number' && v.memoryTotal > 0;
}

/** Bytes as GB (1000^3) with one decimal below 100 GB: "12.3 GB", "256 GB". */
export function formatGigabytes(bytes: number): string {
  const gb = Math.max(0, bytes) / 1e9;
  return `${gb < 100 ? gb.toFixed(1) : Math.round(gb)} GB`;
}

export function memoryPercent(usage: SystemUsage): number {
  return Math.min(100, Math.max(0, (100 * usage.memoryUsed) / usage.memoryTotal));
}

/** Bar colour: normal, then amber from 75 %, red from 90 %. */
export function usageLevel(percent: number): 'normal' | 'high' | 'full' {
  return percent >= 90 ? 'full' : percent >= 75 ? 'high' : 'normal';
}
