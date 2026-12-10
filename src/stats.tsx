// The public page with OpenDIA usage totals (stats.html). It reads only the totals from the Worker.
import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import './styles.css';

const SUMMARY_URL = 'https://opendia-telemetry.opendia.workers.dev/summary';
const BENCHMARKS_URL = 'https://raw.githubusercontent.com/singjc/opendia-gui/main/benchmarks/results.json';

type Box = {expected: number; median: number | null; q1?: number; q3?: number; low?: number; high?: number; protein_groups: number};
type Part = Record<string, number> & {seconds: number};
/** Seconds of the OpenDIA stages, from the log: the library and reports once for the set, the passes as a mean per run. */
type Stages = {library?: Part; first_pass?: Part; cross_run?: Part; reports?: Part; parallel_runs?: number};
type Bench = {
  set: string; engine: string; openms?: string | null; date: string; runs: number; precursors_per_run: number; protein_groups_per_run: number;
  fdp_precursors_paired: number | null; fdp_protein_groups_combined: number | null; wall_seconds?: number; peak_memory_gb?: number;
  cpu_hours?: number; threads?: number; cpu_efficiency?: number;
  median_cv_A?: number | null; median_cv_B?: number | null; quant: Record<string, Box>; stages?: Stages;
};
const SETS: [string, string, string, string, string][] = [
  ['diapasef', 'timsTOF Pro diaPASEF', 'PXD028735', 'Condition A', 'Condition B'],
  ['exploris', 'Orbitrap Exploris 480 DIA', 'PXD046444', 'E45 H50 Y5', 'E5 H50 Y45'],
  ['astral', 'Orbitrap Astral DIA, 200 ng', 'PXD046444', 'E45 H50 Y5', 'E5 H50 Y45'],
];
const SPECIES: [string, string, string][] = [
  ['Homo sapiens', 'Human', '#2a78c2'], ['Saccharomyces cerevisiae', 'Yeast', '#d9831f'], ['Escherichia coli', 'E. coli', '#7c5ce0'],
];
const percent = (value: number | null | undefined) => value == null ? '–' : `${(100 * value).toFixed(2)} %`;
const TABS = ['latest', 'history', 'table', 'stages', 'quantification', 'usage'] as const;
type Tab = typeof TABS[number];

const pride = (pxd: string) => <a href={`https://www.ebi.ac.uk/pride/archive/projects/${pxd}`}>{pxd}</a>;
const openms = (row: Bench, previous?: Bench) => row.openms && <>
  <a href={`https://github.com/OpenMS/OpenMS/commit/${row.openms}`}>OpenMS {row.openms.slice(0, 7)}</a>
  {previous?.openms && previous.openms !== row.openms && <> · <a href={`https://github.com/OpenMS/OpenMS/compare/${previous.openms}...${row.openms}`}>changes</a></>}</>;

/** Ticks at 1, 2 or 5 times a power of 10 that cover [lo, hi]. */
function ticks(lo: number, hi: number, count = 4) {
  const raw = (hi - lo) / count || 1;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * power).find(s => s >= raw) ?? raw;
  const out = [];
  for (let v = Math.floor(lo / step) * step; ; v += step) {
    out.push(Number(v.toPrecision(12)));
    if (v >= hi) break;
  }
  return out;
}

