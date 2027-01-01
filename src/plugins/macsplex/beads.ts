// MACSPlex Exosome Kit, human: the 39 capture bead populations (37 markers and 2 isotype controls) and the bead roles
// the method uses. Bead positions are NOT stored here: they depend on the instrument and its settings, so they come
// from the user's own template (a CytExpert .xit imported into FlowState, gates drawn in FlowState, or a pasted
// template made by the Python reference from a .xit).

export const KIT_BEADS = [
  'CD3',
  'CD4',
  'CD19',
  'CD8',
  'HLA-DRDPDQ',
  'CD56',
  'CD105',
  'CD2',
  'CD1c',
  'CD25',
  'CD49e',
  'ROR1',
  'CD209',
  'CD9',
  'SSEA-4',
  'HLA-ABC',
  'CD63',
  'CD40',
  'CD62P',
  'CD11c',
  'CD81',
  'MCSP',
  'CD146',
  'CD41b',
  'CD42a',
  'CD24',
  'CD86',
  'CD44',
  'CD326',
  'CD133-1',
  'CD29',
  'CD69',
  'CD142',
  'CD45',
  'CD31',
  'REA control',
  'CD20',
  'CD14',
  'mIgG1 control',
] as const;

/** Beads whose mean the markers are normalized to (method D9). */
export const TETRASPANINS = ['CD9', 'CD63', 'CD81'];
/** Isotype control beads (method D7 model B, QC flag negative_isotype). */
export const ISOTYPES = ['REA control', 'mIgG1 control'];

/** Parameters as CytExpert names them ($PnS on the CytoFLEX); found in the samples with fs.findChannel. */
export const DEFAULT_REPORTER = 'R660-APC-A';
export const SINGLES_NAME = 'Single beads';

/** Template bead names that are not kit names (e.g. a typo in a CytExpert template): for a note, never an error. */
export function unknownBeadNames(names: string[]): string[] {
  const kit = new Set<string>(KIT_BEADS);
  return names.filter((n) => !kit.has(n));
}

/** Default limits of the bead map check (method 1.8, provisional); they are part of the plugin's limits. */
export const MAP_LIMITS = {
  /** a well's own shift larger than this (decades, length of the vector) counts as a different position */
  mapOffset: 0.1,
  /** and only when the own shift captures at least this many times more events */
  mapGain: 1.3,
  /** fewer single-bead events than this: the well is not assessable */
  minEvents: 500,
  /** gates that hold less than this share of the single beads do not fit, shifted or not */
  minCaptured: 0.3,
};

/**
 * Two-digit bead codes of the Miltenyi datasheet 140-004-948.08 (fig. 2, table 1), in the order of KIT_BEADS: tens =
 * FITC level, units = PE level. The datasheet gives the order of the beads, not their positions.
 */
export const BEAD_CODES: Record<string, number> = {
  CD3: 22, CD4: 23, CD19: 24, CD8: 32, 'HLA-DRDPDQ': 33, CD56: 34, CD105: 35, CD2: 42, CD1c: 43, CD25: 44,
  CD49e: 45, ROR1: 46, CD209: 52, CD9: 53, 'SSEA-4': 54, 'HLA-ABC': 55, CD63: 56, CD40: 57, CD62P: 63, CD11c: 64,
  CD81: 65, MCSP: 66, CD146: 67, CD41b: 68, CD42a: 74, CD24: 75, CD86: 76, CD44: 77, CD326: 78, 'CD133-1': 79,
  CD29: 85, CD69: 86, CD142: 87, CD45: 88, CD31: 89, 'REA control': 96, CD20: 97, CD14: 98, 'mIgG1 control': 99,
};
