/**
 * Dependency-free Chromium smoke test for the STATIC OpenDIA browser preview.
 *
 * Usage after npm run build:
 *   node scripts/smoke-web-preview.mjs
 *   VITE_PUBLIC_BASE=/my-repo/ node scripts/smoke-web-preview.mjs
 *   node scripts/smoke-web-preview.mjs --self-test  # CDP harness check only
 *
 * Requires Node >=22 (global WebSocket), and Chromium/Chrome (CHROME_BIN).
 * Never opens native scientific files, uploads results or launches OpenDIA.
 */
import {spawn, spawnSync} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {hasResultsPrivacyNotice, hasResultsScoringLimitation} from './smoke-web-privacy.mjs';

// The Chrome DevTools Protocol connection uses Node's built-in WebSocket.
// Node 18 can build and test the GUI but does not expose that API.
// Fail before starting Chromium or Vite, with a concrete remedy.
if (typeof globalThis.WebSocket !== 'function') {
  throw new Error(
    `Browser smoke requires Node.js 22+ with global WebSocket; detected ${process.version}. ` +
    `Switch to Node 22 (for example: nvm install 22; nvm use 22) ` +
    `and rerun node scripts/smoke-web-preview.mjs.`
  );
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const selfTest = process.argv.includes('--self-test');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const timeoutMs = 22_000;
const debug = (...a) => { if(process.env.SMOKE_DEBUG) console.error('[smoke]', ...a); };

function chromePath() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  for (const bin of ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    const result = spawnSync('which', [bin], {encoding:'utf8'});
    if (result.status === 0 && result.stdout.trim()) return result.stdout.trim();
  }
  throw new Error('Chromium/Google Chrome not installed. Set CHROME_BIN to a working executable.');
}

async function until(run, description, ms = timeoutMs) {
  const start = Date.now();
  let last;
  while (Date.now() - start < ms) {
    try {const value = await run(); if (value) return value;}
    catch (e) {last = e;}
    await sleep(160);
  }
  throw new Error(`Timed out waiting for ${description}${last ? `: ${last.message}` : ''}`);
}

class CDP {
  constructor(url) {
    this.ws = new WebSocket(url);
    this.id = 0;
    this.pending = new Map();
    this.exceptions = [];
    this.remoteRequests = [];
    this.origin = '';
    this.ws.addEventListener('message', (event) => {
      let data;
      try {data = JSON.parse(String(event.data));} catch {return;}
      if (data.id && this.pending.has(data.id)) {
        const p = this.pending.get(data.id); this.pending.delete(data.id);
        data.error ? p.reject(new Error(JSON.stringify(data.error))) : p.resolve(data.result);
      }
      if (data.method === 'Runtime.exceptionThrown') {
        const d = data.params.exceptionDetails;
        this.exceptions.push(d?.text || d?.exception?.description || 'Uncaught browser exception');
      }
      if (data.method === 'Network.requestWillBeSent') {
        const u = data.params.request?.url || '';
        if (/^https?:\/\//.test(u) && !u.startsWith(this.origin)) this.remoteRequests.push(u);
      }
    });
  }
  async ready() {
    await until(() => this.ws.readyState === WebSocket.OPEN, 'DevTools WebSocket');
    await Promise.all([this.send('Runtime.enable'), this.send('Page.enable'), this.send('Network.enable')]);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {this.pending.delete(id); reject(new Error(`CDP timeout: ${method}`));}, 12000);
      this.pending.set(id, {
        resolve: v => {clearTimeout(timer); resolve(v);},
        reject: e => {clearTimeout(timer); reject(e);},
      });
      this.ws.send(JSON.stringify({id, method, params}));
    });
  }
  async evaluate(expr) {
    const r = await this.send('Runtime.evaluate', {expression:expr, returnByValue:true, awaitPromise:true});
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result?.value;
  }
  close() {this.ws.close();}
}

