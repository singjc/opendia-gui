import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseHelp, filterHelp } from '../src/help.ts';

test('help sections originate from actual headings, not an enum', () => {
  const help = `Workflow options.:
  -workflow:library_mode <choice>             Mode (default: 'auto')
                                              (valid: 'auto', 'predicted')
New module from a future OpenDIA version:
  -Future:setting <value>                    A future parameter
`;
  const sections = parseHelp(help);
  assert.deepEqual(sections.map(s => s.title), ['Workflow options.', 'New module from a future OpenDIA version']);
  assert.match(sections[0].options[0].text, /predicted/);
  assert.equal(filterHelp(sections, 'future', '').length, 1);
  assert.equal(filterHelp(sections, 'mode', 'Workflow options.')[0].options.length, 1);
});
