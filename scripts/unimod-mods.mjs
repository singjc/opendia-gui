/**
 * Writes resources/unimod-mods.json: the residue modifications ("Title (residue)", position Anywhere) from the UniMod
 * file of OpenMS. These are the names that OpenDIA's FASTA library accepts; it rejects terminal modifications.
 * Usage: node scripts/unimod-mods.mjs <OpenMS>/share/OpenMS/CHEMISTRY/unimod.xml
 */
import {readFileSync, writeFileSync} from 'node:fs';

const mods = new Set();
let title = '';
for (const tag of readFileSync(process.argv[2], 'utf8').matchAll(/<umod:(mod|specificity)\b[^>]*>/g)) {
  const attr = name => tag[0].match(new RegExp(`\\b${name}="([^"]*)"`))?.[1]
    ?.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  if (tag[1] === 'mod') title = attr('title');
  else if (attr('position') === 'Anywhere' && /^[A-Z]$/.test(attr('site') ?? '')) mods.add(`${title} (${attr('site')})`);
}
writeFileSync(new URL('../resources/unimod-mods.json', import.meta.url), `${JSON.stringify([...mods].sort())}\n`);
console.log(`${mods.size} residue modifications`);
