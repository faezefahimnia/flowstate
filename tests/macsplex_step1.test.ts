// MACSPlex plugin, step 1 checks: default reference well, events outside the single-bead gate, tetraspanin name check.
// Synthetic data only.
import { engine } from '../src/core/engine';
import { writeFcs } from '../src/core/fcs';
import { emptyWorkspace } from '../src/core/model';
import { contextFor } from '../src/plugins/context';
import macsplex from '../src/plugins/macsplex';
import {
  analyse,
  BEAD_COLS,
  createGates,
  DEFAULT_LIMITS,
  DEFAULT_STATE,
  defaultReference,
  defaultReferenceOf,
  parseState,
  type MacsplexState,
  type ReferenceCandidate,
  type Template,
} from '../src/plugins/macsplex/compute';
import { loadFcsFiles, useStore } from '../src/state/store';

const CENTERS: Record<string, number> = { CD9: 1000, CD63: 2000, CD81: 3000, CD41b: 4000, 'REA control': 5000 };
const TEMPLATE: Template = {
  source: 'synthetic',
  gates: [
    { name: 'Single beads', parent: null, x: 'FSC-A', y: 'SSC-A', kind: 'rect', points: [[100, 100], [200, 100], [200, 200], [100, 200]] },
    ...Object.entries(CENTERS).map(([b, c]) => ({
      name: b,
      parent: 'Single beads',
      x: 'B525-FITC-A',
      y: 'Y585-PE-A',
      kind: 'polygon' as const,
      points: [[c - 100, c - 100], [c + 100, c - 100], [c + 100, c + 100], [c - 100, c + 100]] as [number, number][],
    })),
  ],
};
const CH = [['FSC-A', ''], ['SSC-A', ''], ['FL1-A', 'B525-FITC-A'], ['FL2-A', 'Y585-PE-A'], ['FL3-A', 'R660-APC-A']];

/** events: [FSC, SSC, bead, APC, how many] */
type Ev = [number, number, string, number, number];
type Well = { well: string; name: string; ev: Ev[] };
const singlets = (apc: Partial<Record<string, number>>, n = 25): Ev[] => Object.entries(apc).map(([b, v]) => [150, 150, b, v!, n]);
const file = ({ well, name, ev }: Well) => {
  const rows = ev.flatMap(([f, s, b, v, n]) => Array.from({ length: n }, () => [f, s, CENTERS[b], CENTERS[b], v]));
  const data = CH.map((_, c) => Float32Array.from(rows.map((r) => r[c])));
  const channels = CH.map(([n, label]) => ({ name: n, ...(label ? { label } : {}), range: 1e6 }));
  return new File([writeFcs({ channels, data, keywords: { $SMNO: well, TBNM: name } }) as BlobPart], `01-Well-${well}.fcs`);
};

const st = () => useStore.getState();
const fs = contextFor(macsplex);
const idOf = (well: string) => fs.samples().find((s) => s.keywords['$SMNO'] === well)!.id;
const load = async (wells: Well[], ref?: string) => {
  for (const id of [...engine.samples.keys()]) engine.removeSample(id);
  st().replaceWorkspace(emptyWorkspace());
  await loadFcsFiles(wells.map(file));
  const s0: MacsplexState = { ...DEFAULT_STATE, template: TEMPLATE, mode: 'template', tubes: [] };
  fs.setState(s0);
  const made = createGates(fs, s0, ref ? idOf(ref) : st().ws.samples[st().ws.samples.length - 1].id);
  if ('error' in made) throw new Error(made.error);
  return fs.getState()!;
};
const run = (s: MacsplexState) => {
  const r = analyse(fs, s);
  if ('error' in r) throw new Error(r.error);
  const bead = (well: string, b: string) => r.beads.find((x) => x.well === well && x.bead === b)!;
  const flagsOf = (well: string) => r.wells.find((w) => w.well === well)!.flags.split(';');
  return { ...r, bead, flagsOf };
};

