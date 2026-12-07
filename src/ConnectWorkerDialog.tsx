import { useEffect, useRef, useState } from 'react';
import { Copy, ExternalLink, Server, X } from 'lucide-react';
import { parseWorkerAddress, withLocalPort } from './remoteWorker.ts';
import { onWorkerPage, saveHostedWorker } from './workerLink.ts';

/**
 * "Use another computer": opens OpenDIA that runs on another computer (through an SSH tunnel) or on another port
 * of this computer. The web version goes to the address; the desktop app cannot show it and copies it instead.
 */
export default function ConnectWorkerDialog({desktop, current, onClose}: {desktop: boolean; current: string | null; onClose: () => void}) {
  const [text, setText] = useState('');
  const [localPort, setLocalPort] = useState('');
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const parsed = parseWorkerAddress(localPort && text.trim() ? withLocalPort(text, localPort) : text);
  const ready = 'url' in parsed;
  async function go() {
    if (!ready) return;
    // The hosted web app stays on its page and calls OpenDIA with the key; the worker page goes to the other worker.
    const key = new URL(parsed.url).searchParams.get('key');
    if (!desktop && !onWorkerPage() && key) { saveHostedWorker({port: parsed.port, key}); window.location.reload(); return; }
    if (!desktop) { window.location.assign(parsed.url); return; }
    try { await navigator.clipboard.writeText(parsed.url); setCopied(true); } catch { setCopied(false); }
  }
  return <div className="help-backdrop" role="presentation" onClick={onClose}>
    <section className="connect-dialog" role="dialog" aria-modal="true" aria-label="Use OpenDIA on another computer" onClick={e => e.stopPropagation()} onKeyDown={e => { if (e.key === 'Escape') onClose(); }}>
      <header><Server size={18}/><h2>Use OpenDIA on another computer</h2><button type="button" className="icon-button" aria-label="Close" onClick={onClose}><X size={18}/></button></header>
      {current && <p className="connect-current">Now connected to OpenDIA on <strong>{current}</strong>.</p>}
      <ol>
        <li>On the other computer (for example a workstation or a cluster), run <code>opendia-worker start</code>.</li>
        <li>On this computer, open a terminal and run the <code>ssh -N -L …</code> command that it shows. Keep the terminal open.</li>
        <li>Paste the link that it shows here.</li>
      </ol>
      <form onSubmit={e => { e.preventDefault(); void go(); }}>
        <label htmlFor="connect-link">Link or port</label>
        <input id="connect-link" ref={input} value={text} spellCheck={false} autoComplete="off" placeholder="http://127.0.0.1:8765/?key=…   or   8765"
          onChange={e => { setText(e.target.value); setCopied(false); }}/>
        <label htmlFor="connect-port">Port on this computer <small>(optional, if you used another number in the ssh command)</small></label>
        <input id="connect-port" value={localPort} inputMode="numeric" placeholder={ready ? String(parsed.port) : '8765'}
          onChange={e => { setLocalPort(e.target.value.replace(/\D/g, '').slice(0, 5)); setCopied(false); }}/>
        {text.trim() && !ready && <p className="inline-error" role="alert">{parsed.error}</p>}
        {ready && !parsed.hasKey && <p className="connect-note">A link without a key works only for OpenDIA that you started on this computer. For opendia-worker, paste the whole link.</p>}
        {desktop && <p className="connect-note">The desktop app cannot open it. Copy the link and open it in your web browser.</p>}
        <div className="connect-actions">
          <button type="button" className="button secondary small-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="button primary small-btn" disabled={!ready}>{desktop ? <><Copy size={14}/> {copied ? 'Copied' : 'Copy link'}</> : <><ExternalLink size={14}/> Open</>}</button>
        </div>
      </form>
    </section>
  </div>;
}

