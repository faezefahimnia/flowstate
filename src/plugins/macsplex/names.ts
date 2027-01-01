// MACSPlex plugin, plate layout from names (decision D1, method v1.7): the staining of each well, its donor, its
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
  /** what makes two names the same: staining (in any order) and the other words, with signs ("LPS+" is not "LPS-") */
  key: string;
  /** "buffer" in a name with other words: read as a sample, and reported */
  bufferWord: boolean;
  /** lower-case "d7": a day or a donor; not read as a donor, and reported */
  dayLike: string[];
  /** the donor's label; "" for the general ones (donor, D), which say nothing about a group */
  donorLabel: string;
  /** all donors found; more than one is not decided */
  donors: string[];
  role: Role;
  /** detection reagents that are known by name, sorted ("TSPN", "CD143", "Apotracker") */
  reagents: string[];
  /** other CD numbers in the name ("CD235a"): a reagent only when a blank carries the same */
  cds: string[];
  /** an isotype word that may describe the sample ("IgG depleted"): read as a sample, and reported */
  isotypeUnsure: boolean;
  /** reporter dyes ("APC", "AF405") */
  dyes: string[];
  /** what is left: sample, donor, dose */
  rest: string[];
}

export interface AutoLayout {
  rows: LayoutRow[];
  notes: string[];
  /** no name says blank: the first well of each staining was taken (v1.7) */
  byPosition?: boolean;
  /** the notes that only say how the blanks were found: they no longer apply when blank wells are chosen by position */
  blankNotes?: string[];
  /** words that stopped "first well of each staining" (the plate has its shape); nothing was applied */
  unrecognised?: string[];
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
  ['Apotracker', re(`${L}apo${S}?tra${R}`)], // "Apotra"; not "apotransferrin"
  ['Apotracker', re(`${L}apo(?:-?15(?!\\d))?${R}`)],
  ['Annexin V', re(`${L}(?:annexin|anx|ann(?=${S}?V${R}))(?:${S}?(?:V|A5)${R})?`)],
  ['Duramycin', re(`${L}du(?:e)?ra(?:mycin)?${R}`)],
  // streptavidin with a dye and nothing else; not "SA1" (a sample)
  ['SA', re(`${L}(?:streptavidin${R}|SA(?=${S}|4\\d\\d|6\\d\\d|$))`)],
  ['Isotype', re(`${L}(?:isotype|iso|(?:m${S}?)?IgG\\d?[ab]?)${R}`)],
  ['Isotype', re(`${L}REA${S}?(?:control|ctrl)${R}`)],
];
const DYES: [string, RegExp][] = [
  ['AF405', re(`(?<![A-Za-z0-9])(?:Alexa${S}*(?:Fluor)?${S}*F?|AF|A|F)?${S}?405(?!\\d)`)],
  ['AF405', re(`${L}V450${R}`)],
  // read in the APC channel too; the lookbehind also allows "APO647"
  ['AF647', re(`(?<![A-Za-z0-9])(?:Alexa${S}*(?:Fluor)?${S}*F?|AF|A|F)?${S}?647(?!\\d)`)],
  ['APC', re(`${L}(?:APC|R660)${R}`)],
];
const CD = re(`${L}CD${S}?(\\d{1,3}[a-z]?)(?![A-Za-z0-9])`);
const UNSTAINED = re(`${L}(?:un${S}?stained|no${S}?stain(?:ing)?)${R}`);
const SETUP = re(`${L}set${S}?up${S}?beads?${R}`);
const NO_SAMPLE = `(?:no|without|w${S}?o|ohne)${S}{0,2}(?:EVs?|samples?|probe)`;
const BLANK = re(`${L}(?:(?:beads?${S}*only|only${S}*beads?|blanks?|blk|leer(?:wert|kontrolle|probe)?|MACSPlex${S}*(?:buffer|puffer)|${NO_SAMPLE})${R}|blank(?=TSPN|CD\\d|Apo|APC))`);
/** a blank only when nothing else names a sample: "buffer TSPN", but not "D1 PBS buffer TSPN" */
const BUFFER = re(`${L}(?:buffer|puffer)${R}`);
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
  /** the names do not carry their wells: a "D4" in well D4 is a donor (or a sample), only "01-Well-D4" is the well */
  keepWell?: boolean;
}

