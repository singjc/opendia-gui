import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hasResultsPrivacyNotice, hasResultsScoringLimitation} from '../scripts/smoke-web-privacy.mjs';

// Captured from the rendered Results snapshot of a real Chromium run.
const actualBanner = `Your results stay on this computer. Nothing is uploaded.`;
const doc = (texts) => ({querySelectorAll: selector => {
  assert.equal(selector, '.web-preview-banner[role="status"]');
  return texts.map(text => ({textContent:text}));
}});

test('real Results privacy status banner passes the exact CDP predicate', () => {
  // The banner is separate from any simulated .results-content.innerText.
  assert.equal(hasResultsPrivacyNotice(doc([
    'Saved XIC/XIM viewing requires the desktop engine.', actualBanner
  ])), true);
  // Evaluate the function exactly as CDP serializes it, without imports or Node globals.
  const serialized = new Function('document', `return (${hasResultsPrivacyNotice.toString()})(document);`);
  assert.equal(serialized(doc([actualBanner])), true);
});

test('privacy status check fails closed for incomplete or misleading notices', () => {
  assert.equal(hasResultsPrivacyNotice(doc([])), false);
  for (const missing of [
    'your results stay on this computer',
    'nothing is uploaded',
  ]) {
    const incomplete = actualBanner.replace(new RegExp(missing, 'i'), '');
    assert.equal(hasResultsPrivacyNotice(doc([incomplete])), false, `missing: ${missing}`);
  }
  assert.equal(hasResultsPrivacyNotice(doc(['Your raw data is uploaded to a public server.'])), false);
});


// This is the browser output observed on the user's actual Results page.
const actualScoring = `Score plots and chromatograms are not available. These views need OpenDIA's result reader, which was not found next to this copy of OpenDIA. The results tables below still work.`;
const scoringDocument = (text) => ({
  querySelector: selector => {
    assert.equal(selector, '[data-tour="results-score"]');
    return text === null ? null : {textContent:text};
  },
});

test('scoring limitation CDP expression parses and evaluates in browser JavaScript', () => {
  const expression = `(${hasResultsScoringLimitation.toString()})(document)`;
  // Exercise the exact evaluation expression used by Chrome DevTools; a broken
  // escaped regular expression would throw SyntaxError here before any browser run.
  const evaluate = new Function('document', `return ${expression};`);
  assert.equal(evaluate(scoringDocument(actualScoring)), true);
  assert.equal(evaluate(scoringDocument(null)), false);
  assert.equal(evaluate(scoringDocument('Score plots and chromatograms for your results.')), false);
  assert.equal(evaluate(scoringDocument(actualScoring.replace('are not available', 'are ready'))), false);
});

test('privacy predicate accepts the complete smoke fixture, not a shortened banner', () => {
  const fixture = `Your results stay on this computer. Nothing is uploaded. `;
  assert.equal(hasResultsPrivacyNotice(doc([fixture])), true);
});
