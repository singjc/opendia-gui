// Conservative pre-release checks for the static Vite output.
// No runtime data or secrets may be embedded in a public preview.
import {readFile, readdir, stat} from 'node:fs/promises';
import {join, extname} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../dist/', import.meta.url));
let files = 0;
let index = '';
const suspicious = [
  /\/home\/sing\//i, /\/nfs\/research\//i,
  /-----BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY-----/,
  /sk-proj-[A-Za-z0-9_-]{20,}/,
];
async function scan(directory) {
  for (const entry of await readdir(directory, {withFileTypes:true})) {
    const path = join(directory,entry.name);
    if (entry.isDirectory()) {await scan(path);continue;}
    if (!entry.isFile()) continue;
    files++;
    if (extname(path)==='.map') throw new Error(`Unexpected source map: ${path}`);
    if (!['.js','.css','.html','.json','.svg','.txt'].includes(extname(path))) continue;
    const contents = await readFile(path,'utf8');
    for (const pattern of suspicious) if (pattern.test(contents)) throw new Error(`Potential private data in ${path}: ${pattern}`);
    if (entry.name==='index.html') index=contents;
  }
}
await scan(root);
if (!index.includes('<div id="root"></div>')) throw new Error('Missing application mount point');
if (!files) throw new Error('Empty dist directory');
console.log(`Static web bundle preflight passed (${files} files); this does not replace live browser smoke testing.`);