/** "HC, MI" -> ["HC", "MI"] */
export const splitLabels = (s: string | undefined) => [...new Set((s ?? '').split(/[,;\s]+/).filter(Boolean))];

/** The words of a name. Signs that carry meaning stay: "LPS+", "LPS-", "<200", "1.5"; letters of any alphabet. */
function wordsOf(t: string): string[] {
  const A = '[\\p{L}\\p{N}]';
  return t
    .normalize('NFKC')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/(\d),(?=\d)/g, '$1.')
    .replace(new RegExp(`(?<=${A})\\+(?=${A})|&`, 'gu'), ' + ')
    .replace(new RegExp(`(?<=${A})-(?=${A})`, 'gu'), ' ')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
    .replace(/[^\p{L}\p{N}+\-<>=.%~]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (/^(?:plus|and|und)$/i.test(w) ? '+' : w));
}
const isWord = (w: string) => /[\p{L}\p{N}]/u.test(w);

/** Cut a part out of a name with one separator directly at it ("TSPN-A1" -> "TSPN"; "LPS- A1" -> "LPS-"). */
const cut = (t: string, from: number, to: number) => `${t.slice(0, from).replace(/[-_.,;|/]$/, '')} ${t.slice(to).replace(/^[-_.,;|/]/, '')}`;
const cutAll = (t: string, r: RegExp, hit: (m: RegExpMatchArray) => void = () => {}) => {
  const found = [...t.matchAll(new RegExp(r.source, r.flags))];
  found.forEach(hit);
  return found.reverse().reduce((s, m) => cut(s, m.index!, m.index! + m[0].length), t);
};

/** "D01", "d1", "Donor 1" -> one key, to compare donors typed by hand */
export const donorKey = (d: string) =>
  d
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '')
    .replace(/^(?:donor|spender)(?=.)/, 'd')
    .replace(/(?<!\d)0+(?=\d)/g, '');

