// MACSPlex plugin, method 2.0: beads-only wells by name or by position, normalisation of every replicate to the control
// well, and what is said when there is no blank. Synthetic data only.
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { engine } from '../src/core/engine';
import { writeFcs } from '../src/core/fcs';
import { emptyWorkspace } from '../src/core/model';
import { contextFor } from '../src/plugins/context';
import macsplex from '../src/plugins/macsplex';
import { BEAD_CODES } from '../src/plugins/macsplex/beads';
import {
  analyse,
  BEAD_COLS,
  blankWarning,
  columnsFor,
  createGates,
  DEFAULT_STATE,
  layoutOf,
  layoutToCsv,
  parseState,
  SUMMARY_COLS,
  type LayoutRow,
  type MacsplexState,
  type Template,
} from '../src/plugins/macsplex/compute';
import { chooseBlanks, controlStats, normalizedTable, wideTable } from '../src/plugins/macsplex/control';
import { layoutFromNames, readWellName } from '../src/plugins/macsplex/names';
import { loadFcsFiles, useStore } from '../src/state/store';

const LIM = { sbFloor: 500, sbDetect: 2 };

describe('the word "Apotra"', () => {
  it('is Apotracker; other words that begin like it are not', () => {
    expect(readWellName(['CD143+ Apotra 405'], 'A1')).toMatchObject({ reagents: ['Apotracker', 'CD143'], rest: [] });
    expect(readWellName(['Apo-Tra 405'], 'A1').rest).toEqual([]);
    for (const n of ['Apotransferrin', 'Apotrak', 'Apoptosis']) expect(readWellName([n], 'A1').reagents).toEqual([]);
  });

  it('a word that is not known is named when the plate has the shape of "first well of each staining"', () => {
    const wells = ['A', 'B'].flatMap((r) => [1, 2, 3, 4].map((c) => ({ well: `${r}${c}`, names: [r === 'A' ? 'TSPN 405' : 'CD143 Apotrk 405'] })));
    const a = layoutFromNames(wells, 120, (x) => x);
    expect(a.unrecognised).toEqual(['Apotrk']);
    expect(a.rows.every((x) => x.role === 'sample')).toBe(true); // nothing applied
    expect(blankWarning({ ...a, errors: [], source: 'names' })).toMatch(/Apotrk.*Nothing was applied/);
  });
});

/** rows of wells: name per well */
const layout = (names: Record<string, string>): LayoutRow[] =>
  Object.entries(names).map(([well, condition]) => ({
    well,
    role: 'sample' as const,
    sample_id: '',
    condition,
    dose: '',
    replicate_group: condition,
    blank_group: '',
    planned_volume_uL: null,
    failed: false,
    donor: '',
  }));
const plateOf = (rows: string, cols: number, name: (r: string, c: number) => string) =>
  layout(Object.fromEntries([...rows].flatMap((r) => Array.from({ length: cols }, (_, i) => [`${r}${i + 1}`, name(r, i + 1)] as [string, string]))));
const pairs = (rows: LayoutRow[]) => Object.fromEntries(rows.filter((r) => r.role === 'sample').map((r) => [r.well, r.blank_group.replace('blank ', '')]));
const blanks = (rows: LayoutRow[]) => rows.filter((r) => r.role === 'blank').map((r) => r.well);
const STAIN = ['TSPN', 'Dura', 'Apo', 'CD143', 'SA'];

