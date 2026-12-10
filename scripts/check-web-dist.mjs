// Conservative pre-release checks for the static Vite output.
// No runtime data or secrets may be embedded in a public preview.
import {readFile, readdir, stat} from 'node:fs/promises';
import {join, extname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const root = fileURLToPath(new URL('../dist/', import.meta.url));
let files = 0;
const base = process.env.VITE_PUBLIC_BASE || '/';
if (!base.startsWith('/') || !base.endsWith('/') || base.includes('//') || base.includes('..')) throw new Error(`Invalid public base: ${base}`);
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
    if (!['.js','.css','.html','.json','.svg','.txt','.sh'].includes(extname(path))) continue;
    const contents = await readFile(path,'utf8');
    for (const pattern of suspicious) if (pattern.test(contents)) throw new Error(`Potential private data in ${path}: ${pattern}`);
    if (entry.name==='index.html') index=contents;
  }
}
await scan(root);
if (!index.includes('<div id="root"></div>')) throw new Error('Missing application mount point');
// The install panel of the web version links to the install script next to the page (src/getOpenDIA.ts).
if (!(await readFile(join(root, 'install.sh'), 'utf8')).startsWith('#!/bin/sh')) throw new Error('Missing install.sh');
if (!files) throw new Error('Empty dist directory');
// Make project-hosted Pages failures visible before publication: every generated
// <script src> and <link href> must point at a bundled asset under the chosen base.
let referenced = 0;
for (const match of index.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)) {
  const url = match[1];
  if (!url.startsWith(base) || url.startsWith('//')) throw new Error(`External or wrong-base asset URL: ${url}`);
  const asset = decodeURIComponent(url.slice(base.length).split(/[?#]/)[0]);
  if (!asset || asset.startsWith('/') || asset.split('/').includes('..')) throw new Error(`Invalid dist asset URL: ${url}`);
  const absolute = resolve(root,asset);
  if (!absolute.startsWith(root.endsWith(sep)?root:root+sep)) throw new Error(`Dist traversal detected: ${url}`);
  if (!(await stat(absolute)).isFile()) throw new Error(`Missing built asset: ${url}`);
  referenced++;
}
if (!referenced) throw new Error('No bundled JavaScript/CSS assets referenced by index.html');
console.log(`Static web bundle preflight passed (${files} files); this does not replace live browser smoke testing.`);
