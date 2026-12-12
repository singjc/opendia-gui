/** The prefilled prediction store (stored PeptDeep predictions for the human proteome): its state per instrument and
 * a download of the parts that are missing. Desktop: src-tauri/src/prediction_store.rs. Web: the worker. */
import {useCallback, useEffect, useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {Database, Download} from 'lucide-react';
import {installWorkerPredictionStore, storeInstallText, workerPredictionStore, type PredictionStoreStatus} from './webAnalysis.ts';

const gb = (bytes:number) => bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : `${Math.round(bytes / 1e6)} MB`;

/** The store of the OpenDIA in use, refreshed every second while a download runs. Null: no store (or older worker). */
export function usePredictionStore(isDesktop:boolean, executable:string, enabled:boolean, refreshKey = '') {
  const [status, setStatus] = useState<PredictionStoreStatus|null>(null);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    try {
      setStatus(isDesktop ? await invoke<PredictionStoreStatus>('prediction_store_status', {executable}) : await workerPredictionStore());
    } catch (reason) { setStatus(null); setError(String((reason as Error)?.message ?? reason)); }
  }, [isDesktop, executable]);
  useEffect(() => { if (enabled) void refresh(); }, [enabled, refresh, refreshKey]);
  const working = status?.install?.state === 'working';
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => { void refresh(); }, 1000);
    return () => window.clearInterval(timer);
  }, [working, refresh]);
  const install = useCallback(async (instruments:string[]) => {
    setError('');
    try {
      if (isDesktop) await invoke('install_prediction_store', {executable, instruments});
      else await installWorkerPredictionStore(instruments);
      await refresh();
    } catch (reason) { setError(String((reason as Error)?.message ?? reason)); }
  }, [isDesktop, executable, refresh]);
  return {status, error, working, install};
}

type Store = ReturnType<typeof usePredictionStore>;

/** Scientific settings > Library prediction: the store folder, each instrument with its state, and an Install button. */
export function PredictionStorePanel({store, busy, suggested = []}:{store:Store; busy:boolean; suggested?:string[]}) {
  const {status, error, working, install} = store;
  // Ticked at first: the instruments of the chosen runs.
  const [ticked, setChosen] = useState<Set<string>|null>(null);
  const chosen = ticked ?? new Set(suggested);
  if (!status?.available) return null;
  const items = status.instruments ?? [];
  const missing = items.filter(item => !item.installed);
  const picked = missing.filter(item => chosen.has(item.id));
  const progress = storeInstallText(status.install);
  return <div className="prediction-store">
    <h4><Database size={14}/> Prediction store</h4>
    <p className="muted small">Stored PeptDeep predictions for the human proteome (UniProt, OpenDIA's default digestion, NCE 30).
      A FASTA search takes them from the store instead of predicting them, and adds what it predicts. Other proteomes
      and settings still work: OpenDIA predicts what is not in the store.</p>
    <div className="prediction-store-items">
      {items.map(item => <label key={item.id} className="checkbox-row">
        <input type="checkbox" checked={item.installed || chosen.has(item.id)} disabled={item.installed || working || busy}
          onChange={event => setChosen(() => { const next = new Set(chosen); if (event.target.checked) next.add(item.id); else next.delete(item.id); return next; })}/>
        {item.label}<span className="muted small">{item.installed ? 'installed' : gb(item.size)}</span>
      </label>)}
    </div>
    {missing.length > 0 && <div className="engine-install-row">
      <button type="button" className="button secondary icon-and-text" disabled={!picked.length || working || busy} onClick={() => void install(picked.map(item => item.id))}
        title={busy ? 'Wait for the running analysis to finish.' : picked.length ? undefined : 'Tick the instruments of your data.'}>
        <Download size={15}/> {working ? 'Installing…' : picked.length ? `Install (${gb(picked.reduce((total, item) => total + item.size, 0))})` : 'Install'}
      </button>
    </div>}
    {working && status.install?.total ? <progress max={100} value={Math.min(100, Math.round((status.install.received ?? 0) / status.install.total * 100))} aria-label="Prediction store download"/> : null}
    {progress && <small className={status.install?.state === 'failed' ? 'field-foot engine-install-error' : 'field-foot'}>{progress}</small>}
    {error && <small className="field-foot engine-install-error">{error}</small>}
    {status.root && <small className="field-foot">Folder: <code>{status.root}</code></small>}
  </div>;
}

/** Under the FASTA input: when the runs' instrument is not in the store yet, offer it (one click). */
export function PredictionStoreHint({store, needed, busy}:{store:Store; needed:string[]; busy:boolean}) {
  const {status, working, install, error} = store;
  if (!status?.available || !needed.length) return null;
  const missing = (status.instruments ?? []).filter(item => needed.includes(item.id) && !item.installed);
  if (working) return <small className="field-foot" role="status">{storeInstallText(status.install)}</small>;
  if (status.install?.state === 'failed') return <small className="field-foot engine-install-error">{storeInstallText(status.install)}</small>;
  if (!missing.length) return <small className="field-foot store-hint"><Database size={12}/> Prediction store installed for {(status.instruments ?? []).filter(item => needed.includes(item.id)).map(item => item.label).join(' and ')}: human peptides come from the store.</small>;
  const size = missing.reduce((total, item) => total + item.size, 0);
  return <small className="field-foot store-hint"><Database size={12}/> Human proteome? The prediction store for {missing.map(item => item.label).join(' and ')} saves
    predicting most peptides in the first search.
    <button type="button" className="button secondary small-btn" disabled={busy} onClick={() => void install(missing.map(item => item.id))}>Download it ({gb(size)})</button>
    {error && <span className="engine-install-error"> {error}</span>}</small>;
}
