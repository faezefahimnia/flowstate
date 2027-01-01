// MACSPlex plugin, method 1.9: doubts go with every row that uses them, and what was changed or decided stays visible.
// Only flags, notes, exported information and the confirmation state; no value changes. Synthetic data only.
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { engine } from '../src/core/engine';
import { writeFcs } from '../src/core/fcs';
import { emptyWorkspace } from '../src/core/model';
import { contextFor } from '../src/plugins/context';
import macsplex from '../src/plugins/macsplex';
import { BEAD_CODES } from '../src/plugins/macsplex/beads';
import {
  acceptIssue,
  analyse,
  createGates,
  DEFAULT_LIMITS,
  DEFAULT_STATE,
  gateCheck,
  gatesConfirmed,
  gateSignature,
  layoutToCsv,
  layoutOf,
  mapIssues,
  openIssues,
  parseState,
  type MacsplexState,
  type Results,
  type Template,
} from '../src/plugins/macsplex/compute';
import { loadFcsFiles, useStore } from '../src/state/store';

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

interface Well {
  well: string;
  name: string;
  apc: number;
  /** all beads moved (decades) */
  shift?: number;
}
/** 200 single beads per bead (800 per well); CD63 has only `few` events when given */
const file = ({ well, name, apc, shift = 0 }: Well, few?: number) => {
  const rows: number[][] = [];
  for (const b of NAMES) {
    const [x, y] = centre(b);
    const n = b === 'CD63' && few !== undefined ? few : 200;
    for (let i = 0; i < n; i++) rows.push([150, 150, 10 ** (x + shift + 0.01 * ((i % 7) - 3)), 10 ** (y + shift + 0.01 * (((i * 3) % 7) - 3)), apc]);
  }
  const data = CH.map((_, c) => Float32Array.from(rows.map((r) => r[c])));
  const channels = CH.map(([c, label]) => ({ name: c, ...(label ? { label } : {}), range: 1e6 }));
  return new File([writeFcs({ channels, data, keywords: { $SMNO: well, TBNM: name } }) as BlobPart], `01-Well-${well}.fcs`);
};
const WELLS: Well[] = [
  { well: 'A1', name: 'blank TSPN', apc: 100 },
  { well: 'A2', name: 'Donor 1 TSPN', apc: 1100 },
  { well: 'A3', name: 'Donor 1 TSPN', apc: 1100 },
];

const st = () => useStore.getState();
const fs = contextFor(macsplex);
const idOf = (well: string) => fs.samples().find((s) => s.keywords['$SMNO'] === well)!.id;
const load = async (wells: Well[] = WELLS, o: { few?: number; mode?: 'auto' | 'template' } = {}) => {
  for (const id of [...engine.samples.keys()]) engine.removeSample(id);
  st().replaceWorkspace(emptyWorkspace());
  await loadFcsFiles(wells.map((w) => file(w, o.few)));
  const s0: MacsplexState = { ...DEFAULT_STATE, template: TEMPLATE, mode: o.mode ?? 'template', tubes: [] };
  fs.setState(s0);
  const made = createGates(fs, s0, idOf('A2'));
  if ('error' in made) throw new Error(made.error);
  return fs.getState()!;
};
const run = (s: MacsplexState) => {
  const r = analyse(fs, s);
  if ('error' in r) throw new Error(r.error);
  return r;
};
const confirm = (s: MacsplexState): MacsplexState => ({ ...s, confirmed: { at: '2026-01-01 10:00', signature: gateSignature(fs, s) } });
const accept = (s: MacsplexState, well: string, flag: Parameters<typeof acceptIssue>[3]): MacsplexState => {
  const r = acceptIssue(fs, s, well, flag, 'looked at it');
  if ('error' in r) throw new Error(r.error);
  return { ...s, ...r };
};
const has = (row: { flags: string }, f: string) => row.flags.split(';').includes(f);
/** every number and name of the results, without the flags */
const values = (r: Results) => JSON.stringify([r.wells, r.beads, r.summary, r.donors, r.blanks].map((t) => t.map((row) => ({ ...row, flags: '' }))));
const move = (s: MacsplexState, bead: string, du: number) => {
  const g = fs.populations().find((p) => p.id === s.beads[bead])!.gate;
  if (g.type !== 'polygon') throw new Error('polygon expected');
  fs.setGate(s.beads[bead], { ...g, points: g.points.map(([x, y]) => [x * 10 ** du, y] as [number, number]) });
};

