// MACSPlex plugin, method 2.0: isotype control wells as the second control, and the Excel export as the button writes it.
// Synthetic data only.
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { strFromU8, unzipSync } from 'fflate';
import { vi } from 'vitest';
import { engine } from '../src/core/engine';
import { writeFcs } from '../src/core/fcs';
import { emptyWorkspace } from '../src/core/model';
import { contextFor } from '../src/plugins/context';
import macsplex from '../src/plugins/macsplex';
import { BEAD_CODES } from '../src/plugins/macsplex/beads';
import { analyse, createGates, DEFAULT_STATE, layoutOf, layoutToCsv, parseLayout, type LayoutRow, type MacsplexState, type Template } from '../src/plugins/macsplex/compute';
import { pairIsotypes } from '../src/plugins/macsplex/control';
import { exportSheets, exportWorkbook } from '../src/plugins/macsplex/export';
import { readWellName } from '../src/plugins/macsplex/names';
import { saveFile } from '../src/io/files';
import { loadFcsFiles, useStore } from '../src/state/store';

vi.mock('../src/io/files', async (original) => ({ ...(await original<typeof import('../src/io/files')>()), saveFile: vi.fn(async () => true) }));

describe('isotype names', () => {
  const role = (n: string) => readWellName([n], 'A1').role;

  it('name a staining', () => {
    for (const n of ['isotype', 'TSPN isotype', 'Donor 1 mIgG1', 'plasma IgG1 APC', 'S1 REA control', 'S1 iso ctrl']) expect([n, role(n)]).toEqual([n, 'isotype_only']);
  });

  it('not when the word may describe the sample, and a blank stays a blank', () => {
    for (const n of ['IgG depleted plasma TSPN', 'IgG-free medium Apo', 'plasma IgG TSPN']) expect([n, role(n)]).toEqual([n, 'sample']);
    expect(readWellName(['plasma IgG TSPN'], 'A1').isotypeUnsure).toBe(true);
    expect(role('blank isotype')).toBe('blank');
  });
});

const rows = (spec: [string, LayoutRow['role'], string, string?][]): LayoutRow[] =>
  spec.map(([well, role, condition, group]) => ({
    well,
    role,
    sample_id: '',
    condition,
    dose: '',
    replicate_group: condition,
    blank_group: '',
    planned_volume_uL: null,
    failed: false,
    donor: readWellName([condition.replace(/^D(\d)/, 'Donor $1')], well).donor,
    ...(group ? { isotype_group: group } : {}),
  }));