let browser, preview, cdp;
const profile = await mkdtemp(join(tmpdir(), 'opendia-web-smoke-'));
try {
  let url;
  if (selfTest) {
    const html = `<!doctype html><html><body><h1>Identification and quantification QC</h1><div class="web-preview-banner" role="status">Browser Results: Local TSV selections stay in your browser; completed job TSV/matrix artifacts are read from the same-machine worker on request. No data is uploaded to a public server.</div><button>Results TSV</button><button>Open output folder</button><div class="web-preview-disabled" data-tour="results-score">Scored OSW/OSWPQ and XIC/XIM: native reader not connected in browser mode. This local worker currently serves only completed TSV/matrix artifacts; it does not generate substitute FDR values.</div><div id="app"></div><button>Assistant</button><button>Analysis</button><button>Results</button><script>
      document.querySelectorAll('button').forEach(b=>b.onclick=()=>{
        if(b.textContent==='Assistant')document.querySelector('#app').innerHTML='<p>AI Assistant requires the desktop app</p>';
        if(b.textContent==='Analysis')document.querySelector('#app').innerHTML='<button disabled>Run analysis</button>';
        if(b.textContent==='Results')document.querySelector('#app').innerHTML='<h2>Unfiltered score QC</h2>';
      });</script></body></html>`;
    url = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
  } else {
    const base = process.env.VITE_PUBLIC_BASE || '/';
    if (!base.startsWith('/') || !base.endsWith('/') || base.includes('..') || base.includes('//')) throw new Error('Invalid VITE_PUBLIC_BASE');
    // The repo's installed Vite serves the built assets; no arbitrary static filesystem server.
    const vite = join(root,'node_modules','vite','bin','vite.js');
    const port = 4173;
    preview = spawn(process.execPath,[vite,'preview','--host','127.0.0.1','--port',String(port),'--strictPort'],{
      cwd:root, env:process.env, stdio:['ignore','pipe','pipe'],
    });
    let output = '';
    preview.stdout.on('data',b=>{output+=b.toString();});
    preview.stderr.on('data',b=>{output+=b.toString();});
    url = `http://127.0.0.1:${port}${base}`;
    await until(async()=>{
      if (preview.exitCode !== null) throw new Error(`Vite preview exited: ${preview.exitCode} ${output}`);
      const response = await fetch(url); return response.ok;
    },'Vite preview server');
  }

  debug('starting chromium',url.slice(0,80));
  browser = spawn(chromePath(), [
    '--headless=new','--no-first-run','--no-default-browser-check','--disable-gpu',
    '--disable-dev-shm-usage','--no-sandbox','--no-proxy-server','--remote-allow-origins=*',
    '--remote-debugging-port=0',`--user-data-dir=${profile}`,'about:blank',
  ], {stdio:['ignore','ignore','pipe']});
  let chromeErrors = '';
  browser.stderr.on('data', b=>{chromeErrors += b.toString();});
  const portFile = join(profile,'DevToolsActivePort');
  const cdpPort = Number((await until(async()=>{
    if (browser.exitCode !== null) throw new Error(`Chromium exited: ${browser.exitCode}: ${chromeErrors.slice(-1000)}`);
    try {return (await readFile(portFile,'utf8')).split('\n')[0];} catch {return false;}
  },'Chromium DevTools port')).trim());
  debug('devtools port',cdpPort);
  const tabs = await until(async()=>{const r=await fetch(`http://127.0.0.1:${cdpPort}/json/list`);return r.ok ? await r.json() : null;},'Chromium tab');
  const page = tabs.find(t=>t.type === 'page');
  if (!page?.webSocketDebuggerUrl) throw new Error('No Chromium page target');
  debug('connecting CDP',page.webSocketDebuggerUrl);
  cdp = new CDP(page.webSocketDebuggerUrl);
  await cdp.ready();
  debug('cdp ready');
  cdp.origin = new URL(url).origin;
  const navResult=await cdp.send('Page.navigate',{url}); debug('navigation result',JSON.stringify(navResult));
  if(navResult.errorText) throw new Error(`Chromium navigation failed: ${navResult.errorText}`);
  debug('navigated',await cdp.evaluate('location.href'),JSON.stringify((await cdp.evaluate('document.body?.innerText'))?.slice(0,500)));
  async function clickButton(label) {
    const expr = `(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent?.trim()===${JSON.stringify(label)});if(!b)return false;b.click();return true;})()`;
    if (!await cdp.evaluate(expr)) throw new Error(`Missing button: ${label}`);
  }
  // The installed application starts on Analysis in both Tauri and browser mode.
  // This harness self-test has its own static Results fixture, so check real startup only for the Vite app.
  if (!selfTest) {
    await until(async()=>await cdp.evaluate(`document.body?.innerText?.includes('New analysis')`),'Analysis startup page');
    await clickButton('Results');
  }
  await until(async()=>await cdp.evaluate(`document.body?.innerText?.includes('Identification and quantification QC')`),'Results page rendering');
  // Verify the actual Results privacy banner, not a parent element's innerText.
  // The same predicate has a runnable regression test using the user's DOM snapshot.
  const privacyExpression = `(${hasResultsPrivacyNotice.toString()})(document)`;
  try {
    await until(async()=>await cdp.evaluate(privacyExpression),'browser privacy notice');
  } catch(error) {
    const rendered=await cdp.evaluate(`(()=>({
      url:location.href,
      resultsPresent:!!document.querySelector('.results-content'),
      privacyPredicate:(${hasResultsPrivacyNotice.toString()})(document),
      banners:[...document.querySelectorAll('.web-preview-banner')].map(e=>({role:e.getAttribute('role'),text:e.textContent?.slice(0,600)})),
      visibleText:document.body?.innerText?.slice(0,1300)
    }))()`);
    throw new Error(`${error.message}. Rendered Results snapshot: ${JSON.stringify(rendered)}. Rebuild with npm run build if the served bundle is stale.`);
  }

  // The production browser Results UI must not offer fabricated demonstration data.
  if (await cdp.evaluate(`[...document.querySelectorAll('button')].some(b=>b.textContent?.trim()==='Load synthetic example')`))
    throw new Error('Synthetic Results button must not be exposed in the browser workspace');
  if (!await cdp.evaluate(`[...document.querySelectorAll('button')].some(b=>b.textContent?.trim()==='Results TSV')`))
    throw new Error('Results TSV import is missing');
  // Require the real Results limitation: no native scored workflow queries or invented FDR.
  // Serialise the same tested predicate as the privacy assertion: no inline regex
  // escaping through a JS template string (which previously broke in Chromium).
  await until(async()=>await cdp.evaluate(`(${hasResultsScoringLimitation.toString()})(document)`),
    'browser-only scoring limitation');

  await clickButton('Assistant');
  await until(async()=>await cdp.evaluate(`document.body.innerText.includes('AI Assistant requires the desktop app')`),'Assistant capability notice');
  await clickButton('Analysis');
  await until(async()=>await cdp.evaluate(`!!document.querySelector('[data-tour="analysis-run"] button[disabled]') || !!document.querySelector('button[disabled]')`),'disabled native analysis');
  await clickButton('Results');
  await until(async()=>await cdp.evaluate(`document.body.innerText.includes('Identification and quantification QC')`),'Results navigation');
  await sleep(250);
  if (cdp.exceptions.length) throw new Error(`Browser exceptions: ${cdp.exceptions.join('; ')}`);
  if (cdp.remoteRequests.length) throw new Error(`Unexpected remote requests: ${cdp.remoteRequests.join('; ')}`);
  console.log(`${selfTest?'CDP harness self-test':'OpenDIA browser preview smoke'} PASS: local page, real Results import controls, native-science safety, navigation, and no remote requests/exceptions.`);
} finally {
  try {cdp?.close();} catch {}
  try {browser?.kill('SIGTERM');} catch {}
  try {preview?.kill('SIGTERM');} catch {}
    await rm(profile,{recursive:true,force:true,maxRetries:4,retryDelay:100});
}
