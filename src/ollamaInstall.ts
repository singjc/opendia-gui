/** Native installation-state presentation only; does not install software. */
export type OllamaSetupStatus = {
  platform: 'linux' | 'windows' | 'macos' | 'unsupported';
  executableFound: boolean;
  serverRunning: boolean;
  version: string | null;
};

export function ollamaSetupText(status: OllamaSetupStatus): string {
  if (status.serverRunning) {
    return `Ollama is running locally${status.version ? ` (v${status.version})` : ''}.`;
  }
  if (status.executableFound) {
    return 'Ollama appears to be installed but its local service is not responding on 127.0.0.1:11434.';
  }
  return 'Ollama was not detected. It is optional; you can also select a cloud provider.';
}

export function localOllamaStartHint(platform: OllamaSetupStatus['platform']): string {
  switch (platform) {
    case 'windows': return 'Open Ollama from the Windows Start menu, then check again.';
    case 'macos': return 'Open Ollama from Applications, then check again.';
    case 'linux': return 'Start the Ollama service or run ollama serve in a terminal, then check again.';
    default: return 'See the official Ollama download page for your operating system.';
  }
}

export function platformInstallKind(platform: OllamaSetupStatus['platform']): 'native_installer' | 'terminal_instructions' | 'unsupported' {
  if (platform === 'windows' || platform === 'macos') return 'native_installer';
  if (platform === 'linux') return 'terminal_instructions';
  return 'unsupported';
}

// Displayed for review and copying only. The GUI NEVER executes this script.
export const OLLAMA_LINUX_INSTALL_COMMAND = 'curl -fsSL https://ollama.com/install.sh | sh';
