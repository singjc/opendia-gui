import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAssistantContext, validateAssistantMessages } from '../src/assistant.ts';

const config = {
  rawFiles: ['/data/private/patient-001.raw'], reference:'/private/library.pqp', outputDir:'/secrets',
  libraryMode:'prepared_pqp', workingFormat:'sqlite', resultFormat:'tsv', ionMobility:'auto',
  threads:10,rtWindow:null,ms1MzWindow:15,ms1MzUnit:'ppm',ms2MzWindow:20,ms2MzUnit:'ppm',
  writeChromatograms:true,writeMobilograms:false,extraArgs:'--token SECRET',
};

const result = {
  totalRows:5000, thresholdCounts:{at1pct:{rows:100},at5pct:{rows:600}},
  sequenceCount:400,peptideCount:450,proteinCount:200,runs:[{label:'/private/file.raw',count:5000}],
  rows:[{cells:['SENSITIVE_SEQ']}],
};

test('assistant context is empty by default and never implicitly transmits scientific files',()=>{
  assert.equal(buildAssistantContext(config,'completed',result,['secret log'],{analysis:false,results:false,logs:false}),'');
  const text=buildAssistantContext(config,'completed',result,['secret log'],{analysis:true,results:true,logs:false});
  assert.match(text,/Rows with stored feature q <= 1%: 100/);
  assert.match(text,/Input files selected: 1/);
  for (const privateValue of ['/data/private','/private/library','SENSITIVE_SEQ','SECRET','secret log','/private/file']) {
    assert.ok(!text.includes(privateValue), `leaked ${privateValue}`);
  }
});

test('logs require opt-in, are bounded and previewed verbatim',()=>{
  const logs=['prefix '+'.'.repeat(5000),'Last log may contain file paths /secret/location'];
  const a=buildAssistantContext(config,'running',null,logs,{analysis:false,results:false,logs:true});
  assert.match(a,/RECENT VISIBLE SESSION LOGS/);
  assert.ok(a.length<=6000);
  const b=buildAssistantContext(config,'running',null,['ALLOWED'],{analysis:false,results:false,logs:true});
  assert.ok(b.includes('ALLOWED'));
  assert.equal(buildAssistantContext(config,'running',null,logs,{analysis:false,results:false,logs:false}),'');
});

test('conversation validation checks roles, bounds and last-user message',()=>{
  assert.equal(validateAssistantMessages([{role:'user',content:'Describe q-values'}]),null);
  assert.match(validateAssistantMessages([{role:'assistant',content:'Not a prompt'}]),/Last message/);
  assert.match(validateAssistantMessages([{role:'user',content:'  '}]),/1–4,000/);
  assert.match(validateAssistantMessages([{role:'user',content:'x'.repeat(4001)}]),/1–4,000/);
  assert.match(validateAssistantMessages(Array.from({length:13},()=>({role:'user',content:'x'}))),/1–12/);
});
