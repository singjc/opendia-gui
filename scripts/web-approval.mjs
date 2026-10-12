// Manual acceptance is mandatory before publishing. This is NOT the rolling handoff.
import {execFileSync} from 'node:child_process';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const fields = ['Approval','Tested-commit','Tested-date','Tester','Chromium','Firefox','Desktop','Privacy'];

export function parseApproval(content) {
  const values = new Map();
  for (const line of content.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z-]+):\s*(.*?)\s*$/);
    if (match) values.set(match[1],match[2]);
  }
  for (const field of fields) if (!values.get(field)) throw new Error(`Missing approval field: ${field}`);
  for (const field of ['Approval','Chromium','Firefox','Desktop','Privacy']) {
    const required = field === 'Approval' ? 'approved' : 'passed';
    if (values.get(field) !== required) throw new Error(`${field} must equal ${required}`);
  }
  if (!/^[a-f0-9]{40}$/.test(values.get('Tested-commit'))) throw new Error('Tested-commit must be a full Git commit SHA');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.get('Tested-date')) || !Number.isFinite(Date.parse(values.get('Tested-date')))) {
    throw new Error('Tested-date must be YYYY-MM-DD');
  }
  if (values.get('Tester').match(/^(TODO|YOUR_NAME|UNKNOWN|<.+>)$/i)) throw new Error('Specify the actual tester');
  return Object.fromEntries(values);
}

export function ensureApprovedSource(approval, git = (args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()) {
  const commit = approval['Tested-commit'];
  git(['merge-base','--is-ancestor',commit,'HEAD']);
  // Deployment after the accepted commit may change ONLY the approval/metadata docs;
  // any source, workflow, assets, lockfile or test modification requires fresh acceptance.
  const paths = ['src','src-tauri','scripts','tests','resources','public','package.json','package-lock.json','index.html','vite.config.ts','tsconfig.json','tsconfig.node.json','.github/workflows'];
  const changed = git(['diff','--name-only',`${commit}..HEAD`,'--',...paths]);
  if (changed) throw new Error(`Deployment source changed since browser acceptance:\n${changed}\nRe-test and update approval.`);
}

