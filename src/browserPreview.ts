/** Browser preview contract: no Tauri invocation and no implicit data transfer. */
export type PlatformCapabilities = {
  desktop: boolean;
  localTsvImport: boolean;
  nativeAnalysis: boolean;
  scoredWorkflowQueries: boolean;
  nativeTraceDecode: boolean;
  nativeAssistant: boolean;
  installerManagement: boolean;
};

export function platformCapabilities(desktop: boolean): PlatformCapabilities {
  return {
    desktop,
    localTsvImport: true,
    nativeAnalysis: desktop,
    scoredWorkflowQueries: desktop,
    nativeTraceDecode: desktop,
    nativeAssistant: desktop,
    installerManagement: desktop,
  };
}

/** All values below are synthetic UI fixtures, never measured mass-spectrometry data. */
export const EXAMPLE_RESULTS_NAME = 'SYNTHETIC-web-preview.results.tsv';
export const EXAMPLE_MATRIX_NAME = 'SYNTHETIC-web-preview.protein.matrix.tsv';

export function exampleResultsTsv(): string {
  const headers = [
    'filename', 'UnmodifiedSequence', 'FullPeptideName', 'ProteinName', 'm_score',
    'Intensity', 'RT', 'Charge', 'm/z', 'decoy', 'precursor_id', 'feature_id',
    'leftWidth', 'rightWidth', 'EXP_IM', 'IM_leftWidth', 'IM_rightWidth', 'd_score',
  ];
  const peptides = ['PEPTIDEK', 'EXAMPLEK', 'SYNTHETICR', 'MODELPEPK', 'TESTSEQR', 'DEMOPEPK'];
  const q = [0.001, 0.004, 0.009, 0.02, 0.045, 0.12];
  const rows = Array.from({length: 48}, (_, i) => {
    const run = i % 2 === 0 ? 'SYNTHETIC_RUN_A' : 'SYNTHETIC_RUN_B';
    const apex = 120 + i * 2.75;
    const peptide = peptides[i % peptides.length];
    const decoy = i % 11 === 10 ? 1 : 0;
    // Strings from BigInt preserve exact IDs beyond JS Number.MAX_SAFE_INTEGER.
    const precursor = (BigInt('9007199254740993') + BigInt(Math.floor(i / 2))).toString();
    const feature = (BigInt('9007199254741001') + BigInt(i)).toString();
    return [run,peptide,peptide,`SYNTHETIC_P${String(i % 8 + 1).padStart(3, '0')}`,
      q[i % q.length], 1000 + i * 317, apex.toFixed(3), i % 2 + 2,
      (410 + i * 2.15).toFixed(3), decoy, precursor, feature,
      (apex - 4).toFixed(3), (apex + 5).toFixed(3),
      '', '', '', (4 - q[i % q.length] * 8).toFixed(4)].join('\t');
  });
  return [headers.join('\t'), ...rows].join('\n') + '\n';
}

export function exampleMatrixTsv(): string {
  const rows = Array.from({length: 18}, (_, i) =>
    [`SYNTHETIC_P${String(i + 1).padStart(3, '0')}`, i % 5 === 0 ? '0' : String(2000 + i * 800), i % 4 === 0 ? '0' : String(1200 + i * 650)].join('\t'));
  return ['ProteinName\tSYNTHETIC_RUN_A\tSYNTHETIC_RUN_B', ...rows].join('\n') + '\n';
}
