import registry from '../resources/formats.json' with { type: 'json' };

export type InputKind = 'raw' | 'reference';
export type Handling = 'direct' | 'gunzip' | 'unzip_d' | 'copy_to_fasta';
export type Availability = 'always' | 'build_dependent';
export type SupportedFormat = {
  suffix: string;
  kind: InputKind;
  handling: Handling;
  availability: Availability;
  description: string;
};
export type DetectedInput = { path: string; format: SupportedFormat };

export const SUPPORTED_FORMATS: readonly SupportedFormat[] = (registry.formats as SupportedFormat[])
  .slice().sort((a, b) => b.suffix.length - a.suffix.length);

// Whole suffix matching matters: .d.zip is not an ordinary .zip or a .d directory.
export function detectFormat(path: string, kind?: InputKind): SupportedFormat | undefined {
  const name = path.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.toLowerCase() ?? '';
  return SUPPORTED_FORMATS.find(f => (!kind || f.kind === kind) && name.endsWith(f.suffix));
}

export function parsePaths(input: string): string[] {
  return [...new Set(input.split(/\r?\n/).map(x => x.trim()).filter(Boolean))];
}

export function checkInputSelection(rawFiles: string[], reference: string): string[] {
  const errors: string[] = [];
  if (rawFiles.length === 0) errors.push('Add at least one raw DIA input.');
  for (const path of rawFiles) {
    if (!detectFormat(path, 'raw')) errors.push(`Unsupported raw file format: ${path}`);
  }
  if (!reference.trim()) errors.push('Choose a FASTA or spectral library.');
  else if (!detectFormat(reference, 'reference')) errors.push(`Unsupported library/database format: ${reference}`);
  return errors;
}