/** One metric over the benchmarked engines, oldest on the left. */
function LineChart({title, rows, value, format, reference}: {
  title: string; rows: Bench[]; value: (row: Bench) => number | null | undefined; format: (v: number) => string; reference?: number;
}) {
  const points = rows.map((row, i) => ({row, i, v: value(row)})).filter((p): p is {row: Bench; i: number; v: number} => p.v != null);
  const W = 320, H = 170, L = 52, R = 12, T = 12, B = 30;
  const yTicks = ticks(0, Math.max(reference ?? 0, ...points.map(p => p.v), 1e-9) * 1.1);
  const yMax = yTicks[yTicks.length - 1];
  const x = (i: number) => rows.length < 2 ? (L + W - R) / 2 : L + (W - L - R) * i / (rows.length - 1);
  const y = (v: number) => H - B - (H - T - B) * v / yMax;
  return <figure className="stats-chart"><figcaption>{title}</figcaption>
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title}>
      {yTicks.map(t => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid"/>
        <text x={L - 6} y={y(t) + 3} textAnchor="end">{format(t)}</text></g>)}
      {reference != null && <line x1={L} x2={W - R} y1={y(reference)} y2={y(reference)} className="reference"/>}
      {rows.map((row, i) => <text key={i} x={x(i)} y={H - 10} textAnchor="middle">{row.engine.replace(/^0\.1\.0-/, '')}</text>)}
      <polyline points={points.map(p => `${x(p.i)},${y(p.v)}`).join(' ')} className="line"/>
      {points.map(p => <circle key={p.i} cx={x(p.i)} cy={y(p.v)} r={4}><title>{`${p.row.engine} (${p.row.date}): ${format(p.v)}`}</title></circle>)}
    </svg></figure>;
}

/** Box plot of the log2 ratios for each species, with the expected ratio as a diamond. */
function BoxPlot({row}: {row: Bench}) {
  const boxes = SPECIES.map(([name, label, color]) => ({label, color, b: row.quant[name]})).filter(s => s.b?.median != null);
  const values = boxes.flatMap(({b}) => [b.low ?? b.median!, b.high ?? b.median!, b.expected]);
  const xTicks = ticks(Math.min(...values) - 0.3, Math.max(...values) + 0.3, 6);
  const lo = xTicks[0], hi = xTicks[xTicks.length - 1];
  const W = 720, L = 90, R = 80, rowH = 52, T = 14, H = T + rowH * boxes.length + 40;
  const x = (v: number) => L + (W - L - R) * (v - lo) / (hi - lo);
  return <svg className="stats-boxplot" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Fold changes for each species">
    {xTicks.map(t => <g key={t}><line x1={x(t)} x2={x(t)} y1={T} y2={H - 34} className="grid"/>
      <text x={x(t)} y={H - 20} textAnchor="middle">{t.toFixed(1)}</text></g>)}
    {lo < 0 && hi > 0 && <line x1={x(0)} x2={x(0)} y1={T} y2={H - 34} className="reference"/>}
    <text x={(L + W - R) / 2} y={H - 3} textAnchor="middle">log2 ratio (mix A / mix B)</text>
    {boxes.map(({label, color, b}, i) => {
      const cy = T + rowH * i + rowH / 2;
      const tip = `${label}: median ${b.median} (expected ${b.expected}), middle 50 % ${b.q1} to ${b.q3}, ${b.protein_groups} protein groups`;
      return <g key={label} style={{color}}><title>{tip}</title>
        <text x={L - 12} y={cy + 4} textAnchor="end" className="label">{label}</text>
        {b.low != null && b.high != null && <><line x1={x(b.low)} x2={x(b.high)} y1={cy} y2={cy} className="whisker"/>
          <line x1={x(b.low)} x2={x(b.low)} y1={cy - 8} y2={cy + 8} className="whisker"/>
          <line x1={x(b.high)} x2={x(b.high)} y1={cy - 8} y2={cy + 8} className="whisker"/></>}
        {b.q1 != null && b.q3 != null && <rect x={x(b.q1)} y={cy - 14} width={Math.max(1, x(b.q3) - x(b.q1))} height={28} className="box"/>}
        <line x1={x(b.median!)} x2={x(b.median!)} y1={cy - 14} y2={cy + 14} className="whisker"/>
        <path d={`M${x(b.expected)} ${cy - 8} l8 8 l-8 8 l-8 -8z`} className="expected"/>
        <text x={W - R + 10} y={cy + 4} className="n">n={b.protein_groups.toLocaleString('en')}</text>
      </g>;
    })}
  </svg>;
}

/** How a metric of the latest result compares with the result before it. */
type Metric = {label: string; get: (row: Bench) => number | null | undefined; show: (v: number) => string;
  better: 'higher' | 'lower' | 'fdp'; diff: (a: number, b: number) => string};
