import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, chmodSync, readFileSync, rmSync, existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createLocalWorker} from '../scripts/web-analysis-server.mjs';

const posix = process.platform !== 'win32';

/** Stands in for `opendia-science --assistant`: echoes what it received, streams events, honours `cancel`. */
const FAKE_HELPER = `#!/usr/bin/env node
const fs=require('fs');
if(process.argv[2]!=='--assistant'){process.exit(3);}
let buffer='',started=false;
process.stdin.on('data',chunk=>{
  buffer+=chunk;
  if(started){
    if(buffer.includes('cancel')){fs.writeFileSync(process.env.CANCEL_FLAG,'1');console.log(JSON.stringify({ok:false,error:'Stopped.'}));process.exit(0);}
    return;
  }
  const end=buffer.indexOf('\\n');if(end<0)return;
  started=true;
  const {command,args}=JSON.parse(buffer.slice(0,end));
  buffer=buffer.slice(end+1);
  if(command==='cloud_models'){console.log(JSON.stringify({ok:true,result:[args.provider+'-model']}));process.exit(0);}
  const r=args.request;
  console.log(JSON.stringify({event:{kind:'status',text:'Thinking…'}}));
  console.log(JSON.stringify({event:{kind:'tool',label:'Read the analysis summary'}}));
  if(r.messages.at(-1).content==='wait'){
    if(buffer.includes('cancel')){fs.writeFileSync(process.env.CANCEL_FLAG,'1');process.exit(0);}
    return;
  }
  console.log(JSON.stringify({event:{kind:'token',text:'Hello'}}));
  console.log(JSON.stringify({ok:true,result:{answer:'Seen: '+JSON.stringify({endpoint:r.endpoint,analysisDir:r.analysisDir,logs:r.sessionLog.length}),
    steps:['Read the analysis summary'],sources:[],notices:[],memory:{used:900,limit:8192}}}));
  process.exit(0);
});
`;

async function readStream(response){
  const lines=(await response.text()).trim().split('\n').map(line=>JSON.parse(line));
  return {events:lines.filter(l=>l.event).map(l=>l.event), final:lines.find(l=>'ok' in l)};
}

test('the localhost worker streams assistant answers from the Rust helper', {skip:!posix}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'opendia-assistant-worker-'));
  const dist = join(root, 'dist'), helper = join(root, 'opendia-science'), engine = join(root, 'OpenDIA');
  const cancelFlag = join(root, 'cancelled');
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), '<html></html>');
  writeFileSync(helper, FAKE_HELPER);
  writeFileSync(engine, '#!/bin/sh\n');
  chmodSync(helper, 0o755);
  chmodSync(engine, 0o755);
  process.env.CANCEL_FLAG = cancelFlag;
  let worker;
  try {
    worker = await createLocalWorker({engine, dataRoot:root, outputRoot:join(root, 'out'), distRoot:dist, scienceExecutable:helper, port:0});
    const call = (path, body, init = {}) => fetch(worker.url + path, {
      method:body ? 'POST' : 'GET',
      headers:{'X-OpenDIA-Session':worker.token, ...(body ? {'Content-Type':'application/json', Origin:worker.url} : {})},
      body:body ? JSON.stringify(body) : undefined, ...init,
    });
    const request = {provider:'openai', model:'gpt-x', endpoint:'http://169.254.169.254/latest', apiKey:'sk-test',
      messages:[{role:'user', content:'Summarize'}], readAnalysis:true, onlineLookups:false, answerLength:'normal', memory:null,
      analysisDir:'/etc', sessionLog:Array.from({length:3000}, (_, i)=>`line ${i}`), draftSettings:''};
    const reply = await call('/api/local/assistant/chat', {request});
    assert.equal(reply.status, 200);
    assert.match(reply.headers.get('content-type'), /ndjson/);
    const {events, final} = await readStream(reply);
    assert.deepEqual(events.map(e=>e.kind), ['status', 'tool', 'token']);
    assert.equal(final.ok, true);
    // Custom endpoints are dropped, unknown folders are not readable, and the log is bounded.
    assert.equal(final.result.answer, 'Seen: {"endpoint":null,"analysisDir":null,"logs":2000}');

    assert.equal((await call('/api/local/assistant/chat', {request:{...request, provider:'evil'}})).status, 400);
    assert.equal((await call('/api/local/assistant/chat', {request:{...request, messages:[]}})).status, 400);
    const crossSite = await fetch(worker.url + '/api/local/assistant/chat', {method:'POST',
      headers:{'X-OpenDIA-Session':worker.token, 'Content-Type':'application/json', Origin:'https://evil.example'}, body:JSON.stringify({request})});
    assert.equal(crossSite.status, 403);

    assert.deepEqual((await (await call('/api/local/assistant/cloud-models', {provider:'anthropic', apiKey:'k'})).json()).models, ['anthropic-model']);
    assert.equal((await call('/api/local/assistant/cloud-models', {provider:'ollama', apiKey:'k'})).status, 400);
    const mcp = await (await call('/api/local/assistant/mcp')).json();
    assert.equal(mcp.command, helper);
    assert.equal(mcp.folder, join(root, 'out'));

    // Closing the request (the Stop button) tells the helper to cancel.
    const controller = new AbortController();
    const pending = call('/api/local/assistant/chat', {request:{...request, messages:[{role:'user', content:'wait'}]}}, {signal:controller.signal});
    const response = await pending;
    const reader = response.body.getReader();
    await reader.read();
    controller.abort();
    for (let i = 0; i < 40 && !existsSync(cancelFlag); i++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(readFileSync(cancelFlag, 'utf8'), '1');
  } finally {
    if (worker) await worker.close();
    rmSync(root, {recursive:true, force:true});
  }
});

test('without the helper the assistant explains what is missing', {skip:!posix}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'opendia-assistant-missing-'));
  const dist = join(root, 'dist'), engine = join(root, 'OpenDIA');
  mkdirSync(dist);
  writeFileSync(join(dist, 'index.html'), '<html></html>');
  writeFileSync(engine, '#!/bin/sh\n');
  chmodSync(engine, 0o755);
  let worker;
  try {
    worker = await createLocalWorker({engine, dataRoot:root, outputRoot:join(root, 'out'), distRoot:dist, scienceExecutable:join(root, 'missing'), port:0});
    const reply = await fetch(worker.url + '/api/local/assistant/chat', {method:'POST',
      headers:{'X-OpenDIA-Session':worker.token, 'Content-Type':'application/json', Origin:worker.url},
      body:JSON.stringify({request:{provider:'ollama', model:'m', messages:[{role:'user', content:'hi'}]}})});
    assert.equal(reply.status, 503);
    assert.match((await reply.json()).error, /helper program/);
  } finally {
    if (worker) await worker.close();
    rmSync(root, {recursive:true, force:true});
  }
});
