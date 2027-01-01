// MACSPlex plugin, method 1.8: the bead map as a whole (alignment, per-well check, review and decisions) and the
// checks that go with it. Synthetic data only.
import { createElement } from 'react';
import { vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { engine } from '../src/core/engine';
import { writeFcs } from '../src/core/fcs';
import { emptyWorkspace } from '../src/core/model';
import { contextFor } from '../src/plugins/context';
import macsplex from '../src/plugins/macsplex';
import { alignMap, wellMapCheck, type BeadPolygon } from '../src/plugins/macsplex/beadmap';
import { BEAD_CODES } from '../src/plugins/macsplex/beads';
import {
  acceptIssue,
  analyse,
  createGates,
  DEFAULT_LIMITS,
  DEFAULT_STATE,
  gatesConfirmed,
  gateSignature,
  mapIssues,
  mapReview,
  openIssues,
  parseState,
  templateMapProblem,
  WELL_COLS,
  type MacsplexState,
  type Template,
} from '../src/plugins/macsplex/compute';
import { loadFcsFiles, useStore } from '../src/state/store';

const HALF = 0.07;
const NAMES = ['CD9', 'CD63', 'CD81', 'CD41b'];
/** log10 position by the datasheet code: tens = FITC level, units = PE level */
const centre = (name: string): [number, number] => [3 + 0.3 * (Math.floor(BEAD_CODES[name] / 10) - 5), 3 + 0.3 * ((BEAD_CODES[name] % 10) - 3)];
const square = (c: [number, number], h = HALF): [number, number][] =>
  [
    [-h, -h],
    [h, -h],
    [h, h],
    [-h, h],
  ].map(([a, b]) => [10 ** (c[0] + a), 10 ** (c[1] + b)] as [number, number]);
const template = (names: Record<string, string> = {}): Template => ({
  source: 'synthetic',
  gates: [
    { name: 'Single beads', parent: null, x: 'FSC-A', y: 'SSC-A', kind: 'rect', points: [[100, 100], [200, 100], [200, 200], [100, 200]] },
    ...NAMES.map((b) => ({ name: names[b] ?? b, parent: 'Single beads', x: 'B525-FITC-A', y: 'Y585-PE-A', kind: 'polygon' as const, points: square(centre(b)) })),
  ],
});
const CH = [['FSC-A', ''], ['SSC-A', ''], ['FL1-A', 'B525-FITC-A'], ['FL2-A', 'Y585-PE-A'], ['FL3-A', 'R660-APC-A']];

interface Well {
  well: string;
  name: string;
  /** reporter value per bead */
  apc?: number;
  /** events per bead (single beads); 150 gives 600 per well */
  n?: number;
  /** all beads moved (decades) */
  shift?: number;
  /** single beads that lie in no gate at any shift */
  elsewhere?: number;
  /** bead events outside the single-bead gate, per bead */
  outside?: number;
}
const file = ({ well, name, apc = 100, n = 150, shift = 0, elsewhere = 0, outside = 0 }: Well) => {
  const rows: number[][] = [];
  for (const b of NAMES) {
    const [x, y] = centre(b);
    for (let i = 0; i < n + outside; i++) {
      // a spread of +-0.03 decades, inside the gate
      const j = 0.01 * ((i % 7) - 3);
      const k = 0.01 * (((i * 3) % 7) - 3);
      rows.push([i < n ? 150 : 500, 150, 10 ** (x + shift + j), 10 ** (y + shift + k), apc]);
    }
  }
  for (let i = 0; i < elsewhere; i++) rows.push([150, 150, 10, 10, 1]);
  const data = CH.map((_, c) => Float32Array.from(rows.map((r) => r[c])));
  const channels = CH.map(([c, label]) => ({ name: c, ...(label ? { label } : {}), range: 1e6 }));
  return new File([writeFcs({ channels, data, keywords: { $SMNO: well, TBNM: name } }) as BlobPart], `01-Well-${well}.fcs`);
};

const st = () => useStore.getState();
const fs = contextFor(macsplex);
const idOf = (well: string) => fs.samples().find((s) => s.keywords['$SMNO'] === well)!.id;
const get = () => fs.getState()!;
const load = async (wells: Well[], o: { ref?: string; mode?: 'auto' | 'template'; tpl?: Template } = {}) => {
  for (const id of [...engine.samples.keys()]) engine.removeSample(id);
  st().replaceWorkspace(emptyWorkspace());
  await loadFcsFiles(wells.map(file));
  const s0: MacsplexState = { ...DEFAULT_STATE, template: o.tpl ?? template(), mode: o.mode ?? 'template', tubes: [] };
  fs.setState(s0);
  const made = createGates(fs, s0, idOf(o.ref ?? wells[1].well));
  if ('error' in made) throw new Error(made.error);
  return { made, s: get() };
};
const run = (s: MacsplexState) => {
  const r = analyse(fs, s);
  if ('error' in r) throw new Error(r.error);
  const bead = (well: string, b: string) => r.beads.find((x) => x.well === well && x.bead === b)!;
  const row = (well: string) => r.wells.find((w) => w.well === well)!;
  const flagsOf = (well: string) => row(well).flags.split(';');
  return { ...r, bead, row, flagsOf, plate: String(r.run.plate_flags).split(';') };
};
const confirm = (s: MacsplexState): MacsplexState => ({ ...s, confirmed: { at: '2026-01-01 10:00', signature: gateSignature(fs, s) } });
const accept = (s: MacsplexState, well: string, flag: Parameters<typeof acceptIssue>[3], reason: string): MacsplexState => {
  const r = acceptIssue(fs, s, well, flag, reason);
  if ('error' in r) throw new Error(r.error);
  return { ...s, ...r };
};
const blank: Well = { well: 'A1', name: 'blank TSPN', apc: 100 };
const sample: Well = { well: 'A2', name: 'S1 TSPN', apc: 1100 };

describe('bead map functions (method 1.8)', () => {
  const polys: BeadPolygon[] = NAMES.map((n) => ({ name: n, points: square(centre(n)) }));

  it('a well whose gates hold too little does not fit even without a better shift', () => {
    const x: number[] = [];
    const y: number[] = [];
    for (let i = 0; i < 1000; i++) {
      const c = i < 200 ? centre(NAMES[i % 4]) : ([1, 1] as const);
      x.push(10 ** c[0]);
      y.push(10 ** c[1]);
    }
    const r = wellMapCheck(polys, Float32Array.from(x), Float32Array.from(y));
    expect(r).toMatchObject({ assessable: true, fits: false });
    expect(r.captured).toBeCloseTo(0.2, 12);
    expect(r.reason).toMatch(/only 20.0 % .*no common shift/);
    expect(wellMapCheck(polys, Float32Array.from(x), Float32Array.from(y), { ...DEFAULT_LIMITS, minCaptured: 0.1 }).fits).toBe(true);
  });

  it('two gates that move onto one population are noted', () => {
    // two gates 0.2 decades apart; the events of each lie at its inner edge, so both move towards the other
    const two: BeadPolygon[] = [
      { name: 'CD9', points: square([3, 3], 0.057) },
      { name: 'CD63', points: square([3, 3.2], 0.057) },
    ];
    const x = Float32Array.from({ length: 600 }, () => 1000);
    const y = Float32Array.from({ length: 600 }, (_, i) => 10 ** (i % 2 ? 3.0525 : 3.1475));
    const a = alignMap(two, x, y);
    expect(a.close).toEqual([['CD9', 'CD63']]);
  });
});

describe('alignment of the map in createGates', () => {
  it('moves the whole map and reports the shift; mode template keeps the template points', async () => {
    const wells: Well[] = [{ ...blank, shift: -0.16 }, { ...sample, shift: -0.16 }];
    const a = await load(wells, { mode: 'auto' });
    expect(a.made).toMatchObject({ notes: expect.arrayContaining([expect.stringMatching(/Common shift of all bead gates: FITC -0\.1/)]) });
    expect('warning' in a.made).toBe(false);
    expect(a.s.referenceMap).toBe('');
    expect(a.s.alignNotes).toEqual([]);
    const noted = { ...a.s, alignNotes: ['CD9 and CD63: example'] };
    expect(run(noted).run.align_notes).toBe('CD9 and CD63: example');
    expect(parseState(JSON.parse(JSON.stringify(noted)))!.alignNotes).toEqual(noted.alignNotes);
    expect(fs.count(idOf('A2'), a.s.beads.CD9)).toBe(150);
    expect(run(a.s).run.map_shift).toMatch(/^FITC -0\.1/);
    const t = await load(wells);
    const g = fs.populations().find((p) => p.id === t.s.beads.CD9)!.gate;
    expect(g.type === 'polygon' && g.points).toEqual(template().gates[1].points);
    expect([t.s.mapShift, t.s.referenceMap]).toEqual(['', '']);
  });

  it('a doubtful alignment warns, flags reference_map and needs a reason', async () => {
    const { made, s } = await load([blank, { ...sample, elsewhere: 2000 }], { mode: 'auto' });
    expect('warning' in made && made.warning).toMatch(/hold only 23\.1% of the single beads of the reference well/);
    const r = run(s);
    expect(r.plate).toContain('reference_map');
    expect(gatesConfirmed(fs, confirm(s))).toBe(false);
    const ok = accept(accept(s, 'plate', 'reference_map', 'many swarm events'), 'A2', 'bead_map', 'seen');
    expect(gatesConfirmed(fs, confirm(ok))).toBe(true);
    expect(run(ok).plate).toContain('reference_map'); // the flag stays
  });

  it('names against the datasheet order: template_map, which blocks until accepted', async () => {
    const swapped = template({ CD9: 'CD63', CD63: 'CD9' });
    expect(templateMapProblem(swapped)).toMatch(/datasheet order: CD9 should be below CD63 in PE/);
    expect(templateMapProblem(template())).toBe('');
    const { s } = await load([blank, sample], { tpl: swapped });
    expect(run(s).plate).toContain('template_map');
    expect(gatesConfirmed(fs, confirm(s))).toBe(false);
    expect(gatesConfirmed(fs, confirm(accept(s, 'plate', 'template_map', 'checked on the bench')))).toBe(true);
  });
});

describe('per-well check, review and decisions', () => {
  const wells: Well[] = [blank, sample, { well: 'A3', name: 'S2 TSPN', apc: 1100, shift: -0.16 }, { well: 'A4', name: 'S3 TSPN', apc: 1100, n: 100 }];

  it('flags, columns, order of the review list, and no confirmation', async () => {
    const { s } = await load(wells);
    const r = run(s);
    expect(r.flagsOf('A2')).not.toContain('bead_map');
    expect(r.flagsOf('A3')).toContain('bead_map');
    expect(r.flagsOf('A4')).toContain('bead_map_na');
    expect(r.row('A2').captured).toBe(1);
    expect(r.row('A3').captured).toBeLessThan(0.3);
    expect(r.row('A3').map_dx).toBeCloseTo(-0.16, 1);
    expect(WELL_COLS.slice(-3)).toEqual(['captured', 'map_dx', 'map_dy']);
    expect(mapIssues(fs, s).map((i) => [i.well, i.flag])).toEqual([['A3', 'bead_map'], ['A4', 'bead_map_na']]);
    expect(gatesConfirmed(fs, confirm(s))).toBe(false);
    expect(run(confirm(s)).plate).toContain('gates_not_confirmed');
    expect(r.notes.join(' ')).toMatch(/cannot be confirmed yet \(bead_map: A3; bead_map_na: A4\)/);
  });

  it('a reason is required; accepted wells are exported; a gate change removes the decision', async () => {
    let { s } = await load(wells);
    expect(acceptIssue(fs, s, 'A3', 'bead_map', '  ')).toEqual({ error: 'Type a reason first.' });
    expect(acceptIssue(fs, s, 'A2', 'bead_map', 'x')).toMatchObject({ error: expect.any(String) });
    s = accept(s, 'A3', 'bead_map', ' other position set ');
    s = accept(s, 'A4', 'bead_map_na', 'few beads, looked at');
    expect(s.accepted[0]).toMatchObject({ well: 'A3', flag: 'bead_map', reason: 'other position set', at: expect.stringMatching(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/) });
    expect(gatesConfirmed(fs, confirm(s))).toBe(true);
    const r = run(confirm(s));
    expect(r.plate).not.toContain('gates_not_confirmed');
    expect(r.flagsOf('A3')).toContain('bead_map');
    expect(r.run.accepted).toMatch(/A3 bead_map: other position set \(.*\) \| A4 bead_map_na: few beads/);
    // saved and read again
    expect(parseState(JSON.parse(JSON.stringify(s)))!.accepted).toEqual(s.accepted);
    const g = fs.populations().find((p) => p.id === s.beads.CD9)!.gate;
    if (g.type !== 'polygon') throw new Error('polygon expected');
    fs.setGate(s.beads.CD9, { ...g, points: g.points.map(([x, y]) => [x * 1.001, y] as [number, number]) });
    expect(openIssues(mapIssues(fs, s)).map((i) => i.well)).toEqual(['A3', 'A4']);
    expect(gatesConfirmed(fs, confirm(s))).toBe(false); // confirming again does not bring the decisions back
    expect(run(s).run.accepted).toBe('');
  });

  it('a well marked failed needs no decision', async () => {
    const { s } = await load(wells);
    const layoutText = 'well,role,blank_group,failed\nA1,blank,b,\nA2,sample,b,\nA3,sample,b,yes\nA4,sample,b,yes';
    const f = { ...s, layoutText };
    expect(openIssues(mapIssues(fs, f))).toEqual([]);
    expect(gatesConfirmed(fs, confirm(f))).toBe(true);
    expect(run(f).flagsOf('A3')).toContain('bead_map');
  });

  it('flags and limits change no value; events are read once per well', async () => {
    const { s } = await load(wells);
    const values = (x: MacsplexState) => run(x).beads.map((b) => [b.events, b.median, b.model_A, b.normalized, b.outside_singles]);
    const loose = { ...s, limits: { ...s.limits, minEvents: 0, minCaptured: 0, mapOffset: 1 } };
    expect(values(loose)).toEqual(values(s));
    expect(openIssues(mapIssues(fs, loose))).toEqual([]);
    mapReview(fs, s);
    const spy = vi.spyOn(fs, 'events');
    mapReview(fs, s);
    mapIssues(fs, s);
    gatesConfirmed(fs, confirm(s));
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("a well's own gates are used for its check", async () => {
    const { s } = await load(wells);
    const g = fs.gateFor(s.beads.CD9, idOf('A3'))!;
    if (g.type !== 'polygon') throw new Error('polygon expected');
    st().update((d) => {
      for (const b of NAMES) {
        const p = d.populations.find((q) => q.id === s.beads[b])!;
        p.overrides = { [idOf('A3')]: { ...g, points: square([centre(b)[0] - 0.16, centre(b)[1] - 0.16]) } };
      }
    });
    expect(run(s).flagsOf('A3')).not.toContain('bead_map');
  });

  it('a gate dragged by hand onto another one raises reference_map until it is moved back', async () => {
    const { s } = await load([blank, sample]);
    const g = fs.populations().find((p) => p.id === s.beads.CD63)!.gate;
    if (g.type !== 'polygon') throw new Error('polygon expected');
    expect(openIssues(mapIssues(fs, s))).toEqual([]);
    // CD9 and CD63 are 0.9 decades apart in the template; 0.3 is less than half
    fs.setGate(s.beads.CD63, { ...g, points: square([centre('CD9')[0], centre('CD9')[1] + 0.3]) });
    const open = openIssues(mapIssues(fs, s)).find((i) => i.flag === 'reference_map');
    expect(open?.reason).toMatch(/CD9 and CD63: centres closer than half/);
    expect(run(s).plate).toContain('reference_map');
    expect(gatesConfirmed(fs, confirm(s))).toBe(false);
    fs.setGate(s.beads.CD63, g);
    expect(mapIssues(fs, s).some((i) => i.flag === 'reference_map')).toBe(false);
  });

  it('the page shows the review list', async () => {
    await load(wells);
    const html = renderToString(createElement(macsplex.Page, { fs, revision: 1 }));
    expect(html).toContain('Reason for A3 bead_map');
    expect(html).toContain('need a decision');
  });

  it('states saved before 1.8 get the defaults', () => {
    const { mapShift: _a, referenceMap: _b, accepted: _c, alignNotes: _h, referenceBeads: _i, ...old } = DEFAULT_STATE;
    const { mapOffset: _d, mapGain: _e, minEvents: _f, minCaptured: _g, ...limits } = DEFAULT_LIMITS;
    expect(parseState({ ...old, limits })).toEqual(DEFAULT_STATE);
    expect(DEFAULT_LIMITS).toMatchObject({ mapOffset: 0.1, mapGain: 1.3, minEvents: 500, minCaptured: 0.3, lowAssignment: 0.5 });
  });
});

describe('outside_singles against the blank (method 1.8)', () => {
  // 100 bead events inside the single gate per bead; `outside` more outside it
  const w = (well: string, name: string, outside: number): Well => ({ well, name, n: 100, outside });
  const flagged = (r: ReturnType<typeof run>, well: string) => r.bead(well, 'CD9').flags.split(';').includes('outside_singles');

  it('a sample is flagged when it exceeds its blank group by more than the limit; blanks never', async () => {
    // blank 100/200 = 50 %; samples 150/250 = 60 % and 300/400 = 75 %
    const { s } = await load([w('A1', 'blank TSPN', 100), w('A2', 'S1 TSPN', 150), w('A3', 'S2 TSPN', 300)]);
    const r = run(s);
    expect(r.bead('A1', 'CD9').outside_singles).toBe(0.5);
    expect([flagged(r, 'A1'), flagged(r, 'A2'), flagged(r, 'A3')]).toEqual([false, false, true]);
    expect(r.bead('A3', 'CD9').outside_singles).toBe(0.75);
  });

  it('without a usable blank the plain share counts', async () => {
    const { s } = await load([w('A1', 'S0 TSPN', 100), w('A2', 'S1 TSPN', 10)]);
    const r = run({ ...s, layoutText: 'well,role\nA1,sample\nA2,sample' });
    expect([flagged(r, 'A1'), flagged(r, 'A2')]).toEqual([true, false]);
  });
});

describe('tspn_check needs enough events (method 1.8)', () => {
  it('not made when a tetraspanin, or every marker, has fewer than veryLowEvents', async () => {
    const { s } = await load([blank, sample]);
    const limit = (veryLowEvents: number) => ({ ...s, limits: { ...s.limits, veryLowEvents, tspnRatio: 1.01 } });
    // CD41b equals the tetraspanins here, so a ratio above 1 makes the flag depend on the event count only
    expect(run(limit(150)).flagsOf('A2')).toContain('tspn_check');
    expect(run(limit(151)).flagsOf('A2')).not.toContain('tspn_check');
  });
});

describe('beads to look at in the reference well (reference_map, method 1.8)', () => {
  /** events as a cluster: centre (log10), number, half width */
  type Cluster = [number, number, number, number];
  /** a plate of two equal wells made of clusters, gated by alignment on the sample */
  const plate = async (beads: [string, [number, number], number][], clusters: Cluster[]) => {
    for (const id of [...engine.samples.keys()]) engine.removeSample(id);
    st().replaceWorkspace(emptyWorkspace());
    const rows: number[][] = [];
    for (const [u, v, n, w] of clusters)
      for (let i = 0; i < n; i++) rows.push([150, 150, 10 ** (u + w * (((i * 7) % 11) / 5 - 1)), 10 ** (v + w * (((i * 3) % 13) / 6 - 1)), 100]);
    const data = CH.map((_, c) => Float32Array.from(rows.map((r) => r[c])));
    const channels = CH.map(([c, label]) => ({ name: c, ...(label ? { label } : {}), range: 1e6 }));
    await loadFcsFiles(
      [
        ['A1', 'blank TSPN'],
        ['A2', 'S1 TSPN'],
      ].map(([well, name]) => new File([writeFcs({ channels, data, keywords: { $SMNO: well, TBNM: name } }) as BlobPart], `01-Well-${well}.fcs`)),
    );
    const tpl: Template = {
      source: 'synthetic',
      gates: [
        template().gates[0],
        ...beads.map(([name, c, h]) => ({ name, parent: 'Single beads', x: 'B525-FITC-A', y: 'Y585-PE-A', kind: 'polygon' as const, points: square(c, h) })),
      ],
    };
    const s0: MacsplexState = { ...DEFAULT_STATE, template: tpl, mode: 'auto', tubes: [] };
    fs.setState(s0);
    const made = createGates(fs, s0, idOf('A2'));
    if ('error' in made) throw new Error(made.error);
    return { made, s: get() };
  };
  const named = (s: MacsplexState) => openIssues(mapIssues(fs, s)).filter((i) => i.flag === 'reference_map');
  const move = (s: MacsplexState, bead: string, du: number) => {
    const g = fs.populations().find((p) => p.id === s.beads[bead])!.gate;
    if (g.type !== 'polygon') throw new Error('polygon expected');
    fs.setGate(s.beads[bead], { ...g, points: g.points.map(([x, y]) => [x * 10 ** du, y] as [number, number]) });
    return g;
  };

  it('events in two bead gates: both beads are named with the number, and each needs a decision', async () => {
    const { s } = await plate(
      [['CD9', [3, 3], 0.07], ['CD63', [3, 3.9], 0.07], ['CD81', [3.4, 3], 0.2]],
      [[3, 3, 200, 0.03], [3, 3.9, 200, 0.03], [3.4, 3, 200, 0.03]],
    );
    expect(named(s)).toEqual([]);
    const g = move(s, 'CD81', -0.185); // its gate now reaches into the CD9 population; the centres stay more than half apart
    const open = named(s);
    expect(open.map((i) => i.well).sort()).toEqual(['CD81', 'CD9']);
    expect(open.find((i) => i.well === 'CD9')!.reason).toMatch(/^shares \d+ event\(s\) of the reference well with CD81$/);
    expect(gatesConfirmed(fs, confirm(s))).toBe(false);
    expect(run(s).plate).toContain('reference_map');
    const one = accept(s, 'CD9', 'reference_map', 'seen');
    expect(gatesConfirmed(fs, confirm(one))).toBe(false);
    const both = accept(one, 'CD81', 'reference_map', 'seen');
    expect(gatesConfirmed(fs, confirm(both))).toBe(true);
    expect(run(both).run.accepted).toMatch(/CD9 reference_map: seen/);
    expect(run(both).run.reference_map).toMatch(/CD81: shares \d+ event/);
    fs.setGate(s.beads.CD81, g);
    expect(named(s)).toEqual([]);
  });

  it('a bead with fewer than veryLowEvents events keeps the common shift until it is corrected or accepted', async () => {
    const { made, s } = await plate(
      [['CD9', [3, 3], 0.07], ['CD63', [3, 3.9], 0.07]],
      [[3, 3, 600, 0.03], [3.04, 3.9, 8, 0.01]],
    );
    expect('warning' in made && made.warning).toMatch(/look at CD63/);
    expect(named(s)).toMatchObject([{ well: 'CD63', reason: '8 events of its own in the reference well, common shift kept' }]);
    const g = fs.populations().find((p) => p.id === s.beads.CD63)!.gate;
    expect(g.type === 'polygon' && Math.log10(g.points[0][1])).toBeCloseTo(3.83, 1);
    expect(gatesConfirmed(fs, confirm(s))).toBe(false);
    expect(gatesConfirmed(fs, confirm(accept(s, 'CD63', 'reference_map', 'depleted in plasma')))).toBe(true);
    expect(parseState(JSON.parse(JSON.stringify(s)))!.referenceBeads).toEqual(s.referenceBeads);
    move(s, 'CD63', 0.02); // corrected by hand: the warning stays (v1.9)
    expect(named(s)).toMatchObject([{ well: 'CD63', reason: '8 events of its own in the reference well, common shift kept; gate corrected by hand since, check it' }]);
  });

  it('a guarded bead is named', async () => {
    // CD14 moves away from CD8's side; events 0.17 from CD3 then draw CD3 more than half the way
    const { s } = await plate(
      [['CD3', [2, 2], 0.25], ['CD8', [2.3, 2], 0.07], ['CD14', [3.8, 3.8], 0.07]],
      [[2.17, 2, 100, 0.005], [2.365, 2, 400, 0.004], [3.8, 3.8, 5000, 0.07]],
    );
    expect(named(s).find((i) => i.well === 'CD3')?.reason).toMatch(/its own move went too far/);
  });
});
