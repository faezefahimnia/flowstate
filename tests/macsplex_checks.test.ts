// MACSPlex plugin: fixes of method v1.6 (normalization, compensation, unconfirmed gates, second reporter, gate export).
// Synthetic data only.
import { engine } from '../src/core/engine';
import { writeFcs } from '../src/core/fcs';
import { emptyWorkspace } from '../src/core/model';
import { contextFor } from '../src/plugins/context';
import macsplex from '../src/plugins/macsplex';
import { analyse, createGates, DEFAULT_LIMITS, DEFAULT_STATE, gateCheck, gatePoints, gatesConfirmed, gateSignature, parseState, parseTemplateText, secondReporter, templateFromPopulations, type MacsplexState, type Template } from '../src/plugins/macsplex/compute';
import { loadFcsFiles, removeSamples, useStore } from '../src/state/store';

const CENTERS: Record<string, number> = { CD9: 1000, CD63: 2000, CD81: 3000, CD41b: 4000 };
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
const CH = [['FSC-A', ''], ['SSC-A', ''], ['FL1-A', 'B525-FITC-A'], ['FL2-A', 'Y585-PE-A'], ['FL3-A', 'R660-APC-A'], ['FL4-A', 'V450-PB-A'], ['FL4-H', 'V450-PB-H']];

type Well = { well: string; name: string; apc: Partial<Record<string, number>>; pb?: number; kw?: Record<string, string> };
/** apc: signal per bead; a bead left out has no events */
const file = ({ well, name, apc, pb = 0, kw }: Well) => {
  const ev = Object.entries(apc).flatMap(([b, v]) => Array.from({ length: 60 }, () => [150, 150, CENTERS[b], CENTERS[b], v!, pb, pb * 2]));
  const data = CH.map((_, c) => Float32Array.from(ev.map((e) => e[c])));
  const channels = CH.map(([n, label]) => ({ name: n, ...(label ? { label } : {}), range: 1e6 }));
  return new File([writeFcs({ channels, data, keywords: { $SMNO: well, TBNM: name, $DATE: '29-Oct-2026', $BTIM: '10:00:00', ...kw } }) as BlobPart], `01-Well-${well}.fcs`);
};
const all = (v: number, x: Partial<Record<string, number>> = {}) => ({ CD9: v, CD63: v, CD81: v, CD41b: v, ...x });

const st = () => useStore.getState();
const fs = contextFor(macsplex);
const load = async (wells: Well[]) => {
  for (const id of [...engine.samples.keys()]) engine.removeSample(id);
  st().replaceWorkspace(emptyWorkspace());
  await loadFcsFiles(wells.map(file));
  // v1.8: a well with fewer than 500 single beads needs a decision; these synthetic wells have 240
  const s0: MacsplexState = { ...DEFAULT_STATE, limits: { ...DEFAULT_LIMITS, minEvents: 0 }, template: TEMPLATE, mode: 'template', tubes: [], normalize: 'tspn' };
  fs.setState(s0);
  createGates(fs, s0, st().ws.samples[0].id);
  return fs.getState()!;
};
const run = (s: MacsplexState) => {
  const r = analyse(fs, s);
  if ('error' in r) throw new Error(r.error);
  const bead = (well: string, b: string) => r.beads.find((x) => x.well === well && x.bead === b)!;
  return { ...r, bead, flagsOf: (well: string) => r.wells.find((w) => w.well === well)!.flags.split(';') };
};

