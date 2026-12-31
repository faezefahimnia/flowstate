// MACSPlex plugin, plate layout from names (decision D1, method v1.5): the staining of each well, its donor, its
// blanks and its replicates read from the tube names of the CytExpert experiment (.xit) or the FCS files. Pure functions.
//
// Rule: a sample is paired with the blanks of the same staining. Nothing is guessed: a sample without exactly one
// matching staining among the blanks gets no blank and is reported.
import type { LayoutRow, Role } from './compute';

/** One well and the names it is known by, best source first (experiment tube name, FCS tube name, file name). */
export interface NamedWell {
  well: string;
  names: string[];
}

export interface WellName {
  /** the name used, without its well and its donor */
  text: string;
  /** "D1", "HD2", "Pat3": the label and the number or letter; "" = none, or several in one name (`donors`) */
  donor: string;
  /** the donor's label; "" for the general ones (donor, D), which say nothing about a group */
  donorLabel: string;
  /** all donors found; more than one is not decided */
  donors: string[];
  role: Role;
  /** detection reagents that are known by name, sorted ("TSPN", "CD143", "Apotracker") */
  reagents: string[];
  /** other CD numbers in the name ("CD235a"): a reagent only when a blank carries the same */
  cds: string[];
  /** reporter dyes ("APC", "AF405") */
  dyes: string[];
  /** what is left: sample, donor, dose */
  rest: string[];
}

export interface AutoLayout {
  rows: LayoutRow[];
  notes: string[];
}

const S = '[^A-Za-z0-9]'; // any separator
const re = (s: string) => new RegExp(s, 'gi');
const L = '(?<![A-Za-z])'; // no letter before
const R = '(?![A-Za-z])'; // no letter after

const REAGENTS: [string, RegExp][] = [
  ['TSPN', re(`${L}CD${S}?9${S}{0,3}(?:CD)?${S}?63${S}{0,3}(?:CD)?${S}?81(?!\\d)`)],
  ['TSPN', re(`${L}(?:pan${S}?)?(?:TSPNs?|tetraspanins?)${R}`)],
  ['CD143', re(`${L}CD${S}?143(?!\\d)`)],
  ['CD143', re(`${L}ACE(?![A-Za-z0-9])`)],
  ['Apotracker', re(`${L}apo${S}?tracker`)],
  ['Apotracker', re(`${L}apo(?:-?15(?!\\d))?${R}`)],
  ['Annexin V', re(`${L}(?:annexin|anx)(?:${S}?(?:V|A5)${R})?`)],
  ['Isotype', re(`${L}(?:isotype|iso|IgG\\d?[ab]?)${R}`)],
];
const DYES: [string, RegExp][] = [
  ['AF405', re(`(?<![A-Za-z0-9])(?:Alexa${S}*(?:Fluor)?${S}*F?|AF|A|F)?${S}?405(?!\\d)`)],
  ['AF405', re(`${L}V450${R}`)],
  ['APC', re(`${L}(?:APC|R660)${R}`)],
];
const CD = re(`${L}CD${S}?(\\d{1,3}[a-z]?)(?![A-Za-z0-9])`);
const UNSTAINED = re(`${L}(?:un${S}?stained|no${S}?stain(?:ing)?)${R}`);
const SETUP = re(`${L}set${S}?up${S}?beads?${R}`);
const NO_SAMPLE = `(?:no|without|w${S}?o|ohne)${S}{0,2}(?:EVs?|samples?|probe)`;
const BLANK = re(`${L}(?:beads?${S}*only|only${S}*beads?|blanks?|blk|leer(?:wert)?|(?:MACSPlex${S}*)?buffer|${NO_SAMPLE})${R}`);
const REPLICATE = re(`${L}(?:replicate|repl|rep)${S}?\\d{1,2}(?!\\d)`);
/** words that say nothing about the staining or the sample */
const NOISE = new Set(
  'macsplex bead beads capture io kit ev evs only control ctrl detection reagent reagents antibody ab stain staining stained well tube plus and with mix combo combination alone fcs'.split(' '),
);