/** The donors in a name, and the name without them. The first kind of label that is found counts: own, words, short. */
function takeDonors(t: string, own: string[]): { text: string; hits: { id: string; label: string }[] } {
  const id = (label: string, n: string) => `${label}${/^\d+$/.test(n) ? Number(n) : n.toUpperCase()}`;
  const NUM = `(\\d{1,4}[a-z]?|[A-Z]\\d{1,3}|[A-Z])(?![A-Za-z0-9])`;
  const tiers: [string, string][][] = [
    own.map((l) => [l, `(?<![A-Za-z0-9])${l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}${S}{0,2}(\\d{1,4}[a-z]?)(?![A-Za-z0-9])`]),
    // longest words first: "healthy donor 1" is not "donor 1"
    [...DONORS].sort((a, b) => b[1].length - a[1].length).map(([l, w]) => [l, `${L}(?:${w})${S}{0,2}${NUM}`]),
    // "d7" can be a day: the short form of donor is a capital D
    DONORS.filter((d) => d[2]).map(([l, , s]) => [l, `(?<![A-Za-z0-9])${s}${S}?(\\d{1,4})(?![A-Za-z0-9])`]),
  ];
  for (const [k, tier] of tiers.entries()) {
    const hits: { id: string; label: string }[] = [];
    let text = t;
    tier.forEach(([label, r], i) => {
      const pattern = k === 2 && label === 'D' ? new RegExp(r, 'g') : re(r);
      const shown = k === 0 ? own[i] : label;
      text = cutAll(text, pattern, (m) => {
        const h = { id: id(shown, m[1]), label: label === 'D' ? '' : label };
        if (!hits.some((x) => x.id === h.id)) hits.push(h);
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
  // CytExpert's own form "01-TSPN APO-A1": plate number, name, well
  const full = m && t.match(new RegExp(`^\\d{2}-(?:(.*?)[\\s-]*)??(?:Well)?-${m[1]}0?${m[2]}$`, 'i'));
  if (full) t = full[1] ?? '';
  else if (m) {
    const found = [...t.matchAll(new RegExp(`(?<![A-Za-z0-9])(?:(?:\\d{1,3}${S})?well${S}*)${keepWell ? '' : '?'}${m[1]}0{0,2}${m[2]}(?![A-Za-z0-9])`, 'gi'))];
    const last = found[found.length - 1]; // the well usually ends the name; an earlier "A1" may be part of the sample
    if (last) t = cut(t, last.index!, last.index! + last[0].length);
  }
  return tidy(cutAll(t, REPLICATE));
}

const tidy = (t: string) =>
  t
    // separators at the ends; a "-" at a word is kept ("LPS-", "-LPS")
    .replace(/^(?:[\s_.,;|/]|-(?=[\s_-]|$))+|(?:[\s_.,;|/]|(?<=^|[\s_-])-)+$/g, '')
    .replace(/\s+/g, ' ');

/** Staining and words of a text (a name without its well and donor, or a condition typed by hand). */
function readText(text: string) {
  let t = text;
  const GAP = '\u0001'; // where a staining stood
  const take = (r: RegExp) => {
    const hit = new RegExp(r.source, r.flags).test(t);
    if (hit) t = t.replace(new RegExp(r.source, r.flags), ` ${GAP} `.trim());
    return hit;
  };
  const setup = take(SETUP);
  const unstained = take(UNSTAINED);
  const blank = take(BLANK);
  let reagents = uniq(REAGENTS.filter(([n, r]) => n !== 'SA' && take(r)).map(([n]) => n));
  // streptavidin is a staining only when it stands alone; beside another one it is the carrier of the dye, or initials
  if (!reagents.length && !/(?<![A-Za-z0-9])CD\s?\d/i.test(t) && take(REAGENTS.find(([n]) => n === 'SA')![1])) reagents = ['SA'];
  const dyes = uniq(DYES.filter(([, r]) => take(r)).map(([n]) => n));
  // a sign between two stainings, or directly at one, only joins them ("TSPN+Apo", "TSPN + Apo", "LPS+TSPN")
  const J = '[+\\-&/,]';
  t = t
    .replace(new RegExp(`(?<=${GAP})\\s*${J}\\s*(?=${GAP})`, 'g'), ' ')
    .replace(new RegExp(`${J}(?=${GAP})|(?<=${GAP})${J}|(?<=^|\\s)${J}\\s+(?=${GAP})`, 'g'), ' ')
    .replaceAll(GAP, ' ');
  const buffer = take(BUFFER);
  if (buffer) t = t.replaceAll(GAP, ' ');
  const words = wordsOf(t);
  const cds = uniq([...t.matchAll(CD)].map((m) => `CD${m[1].toLowerCase()}`));
  const rest = wordsOf(t.replace(CD, ' ')).filter((w) => isWord(w) && !NOISE.has(w.toLowerCase()));
  const key = [setup && 'setup', unstained && 'unstained', blank && 'blank', buffer && 'buffer', reagents.join('+'), dyes.join('+'), ...words]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return { setup, unstained, blank, buffer, reagents, dyes, cds, rest, key };
}

/** What makes two conditions the same: the stainings in any order, and the other words in theirs. */
export const conditionKey = (condition: string) => readText(condition).key;

/** The name that is used: the first with more than the well itself. */
const informative = (names: string[], well: string) => names.find((n) => /[\p{L}\p{N}]/u.test(withoutWell(n, well))) ?? '';

/** What a name says about its well. Only the first name with more than the well itself is used. */
export function readWellName(names: string[], well: string, opt: NameOptions = {}): WellName {
  const { text: noDonor, hits } = takeDonors(withoutWell(informative(names, well), well, opt.keepWell), splitLabels(opt.donorLabels));
  const text = tidy(noDonor);
  const x = readText(text);
  const one = hits.length === 1 ? hits[0] : null;
  // "buffer" alone (with a staining) is a blank; with a donor or other words it is a sample in buffer
  const other = hits.length > 0 || x.cds.length > 0 || x.rest.some((w) => !/^\d+$/.test(w));
  const blank = x.blank || (x.buffer && !other);
  // an isotype control well: the word "isotype", or another isotype name where no detection antibody is named and
  // nothing says that the sample was depleted of IgG
  const iso = x.reagents.includes('Isotype');
  const isoClear = /isotype|iso[\s_-]*(?:control|ctrl)/i.test(text) || (!x.reagents.some((r) => r === 'TSPN' || r === 'CD143') && !/deplet|free|remov/i.test(text));
  return {
    text,
    key: x.key,
    bufferWord: x.buffer && !blank,
    dayLike: hits.length ? [] : uniq([...text.matchAll(/(?<![A-Za-z0-9])d[ _-]?\d{1,3}(?![A-Za-z0-9])/g)].map((m) => m[0])),
    donor: one?.id ?? '',
    donorLabel: one?.label ?? '',
    donors: hits.map((h) => h.id),
    role: x.setup ? 'empty' : blank ? 'blank' : x.unstained ? 'unstained' : iso && isoClear ? 'isotype_only' : 'sample',
    isotypeUnsure: iso && !isoClear && !blank,
    reagents: x.reagents,
    cds: x.cds,
    dyes: x.dyes,
    rest: x.rest,
  };
}

/** antibodies read in APC unless the name gives them another dye */
const APC_ANTIBODIES = ['TSPN', 'CD143'];

/**
 * Which dye a name gives each detection reagent. A dye belongs to the reagent right before it ("Apo 405"), else to the
 * one right after it ("405 Apo"): between them only separators and words that say nothing, no "+" or "and".
 */
export function reagentDyes(text: string): { reagent: string; dyes: string[] }[] {
  const spans = (list: [string, RegExp][], t: string) =>
    list.flatMap(([name, r]) =>
      [...t.matchAll(new RegExp(r.source, r.flags))].map((m) => {
        // a dye match may begin with the sign before it
        const lead = m[0].length - m[0].replace(/^[^A-Za-z0-9]+/, '').length;
        return { name, from: m.index! + lead, to: m.index! + m[0].length };
      }),
    );
  let found = spans(REAGENTS.filter(([n]) => n !== 'SA'), text);
  if (!found.length) found = spans(REAGENTS.filter(([n]) => n === 'SA'), text);
  // the reagent words are masked, so that "apo405" gives the dye
  const masked = found.reduce((t, s) => t.slice(0, s.from) + '\u0001'.repeat(s.to - s.from) + t.slice(s.to), text);
  const dyes = new Map<string, Set<string>>(found.map((s) => [s.name, new Set<string>()]));
  const joins = (from: number, to: number) =>
    wordsOf(masked.slice(from, to).replace(/[+&,/]/g, ' and ').replaceAll('\u0001', ' ')).every((w) => !isWord(w) ? w !== '+' : NOISE.has(w.toLowerCase()));
  for (const d of spans(DYES, masked)) {
    const before = found.filter((s) => s.to <= d.from).sort((a, b) => b.to - a.to)[0];
    const after = found.filter((s) => s.from >= d.to).sort((a, b) => a.from - b.from)[0];
    const owner = before && joins(before.to, d.from) ? before : after && joins(d.to, after.from) ? after : undefined;
    if (owner) dyes.get(owner.name)!.add(d.name);
  }
  return [...dyes].map(([reagent, v]) => ({ reagent, dyes: [...v] }));
}

/**
 * Of a name whose dyes are all read in another detector than `channelDye`: can anything in it still be read there?
 * 'yes' an antibody that is APC by default; 'unsaid' only reagents whose dye the name does not give (listed); 'no'.
 */
export function readableBeside(text: string, channelDye: string): { read: 'yes' | 'unsaid' | 'no'; unsaid: string[] } {
  const r = reagentDyes(text).filter((x) => !x.dyes.length);
  if (channelDye === 'APC' && r.some((x) => APC_ANTIBODIES.includes(x.reagent))) return { read: 'yes', unsaid: [] };
  const unsaid = r.filter((x) => !APC_ANTIBODIES.includes(x.reagent)).map((x) => x.reagent);
  return { read: unsaid.length ? 'unsaid' : 'no', unsaid };
}

const stainLabel = (x: { reagents: string[]; dyes: string[] }) => [x.reagents.join(' + '), x.dyes.length ? `(${x.dyes.join(' + ')})` : ''].filter(Boolean).join(' ');

/**
 * Stainings the reagent list does not know, as the blanks of a plate name them: the CD numbers of blanks, and the words
 * of blanks without a known reagent that samples use too ("blank lactadherin").
 */
export function stainWords(infos: WellName[]): Set<string> {
  const blanks = infos.filter((x) => x.role === 'blank');
  const used = new Set(infos.filter((x) => x.role === 'sample').flatMap((x) => x.rest.map((w) => w.toLowerCase())));
  return new Set([
    ...blanks.flatMap((b) => b.cds),
    ...blanks.filter((b) => !b.reagents.length && !b.cds.length).flatMap((b) => b.rest.map((w) => w.toLowerCase()).filter((w) => used.has(w) && !/^[\d.]+$/.test(w))),
  ]);
}

/** Two names that say different stainings (both must name a reagent, or both a dye); `known`: see stainWords. */
export function stainingsDiffer(a: WellName, b: WellName, known: Set<string> = new Set()): boolean {
  const all = (x: WellName) => uniq([...x.reagents, ...x.cds.filter((c) => known.has(c)), ...x.rest.map((w) => w.toLowerCase()).filter((w) => known.has(w))]);
  const [ra, rb] = [all(a), all(b)];
  if (ra.length && rb.length && !same(ra, rb)) return true;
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
  firstIsBlank = true,
): AutoLayout {
  const notes: string[] = [];
  // do the names carry their wells? "C1 TSPN" in well C1 is sample C1 when the other names do not. File names are asked
  // separately; rows whose letter is also a donor label ("D4" in well D4) have no vote
  const own = splitLabels(donorLabels);
  const letters = ['D', ...own].map((l) => l.toUpperCase());
  const isFile = (n: string) => /\.(fcs|lmd)$/i.test(n);
  const carries = (file: boolean) => {
    const mine = wells.map((w) => ({ well: w.well, n: informative(w.names, w.well) })).filter((w) => w.n && isFile(w.n) === file);
    const clear = mine.filter((w) => !letters.includes(w.well[0]));
    const vote = clear.length ? clear : mine;
    return vote.filter((w) => withoutWell(w.n, w.well) !== withoutWell(w.n, w.well, true)).length * 2 >= vote.length;
  };
  const inTubes = carries(false);
  const inFiles = carries(true);
  const info = new Map(
    wells.map((w) => [w.well, readWellName(w.names, w.well, { donorLabels, keepWell: !(isFile(informative(w.names, w.well)) ? inFiles : inTubes) })]),
  );
  // the label of a donor group stays in the condition; a single own label only when there are other donors to tell apart
  const labels = new Set([...info.values()].filter((x) => x.donor).map((x) => x.donorLabel));
  const group = (x: WellName) => (own.length === 1 && x.donorLabel === own[0] && labels.size < 2 ? '' : x.donorLabel);
  const I = (r: { well: string }) => info.get(r.well)!;
  const col = (w: string) => Number(w.slice(1));
  const order = (w: string) => (/^[A-P]\d+$/.test(w) ? col(w) * 100 + w.charCodeAt(0) : 1e9);
  let rows: LayoutRow[] = wells
    .map((w) => {
      const x = info.get(w.well)!;
      return {
        well: w.well,
        role: x.role,
        sample_id: x.role === 'sample' || x.role === 'unstained' || x.role === 'isotype_only' ? x.rest.join(' ') : '',
        condition: [group(x), x.text].filter(Boolean).join(' '),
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

  const isotypes = rows.filter((r) => r.role === 'isotype_only').map((r) => r.well);
  if (isotypes.length) notes.push(`Read as isotype control wells (role isotype_only) by their names: ${isotypes.join(', ')}.`);
  const unsure = rows.filter((r) => I(r).isotypeUnsure).map((r) => r.well);
  if (unsure.length) notes.push(`An isotype word beside a detection antibody or a depletion, read as a sample: ${unsure.join(', ')}. For an isotype control well set the role isotype_only.`);

  const several = rows.filter((r) => I(r).donors.length > 1);
  if (several.length) notes.push(`Several donors in one name, none was used: ${several.map((r) => `${r.well} (${I(r).donors.join(', ')})`).join(', ')}.`);
  const donors = new Set(rows.map((r) => r.donor).filter(Boolean));
  const without = rows.filter((r) => r.role === 'sample' && named(r) && !r.donor && I(r).donors.length < 2).map((r) => r.well);
  if (donors.size && without.length) notes.push(`No donor in the name: ${without.join(', ')}. Not in the donor table.`);

  const days = rows.filter((r) => I(r).dayLike.length);
  if (days.length)
    notes.push(`Lower-case "${uniq(days.flatMap((r) => I(r).dayLike)).join('", "')}" can be a day and is not read as a donor (${days.map((r) => r.well).join(', ')}). For donors write "D7" or "Donor7", or set "d" as own donor label.`);
  if (donors.has('D0')) notes.push('"D0" was read as a donor. If D0, D7 are days, write them as "day0", "day7" and give the donor as "Donor1".');
  const inBuffer = rows.filter((r) => I(r).bufferWord && r.role === 'sample').map((r) => r.well);
  if (inBuffer.length) notes.push(`"buffer" with a donor or other words is read as a sample, not as a blank: ${inBuffer.join(', ')}. Write "blank" for blanks.`);

  /**
   * The first well of every staining, when the plate is built that way: every name is known detection reagents and nothing
   * else (no sample, donor or other word), each staining has one name, in unbroken runs of 4 or more wells (beads only and 3
   * replicates) along a row or a column. Null for anything else: runs of 3 are more likely 3 replicates.
   */
  function firstWells(anyWords = false): Map<LayoutRow, string> | null {
    const groups = [...byName.values()];
    if (!groups.length || donors.size || rows.some((r) => (r.role !== 'sample' && r.role !== 'isotype_only') || !named(r) || !/^[A-P]\d+$/.test(r.well))) return null;
    const stains = groups.map((g) => stainLabel(I(g[0])) || I(g[0]).key);
    if (!anyWords && new Set(stains).size !== stains.length) return null;
    if (!anyWords && groups.some((g) => !I(g[0]).reagents.length || I(g[0]).rest.some((w) => !/^CD$/i.test(w)))) return null;
    const out = new Map<LayoutRow, string>();
    for (const g of groups) {
      const down = new Set(g.map((r) => col(r.well))).size === 1;
      const line = (r: LayoutRow) => (down ? col(r.well) : r.well.charCodeAt(0));
      const pos = (r: LayoutRow) => (down ? r.well.charCodeAt(0) : col(r.well));
      const s = [...g].sort((a, b) => line(a) - line(b) || pos(a) - pos(b));
      const runs: LayoutRow[][] = [];
      s.forEach((r, i) => (i && line(r) === line(s[i - 1]) && pos(r) - pos(s[i - 1]) === 1 ? runs[runs.length - 1].push(r) : runs.push([r])));
      // isotype wells often have no blank of their own: a short run of them is left as it is
      if (runs.some((r) => r.length < 4)) {
        if (g.every((r) => r.role === 'isotype_only')) continue;
        return null;
      }
      for (const r of runs) out.set(r[0], `blank ${I(r[0]).text}`);
    }
    return out;
  }

  // replicates: wells of one donor with the same name; a name used in several plate columns with 2 or more wells each is split by
  // column (as before v1.4)
  const byName = new Map<string, LayoutRow[]>();
  for (const r of rows) {
    if (r.role === 'blank' || r.role === 'empty' || !named(r)) continue;
    const k = [...I(r).donors, I(r).key].join(' ').toLowerCase();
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
  for (const g of byName.values()) {
    const k = [...I(g[0]).donors, ...wordsOf(I(g[0]).text)].join(' ').toLowerCase();
    const m = g.length === 1 ? k.match(/^(.*\S) \d{1,2}$/) : null;
    if (m) numbered.set(m[1], [...(numbered.get(m[1]) ?? []), g[0].well]);
  }
  const open = [...numbered.values()].filter((w) => w.length > 1).flat();
  if (open.length)
    notes.push(`Names that differ only in a last number are kept as different samples: ${open.join(', ')}. For replicates use the same name or "rep1", "rep2".`);

  const blankNotes: string[] = [];
  const blankNote = (n: string) => (notes.push(n), blankNotes.push(n));

  // no name says blank: many plates start each staining with its beads-only well ("TSPN" in A1 to A4, A1 without EVs)
  if (firstIsBlank && !rows.some((r) => r.role === 'blank')) {
    const first = firstWells();
    if (first) {
      for (const [r, name] of first) Object.assign(r, { role: 'blank', replicate_group: '', sample_id: '', blank_group: name });
      const withBlank = new Set([...first.values()]);
      for (const g of byName.values()) for (const r of g) if (r.role !== 'blank' && withBlank.has(`blank ${I(r).text}`)) r.blank_group = `blank ${I(r).text}`;
      blankNote(
        `No name says "blank". The first well of each staining was taken as its beads-only well, by position: ${[...first.keys()].map((r) => r.well).join(', ')}. Compare with the bench sheet, or write "Blank" into these names.`,
      );
      return { rows, notes, blankNotes, byPosition: true };
    }
  }

  // blanks
  const blanks = rows.filter((r) => r.role === 'blank');
  const samples = rows.filter((r) => r.role === 'sample' && named(r));
  if (!blanks.length) {
    if (samples.length) blankNote('No blank well found in the names (blank, beads only, buffer, no EV). Choose them under "Beads-only (blank) wells", or write "Blank" into their names.');
    // the plate has the shape of "first well of each staining", but a name has a word that is not known: name it
    const words = firstIsBlank && firstWells(true) ? uniq([...byName.values()].flatMap((g) => I(g[0]).rest.filter((w) => !/^CD$/i.test(w)))) : [];
    return { rows, notes, blankNotes, ...(words.length ? { unrecognised: words } : {}) };
  }
  const blankCds = new Set(blanks.flatMap((b) => I(b).cds));
  const unknownStains = stainWords(rows.map(I));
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
        blankNote(`The blank names do not say a staining: blanks were paired by position (same plate ${byCol ? 'column' : 'row'}). Check them.`);
      } else blankNote(`The blank names do not say a staining and the position is not clear: no blank was assigned (${blanks.map((b) => b.well).join(', ')}).`);
    }
    return { rows, notes, blankNotes };
  }

  const missing = new Map<string, string[]>();
  const unclear = new Map<string, string[]>();
  const add = (m: Map<string, string[]>, k: string, w: string) => m.set(k, [...(m.get(k) ?? []), w]);
  const used = new Set<string>();
  for (const r of rows) {
    if (r.role === 'blank') r.blank_group = kindOf(r).name;
    if ((r.role !== 'sample' && r.role !== 'isotype_only') || !named(r)) continue;
    const s = kindOf(r);
    const dyeScore = (k: Kind) => (same(k.dyes, s.dyes) ? 2 : !k.dyes.length || !s.dyes.length ? 1 : subset(k.dyes, s.dyes) || subset(s.dyes, k.dyes) ? 0 : -1);
    const fit = [...kinds.values()].filter((k) => same(k.reagents, s.reagents) && dyeScore(k) >= 0 && subset(k.words, s.words) && subset(s.words.filter((w) => unknownStains.has(w)), k.words)).map((k) => ({ k, v: k.words.length * 10 + dyeScore(k) }));
    const best = Math.max(...fit.map((f) => f.v));
    const top = fit.filter((f) => f.v === best);
    if (top.length === 1) {
      r.blank_group = top[0].k.name;
      used.add(top[0].k.name);
    } else if (!top.length) add(missing, [stainOf(r), ...s.words.filter((w) => unknownStains.has(w))].filter(Boolean).join(' + ') || 'no staining in the name', r.well);
    else add(unclear, `${stainOf(r)}: ${top.map((x) => x.k.name).join(' or ')}`, r.well);
  }
  for (const [k, w] of missing) blankNote(`No blank for ${k}: ${w.join(', ')}. Not blank-subtracted.`);
  for (const [k, w] of unclear) blankNote(`Several blanks fit ${k} (${w.join(', ')}). Not blank-subtracted.`);
  const idle = [...kinds.keys()].filter((k) => !used.has(k));
  if (idle.length) blankNote(`Blanks without samples: ${idle.join(', ')}.`);
  return { rows, notes, blankNotes };
}
