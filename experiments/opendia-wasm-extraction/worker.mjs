// Local-only proof of concept: the numerical kernel runs in OpenMS-derived WASM.
// Raw CSV text never leaves this worker; no network request transmits it.
let modulePromise;
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_PEAKS = 1_000_000;

function parseSpectrum(csv) {
  if (csv.length > MAX_BYTES) throw new Error('CSV exceeds experimental 20 MiB limit');
  const mz = [], intensity = [], mobility = [];
  let hasMobility = false;
  for (const raw of csv.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || /^mz\s*[,\t]/i.test(line)) continue;
    const pieces = line.split(/[,\t]/).map(s => s.trim());
    if (pieces.length !== 2 && pieces.length !== 3) throw new Error('Expected mz,intensity[,mobility] columns');
    if (mz.length === 0) hasMobility = pieces.length === 3;
    if ((pieces.length === 3) !== hasMobility) throw new Error('Mixed mobility column counts');
    const values = pieces.map(v => v ? Number(v) : Number.NaN);
    if (values.some(v => !Number.isFinite(v))) throw new Error('Non-finite or empty spectral value');
    mz.push(values[0]); intensity.push(values[1]);
    if (hasMobility) mobility.push(values[2]);
    if (mz.length > MAX_PEAKS) throw new Error('Spectrum exceeds 1 million-peak pilot limit');
  }
  if (!mz.length) throw new Error('No spectrum peaks supplied');
  for (let i=1; i<mz.length; ++i) if (mz[i] < mz[i-1]) throw new Error('m/z values must be sorted');
  return { mz, intensity, mobility, hasMobility };
}

function copyDoubles(module, values) {
  if (!values.length) return 0;
  const p = module._malloc(values.length * 8);
  if (!p) throw new Error('WASM allocation failed');
  // Memory may grow between allocations, so acquire the current HEAPF64 view.
  module.HEAPF64.set(values, p / 8);
  return p;
}

async function execute(msg) {
  const source = parseSpectrum(msg.csv);
  const mzMin = Number(msg.mzMin), mzMax = Number(msg.mzMax);
  const imMin = Number(msg.imMin), imMax = Number(msg.imMax);
  if (!Number.isFinite(mzMin) || !Number.isFinite(mzMax) || mzMin > mzMax ||
      (msg.filterMobility && (!source.hasMobility || !Number.isFinite(imMin) ||
        !Number.isFinite(imMax) || imMin > imMax))) throw new Error('Invalid extraction interval');
  modulePromise ||= import('./build/generated/kernel.mjs').then(m => m.default({
    locateFile: name => new URL(`./build/generated/${name}`, import.meta.url).href,
  }));
  const module = await modulePromise;
  let pMz=0, pInt=0, pIm=0, pOut=0;
  try {
    pMz = copyDoubles(module, source.mz);
    pInt = copyDoubles(module, source.intensity);
    if (msg.filterMobility) pIm = copyDoubles(module, source.mobility);
    pOut = module._malloc(3*8);
    if (!pOut) throw new Error('WASM output allocation failed');
    const status = module._od_integrate(pMz,pInt,pIm,source.mz.length,
      mzMin,mzMax,Number(Boolean(msg.filterMobility)),imMin || 0,imMax || 0,pOut);
    if (status !== 0) throw new Error(`OpenMS extraction returned status ${status}`);
    const values = Array.from(module.HEAPF64.subarray(pOut/8,pOut/8+3));
    return {peakCount:source.mz.length, intensity:values[0], weightedMz:values[1], weightedIm:values[2],
      scientificContract:'OpenMS DIAHelper::integrateWindow_ (raw sums, m/z half-open)',
      source:'verbatim OpenMS C++ kernel compiled to WASM'};
  } finally {
    for (const p of [pOut,pIm,pInt,pMz]) if (p) module._free(p);
  }
}

self.onmessage = async event => {
  try { self.postMessage({ok:true,result:await execute(event.data)}); }
  catch (error) { self.postMessage({ok:false,error:String(error?.message || error)}); }
};
