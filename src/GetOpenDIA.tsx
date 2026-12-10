/**
 * Web version, not connected: install and start OpenDIA on this computer with one step (src/getOpenDIA.ts), and
 * connect this page to an OpenDIA that already runs here.
 */
import {useEffect, useState, type MouseEvent} from 'react';
import {CheckCircle2, ClipboardCopy, Download, Link2, Server} from 'lucide-react';
import {desktopDownload, detectOs, installCommand} from './getOpenDIA.ts';
import {APP_RELEASE_CACHE, cachedDaily, latestAppRelease, RELEASES_PAGE, type AppRelease} from './updates.ts';
import {WORKER_STORE} from './workerLink.ts';

const SCRIPT_SOURCE = 'https://github.com/singjc/opendia-gui/blob/main/public/install.sh';
// opendia-worker takes the first free port from 8765.
const PORTS = [8765, 8766, 8767];
/** Set when this browser installed or used OpenDIA on this computer: the page then looks for it at once. */
const USED = 'opendia-local-used';

type Found = {port: number; pair: boolean};
async function findRunning(): Promise<Found | null> {
  for (const port of PORTS) {
    try {
      const reply = await fetch(`http://127.0.0.1:${port}/api/local/health`, {cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(2000)});
      const health = reply.ok ? await reply.json() as {service?: string; pair?: boolean} : {};
      if (health.service === 'OpenDIA localhost worker') return {port, pair: health.pair === true};
    } catch { /* not running on this port */ }
  }
  return null;
}
const markUsed = () => { try { window.localStorage.setItem(USED, '1'); } catch { /* private mode */ } };

