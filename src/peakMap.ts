/** Derived views of one OpenDIA XIPM peak map: the raw (m/z, RT, 1/K0, intensity) points of each channel. */
import type {Trace, TraceResponse} from './TracePlot.tsx';

export type PeakMapChannel = {
  label: string; msLevel: number; precursorId: string | null; transitionId: string | null; featureId: string | null;
  modifiedSequence: string; precursorCharge: number | null; decoy: boolean;
  targetMz: number | null; targetRt: number | null; targetIm: number | null; rtStart: number | null; rtEnd: number | null;
  mz: number[]; rt: number[]; im: number[]; intensity: number[];
};
export type PeakMapResponse = {channels: PeakMapChannel[]; matchedRows: number; skippedRows: number; truncated: boolean};
export type RtRange = {left: number; right: number};

const traceLabel = (c: PeakMapChannel) => `${c.modifiedSequence} · ${c.label}`;
const traceOf = (c: PeakMapChannel, x: number[], y: number[]): Trace =>
  ({label: traceLabel(c), precursorId: c.precursorId, transitionId: c.transitionId, x, y});

export function hasMobility(map: PeakMapResponse): boolean {
  return map.channels.some(c => c.im.length > 0 && c.im.length === c.mz.length);
}

/** Sorted distinct scan RTs of one MS level: every scan in which any channel of that level has a point. */
export function scanTimes(map: PeakMapResponse, msLevel: number): number[] {
  const set = new Set<number>();
  for (const c of map.channels) if (c.msLevel === msLevel) for (const t of c.rt) set.add(t);
  return [...set].sort((a, b) => a - b);
}

/**
 * Chromatograms: each channel summed over m/z and mobility per scan. A scan of the same MS level in which the channel
 * has no point within its tolerance is a measured zero, so the channels of one level share a common time axis.
 */
export function xicFromPeakMap(map: PeakMapResponse): TraceResponse {
  const scans = new Map<number, number[]>();
  const traces = map.channels.filter(c => c.rt.length > 0).map(c => {
    if (!scans.has(c.msLevel)) scans.set(c.msLevel, scanTimes(map, c.msLevel));
    const sums = new Map<number, number>();
    c.rt.forEach((t, i) => sums.set(t, (sums.get(t) ?? 0) + c.intensity[i]));
    const lo = c.rtStart ?? -Infinity, hi = c.rtEnd ?? Infinity;
    const x = scans.get(c.msLevel)!.filter(t => t >= lo && t <= hi);
    return traceOf(c, x, x.map(t => sums.get(t) ?? 0));
  });
  return {traces, matchedRows: map.matchedRows, skippedRows: map.skippedRows, kind: 'xic'};
}

/** Mobilograms inside @p range (the scored peak by default): each channel summed per 1/K0 bin. */
export function ximFromPeakMap(map: PeakMapResponse, range: RtRange | null, bins = 48): TraceResponse | null {
  if (!hasMobility(map)) return null;
  let min = Infinity, max = -Infinity;
  const inRange = (t: number) => !range || (t >= range.left && t <= range.right);
  for (const c of map.channels) c.im.forEach((v, i) => { if (inRange(c.rt[i])) { min = Math.min(min, v); max = Math.max(max, v); } });
  if (!Number.isFinite(min)) return null;
  if (max - min < 1e-6) { min -= 0.005; max += 0.005; }
  const width = (max - min) / bins;
  const centres = Array.from({length: bins}, (_, i) => min + (i + 0.5) * width);
  const traces = map.channels.filter(c => c.im.length === c.mz.length && c.im.length > 0).map(c => {
    const y = new Array<number>(bins).fill(0);
    c.im.forEach((v, i) => { if (inRange(c.rt[i])) y[Math.min(bins - 1, Math.floor((v - min) / width))] += c.intensity[i]; });
    return traceOf(c, centres, y);
  });
  return {traces, matchedRows: map.matchedRows, skippedRows: map.skippedRows, kind: 'xim'};
}

export type Stick = {mz: number; intensity: number; channel: string; msLevel: number; targetMz: number | null};

/**
 * Spectrum of the extracted channels: at one scan (@p rt), or summed over an RT range. Points of equal m/z within a
 * scan (diaPASEF mobility scans) are summed. Only m/z inside each channel's extraction tolerance is stored in XIPM.
 */
export function spectrumFromPeakMap(map: PeakMapResponse, msLevel: number, at: number | RtRange): Stick[] {
  const sticks: Stick[] = [];
  for (const c of map.channels) {
    if (c.msLevel !== msLevel) continue;
    const sums = new Map<number, number>();
    c.rt.forEach((t, i) => {
      if (typeof at === 'number' ? t !== at : t < at.left || t > at.right) return;
      sums.set(c.mz[i], (sums.get(c.mz[i]) ?? 0) + c.intensity[i]);
    });
    for (const [mz, intensity] of sums) sticks.push({mz, intensity, channel: c.label, msLevel, targetMz: c.targetMz});
  }
  return sticks.sort((a, b) => a.mz - b.mz);
}

/** Closest scan RT of @p msLevel to @p rt (null if the level has no points). */
export function nearestScan(map: PeakMapResponse, msLevel: number, rt: number): number | null {
  let best: number | null = null;
  for (const t of scanTimes(map, msLevel)) if (best === null || Math.abs(t - rt) < Math.abs(best - rt)) best = t;
  return best;
}

export type Heatmap = {rt: number[]; im: [number, number]; bins: number; values: number[][]; max: number};

/** RT x 1/K0 intensity grid of the selected channels: one column per scan, @p bins mobility rows. */
export function rtImHeatmap(map: PeakMapResponse, channels: (c: PeakMapChannel) => boolean, bins = 40): Heatmap | null {
  const selected = map.channels.filter(c => channels(c) && c.im.length === c.mz.length && c.im.length > 0);
  if (!selected.length) return null;
  let min = Infinity, max = -Infinity;
  for (const c of selected) for (const v of c.im) { min = Math.min(min, v); max = Math.max(max, v); }
  if (max - min < 1e-6) { min -= 0.005; max += 0.005; }
  const rt = [...new Set(selected.flatMap(c => c.rt))].sort((a, b) => a - b);
  const column = new Map(rt.map((t, i) => [t, i]));
  const values = rt.map(() => new Array<number>(bins).fill(0));
  let peak = 0;
  for (const c of selected) c.im.forEach((v, i) => {
    const row = Math.min(bins - 1, Math.floor((v - min) / (max - min) * bins));
    const cell = values[column.get(c.rt[i])!];
    cell[row] += c.intensity[i];
    peak = Math.max(peak, cell[row]);
  });
  return {rt, im: [min, max], bins, values, max: peak};
}