describe('default reference well', () => {
  const w = (well: string, singles: number, x: Partial<ReferenceCandidate> = {}): ReferenceCandidate => ({ id: well, well, role: 'sample', failed: false, loaded: true, singles, smallest: 10, ...x });

  it('samples and blanks only; failed and unloaded wells are left out', () => {
    const others = [w('A3', 800, { failed: true, smallest: 90 }), w('A4', 700, { loaded: false, smallest: 90 }), w('A5', 990, { role: 'unstained', smallest: 90 }), w('A6', 990, { role: 'empty', smallest: 90 }), w('A7', 990, { role: 'sa_control', smallest: 90 }), w('A8', 990, { role: 'isotype_only', smallest: 90 })];
    expect(defaultReference([w('A1', 900, { role: 'blank', smallest: 12 }), w('A2', 500), ...others])).toBe('A1');
    expect(defaultReference([w('A1', 900, { role: 'blank', smallest: 8 }), w('A2', 500), ...others])).toBe('A2');
  });

  it('the largest smallest bead population, then the most single beads, then well order', () => {
    expect(defaultReference([w('A1', 9000, { smallest: 5 }), w('A2', 500, { smallest: 30 })])).toBe('A2');
    expect(defaultReference([w('A1', 500), w('A2', 600)])).toBe('A2');
    expect(defaultReference([w('B1', 500), w('A10', 500), w('A2', 500)])).toBe('A2');
  });

  it('no sample or blank: none', () => {
    expect(defaultReference([w('A1', 900, { role: 'unstained' })])).toBe('');
    expect(defaultReference([])).toBe('');
  });

  it('from the plate: the well whose weakest bead has the most events, a blank included', async () => {
    const five = (n: number) => singlets({ CD9: 100, CD63: 100, CD81: 100, CD41b: 100, 'REA control': 100 }, n);
    await load([
      { well: 'A1', name: 'blank TSPN', ev: five(30) },
      // the most single beads, but one bead population is weak
      { well: 'A2', name: 'S1 TSPN', ev: [...singlets({ CD9: 100, CD63: 100, CD81: 100, CD41b: 100 }, 90), ...singlets({ 'REA control': 100 }, 3)] },
      { well: 'A3', name: 'S2 TSPN', ev: five(20) },
    ]);
    const s: MacsplexState = { ...DEFAULT_STATE, template: TEMPLATE, tubes: [] };
    expect(defaultReferenceOf(fs, s)).toBe(idOf('A1'));
    expect(defaultReferenceOf(fs, { ...s, layoutText: 'well,role\nA1,unstained\nA2,sample\nA3,sample' })).toBe(idOf('A3'));
    expect(defaultReferenceOf(fs, { ...s, layoutText: 'well,role\nA1,unstained\nA2,empty\nA3,unstained' })).toBe('');
    expect(defaultReferenceOf(fs, { ...s, tubes: null })).toBe(''); // no layout
  });

  it('a hand-chosen blank is accepted, another control is flagged', async () => {
    const wells: Well[] = [
      { well: 'A1', name: 'blank TSPN', ev: singlets({ CD9: 100 }) },
      { well: 'A2', name: 'S1 TSPN', ev: singlets({ CD9: 1000 }) },
      { well: 'A3', name: 'unstained', ev: singlets({ CD9: 10 }) },
    ];
    const flagsWith = async (ref: string) => String(run(await load(wells, ref)).run.plate_flags).split(';');
    expect(await flagsWith('A1')).not.toContain('reference_not_sample');
    expect(await flagsWith('A2')).not.toContain('reference_not_sample');
    expect(await flagsWith('A3')).toContain('reference_not_sample');
  });
});

