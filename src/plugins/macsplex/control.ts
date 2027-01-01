// MACSPlex plugin, method 2.0: the beads-only wells chosen by position, and the normalisation of the replicates to a
// control (today the beads-only blank). Pure functions.
import type { LayoutRow } from './compute';
import { conditionKey, donorKey, stainingsDiffer, readWellName } from './names';

// ------------------------------------------------------------------ beads-only (blank) wells by position

/** 'names' (blanks as the layout says), 'first' / 'last' (well of each staining), 'column:1', 'row:A' */
export type BlankChoice = string;
export const isBlankChoice = (v: unknown): v is BlankChoice => typeof v === 'string' && /^(names|first|last|column:([1-9]|1\d|2[0-4])|row:[A-P])$/.test(v);

export function blankChoiceLabel(c: BlankChoice): string {
  if (c === 'first') return 'first well of each staining';
  if (c === 'last') return 'last well of each staining';
  if (c.startsWith('column:')) return `plate column ${c.slice(7)}`;
  if (c.startsWith('row:')) return `plate row ${c.slice(4)}`;
  return 'from the layout (names, CSV or edits)';
}

export interface ChosenBlanks {
  rows: LayoutRow[];
  /** which wells became blanks for which samples, and who got none and why */
  notes: string[];
  pairs: { blank: string; samples: string[] }[];
}

interface Well {
  i: number;
  well: string;
  row: string;
  col: number;
}

/** Same staining and donor by name; the words "blank" and "buffer" do not tell two wells apart. */
const nameKey = (r: LayoutRow) => `${r.donor}\u0000${conditionKey(r.condition).split(' ').filter((w) => w !== 'blank' && w !== 'buffer').join(' ')}`.toLowerCase();

/** Unbroken stretches of neighbouring wells along rows or along columns. */
function runs(wells: Well[], along: 'row' | 'column'): Well[][] {
  const line = (w: Well) => (along === 'row' ? w.row.charCodeAt(0) : w.col);
  const pos = (w: Well) => (along === 'row' ? w.col : w.row.charCodeAt(0));
  const s = [...wells].sort((a, b) => line(a) - line(b) || pos(a) - pos(b));
  const out: Well[][] = [];
  s.forEach((w, i) => (i && line(w) === line(s[i - 1]) && pos(w) - pos(s[i - 1]) === 1 ? out[out.length - 1].push(w) : out.push([w])));
  return out;
}

const list = (v: string[]) => v.join(', ');

/**
 * Sets the chosen wells to role blank and pairs every sample with the blank of its own staining or run. Nothing is
 * guessed: a sample without exactly one fitting blank gets none and is reported. 'names' changes nothing.
 * Wells with other roles (unstained, controls, empty) stay as they are.
 */
