import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {platformCapabilities,exampleResultsTsv,exampleMatrixTsv,EXAMPLE_RESULTS_NAME} from '../src/browserPreview.ts';
import {readResults,filterResultRows} from '../src/results.ts';
import {readMatrix} from '../src/matrix.ts';

const source=(path)=>readFileSync(join(process.cwd(),path),'utf8');

test('browser preview never advertises native execution or local installer capabilities',()=>{
  assert.deepEqual(platformCapabilities(false),{
    desktop:false,localTsvImport:true,nativeAnalysis:false,scoredWorkflowQueries:false,
    nativeTraceDecode:false,nativeAssistant:false,installerManagement:false,
  });
  assert.equal(platformCapabilities(true).nativeAnalysis,true);
});

test('desktop and localhost browser start on Analysis; preview smoke explicitly visits Results',()=>{
  const app=source('src/App.tsx');
  const smoke=source('scripts/smoke-web-preview.mjs');
  assert.match(app,/const \[workspace,setWorkspace\] = useState<Workspace>\('Analysis'\)/);
  assert.doesNotMatch(app,/isDesktop\s*\?\s*'Analysis'\s*:\s*'Results'/);
  assert.match(smoke,/Analysis startup page/);
  assert.match(smoke,/if \(!selfTest\) \{[\s\S]*?await clickButton\('Results'\)/);
  assert.match(app,/setResultSelectionNonce\(value=>value\+1\);setWorkspace\('Results'\)/);
});

test('synthetic preview uses the actual Results parser and exact decimal feature IDs',async()=>{
  const rows=await readResults(new Blob([exampleResultsTsv()]));
  assert.match(EXAMPLE_RESULTS_NAME,/SYNTHETIC/);
  assert.equal(rows.totalRows,48);
  assert.equal(rows.rows.length,48);
  const f=rows.columns.find(c=>c.kind==='featureId');
  assert.ok(f);
  assert.equal(rows.rows[0].cells[rows.columns.indexOf(f)],'9007199254741001');
  assert.equal(rows.runs.length,2);
  assert.ok(rows.thresholdCounts);
  assert.ok(rows.thresholdCounts.at1pct.rows>0);
  assert.ok(rows.thresholdCounts.at1pct.rows<48);
  assert.equal(filterResultRows(rows.rows,'','',0.01).rows.every(r=>r.q!==null&&r.q<=0.01),true);
});

test('synthetic matrix exercises the same readMatrix QC path as user TSVs',async()=>{
  const m=await readMatrix(new Blob([exampleMatrixTsv()]),'protein');
  assert.equal(m.rows,18);
  assert.equal(m.samples.length,2);
  assert.ok(m.samples.some(s=>s.detected>0));
});

test('web surface does not expose fake OSW scores or an unrestricted browser AI client',()=>{
  const app=source('src/App.tsx');
  const results=source('src/ResultsExplorer.tsx');
  const main=source('src/main.tsx');
  assert.match(app,/isDesktop\|\|workerConnected\?<AssistantWorkspace/);
  assert.match(source('src/webAssistant.ts'),/workerReachable\(\)/);
  assert.match(source('scripts/web-analysis-server.mjs'),/\/api\/local\/assistant\/chat/);
  assert.match(app,/No runs added yet/);
  assert.match(results,/scienceAvailable\)\?<div className="score-section"/);
  assert.match(results,/Example data, not a real measurement/);
  assert.match(main,/const popup = isTauri\(\)/);
});

test('GitHub Pages preview requires explicit approval and never bundles C++ engine',()=>{
  const yaml=source('.github/workflows/web-preview.yml');
  assert.match(yaml,/workflow_dispatch/);
  assert.match(source('scripts/verify-web-approval.mjs'),/'\.github','web-preview','READY\.md'/);
  assert.match(yaml,/upload-pages-artifact/);
  assert.doesNotMatch(yaml,/cargo build|build-appimage/);
});

test('deployment requires source-matched manual acceptance and a headless browser check', async()=>{
  const yaml=source('.github/workflows/web-preview.yml');
  assert.match(yaml,/node scripts\/smoke-web-preview\.mjs/);
  assert.match(yaml,/node scripts\/verify-web-approval\.mjs/);
  assert.match(yaml,/fetch-depth:\s*0/);
  assert.ok(yaml.indexOf('smoke-web-preview.mjs') < yaml.indexOf('deploy-pages@'));
  const script=source('scripts/smoke-web-preview.mjs');
  assert.match(script,/Runtime\.exceptionThrown/);
  assert.match(script,/Network\.requestWillBeSent/);
  assert.match(script,/Synthetic Results button must not be exposed/);
  assert.match(script,/Results table import is missing/);
  assert.match(yaml,/if: \$\{\{ github\.event_name == 'workflow_dispatch' && !inputs\.alpha \}\}/); // a push or an alpha test build skips the acceptance record
  assert.match(yaml,/push:\n    branches: \[main\]/);
});