describe('MACSPlex normalization (D9, v1.6)', () => {
  it('no mean of two tetraspanins when the blank has no events of the third', async () => {
    const { CD81: _, ...noCd81 } = all(100);
    const s = await load([
      { well: 'A1', name: 'blank TSPN', apc: noCd81 },
      { well: 'A2', name: 'S1 TSPN', apc: { CD9: 1100, CD63: 2100, CD81: 3100, CD41b: 4100 } },
    ]);
    const r = run(s);
    expect(r.bead('A2', 'CD41b').model_A).toBe(4000);
    expect(r.bead('A2', 'CD81').model_A).toBeNaN();
    expect(r.bead('A2', 'CD41b').normalized).toBeNaN(); // was 4000 / mean(1000, 2000)
    expect(r.bead('A2', 'CD41b').flags.split(';')).toContain('norm_not_computed');
    // taken out on purpose: mean of the other two, and written down
    const two = run({ ...s, normalizers: ['CD9', 'CD63'] });
    expect(two.bead('A2', 'CD41b').normalized).toBeCloseTo(4000 / 1500, 12);
    expect(two.run.setting_normalization).toBe('CD9, CD63');
    expect(two.notes.join(' ')).toMatch(/CD9 and CD63 only/);
    // off: no values and no flag
    const off = run({ ...s, normalizers: [] });
    expect(off.bead('A2', 'CD41b').normalized).toBeNaN();
    expect(off.bead('A2', 'CD41b').flags.split(';')).not.toContain('norm_not_computed');
    expect(off.run.setting_normalization).toBe('off');
  });

  it('a normalization to a stain that is not the tetraspanin mix is flagged', async () => {
    const s = await load([
      { well: 'A1', name: 'blank TSPN', apc: all(100) },
      { well: 'A2', name: 'S1 TSPN', apc: all(1100) },
      { well: 'B1', name: 'blank CD143', apc: all(100) },
      { well: 'B2', name: 'S1 CD143', apc: all(300) },
    ]);
    const r = run(s);
    expect(r.bead('A2', 'CD41b').flags.split(';')).not.toContain('norm_not_tspn');
    expect(r.bead('B2', 'CD41b').flags.split(';')).toContain('norm_not_tspn');
  });
});

describe('MACSPlex compensation, confirmation, saved state', () => {
  it('compensated samples are reported, can be set to uncompensated, and end the confirmation', async () => {
    // FL1 spills 10% into FL3 according to the file's matrix
    const kw = { $SPILLOVER: '3,FL1-A,FL2-A,FL3-A,1,0,0.1,0,1,0,0,0,1' };
    const s1 = await load([
      { well: 'A1', name: 'blank TSPN', apc: all(500), kw },
      { well: 'A2', name: 'S1 TSPN', apc: all(1500), kw },
    ]);
    const r = run(s1);
    expect(r.bead('A2', 'CD9').median).toBeCloseTo(1400, 3); // 1500 - 0.1 * 1000
    expect(r.flagsOf('A2')).toContain('compensated');
    expect(r.notes.join(' ')).toMatch(/2 of 2 samples are compensated/);
    expect(r.run.compensation).toMatch(/A1: .*; A2: /);
    const s = { ...s1, confirmed: { signature: gateSignature(fs, s1), at: '2026-10-29' } };
    expect(String(run(s).run.plate_flags)).not.toContain('gates_not_confirmed');
    fs.removeCompensation(fs.samples().map((x) => x.id));
    const u = run(s);
    expect(u.bead('A2', 'CD9').median).toBe(1500);
    expect(u.run.compensation).toBe('none');
    expect(u.flagsOf('A2')).not.toContain('compensated');
    expect(String(u.run.plate_flags)).toContain('gates_not_confirmed'); // the gates now hold other values
  });

  it('new settings survive saving; files of older versions get the defaults', () => {
    const p = parseState({ ...DEFAULT_STATE, normalizers: ['CD63', 'CD9', 'x'], reporter2: '', donorLabels: 'HC' })!;
    expect([p.normalizers, p.reporter2, p.donorLabels]).toEqual([['CD9', 'CD63'], '', 'HC']);
    const { normalizers: _n, reporter2: _r, donorLabels: _d, ...old } = DEFAULT_STATE;
    expect(parseState(old)).toEqual(DEFAULT_STATE);
  });
});

