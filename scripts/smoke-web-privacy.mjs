/**
 * Evaluate the privacy statement in the actual Results status banner.
 * Shared by the CDP smoke test and a Node regression test, so a source-level
 * regex check alone cannot mistake a failing browser predicate for success.
 *
 * This function is serialized and executed inside Chromium's page context.
 */
export function hasResultsPrivacyNotice(doc) {
  return [...doc.querySelectorAll('.web-preview-banner[role="status"]')].some(banner => {
    const text = (banner.textContent || '').replace(/\s+/g, ' ').toLowerCase();
    return text.includes('your results stay on this computer')
      && text.includes('nothing is uploaded');
  });
}


/**
 * Native scored-results parity must not be implied by browser-only TSV output.
 * This predicate is executed unchanged both in Node regression tests and through
 * Chromium's Runtime.evaluate, avoiding regex escaping inside template strings.
 */
export function hasResultsScoringLimitation(doc) {
  const message = (doc.querySelector('[data-tour="results-score"]')?.textContent || '')
    .replace(/\s+/g, ' ').toLowerCase();
  return message.includes('score plots and chromatograms are not available')
    && message.includes('results tables below still work');
}
