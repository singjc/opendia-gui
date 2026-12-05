import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';
import {
  COMMON_ORGANISMS, fastaEstimate, fastaRequest, matchCommon, organismFromTaxon, progressPercent, progressText,
  resultText, taxonDetail, toggleOrganism, typedTaxonId, DEFAULT_FASTA_OPTIONS,
} from '../src/fastaDownload.ts';

const posix = process.platform !== 'win32';

test('common organisms match by name, scientific name or taxonomy ID', () => {
  assert.deepEqual(matchCommon('yeast').map(o => o.taxonId), [559292, 284812]);
  assert.deepEqual(matchCommon('mus musc').map(o => o.name), ['Mouse']);
  assert.deepEqual(matchCommon('9606').map(o => o.name), ['Human']);
  assert.equal(matchCommon('').length, COMMON_ORGANISMS.length);
  assert.equal(new Set(COMMON_ORGANISMS.map(o => o.taxonId)).size, COMMON_ORGANISMS.length);
});

test('typed taxonomy IDs and UniProt search results become choices', () => {
  assert.equal(typedTaxonId(' 9606 '), 9606);
  assert.equal(typedTaxonId('human'), null);
  assert.equal(typedTaxonId('0'), null);
  const yeast = organismFromTaxon({taxonId:4932, scientificName:'Saccharomyces cerevisiae', commonName:"Baker's yeast", rank:'species', reviewed:7919, unreviewed:1});
  assert.equal(yeast.name, 'Saccharomyces cerevisiae');
  assert.equal(taxonDetail(yeast), "Baker's yeast · ID 4932 · 7,919 reviewed");
  const genus = organismFromTaxon({taxonId:4930, scientificName:'Saccharomyces', commonName:null, rank:'genus', reviewed:0, unreviewed:5});
  assert.equal(taxonDetail(genus), 'whole genus · ID 4930 · no reviewed proteins');
  // A curated organism found by search keeps its friendly name.
  assert.equal(organismFromTaxon({taxonId:9606, scientificName:'Homo sapiens', commonName:'Human', rank:'species', reviewed:1, unreviewed:1}).name, 'Human');
});

test('selection toggles, caps at 20 and builds the backend request', () => {
  const human = COMMON_ORGANISMS[0];
  let selected = toggleOrganism([], human);
  assert.deepEqual(selected.map(o => o.taxonId), [9606]);
  assert.deepEqual(toggleOrganism(selected, human), []);
  const many = Array.from({length:20}, (_, i) => ({taxonId:i + 1, name:`T${i}`}));
  assert.equal(toggleOrganism(many, human).length, 20);
  selected = toggleOrganism(selected, {taxonId:4932, name:'Saccharomyces cerevisiae', scientific:'x', reviewed:5});
  assert.deepEqual(fastaRequest(selected, DEFAULT_FASTA_OPTIONS), {
    organisms:[{taxonId:9606, name:'Human'}, {taxonId:4932, name:'Saccharomyces cerevisiae'}],
    reviewedOnly:true, isoforms:false, contaminants:true, irt:true,
  });
});

test('estimates, progress and result texts are plain', () => {
  const counts = {organisms:[{taxonId:9606, proteins:20430}], contaminants:379, release:'2026_04'};
  assert.equal(fastaEstimate(counts, {contaminants:true, irt:true}), 'About 20,810 proteins, 14 MB');
  assert.equal(fastaEstimate(counts, {contaminants:false, irt:false}), 'About 20,430 proteins, 13 MB');
  assert.equal(fastaEstimate(null, {contaminants:true, irt:true}), '');
  assert.equal(progressPercent({phase:'proteins', label:'Downloading Human', done:5, total:20}), 25);
  assert.equal(progressPercent({phase:'counting', label:'x', done:0, total:0}), null);
  assert.equal(progressText({phase:'proteins', label:'Downloading Human', done:12000, total:20810}), 'Downloading Human: 12,000 of 20,810 proteins');
  assert.equal(resultText({path:'/x.fasta', proteins:20430, contaminants:222, contaminantsSkipped:157, irt:true, release:'2026_04', bytes:1}),
    'Downloaded from UniProt release 2026_04: 20,430 proteins, 222 contaminants and the iRT peptides.');
  assert.equal(resultText({path:'/x.fasta', proteins:17, contaminants:0, contaminantsSkipped:0, irt:false, release:'', bytes:1}),
    'Downloaded from UniProt: 17 proteins.');
});

