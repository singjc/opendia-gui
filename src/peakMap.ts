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
export function ximFromPeakMap(map: PeakMapResponse, range: RtRange | null, bins = 24): TraceResponse | null {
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
export function rtImHeatmap(map: PeakMapResponse, channels: (c: PeakMapChannel) => boolean, bins = 40, window: RtRange | null = null): Heatmap | null {
  const inWindow = (t: number) => !window || (t >= window.left && t <= window.right);
  const selected = map.channels.filter(c => channels(c) && c.im.length === c.mz.length && c.im.length > 0);
  if (!selected.length) return null;
  let min = Infinity, max = -Infinity;
  for (const c of selected) c.im.forEach((v, i) => { if (inWindow(c.rt[i])) { min = Math.min(min, v); max = Math.max(max, v); } });
  if (!Number.isFinite(min)) return null;
  if (max - min < 1e-6) { min -= 0.005; max += 0.005; }
  const rt = [...new Set(selected.flatMap(c => c.rt.filter(inWindow)))].sort((a, b) => a - b);
  const column = new Map(rt.map((t, i) => [t, i]));
  const values = rt.map(() => new Array<number>(bins).fill(0));
  let peak = 0;
  for (const c of selected) c.im.forEach((v, i) => {
    if (!inWindow(c.rt[i])) return;
    const row = Math.min(bins - 1, Math.floor((v - min) / (max - min) * bins));
    const cell = values[column.get(c.rt[i])!];
    cell[row] += c.intensity[i];
    peak = Math.max(peak, cell[row]);
  });
  return {rt, im: [min, max], bins, values, max: peak};
}

export type FragmentEvidence = {
  label: string; msLevel: number; targetMz: number | null;
  /** Intensity summed over the peak, and its share of all MS2 intensity. */
  area: number; share: number;
  /** Median correlation of this channel's chromatogram with each fragment (MS2) chromatogram inside the peak. */
  coelution: number | null;
  /** Intensity-weighted mass error over the peak (ppm). */
  ppm: number | null;
  /** Intensity-weighted 1/K0 over the peak, and its offset from the library value. */
  im: number | null; imOffset: number | null;
};

function pearson(a: number[], b: number[]): number | null {
  const n = a.length;
  if (n < 3) return null;
  const ma = a.reduce((s, v) => s + v, 0) / n, mb = b.reduce((s, v) => s + v, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { const da = a[i] - ma, db = b[i] - mb; sab += da * db; saa += da * da; sbb += db * db; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : null;
}

/**
 * Per-channel evidence inside the detected peak: how much each fragment contributes, whether it co-elutes with the
 * other fragments (low values point to interference), its mass error and its ion mobility.
 */
export function fragmentEvidence(map: PeakMapResponse, range: RtRange | null): FragmentEvidence[] {
  const inRange = (t: number) => !range || (t >= range.left && t <= range.right);
  const scans = new Map<number, number[]>();
  const profile = (c: PeakMapChannel) => {
    if (!scans.has(c.msLevel)) scans.set(c.msLevel, scanTimes(map, c.msLevel).filter(inRange));
    const sums = new Map<number, number>();
    c.rt.forEach((t, i) => { if (inRange(t)) sums.set(t, (sums.get(t) ?? 0) + c.intensity[i]); });
    return scans.get(c.msLevel)!.map(t => sums.get(t) ?? 0);
  };
  const channels = map.channels.filter(c => c.rt.length > 0);
  const profiles = channels.map(profile);
  const ms2 = channels.map((c, i) => c.msLevel === 2 ? i : -1).filter(i => i >= 0);
  const ms2Total = ms2.reduce((s, i) => s + profiles[i].reduce((a, v) => a + v, 0), 0);
  // MS1 scans are not aligned with MS2 scans: compare MS1 with each MS2 trace at the nearest MS2 scan.
  const ms2Times = scans.get(2) ?? [];
  const median = (v: number[]) => { if (!v.length) return null; const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  return channels.map((c, i) => {
    let weight = 0, ppm = 0, im = 0, imWeight = 0;
    c.rt.forEach((t, k) => {
      if (!inRange(t)) return;
      const w = c.intensity[k];
      weight += w;
      if (c.targetMz) ppm += w * (c.mz[k] - c.targetMz) / c.targetMz * 1e6;
      if (c.im.length === c.mz.length) { im += w * c.im[k]; imWeight += w; }
    });
    // Median of pairwise correlations: one interfered fragment does not drag the others down.
    let pairs: (number | null)[] = [];
    if (c.msLevel === 2) {
      pairs = ms2.filter(j => j !== i).map(j => pearson(profiles[i], profiles[j]));
    } else if (ms2Times.length > 2) {
      const times = scans.get(c.msLevel) ?? [];
      const near = times.map(t => ms2Times.reduce((best, u, k) => Math.abs(u - t) < Math.abs(ms2Times[best] - t) ? k : best, 0));
      pairs = ms2.map(j => pearson(profiles[i], near.map(k => profiles[j][k])));
    }
    const coelution = median(pairs.filter((r): r is number => r !== null));
    const imMean = imWeight > 0 ? im / imWeight : null;
    const targetIm = c.targetIm ?? map.channels.find(o => o.targetIm !== null)?.targetIm ?? null;
    return {
      label: c.label, msLevel: c.msLevel, targetMz: c.targetMz, area: weight,
      share: c.msLevel === 2 && ms2Total > 0 ? weight / ms2Total : 0,
      coelution, ppm: weight > 0 && c.targetMz ? ppm / weight : null,
      im: imMean, imOffset: imMean !== null && targetIm !== null ? imMean - targetIm : null,
    };
  });
}