/** donor labels: [label shown, words written out (number or letter follows), short forms (number follows)] */
const DONORS: [string, string, string][] = [
  ['D', 'donor|spender|don', 'D'],
  ['HD', 'healthy[^A-Za-z0-9]?donor|gesunder[^A-Za-z0-9]?spender', 'HD'],
  ['Pat', 'patient(?:in)?|pat', ''],
  ['Subj', 'subject|subj|proband(?:in)?', ''],
];

export interface NameOptions {
  /** more donor labels as used in the names ("HC, MI"); they go before the built-in ones */
  donorLabels?: string;
  /** the names do not carry their wells: a "D4" in well D4 is a donor, only "01-Well-D4" is the well */
  keepWell?: boolean;
}

/** "HC, MI" -> ["HC", "MI"] */
export const splitLabels = (s: string | undefined) => [...new Set((s ?? '').split(/[,;\s]+/).filter(Boolean))];

/** The donors in a name, and the name without them. The first kind of label that is found counts: own, words, short. */
function takeDonors(t: string, own: string[]): { text: string; hits: { id: string; label: string }[] } {
  const id = (label: string, n: string) => `${label}${/^\d+$/.test(n) ? Number(n) : n.toUpperCase()}`;
  const NUM = `(\\d{1,4}[a-z]?|[A-Z]\\d{1,3}|[A-Z])(?![A-Za-z0-9])`;
  const tiers: [string, string][][] = [
    own.map((l) => [own.length > 1 ? l : '', `(?<![A-Za-z0-9])${l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${S}{0,2}(\\d{1,4}[a-z]?)(?![A-Za-z0-9])`]),
    // longest words first: "healthy donor 1" is not "donor 1"
    [...DONORS].sort((a, b) => b[1].length - a[1].length).map(([l, w]) => [l, `${L}(?:${w})${S}{0,2}${NUM}`]),
    DONORS.filter((d) => d[2]).map(([l, , s]) => [l, `(?<![A-Za-z0-9])${s}${S}?(\\d{1,4})(?![A-Za-z0-9])`]),
  ];
  for (const [k, tier] of tiers.entries()) {
    const hits: { id: string; label: string }[] = [];
    let text = t;
    tier.forEach(([label, r], i) => {
      const shown = k === 0 ? own[i] : label;
      text = text.replace(re(r), (_m, n: string) => {
        const h = { id: id(shown, n), label: label === 'D' ? '' : label };
        if (!hits.some((x) => x.id === h.id)) hits.push(h);
        return ' ';
      });
    });
    if (hits.length) return { text, hits };
  }
  return { text: t, hits: [] };
}

const uniq = (v: string[]) => [...new Set(v)].sort();
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const subset = (a: string[], b: string[]) => a.every((x) => b.includes(x));

/** The name without its file ending and its well ("01-Well-A1" -> "", "TSPN_S1_A01.fcs" -> "TSPN_S1"). */
export function withoutWell(name: string, well: string, keepWell = false): string {
  let t = name.replace(/\.(fcs|lmd)$/i, '').trim();
  const m = well.match(/^([A-P])(\d+)$/);
  if (m) {
    const found = [...t.matchAll(new RegExp(`(?<![A-Za-z0-9])(?:(?:\\d{1,3}${S})?well${S}*)${keepWell ? '' : '?'}${m[1]}0{0,2}${m[2]}(?![A-Za-z0-9])`, 'gi'))];
    const last = found[found.length - 1]; // the well usually ends the name; an earlier "A1" may be part of the sample
    if (last) t = `${t.slice(0, last.index)} ${t.slice(last.index! + last[0].length)}`;
  }
  return tidy(t.replace(re(REPLICATE.source), ' '));
}

