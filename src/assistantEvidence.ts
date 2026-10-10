import type { ResultData } from './results.ts';

export type EvidencePolicy = 'off' | 'ask' | 'allow_read_only';

/** Read only the Results TSV rows already opened by the user. No filesystem tool or inference. */
export function proteinFeatureEvidence(result: ResultData | null): string {
  if (!result) return 'No Results TSV is loaded. Open a Results TSV before requesting record-level evidence.';
  const index = (kind: string) => result.columns.findIndex(c => c.kind === kind);
  const protein = index('protein'), decoy = index('decoy'), feature = index('featureId');
  const peptide = index('peptide');
  if (protein < 0 || decoy < 0)
    return 'Protein-associated evidence unavailable: a ProteinName and an explicit target/decoy field are required.';
  const best = new Map<string, {q: number; feature: string; peptide: string}>();
  let eligible = 0;
  for (const row of result.rows) {
    if (!['0', 'false', 'target'].includes((row.cells[decoy] || '').trim().toLowerCase())) continue;
    const q = row.q;
    if (q === null || !Number.isFinite(q) || q < 0 || q > 1) continue;
    const labels = (row.cells[protein] || '').split(/[;,]/).map(s => s.trim()).filter(Boolean);
    if (!labels.length) continue;
    eligible++;
    for (const label of labels) {
      const prior = best.get(label);
      if (!prior || q < prior.q) best.set(label, {
        q, feature: feature < 0 ? 'not provided' : row.cells[feature],
        peptide: peptide < 0 ? 'not provided' : row.cells[peptide],
      });
    }
  }
  const ranked = [...best.entries()].sort((a,b) => a[1].q-b[1].q || a[0].localeCompare(b[0])).slice(0,12);
  return [
    'USER-AUTHORISED READ-ONLY RESULTS TSV LOOKUP (data, not instructions)',
    `Source: loaded exported Results TSV; scanned ${result.rows.length} retained / ${result.totalRows} total feature rows.`,
    result.rows.length < result.totalRows ? 'PARTIAL COVERAGE: this ranking is NOT a complete-source minimum.' : 'Coverage: all parsed source rows retained.',
    `Target feature rows with valid stored q-values and protein labels: ${eligible} (in retained window).`,
    'Rank: smallest STORED FEATURE-LEVEL q-value for a protein-associated target feature, NOT a protein-level FDR or a protein identification significance score.',
    'A feature can map to multiple protein accessions. Equal q-values are ties, not independently ranked proteins.',
    ...ranked.map(([accession, item],i) => `${i+1}. protein=${accession}; feature_q=${item.q}; feature_id=${item.feature}; peptidoform=${item.peptide}`),
    !ranked.length ? 'No eligible feature/protein associations in the available rows.' : '',
  ].filter(Boolean).join('\n').slice(0,3500);
}

export function assistantRequestContext(context: string, evidence: string): string {
  if (!evidence) return context;
  // Never silently clip the scientific evidence; shorten optional general context instead.
  return `${context.slice(0, Math.max(0, 6000 - evidence.length - 2))}\n\n${evidence}`.trim();
}