describe('MACSPlex second reporter and gate export', () => {
  it('the violet channel is found from "AF405" in the names, and gets its own blank subtraction', async () => {
    const s = await load([
      { well: 'A1', name: 'blank TSPN APC + Apotracker AF405', apc: all(100), pb: 50 },
      { well: 'A2', name: 'S1 TSPN APC + Apotracker AF405', apc: all(1100), pb: 350 },
      { well: 'B1', name: 'blank Apotracker APC', apc: all(100), pb: 5 },
      { well: 'B2', name: 'S1 Apotracker APC', apc: all(400), pb: 6 },
    ]);
    expect(secondReporter(fs, s)).toBe('V450-PB-A'); // same pulse parameter as R660-APC-A
    expect(secondReporter(fs, { ...s, reporter2: '' })).toBe('');
    expect(secondReporter(fs, { ...s, reporter2: 'V450-PB-H' })).toBe('V450-PB-H');
    expect(secondReporter(fs, { ...s, reporter2: s.reporter })).toBe('');
    const v = run({ ...s, reporter: 'V450-PB-A' });
    expect(v.bead('A2', 'CD9').model_A).toBe(300);
    expect(v.run.setting_reporter).toBe('V450-PB-A');
    // wells without the violet dye are marked in the violet table, not in the APC table
    expect(v.flagsOf('B2')).toContain('other_dye');
    expect(v.flagsOf('A2')).not.toContain('other_dye');
    expect(run(s).flagsOf('B2')).not.toContain('other_dye');
  });

  it('other_dye: not for a co-staining of which something can be read in this detector', async () => {
    const names = ['S1 TSPN + Apo 405', 'S1 CD143+ Apotra 405', 'S1 Apo+Dura 405', 'S1 Apo 405', 'S1 TSPN 405', 'S1 TSPN 405 + CD143 APC', 'S1 SA 405', 'S1 APO647 Dura', 'S1 TSPN + Apo 647', 'S1 TSPN'];
    const s = await load(names.map((name, i) => ({ well: `A${i + 1}`, name, apc: all(1100), pb: 50 })));
    const flagged = (v: ReturnType<typeof run>) => names.filter((_, i) => v.flagsOf(`A${i + 1}`).includes('other_dye'));
    const apc = run(s);
    expect(flagged(apc)).toEqual(['S1 Apo 405', 'S1 TSPN 405', 'S1 SA 405']);
    // the dye of Apo is not in the name: no flag, a note
    expect(apc.notes.filter((n) => n.startsWith('No other_dye'))).toEqual([expect.stringContaining('No other_dye in A3: the dye of Apotracker is not in the name')]);
    // violet: a name without a dye is not flagged (as before); Dura's dye is unsaid beside Apo 647
    const violet = run({ ...s, reporter: 'V450-PB-A' });
    expect(flagged(violet)).toEqual(['S1 TSPN + Apo 647']);
    expect(violet.notes.join(' ')).toContain('No other_dye in A8: the dye of Duramycin is not in the name');
  });

  it('gate vertices, also of single wells', async () => {
    const s = await load([
      { well: 'A1', name: 'blank TSPN', apc: all(100) },
      { well: 'A2', name: 'S1 TSPN', apc: all(1100) },
    ]);
    const rows = gatePoints(fs, s);
    expect(rows.length).toBe(1 + 4 * 5);
    expect(rows[1]).toEqual(['Single beads', 'all', 'FSC-A', 'SSC-A', 1, 100, 100]);
    expect(rows.filter((r) => r[0] === 'CD9').map((r) => r.slice(5))).toEqual([[900, 900], [1100, 900], [1100, 1100], [900, 1100]]);
  });
});

