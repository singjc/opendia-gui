#!/usr/bin/env node
// CHANGELOG.md: hand-written notes go under "## [Unreleased]" as work is done; publishing a
// release (.github/workflows/changelog.yml) turns them into a dated section and appends the list
// of commits since the previous release of the same kind.
//
//   node scripts/changelog.mjs release <tag> --date YYYY-MM-DD --commits <file> [--compare <url>] [--intro <text>]
//
// Prints the release's section (used as the GitHub release notes) and updates CHANGELOG.md.
import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const UNRELEASED = '## [Unreleased]';
const EMPTY_UNRELEASED = `${UNRELEASED}\n\n### Added\n\n### Changed\n\n### Fixed\n`;

/** Release section title for a tag: v1.2.0 is the app, engine-v1.2.0 the engine. */
export function sectionTitle(tag, date) {
  const engine = tag.match(/^engine-v(.+)$/);
  const app = tag.match(/^v(\d.+)$/);
  if (!engine && !app) throw new Error(`Not a release tag: ${tag}`);
  return engine ? `## [engine ${engine[1]}] - ${date}` : `## [${app[1]}] - ${date}`;
}

/** Drop empty "### Heading" blocks and surrounding blank lines. */
function tidy(markdown) {
  const blocks = markdown.split(/\n(?=### )/).map((block) => block.trim()).filter(Boolean);
  return blocks.filter((block) => !/^### [^\n]+$/.test(block)).join('\n\n');
}

/**
 * Returns the updated changelog and the new section. App releases take the Unreleased notes;
 * engine releases leave them for the next app release. Releasing a tag twice changes nothing.
 */
export function releaseChangelog(changelog, {tag, date, commits = [], compare = '', intro = ''}) {
  const title = sectionTitle(tag, date);
  const existing = changelog.split(/\n(?=## \[)/).find((part) => part.startsWith(title.replace(/ - .*$/, ' - ')));
  if (existing) return {changelog, section: existing.trim()};
  const start = changelog.indexOf(UNRELEASED);
  if (start < 0) throw new Error(`CHANGELOG.md has no "${UNRELEASED}" section`);
  const next = changelog.indexOf('\n## [', start + UNRELEASED.length);
  const end = next < 0 ? changelog.length : next + 1;
  const engine = tag.startsWith('engine-v');
  const notes = engine ? '' : tidy(changelog.slice(start + UNRELEASED.length, end));
  const parts = [title];
  if (intro) parts.push(intro);
  if (notes) parts.push(notes);
  // `@name` in a commit subject (for example @rpath) would mention a GitHub user and list them as a contributor.
  if (commits.length) parts.push(`### Commits\n\n${commits.map((line) => `- ${line.replace(/(^|[\s(])@([\w-]+)/g, '$1`@$2`')}`).join('\n')}`);
  if (compare) parts.push(`Full list of changes: ${compare}`);
  if (parts.length === 1) parts.push('No notable changes.');
  const section = parts.join('\n\n');
  const unreleased = engine ? changelog.slice(start, end).trimEnd() + '\n' : EMPTY_UNRELEASED;
  const updated = `${changelog.slice(0, start)}${unreleased}\n${section}\n${next < 0 ? '' : '\n' + changelog.slice(end)}`;
  return {changelog: updated.replace(/\n{3,}/g, '\n\n'), section};
}

function main(argv) {
  const [command, tag, ...rest] = argv;
  const option = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : undefined; };
  if (command !== 'release' || !tag) {
    console.error('Usage: node scripts/changelog.mjs release <tag> --date YYYY-MM-DD --commits <file> [--compare <url>] [--intro <text>]');
    return 2;
  }
  const commitsFile = option('--commits');
  const commits = commitsFile ? readFileSync(commitsFile, 'utf8').split('\n').map((s) => s.trim()).filter(Boolean) : [];
  const path = join(root, 'CHANGELOG.md');
  const {changelog, section} = releaseChangelog(readFileSync(path, 'utf8'), {
    tag, date: option('--date') ?? new Date().toISOString().slice(0, 10), commits,
    compare: option('--compare') ?? '', intro: option('--intro') ?? '',
  });
  writeFileSync(path, changelog);
  console.log(section);
  return 0;
}

// Run only as `node scripts/changelog.mjs`, not when bundled into a test.
if (process.argv[1]?.endsWith('changelog.mjs') && process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