describe('a doubtful bead is flagged in every table (method 1.9)', () => {
  it('bead, replicate, donor, blank and gate-check rows of that bead only; accepting does not remove it', async () => {
    const s = await load(WELLS, { mode: 'auto', few: 8 });
    const check = (x: MacsplexState) => {
      const r = run(x);
      for (const table of [r.beads, r.summary, r.donors, r.blanks, gateCheck(fs, x)]) {
        const rows = table as { bead: string; flags: string }[];
        expect(rows.some((row) => row.bead === 'CD63')).toBe(true);
        for (const row of rows) expect([row.bead, has(row, 'reference_map')]).toEqual([row.bead, row.bead === 'CD63']);
      }
      return r;
    };
    const open = check(s);
    const accepted = check(accept(s, 'CD63', 'reference_map'));
    expect(values(accepted)).toBe(values(open));
    expect(accepted.run.accepted).toMatch(/CD63 reference_map: looked at it/);
  });

  it('both beads of two gates that are too close', async () => {
    const s = await load();
    const g = fs.populations().find((p) => p.id === s.beads.CD63)!.gate;
    if (g.type !== 'polygon') throw new Error('polygon expected');
    fs.setGate(s.beads.CD63, { ...g, points: square([centre('CD9')[0], centre('CD9')[1] + 0.3]) });
    const flagged = new Set(run(s).beads.filter((b) => has(b, 'reference_map')).map((b) => b.bead));
    expect([...flagged].sort()).toEqual(['CD63', 'CD9']);
  });

  it('a few-events warning survives a hand edit and can be accepted for the edited gate', async () => {
    const s = await load(WELLS, { mode: 'auto', few: 8 });
    const one = accept(s, 'CD63', 'reference_map');
    expect(gatesConfirmed(fs, confirm(one))).toBe(true);
    move(s, 'CD63', 0.005); // a tiny drag: the acceptance is gone, the warning is not
    const open = openIssues(mapIssues(fs, one));
    expect(open.map((i) => [i.well, i.flag])).toContainEqual(['CD63', 'reference_map']);
    expect(open.find((i) => i.well === 'CD63')!.reason).toMatch(/corrected by hand/);
    expect(gatesConfirmed(fs, confirm(one))).toBe(false);
    expect(gatesConfirmed(fs, confirm(accept(one, 'CD63', 'reference_map')))).toBe(true);
  });
});

describe('wells that do not fit the bead map but are still used (method 1.9)', () => {
  const plate: Well[] = [...WELLS, { well: 'A4', name: 'Donor 1 TSPN', apc: 1100, shift: 0.06 }];

  it('a sample well: its bead rows and the replicate and donor rows, with unchanged n after accepting', async () => {
    const s = { ...(await load(plate)), limits: { ...DEFAULT_LIMITS, mapOffset: 0.03 } };
    const open = run(s);
    const r = run(accept(s, 'A4', 'bead_map'));
    for (const x of [open, r]) {
      expect(x.beads.filter((b) => has(b, 'bead_map')).map((b) => b.well)).toEqual(NAMES.map(() => 'A4'));
      expect(x.summary.every((row) => has(row, 'bead_map'))).toBe(true);
      expect(x.donors.every((row) => has(row, 'bead_map'))).toBe(true);
      expect(x.blanks.some((row) => has(row, 'bead_map'))).toBe(false);
    }
    expect(r.summary[0].n).toBe(3);
    expect(values(r)).toBe(values(open));
  });

  it('a blank well: the blank rows and every row that subtracts it; a well marked failed is not used', async () => {
    const s = { ...(await load([{ ...WELLS[0], shift: 0.06 }, WELLS[1], WELLS[2]])), limits: { ...DEFAULT_LIMITS, mapOffset: 0.03 } };
    const r = run(accept(s, 'A1', 'bead_map'));
    expect(r.blanks.every((row) => has(row, 'bead_map'))).toBe(true);
    expect(r.summary.every((row) => has(row, 'blank_bead_map') && !has(row, 'bead_map'))).toBe(true);
    expect(r.beads.filter((b) => has(b, 'blank_bead_map')).map((b) => b.well)).toEqual([...NAMES.map(() => 'A2'), ...NAMES.map(() => 'A3')]);
    const layoutText = layoutToCsv(layoutOf(fs, s)!.rows.map((row) => (row.well === 'A1' ? { ...row, failed: true } : row)));
    const f = run({ ...s, layoutText });
    expect([...f.summary, ...f.blanks].some((row) => /bead_map/.test(row.flags))).toBe(false);
  });
});

