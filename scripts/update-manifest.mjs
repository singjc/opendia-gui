#!/usr/bin/env node
// Writes latest.json for the desktop app's own updater (Tauri, src-tauri/tauri.conf.json plugins.updater) from the
// files of a release: each platform names the file that the app installs and its signature (.sig, made with the
// update signing key in the app workflow). The app reads it from releases/latest/download/latest.json.
//   node scripts/update-manifest.mjs --tag v0.3.1 --dir assets --repo singjc/opendia-gui
import {readdirSync, readFileSync, writeFileSync} from 'node:fs';
import {basename, join} from 'node:path';

// Tauri platform key -> the file that the updater installs there.
const INSTALLERS = {
  'linux-x86_64': /\.AppImage$/,
  'darwin-aarch64': /\.app\.tar\.gz$/,
  'windows-x86_64': /-setup\.exe$/,
};

/** latest.json for the release `tag` from the file names in it; `readSig(name)` gives a signature file's text. */
export function updateManifest({tag, repo, files, readSig, date = new Date()}) {
  const platforms = {};
  for (const [platform, pattern] of Object.entries(INSTALLERS)) {
    const name = files.find(file => pattern.test(file) && files.includes(`${file}.sig`));
    if (!name) throw new Error(`No signed update file for ${platform} in ${tag}.`);
    const signature = readSig(`${name}.sig`).trim();
    if (!signature) throw new Error(`Empty signature for ${name}.`);
    platforms[platform] = {signature, url: `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`};
  }
  return {version: tag.replace(/^v/, ''), notes: `https://github.com/${repo}/releases/tag/${tag}`, pub_date: date.toISOString(), platforms};
}

if (basename(process.argv[1] ?? '') === 'update-manifest.mjs') {
  const arg = name => { const i = process.argv.indexOf(`--${name}`); if (i < 0 || !process.argv[i + 1]) throw new Error(`--${name} is needed`); return process.argv[i + 1]; };
  const dir = arg('dir');
  const manifest = updateManifest({tag: arg('tag'), repo: arg('repo'), files: readdirSync(dir), readSig: name => readFileSync(join(dir, name), 'utf8')});
  writeFileSync(join(dir, 'latest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`latest.json: ${manifest.version} for ${Object.keys(manifest.platforms).join(', ')}`);
}
