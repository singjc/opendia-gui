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
    return text.includes('local tsv selections stay in your browser')
      && text.includes('no data is uploaded to a public server')
      && text.includes('synthetic example')
      && text.includes('fabricated');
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
  return message.includes('osw/oswpq')
    && message.includes('xic/xim')
    && (message.includes('does not generate substitute fdr values')
      || message.includes('no browser fdr values are estimated or fabricated'));
}
