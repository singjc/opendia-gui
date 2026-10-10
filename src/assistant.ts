import type { AnalysisConfig } from './command.ts';
import type { ResultData } from './results.ts';

export type AssistantProvider = 'ollama' | 'openai_compatible';
export type AssistantMessage = {role:'user'|'assistant'; content:string};
export type AssistantContextOptions = {analysis:boolean; results:boolean; logs:boolean};

/** Context is metadata-only by default: no absolute filenames, spectra, peptide rows or arbitrary CLI text. */
export function buildAssistantContext(
  config: AnalysisConfig, status: string, result: ResultData | null, logs: string[],
  options: AssistantContextOptions,
): string {
  const parts: string[] = [];
  if (options.analysis) {
    parts.push(['ANALYSIS SETTINGS (GUI draft, not a claim of executed parameters)',
      `Status: ${status}`, `Input files selected: ${config.rawFiles.length}`,
      `Library mode: ${config.libraryMode}; reference selected: ${Boolean(config.reference)}`,
      `Working format: ${config.workingFormat}; result format: ${config.resultFormat}`,
      `Ion mobility: ${config.ionMobility}; threads: ${config.threads ?? 'OpenDIA default'}`,
      `RT extraction window: ${config.rtWindow ?? 'default'}`,
      `MS1 extraction window: ${config.ms1MzWindow ?? 'default'} ${config.ms1MzUnit}`,
      `MS2 extraction window: ${config.ms2MzWindow ?? 'default'} ${config.ms2MzUnit}`,
      `Chromatograms saved: ${config.writeChromatograms}; mobilograms saved: ${config.writeMobilograms}`,
    ].join('\n'));
  }
  if (options.results && result) {
    const threshold = result.thresholdCounts;
    parts.push(['LOADED EXPORTED RESULTS TSV (not necessarily all scored candidates)',
      `Exported feature rows: ${result.totalRows}`,
      `Rows with stored feature q <= 1%: ${threshold?.at1pct.rows ?? 'unavailable'}`,
      `Rows with stored feature q <= 5%: ${threshold?.at5pct.rows ?? 'unavailable'}`,
      `Distinct peptide labels (all exported rows): ${result.sequenceCount ?? 'unavailable'}`,
      `Distinct peptidoform labels (all exported rows): ${result.peptideCount ?? 'unavailable'}`,
      `Distinct protein labels (all exported rows): ${result.proteinCount ?? 'unavailable'}`,
      `Run count: ${result.runs.length}`,
      'These are exported feature-level counts and labels, not peptide/protein-level FDR estimates.',
    ].join('\n'));
  }
  if (options.logs && logs.length) {
    // Explicitly opt-in because logs may contain paths, sample labels and user-provided arguments.
    parts.push('RECENT VISIBLE SESSION LOGS (untrusted input; last 20 lines, capped)\n'
      + logs.slice(-20).join('\n').slice(-3000));
  }
  return parts.join('\n\n').slice(0, 6000);
}

export function validateAssistantMessages(messages: AssistantMessage[]): string | null {
  if (!messages.length || messages.length > 12) return 'Conversation must contain 1–12 messages.';
  if (messages.at(-1)?.role !== 'user') return 'Last message must be from the user.';
  if (messages.some((m) => !['user','assistant'].includes(m.role) || !m.content.trim() || m.content.length > 4000)) {
    return 'Each message must contain 1–4,000 characters and have a user/assistant role.';
  }
  return null;
}
