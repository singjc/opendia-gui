import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportWasmSpectra } from './wasm-spectra.mjs';
import { compareSpectra } from './compare-spectra.mjs';

const scans = [
  { nativeId:'spectrum=0', rt:2655.095703125, msLevel:2,
    mz: [120.08087158203125,235.1080322265625], intensity:[5720.7197265625,28222.080078125]},
  { nativeId:'spectrum=1', rt:4587.6689453125, msLevel:2,
    mz: [490.78021240234375,980.5535888671875], intensity:[2778.76611328125,4366.05810546875]}
];
function mockOpenMS(log, options={}) {
  return async () => ({
    mountHostDirectory(m,p) {log.push('mount'); if (!p) throw Error('no directory');},
    unmount() {log.push('unmount');},
    MSExperiment: class {
      getNrSpectra() { return options.count ?? scans.length; }
      getSpectrum(i) {
        log.push(`getSpectrum:${i}`);
        const scan = scans[i];
        return {
          size() { return options.peakCount ?? scan.mz.length; },
          getNativeID() { return scan.nativeId; },
          getMSLevel() { return scan.msLevel; },
          getRT() { return scan.rt; },
          getPeaks() { if (options.invalid) return {mz:new Float64Array(2),intensity:new Float32Array(1)};
            return {mz:Float64Array.from(scan.mz),intensity:Float32Array.from(scan.intensity)}; },
          delete() {log.push(`deleteSpectrum:${i}`);}
        };
      }
      delete() {log.push('deleteExperiment');}
    },
    FileHandler: class {
      loadExperiment(path) { log.push('load'); if (options.badParse) throw Error('invalid indexed fixture'); }
      delete() {log.push('deleteHandler');}
    },
    getVersion() {return 'fixture';}
  });
}
async function withFixture(fn) {
  const dir = await mkdtemp(join(tmpdir(),'opendia-parity-'));
  try {
    const path = join(dir,'indexed.mzML');
    await writeFile(path,'TEST INDEXED MZML PLACEHOLDER');
    return await fn(path);
  } finally { await rm(dir,{recursive:true,force:true}); }
}
function asNative(w) {
  const copy = structuredClone(w);
  copy.backend = 'native_openms';
  delete copy.noDiskInputCopy;
  return copy;
}

test('exports complete original ordered double m/z and float intensity, without disk staging; cleans all handles', async()=>{
  await withFixture(async(input)=>{
    const log=[];
    const w=await exportWasmSpectra({inputPath:input,createOpenMS:mockOpenMS(log)});
    assert.equal(w.totalPeaks,4);
    assert.equal(w.spectra[0].mz[1],235.1080322265625);
    assert.equal(w.spectra[0].intensity[1],28222.080078125);
    assert.equal(w.noDiskInputCopy,true);
    assert.equal(w.scientificValidation,'RAW_ARRAY_EXPORT_ONLY');
    assert.deepEqual(log,['mount','load','getSpectrum:0','deleteSpectrum:0','getSpectrum:1','deleteSpectrum:1','deleteHandler','deleteExperiment','unmount']);
    const p=compareSpectra(asNative(w),w);
    assert.equal(p.status,'SCIENTIFIC_ARRAY_PARITY_PASS');
    assert.equal(p.peakPairsCompared,4);
  });
});

test('detects changed m/z and intensity at original index without sorting or dropping low intensity', async()=>{
  await withFixture(async(input)=>{
    const w=await exportWasmSpectra({inputPath:input,createOpenMS:mockOpenMS([])});
    const n=asNative(w);
    n.spectra[0].mz[1]+=0.0001;
    n.spectra[1].intensity[0]+=1;
    const report=compareSpectra(n,w);
    assert.equal(report.pass,false);
    assert.equal(report.mismatchCount,2);
    assert.match(report.firstMismatches.join(' '),/peak 1 m\/z/);
    assert.match(report.firstMismatches.join(' '),/peak 0 intensity/);
  });
});

test('rejects spectrum count mismatch, dropped peaks and different files, even if compared subset matches', async()=>{
  await withFixture(async(input)=>{
    const w=await exportWasmSpectra({inputPath:input,createOpenMS:mockOpenMS([])});
    const n=asNative(w);
    n.totalPeaks++;
    assert.throws(()=>compareSpectra(n,w),/totalPeaks inconsistent/);
    n.totalPeaks--;
    n.spectra[0].peakCount--;
    assert.throws(()=>compareSpectra(n,w),/Malformed native_openms scan/);
    n.spectra[0].peakCount++;
    n.input='/some/other/fixture.mzML';
    assert.equal(compareSpectra(n,w).pass,false);
  });
});

test('rejects missing spectra or oversized full-array export, cleans up after failure', async()=>{
  await withFixture(async(input)=>{
    const log=[];
    await assert.rejects(exportWasmSpectra({inputPath:input,createOpenMS:mockOpenMS(log,{invalid:true})}),/Unexpected typed peak arrays/);
    assert.deepEqual(log.slice(-4),['deleteSpectrum:0','deleteHandler','deleteExperiment','unmount']);
    const log2=[];
    await assert.rejects(exportWasmSpectra({inputPath:input,createOpenMS:mockOpenMS(log2),maxPeaks:3}),/refusing truncation/);
    assert.deepEqual(log2.slice(-4),['deleteSpectrum:1','deleteHandler','deleteExperiment','unmount']);
    const log3=[];
    await assert.rejects(exportWasmSpectra({inputPath:input,createOpenMS:mockOpenMS(log3,{badParse:true})}),/invalid indexed fixture/);
    assert.deepEqual(log3.slice(-3),['deleteHandler','deleteExperiment','unmount']);
  });
});

test('limits are evaluated before instantiating WASM module',async()=>{
  await withFixture(async(input)=>{
    let loaded=false;
    const factory=async()=>{loaded=true;throw Error('factory should not run');};
    await assert.rejects(exportWasmSpectra({inputPath:input,createOpenMS:factory,maxScans:0}),/maxScans/);
    await assert.rejects(exportWasmSpectra({inputPath:input,createOpenMS:factory,maxInputMiB:0.0000001}),/byte limit/);
    assert.equal(loaded,false);
  });
});

test('tiny scan RT changes and non-finite peak values do not silently pass',async()=>{
  await withFixture(async(input)=>{
    const w=await exportWasmSpectra({inputPath:input,createOpenMS:mockOpenMS([])});
    const n=asNative(w);
    n.spectra[0].rt+=0.001;
    assert.equal(compareSpectra(n,w).pass,false);
    n.spectra[0].rt=w.spectra[0].rt;
    n.spectra[0].intensity[0]=NaN;
    assert.throws(()=>compareSpectra(n,w),/Malformed native_openms scan/);
  });
});
