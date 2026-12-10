/** Web version, not connected: install and start OpenDIA on this computer with one step (src/getOpenDIA.ts). */
import {useEffect, useState, type MouseEvent} from 'react';
import {CheckCircle2, ClipboardCopy, Download, Server} from 'lucide-react';
import {desktopDownload, detectOs, installCommand} from './getOpenDIA.ts';
import {APP_RELEASE_CACHE, cachedDaily, latestAppRelease, RELEASES_PAGE, type AppRelease} from './updates.ts';

const SCRIPT_SOURCE = 'https://github.com/singjc/opendia-gui/blob/main/public/install.sh';
// opendia-worker takes the first free port from 8765.
const PORTS = [8765, 8766, 8767];

async function runningPort(): Promise<number | null> {
  for (const port of PORTS) {
    try {
      const reply = await fetch(`http://127.0.0.1:${port}/api/local/health`, {cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(2000)});
      if (reply.ok && (await reply.json() as {service?: string}).service === 'OpenDIA localhost worker') return port;
    } catch { /* not running on this port */ }
  }
  return null;
}

export function GetOpenDIA({onOtherComputer}: {onOtherComputer: () => void}) {
  const os = detectOs();
  const [copied, setCopied] = useState(false);
  const [watching, setWatching] = useState(false);
  const [port, setPort] = useState<number | null>(null);
  const command = installCommand(window.location.href);

  // The page makes no request to other sites until the user asks: the newest release is looked up on click.
  async function downloadDesktop(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    const release = await cachedDaily<AppRelease | null>(APP_RELEASE_CACHE, () => latestAppRelease()).catch(() => null);
    window.location.assign(desktopDownload(release, os)?.url ?? `${RELEASES_PAGE}/latest`);
  }
  // Look for OpenDIA on this computer only after the user starts the install: the first request to 127.0.0.1 can make
  // the browser ask for permission ("apps on your device"), which should not appear for people who only look around.
  useEffect(() => {
    if (!watching || port) return;
    let live = true;
    const started = Date.now();
    const look = () => void runningPort().then(found => { if (live && found) setPort(found); });
    look();
    const timer = window.setInterval(() => { if (Date.now() - started > 15 * 60_000) window.clearInterval(timer); else look(); }, 3000);
    return () => { live = false; window.clearInterval(timer); };
  }, [watching, port]);

  async function copy() {
    try { await navigator.clipboard.writeText(command); setCopied(true); } catch { setCopied(false); }
    setWatching(true);
  }

  const desktopLink = <a className="button secondary small-btn" href={`${RELEASES_PAGE}/latest`} onClick={event => void downloadDesktop(event)}>
    <Download size={15}/> Download the desktop app{{windows: ' (Windows installer)', macos: ' (.dmg)', linux: ' (AppImage)', other: ''}[os]}</a>;

  return <section className="work-card get-opendia" aria-live="polite">
    <h2>Install OpenDIA on this computer</h2>
    <p>This page is the OpenDIA app. To analyse data, OpenDIA must also run on your computer. It is free, and it does not need administrator rights.</p>
    {port ? <div className="alert info"><CheckCircle2 size={19}/><span>
      <strong>OpenDIA is running on this computer</strong> (port {port}). Continue in the browser tab that opened. If no tab opened, run <code>opendia-worker status</code> in a terminal and open the link that it shows.</span></div>
    : <>
      {(os === 'macos' || os === 'linux') && <>
        <ol className="get-steps">
          <li>Open a terminal{os === 'macos' ? ' (the Terminal app)' : ''} and run this command:
            <div className="get-command"><pre>{command}</pre>
              <button type="button" className="button secondary small-btn" onClick={() => void copy()}><ClipboardCopy size={15}/> {copied ? 'Copied' : 'Copy'}</button></div></li>
          <li>Wait a few minutes. The command downloads OpenDIA, installs it in your home folder, starts it, and opens it in a new browser tab.</li>
        </ol>
        <small className="field-foot">
          {os === 'macos' ? 'For Macs with Apple silicon (M1 or newer). ' : 'For Linux on x86-64 (glibc 2.39 or newer, for example Ubuntu 24.04). '}
          It puts <code>opendia-worker</code> in <code>~/.local/bin</code> and the engine in <code>~/.local/share/opendia</code>. <a href={SCRIPT_SOURCE} target="_blank" rel="noopener noreferrer">Read the script</a>
          {watching && ' · Waiting for OpenDIA to start…'}
          {!watching && <> · <button type="button" className="text-button" onClick={() => setWatching(true)}>I have run it</button></>}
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
    </>}
    <button type="button" className="text-button get-other" onClick={onOtherComputer}><Server size={14}/> Use OpenDIA on another computer (workstation or cluster)</button>
  </section>;
}
