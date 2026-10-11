import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OLLAMA_LINUX_INSTALL_COMMAND, localOllamaStartHint, ollamaSetupText, platformInstallKind } from '../src/ollamaInstall.ts';

const native = readFileSync('src-tauri/src/ollama_setup.rs', 'utf8');
const ui = readFileSync('src/OllamaSetup.tsx', 'utf8');

test('Linux, Windows, and macOS have explicit install flows', () => {
  assert.equal(platformInstallKind('linux'), 'terminal_instructions');
  assert.equal(platformInstallKind('windows'), 'native_installer');
  assert.equal(platformInstallKind('macos'), 'native_installer');
  assert.equal(platformInstallKind('unsupported'), 'unsupported');
  for (const os of ['linux','windows','macos']) assert.ok(localOllamaStartHint(os).length > 10);
});

test('local service and installation are not conflated', () => {
  assert.match(ollamaSetupText({platform:'linux',executableFound:true,serverRunning:false,version:null}),/not responding/);
  assert.match(ollamaSetupText({platform:'windows',executableFound:false,serverRunning:false,version:null}),/not detected/);
  assert.match(ollamaSetupText({platform:'macos',executableFound:false,serverRunning:true,version:'0.13.1'}),/running locally.*0.13.1/);
});

test('installer requires visible consent and uses fixed official locations', () => {
  assert.match(ui,/window\.confirm\(/);
  assert.match(ui,/ollama_setup_open_selected_installer/);
  assert.match(ui,/ollama_setup_open_official/);
  assert.match(ui,/Check status/);
  assert.match(ui,/Download Ollama/);
  assert.match(native,/const DOWNLOAD_PAGE: &str = "https:\/\/ollama\.com\/download"/);
  assert.match(native,/const LINUX_INSTRUCTIONS: &str = "https:\/\/docs\.ollama\.com\/linux"/);
  assert.match(native,/"OllamaSetup\.exe"/);
  assert.match(native,/"Ollama\.dmg"/);
  assert.doesNotMatch(native,/sh\s+-c|curl\s+-fsSL|powershell.*iex/);
  assert.equal(OLLAMA_LINUX_INSTALL_COMMAND, 'curl -fsSL https://ollama.com/install.sh | sh');
  assert.match(ui,/navigator\.clipboard\.writeText/);
});
