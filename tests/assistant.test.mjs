import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  applyEvent, draftSettingsText, EMPTY_LIVE, folderName, loadPrefs, mcpConfig, memoryLevel, memoryText, parentFolder,
  pickCloudModel, requestMessages, suggestions, validateQuestion,
} from '../src/assistant.ts';
import {parseAssistantMarkdown} from '../src/assistantMarkdown.ts';

const config = {
  rawFiles:['/data/private/patient-001.raw','/data/b.raw'], reference:'/private/human.fasta', outputDir:'/secrets',
  threads:10, reportQ:null, peptideQ:0.05, proteinQ:null, inferenceContext:'run-specific', outputFormat:'tsv',
  peakmapsOut:true, noRtRefine:false,
};

test('settings on screen are summarized without paths', ()=>{
  const text=draftSettingsText(config);
  assert.match(text,/Input runs selected: 2/);
  assert.match(text,/protein database \(FASTA\)/);
  assert.match(text,/peptide 0\.05/);
  assert.doesNotMatch(text,/private|secrets|patient/);
});

test('preferences load safely and never include API keys', ()=>{
  const prefs=loadPrefs(JSON.stringify({provider:'anthropic',models:{anthropic:'claude-x',ollama:42},answerLength:'huge',memory:12345,apiKey:'sk-secret'}));
  assert.equal(prefs.provider,'anthropic');
  assert.deepEqual(prefs.models,{anthropic:'claude-x'});
  assert.equal(prefs.answerLength,'normal');
  assert.equal(prefs.memory,null);
  assert.equal(JSON.stringify(prefs).includes('sk-secret'),false);
  // Local reading is on by default; cloud reading needs an explicit opt-in.
  assert.deepEqual(loadPrefs('not json').readAnalysis,{local:true,cloud:false});
  assert.equal(loadPrefs(null).provider,'ollama');
});

test('conversation sent with a question is recent, bounded and starts with a question', ()=>{
  const many=Array.from({length:30},(_,i)=>({role:i%2?'assistant':'user',content:`m${i}`.padEnd(9000,'x'),steps:['x']}));
  const sent=requestMessages([...many,{role:'user',content:'latest'}]);
  assert.ok(sent.length<=24);
  assert.equal(sent[0].role,'user');
  assert.equal(sent.at(-1).content,'latest');
  assert.ok(sent.every(m=>m.content.length<=8000 && !('steps' in m)));
  assert.equal(validateQuestion('  '),'Type a question first.');
  assert.equal(validateQuestion('Why?'),null);
});

test('streamed events build the live answer', ()=>{
  let live=EMPTY_LIVE;
  for(const event of [{kind:'status',text:'Thinking…'},{kind:'token',text:'Let me check'},{kind:'tool',label:'Read the log'},{kind:'discard'},
    {kind:'token',text:'No errors.'},{kind:'memory',used:3000,limit:8192}])live=applyEvent(live,event);
  assert.deepEqual(live,{status:'Read the log…',steps:['Read the log'],text:'No errors.',memory:{used:3000,limit:8192}});
  assert.equal(memoryText({used:3000,limit:8192}),'3.0k of 8.2k');
  assert.equal(memoryLevel({used:7000,limit:8192}),'high');
  assert.equal(memoryLevel({used:8000,limit:8192}),'full');
});

test('cloud model defaults, MCP config and folder helpers', ()=>{
  assert.equal(pickCloudModel('anthropic',['claude-opus-5','claude-sonnet-5'],undefined),'claude-sonnet-5');
  assert.equal(pickCloudModel('openai',['gpt-6','gpt-6-mini'],'gpt-6'),'gpt-6');
  assert.equal(pickCloudModel('openai',['o9','gpt-6-mini']),'gpt-6-mini');
  assert.deepEqual(JSON.parse(mcpConfig('/opt/OpenDIA/opendia-gui','/home/me/results')),
    {mcpServers:{opendia:{command:'/opt/OpenDIA/opendia-gui',args:['--mcp','--dir','/home/me/results']}}});
  assert.equal(parentFolder('C:\\runs\\job1\\'),'C:\\runs');
  assert.equal(folderName('/home/me/results/job1'),'job1');
  assert.notDeepEqual(suggestions(true),suggestions(false));
});

test('Markdown parses headings, lists and fenced code but does not interpret HTML',()=>{
  const blocks=parseAssistantMarkdown('# Heading\n\n- **Bold**\n1. Second\n```sh\n<unsafe>\n```');
  assert.deepEqual(blocks.map(x=>x.type),['heading','bullet','number','code']);
  assert.equal(blocks[3].text,'<unsafe>');
});

test('the assistant UI uses the Rust agent, keeps keys in memory and can stop an answer', ()=>{
  const ui=readFileSync('src/AssistantWorkspace.tsx','utf8');
  assert.match(ui,/invoke<AgentReply>\('assistant_agent_chat'/);
  assert.match(ui,/browserAgentChat\(request,onEvent,abortRef\.current\.signal\)/);
  assert.match(ui,/assistant_agent_cancel/);
  assert.match(ui,/\/\/ never saved/);
  assert.doesNotMatch(ui,/localStorage\.setItem\([^)]*apiKey/);
  assert.match(ui,/Let the assistant read my analysis/);
  const rust=readFileSync('src-tauri/src/assistant_agent.rs','utf8');
  assert.match(rust,/fn fit\(/);
  assert.match(rust,/Continue exactly where you stopped/);
  assert.match(rust,/body\["think"\] = json!\(false\)/);
});
