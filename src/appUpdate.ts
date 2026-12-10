// Desktop app: install a new version from inside the app (Tauri updater, src-tauri/tauri.conf.json plugins.updater).
// The app downloads the signed update named in latest.json of the newest release, checks its signature with the
// public key in the app, installs it and restarts.
import {invoke} from '@tauri-apps/api/core';

/** Windows, macOS and the Linux AppImage can update themselves; a .deb install uses the package manager. */
export async function appUpdateSupported(): Promise<boolean> {
  try { return await invoke<boolean>('app_update_supported'); } catch { return false; }
}

/** Progress text for the download. */
export function downloadText(received: number, total: number): string {
  return total > 0 ? `Downloading the update: ${Math.min(100, Math.floor(received / total * 100))}%` : `Downloading the update: ${Math.round(received / 1e6)} MB`;
}

export async function installAppUpdate(onProgress: (text: string) => void): Promise<void> {
  const {check} = await import('@tauri-apps/plugin-updater');
  const {relaunch} = await import('@tauri-apps/plugin-process');
  onProgress('Looking for the update…');
  const update = await check();
  if (!update) throw new Error('This version is the newest one that can be installed from here. Use Download instead.');
  let total = 0, received = 0;
  await update.downloadAndInstall(event => {
    if (event.event === 'Started') total = event.data.contentLength ?? 0;
    else if (event.event === 'Progress') { received += event.data.chunkLength; onProgress(downloadText(received, total)); }
    else onProgress('Installing the update…');
  });
  onProgress('Restarting OpenDIA…');
  await relaunch();
}