describe('reference well marked failed (method 1.9)', () => {
  it('flag, note, hint, blocks the confirmation until accepted or the gates are re-created', async () => {
    const s = await load();
    expect(gatesConfirmed(fs, confirm(s))).toBe(true);
    const layoutText = layoutToCsv(layoutOf(fs, s)!.rows.map((r) => (r.well === 'A2' ? { ...r, failed: true } : r)));
    const f = { ...s, layoutText };
    expect(openIssues(mapIssues(fs, f)).map((i) => [i.well, i.flag])).toEqual([['plate', 'reference_failed']]);
    const r = run(f);
    expect(String(r.run.plate_flags).split(';')).toContain('reference_failed');
    expect(r.notes.join(' ')).toMatch(/reference well A2 of the gates is marked failed/);
    expect(gatesConfirmed(fs, confirm(f))).toBe(false);
    fs.setState(f);
    expect(renderToString(createElement(macsplex.Page, { fs, revision: 1 }))).toMatch(/Choose another reference well/);
    const a = accept(f, 'plate', 'reference_failed');
    expect(gatesConfirmed(fs, confirm(a))).toBe(true);
    expect(String(run(a).run.plate_flags)).toContain('reference_failed');
    expect(parseState(JSON.parse(JSON.stringify(a)))!.accepted).toEqual(a.accepted);
    const made = createGates(fs, f, idOf('A3'));
    expect('error' in made).toBe(false);
    expect(mapIssues(fs, fs.getState()!)).toEqual([]);
  });
});

describe('what is exported about the alignment and the limits (method 1.9)', () => {
  it('margin of the common shift after alignment; none for template gates', async () => {
    const s = await load(WELLS, { mode: 'auto' });
    expect(s.mapMargin).toMatch(/^[01]\.\d{3}/);
    expect(run(s).run.map_margin).toBe(s.mapMargin);
    expect(renderToString(createElement(macsplex.Page, { fs, revision: 1 }))).toContain('Margin of the common shift');
    expect((await load()).mapMargin).toBe('');
  });

  it('changed limits are listed with a plate flag and a note; values as before', async () => {
    const s = await load();
    const plain = run(s);
    expect([plain.run.limits_changed, plain.run.setting_replicateCv]).toEqual(['', 0.3]);
    expect(String(plain.run.plate_flags)).not.toContain('limits_changed');
    const r = run({ ...s, limits: { ...s.limits, replicateCv: 0.5, lowSingles: 100 } });
    expect(r.run.limits_changed).toBe('lowSingles 100 (default 10000); replicateCv 0.5 (default 0.3)');
    expect(String(r.run.plate_flags).split(';')).toContain('limits_changed');
    expect(r.notes.join(' ')).toMatch(/Limits differ from the defaults/);
    for (const k of Object.keys(DEFAULT_LIMITS)) expect(r.run).toHaveProperty(`setting_${k}`);
    expect(r.beads.map((b) => [b.events, b.median, b.normalized])).toEqual(plain.beads.map((b) => [b.events, b.median, b.normalized]));
  });

  it('states saved before 1.9 open', async () => {
    const { mapMargin: _m, ...old } = DEFAULT_STATE;
    expect(parseState(old)).toEqual(DEFAULT_STATE);
    const s = await load(WELLS, { mode: 'auto', few: 8 });
    const { mapMargin: _n, ...saved } = accept(s, 'CD63', 'reference_map');
    const back = parseState(JSON.parse(JSON.stringify(saved)))!;
    expect(back.mapMargin).toBe('');
    expect(gatesConfirmed(fs, confirm(back))).toBe(true);
    expect(run(back).run.map_margin).toBe('');
  });
});
