export type HelpOption = { flag: string; text: string };
export type HelpSection = { title: string; options: HelpOption[] };

// The executable owns the section names and descriptions; nothing here enumerates them.
export function parseHelp(text: string): HelpSection[] {
  const sections: HelpSection[] = [];
  let section: HelpSection = { title: 'General', options: [] };
  sections.push(section);
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (/^\S.*:\s*$/.test(line)) {
      section = { title: line.trim().replace(/:$/, ''), options: [] };
      sections.push(section);
      continue;
    }
    const match = line.match(/^\s{2,}(-{1,2}[^\s]+)(?:\s+<[^>]+>\*?)?\s{2,}(.*)$/);
    if (match) {
      section.options.push({ flag: match[1], text: match[2].trim() });
    } else if (/^\s+\S/.test(line) && section.options.length) {
      const option = section.options[section.options.length - 1];
      option.text += ` ${line.trim()}`;
    }
  }
  return sections.filter(s => s.options.length);
}

export function filterHelp(sections: HelpSection[], query: string, heading: string): HelpSection[] {
  const search = query.toLowerCase().trim();
  return sections.filter(s => !heading || s.title === heading).map(s => ({
    ...s,
    options: search ? s.options.filter(o => `${s.title} ${o.flag} ${o.text}`.toLowerCase().includes(search)) : s.options,
  })).filter(s => s.options.length);
}

/** Insert only a parameter/default actually advertised by OpenDIA's live help. */
export function helpDefaultArgument(option:HelpOption):string | null {
  if(!/^--?[A-Za-z][A-Za-z0-9:_-]*$/.test(option.flag))return null;
  const match=option.text.match(/\(default:\s*['"]?([^'")\s,;]+)['"]?\)/i);
  if(!match)return null;
  const value=match[1];
  if(!/^[A-Za-z0-9_.:+\/-]+$/.test(value))return null;
  return `${option.flag} ${value}`;
}