test('web acceptance fails closed for missing signoffs or placeholder commit', async()=>{
  const {parseApproval, ensureApprovedSource} = await import('../scripts/web-approval.mjs');
  const valid=`Approval: approved\nTested-commit: ${'a'.repeat(40)}\nTested-date: 2026-10-12\nTester: Release tester\nChromium: passed\nFirefox: passed\nDesktop: passed\nPrivacy: passed\n`;
  assert.equal(parseApproval(valid).Approval,'approved');
  for(const bad of ['Approval: pending','Firefox: pending','Tested-commit: '+ '0'.repeat(40).slice(0,7),'Tester: YOUR_NAME']){
    const line=bad.split(':')[0];
    assert.throws(()=>parseApproval(valid.replace(new RegExp(`^${line}:.*$`,'m'),bad)));
  }
  const approved=parseApproval(valid);
  assert.doesNotThrow(()=>ensureApprovedSource(approved,args=>args[0]==='diff'?'':''));
  assert.throws(()=>ensureApprovedSource(approved,args=>args[0]==='diff'?'src/App.tsx':''),/source changed/i);
});


test('browser smoke fails clearly before launching Chromium without a WebSocket API',()=>{
  // Emulate Node 18 on any test runtime by removing the global API.
  const result=spawnSync(process.execPath,[
    '-e',
    'globalThis.WebSocket = undefined; import("./scripts/smoke-web-preview.mjs")',
  ],{cwd:process.cwd(),encoding:'utf8',timeout:10000});
  assert.equal(result.status,1,result.stderr);
  assert.match(result.stderr,/Browser smoke requires Node\.js 22\+/);
  assert.match(result.stderr,/nvm install 22/);
  assert.doesNotMatch(result.stderr,/ReferenceError: WebSocket is not defined/);
});