export function chooseBlanks(rows: LayoutRow[], choice: BlankChoice): ChosenBlanks {
  if (choice === 'names' || !isBlankChoice(choice)) return { rows, notes: [], pairs: [] };
  const out = rows.map((r) => ({ ...r }));
  const wells: Well[] = out.flatMap((r, i) => {
    const m = r.well.match(/^([A-P])(\d+)$/);
    return m && (r.role === 'sample' || r.role === 'blank' || r.role === 'isotype_only') ? [{ i, well: r.well, row: m[1], col: Number(m[2]) }] : [];
  });
  const info = out.map((r) => readWellName([r.condition], r.well));
  const key = out.map(nameKey);
  const chosen = new Set<number>();
  const partner = new Map<number, number>();
  const none = new Map<string, string[]>();
  const without = (why: string, w: string) => none.set(why, [...(none.get(why) ?? []), w]);

  if (choice === 'first' || choice === 'last') {
    const groups = new Map<string, Well[]>();
    for (const w of wells) groups.set(key[w.i], [...(groups.get(key[w.i]) ?? []), w]);
    for (const g of groups.values()) {
      const [r, c] = [runs(g, 'row'), runs(g, 'column')];
      const big = (x: Well[][]) => x.some((run) => run.length > 1);
      const all = (x: Well[][]) => x.every((run) => run.length > 1);
      const along = big(r) && (!big(c) || (all(r) && !all(c))) ? r : big(c) && (!big(r) || (all(c) && !all(r))) ? c : null;
      if (!along) {
        const why = big(r) || big(c) ? 'wells with this name form a block, so rows or columns is not clear: choose a plate column or row' : 'no neighbouring well with the same name';
        for (const w of g) without(why, w.well);
        continue;
      }
      const isotype = g.every((w) => out[w.i].role === 'isotype_only');
      for (const run of along) {
        // isotype wells often have no blank of their own: fewer than 4 (a blank and 3 replicates) stay as they are
        if (isotype && run.length < 4) continue;
        if (run.length < 2) {
          without('no neighbouring well with the same name', run[0].well);
          continue;
        }
        const blank = choice === 'first' ? run[0] : run[run.length - 1];
        chosen.add(blank.i);
        for (const w of run) if (w !== blank) partner.set(w.i, blank.i);
      }
    }
  } else {
    const byColumn = choice.startsWith('column:');
    const value = choice.split(':')[1];
    const blanks = wells.filter((w) => (byColumn ? w.col === Number(value) : w.row === value));
    for (const b of blanks) chosen.add(b.i);
    for (const s of wells) {
      if (chosen.has(s.i)) continue;
      // the blank in the sample's own row (blank column) or column (blank row), and the blanks with the sample's name
      const line = blanks.find((b) => (byColumn ? b.row === s.row : b.col === s.col));
      const lineFits = !!line && !stainingsDiffer(info[s.i], info[line.i]);
      const same = key[s.i].split('\u0000')[1] ? blanks.filter((b) => key[b.i] === key[s.i]) : [];
      const candidates = [...new Set([...same, ...(lineFits ? [line!] : [])])];
      if (candidates.length === 1) partner.set(s.i, candidates[0].i);
      else if (line && same.includes(line)) partner.set(s.i, line.i);
      else without(candidates.length ? 'several blank wells fit' : `no blank of its staining in ${blankChoiceLabel(choice)}`, s.well);
    }
  }

  const used = new Set(partner.values());
  for (const w of wells) {
    const r = out[w.i];
    if (chosen.has(w.i)) Object.assign(r, { role: 'blank', sample_id: '', replicate_group: '', blank_group: `blank ${r.well}` });
    else if (r.role === 'sample' || r.role === 'isotype_only') r.blank_group = partner.has(w.i) ? `blank ${out[partner.get(w.i)!].well}` : '';
    else r.blank_group = '';
  }
  // replicates: samples of one name; a name with several blanks is one group per blank
  const samples = wells.filter((w) => out[w.i].role === 'sample' || out[w.i].role === 'isotype_only');
  const groupsOf = (label: (w: Well) => string) => {
    const m = new Map<string, Set<string>>();
    for (const w of samples) m.set(label(w), (m.get(label(w)) ?? new Set()).add(out[w.i].blank_group));
    return m;
  };
  const named = (w: Well) => out[w.i].replicate_group || out[w.i].condition;
  const split = groupsOf(named);
  // a split by plate column does not hold when the blanks say that the runs go the other way
  const base = (w: Well) => ((split.get(named(w))?.size ?? 0) > 1 ? named(w).replace(/ \| col \d+$/, '') : named(w));
  const bases = groupsOf(base);
  const labels = samples.map((w) => {
    const b = base(w);
    const blank = out[w.i].blank_group;
    if (!blank) return b;
    return !b ? `wells of ${blank}` : (bases.get(b)?.size ?? 0) > 1 ? `${b} | ${blank}` : b;
  });
  samples.forEach((w, k) => (out[w.i].replicate_group = labels[k]));

  const pairs = [...chosen].map((b) => ({ blank: out[b].well, samples: [...partner].filter(([, v]) => v === b).map(([s]) => out[s].well) }));
  const notes: string[] = [];
  notes.push(
    pairs.length
      ? `Beads-only wells chosen by position (${blankChoiceLabel(choice)}): ${pairs.map((p) => `${p.blank} for ${p.samples.length ? list(p.samples) : 'no sample'}`).join('; ')}.`
      : `Beads-only wells by position (${blankChoiceLabel(choice)}): none found.`,
  );
  for (const [why, w] of none) notes.push(`No blank for ${list(w)}: ${why}.`);
  const dropped = rows.filter((r, i) => r.role === 'blank' && !chosen.has(i) && !used.has(i)).map((r) => r.well);
  if (dropped.length) notes.push(`Also a blank in the layout, but not chosen and not used: ${list(dropped)}.`);
  return { rows: out, notes, pairs };
}

