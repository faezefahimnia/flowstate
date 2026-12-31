// MACSPlex plugin: the plate layout read from the tube names of the .xit and the FCS files (method v1.4), donors (v1.5).
// Synthetic names and data only.
import { engine } from '../src/core/engine';
import { writeFcs } from '../src/core/fcs';
import { emptyWorkspace } from '../src/core/model';
import { contextFor } from '../src/plugins/context';
import macsplex from '../src/plugins/macsplex';
import { analyse, createGates, DEFAULT_STATE, layoutOf, layoutToCsv, pairBlanks, parseLayout, type LayoutRow, type MacsplexState, type Template } from '../src/plugins/macsplex/compute';
import { layoutFromNames, readWellName, withoutWell } from '../src/plugins/macsplex/names';
import { loadFcsFiles, useStore } from '../src/state/store';

const layout = (names: Record<string, string>, donorLabels = '') =>
  layoutFromNames(
    Object.entries(names).map(([well, n]) => ({ well, names: [n] })),
    120,
    pairBlanks,
    donorLabels,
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

describe('MACSPlex donors in names', () => {
  it.each([
    ['Donor 1 TSPN', 'D1', '', 'TSPN'],
    ['TSPN_donor01', 'D1', '', 'TSPN'],
    ['D12_CD143 APC', 'D12', '', 'CD143 APC'],
    ['Spender 3 TSPN', 'D3', '', 'TSPN'],
    ['donor A TSPN', 'DA', '', 'TSPN'],
    ['HD2 TSPN', 'HD2', 'HD', 'TSPN'],
    ['Healthy donor 2 TSPN', 'HD2', 'HD', 'TSPN'],
    ['Pat3 TSPN', 'Pat3', 'Pat', 'TSPN'],
    ['Patient-3 TSPN', 'Pat3', 'Pat', 'TSPN'],
    ['donor 1 D7 TSPN', 'D1', '', 'D7 TSPN'], // written out wins: D7 may be a day
    ['TSPN CD9 CD3', '', '', 'TSPN CD9 CD3'], // no donor in CD numbers
    ['S1 TSPN', '', '', 'S1 TSPN'],
  ])('%s', (name, donor, donorLabel, text) => {
    expect(readWellName([name], 'A1')).toMatchObject({ donor, donorLabel, text });
  });

  it('own labels', () => {
    expect(readWellName(['HC1 TSPN'], 'A1').donor).toBe('');
    expect(readWellName(['HC1 TSPN'], 'A1', { donorLabels: 'HC, MI' })).toMatchObject({ donor: 'HC1', donorLabel: 'HC', text: 'TSPN' });
    expect(readWellName(['S1 TSPN'], 'A1', { donorLabels: 'S' })).toMatchObject({ donor: 'S1', donorLabel: '', text: 'TSPN' });
    // a label is text, not a pattern
    expect(readWellName(['x1 TSPN'], 'A1', { donorLabels: '.' }).donor).toBe('');
  });

  it('wells D1 to D12: well or donor, by whether the other names carry their wells', () => {
    const no = layout({ A1: 'blank TSPN', A2: 'D1 TSPN', B2: 'D2 TSPN', D4: 'D4 TSPN' });
    expect(no.rows.find((r) => r.well === 'D4')!.donor).toBe('D4');
    const yes = layout({ A1: 'blank TSPN-A1', A2: 'D1 TSPN-A2', B2: 'D2 TSPN-B2', D4: 'D1 TSPN-D4', D5: 'TSPN-D5' });
    expect(yes.rows.find((r) => r.well === 'D4')!.donor).toBe('D1');
    expect(yes.rows.find((r) => r.well === 'D5')!.donor).toBe('');
    expect(yes.notes.join(' ')).toMatch(/No donor in the name: D5/);
  });

  it('replicates stay within a donor; one blank serves all donors; groups of donors stay apart', () => {
    const { rows, notes } = layout({ A1: 'blank TSPN', A2: 'HD1 TSPN', A3: 'HD1 TSPN', B2: 'HD2 TSPN', B3: 'HD2 TSPN', C2: 'Pat1 TSPN', C3: 'Pat1 TSPN' });
    expect(notes).toEqual([]);
    expect(new Set(rows.map((r) => r.blank_group))).toEqual(new Set(['blank TSPN']));
    expect(rows.find((r) => r.well === 'A3')).toMatchObject({ donor: 'HD1', condition: 'HD TSPN', replicate_group: 'HD1 TSPN' });
    expect(rows.find((r) => r.well === 'C3')).toMatchObject({ donor: 'Pat1', condition: 'Pat TSPN', replicate_group: 'Pat1 TSPN' });
    expect(parseLayout(layoutToCsv(rows))).toEqual({ rows, errors: [] });
  });

  it('a blank that names a donor is only for that donor; several donors in one name are not decided', () => {
    const r = layout({ A1: 'blank TSPN D1', B1: 'blank TSPN D2', A2: 'D1 TSPN', B2: 'D2 TSPN', C2: 'D3 TSPN', E2: 'D1+D2 TSPN' });
    expect(blankOf(r.rows)).toMatchObject({ A2: 'blank TSPN d1', B2: 'blank TSPN d2', C2: '' });
    expect(r.rows.find((x) => x.well === 'E2')!.donor).toBe('');
    expect(r.notes.join(' ')).toMatch(/Several donors in one name, none was used: E2 \(D1, D2\)/);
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

  it('donor table: each donor counts once, whatever its number of wells', async () => {
    for (const id of [...engine.samples.keys()]) engine.removeSample(id);
    st().replaceWorkspace(emptyWorkspace());
    // blank 100. D1: 200, 300, 400 above it (mean 300); D2: 600 (one well); D3: 900, 900
    const wells: [string, string, number][] = [
      ['A1', 'Blank TSPN', 100],
      ['A2', 'Donor 1 TSPN', 300],
      ['A3', 'Donor 1 TSPN', 400],
      ['A4', 'Donor 1 TSPN', 500],
      ['B2', 'Donor 2 TSPN', 700],
      ['C2', 'D3 TSPN', 1000],
      ['C3', 'TSPN D3', 1000],
    ];
    await loadFcsFiles(wells.map(([w, n, v]) => file(w, v, { TBNM: n })));
    const s0: MacsplexState = { ...DEFAULT_STATE, template: TEMPLATE, mode: 'template', tubes: [] };
    fs.setState(s0);
    createGates(fs, s0, st().ws.samples[0].id);
    const s = fs.getState()!;
    const r = run(s);
    const d = r.donors.find((x) => x.bead === 'CD9')!;
    expect(r.donors.length).toBe(3); // one condition, three beads
    expect(d).toMatchObject({ condition: 'TSPN', n_donors: 3, mean_A: 600, sd_A: 300, cv_A: 0.5, donors: 'D1=300 (3 wells); D2=600 (1 well); D3=900 (2 wells)' });
    expect(d.flags).toBe('unequal_wells');
    expect(d.mean_normalized).toBe(1); // all three tetraspanin beads carry the same signal
    expect(r.run.donors).toBe('D1, D2, D3');
    // a failed well is left out; a layout without donors gives no donor table
    const rows = layoutOf(fs, s)!.rows;
    const f = run({ ...s, layoutText: layoutToCsv(rows.map((x) => (x.well === 'A4' ? { ...x, failed: true } : x))) });
    expect(f.donors.find((x) => x.bead === 'CD9')!.donors).toContain('D1=250 (2 wells)');
    expect(run({ ...s, layoutText: layoutToCsv(rows.map((x) => ({ ...x, donor: '' }))) }).donors).toEqual([]);
  });
});
