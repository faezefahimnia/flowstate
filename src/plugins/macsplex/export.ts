// MACSPlex plugin: the sheets of the export. The Excel button and the CSV buttons use the same rows.
import type { PluginContext } from '../api';
import {
  analyse,
  BEAD_COLS,
  BLANK_COLS,
  columnsFor,
  DONOR_COLS,
  GATE_COLS,
  gateCheck,
  gatePoints,
  normalizeModeOf,
  reporterLabel,
  secondReporter,
  SUMMARY_COLS,
  tableRows,
  WELL_COLS,
  type MacsplexState,
  type Results,
} from './compute';
import { normalizedTable, wideTable } from './control';

type Fs = PluginContext<MacsplexState>;
type Cell = string | number | null;

/** the sheets to plot from: only when normalised to a control, and then first */
const PLOT = ['normalized', 'net', 'SB', 'log2SB'] as const;
const OTHER = ['donors', 'summary', 'beads', 'wells', 'blanks', 'gates', 'run'] as const;
export type SheetName = (typeof PLOT)[number] | (typeof OTHER)[number];

const plotSheets = (st: MacsplexState) => (['control', 'isotype'].includes(normalizeModeOf(st)) ? PLOT : []);
export const exportSheets = (st: MacsplexState): SheetName[] => [...plotSheets(st), ...OTHER];

/** One sheet of one reporter's results. */
export function sheetRows(fs: Fs, r: Results | { error: string }, st: MacsplexState, name: SheetName): Cell[][] {
  if ('error' in r) return [];
  const control = normalizeModeOf(st) === 'isotype' ? 'isotype wells' : 'blank';
  if (name === 'normalized') return normalizedTable(r.normalized, control);
  if (name === 'net') return wideTable(r.normalized, 'net_mean', control);
  if (name === 'SB') return wideTable(r.normalized, 'SB', control);
  if (name === 'log2SB') return wideTable(r.normalized, 'log2SB', control);
  if (name === 'donors') return tableRows(r.donors, columnsFor(DONOR_COLS, st));
  if (name === 'summary') return tableRows(r.summary, columnsFor(SUMMARY_COLS, st));
  if (name === 'beads') return tableRows(r.beads, columnsFor(BEAD_COLS, st));
  if (name === 'wells') return tableRows(r.wells, WELL_COLS);
  if (name === 'blanks') return tableRows(r.blanks, BLANK_COLS);
  if (name === 'gates') return tableRows(gateCheck(fs, st), GATE_COLS);
  return Object.entries(r.run).map(([k, v]) => [k, v]);
}

/** The Excel workbook: every table per reporter, and the gate vertices. Returns '' or why nothing was written. */
export function exportWorkbook(fs: Fs, s: MacsplexState): string {
  const second = secondReporter(fs, s);
  const runs = [s, ...(second ? [{ ...s, reporter: second }] : [])].map((st) => ({ st, r: analyse(fs, st) }));
  const bad = runs.map((x) => ('error' in x.r ? x.r.error : '')).find(Boolean);
  if (bad) return bad;
  // Excel sheet names: at most 31 characters, and "normalized" is the longest name
  const tag = (st: MacsplexState) => (runs.length > 1 ? ` ${reporterLabel(fs, st.reporter)}`.replace(/[\\/?*[\]:]/g, '_').slice(0, 31 - 'normalized'.length) : '');
  // an empty text is an empty cell
  const empty = (rows: Cell[][]) => rows.map((row) => row.map((v) => (v === '' ? null : v)));
  const plot = plotSheets(s);
  const sheets = [plot, OTHER as readonly SheetName[]].flatMap((names) => runs.flatMap(({ st, r }) => names.map((name) => ({ name: name + tag(st), rows: empty(sheetRows(fs, r, st, name)) }))));
  // an export with unconfirmed gates says so in its file name (and in the run sheet)
  const first = runs[0].r as Results;
  const draft = String(first.run.plate_flags).includes('gates_not_confirmed') ? '-DRAFT' : '';
  void fs.saveXlsx(`macsplex${draft}`, [...sheets, { name: 'gate_points', rows: empty(gatePoints(fs, s)) }]);
  return '';
}
