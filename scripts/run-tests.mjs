// Portable Node test runner: compile TypeScript imports using esbuild before
// handing generated JavaScript tests to node:test. No experimental Node flags.
import { spawnSync } from 'node:child_process';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const testsDir = join(root, 'tests');
const tests = (await readdir(testsDir))
  .filter((name) => name.endsWith('.test.mjs'))
  .sort()
  .map((name) => join(testsDir, name));

if (!tests.length) {
  console.error('No test files found in tests/*.test.mjs.');
  process.exit(1);
}

const temporaryDir = await mkdtemp(join(tmpdir(), 'opendia-gui-tests-'));
try {
  await build({
    entryPoints: tests,
    outdir: temporaryDir,
    entryNames: '[name]',
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node18',
    logLevel: 'warning',
  });

  const compiled = (await readdir(temporaryDir))
    .filter((name) => name.endsWith('.test.mjs'))
    .sort()
    .map((name) => join(temporaryDir, name));
  if (compiled.length !== tests.length) {
    throw new Error(`Expected ${tests.length} compiled test(s), found ${compiled.length}.`);
  }
  const result = spawnSync(process.execPath, ['--test', ...compiled], {
    cwd: root,
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await rm(temporaryDir, { recursive: true, force: true });
}
