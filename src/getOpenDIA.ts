// Web version without OpenDIA on this computer: what to install (src/GetOpenDIA.tsx, public/install.sh).
import type {AppRelease} from './updates.ts';

export type Os = 'windows' | 'macos' | 'linux' | 'other';

/** The operating system of this browser. Phones and tablets are 'other'. */
export function detectOs(nav: {userAgent?: string; platform?: string; userAgentData?: {platform?: string; mobile?: boolean}} = navigator): Os {
  const hint = `${nav.userAgentData?.platform ?? ''} ${nav.platform ?? ''} ${nav.userAgent ?? ''}`.toLowerCase();
  if (nav.userAgentData?.mobile || /android|iphone|ipad|mobile/.test(hint)) return 'other';
  if (hint.includes('mac')) return 'macos';
  if (hint.includes('win')) return 'windows';
  if (hint.includes('linux') || hint.includes('x11')) return 'linux';
  return 'other';
}

/** The terminal command that installs and starts OpenDIA (the script is published next to this page). */
export const installCommand = (pageUrl: string) => `curl -fsSL ${new URL('install.sh', pageUrl).href} | sh`;

/** The desktop app file of the release for this system. */
export function desktopDownload(release: AppRelease | null, os: Os): {name: string; url: string} | null {
  const pattern = {windows: /-setup\.exe$/, macos: /\.dmg$/, linux: /\.AppImage$/, other: null}[os];
  return pattern ? release?.assets?.find(asset => pattern.test(asset.name)) ?? null : null;
}
