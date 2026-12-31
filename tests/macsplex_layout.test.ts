// MACSPlex plugin: the plate layout read from the tube names of the .xit and the FCS files (method v1.4).
// Synthetic names and data only.
import { engine } from '../src/core/engine';
import { writeFcs } from '../src/core/fcs';
import { emptyWorkspace } from '../src/core/model';
import { contextFor } from '../src/plugins/context';
import macsplex from '../src/plugins/macsplex';
import { analyse, createGates, DEFAULT_STATE, layoutOf, layoutToCsv, pairBlanks, parseLayout, type LayoutRow, type MacsplexState, type Template } from '../src/plugins/macsplex/compute';
import { layoutFromNames, readWellName, withoutWell } from '../src/plugins/macsplex/names';
import { loadFcsFiles, useStore } from '../src/state/store';

const layout = (names: Record<string, string>) =>
  layoutFromNames(
    Object.entries(names).map(([well, n]) => ({ well, names: [n] })),
    120,
    pairBlanks,
  );
const blankOf = (rows: LayoutRow[]) => Object.fromEntries(rows.map((r) => [r.well, r.blank_group]));

describe('MACSPlex well names', () => {
  it('removes the well, and only the well', () => {
    expect(withoutWell('01-Well-A1', 'A1')).toBe('');
    expect(withoutWell('TSPN_S1_A01.fcs', 'A1')).toBe('TSPN_S1');
    expect(withoutWell('A1 TSPN S1', 'A1')).toBe('TSPN S1');
    expect(withoutWell('donor A1 TSPN-A1', 'A1')).toBe('donor A1 TSPN'); // the last one is the well
    expect(withoutWell('CD8 S1-D8', 'D8')).toBe('CD8 S1');
  });

  it.each([
    ['Blank TSPN', 'blank', ['TSPN'], []],
    ['beads only_CD9/CD63/CD81 APC', 'blank', ['TSPN'], ['APC']],
    ['MACSPlex buffer + CD143-APC', 'blank', ['CD143'], ['APC']],
    ['no EV Apotracker AF405', 'blank', ['Apotracker'], ['AF405']],
    ['S1_TSPN+Apo', 'sample', ['Apotracker', 'TSPN'], []],
    ['S1 CD143APC ApotrackerAlexa Fluor 405', 'sample', ['Apotracker', 'CD143'], ['AF405', 'APC']],
    ['S1 tetraspanins Alexa F405', 'sample', ['TSPN'], ['AF405']],
    ['S1 unstained', 'unstained', [], []],
    ['Setup beads', 'empty', [], []],
    ['ApoB CD1430 place', 'sample', [], []], // not Apotracker, not CD143, not ACE
  ] as const)('%s', (name, role, reagents, dyes) => {
    expect(readWellName([name], 'A1')).toMatchObject({ role, reagents, dyes });
  });

  it('a default tube name says nothing: the next name is used', () => {
    expect(readWellName(['01-Well-A1', 'S1 TSPN-A1.fcs'], 'A1')).toMatchObject({ text: 'S1 TSPN', reagents: ['TSPN'] });
  });
});