const tidy = (t: string) =>
  t
    .replace(/^[\s_\-.,;|/]+|[\s_\-.,;|/]+$/g, '')
    .replace(/\s+/g, ' ');

/** What a name says about its well. Only the first name with more than the well itself is used. */
export function readWellName(names: string[], well: string, opt: NameOptions = {}): WellName {
  const whole = names.map((n) => withoutWell(n, well, opt.keepWell)).find((t) => /[A-Za-z0-9]/.test(t)) ?? '';
  const { text: noDonor, hits } = takeDonors(whole, splitLabels(opt.donorLabels));
  const text = tidy(noDonor);
  let t = text;
  const take = (r: RegExp) => {
    const hit = new RegExp(r.source, r.flags).test(t);
    if (hit) t = t.replace(new RegExp(r.source, r.flags), ' ');
    return hit;
  };
  const setup = take(SETUP);
  const unstained = take(UNSTAINED);
  const blank = take(BLANK);
  const reagents = uniq(REAGENTS.filter(([, r]) => take(r)).map(([n]) => n));
  const dyes = uniq(DYES.filter(([, r]) => take(r)).map(([n]) => n));
  const cds = uniq([...t.matchAll(CD)].map((m) => `CD${m[1].toLowerCase()}`));
  t = t.replace(CD, ' ');
  const rest = t.split(new RegExp(`${S}+`)).filter((w) => w && !NOISE.has(w.toLowerCase()));
  const one = hits.length === 1 ? hits[0] : null;
  return { text, donor: one?.id ?? '', donorLabel: one?.label ?? '', donors: hits.map((h) => h.id), role: setup ? 'empty' : blank ? 'blank' : unstained ? 'unstained' : 'sample', reagents, cds, dyes, rest };
}

const stainLabel = (x: { reagents: string[]; dyes: string[] }) => [x.reagents.join(' + '), x.dyes.length ? `(${x.dyes.join(' + ')})` : ''].filter(Boolean).join(' ');

/** Two names that say different stainings (both must name a reagent, or both a dye). */
export function stainingsDiffer(a: WellName, b: WellName): boolean {
  if (a.reagents.length && b.reagents.length && !same(a.reagents, b.reagents)) return true;
  return !!a.dyes.length && !!b.dyes.length && !subset(a.dyes, b.dyes) && !subset(b.dyes, a.dyes);
}

/**
 * The layout of a plate from the names of its wells. `pair` pairs blanks by position; it is used only when no blank
 * names a staining, and only when every blank group then serves one staining.
 */