const relative = (a: number, b: number) => `${a >= b ? '+' : '−'}${Math.abs(100 * (a - b) / b).toFixed(1)} %`;
const points = (a: number, b: number) => `${a >= b ? '+' : '−'}${Math.abs(100 * (a - b)).toFixed(2)} points`;
const METRICS: Metric[] = [
  {label: 'Precursors per run', get: r => r.precursors_per_run, show: v => number(v), better: 'higher', diff: relative},
  {label: 'Protein groups per run', get: r => r.protein_groups_per_run, show: v => number(v), better: 'higher', diff: relative},
  {label: 'Precursor FDP at 1 %', get: r => r.fdp_precursors_paired, show: percent, better: 'fdp', diff: points},
  {label: 'Protein group FDP at 1 %', get: r => r.fdp_protein_groups_combined, show: percent, better: 'fdp', diff: points},
  {label: 'Run time', get: r => r.wall_seconds, show: v => minutes(v), better: 'lower', diff: relative},
  {label: 'Peak memory', get: r => r.peak_memory_gb, show: v => `${v} GB`, better: 'lower', diff: relative},
  {label: 'CPU efficiency', get: r => r.cpu_efficiency, show: v => `${(100 * v).toFixed(0)} %`, better: 'higher', diff: points},
];

/**
 * Arrow for the change from the result before. Changes under 1 % (counts, time, memory) or under 0.05 points (FDP)
 * show as no change. Green is better and red is worse: more IDs, less time or memory, and an FDP closer to or under the
 * 1 % target. An FDP that moves but stays under 1 % is neither (blue).
 */
function Change({metric, now, before}: {metric: Metric; now: number; before: number | null | undefined}) {
  if (before == null) return <small className="stats-change none">No earlier result</small>;
  const fdp = metric.better === 'fdp';
  const same = fdp ? Math.abs(now - before) < 0.0005 : before === 0 ? now === 0 : Math.abs(now - before) / Math.abs(before) < 0.01;
  const over = (v: number) => Math.max(0, v - 0.01);
  const score = fdp ? over(before) - over(now) : metric.better === 'higher' ? now - before : before - now;
  const kind = same || score === 0 ? 'same' : score > 0 ? 'better' : 'worse';
  const arrow = same ? '●' : now > before ? '▲' : '▼';
  return <small className={`stats-change ${kind}`} title={`Before: ${metric.show(before)}`}>{arrow} {same ? 'No change' : metric.diff(now, before)}</small>;
}

function Latest({rows}: {rows: Bench[]}) {
  return <>{SETS.map(([set, title, pxd]) => {
    const list = rows.filter(row => row.set === set);
    const row = list[list.length - 1];
    const before = list[list.length - 2];
    return <div key={set} className="stats-bench"><h3>{title} · {pxd && pride(pxd)}</h3>
      {row ? <><p className="muted small">Engine {row.engine} · {openms(row, before)} · {row.date} · {row.runs} runs
        {before && <> · compared with {before.engine} ({before.date})</>}</p>
        <div className="stats-tiles">
          {METRICS.map(metric => {
            const value = metric.get(row);
            return <div key={metric.label}><span>{metric.label}</span><strong>{value == null ? '–' : metric.show(value)}</strong>
              {value != null && <Change metric={metric} now={value} before={before && metric.get(before)}/>}</div>;
          })}
        </div></> : <p className="muted small">No results yet.</p>}
    </div>;
  })}</>;
}