// ------------------------------------------------------------------ normalisation to a control

export interface ControlLimits {
  sbFloor: number;
  sbDetect: number;
}

/** Net value of one replicate (model A). */
export const netOf = (median: number, control: number) => median - control;

export interface ControlStats {
  net: number[];
  net_mean: number;
  net_sd: number;
  n: number;
  /** replicate median / max(control, floor) */
  fold: number[];
  /** mean of the replicate medians / max(control, floor) */
  SB: number;
  /** empty when S/B <= 0 */
  log2SB: number;
  /** n >= 2, every net > 0 and S/B >= sbDetect; '' without a value */
  detected: 'yes' | 'no' | '';
}

const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);

/** The replicate medians of one staining and bead against its control value (NaN = no value, never filled in). */
export function controlStats(medians: number[], control: number, L: ControlLimits): ControlStats {
  const net = medians.map((m) => netOf(m, control));
  const used = medians.filter((_, i) => Number.isFinite(net[i]));
  const nets = net.filter(Number.isFinite);
  const n = nets.length;
  const net_mean = avg(nets);
  const net_sd = n >= 2 ? Math.sqrt(nets.reduce((a, x) => a + (x - net_mean) ** 2, 0) / (n - 1)) : NaN;
  const denom = Number.isFinite(control) ? Math.max(control, L.sbFloor) : NaN;
  const ratio = (v: number) => (denom !== 0 ? v / denom : NaN);
  const SB = ratio(avg(used));
  return {
    net,
    net_mean,
    net_sd,
    n,
    fold: medians.map(ratio),
    SB,
    log2SB: SB > 0 ? Math.log2(SB) : NaN,
    detected: Number.isFinite(SB) ? (n >= 2 && nets.every((x) => x > 0) && SB >= L.sbDetect ? 'yes' : 'no') : '',
  };
}

/** One sample well and bead, with what the normalisation needs. */
export interface Replicate {
  staining: string;
  bead: string;
  well: string;
  median: number;
  events: number;
  flags: string;
  /** its control group; '' = none */
  control: string;
}

/** A control that replicates are normalised to (beads-only blank, isotype wells); another one is one more of these. */
export interface Control {
  /** the wells, their medians and the value used of a control group for a bead, and the flags they bring */
  of: (group: string, bead: string) => { wells: string[]; medians: number[]; value: number; flags: string[] };
}
export type ControlName = 'blank' | 'isotype wells';

// ------------------------------------------------------------------ isotype control wells

export interface IsotypePairs {
  /** group -> its isotype wells */
  wells: Map<string, string[]>;
  /** well (sample or isotype) -> its group */
  of: Map<string, string>;
  notes: string[];
}

/** What a name says besides the staining, for pairing an isotype well with samples. */
function identity(r: LayoutRow) {
  const x = readWellName([r.condition], r.well);
  return {
    who: `${donorKey(r.donor)}\u0000${x.rest.map((w) => w.toLowerCase()).sort().join(' ')}`,
    dyes: x.dyes,
    reagents: x.reagents.filter((v) => v !== 'Isotype'),
  };
}
const within = (a: string[], b: string[]) => a.every((v) => b.includes(v));

