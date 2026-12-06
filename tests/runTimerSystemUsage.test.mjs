import assert from 'node:assert/strict';
import {test} from 'node:test';
import {formatElapsed, nextRunTimes, elapsedLabel, NO_RUN_TIMES} from '../src/logs.ts';
import {isSystemUsage, formatGigabytes, memoryPercent, usageLevel} from '../src/systemUsage.ts';

test('elapsed time changes unit from seconds to minutes, hours and days', () => {
  assert.equal(formatElapsed(0), '0 s');
  assert.equal(formatElapsed(59.9), '59 s');
  assert.equal(formatElapsed(60), '1 min 00 s');
  assert.equal(formatElapsed(3599), '59 min 59 s');
  assert.equal(formatElapsed(3600), '1 h 00 min');
  assert.equal(formatElapsed(2 * 3600 + 5 * 60 + 59), '2 h 05 min');
  assert.equal(formatElapsed(86399), '23 h 59 min');
  assert.equal(formatElapsed(86400), '1 d 00 h');
  assert.equal(formatElapsed(3 * 86400 + 4 * 3600), '3 d 04 h');
  assert.equal(formatElapsed(-5), '0 s');
  assert.equal(formatElapsed(Number.NaN), '0 s');
});

test('run times use the worker times, or the moment this page saw the run stop', () => {
  const start = 1_000_000;
  let t = nextRunTimes(NO_RUN_TIMES, {status: 'running', startedAt: start, finishedAt: null}, start + 1000);
  assert.equal(elapsedLabel(t, start + 125_000), 'Running for 2 min 05 s');
  t = nextRunTimes(t, {status: 'completed', startedAt: start, finishedAt: start + 7_200_000}, start + 9_000_000);
  assert.equal(elapsedLabel(t, start + 99_999_999), 'Ran for 2 h 00 min');
  // Older worker: no times in the job. The page saw the run, so the end is the moment it saw the stop.
  const seen = {startedAt: start, finishedAt: null, status: 'running'};
  t = nextRunTimes(seen, {status: 'failed'}, start + 30_000);
  assert.equal(elapsedLabel(t, start + 90_000), 'Ran for 30 s');
  // Reattached to a finished run of an older worker: the end is unknown, so no label.
  t = nextRunTimes({startedAt: start, finishedAt: null, status: 'idle'}, {status: 'completed'}, start + 30_000);
  assert.equal(elapsedLabel(t, start + 90_000), null);
  assert.equal(elapsedLabel(NO_RUN_TIMES, start), null);
  // A new run clears the end time.
  t = nextRunTimes({startedAt: start, finishedAt: start + 5, status: 'completed'}, {status: 'preparing', startedAt: start + 10}, start + 20);
  assert.deepEqual(t, {startedAt: start + 10, finishedAt: null, status: 'preparing'});
});

test('system usage is checked and formatted for the sidebar', () => {
  const usage = {cpuPercent: 42.4, cpuCount: 16, memoryUsed: 12.34e9, memoryTotal: 64e9};
  assert.ok(isSystemUsage(usage));
  assert.ok(isSystemUsage({...usage, cpuPercent: null}));
  assert.ok(!isSystemUsage({...usage, memoryTotal: 0}));
  assert.ok(!isSystemUsage({error: 'Not found'}));
  assert.ok(!isSystemUsage(null));
  assert.equal(formatGigabytes(12.34e9), '12.3 GB');
  assert.equal(formatGigabytes(256e9), '256 GB');
  assert.equal(Math.round(memoryPercent(usage)), 19);
  assert.deepEqual([usageLevel(10), usageLevel(75), usageLevel(95)], ['normal', 'high', 'full']);
});
