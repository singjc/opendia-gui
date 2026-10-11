import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const ui = readFileSync('src/AssistantWorkspace.tsx','utf8');
const rust = readFileSync('src-tauri/src/assistant.rs','utf8');

test('automatic biology stays available without manual lookup or raw database panel',()=>{
  assert.match(ui,/planBiologyLookup\(question,messages/);
  assert.match(ui,/assistant_biology_lookup/);
  assert.match(ui,/answerSources\[i\]/);
  assert.doesNotMatch(ui,/assistant-manual-biology|Fetched database evidence|lookupBiology\(/);
  assert.doesNotMatch(ui,/biologyResultSource|biologyInclude/);
  assert.match(ui,/fetched\?\.text\?\?''/);
});

test('local generation budget is selectable, source-captured, and bounded by Rust',()=>{
  assert.match(ui,/useState<512\|1024\|2048>\(1024\)/);
  assert.match(ui,/maxOutputTokens:provider==='ollama'\?maxOutputTokens:null/);
  assert.match(ui,/const sourceUrls=fetched\?\.sourceUrls/);
  assert.match(rust,/matches!\(request\.max_output_tokens\.unwrap_or\(1024\), 512 \| 1024 \| 2048\)/);
  assert.match(rust,/"num_predict":request\.max_output_tokens\.unwrap_or\(1024\)/);
});