export function GetOpenDIA({onOtherComputer, hadLink}: {onOtherComputer: () => void; hadLink: boolean}) {
  const os = detectOs();
  const [copied, setCopied] = useState(false);
  // Look for OpenDIA on this computer only after the user starts the install, or when this browser used it before:
  // the first request to 127.0.0.1 can make the browser ask for permission ("apps on your device"), which should
  // not appear for people who only look around.
  const [watching, setWatching] = useState(() => hadLink || window.localStorage.getItem(USED) === '1');
  const [found, setFound] = useState<Found | null>(null);
  const [pairing, setPairing] = useState<'idle' | 'opened' | 'failed'>('idle');
  const command = installCommand(window.location.href);

  // The page makes no request to other sites until the user asks: the newest release is looked up on click.
  async function downloadDesktop(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    const release = await cachedDaily<AppRelease | null>(APP_RELEASE_CACHE, () => latestAppRelease()).catch(() => null);
    window.location.assign(desktopDownload(release, os)?.url ?? `${RELEASES_PAGE}/latest`);
  }
  useEffect(() => {
    if (!watching || found) return;
    let live = true;
    const started = Date.now();
    const look = () => void findRunning().then(result => { if (live && result) { markUsed(); setFound(result); } });
    look();
    const timer = window.setInterval(() => { if (Date.now() - started > 15 * 60_000) window.clearInterval(timer); else look(); }, 3000);
    return () => { live = false; window.clearInterval(timer); };
  }, [watching, found]);
  // Another tab got the key (the link that OpenDIA opened): connect this tab too.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === WORKER_STORE && event.newValue) window.location.reload(); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  async function copy() {
    try { await navigator.clipboard.writeText(command); setCopied(true); } catch { setCopied(false); }
    markUsed();
    setWatching(true);
  }
  async function connect(port: number) {
    try {
      const reply = await fetch(`http://127.0.0.1:${port}/api/local/pair`, {method: 'POST', cache: 'no-store', credentials: 'omit'});
      setPairing(reply.ok && (await reply.json() as {opened?: boolean}).opened ? 'opened' : 'failed');
    } catch { setPairing('failed'); }
  }

  const desktopLink = <a className="button secondary small-btn" href={`${RELEASES_PAGE}/latest`} onClick={event => void downloadDesktop(event)}>
    <Download size={15}/> Download the desktop app{{windows: ' (Windows installer)', macos: ' (.dmg)', linux: ' (AppImage)', other: ''}[os]}</a>;
  const otherComputer = <button type="button" className="text-button get-other" onClick={onOtherComputer}><Server size={14}/> Use OpenDIA on another computer (workstation or cluster)</button>;

  if (found) return <section className="work-card get-opendia" aria-live="polite">
    <h2><CheckCircle2 size={18} className="get-ok"/> OpenDIA is running on this computer</h2>
    <p>It runs on port {found.port}. Connect this page to it to run analyses.</p>
    {found.pair && pairing !== 'failed'
      ? <p><button type="button" className="button small-btn" disabled={pairing === 'opened'} onClick={() => void connect(found.port)}><Link2 size={15}/> Connect this page</button>
        {pairing === 'opened' && <span className="get-note"> OpenDIA opened the app in a new tab. This tab connects too.</span>}</p>
      : <p>Run <code>opendia-worker status</code> in a terminal, then open the web app link that it shows
        (<code>{window.location.origin}{window.location.pathname}#worker=…&amp;key=…</code>). Or{' '}
        <button type="button" className="text-button" onClick={onOtherComputer}>paste the link here</button>.</p>}
    <small className="field-foot">The browser keeps the connection for the next visit. When OpenDIA starts again, it has a new key and you connect again.</small>
  </section>;

  return <section className="work-card get-opendia" aria-live="polite">
    <h2>Install OpenDIA on this computer</h2>
    <p>This page is the OpenDIA app. To analyse data, OpenDIA must also run on your computer. It is free, and it does not need administrator rights.</p>
    {os !== 'windows' && os !== 'other' && !watching && <p><button type="button" className="button secondary small-btn" onClick={() => { markUsed(); setWatching(true); }}><Server size={15}/> Already installed? Find OpenDIA on this computer</button></p>}
    {(os === 'macos' || os === 'linux') && <>
      <ol className="get-steps">
        <li>Open a terminal{os === 'macos' ? ' (the Terminal app)' : ''} and run this command:
          <div className="get-command"><pre>{command}</pre>
            <button type="button" className="button secondary small-btn" onClick={() => void copy()}><ClipboardCopy size={15}/> {copied ? 'Copied' : 'Copy'}</button></div></li>
        <li>Wait a few minutes. The command downloads OpenDIA, installs it in your home folder and starts it. This page then finds it.</li>
      </ol>
      <small className="field-foot">
        {os === 'macos' ? 'For Macs with Apple silicon (M1 or newer). ' : 'For Linux on x86-64 (glibc 2.39 or newer, for example Ubuntu 24.04). '}
        It puts <code>opendia-worker</code> in <code>~/.local/bin</code> and the engine in <code>~/.local/share/opendia</code>. <a href={SCRIPT_SOURCE} target="_blank" rel="noopener noreferrer">Read the script</a>
        {watching && ' · Looking for OpenDIA on this computer…'}
      </small>
      <p className="get-or">Or use the desktop app, which has everything inside: {desktopLink}</p>
      {os === 'macos' && <small className="field-foot">The desktop app is not signed yet. If macOS says that it is damaged, run <code>xattr -dr com.apple.quarantine /Applications/OpenDIA.app</code> once.</small>}
    </>}
    {os === 'windows' && <>
      <p>On Windows, install the desktop app. It has everything inside. (The browser version needs <code>opendia-worker</code>, which is not available for Windows yet.)</p>
      <p>{desktopLink}</p>
      <small className="field-foot">Windows may say that it protected your computer, because the installer is not signed yet. Choose <strong>More info</strong>, then <strong>Run anyway</strong>.</small>
    </>}
    {os === 'other' && <p>OpenDIA runs on Windows, macOS (Apple silicon) and Linux computers. <a href={`${RELEASES_PAGE}/latest`} target="_blank" rel="noopener noreferrer">Download OpenDIA</a></p>}
    {otherComputer}
  </section>;
}