describe('pairing isotype wells with samples', () => {
  it('by donor, other words and dye; none or several: no guess', () => {
    const p = pairIsotypes(
      rows([
        ['A1', 'sample', 'D1 TSPN'],
        ['A2', 'sample', 'D2 TSPN'],
        ['A3', 'sample', 'D3 TSPN'],
        ['B1', 'isotype_only', 'D1 isotype'],
        ['B2', 'isotype_only', 'D1 isotype'],
        ['B3', 'isotype_only', 'D2 isotype'],
      ]),
    );
    expect(Object.fromEntries(p.of)).toEqual({ B1: 'isotype B1', B2: 'isotype B1', B3: 'isotype B3', A1: 'isotype B1', A2: 'isotype B3' });
    expect(p.notes.join(' ')).toMatch(/No isotype for A3: no isotype well/);
    const two = pairIsotypes(rows([['A1', 'sample', 'TSPN'], ['B1', 'isotype_only', 'isotype'], ['B2', 'isotype_only', 'mIgG1']]));
    expect(two.of.has('A1')).toBe(false);
    expect(two.notes.join(' ')).toMatch(/several isotype groups fit/);
  });

  it('a group typed by hand, or the isotype well itself, goes first', () => {
    const r = rows([['A1', 'sample', 'S1 TSPN', 'x'], ['A2', 'sample', 'S2 TSPN', 'B2'], ['A3', 'sample', 'S3 TSPN', 'gone'], ['B1', 'isotype_only', 'IgG', 'x'], ['B2', 'isotype_only', 'iso']]);
    const p = pairIsotypes(r);
    expect([p.of.get('A1'), p.of.get('A2'), p.of.has('A3')]).toEqual(['x', 'isotype B2', false]);
    // kept through the layout CSV; a layout without isotype groups has no such column
    expect(parseLayout(layoutToCsv(r)).rows.map((x) => x.isotype_group)).toEqual(['x', 'B2', 'gone', 'x', undefined]);
    expect(layoutToCsv(rows([['A1', 'sample', 'TSPN']]))).not.toContain('isotype_group');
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
const CH = [['FSC-A', ''], ['SSC-A', ''], ['FL1-A', 'B525-FITC-A'], ['FL2-A', 'Y585-PE-A'], ['FL3-A', 'R660-APC-A'], ['FL4-A', 'V450-PB-A']];
const file = (well: string, name: string, apc: number) => {
  const data: number[][] = [];
  for (const b of NAMES) {
    const [x, y] = centre(b);
    for (let i = 0; i < 100; i++) data.push([150, 150, 10 ** (x + 0.01 * ((i % 7) - 3)), 10 ** (y + 0.01 * (((i * 3) % 7) - 3)), apc, apc / 2]);
  }
  const channels = CH.map(([c, label]) => ({ name: c, ...(label ? { label } : {}), range: 1e7 }));
  return new File([writeFcs({ channels, data: CH.map((_, c) => Float32Array.from(data.map((r) => r[c]))), keywords: { $SMNO: well, TBNM: name } }) as BlobPart], `01-Well-${well}.fcs`);
};

const st = () => useStore.getState();
const fs = contextFor(macsplex);
const load = async (wells: [string, string, number][], extra: Partial<MacsplexState> = {}) => {
  for (const id of [...engine.samples.keys()]) engine.removeSample(id);
  st().replaceWorkspace(emptyWorkspace());
  await loadFcsFiles(wells.map((w) => file(...w)));
  const s0: MacsplexState = { ...DEFAULT_STATE, template: TEMPLATE, mode: 'template', tubes: [], normalize: 'isotype', ...extra };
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
const PLATE: [string, string, number][] = [
  ['A1', 'Blank TSPN', 100],
  ['A2', 'Donor 1 TSPN', 3100],
  ['A3', 'Donor 1 TSPN', 4100],
  ['B1', 'Blank TSPN', 100],
  ['B2', 'Donor 2 TSPN', 5100],
  ['B3', 'Donor 2 TSPN', 7100],
  ['C1', 'Donor 1 isotype', 900],
  ['C2', 'Donor 1 isotype', 1100],
  ['D1', 'Donor 2 isotype', 200],
];
const csv = (v: unknown) => String(v);

describe('normalised to the isotype wells', () => {
  it('per donor, two wells by their mean, each shown; the blank is not subtracted first', async () => {
    const s = await load(PLATE);
    const r = run(s);
    expect(r.warning).toBe('');
    const cd41 = r.normalized.filter((x) => x.bead === 'CD41b');
    expect(cd41.map((x) => [x.staining.replace(/Donor /, 'D'), x.sample_wells, x.blank_wells, x.control_medians, x.blank, x.net, x.SB, x.detected])).toEqual([
      ['D1 TSPN', 'A2, A3', 'C1, C2', [900, 1100], 1000, [2100, 3100], 3.6, 'yes'],
      // an isotype below the floor: the floor divides
      ['D2 TSPN', 'B2, B3', 'D1', [200], 200, [4900, 6900], 12.2, 'yes'],
    ]);
    expect(cd41[0].control).toBe('isotype wells');
    expect(r.run).toMatchObject({ control: 'isotype wells', setting_normalization: 'isotype wells' });
    expect(String(r.run.isotype_wells)).toBe('isotype C1 (C1, C2): A2, A3; isotype D1 (D1): B2, B3');
    // the blank-based values are as with the blank as control
    const blank = run({ ...s, normalize: 'control' });
    expect(blank.run.control).toBe('beads-only blank');
    expect(r.beads.map((b) => [b.events, b.median, b.model_A])).toEqual(blank.beads.map((b) => [b.events, b.median, b.model_A]));
    expect(blank.normalized.find((x) => x.bead === 'CD41b')).toMatchObject({ control: 'blank', blank: 100, SB: 7.2 });
    const html = renderToString(createElement(macsplex.Page, { fs, revision: 1 }));
    expect(html).toContain('Normalised to the isotype wells');
    expect(html).toContain('isotype_group');
    expect(html).toContain('isotype BEADS');
  });

  it('missing: a donor without isotype wells keeps empty calculated values', async () => {
    const s = await load(PLATE.filter(([w]) => w !== 'D1'));
    const r = run(s);
    const d2 = r.normalized.find((x) => x.bead === 'CD41b' && x.sample_wells === 'B2, B3')!;
    expect(d2).toMatchObject({ blank: NaN, SB: NaN, log2SB: NaN, n: 0, detected: '', medians: [5100, 7100], net: [NaN, NaN] });
    expect(d2.flags.split(';')).toContain('no_isotype');
    expect(r.warning).toMatch(/No isotype for B2, B3/);
    expect(r.notes.join(' ')).toMatch(/No isotype for B2, B3/);
    // chosen by hand
    const typed = layoutOf(fs, s)!.rows.map((x) => (x.well.startsWith('B') && x.role === 'sample' ? { ...x, isotype_group: 'C1' } : x));
    const hand = run({ ...s, layoutText: layoutToCsv(typed) });
    expect(hand.normalized.find((x) => x.bead === 'CD41b' && x.sample_wells === 'B2, B3')!.blank).toBe(1000);
  });

  it('no isotype wells at all: says how to set them', async () => {
    const r = run(await load(PLATE.filter(([w]) => !/^[CD]/.test(w))));
    expect(r.warning).toMatch(/no isotype control wells.*isotype_only/);
  });
});

// ------------------------------------------------------------------ the Excel export

/** sheet name -> rows of cells: number, text, or undefined where there is no cell */
function openXlsx(bytes: Uint8Array) {
  const z = unzipSync(bytes);
  const names = [...strFromU8(z['xl/workbook.xml']).matchAll(/<sheet name="([^"]*)"/g)].map((m) => m[1]);
  return names.map((name, i) => {
    const xml = strFromU8(z[`xl/worksheets/sheet${i + 1}.xml`]);
    const table = [...xml.matchAll(/<row [^>]*>(.*?)<\/row>/g)].map((row) => {
      const out: (string | number | undefined)[] = [];
      for (const c of row[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*)>(.*?)<\/c>/g)) {
        const col = [...c[1]].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        out[col] = c[2].includes('inlineStr') ? (c[3].match(/<t[^>]*>(.*?)<\/t>/)?.[1] ?? '') : Number(c[3].match(/<v>(.*?)<\/v>/)![1]);
      }
      return out;
    });
    return { name, table };
  });
}
const exported = (s: MacsplexState) => {
  vi.mocked(saveFile).mockClear();
  expect(exportWorkbook(fs, s)).toBe('');
  const [name, bytes] = vi.mocked(saveFile).mock.calls[0];
  return { name, sheets: openXlsx(bytes as Uint8Array) };
};

describe('the Excel export, through the app writer', () => {
  it('plot sheets first, both reporters, unique names of at most 31 characters, numbers as numbers, empty as empty', async () => {
    const s = await load(PLATE.filter(([w]) => w !== 'D1'), { reporter2: 'V450-PB-A' });
    const { name, sheets } = exported(s);
    expect(name).toBe('macsplex-DRAFT.xlsx');
    const both = (list: string[]) => ['R660-APC-A', 'V450-PB-A'].flatMap((r) => list.map((n) => `${n} ${r}`));
    const names = sheets.map((x) => x.name);
    expect(names).toEqual([...both(['normalized', 'net', 'SB', 'log2SB']), ...both(['donors', 'summary', 'beads', 'wells', 'blanks', 'gates', 'run']), 'gate_points']);
    expect(Math.max(...names.map((n) => n.length))).toBeLessThanOrEqual(31);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);

    const long = sheets[0].table;
    const head = long[0] as string[];
    expect(head).toEqual(['staining', 'reporter', 'control', 'bead', 'sample_wells', 'isotype_wells', 'rep1', 'rep2', 'isotype1', 'isotype2', 'isotype_mean', 'net1', 'net2', 'net_mean', 'net_sd', 'n', 'fold1', 'fold2', 'SB', 'log2SB', 'detected', 'events_min', 'flags']);
    const row = (wells: string) => {
      const r = long.find((x) => x[3] === 'CD41b' && x[4] === wells)!;
      return Object.fromEntries(head.map((h, i) => [h, r[i]]));
    };
    const d1 = row('A2, A3');
    expect([d1.control, d1.isotype_wells, d1.rep1, d1.isotype1, d1.isotype2, d1.isotype_mean, d1.net1, d1.SB]).toEqual(['isotype wells', 'C1, C2', 3100, 900, 1100, 1000, 2100, 3.6]);
    for (const h of head.slice(6, 20)) expect([h, typeof d1[h]]).toEqual([h, 'number']);
    const d2 = row('B2, B3');
    expect(d2.n).toBe(0); // a count
    for (const h of ['isotype_wells', 'isotype1', 'isotype_mean', 'net1', 'net_mean', 'net_sd', 'fold1', 'SB', 'log2SB', 'detected']) expect([h, d2[h]]).toEqual([h, undefined]);
    expect(sheets[2].table[0][0]).toBe('bead (control: isotype wells)');
    const cd41 = sheets[2].table.find((x) => x[0] === 'CD41b')!;
    expect([cd41[1], cd41[2]]).toEqual([3.6, undefined]);
    // no empty text cells anywhere, and the control is named in `run`
    expect(sheets.flatMap((x) => x.table.flat()).includes('')).toBe(false);
    const runSheet = sheets.find((x) => x.name === 'run R660-APC-A')!.table;
    expect(runSheet.find((x) => x[0] === 'control')![1]).toBe('isotype wells');
    expect(csv(runSheet.find((x) => x[0] === 'setting_sbFloor')![1])).toBe('500');
  });

  it('one reporter: plain names; without a control normalisation the plot sheets are left out', async () => {
    const s = await load(PLATE, { reporter2: '', normalize: 'control' });
    expect(exported(s).sheets.map((x) => x.name)).toEqual([...exportSheets(s), 'gate_points']);
    expect(exported(s).sheets.map((x) => x.name).slice(0, 4)).toEqual(['normalized', 'net', 'SB', 'log2SB']);
    expect(exported({ ...s, normalize: 'tspn' }).sheets[0].name).toBe('donors');
  });
});
