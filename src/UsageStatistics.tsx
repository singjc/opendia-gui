import {useState} from 'react';
import {BarChart3, ChevronDown, X} from 'lucide-react';
import {normalizePxd, STATS_PAGE_URL, validPxd, type TelemetryRecord, type TelemetrySettings} from './telemetry.ts';
import type {UpdateSettings} from './updates.ts';

const WHAT = 'the number of identifications, run time, memory, settings such as the enzyme, and the type of computer';
const NEVER = 'It never sends file names, folder paths, sequences or protein names.';

/** Shown once: statistics are on until the user turns them off. */
export function UsageNotice({settings, onChange, onDetails}: {settings: TelemetrySettings; onChange: (s: TelemetrySettings) => void; onDetails: () => void}) {
  if (settings.noticeSeen || !settings.enabled) return null;
  const close = (enabled: boolean) => onChange({...settings, enabled, noticeSeen: true});
  return <div className="alert info usage-notice" role="status"><BarChart3 size={19}/>
    <span>After each analysis, OpenDIA sends anonymous usage statistics to its developers: {WHAT}. {NEVER} <button type="button" className="text-button" onClick={onDetails}>What is sent</button></span>
    <button type="button" className="text-button" onClick={() => close(false)}>Turn off</button>
    <button type="button" title="Keep usage statistics on" onClick={() => close(true)}><X size={16}/></button>
  </div>;
}

export function UsageStatistics({settings, onChange, disabledHere, record, sent, open, setOpen, updates, onUpdates}: {
  settings: TelemetrySettings; onChange: (s: TelemetrySettings) => void; disabledHere: boolean;
  record: TelemetryRecord; sent: boolean; open: boolean; setOpen: (open: boolean) => void;
  updates: UpdateSettings; onUpdates: (s: UpdateSettings) => void;
}) {
  const [pxd, setPxd] = useState(settings.pxd);
  const on = settings.enabled && !disabledHere;
  return <section className="work-card below-card" id="usage-statistics">
    <button className="expander" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
      <div><BarChart3 size={18}/><span><strong>Usage statistics</strong><small>{on ? 'On: anonymous counts help us improve OpenDIA' : 'Off'}</small></span></div>
      <ChevronDown className={open ? 'rotated' : ''} size={19}/></button>
    {open && <div className="advanced-body">
      <p className="muted small">After each analysis, OpenDIA sends {WHAT}. {NEVER} The IP address is not stored.</p>
      <label className="checkrow"><input type="checkbox" checked={on} disabled={disabledHere} onChange={e => onChange({...settings, enabled: e.target.checked, noticeSeen: true})}/>
        <span>Send anonymous usage statistics</span></label>
      {disabledHere && <small className="field-foot">Turned off on this computer by DO_NOT_TRACK or OPENDIA_TELEMETRY=0.</small>}
      <label className="field">PRIDE / ProteomeXchange ID (optional)
        <input value={pxd} placeholder="PXD012345" spellCheck={false} disabled={!on} aria-invalid={!validPxd(pxd)}
          onChange={e => { setPxd(e.target.value); if (validPxd(e.target.value)) onChange({...settings, pxd: normalizePxd(e.target.value)}); }}/></label>
      <small className="field-foot">{validPxd(pxd) ? 'Only for public data, or data that you will make public. The ID lets us compare results on the same dataset. It stays set for the next analyses.' : 'Use PXD and 6 digits, for example PXD017703.'}</small>
      <details><summary>What is sent</summary>
        <small>{sent ? 'The record of the last analysis:' : 'An example from the current settings. The counts, run time and memory are added when the analysis ends.'}</small>
        <pre className="history-log">{JSON.stringify(record, null, 2)}</pre></details>
      <button type="button" className="text-button" onClick={() => onChange({...settings, installId: crypto.randomUUID()})}>Make a new install ID</button>
      <a className="text-button" href={STATS_PAGE_URL} target="_blank" rel="noopener noreferrer">Open the Usage and benchmarks page</a>
      <small className="field-foot">The install ID is random. It shows that records come from the same computer, not whose computer it is.</small>
      <label className="checkrow"><input type="checkbox" checked={updates.enabled} onChange={e => onUpdates({...updates, enabled: e.target.checked})}/>
        <span>Check for new OpenDIA versions</span></label>
      <small className="field-foot">At most once a day, the app asks GitHub for the newest release. It sends nothing about you or your data.</small>
    </div>}
  </section>;
}
