// The public page with OpenDIA usage totals (stats.html). It reads only the totals from the Worker.
import React, {useEffect, useState} from 'react';
import {createRoot} from 'react-dom/client';
import './styles.css';

const SUMMARY_URL = 'https://opendia-telemetry.opendia.workers.dev/summary';
const BENCHMARKS_URL = 'https://raw.githubusercontent.com/singjc/opendia-gui/main/benchmarks/results.json';

type Bench = {
  set: string; engine: string; openms?: string | null; date: string; runs: number; precursors_per_run: number; protein_groups_per_run: number;
  fdp_precursors_paired: number | null; fdp_protein_groups_combined: number | null; wall_seconds?: number; peak_memory_gb?: number;
  quant: Record<string, {expected: number; median: number | null; protein_groups: number}>;
};
const SETS: [string, string, string][] = [
  ['diapasef', 'timsTOF Pro diaPASEF', 'PXD028735'],
  ['exploris', 'Orbitrap Exploris 480 DIA', 'PXD046444'],
  ['astral', 'Orbitrap Astral DIA, 200 ng', 'PXD046444'],
];
const SHORT: Record<string, string> = {'Homo sapiens': 'Human', 'Saccharomyces cerevisiae': 'Yeast', 'Escherichia coli': 'E. coli'};
const percent = (value: number | null) => value == null ? '–' : `${(100 * value).toFixed(2)} %`;

function Benchmarks({rows}: {rows: Bench[] | null}) {
  return <section className="work-card stats-card stats-wide"><h2>Benchmarks</h2>
    <p className="muted small">Each released engine analyses three public human, yeast and E. coli mixes: 3 runs of each of two
      mixes, with the same settings as the app. The FASTA has one shuffled entrapment protein for each protein, so the
      entrapment FDP shows how well the reported 1 % FDR holds. The fold changes are log2 of mix A over mix B (expected value
      in brackets).</p>
    {!rows ? <p className="muted small">Loading…</p> : SETS.map(([set, title, pxd]) => {
      const list = rows.filter(row => row.set === set);
      return <div key={set} className="stats-bench">
        <h3>{title} <a href={`https://www.ebi.ac.uk/pride/archive/projects/${pxd}`}>{pxd}</a></h3>
        {list.length ? <table className="stats-table"><thead><tr><th>Engine</th><th>Precursors per run</th><th>Protein groups per run</th>
          <th>Precursor FDP at 1 %</th><th>Fold change (expected)</th><th>Time</th><th>Memory</th></tr></thead>
          <tbody>{list.map((row, i) => <tr key={row.engine + row.date}><td>{row.engine} <span className="muted">{row.date}</span>
            {row.openms && <div className="small"><a href={`https://github.com/OpenMS/OpenMS/commit/${row.openms}`}>OpenMS {row.openms.slice(0, 7)}</a>
              {list[i - 1]?.openms && list[i - 1].openms !== row.openms && <> · <a href={`https://github.com/OpenMS/OpenMS/compare/${list[i - 1].openms}...${row.openms}`}>changes</a></>}</div>}</td>
            <td>{number(row.precursors_per_run)}</td><td>{number(row.protein_groups_per_run)}</td><td>{percent(row.fdp_precursors_paired)}</td>
            <td>{Object.entries(row.quant).map(([name, q]) => <div key={name}>{SHORT[name] ?? name} {q.median?.toFixed(2) ?? '–'} ({q.expected.toFixed(2)})</div>)}</td>
            <td>{row.wall_seconds == null ? '–' : minutes(row.wall_seconds)}</td><td>{row.peak_memory_gb == null ? '–' : `${row.peak_memory_gb} GB`}</td></tr>)}</tbody></table>
          : <p className="muted small">No results yet.</p>}
      </div>;
    })}
  </section>;
}

type Group = {key: string; analyses: number; installs: number};
type Results = {analyses: number; installs: number; precursors_per_run: number | null; proteins: number | null; seconds_per_run: number | null};
type Summary = {
  updated: string; min_installs: number; totals: {analyses: number; installs: number; since: string} | null;
  groups: Record<string, Group[]>; engines: (Results & {key: string})[]; datasets: (Results & {pxd: string; engine: string})[];
};

const LABELS: [string, string][] = [
  ['month', 'Analyses for each month'], ['app', 'App versions'], ['engine', 'Engine versions'], ['os', 'Operating systems'],
  ['mode', 'Desktop app or web app'], ['formats', 'File formats'], ['reference', 'FASTA or spectral library'],
  ['outcome', 'Result'], ['error', 'Reasons for failed analyses'],
];
const NAMES: Record<string, string> = {ok: 'Completed', failed: 'Failed', fasta: 'FASTA', library: 'Spectral library', d: 'Bruker .d', raw: 'Thermo .raw', mzml: 'mzML',
  linux: 'Linux', macos: 'macOS', windows: 'Windows', desktop: 'Desktop app', web: 'Web app'};
const nice = (key: string) => key.split(',').map(part => NAMES[part] ?? part.replace(/_/g, ' ')).join(' + ');
const number = (value: number | null) => value == null ? '–' : Math.round(value).toLocaleString('en');
const minutes = (seconds: number | null) => seconds == null ? '–' : `${(seconds / 60).toFixed(1)} min`;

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
    {rows.length ? <table className="stats-table"><thead><tr><th/><th>Analyses</th><th>Computers</th><th>Precursors per run</th><th>Protein groups</th><th>Time per run</th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><td>{row.label}</td><td>{number(row.analyses)}</td><td>{number(row.installs)}</td>
        <td>{number(row.precursors_per_run)}</td><td>{number(row.proteins)}</td><td>{minutes(row.seconds_per_run)}</td></tr>)}</tbody></table>
      : <p className="muted small">Not enough data yet.</p>}
  </section>;
}

function StatsPage() {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [bench, setBench] = useState<Bench[] | null>(null);
  const [error, setError] = useState('');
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
    <Benchmarks rows={bench}/>
    <h2 className="stats-heading">Usage</h2>
    {error && <p className="alert error" role="alert">Could not load the totals ({error}).</p>}
    {!summary && !error && <p className="muted small">Loading…</p>}
    {summary && <>
      <section className="stats-totals">
        <div className="work-card"><strong>{summary.totals ? number(summary.totals.analyses) : '–'}</strong><span>Analyses</span></div>
        <div className="work-card"><strong>{summary.totals ? number(summary.totals.installs) : '–'}</strong><span>Computers</span></div>
        <div className="work-card"><strong>{summary.totals?.since ?? '–'}</strong><span>First record</span></div>
      </section>
      <div className="stats-grid">
        {LABELS.map(([name, title]) => <Bars key={name} title={title} groups={summary.groups[name] ?? []}/>)}
        <ResultsTable title="Results for each engine version" note="Completed analyses only. Mean of all computers, with different data and settings."
          rows={summary.engines.map(row => ({...row, id: row.key, label: row.key}))}/>
        <ResultsTable title="Public datasets" note="Analyses where the user gave a PRIDE / ProteomeXchange ID."
          rows={summary.datasets.map(row => ({...row, id: `${row.pxd} ${row.engine}`,
            label: <><a href={`https://www.ebi.ac.uk/pride/archive/projects/${row.pxd}`}>{row.pxd}</a> <span className="muted">engine {row.engine}</span></>}))}/>
      </div>
      <p className="muted small">A group shows only when at least {summary.min_installs} computers sent records for it. Updated {new Date(summary.updated).toLocaleString('en')}.</p>
    </>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><StatsPage/></React.StrictMode>);