describe('MACSPlex gates: findings of the review (v1.6)', () => {
  const two: Well[] = [
    { well: 'A1', name: 'blank TSPN', apc: all(100) },
    { well: 'A2', name: 'S1 TSPN', apc: all(1100) },
  ];
  const confirm = (s: MacsplexState) => ({ ...s, confirmed: { at: '2026-10-29', signature: gateSignature(fs, s) } });
  const plate = (s: MacsplexState) => String(run(s).run.plate_flags).split(';');

  it('a template opened later changes nothing until the gates are made again, and ends the confirmation', async () => {
    const s = confirm(await load(two));
    expect(gatesConfirmed(fs, s)).toBe(true);
    // the same gates from another file: still valid
    expect(gatesConfirmed(fs, { ...s, template: { source: 'copy', gates: structuredClone(TEMPLATE.gates) } })).toBe(true);
    const next = { ...s, template: { source: 'new.xit', gates: TEMPLATE.gates.filter((g) => g.name !== 'CD81') } };
    const r = run(next);
    expect(r.bead('A2', 'CD41b').normalized).toBe(run(s).bead('A2', 'CD41b').normalized); // CD81 still counts
    expect(r.run.gates_confirmed).toBe('');
    expect(String(r.run.gate_source)).toMatch(/template: synthetic$/);
    expect(plate(next)).toContain('gates_outdated');
  });

  it('another plate ends the confirmation, and an edited layout and the reference of the old plate are reported', async () => {
    const s = { ...confirm(await load(two)), layoutText: 'well,role\nA1,blank\nA2,sample', layoutFor: fs.samples().map((x) => x.id) };
    expect(plate(s)).not.toContain('layout_other_samples');
    removeSamples(fs.samples().map((x) => x.id));
    await loadFcsFiles(two.map((w) => file({ ...w, name: `new ${w.name}` })));
    expect(gatesConfirmed(fs, s)).toBe(false);
    expect(plate(s)).toEqual(expect.arrayContaining(['layout_other_samples', 'reference_missing', 'gates_not_confirmed']));
  });

  it('an edited single-bead gate is reported', async () => {
    const s = await load(two);
    expect(gateCheck(fs, s)[0]).toMatchObject({ bead: 'Single beads', events: 240, template_events: 240, flags: '' });
    expect(plate(s)).not.toContain('gate_corrected');
    fs.setGate(s.singles!, { type: 'rect', x: 'FSC-A', y: 'SSC-A', xmin: 0, xmax: 160, ymin: 100, ymax: 200 });
    expect(gateCheck(fs, s)[0].flags).toBe('gate_corrected');
    expect(run(s).run.gates_corrected).toBe('Single beads');
  });

  it('gates_template follows how the gates were made, not the setting', async () => {
    const s = await load(two); // made in validation mode
    expect(plate({ ...s, mode: 'auto' })).toContain('gates_template');
    expect(plate({ ...s, mode: 'template', gateSource: 'template aligned to the beads of the reference well' })).not.toContain('gates_template');
  });

  it('templates: gates on log axes, nested or doubled ones are refused; open edges are closed', async () => {
    const s = await load(two);
    const g = { type: 'polygon' as const, x: 'FL1-A', y: 'FL2-A', points: [[900, 900], [1100, 900], [1100, 1100]] as [number, number][] };
    const lin = { type: 'linear' as const, min: 0, max: 1e6 };
    const top = fs.addGate({ name: 'open', gate: { type: 'rect', x: 'FSC-A', y: 'SSC-A', xmin: 100, xmax: Infinity, ymin: 100, ymax: 200 } });
    fs.addGate({ name: 'CD9', parent: top, gate: { ...g, scales: { x: lin, y: lin }, strict: true } });
    const t = templateFromPopulations(fs, top);
    if ('error' in t) throw new Error(t.error);
    expect(t.gates[0].points[1]).toEqual([1e9, 100]);
    expect(parseState(JSON.parse(JSON.stringify({ ...s, template: t })))!.template).toEqual(t); // survives saving
    fs.addGate({ name: 'CD63', parent: top, gate: g }); // the workspace's own (not linear) scales
    expect(templateFromPopulations(fs, top)).toMatchObject({ error: expect.stringMatching(/log or biexponential.*CD63/) });
    const nested = fs.addGate({ name: 'nested', parent: top, gate: { type: 'rect', x: 'FSC-A', y: 'SSC-A', xmin: 100, xmax: 200, ymin: 100, ymax: 200 } });
    expect(templateFromPopulations(fs, nested)).toMatchObject({ error: expect.stringMatching(/under another gate/) });
    expect(parseTemplateText(JSON.stringify({ gates: [...TEMPLATE.gates, TEMPLATE.gates[1]] }))).toMatchObject({ error: expect.stringMatching(/several bead gates are named CD9/) });
  });

  it('template statistics follow the compensation of the sample', async () => {
    const kw = { $SPILLOVER: '3,FL1-A,FL2-A,FL3-A,1,0,0.1,0,1,0,0,0,1' };
    const s = await load(two.map((w) => ({ ...w, kw })));
    const cd9 = () => gateCheck(fs, s).find((x) => x.bead === 'CD9')!;
    expect(cd9()).toMatchObject({ template_median: 0, median: 0 }); // 100 - 0.1 * 1000
    fs.removeCompensation(fs.samples().map((x) => x.id));
    expect(cd9()).toMatchObject({ template_median: 100, median: 100, flags: '' });
  });
});
