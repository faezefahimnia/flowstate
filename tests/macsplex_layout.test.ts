// MACSPlex plugin: the plate layout read from the tube names of the .xit and the FCS files (method v1.4), donors (v1.5).
// Synthetic names and data only.
import { engine } from '../src/core/engine';
import { writeFcs } from '../src/core/fcs';
import { emptyWorkspace } from '../src/core/model';
import { contextFor } from '../src/plugins/context';
import macsplex from '../src/plugins/macsplex';
import { analyse, createGates, DEFAULT_LIMITS, DEFAULT_STATE, layoutOf, layoutToCsv, pairBlanks, parseLayout, type LayoutRow, type MacsplexState, type Template } from '../src/plugins/macsplex/compute';
import { layoutFromNames, readableBeside, reagentDyes, readWellName, withoutWell } from '../src/plugins/macsplex/names';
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
    expect(readWellName(['S1 TSPN'], 'A1', { donorLabels: 'S' })).toMatchObject({ donor: 'S1', donorLabel: 'S', text: 'TSPN' });
    // a single label on the plate says nothing about a group
    expect(layout({ A1: 'blank TSPN', A2: 'S1 TSPN' }, 'S').rows[1]).toMatchObject({ donor: 'S1', condition: 'TSPN' });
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

describe('MACSPlex names: findings of the review (v1.6)', () => {
  const group = (names: Record<string, string>, own = '') => Object.fromEntries(layout(names, own).rows.map((r) => [r.well, r.replicate_group]));

  it('names that differ in a sign, a letter of another alphabet or a decimal are not replicates', () => {
    for (const [a, b] of [['S1 LPS+ TSPN', 'S1 LPS- TSPN'], ['S1 TSPN LPS+', 'S1 TSPN LPS-'], ['S1 TNFα TSPN', 'S1 TNFβ TSPN'], ['Müller TSPN', 'Möller TSPN'], ['S1 <200 TSPN', 'S1 >200 TSPN'], ['S1 1.5 TSPN', 'S1 1 5 TSPN'], ['S1 control TSPN', 'S1 TSPN']]) {
      const g = group({ A1: 'blank TSPN', A2: a, A3: a, B2: b, B3: b });
      expect([a, g.A2 === g.A3, g.A2 !== g.B2]).toEqual([a, true, true]);
    }
    expect(layout({ A1: 'blank TSPN', A2: 'S1 TSPN LPS-_A2' }).rows[1].condition).toBe('S1 TSPN LPS-');
  });

  it('spelling, separators and the order of the stainings do not matter', () => {
    const g = group({ A1: 'blank TSPN Apo 405', A2: 'S1 TSPN+Apo 405', A3: 'S1_TSPN + Apo_405', A4: 'S1 Apo+TSPN AF405' });
    expect(new Set([g.A2, g.A3, g.A4]).size).toBe(1);
  });

  it('"buffer" is a blank only without a donor or other words', () => {
    const r = layout({ A1: 'blank TSPN', A2: 'D1 PBS buffer TSPN', A3: 'D1 TSPN', B1: 'buffer CD143', B2: 'D1 CD143' });
    expect(r.rows.find((x) => x.well === 'A2')!.role).toBe('sample');
    expect(blankOf(r.rows)).toMatchObject({ A3: 'blank TSPN', B2: 'blank CD143' });
    expect(r.notes.join(' ')).toMatch(/"buffer".*read as a sample.*A2/);
    for (const n of ['Puffer TSPN', 'Leerkontrolle TSPN', 'BlankTSPN']) expect(readWellName([n], 'A1')).toMatchObject({ role: 'blank', reagents: ['TSPN'] });
  });

  it('a staining word of another blank must be in the chosen blank', () => {
    const r = layout({ A1: 'blank TSPN', B1: 'blank lactadherin', A2: 'D1 TSPN+lactadherin', A3: 'D1 TSPN', B2: 'D1 lactadherin' });
    expect(blankOf(r.rows)).toMatchObject({ A2: '', A3: 'blank TSPN', B2: 'blank lactadherin' });
    expect(r.notes.join(' ')).toMatch(/No blank for TSPN \+ lactadherin: A2/);
    expect(readWellName(['D1 AnnV'], 'A1').reagents).toEqual(['Annexin V']);
    // the position buttons keep such blanks apart too
    const p = blankOf(pairBlanks(layout({ A1: 'blank CD235a', B1: 'blank lactadherin', C1: 'D1 lactadherin' }).rows, 'column'));
    expect(p.A1).not.toBe(p.B1);
  });

  it('days are not donors', () => {
    const r = layout({ A1: 'blank TSPN', A2: 'S1 d0 TSPN', A3: 'S1 d7 TSPN' });
    expect(r.rows.map((x) => x.donor)).toEqual(['', '', '']);
    expect(r.notes.join(' ')).toMatch(/"d0", "d7" can be a day/);
    expect(layout({ A1: 'blank TSPN', A2: 'd7 TSPN' }, 'd').rows[1].donor).toBe('d7'); // asked for
    expect(layout({ A1: 'blank TSPN', A2: 'S1 D0 TSPN' }).notes.join(' ')).toMatch(/"D0" was read as a donor/);
  });

  it('one own label beside other donors stays in the condition', () => {
    const r = layout({ A1: 'blank TSPN', A2: 'MI1 TSPN', A3: 'MI2 TSPN', B2: 'D1 TSPN', B3: 'D2 TSPN' }, 'MI');
    expect(r.rows.filter((x) => x.role === 'sample').map((x) => x.condition).sort()).toEqual(['MI TSPN', 'MI TSPN', 'TSPN', 'TSPN']);
  });

  it('a sample called like its well keeps its name when the names do not carry the wells', () => {
    const g = group({ A1: 'blank TSPN', C1: 'C1 TSPN', C2: 'C1 TSPN', C3: 'C1 TSPN' });
    expect([g.C1, g.C2, g.C3]).toEqual(['C1 TSPN', 'C1 TSPN', 'C1 TSPN']);
    // default tube names, the donor in the second name
    const wells = [['A1', 'blank TSPN'], ['A2', 'D1 TSPN'], ['A3', 'D2 TSPN'], ['D4', 'D4 TSPN']].map(([well, n]) => ({ well, names: [`01-Well-${well}`, n, `01-Well-${well}.fcs`] }));
    expect(layoutFromNames(wells, 120, pairBlanks).rows.find((r) => r.well === 'D4')!.donor).toBe('D4');
  });

  it('layout CSV: German values, and nothing that is not understood', () => {
    const csv = (failed: string, vol = '120,5') => parseLayout(`well;role;failed;planned_volume_uL\nA1;sample;${failed};${vol}`);
    for (const y of ['ja', 'WAHR', 'y', 'x']) expect(csv(y)).toMatchObject({ errors: [], rows: [{ failed: true, planned_volume_uL: 120.5 }] });
    for (const n of ['', 'nein', 'FALSCH', '0']) expect(csv(n)).toMatchObject({ errors: [], rows: [{ failed: false }] });
    expect(csv('defekt').errors.join()).toMatch(/failed "defekt"/);
    expect(csv('', 'viel').errors.join()).toMatch(/planned volume "viel"/);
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

describe('MACSPlex names of real style (v1.7)', () => {
  const run = (r: string, a: number, b: number, n: string) => Object.fromEntries(Array.from({ length: b - a + 1 }, (_, i) => [`${r}${a + i}`, `01-${n}-${r}${a + i}`]));
  const blanks = (rows: LayoutRow[]) => rows.filter((r) => r.role === 'blank').map((r) => r.well).sort();

  it.each([
    ['01-TSPN APO-A1', 'TSPN APO', ['Apotracker', 'TSPN'], []],
    ['01-APO DUERA-A1', 'APO DUERA', ['Apotracker', 'Duramycin'], []],
    ['01-DURA405-A1', 'DURA405', ['Duramycin'], ['AF405']],
    ['01-APO 647-A1', 'APO 647', ['Apotracker'], ['AF647']],
    ['01-SA ONLY Well-A1', 'SA ONLY', ['SA'], []],
    ['S1 Apo SA-AF405', 'S1 Apo SA-AF405', ['Apotracker'], ['AF405']], // SA only carries the dye
    ['SA TSPN', 'SA TSPN', ['TSPN'], []], // initials
    ['S1647 TSPN', 'S1647 TSPN', ['TSPN'], []],
    ['CD647', 'CD647', [], []],
    ['DURACLONE', 'DURACLONE', [], []],
  ])('%s', (n, text, reagents, dyes) => {
    expect(readWellName([n], 'A1')).toMatchObject({ text, reagents, dyes });
  });

  it('no name says blank: the first well of each staining, with a note', () => {
    const l = layout({ ...run('A', 1, 4, 'TSPN APO'), ...run('A', 5, 8, 'TSPN ONLY'), ...run('B', 1, 4, 'CD DURA'), ...run('C', 1, 4, 'SA ONLY Well') });
    expect(blanks(l.rows)).toEqual(['A1', 'A5', 'B1', 'C1']);
    expect(l.byPosition).toBe(true);
    expect(l.notes.join(' ')).toMatch(/by position: .*Compare with the bench sheet/);
    const b = blankOf(l.rows);
    expect(b.A4).toBe(b.A1);
    expect(b.A6).toBe(b.A5);
    expect(b.A1).not.toBe(b.A5);
    expect(l.rows.filter((r) => r.replicate_group === 'TSPN APO').map((r) => r.well)).toEqual(['A2', 'A3', 'A4']);
    expect(blanks(layout({ A1: 'TSPN', B1: 'TSPN', C1: 'TSPN', D1: 'TSPN', A2: 'CD143', B2: 'CD143', C2: 'CD143', D2: 'CD143' }).rows)).toEqual(['A1', 'A2']);
  });

  it('never by position when the names say more, or the plate is built differently', () => {
    const none = (n: Record<string, string>) => {
      const l = layout(n);
      expect(blanks(l.rows)).toEqual([]);
      expect(l.notes.join(' ')).toMatch(/No blank well found/);
    };
    none(run('A', 1, 3, 'TSPN')); // 3 replicates
    none({ A1: 'TSPN', A2: 'TSPN', A3: 'TSPN', A5: 'TSPN' });
    none({ ...run('A', 1, 4, 'S1 TSPN'), ...run('B', 1, 4, 'S2 CD143') });
    none({ ...run('A', 1, 4, 'D1 TSPN'), ...run('B', 1, 4, 'D2 TSPN') });
    none({ ...run('A', 1, 4, 'plasma'), ...run('B', 1, 4, 'urine') });
    none({ ...run('A', 1, 4, 'CD4'), ...run('B', 1, 4, 'CD8') });
    // one named blank is enough to leave the others alone
    expect(blanks(layout({ A1: 'blank TSPN', ...run('A', 2, 4, 'TSPN'), ...run('B', 1, 4, 'CD143') }).rows)).toEqual(['A1']);
    // switched off
    expect(blanks(layoutFromNames([1, 2, 3, 4].map((i) => ({ well: `A${i}`, names: ['TSPN'] })), 120, pairBlanks, '', false).rows)).toEqual([]);
  });
});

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
    // v1.8: a well with fewer than 500 single beads needs a decision; these synthetic wells are small
    const s0: MacsplexState = { ...DEFAULT_STATE, limits: { ...DEFAULT_LIMITS, minEvents: 0 }, template: TEMPLATE, mode: 'template', tubes, normalize: 'tspn' };
    fs.setState(s0);
    expect(createGates(fs, s0, st().ws.samples[0].id)).toEqual({ notes: [] });
    const s = fs.getState()!;
    const r = run(s);
    expect(r.notes).toEqual(['Limits differ from the defaults (limits_changed): minEvents 0 (default 500).']);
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

  it('blanks by position are flagged, and checked against the samples of their staining', async () => {
    const plate = async (apc: number[]) => {
      for (const id of [...engine.samples.keys()]) engine.removeSample(id);
      st().replaceWorkspace(emptyWorkspace());
      await loadFcsFiles(apc.map((v, i) => file(`A${i + 1}`, v, { TBNM: `01-TSPN-A${i + 1}` })));
      const s0: MacsplexState = { ...DEFAULT_STATE, template: TEMPLATE, mode: 'template', tubes: [] };
      fs.setState(s0);
      createGates(fs, s0, st().ws.samples[0].id);
      return run(fs.getState()!);
    };
    const ok = await plate([100, 1100, 1100, 1100]);
    expect(ok.summary.find((x) => x.bead === 'CD9')).toMatchObject({ mean_A: 1000, n: 3 });
    expect(ok.run.plate_flags).toContain('blank_by_position');
    expect(ok.run.plate_flags).not.toContain('blank_check');
    // the beads-only well is the last one
    const swapped = await plate([1100, 1100, 1100, 100]);
    expect(swapped.run.plate_flags).toContain('blank_check');
    expect(swapped.notes.join(' ')).toMatch(/brighter than a sample of their staining.*A1/);
    // 4 replicates and no blank
    const none = await plate([1100, 1100, 1100, 1100]);
    expect(none.run.plate_flags).toContain('blank_check');
    expect(none.notes.join(' ')).toMatch(/in no staining are the samples clearly brighter/);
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
    const s0: MacsplexState = { ...DEFAULT_STATE, template: TEMPLATE, mode: 'template', tubes: [], normalize: 'tspn' };
    fs.setState(s0);
    createGates(fs, s0, st().ws.samples[0].id);
    const s = fs.getState()!;
    const r = run(s);
    const d = r.donors.find((x) => x.bead === 'CD9')!;
    expect(r.donors.length).toBe(3); // one condition, three beads
    expect(d).toMatchObject({ condition: 'TSPN', n_donors: 3, mean_A: 600, sd_A: 300, cv_A: 0.5, donors: 'D1=300 (3 wells); D2=600 (1 well); D3=900 (2 wells)' });
    expect(d.flags).toBe('unequal_wells;bead_map_na;blank_bead_map'); // v1.9: the wells are too small to assess
    expect(d.mean_normalized).toBe(1); // all three tetraspanin beads carry the same signal
    expect(r.run.donors).toBe('D1, D2, D3');
    // a failed well is left out; a layout without donors gives no donor table
    const rows = layoutOf(fs, s)!.rows;
    const f = run({ ...s, layoutText: layoutToCsv(rows.map((x) => (x.well === 'A4' ? { ...x, failed: true } : x))) });
    expect(f.donors.find((x) => x.bead === 'CD9')!.donors).toContain('D1=250 (2 wells)');
    expect(run({ ...s, layoutText: layoutToCsv(rows.map((x) => ({ ...x, donor: '' }))) }).donors).toEqual([]);
  });

  const setup = async (wells: [string, string, number][], kw: (w: string) => Record<string, string> = () => ({})) => {
    for (const id of [...engine.samples.keys()]) engine.removeSample(id);
    st().replaceWorkspace(emptyWorkspace());
    await loadFcsFiles(wells.map(([w, n, v]) => file(w, v, { TBNM: n, ...kw(w) })));
    const s0: MacsplexState = { ...DEFAULT_STATE, template: TEMPLATE, mode: 'template', tubes: [] };
    fs.setState(s0);
    createGates(fs, s0, st().ws.samples[0].id);
    return fs.getState()!;
  };

  it('donor table: other spelling is one condition, no condition does not pool stainings, D1 = d01', async () => {
    const s = await setup([
      ['A1', 'blank TSPN Apo 405', 100],
      ['A2', 'D1 TSPN+Apo 405', 200],
      ['A3', 'D2 TSPN + Apo 405', 300],
      ['A4', 'D3 Apo+TSPN AF405', 400],
      ['B1', 'blank CD143', 100],
      ['B2', 'D1 CD143', 1100],
      ['B3', 'D2 CD143', 1100],
      ['B4', 'D3 CD143', 1100],
    ]);
    const cd9 = (x: MacsplexState) => run(x).donors.filter((d) => d.bead === 'CD9').map((d) => [d.n_donors, d.mean_A]);
    expect(cd9(s)).toEqual([[3, 200], [3, 1000]]);
    const rows = layoutOf(fs, s)!.rows;
    expect(cd9({ ...s, layoutText: layoutToCsv(rows.map((r) => ({ ...r, condition: '' }))) })).toEqual([[3, 200], [3, 1000]]);
    const typed = rows.map((r) => ({ ...r, donor: r.well === 'A3' ? 'd01' : r.well === 'A4' ? 'Donor 3' : r.donor }));
    expect(cd9({ ...s, layoutText: layoutToCsv(typed) })[0]).toEqual([2, 225]); // D1: (100 + 200) / 2, D3: 300
  });

  it('names of the .xit are not given to files of another experiment', async () => {
    const s = await setup([['A1', 'S9 CD143', 500], ['A2', 'blank CD143', 100]], (w) => ({ TBID: `plate2-${w}` }));
    const tubes = [{ uid: 'plate1-A1', name: 'blank TSPN', fileName: '01-Well-A1.fcs' }, { uid: 'plate1-A2', name: 'S1 TSPN', fileName: '01-Well-A2.fcs' }];
    const l = layoutOf(fs, { ...s, tubes })!;
    expect(l.rows.map((r) => [r.well, r.role, r.condition])).toEqual([['A1', 'sample', 'S9 CD143'], ['A2', 'blank', 'blank CD143']]);
    expect(l.notes[0]).toMatch(/2 FCS files do not belong to the opened experiment.*A1, A2/);
  });
});

describe('which dye a name gives which reagent (other_dye)', () => {
  const dyes = (t: string) => Object.fromEntries(reagentDyes(t).map((x) => [x.reagent, x.dyes.join()]));
  it('a dye belongs to the reagent beside it, not across "+"', () => {
    expect(dyes('TSPN + Apo 405')).toEqual({ TSPN: '', Apotracker: 'AF405' });
    expect(dyes('CD143+ Apotra 405')).toEqual({ CD143: '', Apotracker: 'AF405' });
    expect(dyes('Apo+Dura 405')).toEqual({ Apotracker: '', Duramycin: 'AF405' });
    expect(dyes('apo405')).toEqual({ Apotracker: 'AF405' });
    expect(dyes('APO647 DURA')).toEqual({ Apotracker: 'AF647', Duramycin: '' });
    expect(dyes('405 Apo + TSPN')).toEqual({ Apotracker: 'AF405', TSPN: '' });
    expect(dyes('TSPN antibody 405')).toEqual({ TSPN: 'AF405' });
    expect(dyes('SA A405')).toEqual({ SA: 'AF405' });
  });
  it('TSPN and CD143 are APC unless the name says otherwise', () => {
    expect(readableBeside('Cd143+ dura 405', 'APC')).toEqual({ read: 'yes', unsaid: [] });
    expect(readableBeside('TSPN + Apo 647', 'AF405')).toEqual({ read: 'no', unsaid: [] });
    expect(readableBeside('Apo+Dura 405', 'APC')).toEqual({ read: 'unsaid', unsaid: ['Apotracker'] });
    expect(readableBeside('TSPN 405', 'APC')).toEqual({ read: 'no', unsaid: [] });
  });
});
