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

  const offer = engineOffer(info, latest);
  const progress = engineInstallText(install);
  const percent = working && (install?.phase === 'downloading' || install?.phase === 'store-downloading') && install.total ? Math.min(100, Math.round((install.received ?? 0) / install.total * 100)) : null;

  async function start() {
    setStartError('');
    try {
      await installLatestEngine();
      onStatus(await connectWorker());
    } catch (error) { setStartError((error as Error).message); }
  }

  return <div className="engine-install" aria-live="polite">
    {!info.engineInstalled && !working && <p className="engine-install-note">
      OpenDIA is not installed on this computer yet. Install it to run analyses: it is downloaded
      {latest?.size ? ` (${Math.round(latest.size / 1024 / 1024)} MB)` : ''} from the OpenDIA releases and also added to your PATH, so the <code>OpenDIA</code> command works in a terminal.
    </p>}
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