describe('beads-only wells chosen by position', () => {
  const rows = plateOf('ABCDE', 4, (r) => `${STAIN['ABCDE'.indexOf(r)]} 405`);

  it('first or last well of each staining, on any names', () => {
    const first = chooseBlanks(rows, 'first');
    expect(blanks(first.rows)).toEqual(['A1', 'B1', 'C1', 'D1', 'E1']);
    expect(pairs(first.rows).C4).toBe('C1');
    expect(first.notes[0]).toMatch(/A1 for A2, A3, A4; B1 for B2, B3, B4/);
    expect(blanks(chooseBlanks(rows, 'last').rows)).toEqual(['A4', 'B4', 'C4', 'D4', 'E4']);
    const odd = chooseBlanks(plateOf('AB', 4, (r) => (r === 'A' ? 'xyz' : 'qq 7')), 'first');
    expect(pairs(odd.rows)).toEqual({ A2: 'A1', A3: 'A1', A4: 'A1', B2: 'B1', B3: 'B1', B4: 'B1' });
    expect(new Set(odd.rows.filter((r) => r.role === 'sample').map((r) => r.replicate_group))).toEqual(new Set(['xyz', 'qq 7']));
    expect(chooseBlanks(rows, 'names').rows).toBe(rows);
  });

  it('one plate column: each sample gets the blank of its own row and staining', () => {
    const c = chooseBlanks(rows, 'column:1');
    expect(pairs(c.rows)).toEqual(pairs(chooseBlanks(rows, 'first').rows));
    // one name for all: by row, one replicate group per blank
    const same = chooseBlanks(plateOf('AB', 4, () => ''), 'column:1');
    expect(pairs(same.rows)).toMatchObject({ A3: 'A1', B3: 'B1' });
    expect(same.rows.find((r) => r.well === 'B3')!.replicate_group).toBe('wells of blank B1');
  });

  it('titrations: dose per column, blank in the first or the last row', () => {
    const t = plateOf('ABCD', 3, (_r, c) => `Apo dose${c}`);
    for (const [choice, blank] of [
      ['row:A', 'A'],
      ['row:D', 'D'],
    ]) {
      const r = chooseBlanks(t, choice);
      expect(blanks(r.rows)).toEqual([1, 2, 3].map((c) => `${blank}${c}`));
      expect(pairs(r.rows).B2).toBe(`${blank}2`);
      expect(new Set(r.rows.filter((x) => x.role === 'sample').map((x) => x.replicate_group))).toEqual(new Set(['Apo dose1', 'Apo dose2', 'Apo dose3']));
    }
    expect(pairs(chooseBlanks(t, 'first').rows).C3).toBe('A3');
    expect(pairs(chooseBlanks(t, 'last').rows).C3).toBe('D3');
  });

  it('no guess: a block with one name, a well alone, and a staining without its blank get a note', () => {
    const block = chooseBlanks(plateOf('AB', 4, () => 'TSPN'), 'first');
    expect(blanks(block.rows)).toEqual([]);
    expect(block.notes.join(' ')).toMatch(/form a block/);
    const alone = chooseBlanks(layout({ A1: 'TSPN', A2: 'TSPN', C5: 'Dura' }), 'first');
    expect(pairs(alone.rows).C5).toBe('');
    expect(alone.notes.join(' ')).toMatch(/No blank for C5/);
    // row B has no well in column 1
    const missing = chooseBlanks(layout({ A1: 'TSPN', A2: 'TSPN', B2: 'Dura', B3: 'Dura' }), 'column:1');
    expect(pairs(missing.rows)).toEqual({ A2: 'A1', B2: '', B3: '' });
    expect(missing.notes.join(' ')).toMatch(/No blank for B2, B3: no blank of its staining/);
    // two blank wells of one name, none in the sample's row
    const two = chooseBlanks(layout({ A1: 'TSPN', B1: 'TSPN', C2: 'TSPN' }), 'column:1');
    expect(two.notes.join(' ')).toMatch(/No blank for C2: several blank wells fit/);
  });

  it('is kept in a saved state; an unknown value is not', () => {
    expect(parseState({ ...DEFAULT_STATE, blankWells: 'column:3' })!.blankWells).toBe('column:3');
    expect(parseState({ ...DEFAULT_STATE, blankWells: 'column:99' })!.blankWells).toBe('names');
    expect([DEFAULT_STATE.blankWells, DEFAULT_STATE.normalize]).toEqual(['names', 'control']);
    // before v2.0: opens as "control well" (the ticked tetraspanins were only the old default), and stays selectable
    const { normalize: _n, blankWells: _b, ...old } = DEFAULT_STATE;
    expect(parseState(old)!.normalize).toBe('control');
    expect(parseState(old)!.normalizers).toEqual(['CD9', 'CD63', 'CD81']);
    expect(parseState({ ...old, normalize: 'isotype' })!.normalize).toBe('isotype');
    expect(parseState({ ...old, limits: {} })!.limits).toMatchObject({ sbFloor: 500, sbDetect: 2 });
  });
});

describe('a replicate against its control', () => {
  it('net, mean, SD, fold, S/B with the floor, log2 and detected', () => {
    const s = controlStats([2000, 3000, 4000], 1000, LIM);
    expect(s).toMatchObject({ net: [1000, 2000, 3000], net_mean: 2000, net_sd: 1000, n: 3, fold: [2, 3, 4], SB: 3, detected: 'yes' });
    expect(s.log2SB).toBeCloseTo(Math.log2(3), 12);
    // a blank below the floor: the floor divides, the net still uses the blank
    expect(controlStats([900, 1100], 100, LIM)).toMatchObject({ net: [800, 1000], SB: 2, fold: [1.8, 2.2], detected: 'yes' });
    expect(controlStats([900, 1100], -50, LIM)).toMatchObject({ net: [950, 1150], SB: 2 });
  });

  it('not detected: one replicate, a net at or below 0, S/B below the threshold; nothing without a value', () => {
    expect(controlStats([5000], 100, LIM)).toMatchObject({ n: 1, net_sd: NaN, detected: 'no' });
    expect(controlStats([900, 5000], 1000, LIM).detected).toBe('no');
    expect(controlStats([1500, 1600], 1000, LIM).detected).toBe('no');
    const neg = controlStats([-20, -40], 100, LIM);
    expect([neg.SB < 0, neg.log2SB, neg.detected]).toEqual([true, NaN, 'no']);
    expect(controlStats([100, 200], NaN, LIM)).toMatchObject({ net_mean: NaN, n: 0, SB: NaN, log2SB: NaN, detected: '' });
    // a missing replicate stays missing
    expect(controlStats([2000, NaN, 4000], 1000, LIM)).toMatchObject({ net: [1000, NaN, 3000], n: 2, SB: 3 });
  });
});

