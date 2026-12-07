import {useEffect, useState} from 'react';
import {ChevronDown, Plus, X} from 'lucide-react';
import {isResidueMod} from './command.ts';

type Kind = 'fixed' | 'variable';

/** Common modifications as toggles. Each one sets UniMod residue modifications, named as OpenMS names them. */
const COMMON: {label: string; kind: Kind; mods: string[]; title: string}[] = [
  {label: 'Carbamidomethyl (C), fixed', kind: 'fixed', mods: ['Carbamidomethyl (C)'], title: 'UniMod:4. Every cysteine carries it after alkylation with iodoacetamide.'},
  {label: 'Oxidation (M)', kind: 'variable', mods: ['Oxidation (M)'], title: 'UniMod:35, variable'},
  {label: 'Phospho (S, T, Y)', kind: 'variable', mods: ['Phospho (S)', 'Phospho (T)', 'Phospho (Y)'], title: 'UniMod:21, variable'},
];
const COMMON_MODS = new Set(COMMON.flatMap(item => item.mods));

/** Fixed and variable modifications of the library that OpenDIA predicts from a FASTA. */
export default function ModificationSettings({fixed, variable, onChange}: {
  fixed: string[]; variable: string[]; onChange: (fixed: string[], variable: string[]) => void;
}) {
  // All UniMod residue modifications (resources/unimod-mods.json, from scripts/unimod-mods.mjs), loaded when shown.
  const [known, setKnown] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [kind, setKind] = useState<Kind>('variable');
  const [error, setError] = useState('');
  useEffect(() => { void import('../resources/unimod-mods.json').then(module => setKnown(module.default)); }, []);
  const lists = {fixed, variable};
  const update = (which: Kind, next: string[]) => which === 'fixed' ? onChange(next, variable) : onChange(fixed, next);
  function add() {
    const name = text.trim();
    if (/term/i.test(name)) return setError('OpenDIA cannot use terminal modifications: it makes no decoys for them.');
    if (COMMON_MODS.has(name)) return setError(`Use the ${name} button above.`);
    if (!isResidueMod(name) || !known.includes(name)) return setError('Pick a name from the list, for example Deamidated (N). These are the UniMod names that OpenMS uses.');
    if (fixed.includes(name) || variable.includes(name)) return setError(`${name} is already added.`);
    update(kind, [...lists[kind], name]);
    setText(''); setError('');
  }
  const others = ([...fixed.map(mod => [mod, 'fixed']), ...variable.map(mod => [mod, 'variable'])] as [string, Kind][])
    .filter(([mod]) => !COMMON_MODS.has(mod));
  return <div className="mod-settings">
    <div className="raw-pep-chips" role="group" aria-label="Common modifications">
      {COMMON.map(item => {
        const on = item.mods.every(mod => lists[item.kind].includes(mod));
        return <button type="button" key={item.label} title={item.title} aria-pressed={on} className={`raw-pep-chip ${on ? 'on' : ''}`}
          onClick={() => update(item.kind, on ? lists[item.kind].filter(mod => !item.mods.includes(mod)) : [...lists[item.kind], ...item.mods.filter(mod => !lists[item.kind].includes(mod))])}>
          {on ? '✓ ' : ''}{item.label}</button>;
      })}
      <button type="button" className="raw-pep-chip" disabled title="OpenDIA cannot use terminal modifications yet: it makes no decoys for them.">Acetyl (protein N-term)</button>
      {others.map(([mod, which]) => <span key={mod} className="raw-pep-chip on">{mod}, {which}
        <button type="button" className="icon-button" aria-label={`Remove ${mod}`} onClick={() => update(which, lists[which].filter(item => item !== mod))}><X size={12}/></button></span>)}
    </div>
    <form className="mod-add" onSubmit={e => { e.preventDefault(); add(); }}>
      <input list="unimod-mods" value={text} onChange={e => { setText(e.target.value); setError(''); }} placeholder="Other modification, for example Deamidated (N)" aria-label="Other modification"/>
      <datalist id="unimod-mods">{known.map(name => <option key={name} value={name}/>)}</datalist>
      <div className="select-wrap"><select aria-label="Fixed or variable" value={kind} onChange={e => setKind(e.target.value as Kind)}><option value="variable">Variable</option><option value="fixed">Fixed</option></select><ChevronDown size={15}/></div>
      <button type="submit" className="button secondary small-btn" disabled={!text.trim()}><Plus size={13}/> Add</button>
    </form>
    {error && <p className="inline-error" role="alert">{error}</p>}
    <small className="field-foot">Fixed modifications are on every matching residue. Variable ones make extra forms of a peptide, so the library and the search take longer. Protein N-terminal acetylation and other terminal modifications are not available: OpenDIA makes no decoys for them.</small>
  </div>;
}
