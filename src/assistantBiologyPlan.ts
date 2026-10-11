/** Minimal, deterministic routing to existing fixed, read-only scientific services. */
import type { AssistantMessage } from './assistant.ts';

export type BiologyLookupPlan =
  | { kind: 'lookup'; mode: 'uniprot' | 'string'; identifiers: string[]; selectionNotice: string }
  | { kind: 'unresolved'; reason: string };

// UniProtKB primary accessions. Never treat arbitrary model text as a verified identifier.
const UNIPROT = /\b(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})\b/g;
export function proteinAccessions(text: string): string[] {
  return [...new Set(text.toUpperCase().match(UNIPROT) ?? [])];
}

export function planBiologyLookup(
  question: string,
  history: readonly Pick<AssistantMessage, 'role' | 'content'>[],
  authorisedResultsEvidence: string,
): BiologyLookupPlan | null {
  const explicit = proteinAccessions(question);
  const biology = /\b(biolog\w*|function\w*|pathway\w*|interaction\w*|interact\w*|network\w*|annotation\w*|gene ontology|enrichment|what does .+ do|work together)\b/i.test(question)
    || (explicit.length > 0 && /\b(tell me about|what is|describe|explain|know about)\b/i.test(question)
      && !/\b(q.value|fdr|d.score|rt|retention|peak|mass|m\/z)\b/i.test(question));
  if (!biology) return null;
  const interactions = /\b(interact\w*|network\w*|association\w*|enrichment|work together)\b/i.test(question);
  const preview = [...authorisedResultsEvidence.matchAll(/(?:^|\n)\d+\. protein=([A-Z0-9]{6,10}); feature_q=/g)]
    .map(match => match[1]).filter(id => proteinAccessions(id).includes(id));
  const tiedCount = Number(authorisedResultsEvidence.match(/(\d+) distinct protein label\(s\) TIED/)?.[1] ?? '0');

  let ids = explicit;
  let selectionNotice = 'Accessions explicitly named in the question.';
  if (!ids.length) {
    // Only user statements can establish conversational protein identity. An earlier
    // AI response is not a trusted source for an accession or biological function.
    const reference = [...history].reverse()
      .filter(message => message.role === 'user')
      .map(message => proteinAccessions(message.content)).find(found => found.length > 0);
    if (reference?.length === 1 && !/\b(proteins|identified set|protein set|all identified|top \d+)\b/i.test(question)) {
      ids = reference;
      selectionNotice = 'Resolved the single accession from your earlier question (not from a model assertion).';
    } else if (/\b(that|this|the) protein\b/i.test(question) && preview.length) {
      const earlierAssistant=[...history].reverse().find(message => message.role === 'assistant');
      const mentions=earlierAssistant ? proteinAccessions(earlierAssistant.content).filter(id=>preview.includes(id)) : [];
      if (mentions.length === 1) {
        ids=mentions;
        selectionNotice='Resolved the single accession mentioned in the previous answer AND independently found in the authorised Results TSV. Earlier biological claims remain unverified.';
      }
    } else if (/\b(proteins|identified set|protein set|top \d+|top proteins)\b/i.test(question) && preview.length) {
      ids = preview;
      selectionNotice = `Selected a bounded ${interactions ? '10' : '2'}-accession example from the authorised Results TSV preview. `
        + `${tiedCount || 'Multiple'} protein labels share the minimum feature q-value; this is NOT a scientifically ranked or representative protein set.`;
    } else if (preview.length === 1 && tiedCount <= 1) {
      ids = preview;
      selectionNotice = 'Resolved the only lowest-q protein accession in the authorised Results TSV evidence.';
    }
  }
  if (!ids.length) return {kind:'unresolved',reason:'I cannot establish a unique protein accession from your question and authorised evidence. Name an accession, or ask about a bounded example of the identified protein set.'};
  if (interactions) {
    if (ids.length > 10) return {kind:'unresolved',reason:'STRING lookups are limited to 10 identifiers. Please select up to 10 proteins.'};
    return {kind:'lookup',mode:'string',identifiers:ids.slice(0,10),selectionNotice};
  }
  if (ids.length > 2) {
    if (explicit.length > 2) return {kind:'unresolved',reason:'Function annotation supports up to two proteins per question. Please select one or two accessions.'};
    ids = ids.slice(0,2);
  }
  return {kind:'lookup',mode:'uniprot',identifiers:ids,selectionNotice};
}