// ------------------------------------------------------------------ on synthetic files

const NAMES = ['CD9', 'CD63', 'CD81', 'CD41b'];
const centre = (name: string): [number, number] => [3 + 0.3 * (Math.floor(BEAD_CODES[name] / 10) - 5), 3 + 0.3 * ((BEAD_CODES[name] % 10) - 3)];
const square = (c: [number, number], h = 0.07): [number, number][] =>
  [
    [-h, -h],
    [h, -h],
    [h, h],
    [-h, h],
  ].map(([a, b]) => [10 ** (c[0] + a), 10 ** (c[1] + b)] as [number, number]);
const TEMPLATE: Template = {
  source: 'synthetic',
  gates: [
    { name: 'Single beads', parent: null, x: 'FSC-A', y: 'SSC-A', kind: 'rect', points: [[100, 100], [200, 100], [200, 200], [100, 200]] },
    ...NAMES.map((b) => ({ name: b, parent: 'Single beads', x: 'B525-FITC-A', y: 'Y585-PE-A', kind: 'polygon' as const, points: square(centre(b)) })),
  ],
};
const CH = [['FSC-A', ''], ['SSC-A', ''], ['FL1-A', 'B525-FITC-A'], ['FL2-A', 'Y585-PE-A'], ['FL3-A', 'R660-APC-A']];
const file = (well: string, name: string, apc: number) => {
  const rows: number[][] = [];
  for (const b of NAMES) {
    const [x, y] = centre(b);
    for (let i = 0; i < 100; i++) rows.push([150, 150, 10 ** (x + 0.01 * ((i % 7) - 3)), 10 ** (y + 0.01 * (((i * 3) % 7) - 3)), apc]);
  }
  const data = CH.map((_, c) => Float32Array.from(rows.map((r) => r[c])));
  const channels = CH.map(([c, label]) => ({ name: c, ...(label ? { label } : {}), range: 1e6 }));
  return new File([writeFcs({ channels, data, keywords: { $SMNO: well, TBNM: name } }) as BlobPart], `01-Well-${well}.fcs`);
};

const st = () => useStore.getState();
const fs = contextFor(macsplex);
const WELLS: [string, string, number][] = [
  ['A1', 'TSPN', 100],
  ['A2', 'TSPN', 1100],
  ['A3', 'TSPN', 2100],
  ['A4', 'TSPN', 3100],
];
const load = async (wells = WELLS, extra: Partial<MacsplexState> = {}) => {
  for (const id of [...engine.samples.keys()]) engine.removeSample(id);
  st().replaceWorkspace(emptyWorkspace());
  await loadFcsFiles(wells.map((w) => file(...w)));
  const s0: MacsplexState = { ...DEFAULT_STATE, template: TEMPLATE, mode: 'template', tubes: [], firstIsBlank: false, ...extra };
  fs.setState(s0);
  const made = createGates(fs, s0, st().ws.samples[1].id);
  if ('error' in made) throw new Error(made.error);
  return fs.getState()!;
};
const run = (s: MacsplexState) => {
  const r = analyse(fs, s);
  if ('error' in r) throw new Error(r.error);
  return r;
};

