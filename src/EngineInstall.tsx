/** Web version: install or update the OpenDIA engine from the latest release, through the local worker. */
import {useEffect, useState} from 'react';
import {Download} from 'lucide-react';
import {connectWorker, engineInstallText, engineOffer, installLatestEngine, latestEngineRelease, type LatestEngine, type LocalWorkerStatus} from './webAnalysis.ts';

export function EngineInstallPanel({info, onStatus, busy}:{info:LocalWorkerStatus; onStatus:(info:LocalWorkerStatus)=>void; busy:boolean}) {
  const [latest, setLatest] = useState<LatestEngine|null>(null);
  const [lookupError, setLookupError] = useState('');
  const [startError, setStartError] = useState('');
  const install = info.engineInstall;
  const working = install?.state === 'working';

  useEffect(() => {
    let active = true;
    latestEngineRelease().then(release => { if (active) setLatest(release); })
      .catch((error:Error) => { if (active) setLookupError(error.message); });
    return () => { active = false; };
  }, [info.engineVersion]);

  // Follow the download while it runs; the worker switches to the new OpenDIA when it is done.
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => { void connectWorker().then(onStatus).catch(() => {}); }, 1000);
    return () => window.clearInterval(timer);
  }, [working, onStatus]);

  // The prediction store comes per instrument: install only what this computer's data needs, add the other later.
  const storeItems = info.predictionStore?.instruments ?? [
    {id: 'timsTOF', label: 'Bruker timsTOF (.d)', installed: false, size: 0},
    {id: 'QE', label: 'Thermo Orbitrap (.raw)', installed: false, size: 0},
  ];
  const [chosen, setChosen] = useState<Set<string>|null>(null);
  // Default: the instruments already in the store, else all.
  const picked = chosen ?? new Set(storeItems.some(item => item.installed) ? storeItems.filter(item => item.installed).map(item => item.id) : storeItems.map(item => item.id));
  const engineCurrent = Boolean(info.engineInstalled && latest && info.engineVersion === latest.version);
  const toAdd = storeItems.filter(item => picked.has(item.id) && !item.installed);
  let offer = engineOffer(info, latest);
  if (engineCurrent && info.predictionStore?.available) {
    offer = toAdd.length ? {label: `Add the prediction store for ${toAdd.map(item => item.label.replace(/ \(.*/, '')).join(' and ')}`, enabled: true}
      : {label: 'OpenDIA is up to date', enabled: false};
  }
  const showStore = !working && (!info.engineInstalled || !engineCurrent || info.predictionStore?.available);
  const progress = engineInstallText(install);
  const percent = working && (install?.phase === 'downloading' || install?.phase === 'store-downloading') && install.total ? Math.min(100, Math.round((install.received ?? 0) / install.total * 100)) : null;

  async function start() {
    setStartError('');
    try {
      await installLatestEngine([...picked]);
      onStatus(await connectWorker());
    } catch (error) { setStartError((error as Error).message); }
  }

  return <div className="engine-install" aria-live="polite">
    {!info.engineInstalled && !working && <p className="engine-install-note">
      OpenDIA is not installed on this computer yet. Install it to run analyses: it is downloaded
      {latest?.size ? ` (${Math.round(latest.size / 1024 / 1024)} MB)` : ''} from the OpenDIA releases and also added to your PATH, so the <code>OpenDIA</code> command works in a terminal.
    </p>}
    {showStore && <fieldset className="engine-install-store">
      <legend>Prediction store (stored PeptDeep predictions: the first FASTA search does not have to predict them)</legend>
      {storeItems.map(item => <label key={item.id} className="checkbox-row">
        <input type="checkbox" checked={item.installed || picked.has(item.id)} disabled={item.installed || busy}
          onChange={event => { const next = new Set(picked); if (event.target.checked) next.add(item.id); else next.delete(item.id); setChosen(next); }}/>
        {item.label}{item.installed ? ': installed' : item.size ? ` (${Math.round(item.size / 1e6)} MB)` : ''}
      </label>)}
      {info.predictionStore?.root && <small className="field-foot">In {info.predictionStore.root}</small>}
    </fieldset>}
    <div className="engine-install-row">
      <button type="button" className={info.engineInstalled ? 'button secondary icon-and-text' : 'button primary icon-and-text'}
        disabled={!offer.enabled || working || busy} onClick={() => void start()}
        title={busy ? 'Wait for the running analysis to finish.' : undefined}>
        <Download size={16}/> {working ? 'Installing…' : offer.label}
      </button>
      {info.engineInstalled && info.engineVersion && <small className="field-foot">Installed: OpenDIA {info.engineVersion}</small>}
    </div>
    {percent !== null && <progress max={100} value={percent} aria-label="OpenDIA download progress"/>}
    {progress && <small className={install?.state === 'failed' || install?.store?.state === 'failed' ? 'field-foot engine-install-error' : 'field-foot'}>{progress}</small>}
    {startError && <small className="field-foot engine-install-error">{startError}</small>}
    {lookupError && !info.engineInstalled && <small className="field-foot engine-install-error">Could not check for the latest OpenDIA: {lookupError}</small>}
  </div>;
}
