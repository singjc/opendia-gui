import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { probeOpenMS, supportedInput } from './probe.mjs';

function fakeFactory(log, broken = false) {
  return async () => ({
    mountHostDirectory(mount, folder) { log.push(['mount', mount, folder]); },
    unmount(mount) { log.push(['unmount', mount]); },
    MSExperiment: class {
      getSpectrumSummary() { return [
        {index:0,nativeID:'controllerType=0 controllerNumber=1 scan=1',rt:10,msLevel:1},
        {index:1,nativeID:'controllerType=0 controllerNumber=1 scan=2',rt:10.5,msLevel:2}
      ]; }
      getNrSpectra() { return 2; }
      delete() { log.push(['deleteExperiment']); }
    },
    FileHandler: class {
      loadExperiment(p) { log.push(['read',p]); if (broken) throw new Error('bad mzML'); }
      delete() { log.push(['deleteHandler']); }
    },
    getVersion() { return 'mock'; },
    getMemoryInfo() { return {memoryBytes:1000}; }
  });
}

test('probe mounts the existing directory, never copies input, and cleans up', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'opendia-wasm-host-'));
  try {
    const input = join(folder,'run.mzML');
    await writeFile(input,'MOCK');
    const log=[];
    const result=await probeOpenMS({inputPath:input,createOpenMS:fakeFactory(log)});
    assert.equal(result.scans,2);
    assert.deepEqual(result.levelCounts,{MS1:1,MS2:1});
    assert.equal(result.inputCopiedToVirtualFs,false);
    assert.deepEqual(log.map(x=>x[0]),['mount','read','deleteHandler','deleteExperiment','unmount']);
    assert.equal(log[1][1],'/opendia-input/run.mzML');
  } finally { await rm(folder,{recursive:true,force:true}); }
});

test('parse failure still frees WASM objects and releases the mount', async () => {
  const folder=await mkdtemp(join(tmpdir(),'opendia-wasm-host-'));
  try {
    const input=join(folder,'run.mzML');await writeFile(input,'MOCK');
    const log=[];
    await assert.rejects(probeOpenMS({inputPath:input,createOpenMS:fakeFactory(log,true)}),/bad mzML/);
    assert.deepEqual(log.slice(-3).map(x=>x[0]),['deleteHandler','deleteExperiment','unmount']);
  } finally {await rm(folder,{recursive:true,force:true});}
});

test('experiment format and memory gates run before loading the module', async () => {
  assert.equal(supportedInput('r.mzML.gz'),true);
  assert.equal(supportedInput('r.raw'),false);
  const folder=await mkdtemp(join(tmpdir(),'opendia-wasm-host-'));
  try {
    const input=join(folder,'run.mzML'); await writeFile(input,'MOCK');
    let called=false;
    await assert.rejects(probeOpenMS({inputPath:input,maxInputMiB:0.000001,createOpenMS:async()=>{called=true;}}),/memory budget/);
    assert.equal(called,false);
  } finally { await rm(folder,{recursive:true,force:true}); }
});