describe('the plate without a blank, and with one chosen', () => {
  it('says why results are empty, and shows the measured wells', async () => {
    const s = await load();
    const r = run(s);
    expect(r.warning).toMatch(/No beads-only \(blank\) well is assigned to any sample.*Beads-only \(blank\) wells/);
    expect(r.summary[0]).toMatchObject({ n: 4, mean_A: NaN, sd_A: NaN });
    expect(r.summary[0].flags).toContain('no_blank');
    expect(r.normalized[0]).toMatchObject({ n: 0, blank: NaN, SB: NaN, detected: '', medians: [100, 1100, 2100, 3100] });
    expect(r.normalized[0].flags).toContain('no_blank');
    const html = renderToString(createElement(macsplex.Page, { fs, revision: 1 }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('Beads-only (blank) wells');
    expect(html).toContain('Normalised to the control well');
    expect(html).not.toContain('Replicate groups');
    expect(html).not.toContain('mean_normalized');
  });

  it('chosen blank: every replicate against it; exported; undone in one step', async () => {
    const s = await load();
    useStore.setState({ lastKey: null });
    const before = st().ws;
    fs.setState({ ...s, blankWells: 'first' });
    const r = run(fs.getState()!);
    expect(r.warning).toBe('');
    const row = r.normalized.find((x) => x.bead === 'CD41b')!;
    expect(row).toMatchObject({ staining: 'TSPN', reporter: 'R660-APC-A', sample_wells: 'A2, A3, A4', blank_wells: 'A1', medians: [1100, 2100, 3100], blank: 100, net: [1000, 2000, 3000], net_mean: 2000, net_sd: 1000, n: 3, SB: 4.2, detected: 'yes', events_min: 100 });
    expect(row.fold).toEqual([2.2, 4.2, 6.2]);
    expect(r.beads.find((x) => x.well === 'A2' && x.bead === 'CD41b')!.normalized).toBeNaN();
    expect(r.run).toMatchObject({ method_version: '2.1', blank_choice: 'first well of each staining', blank_wells: 'A1: A2, A3, A4', setting_normalization: 'control well (blank)', setting_sbFloor: 500, setting_sbDetect: 2 });
    expect(r.run.plate_flags).not.toContain('blank_by_position');
    expect(r.notes.join(' ')).toMatch(/A1 for A2, A3, A4/);
    expect(r.notes.join(' ')).not.toMatch(/No blank well found/);
    const long = normalizedTable(r.normalized, 'blank');
    expect(long[0]).toEqual(['staining', 'reporter', 'control', 'bead', 'sample_wells', 'blank_wells', 'rep1', 'rep2', 'rep3', 'blank', 'net1', 'net2', 'net3', 'net_mean', 'net_sd', 'n', 'fold1', 'fold2', 'fold3', 'SB', 'log2SB', 'detected', 'events_min', 'flags']);
    expect(wideTable(r.normalized, 'SB', 'blank')).toEqual([['bead (control: blank)', 'TSPN'], ...NAMES.map((b) => [b, 4.2])]);
    expect(columnsFor(BEAD_COLS, s)).not.toContain('normalized');
    expect(columnsFor(SUMMARY_COLS, { ...s, normalize: 'tspn' })).toContain('mean_normalized');
    st().undo();
    expect(st().ws).toBe(before);
  });

  it('several blank wells of a group: their mean; the floor and changed limits', async () => {
    const s = await load([...WELLS, ['B1', 'TSPN', 300]]);
    const rows = layoutOf(fs, s)!.rows.map((r): LayoutRow => ({ ...r, role: r.well === 'A1' || r.well === 'B1' ? 'blank' : 'sample', blank_group: 'g', replicate_group: r.well === 'A1' || r.well === 'B1' ? '' : 'TSPN' }));
    const with2 = { ...s, layoutText: layoutToCsv(rows) };
    const row = run(with2).normalized[0];
    expect(row).toMatchObject({ blank_wells: 'A1, B1', blank: 200, net: [900, 1900, 2900], SB: 4.2 });
    const high = run({ ...with2, limits: { ...with2.limits, sbFloor: 2100, sbDetect: 1.5 } });
    expect(high.normalized[0]).toMatchObject({ SB: 1, detected: 'no' });
    expect(high.run.limits_changed).toBe('sbFloor 2100 (default 500); sbDetect 1.5 (default 2)');
  });

  it('tetraspanin mode: a doubtful tetraspanin gate flags the normalised rows of the other beads', async () => {
    const s = await load(WELLS, { normalize: 'tspn', blankWells: 'first' });
    const g = fs.populations().find((p) => p.id === s.beads.CD63)!.gate;
    if (g.type !== 'polygon') throw new Error('polygon expected');
    // a wide CD63 gate that still holds its own events: its centre is too close to CD9, which makes both doubtful
    const [x, y] = centre('CD9');
    const p = (u: number, v: number) => [10 ** (x + u), 10 ** (y + v)] as [number, number];
    fs.setGate(s.beads.CD63, { ...g, points: [p(-0.07, -0.1), p(0.07, -0.1), p(0.07, centre('CD63')[1] - y + 0.07), p(-0.07, centre('CD63')[1] - y + 0.07)] });
    const r = run(s);
    const marked = new Set(r.beads.filter((b) => b.flags.split(';').includes('norm_reference_map')).map((b) => b.bead));
    expect(marked.has('CD41b')).toBe(true);
    expect(marked.has('CD81')).toBe(true);
    for (const x of r.beads.filter((b) => b.flags.includes('norm_reference_map'))) expect(Number.isFinite(x.normalized)).toBe(true);
    expect(r.summary.find((x) => x.bead === 'CD41b')!.flags).toContain('norm_reference_map');
    expect(r.normalized).toEqual([]);
  });
});