/** Stands in for `opendia-science --uniprot`: answers like the Rust helper, without network. */
const FAKE_HELPER = `#!/usr/bin/env node
const fs=require('fs');
if(process.argv[2]!=='--uniprot'){process.exit(3);}
let buffer='',started=false;
process.stdin.on('data',chunk=>{
  buffer+=chunk;
  if(started)return;
  const end=buffer.indexOf('\\n');if(end<0)return;
  started=true;
  const {command,args}=JSON.parse(buffer.slice(0,end));
  buffer=buffer.slice(end+1);
  const reply=value=>{console.log(JSON.stringify({ok:true,result:value}));process.exit(0);};
  if(command==='taxonomy_search')reply([{taxonId:7227,scientificName:'Drosophila melanogaster',commonName:'Fruit fly',rank:'species',reviewed:3912,unreviewed:1,query:args.query}]);
  else if(command==='fasta_counts')reply({organisms:args.options.organisms.map(o=>({taxonId:o.taxonId,proteins:100})),contaminants:379,release:'2026_04'});
  else if(command==='fasta_download'){
    console.log(JSON.stringify({progress:{phase:'proteins',label:'Downloading '+args.options.organisms[0].name,done:50,total:100}}));
    if(args.options.organisms[0].name==='Slow'){
      // "cancel" may already be in the buffer when the machine is busy.
      const cancelled=()=>{console.log(JSON.stringify({ok:false,error:'Download cancelled.'}));process.exit(0);};
      if(buffer.includes('cancel'))return cancelled();
      process.stdin.on('data',more=>{if(String(more).includes('cancel'))cancelled();});
      return;
    }
    const path=args.folder+'/uniprot_test.fasta';fs.mkdirSync(args.folder,{recursive:true});fs.writeFileSync(path,'>sp|P1|X\\nPEPTIDEK\\n');
    setTimeout(()=>reply({path,proteins:1,contaminants:0,contaminantsSkipped:0,irt:false,release:'2026_04',bytes:20}),100);
  }
});
`;

test('the localhost worker runs UniProt downloads through the Rust helper', {skip:!posix}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'opendia-fasta-worker-'));
  const dist = join(root, 'dist'), helper = join(root, 'opendia-science'), engine = join(root, 'OpenDIA');
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), '<html></html>');
  writeFileSync(helper, FAKE_HELPER);
  writeFileSync(engine, '#!/bin/sh\n');
  chmodSync(helper, 0o755);
  chmodSync(engine, 0o755);
  let worker;
  try {
    worker = await createLocalWorker({engine, dataRoot:root, outputRoot:join(root, 'out'), distRoot:dist, scienceExecutable:helper, port:0});
    const call = (path, body, origin = worker.url) => fetch(worker.url + path, {
      method:body ? 'POST' : 'GET',
      headers:{'X-OpenDIA-Session':worker.token, ...(body ? {'Content-Type':'application/json', Origin:origin} : {})},
      body:body ? JSON.stringify(body) : undefined,
    });
    const search = await (await call('/api/local/fasta/taxonomy?q=fruit%20fly')).json();
    assert.equal(search.taxa[0].taxonId, 7227);
    assert.equal(search.taxa[0].query, 'fruit fly');

    const options = {organisms:[{taxonId:9606, name:'Human'}], reviewedOnly:true, isoforms:false, contaminants:true, irt:true};
    const counts = await (await call('/api/local/fasta/counts', {options})).json();
    assert.deepEqual(counts.organisms, [{taxonId:9606, proteins:100}]);
    assert.equal((await call('/api/local/fasta/counts', {options:{...options, organisms:[]}})).status, 400);
    assert.equal((await call('/api/local/fasta/counts', {options:{...options, irt:'yes'}})).status, 400);
    assert.equal((await call('/api/local/fasta/counts', {options}, 'https://evil.example')).status, 403);
    assert.equal((await call('/api/local/fasta/download', {options, folder:'relative/dir'})).status, 400);

    const idle = await (await call('/api/local/fasta/download')).json();
    assert.equal(idle.download.state, 'idle');
    assert.match(idle.defaultFolder, /OpenDIA-databases$/);

    const folder = join(root, 'databases');
    assert.equal((await call('/api/local/fasta/download', {options, folder})).status, 202);
    assert.equal((await call('/api/local/fasta/download', {options, folder})).status, 409);
    let state;
    for (let i = 0; i < 50; i++) {
      state = (await (await call('/api/local/fasta/download')).json()).download;
      if (state.state !== 'working') break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(state.state, 'done');
    assert.equal(state.result.path, join(folder, 'uniprot_test.fasta'));
    assert.match(readFileSync(state.result.path, 'utf8'), /^>sp\|P1\|X/);

    // Cancelling stops the helper and reports it.
    assert.equal((await call('/api/local/fasta/download', {options:{...options, organisms:[{taxonId:1, name:'Slow'}]}, folder})).status, 202);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal((await (await call('/api/local/fasta/cancel', {})).json()).cancelRequested, true);
    for (let i = 0; i < 50; i++) {
      state = (await (await call('/api/local/fasta/download')).json()).download;
      if (state.state !== 'working') break;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.equal(state.state, 'cancelled');
  } finally {
    if (worker) await worker.close();
    rmSync(root, {recursive:true, force:true});
  }
});

test('without the Rust helper the worker explains that UniProt downloads are unavailable', {skip:!posix}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'opendia-fasta-nohelper-'));
  const dist = join(root, 'dist'), engine = join(root, 'OpenDIA');
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), '<html></html>');
  writeFileSync(engine, '#!/bin/sh\n');
  chmodSync(engine, 0o755);
  let worker;
  try {
    worker = await createLocalWorker({engine, dataRoot:root, outputRoot:join(root, 'out'), distRoot:dist, scienceExecutable:join(root, 'missing'), port:0});
    const response = await fetch(worker.url + '/api/local/fasta/taxonomy?q=human', {headers:{'X-OpenDIA-Session':worker.token}});
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /helper program/);
  } finally {
    if (worker) await worker.close();
    rmSync(root, {recursive:true, force:true});
  }
});
