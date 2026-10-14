import {readFileSync, existsSync} from 'node:fs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
const read = file => readFileSync(file, 'utf8');

test('WASM scientific parity is still exercised against the exported C++ memory view', () => {
  const build = read('experiments/opendia-wasm-extraction/build_spike.sh');
  const parity = read('experiments/opendia-wasm-extraction/tests/wasm_parity.mjs');
  assert.match(build, /EXPORTED_RUNTIME_METHODS=.*HEAPF64/);
  assert.match(build, /node "\$ROOT\/tests\/wasm_parity\.mjs" \|\| return 1/);
  assert.match(parity, /wasm\.HEAPF64/);
  assert.match(build, /wasm_scientific_probe=PASS/);
  assert.doesNotMatch(build, /cp "\$ROOT\/worker\.mjs"|wasm_react_assets=PASS/);
  assert.ok(existsSync('experiments/opendia-wasm-extraction/tests/spectrum.csv'));
});

test('Analysis has one input/configuration workflow, no CSV-only alternative', () => {
  const app = read('src/App.tsx');
  assert.doesNotMatch(app, /WasmExtractionPilot|Experimental WASM extraction needs no token|small spectrum CSV/);
  assert.match(app, /Browser preview:<\/strong> launch the integrated local OpenDIA service/);
  assert.match(app, /className="content-columns"/);
  assert.match(app, /className="work-card web-worker-card"/);
  assert.match(app, /connectWorker\(\)/);
  assert.match(app, /startWorkerJob\(workerToken,config\)/);
  assert.match(app, /No raw files are uploaded in this preview/);
});

test('Experimental WASM artifacts are not bundled into production by the parity build', () => {
  const build = read('experiments/opendia-wasm-extraction/build_spike.sh');
  const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
  assert.doesNotMatch(build, /public\/opendia-wasm-extraction/);
  assert.doesNotMatch(conf.app.security.csp, /wasm-unsafe-eval/);
  assert.doesNotMatch(read('src/styles.css'), /\.wasm-pilot-/);
});