function History({rows}: {rows: Bench[]}) {
  return <>{SETS.map(([set, title, pxd]) => {
    const list = rows.filter(row => row.set === set);
    return <div key={set} className="stats-bench"><h3>{title} · {pride(pxd)}</h3>
      {list.length ? <div className="stats-charts">
        <LineChart title="Precursors per run" rows={list} value={r => r.precursors_per_run} format={v => v.toLocaleString('en')}/>
        <LineChart title="Protein groups per run" rows={list} value={r => r.protein_groups_per_run} format={v => v.toLocaleString('en')}/>
        <LineChart title="Precursor FDP at 1 % (entrapment)" rows={list} value={r => r.fdp_precursors_paired} format={v => `${(100 * v).toFixed(1)} %`} reference={0.01}/>
        <LineChart title="Run time (min, 6 runs)" rows={list} value={r => r.wall_seconds == null ? null : r.wall_seconds / 60} format={v => v.toFixed(0)}/>
        <LineChart title="Peak memory (GB)" rows={list} value={r => r.peak_memory_gb} format={v => v.toFixed(0)}/>
        <LineChart title="CPU efficiency (%)" rows={list} value={r => r.cpu_efficiency == null ? null : 100 * r.cpu_efficiency} format={v => v.toFixed(0)}/>
      </div> : <p className="muted small">No results yet.</p>}
    </div>;
  })}</>;
}

function Table({rows}: {rows: Bench[]}) {
  return <>{SETS.map(([set, title, pxd]) => {
    const list = rows.filter(row => row.set === set);
    return <div key={set} className="stats-bench"><h3>{title} · {pride(pxd)}</h3>
      {list.length ? <table className="stats-table"><thead><tr><th>Engine</th><th>Precursors per run</th><th>Protein groups per run</th>
        <th>Precursor FDP at 1 %</th><th>Protein group FDP</th><th>Median fold change (expected)</th><th>Time</th><th>Memory</th><th>CPU efficiency</th></tr></thead>
        <tbody>{list.map((row, i) => <tr key={row.engine + row.date}><td>{row.engine} <span className="muted">{row.date}</span>
          {row.openms && <div className="small">{openms(row, list[i - 1])}</div>}</td>
          <td>{number(row.precursors_per_run)}</td><td>{number(row.protein_groups_per_run)}</td><td>{percent(row.fdp_precursors_paired)}</td>
          <td>{percent(row.fdp_protein_groups_combined)}</td>
          <td>{SPECIES.map(([name, label]) => row.quant[name] && <div key={name}>{label} {row.quant[name].median?.toFixed(2) ?? '–'} ({row.quant[name].expected.toFixed(2)})</div>)}</td>
          <td>{row.wall_seconds == null ? '–' : minutes(row.wall_seconds)}</td><td>{row.peak_memory_gb == null ? '–' : `${row.peak_memory_gb} GB`}</td>
          <td>{row.cpu_efficiency == null ? '–' : `${(100 * row.cpu_efficiency).toFixed(0)} %`}</td></tr>).reverse()}</tbody></table>
        : <p className="muted small">No results yet.</p>}
    </div>;
  })}</>;
}

