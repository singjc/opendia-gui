// Display-only processing. Raw OpenDIA output is preserved by the Rust log writer.
export type LogKind = 'all' | 'stdout' | 'stderr' | 'warnings' | 'gui';

export function progressPercent(line: string): number | null {
  const stripped = line.replace(/^\[(?:stdout|stderr)\]\s*/, '').trim();
  // OpenMS progress output may contain many terminal percentage updates per line.
  const tokens = [...stripped.matchAll(/(\d{1,3}(?:\.\d+)?)\s*%/g)];
  if (!tokens.length || stripped.replace(/\d{1,3}(?:\.\d+)?\s*%/g, '').trim()) return null;
  const value = Number(tokens[tokens.length - 1][1]);
  return value >= 0 && value <= 100 ? value : null;
}

export function filterLogLines(lines: string[], query: string, kind: LogKind, includeProgress: boolean): string[] {
  const needle = query.trim().toLocaleLowerCase();
  return lines.filter(line => {
    if (!includeProgress && progressPercent(line) !== null) return false;
    if (kind === 'stdout' && !line.startsWith('[stdout]')) return false;
    if (kind === 'stderr' && !line.startsWith('[stderr]')) return false;
    if (kind === 'gui' && !/^\[(?:gui|completed|failed|cancelled|running|preparing)\]/.test(line)) return false;
    if (kind === 'warnings' && !/\b(?:warn(?:ing)?|error|failed|exception|fatal)\b/i.test(line)) return false;
    return !needle || line.toLocaleLowerCase().includes(needle);
  });
}
