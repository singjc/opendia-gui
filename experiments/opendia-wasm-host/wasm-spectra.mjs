#!/usr/bin/env node
// v13.37G experimental: original ordered raw spectral arrays, no peak picking or sorting.
// Does NOT wire into the production localhost worker or Tauri application.
import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function positiveBound(value, label, ceiling) {
  if (!Number.isSafeInteger(value) || value < 1 || value > ceiling) {
    throw new Error(`${label} must be an integer in [1, ${ceiling}]`);
  }
  return value;
}

export async function exportWasmSpectra({ inputPath, createOpenMS, maxInputMiB = 16, maxScans = 32, maxPeaks = 200000 }) {
  positiveBound(maxScans, 'maxScans', 256);
  positiveBound(maxPeaks, 'maxPeaks', 1000000);
  if (!Number.isFinite(maxInputMiB) || maxInputMiB <= 0 || maxInputMiB > 1024) {
    throw new Error('maxInputMiB must be positive and <=1024');
  }
  const input = await realpath(resolve(inputPath));
  if (!/\.mzml$/i.test(input)) throw new Error('Spectral-array parity currently requires an indexed .mzML fixture');
  const info = await stat(input);
  if (!info.isFile() || info.size > maxInputMiB * 1048576) {
    throw new Error('Input is not a regular file or exceeds the small-fixture byte limit');
  }
  const openms = await createOpenMS({ numThreads: 1 });
  if (typeof openms.mountHostDirectory !== 'function' || typeof openms.unmount !== 'function') {
    throw new Error('Node host-directory mount is required (no FS.writeFile fallback)');
  }
  const mount = '/opendia-parity-input';
  let mounted = false;
  let experiment;
  let handler;
  try {
    openms.mountHostDirectory(mount, dirname(input));
    mounted = true;
    experiment = new openms.MSExperiment();
    handler = new openms.FileHandler();
    handler.loadExperiment(`${mount}/${basename(input)}`, experiment);
    const count = experiment.getNrSpectra();
    if (!Number.isSafeInteger(count) || count < 1 || count > maxScans) {
      throw new Error(`Spectrum count ${count} outside experimental limit 1..${maxScans}`);
    }
    let peakCount = 0;
    const spectra = [];
    for (let i = 0; i < count; i++) {
      let spectrum;
      try {
        spectrum = experiment.getSpectrum(i);  // Embind-owned copy: always delete.
        const n = spectrum.size();
        if (!Number.isSafeInteger(n) || n < 0 || peakCount + n > maxPeaks) {
          throw new Error(`Full-array peak count exceeds ${maxPeaks}; refusing truncation`);
        }
        const peaks = spectrum.getPeaks(); // {mz: Float64Array, intensity: Float32Array}
        if (!(peaks.mz instanceof Float64Array) || !(peaks.intensity instanceof Float32Array) ||
            peaks.mz.length !== n || peaks.intensity.length !== n) {
          throw new Error(`Unexpected typed peak arrays for scan ${i}`);
        }
        const mz = Array.from(peaks.mz);
        const intensity = Array.from(peaks.intensity);
        if (!Number.isFinite(spectrum.getRT()) ||
            mz.some(v => !Number.isFinite(v)) || intensity.some(v => !Number.isFinite(v))) {
          throw new Error(`Non-finite raw spectral value in scan ${i}`);
        }
        peakCount += n;
        spectra.push({ index: i, nativeId: spectrum.getNativeID(), msLevel: spectrum.getMSLevel(),
          rt: spectrum.getRT(), peakCount: n, mz, intensity });
      } finally {
        spectrum?.delete();
      }
    }
    return {
      format: 'opendia_spectral_array_v1', backend: 'openms_wasm',
      input, inputBytes: info.size, totalSpectra: count, totalPeaks: peakCount,
      noDiskInputCopy: true, materializedMSExperimentInWasmMemory: true,
      moduleVersion: typeof openms.getVersion === 'function' ? openms.getVersion() : null,
      scientificValidation: 'RAW_ARRAY_EXPORT_ONLY', spectra
    };
  } finally {
    try { handler?.delete(); } finally {
      try { experiment?.delete(); } finally {
        if (mounted) openms.unmount(mount);
      }
    }
  }
}

function parseArgs(args) {
  const valid = new Set(['--module', '--input', '--max-input-mib', '--max-scans', '--max-peaks']);
  const parsed = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!valid.has(args[i]) || !args[i + 1] || Object.hasOwn(parsed, args[i])) {
      throw new Error('Usage: wasm-spectra.mjs --module openms.mjs --input indexed.mzML [--max-input-mib 16] [--max-scans 32] [--max-peaks 200000]');
    }
    parsed[args[i]] = args[i + 1];
  }
  if (!parsed['--module'] || !parsed['--input']) throw new Error('Missing --module or --input');
  return parsed;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const modulePath = await realpath(resolve(args['--module']));
  const factory = (await import(pathToFileURL(modulePath).href)).default;
  if (typeof factory !== 'function') throw new Error('OpenMS module default export must be a factory');
  const result = await exportWasmSpectra({
    inputPath: args['--input'], createOpenMS: factory,
    maxInputMiB: Number(args['--max-input-mib'] ?? 16),
    maxScans: Number(args['--max-scans'] ?? 32),
    maxPeaks: Number(args['--max-peaks'] ?? 200000)
  });
  process.stdout.write(JSON.stringify(result) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    process.stderr.write(`OPENMS_WASM_SPECTRA_FAIL: ${error.message}\n`);
    process.exitCode = 1;
  });
}