describe('MACSPlex layout from names', () => {
  const STAIN = { A: 'TSPN', B: 'CD143', C: 'Apotracker APC', D: 'TSPN + Apotracker AF405', E: 'CD143 + Apotracker AF405' };
  const plate: Record<string, string> = {};
  for (const [r, s] of Object.entries(STAIN))
    for (let c = 1; c <= 8; c++) plate[`${r}${c}`] = c <= 2 ? `Blank ${s}` : `${c <= 5 ? 'S1' : 'S2'} ${s}`;

  it('each staining gets its own blanks, wherever they are; replicates by name', () => {
    const { rows, notes } = layout(plate);
    expect(notes).toEqual([]);
    const b = blankOf(rows);
    for (const r of 'ABCDE') expect(new Set([1, 2, 3, 4, 5, 6, 7, 8].map((c) => b[`${r}${c}`])).size).toBe(1);
    expect(new Set(Object.values(b)).size).toBe(5);
    expect(b.D3).toBe('blank Apotracker + TSPN (AF405)');
    const g = rows.filter((r) => r.replicate_group === 'S1 TSPN').map((r) => r.well);
    expect(g).toEqual(['A3', 'A4', 'A5']);
    expect(rows.find((r) => r.well === 'A6')!.sample_id).toBe('S2');
    expect(parseLayout(layoutToCsv(rows))).toEqual({ rows, errors: [] });
  });

  it('neighbouring blanks of two stainings are not mixed, also with the position buttons', () => {
    const { rows } = layout({ A1: 'blank TSPN', B1: 'blank CD143', C1: 'S1 TSPN', D1: 'S1 CD143' });
    expect(blankOf(rows)).toEqual({ A1: 'blank TSPN', B1: 'blank CD143', C1: 'blank TSPN', D1: 'blank CD143' });
    const p = blankOf(pairBlanks(rows, 'column'));
    expect(p.A1).not.toBe(p.B1);
  });

  it('a sample without a blank of its staining is reported, never given another blank', () => {
    const { rows, notes } = layout({ A1: 'blank TSPN', A2: 'S1 TSPN', A3: 'S1 TSPN Apotracker', A4: 'S1 CD143' });
    expect(blankOf(rows)).toEqual({ A1: 'blank TSPN', A2: 'blank TSPN', A3: '', A4: '' });
    expect(notes.join(' ')).toMatch(/No blank for Apotracker \+ TSPN: A3\. Not blank-subtracted/);
    expect(notes.join(' ')).toMatch(/No blank for CD143: A4/);
  });

  it('the dye decides between two blanks of one reagent; without it the choice is left open', () => {
    const { rows, notes } = layout({ A1: 'blank Apotracker APC', A2: 'blank Apotracker AF405', A3: 'S1 Apotracker APC', A4: 'S1 Apotracker 405', A5: 'S1 Apotracker' });
    expect(blankOf(rows)).toMatchObject({ A3: 'blank Apotracker (APC)', A4: 'blank Apotracker (AF405)', A5: '' });
    expect(notes.join(' ')).toMatch(/Several blanks fit Apotracker: .*\(A5\)/);
  });

  it('a reagent the plugin does not know works when blank and sample carry the same word', () => {
    const { rows, notes } = layout({ A1: 'blank CD235a', A2: 'blank lactadherin', A3: 'S1 CD235a', A4: 'S1 lactadherin', A5: 'S1 CD4 T cells lactadherin' });
    expect(blankOf(rows)).toMatchObject({ A3: 'blank CD235a', A4: 'blank lactadherin', A5: 'blank lactadherin' });
    expect(notes).toEqual([]);
  });

  it('blanks without a staining: one staining on the plate, or by position with a note, or not at all', () => {
    const one = layout({ A1: 'beads only', A2: 'S1 TSPN', B2: 'S2 TSPN' });
    expect(new Set(Object.values(blankOf(one.rows)))).toEqual(new Set(['blank TSPN']));
    const pos = layout({ A1: 'blank', B1: 'S1 TSPN', C1: 'S1 TSPN', E1: 'blank', F1: 'S1 CD143', G1: 'S1 CD143' });
    expect(blankOf(pos.rows)).toMatchObject({ B1: 'blank col 1 A1', C1: 'blank col 1 A1', F1: 'blank col 1 E1' });
    expect(pos.notes.join(' ')).toMatch(/paired by position/);
    const no = layout({ A1: 'blank', B1: 'S1 TSPN', C1: 'S1 CD143' });
    expect(blankOf(no.rows)).toEqual({ A1: '', B1: '', C1: '' });
    expect(no.notes.join(' ')).toMatch(/no blank was assigned/);
  });

  it('rep1, rep2 are replicates; a bare last number is not decided but reported', () => {
    const r = layout({ A1: 'blank TSPN', A2: 'S1 TSPN rep1', A3: 'S1 TSPN rep2', B2: 'donor TSPN 1', B3: 'donor TSPN 2' });
    expect(r.rows.filter((x) => x.replicate_group === 'S1 TSPN').map((x) => x.well)).toEqual(['A2', 'A3']);
    expect(r.notes.join(' ')).toMatch(/last number.*B2, B3/);
  });

  it('default names are reported', () => {
    expect(layout({ A1: '01-Well-A1', A2: 'blank TSPN', A3: 'S1 TSPN' }).notes.join(' ')).toMatch(/Only a default name.*A1/);
  });
});

