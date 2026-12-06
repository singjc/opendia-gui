import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';
import {
  breadcrumbs, entryType, filterLabel, formatSize, isChoosable, nextSelection, opensOnActivate, rememberFolder,
  sortEntries, visibleEntries,
} from '../src/filePicker.ts';

const file = (name, size = 1, modified = 1) => ({name, kind: 'file', path: `/d/${name}`, size, modified});
const dir = (name, modified = 1) => ({name, kind: 'directory', path: `/d/${name}`, size: null, modified});

test('the file dialog knows which entries each dialog can choose', () => {
  assert.equal(isChoosable('raw', file('a.mzML')), true);
  assert.equal(isChoosable('raw', file('a.mzML.gz')), true);
  assert.equal(isChoosable('raw', dir('run.d')), true, 'a Bruker run is a folder');
  assert.equal(isChoosable('raw', file('run.d')), false, 'a file named .d is not a run');
  assert.equal(isChoosable('raw', file('run.d.zip')), true);
  assert.equal(isChoosable('raw', file('db.fasta')), false);
  assert.equal(isChoosable('reference', file('db.FASTA')), true);
  assert.equal(isChoosable('reference', file('lib.pqp')), true);
  assert.equal(isChoosable('reference', dir('lib.pqp')), false);
  assert.equal(isChoosable('output', dir('results')), true);
  assert.equal(isChoosable('results', file('precursors.tsv')), false);
  // Double-click opens folders, but adds a Bruker run.
  assert.equal(opensOnActivate('raw', dir('run.d')), false);
  assert.equal(opensOnActivate('reference', dir('run.d')), true);
  assert.equal(opensOnActivate('raw', dir('data')), true);
  assert.equal(opensOnActivate('output', dir('results')), true);
});

test('the file dialog shows types, sizes and the filter text', () => {
  assert.deepEqual(entryType(dir('run.d')), {label: 'Bruker timsTOF run', icon: 'run'});
  assert.deepEqual(entryType(file('a.mzML.gz')), {label: 'mzML (compressed)', icon: 'archive'});
  assert.deepEqual(entryType(file('a.raw')), {label: 'Thermo raw', icon: 'spectra'});
  assert.deepEqual(entryType(file('db.fasta')), {label: 'FASTA', icon: 'database'});
  assert.deepEqual(entryType(file('notes.txt')), {label: 'TXT file', icon: 'file'});
  assert.deepEqual(entryType(file('Makefile')), {label: 'File', icon: 'file'});
  assert.deepEqual(entryType(dir('data')), {label: 'Folder', icon: 'folder'});
  assert.equal(formatSize(null), '');
  assert.equal(formatSize(999), '999 B');
  assert.equal(formatSize(1500), '1.5 KB');
  assert.equal(formatSize(2_340_000_000), '2.3 GB');
  assert.equal(formatSize(512_000_000), '512 MB');
  assert.match(filterLabel('raw'), /^DIA runs \(.*\.d,.*\.mzml.*\)$/);
  assert.match(filterLabel('reference'), /\.fasta/);
  assert.equal(filterLabel('output'), 'Folders');
});

test('the file dialog filters and sorts like a desktop dialog', () => {
  const entries = [file('b.mzML', 5, 3), file('notes.txt'), dir('Zeta'), dir('alpha'), dir('run2.d', 9), file('A10.raw', 1, 2), file('A9.raw', 2, 1)];
  assert.deepEqual(visibleEntries('raw', entries).map(e => e.name), ['b.mzML', 'Zeta', 'alpha', 'run2.d', 'A10.raw', 'A9.raw']);
  assert.equal(visibleEntries('raw', entries, {allFiles: true}).length, entries.length);
  assert.deepEqual(visibleEntries('raw', entries, {search: 'RAW'}).map(e => e.name), ['A10.raw', 'A9.raw']);
  assert.deepEqual(visibleEntries('output', entries).map(e => e.name), ['Zeta', 'alpha', 'run2.d']);
  // Folders first, natural number order; a Bruker run sorts with the files in "Add DIA runs".
  const shown = visibleEntries('raw', entries);
  assert.deepEqual(sortEntries('raw', shown, 'name', true).map(e => e.name), ['alpha', 'Zeta', 'A9.raw', 'A10.raw', 'b.mzML', 'run2.d']);
  assert.deepEqual(sortEntries('raw', shown, 'name', false).map(e => e.name), ['Zeta', 'alpha', 'run2.d', 'b.mzML', 'A10.raw', 'A9.raw']);
  assert.deepEqual(sortEntries('raw', shown, 'modified', false).map(e => e.name), ['alpha', 'Zeta', 'run2.d', 'b.mzML', 'A10.raw', 'A9.raw']);
  assert.deepEqual(sortEntries('raw', shown, 'size', true).map(e => e.name).slice(2), ['run2.d', 'A10.raw', 'A9.raw', 'b.mzML']);
  assert.deepEqual(sortEntries('reference', [dir('run2.d'), dir('a')], 'name', true).map(e => e.name), ['a', 'run2.d']);
});

