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
  assert.match(app,/capabilities\.nativeAssistant\?<AssistantWorkspace/);
  assert.match(app,/No raw files are uploaded until/);
  assert.match(results,/isTauri\(\)\?<div className="score-section"/);
  assert.match(results,/SYNTHETIC EXAMPLE/);
  assert.match(main,/const popup = isTauri\(\)/);
});

test('GitHub Pages preview requires explicit approval and never bundles C++ engine',()=>{
  const yaml=source('.github/workflows/web-preview.yml');
  assert.match(yaml,/workflow_dispatch/);
  assert.match(source('scripts/verify-web-approval.mjs'),/docs.*WEB_PREVIEW_READY\.md/);
  assert.match(yaml,/upload-pages-artifact/);
  assert.doesNotMatch(yaml,/cargo build|build-appimage/);
});

test('deployment requires source-matched manual acceptance and a headless browser check', async()=>{
  const yaml=source('.github/workflows/web-preview.yml');
  assert.match(yaml,/node scripts\/smoke-web-preview\.mjs/);
  assert.match(yaml,/node scripts\/verify-web-approval\.mjs/);
  assert.match(yaml,/fetch-depth:\s*0/);
  assert.ok(yaml.indexOf('smoke-web-preview.mjs') < yaml.indexOf('deploy-pages@v4'));
  const script=source('scripts/smoke-web-preview.mjs');
  assert.match(script,/Runtime\.exceptionThrown/);
  assert.match(script,/Network\.requestWillBeSent/);
  assert.match(script,/SYNTHETIC EXAMPLE/);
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
  assert.match(app,/onWorkerOrigin \?/);
  assert.match(app,/never enter a worker token on a public site|cannot connect to or receive a local session token/);
});


test('browser analysis uses real file pickers, authenticated uploads, and progress without changing desktop dialogs',()=>{
  const app=source('src/App.tsx');
  const client=source('src/webAnalysis.ts');
  assert.match(app,/rawFilePicker\.current\?\.click\(\)/);
  assert.match(app,/referencePicker\.current\?\.click\(\)/);
  assert.match(app,/rawFolderPicker\.current\?\.click\(\)/);
  assert.match(app,/uploadWorkerFile/);
  assert.match(app,/uploadWorkerDirectory/);
  assert.match(client,/X-OpenDIA-Session/);
  assert.match(client,/xhr\.upload\.onprogress/);
  assert.match(app,/isDesktop\?void chooseFiles\('raw'\)/);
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


test('browser Bruker directory picker attaches directory mode when the Analysis tab mounts',()=>{
  const app=source('src/App.tsx');
  assert.match(app,/const attachRawFolderPicker = \(node:HTMLInputElement\|null\)/);
  assert.match(app,/node\.setAttribute\('webkitdirectory',''\)/);
  assert.match(app,/ref=\{attachRawFolderPicker\}/);
  assert.doesNotMatch(app,/useEffect\(\(\)=>\{rawFolderPicker\.current\?\.setAttribute/);
  assert.match(app,/accept=\"\.mzML,\.mzXML,\.sqMass,\.raw,\.d\.zip\"/);
});


test('browser run readiness explains missing DIA inputs and other blockers in priority order',async()=>{
  const {browserRunBlocker}=await import('../src/webAnalysis.ts');
  const state={connected:true,uploading:false,rawFiles:[],reference:'/worker/library.pqp',previewError:''};
  assert.match(browserRunBlocker(state),/at least one raw DIA/i);
  assert.match(browserRunBlocker({...state,connected:false}),/Connect the local/i);
  assert.match(browserRunBlocker({...state,uploading:true}),/Finish uploading/i);
  assert.match(browserRunBlocker({...state,rawFiles:['/worker/sample.d'],reference:''}),/FASTA database or spectral library/i);
  assert.equal(browserRunBlocker({...state,rawFiles:['/worker/sample.d']}),null);
  assert.equal(browserRunBlocker({...state,rawFiles:['/worker/sample.d'],previewError:'Unsupported advanced argument.'}),'Unsupported advanced argument.');

  const app=source('src/App.tsx');
  assert.match(app,/disabled=\{!!runBlocker\}/);
  assert.match(app,/title=\{runBlocker\?\?'Start OpenDIA analysis'\}/);
  assert.match(app,/No raw DIA inputs selected/);
  assert.match(app,/Reference library\/database uploaded/);
});
