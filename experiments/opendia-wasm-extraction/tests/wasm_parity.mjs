// Compare native scientific output to the generated WASM ABI using exactly the
// same fixture. This script runs ONLY after an actual em++ compilation.
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const dir = dirname(fileURLToPath(import.meta.url));
const build = join(dir, '../build');
const js = join(build, 'generated/kernel.mjs');
const native = join(build, 'native_results.txt');
if (!existsSync(js) || !existsSync(native)) throw new Error('Compile native and WASM kernels first');
const { default: create } = await import(js);
const wasm = await create({ locateFile: name => join(build, 'generated', name) });
const rows = readFileSync(join(dir, 'spectrum.csv'), 'utf8').trim().split(/\r?\n/).slice(1).map(x=>x.split(',').map(Number));
const p = [0,1,2].map(()=>wasm._malloc(5*8));
const o = wasm._malloc(3*8);
try {
  rows.forEach((row,i) => row.forEach((value,j) => {wasm.HEAPF64[p[j]/8+i]=value;}));
  const expected = Object.fromEntries(readFileSync(native,'utf8').trim().split(/\r?\n/)
    .filter(s=>s.startsWith('NO_IM') || s.startsWith('WITH_IM'))
    .map(s=>{const [name,...parts]=s.split(/\s+/);return [name,parts.map(Number)];}));
  for (const [name,enabled,lo,hi] of [['NO_IM',0,0,0],['WITH_IM',1,0.9,1.3]]) {
    assert.equal(wasm._od_integrate(p[0],p[1],enabled?p[2]:0,5,100.1,100.4,enabled,lo,hi,o),0);
    const actual=Array.from(wasm.HEAPF64.subarray(o/8,o/8+3));
    actual.forEach((got,i)=> assert.ok(Math.abs(got-expected[name][i]) <= 1e-9*Math.max(1,Math.abs(expected[name][i])),
      `${name}[${i}] native ${expected[name][i]}, wasm ${got}`));
  }
  console.log('native_vs_wasm_extraction_parity=PASS');
} finally {
  wasm._free(o);p.forEach(x=>wasm._free(x));
}
