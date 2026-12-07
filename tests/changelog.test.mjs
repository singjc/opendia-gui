import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {releaseChangelog, sectionTitle} from '../scripts/changelog.mjs';

const start = `# Changelog

Intro.

## [Unreleased]

### Added

- Install button.

### Changed

### Fixed

- Crash on empty runs.

## [0.1.0] - 2026-12-01

### Added

- First release.
`;

test('an app release moves the Unreleased notes into a dated section with its commits', () => {
  const {changelog, section} = releaseChangelog(start, {tag: 'v0.2.0', date: '2026-12-10',
    commits: ['Add install button (abc1234)'], compare: 'https://github.com/o/r/compare/v0.1.0...v0.2.0'});
  assert.equal(section, `## [0.2.0] - 2026-12-10

### Added

- Install button.

### Fixed

- Crash on empty runs.

### Commits

- Add install button (abc1234)

Full list of changes: https://github.com/o/r/compare/v0.1.0...v0.2.0`);
  // Empty headings are dropped, Unreleased starts over, older sections stay below.
  assert.match(changelog, /## \[Unreleased\]\n\n### Added\n\n### Changed\n\n### Fixed\n\n## \[0\.2\.0\] - 2026-12-10/);
  assert.match(changelog, /Full list of changes: .*\n\n## \[0\.1\.0\] - 2026-12-01\n\n### Added\n\n- First release\.\n$/);
  // Publishing the same release again changes nothing.
  const again = releaseChangelog(changelog, {tag: 'v0.2.0', date: '2026-12-11', commits: ['x']});
  assert.equal(again.changelog, changelog);
  assert.equal(again.section, section);
});

test('an engine release leaves the app notes for the next app release', () => {
  const {changelog, section} = releaseChangelog(start, {tag: 'engine-v0.3.0', date: '2026-12-10',
    intro: 'Built from OpenMS [abc](https://github.com/OpenMS/OpenMS/commit/abc).', commits: ['Pin OpenMS abc (1234567)']});
  assert.match(section, /^## \[engine 0\.3\.0\] - 2026-12-10\n\nBuilt from OpenMS/);
  assert.doesNotMatch(section, /Install button/);
  assert.match(changelog, /## \[Unreleased\]\n\n### Added\n\n- Install button\.[\s\S]*## \[engine 0\.3\.0\][\s\S]*## \[0\.1\.0\]/);
});

test('an @name in a commit subject is not a GitHub mention', () => {
  const {section} = releaseChangelog(start, {tag: 'engine-v0.3.0', date: '2026-12-10', commits: ['Show @rpath libraries (1234567)']});
  assert.match(section, /- Show `@rpath` libraries/);
});

test('release tags and the checked-in changelog are valid', () => {
  assert.equal(sectionTitle('v1.2.3', '2026-01-02'), '## [1.2.3] - 2026-01-02');
  assert.throws(() => sectionTitle('release-1', '2026-01-02'), /Not a release tag/);
  assert.equal(releaseChangelog(start, {tag: 'v0.2.0', date: 'd'}).section.includes('No notable changes'), false);
  assert.match(releaseChangelog('# C\n\n## [Unreleased]\n', {tag: 'v0.2.0', date: 'd'}).section, /No notable changes/);
  // Tests run from the repository root (scripts/run-tests.mjs).
  assert.match(readFileSync('CHANGELOG.md', 'utf8'), /^## \[Unreleased\]$/m);
  const check = (tag) => spawnSync(process.execPath, ['scripts/version.mjs', 'check', tag], {encoding: 'utf8'});
  assert.match(check('v9.9.9').stderr, /does not match/);
  assert.match(check('release').stderr, /Release tags are/);
  const current = JSON.parse(readFileSync('package.json', 'utf8')).version;
  assert.equal(check(`v${current}`).status, 0);
});