/**
 * Wells with the role isotype_only, grouped, and the group of each sample. A group typed by hand (isotype_group, or the
 * well of an isotype well) goes first. Else by name: the same donor and other words, compatible detector dyes, and any
 * further reagent of the isotype well also in the sample; the closest one. None or several: no group, never a guess.
 */
export function pairIsotypes(rows: LayoutRow[]): IsotypePairs {
  const isotypes = rows.filter((r) => r.role === 'isotype_only');
  const wells = new Map<string, string[]>();
  const of = new Map<string, string>();
  const named = new Map<string, string>();
  for (const r of isotypes) {
    // by the words as written: "mIgG1" and "REA control" are two antibodies, not two wells of one
    const key = `${donorKey(r.donor)}\u0000${r.condition.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}`;
    let g = r.isotype_group?.trim() || named.get(key);
    if (!g) named.set(key, (g = `isotype ${r.well}`));
    wells.set(g, [...(wells.get(g) ?? []), r.well]);
    of.set(r.well, g);
  }
  const ids = new Map(isotypes.map((r) => [r.well, identity(r)]));
  const none = new Map<string, string[]>();
  const without = (why: string, w: string) => none.set(why, [...(none.get(why) ?? []), w]);
  for (const r of rows) {
    if (r.role !== 'sample') continue;
    const hand = r.isotype_group?.trim();
    if (hand) {
      const g = wells.has(hand) ? hand : of.get(hand);
      if (g) of.set(r.well, g);
      else without(`no isotype well in the group "${hand}"`, r.well);
      continue;
    }
    if (!isotypes.length) continue;
    const s = identity(r);
    const fit = isotypes.flatMap((i) => {
      const x = ids.get(i.well)!;
      const dyes = within(x.dyes, s.dyes) || within(s.dyes, x.dyes);
      if (x.who !== s.who || !dyes || !within(x.reagents, s.reagents)) return [];
      return [{ g: of.get(i.well)!, score: x.reagents.length * 2 + (x.dyes.length && x.dyes.join() === s.dyes.join() ? 1 : 0) }];
    });
    const best = Math.max(...fit.map((f) => f.score));
    const top = [...new Set(fit.filter((f) => f.score === best).map((f) => f.g))];
    if (top.length === 1) of.set(r.well, top[0]);
    else without(top.length ? `several isotype groups fit (${list(top)})` : 'no isotype well with the same sample, donor and dye in its name', r.well);
  }
  return { wells, of, notes: [...none].map(([why, w]) => `No isotype for ${list(w)}: ${why}. Set isotype_group in the layout table.`) };
}

/** What to say when normalised to isotype wells and some sample has none. */
export function isotypeWarning(rows: LayoutRow[], p: IsotypePairs): string {
  if (!p.wells.size)
    return 'There are no isotype control wells, so net, S/B and log2 S/B against the isotype are empty. In "2. Plate layout" set the role of the isotype wells (sample stained with an isotype antibody instead of the detection antibody) to isotype_only, or write "isotype" into their names.';
  const lacking = rows.filter((r) => r.role === 'sample' && !p.of.has(r.well)).map((r) => r.well);
  return lacking.length ? `No isotype for ${list(lacking)}: their net, S/B and log2 S/B are empty. Set isotype_group in the layout table under "2. Plate layout".` : '';
}

export interface NormalizedRow extends ControlStats {
  /** which control the row is normalised to */
  control: ControlName;
  /** median of each control well */
  control_medians: number[];
  staining: string;
  reporter: string;
  bead: string;
  sample_wells: string;
  blank_wells: string;
  /** replicate medians, in the order of sample_wells */
  medians: number[];
  blank: number;
  events_min: number;
  flags: string;
}

