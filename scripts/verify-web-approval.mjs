// Intentionally separate from the side-effect-free approval parser used in unit tests.
import {readFile} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseApproval, ensureApprovedSource} from './web-approval.mjs';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
try {
  const contents = await readFile(join(root,'.github','web-preview','READY.md'),'utf8');
  const approval = parseApproval(contents);
  ensureApprovedSource(approval);
  console.log(`Manual browser deployment approved by ${approval.Tester}, tested commit ${approval['Tested-commit']}.`);
} catch (error) {
  console.error('Web preview release NOT approved:',error.message);
  process.exitCode=1;
}
