#!/usr/bin/env node
// Exploratory Node-hosted OpenMS WASM probe. No production GUI wiring.
import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

export function supportedInput(filename) {
  return /\.(mzml(?:\.gz)?|mzxml)$/i.test(filename);
}

export async function probeOpenMS({ inputPath, createOpenMS, maxInputMiB = 64, threads = 1 }) {
  if (!Number.isFinite(maxInputMiB) || maxInputMiB <= 0) throw new Error('maxInputMiB must be positive');
  if (!Number.isInteger(threads) || threads < 1 || threads > 64) throw new Error('threads must be 1..64');
  const path = await realpath(resolve(inputPath));
  if (!supportedInput(path)) throw new Error('Experiment supports only mzML, mzML.gz and mzXML');
  const info = await stat(path);
  if (!info.isFile()) throw new Error('Input must be a regular file');
  if (info.size > maxInputMiB * 1024 * 1024) {
    throw new Error(`Experiment memory budget: ${info.size} input bytes exceed ${maxInputMiB} MiB. Increase --max-input-mib only for a controlled benchmark.`);
  }
  const started = performance.now();
  const openms = await createOpenMS({ numThreads: threads });
  if (typeof openms.mountHostDirectory !== 'function' || typeof openms.unmount !== 'function') {
    throw new Error('This OpenMS WASM module lacks Node host-directory mounting');
  }
  const mountPoint = '/opendia-input';
  let mounted = false;
  let experiment;
  let loader;
  try {
    openms.mountHostDirectory(mountPoint, dirname(path));
    mounted = true;
    experiment = new openms.MSExperiment();
    loader = new openms.FileHandler();
    loader.loadExperiment(`${mountPoint}/${basename(path)}`, experiment);
    const summary = experiment.getSpectrumSummary();
    const levelCounts = {};
    for (const scan of summary) {
      const key = `MS${scan.msLevel}`;
      levelCounts[key] = (levelCounts[key] || 0) + 1;
    }
    let rtMin = Infinity;
    let rtMax = -Infinity;
    for (const scan of summary) {
      if (Number.isFinite(scan.rt)) {
        rtMin = Math.min(rtMin, scan.rt);
        rtMax = Math.max(rtMax, scan.rt);
      }
    }
    return {
      status: 'OPENMS_WASM_HOST_PROBE_PASS',
      input: path,
      inputBytes: info.size,
      inputCopiedToVirtualFs: false,
      materializedMSExperimentInWasmMemory: true,
      hostMountScope: dirname(path),
      scans: experiment.getNrSpectra(),
      levelCounts,
      rtRangeSeconds: Number.isFinite(rtMin) ? [rtMin, rtMax] : null,
      firstScans: summary.slice(0, 3).map(s => ({ index: s.index, nativeID: s.nativeID, rt: s.rt, msLevel: s.msLevel })),
      openmsVersion: typeof openms.getVersion === 'function' ? openms.getVersion() : null,
      openmsMemory: typeof openms.getMemoryInfo === 'function' ? openms.getMemoryInfo() : null,
      elapsedMilliseconds: Math.round(performance.now() - started),
      scientificValidation: 'NOT_PERFORMED',
      fullOpenDIA: false
    };
  } finally {
    // Always free Embind allocations and unmount, including parser errors.
    try { loader?.delete(); } finally {
      try { experiment?.delete(); } finally {
        if (mounted) openms.unmount(mountPoint);
      }
    }
  }
}

function parseOptions(args) {
  const options = {};
  for (let i=0; i<args.length; i++) {
    const key = args[i];
    if (!['--module', '--input', '--threads', '--max-input-mib'].includes(key) || !args[i+1]) {
      throw new Error('Usage: node probe.mjs --module /path/to/openms.mjs --input /path/to/small.mzML [--threads 1] [--max-input-mib 64]');
    }
    options[key.slice(2)] = args[++i];
  }
  if (!options.module || !options.input) throw new Error('Both --module and --input are required');
  return options;
}

async function main() {
  const opts = parseOptions(process.argv.slice(2));
  const modulePath = await realpath(resolve(opts.module));
  const factoryModule = await import(pathToFileURL(modulePath).href);
  if (typeof factoryModule.default !== 'function') throw new Error('Module does not export the OpenMS factory');
  const result = await probeOpenMS({
    inputPath: opts.input,
    createOpenMS: factoryModule.default,
    threads: Number(opts.threads ?? 1),
    maxInputMiB: Number(opts['max-input-mib'] ?? 64)
  });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(err => {
    console.error(`OPENMS_WASM_HOST_PROBE_FAIL: ${err.message}`);
    process.exitCode = 1;
  });
}