test('browser worker token cannot be sent to a remote or public-origin web preview',async()=>{
  const {isWorkerOrigin}=await import('../src/webAnalysis.ts');
  assert.equal(isWorkerOrigin('127.0.0.1','http:'),true);
  for(const [host,protocol] of [['example.github.io','https:'],['localhost','http:'],['127.0.0.1','https:'],['127.0.0.2','http:']]){
    assert.equal(isWorkerOrigin(host,protocol),false);
  }
  const app=source('src/App.tsx');
  assert.match(app,/connectWorker\(\)/); // same-origin cookie session; no token entry
  assert.doesNotMatch(app,/type="password" aria-label="Local worker session token"/);
  // The worker page uses its cookie; the hosted web app sends the key only to http://127.0.0.1 and no cookies.
  const link=source('src/workerLink.ts');
  assert.match(link,/url: `http:\/\/127\.0\.0\.1:\$\{hosted\.port\}\$\{path\}`, headers: \{'X-OpenDIA-Session': hosted\.key\}, credentials: 'omit'/);
  assert.match(link,/credentials: 'same-origin'/);
  for(const file of ['webAnalysis','webControl','webAssistant','fastaDownload','rawApi','scienceService'])
    assert.doesNotMatch(source(`src/${file}.ts`),/[^.\w]fetch\(/,`${file} calls the worker through workerFetch`);
  const {parseWorkerLink}=await import('../src/workerLink.ts');
  const key='a'.repeat(48);
  assert.deepEqual(parseWorkerLink(`#worker=8765&key=${key}`),{port:8765,key});
  for(const bad of ['',`#worker=0&key=${key}`,`#worker=8765&key=${key.slice(1)}`,'#worker=8765&key=../x',`#worker=70000&key=${key}`])
    assert.equal(parseWorkerLink(bad),null,bad);
});


test('browser and desktop share the file buttons; the browser opens its own dialog; drag/drop staging remains authenticated',()=>{
  const app=source('src/App.tsx');
  const client=source('src/webAnalysis.ts');
  assert.match(app,/async function chooseAnalysisPath\(kind:'raw'\|'rawFolder'\|'reference'\|'output'\)/);
  assert.match(app,/if \(isDesktop\) await chooseFiles\(kind\)/);
  // The web version opens its own file dialog (OpenDIA may run on another computer); the system dialog is an option in it.
  assert.match(app,/else if \(workerConnected && !running && !uploading\) setWorkerPicker\(kind==='rawFolder'\?'raw':kind\)/);
  assert.match(app,/onSystemDialog=\{workerPicker==='fastaFolder'\?undefined:\(\)=>\{const kind=workerPicker;setWorkerPicker\(null\);void selectWithNativeDialog\(kind\);\}\}/);
  assert.match(app,/uploadWorkerFile/); // Drag/drop fallback, not a redundant picker button.
  assert.match(app,/uploadWorkerDirectory/);
  assert.match(client,/X-OpenDIA-Session/);
  assert.match(client,/xhr\.upload\.onprogress/);
  assert.doesNotMatch(app,/rawFilePicker|referencePicker|rawFolderPicker/);
});

test('browser advanced parameters remain editable and are checked by the native argument builder',()=>{
  const app=source('src/App.tsx');
  const worker=source('scripts/web-analysis-server.mjs');
  assert.match(app,/aria-label="Advanced OpenDIA arguments" value=\{config\.extraArgs\} onChange=/);
  assert.doesNotMatch(app,/value=\{config\.extraArgs\} disabled=\{!isDesktop\}/);
  assert.match(app,/validateAdvanced\(advancedTokens\)/);
  assert.match(worker,/const checked=\{\.\.\.raw,executable:exe,rawFiles:paths,reference,outputDir\}/);
  assert.match(worker,/args=buildArgs\(checked\)/);
  assert.doesNotMatch(worker,/extraArgs:''/);
});


test('Bruker directory selection uses the same file dialog, not a second HTML picker',()=>{
  const app=source('src/App.tsx');
  assert.match(app,/chooseAnalysisPath\('rawFolder'\)/);
  assert.doesNotMatch(app,/showDirectoryPicker|webkitdirectory|chooseBrukerDirectory/);
  assert.match(app,/uploadChosenDirectory\(await collectDroppedBrukerDirectory\(directories\[0\]\)\)/);
});

test('browser run readiness explains missing DIA inputs and other blockers in priority order',async()=>{
  const {browserRunBlocker}=await import('../src/webAnalysis.ts');
  const state={connected:true,uploading:false,rawFiles:[],reference:'/worker/library.pqp',previewError:''};
  assert.match(browserRunBlocker(state),/at least one DIA run/i);
  assert.match(browserRunBlocker({...state,connected:false}),/not running/i);
  assert.match(browserRunBlocker({...state,uploading:true}),/finish copying/i);
  assert.match(browserRunBlocker({...state,rawFiles:['/worker/sample.d'],reference:''}),/protein database \(FASTA\) or spectral library/i);
  assert.equal(browserRunBlocker({...state,rawFiles:['/worker/sample.d']}),null);
  assert.equal(browserRunBlocker({...state,rawFiles:['/worker/sample.d'],previewError:'Unsupported advanced argument.'}),'Unsupported advanced argument.');

  const app=source('src/App.tsx');
  assert.match(app,/disabled=\{!!runBlocker\}/);
  assert.match(app,/title=\{runBlocker\?\?'Start the analysis'\}/);
  assert.match(app,/No runs added yet/);
  assert.match(app,/'Library added\.'/);
});


test('Bruker directory drag/drop keeps the staging fallback without extra buttons',()=>{
  const app=source('src/App.tsx');
  assert.match(app,/onDrop=\{e=>\{void dropRawData\(e\);\}\}/);
  assert.match(app,/collectDroppedBrukerDirectory/);
  assert.match(app,/uploadChosenDirectory/);
  assert.match(app,/onClick=\{\(\)=>void chooseAnalysisPath\('rawFolder'\)\}/);
  const worker=source('scripts/web-analysis-server.mjs');
  assert.match(worker,/LOCAL_WORKER_PROTOCOL/);
  assert.match(worker,/protocolVersion:LOCAL_WORKER_PROTOCOL/);
  assert.match(worker,/\.d\.zip/);
});

test('browser smoke uses the tested Results banner predicate and retains the native-scoring guard',()=>{
  const results=source('src/ResultsExplorer.tsx');
  const smoke=source('scripts/smoke-web-preview.mjs');
  const privacy=source('scripts/smoke-web-privacy.mjs');
  assert.match(results,/className="web-preview-banner" role="status"/);
  assert.match(results,/Your results stay on this computer\. Nothing is uploaded\./);
  assert.match(results,/data-tour="results-score"/);
  assert.match(results,/The results tables below still work/);
  assert.match(smoke,/hasResultsPrivacyNotice\.toString\(\)/);
  assert.match(privacy,/\.web-preview-banner\[role=/);
  assert.match(privacy,/\.textContent/);
  assert.match(smoke,/results-score/);
  assert.match(smoke,/hasResultsScoringLimitation\.toString\(\)/);
  assert.match(privacy,/results tables below still work/);
  assert.match(smoke,/Rendered Results snapshot:/);
  assert.doesNotMatch(smoke,/const text=document\.querySelector\('\.results-content'\)\?\.innerText/);
});