function Quantification({rows}: {rows: Bench[]}) {
  const [set, setSet] = useState(SETS[0][0]);
  const list = rows.filter(row => row.set === set);
  const [pick, setPick] = useState('');
  const row = list.find(r => `${r.engine} ${r.date}` === pick) ?? list[list.length - 1];
  const [, title, , mixA, mixB] = SETS.find(s => s[0] === set)!;
  return <div className="stats-bench">
    <div className="stats-pickers">
      <label>Benchmark set<select value={set} onChange={e => { setSet(e.target.value); setPick(''); }}>
        {SETS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
      <label>Engine<select value={row ? `${row.engine} ${row.date}` : ''} onChange={e => setPick(e.target.value)}>
        {[...list].reverse().map(r => <option key={r.engine + r.date} value={`${r.engine} ${r.date}`}>{r.engine} · {r.date}</option>)}</select></label>
    </div>
    {row ? <>
      <p className="muted small">{title}: {mixA} (mix A, 3 runs) against {mixB} (mix B, 3 runs). Protein groups of one species that pass
        the run 1 % FDR, with a value in at least 2 runs of each mix. Ratio of the mean intensities of the two mixes, no imputation
        and no normalization. Median coefficient of variation: {percent(row.median_cv_A)} in mix A, {percent(row.median_cv_B)} in mix B.</p>
      <div className="stats-legend">{SPECIES.map(([name, label, color]) => <span key={name}><i style={{background: color}}/>{label}</span>)}
        <span><b className="diamond"/>Expected ratio</span></div>
      <BoxPlot row={row}/>
      <p className="muted small">Boxes: middle 50 %. Line: median. Whiskers: the outermost values within 1.5 times the box width. Records
        made before box statistics were added show the median only. Hover over a row for the values.</p>
    </> : <p className="muted small">No results yet.</p>}
  </div>;
}

function Benchmarks({rows, tab}: {rows: Bench[] | null; tab: Tab}) {
  if (!rows) return <p className="muted small">Loading…</p>;
  return <section className="work-card stats-card stats-wide">
    <p className="muted small">Each released engine analyses three public human, yeast and E. coli mixes on one Codon node (AMD EPYC 9555,
      16 threads): 3 runs of each of two mixes, with the settings of the app. The FASTA has one shuffled entrapment protein for each
      protein, so the entrapment FDP shows how well the reported 1 % FDR holds. Run time and memory are from one run on a shared
      cluster. CPU efficiency is the CPU time divided by the run time times the threads: 100 % means that all threads were busy for
      the whole run.</p>
    {tab === 'latest' && <Latest rows={rows}/>}
    {tab === 'history' && <History rows={rows}/>}
    {tab === 'table' && <Table rows={rows}/>}
    {tab === 'stages' && <StageTimes rows={rows}/>}
    {tab === 'quantification' && <Quantification rows={rows}/>}
  </section>;
}

type Segment = {key: string; label: string; color: string};
const SET_PARTS: Segment[] = [
  {key: 'library', label: 'FASTA library', color: '#7c5ce0'}, {key: 'first', label: 'First pass (all runs)', color: '#2a78c2'},
  {key: 'cross', label: 'Cross-run pass (all runs)', color: '#20a39e'}, {key: 'reports', label: 'Quantification and reports', color: '#d9831f'},
  {key: 'other', label: 'Other (start, library loading, protein inference)', color: '#b8c4d2'},
];
const LIBRARY_PARTS: Segment[] = [
  {key: 'digest', label: 'Digestion and decoys', color: '#a08ae8'}, {key: 'prediction', label: 'RT and ion mobility prediction', color: '#7c5ce0'},
  {key: 'survey', label: 'Survey library', color: '#5a3fb8'}, {key: 'write', label: 'Final library (fragments)', color: '#3b2780'},
];
const RUN_PARTS: Segment[] = [
  {key: 'calibration', label: 'Calibration', color: '#8fc1ea'}, {key: 'search', label: 'Search', color: '#4f9bd9'},
  {key: 'scoring', label: 'Scoring', color: '#1f5f9e'}, {key: 'other', label: 'Other', color: '#c9d6e3'},
  {key: 'cross', label: 'Cross-run pass', color: '#20a39e'},
];

/** The whole set as wall time. With runs at the same time, the run passes are scaled to the time the runs took together. */
function setParts(row: Bench): Record<string, number> | null {
  const s = row.stages;
  if (!s?.library || !s.first_pass || row.wall_seconds == null) return null;
  const library = s.library.seconds, reports = s.reports?.seconds ?? 0;
  let first = s.first_pass.seconds * row.runs, cross = (s.cross_run?.seconds ?? 0) * row.runs;
  let other = row.wall_seconds - library - first - cross - reports;
  if ((s.parallel_runs ?? 1) > 1) {
    const runs = row.wall_seconds - library - reports;
    [first, cross, other] = [runs * first / (first + cross), runs * cross / (first + cross), 0];
  }
  return {library, first, cross, reports, other: Math.max(0, other)};
}

function StageBars({title, note, rows, segments, parts}: {
  title: string; note: string; rows: Bench[]; segments: Segment[]; parts: (row: Bench) => Record<string, number> | null | undefined;
}) {
  const [hover, setHover] = useState<{row: number; key: string; x: number; y: number} | null>(null);
  const data = rows.map(row => ({row, p: parts(row)})).filter((d): d is {row: Bench; p: Record<string, number>} => !!d.p);
  if (!data.length) return null;
  const total = (p: Record<string, number>) => segments.reduce((sum, s) => sum + (p[s.key] ?? 0), 0);
  const max = Math.max(...data.map(d => total(d.p)));
  const shown = hover && data[hover.row];
  return <div className="stats-stage">
    <h4>{title}</h4><p className="muted small">{note}</p>
    {data.map(({row, p}, index) => <div key={row.engine + row.date} className="stats-stage-row">
      <span>{row.engine}</span>
      <div onMouseLeave={() => setHover(null)}>{segments.filter(s => p[s.key] > 0).map(s => <i key={s.key}
        className={hover && hover.row === index && hover.key !== s.key ? 'dim' : ''} style={{width: `${100 * p[s.key] / max}%`, background: s.color}}
        onMouseMove={e => setHover({row: index, key: s.key, x: e.clientX, y: e.clientY})}/>)}</div>
      <b>{minutes(total(p))}</b>
    </div>)}
    <div className="stats-legend">{segments.map(s => <span key={s.key}><i style={{background: s.color, borderRadius: 2}}/>{s.label}</span>)}</div>
    {shown && <div className="stats-tooltip" role="tooltip" style={{left: Math.min(hover.x + 14, window.innerWidth - 300), top: hover.y + 14}}>
      <strong>{shown.row.engine} · {title}</strong>
      {segments.filter(s => shown.p[s.key] > 0).map(s => <div key={s.key} className={s.key === hover.key ? 'active' : ''}>
        <i style={{background: s.color}}/><span>{s.label}</span><b>{duration(shown.p[s.key])}</b>
        <em>{(100 * shown.p[s.key] / total(shown.p)).toFixed(0)} %</em></div>)}
      <div className="total"><i/><span>Total</span><b>{duration(total(shown.p))}</b><em/></div>
    </div>}
  </div>;
}

/** Seconds under 90 s, minutes above. */
const duration = (seconds: number) => seconds < 90 ? `${seconds.toFixed(0)} s` : `${(seconds / 60).toFixed(1)} min`;

function StageTimes({rows}: {rows: Bench[]}) {
  return <>
    <p className="muted small">Where the time goes, from the OpenDIA log of each benchmark. Hover over a bar part for its time and share.
      Newest engine first.</p>
    {SETS.map(([set, title, pxd]) => {
      const list = rows.filter(row => row.set === set && row.stages).reverse();
      const parallel = list.filter(r => (r.stages?.parallel_runs ?? 1) > 1).map(r => `${r.engine}: ${r.stages!.parallel_runs} runs at the same time`);
      return <div key={set} className="stats-bench"><h3>{title} · {pride(pxd)}</h3>
        {list.length ? <div className="stats-stages">
          <StageBars title="Whole set (6 runs)" rows={list} segments={SET_PARTS} parts={setParts}
            note={`Run time of the whole analysis.${parallel.length ? ` ${parallel.join('; ')}: the passes are scaled to the time the runs took together.` : ''}`}/>
          <StageBars title="FASTA library" rows={list} segments={LIBRARY_PARTS} parts={r => r.stages?.library}
            note="Made once for the set, before the runs are analysed."/>
          <StageBars title="One run (mean)" rows={list} segments={RUN_PARTS}
            parts={r => r.stages?.first_pass && {...r.stages.first_pass, cross: r.stages.cross_run?.seconds ?? 0}}
            note="First pass (calibration, then a search and scoring before and after the RT refinement) and the cross-run pass."/>
        </div> : <p className="muted small">No stage times yet.</p>}
      </div>;
    })}
  </>;
}

type Group = {key: string; analyses: number; installs: number};
type Results = {analyses: number; installs: number; runs: number | null; precursors_per_run: number | null; proteins: number | null;
  seconds_per_run: number | null; cpu_efficiency: number | null; peak_memory_gb: number | null};
type Summary = {
  updated: string; min_installs: number;
  totals: {analyses: number; installs: number; runs: number | null; since: string; seconds_per_run: number | null; cpu_efficiency: number | null; peak_memory_gb: number | null} | null;
  groups: Record<string, Group[]>; engines: (Results & {key: string})[]; datasets: (Results & {pxd: string; engine: string})[];
};

const LABELS: [string, string][] = [
  ['month', 'Analyses for each month'], ['app', 'App versions'], ['engine', 'Engine versions'], ['os', 'Operating systems'],
  ['mode', 'Desktop app, web app or command line'], ['formats', 'File formats'], ['reference', 'FASTA or spectral library'],
  ['outcome', 'Result'], ['error', 'Reasons for failed analyses'],
];
const NAMES: Record<string, string> = {ok: 'Completed', failed: 'Failed', fasta: 'FASTA', library: 'Spectral library', d: 'Bruker .d', raw: 'Thermo .raw', mzml: 'mzML',
  linux: 'Linux', macos: 'macOS', windows: 'Windows', desktop: 'Desktop app', web: 'Web app', cli: 'Command line'};
const nice = (key: string) => key.split(',').map(part => NAMES[part] ?? part.replace(/_/g, ' ')).join(' + ');
const number = (value: number | null) => value == null ? '–' : Math.round(value).toLocaleString('en');
const minutes = (seconds: number | null) => seconds == null ? '–' : `${(seconds / 60).toFixed(1)} min`;
const share = (value: number | null) => value == null ? '–' : `${Math.round(100 * value)} %`;
const gb = (value: number | null) => value == null ? '–' : `${value.toFixed(1)} GB`;
const mean = (value: number | null) => value == null ? '–' : value.toLocaleString('en', {maximumFractionDigits: 1});

function Bars({title, groups}: {title: string; groups: Group[]}) {
  const max = Math.max(1, ...groups.map(group => group.analyses));
  return <section className="work-card stats-card"><h2>{title}</h2>
    {groups.length ? groups.map(group => <div className="stats-bar" key={group.key}>
      <span>{nice(group.key)}</span>
      <div><i style={{width: `${100 * group.analyses / max}%`}}/></div>
      <strong>{number(group.analyses)}</strong>
    </div>) : <p className="muted small">Not enough data yet.</p>}
  </section>;
}

function ResultsTable({title, note, rows}: {title: string; note: string; rows: (Results & {label: React.ReactNode; id: string})[]}) {
  return <section className="work-card stats-card stats-wide"><h2>{title}</h2><p className="muted small">{note}</p>
    {rows.length ? <table className="stats-table"><thead><tr><th/><th>Analyses</th><th>Computers</th><th title="Mean number of runs in an analysis">Runs</th>
      <th>Precursors per run</th><th>Protein groups</th><th>Time per run</th><th title="CPU time over the wall time of the threads that OpenDIA used">CPU efficiency</th><th>Peak memory</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><td>{row.label}</td><td>{number(row.analyses)}</td><td>{number(row.installs)}</td><td>{mean(row.runs)}</td>
        <td>{number(row.precursors_per_run)}</td><td>{number(row.proteins)}</td><td>{minutes(row.seconds_per_run)}</td>
        <td>{share(row.cpu_efficiency)}</td><td>{gb(row.peak_memory_gb)}</td></tr>)}</tbody></table>
      : <p className="muted small">Not enough data yet.</p>}
  </section>;
}

function StatsPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [bench, setBench] = useState<Bench[] | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>(() => (TABS as readonly string[]).includes(location.hash.slice(1)) ? location.hash.slice(1) as Tab : 'latest');
  const show = (next: Tab) => { setTab(next); history.replaceState(null, '', `#${next}`); };
  useEffect(() => {
    // ?summary=URL and ?benchmarks=URL read from other places, for example `wrangler dev` or a local file.
    const query = new URLSearchParams(location.search);
    const url = query.get('summary') || SUMMARY_URL;
    fetch(url).then(response => response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)))
      .then(setSummary, (e: Error) => setError(e.message));
    fetch(query.get('benchmarks') || BENCHMARKS_URL).then(response => response.ok ? response.json() : [])
      .then(rows => setBench(Array.isArray(rows) ? rows : []), () => setBench([]));
  }, []);
  return <main className="content stats-page">
    <div className="page-head"><div>
      <p className="eyebrow">OPENDIA</p><h1>Usage and benchmarks</h1>
      <p>How well each OpenDIA release does on public benchmark data, and how OpenDIA is used, from the anonymous usage statistics that the app sends after each analysis. <a href="https://github.com/singjc/opendia-gui/blob/main/docs/TELEMETRY.md">What is sent</a> · <a href="https://github.com/singjc/opendia-gui/tree/main/benchmarks">How the benchmark works</a> · <a href="./">Open the web app</a></p>
    </div></div>
    <div className="stats-meta muted small">{bench ? `${bench.length} benchmark results · engine versions: ${[...new Set(bench.map(r => r.engine))].join(', ') || 'none'} · ${SETS.length} datasets` : ''}</div>
    <div className="stats-tabs" role="tablist">{TABS.map(t => <button key={t} type="button" role="tab" aria-selected={tab === t}
      className={tab === t ? 'active' : ''} onClick={() => show(t)}>{t[0].toUpperCase() + t.slice(1)}</button>)}</div>
    {tab !== 'usage' && <Benchmarks rows={bench} tab={tab}/>}
    {tab === 'usage' && <>
    <p className="muted small">Totals of the anonymous records that the app sends after each analysis, with different data, settings and computers.</p>
    {error && <p className="alert error" role="alert">Could not load the totals ({error}).</p>}
    {!summary && !error && <p className="muted small">Loading…</p>}
    {summary && <>
      <section className="stats-totals">
        <div className="work-card"><strong>{summary.totals ? number(summary.totals.analyses) : '–'}</strong><span>Analyses</span></div>
        <div className="work-card"><strong>{summary.totals ? number(summary.totals.runs) : '–'}</strong><span>Runs (files)</span></div>
        <div className="work-card"><strong>{summary.totals ? number(summary.totals.installs) : '–'}</strong><span>Computers</span></div>
        <div className="work-card"><strong>{summary.totals?.since ?? '–'}</strong><span>First record</span></div>
        <div className="work-card"><strong>{minutes(summary.totals?.seconds_per_run ?? null)}</strong><span>Mean time per run</span></div>
        <div className="work-card"><strong>{share(summary.totals?.cpu_efficiency ?? null)}</strong><span>Mean CPU efficiency</span></div>
        <div className="work-card"><strong>{gb(summary.totals?.peak_memory_gb ?? null)}</strong><span>Mean peak memory</span></div>
      </section>
      <div className="stats-grid">
        {LABELS.map(([name, title]) => <Bars key={name} title={title} groups={summary.groups[name] ?? []}/>)}
        <ResultsTable title="Results for each engine version" note="Completed analyses only. Mean of all computers, with different data and settings."
          rows={summary.engines.map(row => ({...row, id: row.key, label: row.key})).reverse()}/>
        <ResultsTable title="Public datasets" note="Analyses where the user gave a PRIDE / ProteomeXchange ID."
          rows={summary.datasets.map(row => ({...row, id: `${row.pxd} ${row.engine}`,
            label: <><a href={`https://www.ebi.ac.uk/pride/archive/projects/${row.pxd}`}>{row.pxd}</a> <span className="muted">engine {row.engine}</span></>})).reverse()}/>
      </div>
      <p className="muted small">A group shows only when at least {summary.min_installs} computers sent records for it. Public datasets and the totals show at any count. Time, CPU efficiency and memory are means of the completed analyses. CPU efficiency is the CPU time over the wall time of the threads that OpenDIA used. Updated {new Date(summary.updated).toLocaleString('en')}.</p>
    </>}
    </>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><StatsPage/></React.StrictMode>);