// ------------------------------------------------------------------ with files: names from the .xit tubes and TBNM

const CENTERS: Record<string, number> = { CD9: 1000, CD63: 2000, CD81: 3000 };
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
const file = (well: string, apc: number, kw: Record<string, string>) => {
  const ev = Object.values(CENTERS).flatMap((c) => Array.from({ length: 60 }, () => [150, 150, c, c, apc]));
  const data = CH.map((_, c) => Float32Array.from(ev.map((e) => e[c])));
  const channels = CH.map(([name, label]) => ({ name, ...(label ? { label } : {}), range: 1e6 }));
  return new File([writeFcs({ channels, data, keywords: { $SMNO: well, $DATE: '29-Oct-2026', $BTIM: '10:00:00', ...kw } }) as BlobPart], `01-Well-${well}.fcs`);
};

describe('MACSPlex analysis with the automatic layout', () => {
  const st = () => useStore.getState();
  const fs = contextFor(macsplex);
  const run = (s: MacsplexState) => {
    const r = analyse(fs, s);
    if ('error' in r) throw new Error(r.error);
    return r;
  };

  it('opening the experiment is enough: blanks by staining, edited layouts stay, a wrong blank is flagged', async () => {
    for (const id of [...engine.samples.keys()]) engine.removeSample(id);
    st().replaceWorkspace(emptyWorkspace());
    // reagent background: TSPN 100, CD143 300; sample signal 1000 and 500 above it. A1 to A4 are named in the .xit
    // (keyword TBID), B1 to B4 in the FCS files (TBNM)
    const xit: Record<string, string> = { A1: 'Blank TSPN', A2: 'S1 TSPN', A3: 'S1 TSPN', A4: 'S1 TSPN' };
    const tbnm: Record<string, string> = { B1: 'Blank CD143', B2: 'S1 CD143', B3: 'S1 CD143', B4: 'S1 CD143' };
    const apc = (w: string) => (w[0] === 'A' ? 100 : 300) + (w.endsWith('1') ? 0 : w[0] === 'A' ? 1000 : 500);
    await loadFcsFiles([
      ...Object.keys(xit).map((w) => file(w, apc(w), { TBID: `t-${w}`, TBNM: `01-Well-${w}` })),
      ...Object.entries(tbnm).map(([w, n]) => file(w, apc(w), { TBNM: n })),
    ]);
    const tubes = Object.entries(xit).map(([w, name]) => ({ uid: `t-${w}`, name, fileName: '' }));
    const s0: MacsplexState = { ...DEFAULT_STATE, template: TEMPLATE, mode: 'template', tubes };
    fs.setState(s0);
    expect(createGates(fs, s0, st().ws.samples[0].id)).toEqual({ notes: [] });
    const s = fs.getState()!;
    const r = run(s);
    expect(r.notes).toEqual([]);
    const m = (g: string) => r.summary.find((x) => x.group === g && x.bead === 'CD9')!;
    expect([m('S1 TSPN').mean_A, m('S1 TSPN').n]).toEqual([1000, 3]);
    expect([m('S1 CD143').mean_A, m('S1 CD143').n]).toEqual([500, 3]);
    expect(r.run.layout_source).toMatch(/names/);
    // an edited layout wins; a blank of another staining is flagged
    const rows = layoutOf(fs, s)!.rows.map((x) => (x.well === 'A2' ? { ...x, blank_group: 'blank CD143' } : x));
    const e = run({ ...s, layoutText: layoutToCsv(rows) });
    expect(e.run.layout_source).toBe('CSV or edited');
    expect(e.wells.find((w) => w.well === 'A2')!.flags).toContain('blank_staining');
    expect(e.wells.find((w) => w.well === 'A3')!.flags).not.toContain('blank_staining');
    expect(e.notes.join(' ')).toMatch(/another staining.*A2/);
  });
});
