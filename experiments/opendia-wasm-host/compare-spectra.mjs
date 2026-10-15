#!/usr/bin/env node
// Compare *every* peak in original order; fail closed on missing/truncated data.
import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const defaultTolerances = Object.freeze({ mzAbs: 1e-8, mzPpm: 0, intensityAbs: 1e-5, intensityRel: 1e-6, rtAbs: 1e-6 });

function validNumber(value) { return typeof value === 'number' && Number.isFinite(value); }
function validArray(value, n) { return Array.isArray(value) && value.length === n && value.every(validNumber); }
function validate(data, backend) {
  if (!data || data.format !== 'opendia_spectral_array_v1' || data.backend !== backend ||
      typeof data.input !== 'string' || !Number.isSafeInteger(data.inputBytes) ||
      !Number.isSafeInteger(data.totalSpectra) || data.totalSpectra < 1 ||
      !Number.isSafeInteger(data.totalPeaks) || data.totalPeaks < 0 ||
      !Array.isArray(data.spectra) || data.spectra.length !== data.totalSpectra) {
    throw new Error(`Invalid or incomplete ${backend} spectral export`);
  }
  let counted = 0;
  for (const [i, scan] of data.spectra.entries()) {
    if (scan.index !== i || typeof scan.nativeId !== 'string' || !Number.isInteger(scan.msLevel) ||
        !validNumber(scan.rt) || !Number.isSafeInteger(scan.peakCount) || scan.peakCount < 0 ||
        !validArray(scan.mz, scan.peakCount) || !validArray(scan.intensity, scan.peakCount)) {
      throw new Error(`Malformed ${backend} scan ${i} (array truncation/order/non-finite values)`);
    }
    counted += scan.peakCount;
  }
  if (counted !== data.totalPeaks) throw new Error(`${backend} totalPeaks inconsistent with spectra`);
}

export function compareSpectra(native, wasm, tolerances = defaultTolerances) {
  validate(native, 'native_openms');
  validate(wasm, 'openms_wasm');
  for (const key of ['mzAbs', 'mzPpm', 'intensityAbs', 'intensityRel', 'rtAbs']) {
    if (!validNumber(tolerances[key]) || tolerances[key] < 0) throw new Error(`Invalid tolerance ${key}`);
  }
  const differences = [];
  let failures = 0;
  let peakPairs = 0;
  let maxMzAbs = 0;
  let maxIntensityAbs = 0;
  const fail = (reason) => { failures++; if (differences.length < 12) differences.push(reason); };
  if (native.input !== wasm.input || native.inputBytes !== wasm.inputBytes) {
    fail('Input path or byte count differs; both engines must read the same indexed file');
  }
  if (native.totalSpectra !== wasm.totalSpectra || native.totalPeaks !== wasm.totalPeaks) {
    fail(`Total counts differ: spectra ${native.totalSpectra}/${wasm.totalSpectra}, peaks ${native.totalPeaks}/${wasm.totalPeaks}`);
  }
  for (let i = 0; i < Math.min(native.spectra.length, wasm.spectra.length); i++) {
    const a = native.spectra[i], b = wasm.spectra[i];
    if (a.nativeId !== b.nativeId || a.msLevel !== b.msLevel || a.peakCount !== b.peakCount ||
        Math.abs(a.rt - b.rt) > tolerances.rtAbs) {
      fail(`Scan ${i} metadata mismatch: nativeId/msLevel/RT/peakCount`);
    }
    for (let j = 0; j < Math.min(a.peakCount, b.peakCount); j++) {
      peakPairs++;
      const dm = Math.abs(a.mz[j] - b.mz[j]);
      const di = Math.abs(a.intensity[j] - b.intensity[j]);
      maxMzAbs = Math.max(maxMzAbs, dm);
      maxIntensityAbs = Math.max(maxIntensityAbs, di);
      if (dm > Math.max(tolerances.mzAbs, tolerances.mzPpm * Math.max(Math.abs(a.mz[j]), Math.abs(b.mz[j])) / 1e6)) {
        fail(`Scan ${i} peak ${j} m/z: native=${a.mz[j]}, wasm=${b.mz[j]}, absDiff=${dm}`);
      }
      if (di > tolerances.intensityAbs + tolerances.intensityRel * Math.max(Math.abs(a.intensity[j]), Math.abs(b.intensity[j]))) {
        fail(`Scan ${i} peak ${j} intensity: native=${a.intensity[j]}, wasm=${b.intensity[j]}, absDiff=${di}`);
      }
    }
  }
  return {
    status: failures === 0 ? 'SCIENTIFIC_ARRAY_PARITY_PASS' : 'SCIENTIFIC_ARRAY_PARITY_FAIL',
    pass: failures === 0, input: native.input, spectraCompared: Math.min(native.totalSpectra, wasm.totalSpectra),
    peakPairsCompared: peakPairs, expectedNativePeakCount: native.totalPeaks,
    tolerances, maxMzAbs, maxIntensityAbs, mismatchCount: failures, firstMismatches: differences
  };
}

async function loadBounded(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size > 128 * 1048576) throw new Error('Parity JSON is too large for the experimental comparator');
  return JSON.parse(await readFile(path, 'utf8'));
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 2) throw new Error('Usage: node compare-spectra.mjs native.json wasm.json');
  const report = compareSpectra(await loadBounded(args[0]), await loadBounded(args[1]));
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (!report.pass) process.exitCode = 2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    process.stderr.write(`SPECTRAL_PARITY_COMPARE_FAIL: ${error.message}\n`);
    process.exitCode = 1;
  });
}