/** One row per staining (replicate group, and its control group) and bead; no pooling. */
export function normalizedRows(reps: Replicate[], control: Control, name: ControlName, reporter: string, L: ControlLimits, extra: (bead: string, stats: ControlStats, reps: Replicate[]) => string[]): NormalizedRow[] {
  const groups = new Map<string, Replicate[]>();
  const controls = new Map<string, Set<string>>();
  for (const r of reps) {
    const k = `${r.staining}\u0000${r.control}\u0000${r.bead}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
    controls.set(r.staining, (controls.get(r.staining) ?? new Set()).add(r.control));
  }
  return [...groups.values()].map((g) => {
    const { staining, bead, control: id } = g[0];
    const c = control.of(id, bead);
    const medians = g.map((r) => r.median);
    const stats = controlStats(medians, c.value, L);
    const flags = [...new Set([...g.flatMap((r) => r.flags.split(';')), ...c.flags, ...extra(bead, stats, g)])].filter(Boolean);
    return {
      staining: controls.get(staining)!.size > 1 ? `${staining} | ${id || `no ${name === 'blank' ? 'blank' : 'isotype'}`}` : staining,
      control: name,
      control_medians: c.medians,
      reporter,
      bead,
      sample_wells: g.map((r) => r.well).join(', '),
      blank_wells: c.wells.join(', '),
      medians,
      blank: c.value,
      ...stats,
      events_min: Math.min(...g.map((r) => r.events)),
      flags: flags.join(';'),
    };
  });
}

type Cell = string | number | null;
const num = (v: number) => (Number.isFinite(v) ? v : null);

/**
 * The long table: one row per staining and bead, every replicate in its own column. Against isotype wells the columns
 * say so, and each isotype well's median is shown beside their mean.
 */
export function normalizedTable(rows: NormalizedRow[], name: ControlName): Cell[][] {
  const N = Math.max(0, ...rows.map((r) => r.medians.length));
  const k = Array.from({ length: N }, (_, i) => i);
  const iso = name === 'isotype wells';
  const c = iso ? Array.from({ length: Math.max(0, ...rows.map((r) => r.control_medians.length)) }, (_, i) => i) : [];
  const at = (v: number[], i: number) => (i < v.length ? num(v[i]) : null);
  return [
    ['staining', 'reporter', 'control', 'bead', 'sample_wells', iso ? 'isotype_wells' : 'blank_wells', ...k.map((i) => `rep${i + 1}`), ...c.map((i) => `isotype${i + 1}`), iso ? 'isotype_mean' : 'blank', ...k.map((i) => `net${i + 1}`), 'net_mean', 'net_sd', 'n', ...k.map((i) => `fold${i + 1}`), 'SB', 'log2SB', 'detected', 'events_min', 'flags'],
    ...rows.map((r) => [r.staining, r.reporter, r.control, r.bead, r.sample_wells, r.blank_wells || null, ...k.map((i) => at(r.medians, i)), ...c.map((i) => at(r.control_medians, i)), num(r.blank), ...k.map((i) => at(r.net, i)), num(r.net_mean), num(r.net_sd), r.n, ...k.map((i) => at(r.fold, i)), num(r.SB), num(r.log2SB), r.detected || null, num(r.events_min), r.flags || null]),
  ];
}

/** Bead x staining matrix of one value, for plotting. */
export function wideTable(rows: NormalizedRow[], value: 'net_mean' | 'SB' | 'log2SB', name: ControlName): Cell[][] {
  const stainings = [...new Set(rows.map((r) => r.staining))];
  const beads = [...new Set(rows.map((r) => r.bead))];
  const at = new Map(rows.map((r) => [`${r.staining}\u0000${r.bead}`, r[value]]));
  return [[`bead (control: ${name})`, ...stainings], ...beads.map((b) => [b, ...stainings.map((s) => num(at.get(`${s}\u0000${b}`) ?? NaN))])];
}