test('the file dialog selects several runs with Ctrl and Shift', () => {
  const order = ['a', 'b', 'c', 'd'];
  assert.deepEqual(nextSelection(['a'], 'c', order, {multiple: false, toggle: true, range: true, anchor: 'a'}), ['c']);
  assert.deepEqual(nextSelection(['a'], 'c', order, {multiple: true, toggle: false, range: false, anchor: 'a'}), ['c']);
  assert.deepEqual(nextSelection(['a'], 'c', order, {multiple: true, toggle: true, range: false, anchor: 'a'}), ['a', 'c']);
  assert.deepEqual(nextSelection(['a', 'c'], 'c', order, {multiple: true, toggle: true, range: false, anchor: 'a'}), ['a']);
  assert.deepEqual(nextSelection(['d'], 'b', order, {multiple: true, toggle: false, range: true, anchor: 'd'}), ['b', 'c', 'd']);
  assert.deepEqual(nextSelection(['a'], 'd', order, {multiple: true, toggle: true, range: true, anchor: 'c'}), ['a', 'c', 'd']);
  assert.deepEqual(nextSelection([], 'b', order, {multiple: true, toggle: false, range: true, anchor: 'gone'}), ['b']);
  assert.deepEqual(rememberFolder(['/a', '/b', '/c'], '/b', 3), ['/b', '/a', '/c']);
  assert.deepEqual(rememberFolder(['/a', '/b', '/c'], '/d', 3), ['/d', '/a', '/b']);
});

test('the path bar splits POSIX and Windows paths', () => {
  assert.deepEqual(breadcrumbs('/'), [{label: '/', path: '/'}]);
  assert.deepEqual(breadcrumbs('/home/ana/data'), [
    {label: '/', path: '/'}, {label: 'home', path: '/home'}, {label: 'ana', path: '/home/ana'}, {label: 'data', path: '/home/ana/data'},
  ]);
  assert.deepEqual(breadcrumbs('C:\\Users\\ana'), [
    {label: 'C:\\', path: 'C:\\'}, {label: 'Users', path: 'C:\\Users'}, {label: 'ana', path: 'C:\\Users\\ana'},
  ]);
});

test('the worker lists sizes, dates, links and places, and makes new folders', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'opendia-picker-test-'));
  const data = join(temp, 'data'), outputs = join(temp, 'outputs'), dist = join(temp, 'dist'), elsewhere = join(temp, 'project');
  for (const folder of [data, outputs, dist, elsewhere, join(data, 'run.d')]) mkdirSync(folder, {recursive: true});
  writeFileSync(join(dist, 'index.html'), '<html></html>');
  writeFileSync(join(data, 'a.mzML'), '12345');
  writeFileSync(join(data, '.hidden'), 'x');
  symlinkSync(elsewhere, join(data, 'project'));
  symlinkSync(join(temp, 'missing'), join(data, 'broken'));
  let worker;
  try {
    worker = await createLocalWorker({dataRoot: data, outputRoot: outputs, distRoot: dist, port: 0, findInstalledEngine: () => null});
    const {url, token} = worker;
    const headers = {'X-OpenDIA-Session': token, Origin: url};
    const list = async (query = '') => (await fetch(`${url}/api/local/fs/entries?kind=data${query}`, {headers})).json();
    const listing = await list();
    const byName = Object.fromEntries(listing.entries.map(e => [e.name, e]));
    assert.deepEqual(Object.keys(byName).sort(), ['a.mzML', 'project', 'run.d'], 'no hidden files and no broken links');
    assert.equal(byName['a.mzML'].size, 5);
    assert.equal(byName['run.d'].size, null);
    assert.equal(typeof byName['a.mzML'].modified, 'number');
    assert.equal(byName.project.kind, 'directory');
    assert.equal(byName.project.link, true);
    assert.equal(listing.truncated, false);
    assert.equal(listing.total, 4, 'total counts entries before the checks (the broken link too), without hidden ones');
    assert.ok(listing.places.some(p => p.label === 'Start folder' && p.path === data));
    assert.ok(listing.places.some(p => p.label === 'Results folder'));
    assert.ok(listing.places.some(p => p.label === 'Computer' && p.path === '/'));
    assert.deepEqual((await list('&hidden=1')).entries.map(e => e.name).sort(), ['.hidden', 'a.mzML', 'project', 'run.d']);
    // A linked folder opens at its real place.
    assert.equal((await list(`&path=${encodeURIComponent(join(data, 'project'))}`)).path, elsewhere);
    // The results dialog also sees files (shown grey); before, it saw folders only.
    assert.ok((await (await fetch(`${url}/api/local/fs/entries?kind=output&path=${encodeURIComponent(data)}`, {headers})).json()).entries.some(e => e.name === 'a.mzML'));

    const mkdir = (body, origin = url) => fetch(`${url}/api/local/fs/mkdir`, {method: 'POST', headers: {...headers, Origin: origin, 'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const made = await mkdir({parent: outputs, name: 'experiment 1'});
    assert.equal(made.status, 200);
    assert.equal((await made.json()).path, join(outputs, 'experiment 1'));
    assert.equal((await mkdir({parent: outputs, name: 'experiment 1'})).status, 409);
    for (const name of ['', '..', 'a/b', 'a\\b']) assert.equal((await mkdir({parent: outputs, name})).status, 400, name);
    assert.equal((await mkdir({parent: 'relative', name: 'x'})).status, 400);
    assert.equal((await mkdir({parent: join(temp, 'nope'), name: 'x'})).status, 404);
    assert.equal((await mkdir({parent: outputs, name: 'x'}, 'http://evil.example')).status, 403);
  } finally {
    await worker?.close();
    rmSync(temp, {recursive: true, force: true});
  }
});
