/** Tells the user about a newer app, opendia-worker or engine (src/updates.ts). */
import {useEffect, useState} from 'react';
import {ArrowUpCircle, X} from 'lucide-react';
import {APP_RELEASE_CACHE, cachedDaily, latestAppRelease, updateNotices, type AppRelease, type UpdateNotice, type UpdateSettings} from './updates.ts';
import {connectWorker, engineInstallText, installLatestEngine, latestEngineRelease, updateLocalWorker, workerUpdateText, type LatestEngine, type LocalWorkerStatus} from './webAnalysis.ts';
import {appUpdateSupported, installAppUpdate} from './appUpdate.ts';

export function useUpdateNotices({isDesktop, workerInfo, settings}: {isDesktop: boolean; workerInfo: LocalWorkerStatus | null; settings: UpdateSettings}): UpdateNotice[] {
  const [app, setApp] = useState<AppRelease | null>(null);
  const [engine, setEngine] = useState<LatestEngine | null>(null);
  // OPENDIA_NO_UPDATE_CHECK=1 on the worker's computer turns the check off there.
  const allowed = settings.enabled && (isDesktop || workerInfo?.updateCheck !== false);
  const wantApp = allowed && (isDesktop || !!workerInfo?.workerVersion);
  const platform = !isDesktop && workerInfo?.engineVersion ? workerInfo.enginePlatform ?? 'unknown' : null;
  const wantEngine = allowed && !!platform;
  useEffect(() => {
    if (!wantApp) return;
    let live = true;
    void cachedDaily(APP_RELEASE_CACHE, () => latestAppRelease()).then(value => { if (live) setApp(value); });
    return () => { live = false; };
  }, [wantApp]);
  useEffect(() => {
    if (!wantEngine) return;
    let live = true;
    void cachedDaily(`opendia-update-engine-v1-${platform}`, () => latestEngineRelease()).then(value => { if (live) setEngine(value); });
    return () => { live = false; };
  }, [wantEngine, platform]);
  if (!allowed) return [];
  return updateNotices({isDesktop, appVersion: __APP_VERSION__, app: wantApp ? app : null, workerVersion: workerInfo?.workerVersion,
    engineVersion: workerInfo?.engineVersion, engine: wantEngine ? engine : null, dismissed: settings.dismissed});
}

const TEXT: Record<UpdateNotice['kind'], (n: UpdateNotice) => string> = {
  app: n => `OpenDIA ${n.version} is available. You have ${n.installed}.`,
  worker: n => `A new opendia-worker (${n.version}) is available. This computer runs ${n.installed}.`,
  engine: n => `The OpenDIA engine ${n.version} is available. This computer has ${n.installed}.`,
};

export function UpdateBanner({desktop = false, notices, settings, onSettings, workerInfo, onStatus, busy}: {
  desktop?: boolean; notices: UpdateNotice[]; settings: UpdateSettings; onSettings: (s: UpdateSettings) => void;
  workerInfo: LocalWorkerStatus | null; onStatus: (info: LocalWorkerStatus) => void; busy: boolean;
}) {
  const [error, setError] = useState('');
  const [selfUpdate, setSelfUpdate] = useState(false);
  const [appProgress, setAppProgress] = useState('');
  const install = workerInfo?.engineInstall;
  const working = install?.state === 'working';
  const workerUpdate = workerInfo?.workerUpdate;
  // While the worker restarts, the last status says "restarting" until the new worker answers.
  const [workerBusy, setWorkerBusy] = useState(false);
  const workerWorking = workerBusy || workerUpdate?.state === 'working' || workerUpdate?.state === 'restarting';
  const appNotice = desktop && notices.some(n => n.kind === 'app');
  useEffect(() => {
    if (!appNotice) return;
    let live = true;
    void appUpdateSupported().then(ok => { if (live) setSelfUpdate(ok); });
    return () => { live = false; };
  }, [appNotice]);
  // Follow the engine download; the worker switches to the new engine when it is done.
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => { void connectWorker().then(onStatus).catch(() => {}); }, 1000);
    return () => window.clearInterval(timer);
  }, [working, onStatus]);
  useEffect(() => {
    if (!workerWorking) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      void connectWorker().then(info => {
        onStatus(info);
        if (info.workerUpdate?.state !== 'working' && info.workerUpdate?.state !== 'restarting') setWorkerBusy(false);
      }).catch(() => {
        if (Date.now() - started < 120_000) return;
        setWorkerBusy(false);
        setError('OpenDIA did not come back after the update. On that computer, run "opendia-worker status", or "opendia-worker start" to start it again.');
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [workerWorking, onStatus]);
  if (!notices.length) return null;
  async function updateWorker() {
    setError('');
    setWorkerBusy(true);
    try { await updateLocalWorker(); } catch (e) { setWorkerBusy(false); setError((e as Error).message); }
  }
  async function updateEngine() {
    setError('');
    try { await installLatestEngine(); onStatus(await connectWorker()); } catch (e) { setError((e as Error).message); }
  }
  async function updateApp() {
    setError('');
    try { await installAppUpdate(setAppProgress); } catch (e) { setAppProgress(''); setSelfUpdate(false); setError(`The update could not be installed: ${(e as Error).message ?? e}. Use Download instead.`); }
  }
  const progress = engineInstallText(install);
  return <div className="update-banner" role="status">
    {notices.map(n => <div className="update-row" key={n.id}>
      <ArrowUpCircle size={17}/><span>{TEXT[n.kind](n)}</span>
      <a className="text-button" href={n.url} target="_blank" rel="noopener noreferrer">What is new</a>
      {n.kind === 'worker' && workerInfo?.workerSelfUpdate
        ? <button type="button" className="button secondary small-btn" disabled={busy || workerWorking || working} title={busy ? 'Wait for the running analysis to finish.' : undefined}
          onClick={() => void updateWorker()}>{workerWorking ? 'Updating…' : 'Update now'}</button>
        : n.kind === 'engine'
        ? <button type="button" className="button secondary small-btn" disabled={busy || working} title={busy ? 'Wait for the running analysis to finish.' : undefined}
          onClick={() => void updateEngine()}>{working ? 'Updating…' : 'Update now'}</button>
        : n.kind === 'app' && selfUpdate
          ? <button type="button" className="button secondary small-btn" disabled={busy || !!appProgress} title={busy ? 'Wait for the running analysis to finish.' : undefined}
            onClick={() => void updateApp()}>{appProgress ? 'Updating…' : 'Install and restart'}</button>
          : <a className="button secondary small-btn" href={n.url} target="_blank" rel="noopener noreferrer">Download</a>}
      <button type="button" className="update-close" title="Hide until the next version" onClick={() => onSettings({...settings, dismissed: [...settings.dismissed, n.id]})}><X size={15}/></button>
    </div>)}
    {(working || install?.state === 'failed') && progress && <small>{progress}</small>}
    {appProgress && <small>{appProgress}</small>}
    {workerUpdate && workerUpdate.state !== 'idle' && <small className={workerUpdate.state === 'failed' ? 'engine-install-error' : undefined}>{workerUpdateText(workerUpdate)}</small>}
    {error && <small className="engine-install-error">{error}</small>}
    {notices.length > 0 && <button type="button" className="text-button" onClick={() => onSettings({...settings, enabled: false})}>Do not check for updates</button>}
  </div>;
}
