import { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { CheckCircle2, ClipboardCopy, Download, ExternalLink, HardDriveDownload, LoaderCircle, RefreshCcw, TriangleAlert } from 'lucide-react';
import { OLLAMA_LINUX_INSTALL_COMMAND, localOllamaStartHint, ollamaSetupText, platformInstallKind, type OllamaSetupStatus } from './ollamaInstall.ts';

type Props = { onReady?: () => void };

/** Opt-in native Ollama onboarding. No unattended system changes or remote-script execution. */
export default function OllamaSetup({ onReady }: Props) {
  const [status, setStatus] = useState<OllamaSetupStatus | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  async function checkStatus(notify = false) {
    if (!isTauri()) return;
    setChecking(true);
    setError('');
    try {
      const next = await invoke<OllamaSetupStatus>('ollama_setup_status');
      setStatus(next);
      if (next.serverRunning && notify) onReady?.();
    } catch (cause) {
      setError(`Could not check Ollama installation: ${String(cause)}`);
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    // This query reaches only the fixed local API and inspects known OS install paths.
    void checkStatus();
  }, []);

  async function openOfficial(target: 'download' | 'instructions') {
    setError('');
    try {
      await invoke('ollama_setup_open_official', { target });
    } catch (cause) {
      setError(`Could not open Ollama's official website: ${String(cause)}`);
    }
  }

  async function installSelected() {
    if (!status || platformInstallKind(status.platform) !== 'native_installer' || busy) return;
    setError('');
    const expected = status.platform === 'windows' ? 'OllamaSetup.exe' : 'Ollama.dmg';
    let picked: string | string[] | null;
    try {
      picked = await open({
        multiple: false,
        directory: false,
        title: `Select ${expected} downloaded from ollama.com`,
        filters: [{ name: 'Official Ollama installer', extensions: [status.platform === 'windows' ? 'exe' : 'dmg'] }],
      });
    } catch (cause) {
      setError(`Cannot select an installer: ${String(cause)}`);
      return;
    }
    if (typeof picked !== 'string') return;
    if (!window.confirm(`Open ${expected} with your operating system?\n\nFile: ${picked}\n\nProceed only if you downloaded the installer from https://ollama.com/download. You will complete any system prompts or installation steps yourself.`)) return;
    setBusy(true);
    try {
      await invoke('ollama_setup_open_selected_installer', { path: picked });
      // The operating system takes over; success does not imply Ollama is installed yet.
      setInstructionsOpen(true);
    } catch (cause) {
      setError(`Could not open the selected installer: ${String(cause)}`);
    } finally {
      setBusy(false);
    }
  }

  async function copyLinuxCommand() {
    try {
      await navigator.clipboard.writeText(OLLAMA_LINUX_INSTALL_COMMAND);
      setCopied(true);
      setError('');
    } catch (cause) {
      setError(`Clipboard access failed: ${String(cause)}. You can select and copy the command below.`);
    }
  }

  if (!isTauri()) return null;
  const kind = status ? platformInstallKind(status.platform) : 'unsupported';
  return <section className="ollama-setup" data-tour="assistant-ollama-install" aria-label="Ollama setup">
    <div className="ollama-setup-title">
      {status?.serverRunning ? <CheckCircle2 size={16} aria-hidden="true" /> : <HardDriveDownload size={16} aria-hidden="true" />}
      <strong>Ollama setup</strong>
      <span className="muted small">{status?.platform === 'macos' ? 'macOS' : status?.platform === 'windows' ? 'Windows' : status?.platform === 'linux' ? 'Linux' : 'Checking system'}</span>
    </div>
    <div className="ollama-setup-state" role="status">{status ? ollamaSetupText(status) : 'Checking for Ollama on this device…'}</div>
    {status && !status.serverRunning && <p className="muted small">{status.executableFound ? localOllamaStartHint(status.platform) : 'Download the official installer and follow its operating-system installation flow.'}</p>}
    <div className="ollama-setup-actions">
      <button className="button secondary small-btn" type="button" onClick={() => void checkStatus(true)} disabled={checking || busy}>
        {checking ? <LoaderCircle size={14} className="spin" /> : <RefreshCcw size={14} />} Check status
      </button>
      <>
        <button className="button secondary small-btn" type="button" onClick={() => void openOfficial('download')} disabled={busy}>
          <Download size={14} /> Download Ollama
        </button>
        {kind === 'native_installer' && <button className="button primary small-btn" type="button" onClick={() => void installSelected()} disabled={busy}>
          {busy ? <LoaderCircle className="spin" size={14} /> : <HardDriveDownload size={14} />} Install Ollama…
        </button>}
        {kind === 'terminal_instructions' && <button className="button primary small-btn" type="button" onClick={() => setInstructionsOpen(value => !value)}>
          Install Ollama (Linux)…
        </button>}
      </>}
    </div>
    {status && (instructionsOpen || (status.executableFound && !status.serverRunning)) && <div className="ollama-setup-instructions">
      {status.platform === 'linux' ? <>
        <p>Review and run the official Linux installation command in your terminal. It can request administrator privileges. OpenDIA will never execute it automatically.</p>
        <div className="ollama-install-command"><code>{OLLAMA_LINUX_INSTALL_COMMAND}</code>
          <button className="button secondary small-btn" type="button" onClick={() => void copyLinuxCommand()}><ClipboardCopy size={14} /> {copied ? 'Copied' : 'Copy'}</button>
        </div>
      </> : <p>Complete the Ollama installer using your system's native prompts, then launch Ollama and use Check status. Opening an installer does not prove installation succeeded.</p>}
      <button className="ollama-guide-link" type="button" onClick={() => void openOfficial('instructions')}><ExternalLink size={13} /> Official installation instructions</button>
    </div>}
    {error && <div className="ollama-setup-error" role="alert"><TriangleAlert size={15} /> {error}</div>}
  </section>;
}