describe('events outside the single-bead gate', () => {
  it('share per bead and well, above_fsc, empty polygon, values unchanged', async () => {
    const s = await load([
      {
        well: 'A1',
        name: 'S1 TSPN',
        ev: [
          // CD9: 6 inside, 2 outside above the upper FSC limit (200), 1 below the lower, 1 outside by SSC
          [150, 150, 'CD9', 10, 6],
          [500, 150, 'CD9', 999, 1],
          [200, 150, 'CD9', 999, 1], // on the upper limit: outside, as FlowState counts
          [50, 150, 'CD9', 999, 1],
          [150, 500, 'CD9', 999, 1],
          // CD63: exactly 20% outside, not above the limit
          [150, 150, 'CD63', 10, 8],
          [50, 150, 'CD63', 10, 2],
          [150, 150, 'CD81', 10, 5],
          [100, 100, 'CD81', 10, 1], // on the lower limit: inside
        ],
      },
    ]);
    const r = run(s);
    const nine = r.bead('A1', 'CD9');
    expect([nine.events, nine.median]).toEqual([6, 10]);
    expect(nine.outside_singles).toBeCloseTo(4 / 10, 12);
    expect(nine.above_fsc).toBeCloseTo(2 / 4, 12);
    expect(nine.flags.split(';')).toContain('outside_singles');
    const sixty = r.bead('A1', 'CD63');
    expect([sixty.outside_singles, sixty.above_fsc]).toEqual([0.2, 0]);
    expect(sixty.flags.split(';')).not.toContain('outside_singles');
    expect(r.bead('A1', 'CD81').outside_singles).toBe(0);
    expect(r.bead('A1', 'CD81').above_fsc).toBeNaN();
    expect(r.bead('A1', 'CD41b').outside_singles).toBeNaN(); // no events in the polygon
    expect(r.bead('A1', 'CD41b').flags.split(';')).not.toContain('outside_singles');
    expect(run({ ...s, limits: { ...s.limits, outsideSingles: 0.1 } }).bead('A1', 'CD63').flags.split(';')).toContain('outside_singles');
    expect(BEAD_COLS.slice(-2)).toEqual(['outside_singles', 'above_fsc']);
    expect(r.run.setting_outsideSingles).toBe(0.2);
  });

  it("the well's own single-bead gate is used", async () => {
    const s = await load([
      { well: 'A1', name: 'S1 TSPN', ev: [[150, 150, 'CD9', 10, 5], [500, 150, 'CD9', 10, 5]] },
      { well: 'A2', name: 'S2 TSPN', ev: [[150, 150, 'CD9', 10, 5], [500, 150, 'CD9', 10, 5]] },
    ]);
    expect(run(s).bead('A1', 'CD9').outside_singles).toBe(0.5);
    const gate = fs.gateFor(s.singles!, idOf('A1'))!;
    if (gate.type !== 'rect') throw new Error('rect expected');
    st().update((d) => {
      d.populations.find((p) => p.id === s.singles)!.overrides = { [idOf('A1')]: { ...gate, xmax: 600 } };
    });
    const r = run(s);
    expect([r.bead('A1', 'CD9').events, r.bead('A1', 'CD9').outside_singles]).toEqual([10, 0]);
    expect(r.bead('A2', 'CD9').outside_singles).toBe(0.5);
  });

  it('states saved before the new limits get the defaults', () => {
    const { outsideSingles: _o, tspnRatio: _t, ...old } = DEFAULT_LIMITS;
    expect(parseState({ ...DEFAULT_STATE, limits: old })!.limits).toEqual(DEFAULT_LIMITS);
  });
});

describe('tspn_check', () => {
  // blank 100 everywhere; highest marker model A is CD41b (10000): the limit is 1000
  const plate = (tsp: [number, number, number], name = 'S1 TSPN', blankEv: Ev[] = singlets({ CD9: 100, CD63: 100, CD81: 100, CD41b: 100, 'REA control': 100 })): Well[] => [
    { well: 'A1', name: name.replace('S1', 'blank'), ev: blankEv },
    { well: 'A2', name, ev: singlets({ CD9: tsp[0] + 100, CD63: tsp[1] + 100, CD81: tsp[2] + 100, CD41b: 10100, 'REA control': 90100 }) },
  ];
  const flagged = async (wells: Well[], x: Partial<MacsplexState> = {}) => run({ ...(await load(wells, 'A2')), ...x }).flagsOf('A2').includes('tspn_check');

  it('flagged when all three are below a tenth of the highest marker (isotypes excluded), else not', async () => {
    expect(await flagged(plate([900, 500, 999]))).toBe(true);
    expect(await flagged(plate([900, 500, 1000]))).toBe(false);
  });

  it('only for the tetraspanin mix', async () => {
    expect(await flagged(plate([500, 500, 500], 'S1 CD143'))).toBe(false);
  });

  it('a blocked marker is left out', async () => {
    // CD81 alone would clear the limit; taken out (MicroBeads), the other two do not
    expect(await flagged(plate([500, 500, 5000]))).toBe(false);
    expect(await flagged(plate([500, 500, 5000]), { normalizers: ['CD9', 'CD63'] })).toBe(true);
    expect(await flagged(plate([500, 500, 500]), { normalizers: [] })).toBe(false);
  });

  it('not assessed without a blank value', async () => {
    expect(await flagged(plate([500, 500, 500], 'S1 TSPN', singlets({ CD9: 100, CD63: 100, CD41b: 100 })))).toBe(false);
  });
});