export function layoutFromNames(
  wells: NamedWell[],
  plannedVolume: number | null,
  pair: (rows: LayoutRow[], by: 'column' | 'row') => LayoutRow[],
  donorLabels = '',
): AutoLayout {
  const notes: string[] = [];
  // rows whose letter is also a donor label ("D4" in well D4): the well only when the other names carry their wells
  const letters = ['D', ...splitLabels(donorLabels)].map((l) => l.toUpperCase());
  const doubtful = (w: string) => letters.includes(w[0]);
  const others = wells.filter((w) => !doubtful(w.well) && withoutWell(w.names[0] ?? '', w.well));
  const carry = others.filter((w) => withoutWell(w.names[0], w.well) !== withoutWell(w.names[0], w.well, true)).length;
  const keepWell = others.length > 0 && carry * 2 < others.length;
  const info = new Map(wells.map((w) => [w.well, readWellName(w.names, w.well, { donorLabels, keepWell: keepWell && doubtful(w.well) })]));
  const I = (r: { well: string }) => info.get(r.well)!;
  const col = (w: string) => Number(w.slice(1));
  const order = (w: string) => (/^[A-P]\d+$/.test(w) ? col(w) * 100 + w.charCodeAt(0) : 1e9);
  let rows: LayoutRow[] = wells
    .map((w) => {
      const x = info.get(w.well)!;
      return {
        well: w.well,
        role: x.role,
        sample_id: x.role === 'sample' || x.role === 'unstained' ? x.rest.join(' ') : '',
        condition: [x.donorLabel, x.text].filter(Boolean).join(' '),
        dose: '',
        replicate_group: '',
        blank_group: '',
        planned_volume_uL: plannedVolume,
        failed: false,
        donor: x.donor,
      };
    })
    .sort((a, b) => order(a.well) - order(b.well));
  const named = (r: LayoutRow) => !!I(r).text || I(r).donors.length > 0;
  const unnamed = rows.filter((r) => !named(r)).map((r) => r.well);
  if (unnamed.length) notes.push(`Only a default name, so nothing is known about the well: ${unnamed.join(', ')}.`);

  const several = rows.filter((r) => I(r).donors.length > 1);
  if (several.length) notes.push(`Several donors in one name, none was used: ${several.map((r) => `${r.well} (${I(r).donors.join(', ')})`).join(', ')}.`);
  const donors = new Set(rows.map((r) => r.donor).filter(Boolean));
  const without = rows.filter((r) => r.role === 'sample' && named(r) && !r.donor && I(r).donors.length < 2).map((r) => r.well);
  if (donors.size && without.length) notes.push(`No donor in the name: ${without.join(', ')}. Not in the donor table.`);

  // replicates: wells of one donor with the same name; a name used in several plate columns with 2 or more wells each is split by
  // column (as before v1.4)
  const byName = new Map<string, LayoutRow[]>();
  for (const r of rows) {
    if (r.role === 'blank' || r.role === 'empty' || !named(r)) continue;
    const k = [...I(r).donors, I(r).text].join(' ').toLowerCase().split(new RegExp(`${S}+`)).filter(Boolean).join(' ');
    byName.set(k, [...(byName.get(k) ?? []), r]);
  }
  for (const g of byName.values()) {
    const cols = new Map<number, number>();
    for (const r of g) cols.set(col(r.well), (cols.get(col(r.well)) ?? 0) + 1);
    const split = cols.size > 1 && [...cols.values()].every((n) => n >= 2);
    const name = [I(g[0]).donors.join('+'), I(g[0]).text].filter(Boolean).join(' ');
    for (const r of g) r.replicate_group = split ? `${name} | col ${col(r.well)}` : name;
    if (split) notes.push(`"${name}" is in ${cols.size} plate columns: each column is one replicate group.`);
  }

  // "S1 TSPN 1", "S1 TSPN 2": replicates or donors? Not decided here
  const numbered = new Map<string, string[]>();
  for (const [k, g] of byName) {
    const m = g.length === 1 ? k.match(/^(.*\S) \d{1,2}$/) : null;
    if (m) numbered.set(m[1], [...(numbered.get(m[1]) ?? []), g[0].well]);
  }
  const open = [...numbered.values()].filter((w) => w.length > 1).flat();
  if (open.length)
    notes.push(`Names that differ only in a last number are kept as different samples: ${open.join(', ')}. For replicates use the same name or "rep1", "rep2".`);

  // blanks
  const blanks = rows.filter((r) => r.role === 'blank');
  const samples = rows.filter((r) => r.role === 'sample' && named(r));
  if (!blanks.length) {
    if (samples.length) notes.push('No blank well found in the names (blank, beads only, buffer, no EV): no blank subtraction.');
    return { rows, notes };
  }
  const blankCds = new Set(blanks.flatMap((b) => I(b).cds));
  const sampleWords = new Set(samples.flatMap((r) => I(r).rest.map((w) => w.toLowerCase())));
  interface Kind {
    reagents: string[];
    dyes: string[];
    words: string[];
    name: string;
  }
  // a CD number is a reagent only when a blank names it: "CD4 T cells" is a sample, "blank CD235a" a staining
  const kindOf = (r: LayoutRow): Kind => {
    const x = I(r);
    const reagents = uniq([...x.reagents, ...x.cds.filter((c) => blankCds.has(c))]);
    // other words count for a blank when samples use them too ("blank TSPN donor3"), not single numbers
    const words = uniq(x.rest.map((w) => w.toLowerCase()).filter((w) => r.role !== 'blank' || (sampleWords.has(w) && !/^\d+$/.test(w))));
    // a blank that names a donor is only for that donor
    words.push(...x.donors.map((d) => d.toLowerCase()));
    return { reagents, dyes: x.dyes, words, name: ['blank', stainLabel({ reagents, dyes: x.dyes }), r.role === 'blank' ? words.join(' ') : ''].filter(Boolean).join(' ') };
  };
  const kinds = new Map<string, Kind>();
  for (const b of blanks) kinds.set(kindOf(b).name, kindOf(b));
  const stainOf = (r: LayoutRow) => stainLabel(kindOf(r));

  if ([...kinds.keys()].every((k) => k === 'blank')) {
    // no blank names a staining
    const stains = uniq(samples.map(stainOf));
    if (stains.length === 1 && stains[0]) rows = rows.map((r) => (r.role === 'blank' || samples.includes(r) ? { ...r, blank_group: `blank ${stains[0]}` } : r));
    else {
      const clean = (by: 'column' | 'row') => {
        const p = pair(rows, by);
        const s = p.filter((r) => r.role === 'sample' && named(r));
        const groups = new Map<string, Set<string>>();
        for (const r of s) groups.set(r.blank_group, (groups.get(r.blank_group) ?? new Set()).add(stainOf(r)));
        return s.every((r) => r.blank_group) && [...groups.values()].every((g) => g.size === 1) ? p : null;
      };
      const byCol = clean('column');
      const p = byCol ?? clean('row');
      if (p) {
        rows = p.map((r) => (r.role === 'sample' || r.role === 'blank' ? r : { ...r, blank_group: '' }));
        notes.push(`The blank names do not say a staining: blanks were paired by position (same plate ${byCol ? 'column' : 'row'}). Check them.`);
      } else notes.push(`The blank names do not say a staining and the position is not clear: no blank was assigned (${blanks.map((b) => b.well).join(', ')}).`);
    }
    return { rows, notes };
  }

  const missing = new Map<string, string[]>();
  const unclear = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, k: string, w: string) => m.set(k, [...(m.get(k) ?? []), w]);
  const used = new Set<string>();
  for (const r of rows) {
    if (r.role === 'blank') r.blank_group = kindOf(r).name;
    if (r.role !== 'sample' || !named(r)) continue;
    const s = kindOf(r);
    const dyeScore = (k: Kind) => (same(k.dyes, s.dyes) ? 2 : !k.dyes.length || !s.dyes.length ? 1 : subset(k.dyes, s.dyes) || subset(s.dyes, k.dyes) ? 0 : -1);
    const fit = [...kinds.values()].filter((k) => same(k.reagents, s.reagents) && dyeScore(k) >= 0 && subset(k.words, s.words)).map((k) => ({ k, v: k.words.length * 10 + dyeScore(k) }));
    const best = Math.max(...fit.map((f) => f.v));
    const top = fit.filter((f) => f.v === best);
    if (top.length === 1) {
      r.blank_group = top[0].k.name;
      used.add(top[0].k.name);
    } else if (!top.length) add(missing, stainOf(r) || 'no staining in the name', r.well);
    else add(unclear, `${stainOf(r)}: ${top.map((x) => x.k.name).join(' or ')}`, r.well);
  }
  for (const [k, w] of missing) notes.push(`No blank for ${k}: ${w.join(', ')}. Not blank-subtracted.`);
  for (const [k, w] of unclear) notes.push(`Several blanks fit ${k} (${w.join(', ')}). Not blank-subtracted.`);
  const idle = [...kinds.keys()].filter((k) => !used.has(k));
  if (idle.length) notes.push(`Blanks without samples: ${idle.join(', ')}.`);
  return { rows, notes };
}
