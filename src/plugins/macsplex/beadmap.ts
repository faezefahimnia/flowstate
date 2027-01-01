// MACSPlex plugin: the bead map as a whole (pure functions). Three questions are answered here: are the gate names in
// the order the kit's datasheet gives (BEAD_CODES), which one common shift of all bead gates holds the most single
// beads, and do the gates of the plate fit a given well. Events are raw (linear) values of the single beads; shifts
// are in decades (log10), where a common shift is one factor per axis, so polygon edges stay straight.
import { pointInPolygon } from '../../core/gating';
import { BEAD_CODES, MAP_LIMITS } from './beads';
import { ALIGN, DEFAULT_LIMITS, polygonCentroid } from './compute';

export interface BeadPolygon {
  name: string;
  /** raw (linear) values: [FITC, PE] */
  points: [number, number][];
}

export type MapLimits = typeof MAP_LIMITS;
export { MAP_LIMITS };

const RANGE = 0.3; // largest shift searched, decades
const STEP = 0.01; // search step, decades
const SUB = 2; // raster cells per search step
const CELL = STEP / SUB;
const K = Math.round(RANGE / STEP);
const AWAY = 0.15; // a rival optimum is further than this from the best one, decades
const POPULATED = 5; // events a gate needs to count as populated
const ROUNDS = 20; // most rounds of the joint per-bead step
const GUARD = 0.5; // largest own move of a bead, as a share of the distance to its nearest neighbour

const logc = (v: number) => Math.log10(Math.max(v, 1));
const logCentre = (p: BeadPolygon) => polygonCentroid(p.points.map(([x, y]) => [logc(x), logc(y)]));

// ------------------------------------------------------------------ order of the names

export interface OrderViolation {
  /** the bead that should be lower on the axis, and the one that should be higher */
  a: string;
  b: string;
  axis: 'FITC' | 'PE';
}

export interface MapOrder {
  ok: boolean;
  violations: OrderViolation[];
  missing: string[];
  unknown: string[];
  duplicates: string[];
  notes: string[];
}

/**
 * Centres (log10 area centroids) against the datasheet codes: beads of one PE level rise in FITC with the FITC level,
 * and beads of one FITC level rise in PE with the PE level. One unknown name with exactly one kit bead missing is
 * checked at the free code (noted, never renamed).
 */
export function checkMapOrder(gates: BeadPolygon[]): MapOrder {
  const names = gates.map((g) => g.name);
  const duplicates = [...new Set(names.filter((n, i) => names.indexOf(n) !== i))];
  const known = (n: string) => Object.prototype.hasOwnProperty.call(BEAD_CODES, n);
  const missing = Object.keys(BEAD_CODES).filter((n) => !names.includes(n));
  const unknown = [...new Set(names.filter((n) => !known(n)))];
  const notes: string[] = [];
  const placed = missing.length === 1 && unknown.length === 1 ? { name: unknown[0], as: missing[0] } : null;
  if (placed) notes.push(`"${placed.name}" is not a kit name; its order was checked as "${placed.as}" (the only kit bead without a gate). The name is not changed.`);
  const at: { name: string; code: number; c: [number, number] }[] = [];
  for (const g of gates) {
    const code = known(g.name) ? BEAD_CODES[g.name] : placed?.name === g.name ? BEAD_CODES[placed.as] : undefined;
    if (code !== undefined && g.points.length) at.push({ name: g.name, code, c: logCentre(g) });
  }
  at.sort((p, q) => p.code - q.code);
  const violations: OrderViolation[] = [];
  for (let i = 0; i < at.length; i++)
    for (let j = i + 1; j < at.length; j++) {
      const p = at[i];
      const q = at[j];
      if (p.code % 10 === q.code % 10 && p.code !== q.code && !(q.c[0] > p.c[0])) violations.push({ a: p.name, b: q.name, axis: 'FITC' });
      if (Math.floor(p.code / 10) === Math.floor(q.code / 10) && p.code !== q.code && !(q.c[1] > p.c[1])) violations.push({ a: p.name, b: q.name, axis: 'PE' });
    }
  const ok = !violations.length && !duplicates.length && (!!placed || (!missing.length && !unknown.length));
  return { ok, violations, missing, unknown, duplicates, notes };
}

// ------------------------------------------------------------------ common shift

export interface Offset {
  dx: number;
  dy: number;
}

export interface OffsetFit extends Offset {
  /** events given */
  events: number;
  /** share of the events inside any polygon, as they are and moved by (dx, dy) */
  capturedZero: number;
  captured: number;
  /** gates with at least 5 events at (dx, dy) */
  populated: number;
  /** search score (events in the raster) at (dx, dy) */
  score: number;
  /** best shift more than 0.15 decades away (on either axis) from (dx, dy) */
  rival: (Offset & { score: number }) | null;
  /** 1 - rival score / score: near 0 = another position holds almost as many events */
  margin: number;
  /** the best shift lies on the border of the search range */
  atEdge: boolean;
}

interface Prepared {
  px: Float64Array;
  py: Float64Array;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}
const prepare = (p: BeadPolygon): Prepared => {
  const px = Float64Array.from(p.points, (q) => q[0]);
  const py = Float64Array.from(p.points, (q) => q[1]);
  return { px, py, x0: Math.min(...px), x1: Math.max(...px), y0: Math.min(...py), y1: Math.max(...py) };
};

/** Events inside any polygon moved by (dx, dy), and the count per polygon (the first one that holds an event). */
function captureAt(polys: Prepared[], ex: Float32Array, ey: Float32Array, dx: number, dy: number): { n: number; per: number[] } {
  const fx = 10 ** -dx;
  const fy = 10 ** -dy;
  const per = polys.map(() => 0);
  let n = 0;
  for (let i = 0; i < ex.length; i++) {
    const x = ex[i] * fx;
    const y = ey[i] * fy;
    for (let k = 0; k < polys.length; k++) {
      const p = polys[k];
      if (x < p.x0 || x > p.x1 || y < p.y0 || y > p.y1 || !pointInPolygon(x, y, p.px, p.py)) continue;
      per[k]++;
      n++;
      break;
    }
  }
  return { n, per };
}

/**
 * The one shift of the whole map, within +-0.30 decades in steps of 0.01, that puts the most events inside any
 * polygon; every step is tried. Ties: the smallest shift, then the lowest dx, then the lowest dy. The search counts
 * on a raster of 0.005 decades; the captured shares are counted exactly. null without polygons or events.
 */
export function fitOffset(polygons: BeadPolygon[], ex: Float32Array, ey: Float32Array): OffsetFit | null {
  const events = Math.min(ex.length, ey.length);
  const polys = polygons.filter((p) => p.points.length >= 3).map(prepare);
  if (!polys.length || !events) return null;
  // raster over the polygons, wide enough that a shifted event cell never leaves it
  const pad = 2 * K * SUB + 2;
  const i0 = Math.floor(Math.min(...polys.map((p) => logc(p.x0))) / CELL) - pad;
  const i1 = Math.ceil(Math.max(...polys.map((p) => logc(p.x1))) / CELL) + pad;
  const j0 = Math.floor(Math.min(...polys.map((p) => logc(p.y0))) / CELL) - pad;
  const j1 = Math.ceil(Math.max(...polys.map((p) => logc(p.y1))) / CELL) + pad;
  const W = i1 - i0;
  const H = j1 - j0;
  const mask = new Uint8Array(W * H);
  for (const p of polys) {
    const a = Math.floor(logc(p.x0) / CELL);
    const b = Math.floor(logc(p.x1) / CELL);
    const c = Math.floor(logc(p.y0) / CELL);
    const d = Math.floor(logc(p.y1) / CELL);
    for (let i = a; i <= b; i++) {
      const x = 10 ** ((i + 0.5) * CELL);
      for (let j = c; j <= d; j++) if (pointInPolygon(x, 10 ** ((j + 0.5) * CELL), p.px, p.py)) mask[(i - i0) * H + (j - j0)] = 1;
    }
  }
  // events per raster cell; those no shift can bring into a polygon are left out
  const count = new Int32Array(W * H);
  const cells: number[] = [];
  const reach = K * SUB;
  for (let e = 0; e < events; e++) {
    if (!Number.isFinite(ex[e]) || !Number.isFinite(ey[e])) continue;
    const i = Math.floor(logc(ex[e]) / CELL) - i0;
    const j = Math.floor(logc(ey[e]) / CELL) - j0;
    if (i < reach || i >= W - reach || j < reach || j >= H - reach) continue;
    if (!count[i * H + j]++) cells.push(i * H + j);
  }
  const at = Int32Array.from(cells);
  const w = Int32Array.from(cells, (c) => count[c]);
  const N = 2 * K + 1;
  const scores = new Int32Array(N * N);
  let best = { score: -1, kx: 0, ky: 0 };
  // kx, then ky ascending: a later equal score wins only with a strictly smaller shift
  for (let kx = -K; kx <= K; kx++)
    for (let ky = -K; ky <= K; ky++) {
      const shift = (kx * H + ky) * SUB;
      let s = 0;
      for (let c = 0; c < at.length; c++) if (mask[at[c] - shift]) s += w[c];
      scores[(kx + K) * N + ky + K] = s;
      if (s > best.score || (s === best.score && kx * kx + ky * ky < best.kx ** 2 + best.ky ** 2)) best = { score: s, kx, ky };
    }
  const away = Math.round(AWAY / STEP);
  let rival: (Offset & { score: number }) | null = null;
  for (let kx = -K; kx <= K; kx++)
    for (let ky = -K; ky <= K; ky++) {
      if (Math.max(Math.abs(kx - best.kx), Math.abs(ky - best.ky)) <= away) continue;
      const s = scores[(kx + K) * N + ky + K];
      if (!rival || s > rival.score) rival = { dx: kx * STEP, dy: ky * STEP, score: s };
    }
  const dx = best.kx * STEP;
  const dy = best.ky * STEP;
  const moved = captureAt(polys, ex, ey, dx, dy);
  return {
    dx,
    dy,
    events,
    capturedZero: captureAt(polys, ex, ey, 0, 0).n / events,
    captured: moved.n / events,
    populated: moved.per.filter((n) => n >= POPULATED).length,
    score: best.score,
    rival,
    margin: best.score > 0 ? 1 - (rival?.score ?? 0) / best.score : 0,
    atEdge: Math.abs(best.kx) === K || Math.abs(best.ky) === K,
  };
}

// ------------------------------------------------------------------ alignment of the map

export interface MapAlignment {
  /** the polygons in the order given, moved; the input is not changed */
  polygons: BeadPolygon[];
  fit: OffsetFit | null;
  /** beads that kept the common shift because their own move was too far */
  guarded: string[];
  /** beads with too few events of their own at the end: they kept the common shift */
  few: { name: string; events: number }[];
  notes: string[];
  /** share of the events inside any polygon of the result */
  captured: number;
  order: MapOrder;
  /** pairs of gates that ended closer than half their template distance */
  close: [string, string][];
}

const movedBy = (p: [number, number][], dx: number, dy: number): [number, number][] => p.map(([x, y]) => [x * 10 ** dx, y * 10 ** dy]);

const distance = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/**
 * Pairs of gates (by name) whose centres are closer than half their distance in the template: the two may sit on one
 * population.
 */
export function closePairs(template: BeadPolygon[], gates: BeadPolygon[]): [string, string][] {
  const then = new Map(template.map((p) => [p.name, logCentre(p)]));
  const now = gates.filter((p) => p.points.length && then.has(p.name)).map((p) => ({ name: p.name, c: logCentre(p) }));
  const out: [string, string][] = [];
  for (let i = 0; i < now.length; i++)
    for (let j = i + 1; j < now.length; j++)
      if (distance(now[i].c, now[j].c) < GUARD * distance(then.get(now[i].name)!, then.get(now[j].name)!)) out.push([now[i].name, now[j].name]);
  return out;
}

const median = (v: number[]) => {
  v.sort((a, b) => a - b);
  const n = v.length;
  return n % 2 ? v[(n - 1) / 2] : (v[n / 2 - 1] + v[n / 2]) / 2;
};

interface Moving {
  /** log10 vertices and centre after the common shift */
  px: number[];
  py: number[];
  start: [number, number];
  /** own move so far (decades) */
  dx: number;
  dy: number;
  /** does not move: refused polygon, or stopped by the guard */
  fixed: boolean;
  refused: boolean;
  /** events of its own at the final positions */
  events: number;
}

/**
 * All beads move together (k-medians: Lloyd's algorithm with medians, started from the gates given). In each round
 * every event belongs to the nearest bead centre (log10 space) and counts only when it lies inside that bead's polygon
 * enlarged 1.3 times around its centre; then every centre moves, at the same time, to the median of its events. Shapes
 * do not change. A bead whose move exceeds half the distance to its nearest neighbour goes back and stays. Ties go to
 * the first name, so the order of the gates does not matter. A bead with fewer than `min` events does not move, and
 * neither do the beads in `held`. Returns the moves in the order given.
 */
function moveTogether(polygons: BeadPolygon[], ex: Float32Array, ey: Float32Array, min: number, held: Set<number>): Moving[] {
  const moves: Moving[] = polygons.map((p, k) => {
    const refused = !(p.points.length >= 3 && p.points.every(([x, y]) => x > 1 && y > 1));
    const px = p.points.map(([x]) => logc(x));
    const py = p.points.map(([, y]) => logc(y));
    return { px, py, start: logCentre(p), dx: 0, dy: 0, fixed: refused || held.has(k), refused, events: 0 };
  });
  const order = polygons.map((_, k) => k).sort((a, b) => (polygons[a].name < polygons[b].name ? -1 : polygons[a].name > polygons[b].name ? 1 : 0));
  const byName = order.map((k) => moves[k]);
  const near = byName.map((m) => Math.min(Infinity, ...byName.filter((o) => o !== m).map((o) => distance(m.start, o.start))));
  const lx = Float64Array.from(ex, logc);
  const ly = Float64Array.from(ey, logc);
  const events = Math.min(lx.length, ly.length);
  /** every event to the nearest centre, counted when inside that bead's enlarged polygon */
  const assign = () => {
    const cx = Float64Array.from(byName, (m) => m.start[0] + m.dx);
    const cy = Float64Array.from(byName, (m) => m.start[1] + m.dy);
    const big = byName.map((m) => {
      const xs = Float64Array.from(m.px, (v) => m.start[0] + ALIGN.enlarge * (v - m.start[0]) + m.dx);
      const ys = Float64Array.from(m.py, (v) => m.start[1] + ALIGN.enlarge * (v - m.start[1]) + m.dy);
      return { xs, ys, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
    });
    const own = byName.map(() => ({ x: [] as number[], y: [] as number[] }));
    for (let i = 0; i < events; i++) {
      let best = -1;
      let d = Infinity;
      for (let k = 0; k < byName.length; k++) {
        const u = lx[i] - cx[k];
        const v = ly[i] - cy[k];
        const q = u * u + v * v;
        if (q < d) ((d = q), (best = k));
      }
      if (best < 0) continue;
      const b = big[best];
      if (lx[i] < b.x0 || lx[i] > b.x1 || ly[i] < b.y0 || ly[i] > b.y1 || !pointInPolygon(lx[i], ly[i], b.xs, b.ys)) continue;
      own[best].x.push(lx[i]);
      own[best].y.push(ly[i]);
    }
    return { cx, cy, own };
  };
  for (let round = 0; round < ROUNDS; round++) {
    const { cx, cy, own } = assign();
    let largest = 0;
    byName.forEach((m, k) => {
      if (m.fixed || own[k].x.length < min) return;
      const sx = median(own[k].x) - cx[k];
      const sy = median(own[k].y) - cy[k];
      m.dx += sx;
      m.dy += sy;
      largest = Math.max(largest, Math.abs(sx), Math.abs(sy));
      if (Math.hypot(m.dx, m.dy) > GUARD * near[k]) {
        largest = Math.max(largest, Math.abs(m.dx), Math.abs(m.dy));
        m.dx = 0;
        m.dy = 0;
        m.fixed = true;
      }
    });
    if (largest < ALIGN.tolerance) break;
  }
  const last = assign();
  byName.forEach((m, k) => (m.events = last.own[k].x.length));
  return moves;
}

/**
 * The common shift first (fitOffset), then all bead polygons together onto their own events (moveTogether), so that no
 * two gates use the same events. A bead with fewer than `minEvents` events of its own (the limit veryLowEvents) keeps
 * the common shift: the median of so few events is not safe.
 */
export function alignMap(polygons: BeadPolygon[], ex: Float32Array, ey: Float32Array, minEvents = DEFAULT_LIMITS.veryLowEvents): MapAlignment {
  const fit = fitOffset(polygons, ex, ey);
  const notes: string[] = [];
  const guarded: string[] = [];
  const few: MapAlignment['few'] = [];
  const common = polygons.map((p) => ({ name: p.name, points: movedBy(p.points, fit?.dx ?? 0, fit?.dy ?? 0) }));
  if (!fit) notes.push('No events or no bead polygons: the gates were not moved.');
  else if (fit.atEdge) notes.push('The common shift is at the border of the search range: check the gates.');
  let out = common;
  if (fit) {
    // a bead that ends with too few events goes back, and the others move again with it held there
    const min = Math.max(3, minEvents);
    const held = new Set<number>();
    let moves = moveTogether(common, ex, ey, min, held);
    for (;;) {
      const back = moves.flatMap((m, k) => (!held.has(k) && m.events < min && (m.dx || m.dy) ? [k] : []));
      if (!back.length) break;
      back.forEach((k) => held.add(k));
      moves = moveTogether(common, ex, ey, min, held);
    }
    out = common.map((p, k) => {
      const m = moves[k];
      if (m.refused) notes.push(`${p.name}: not aligned on its own (a vertex at or below 1); common shift kept.`);
      else {
        const stopped = m.fixed && !held.has(k);
        if (stopped) {
          guarded.push(p.name);
          notes.push(`${p.name}: its own move was more than half the way to the next bead; common shift kept.`);
        }
        if (m.events < min) {
          few.push({ name: p.name, events: m.events });
          notes.push(`${p.name}: ${m.events} events of its own (fewer than ${min}); common shift kept.`);
        }
        if (!m.fixed && m.events >= min) return { name: p.name, points: movedBy(p.points, m.dx, m.dy) };
      }
      return p;
    });
  }
  const captured = fit ? captureAt(out.filter((p) => p.points.length >= 3).map(prepare), ex, ey, 0, 0).n / fit.events : 0;
  return { polygons: out, fit, guarded, few, notes, captured, order: checkMapOrder(out), close: closePairs(polygons, out) };
}

// ------------------------------------------------------------------ one well against the plate gates

export interface WellMapCheck {
  /** false also when the well cannot be assessed */
  fits: boolean;
  assessable: boolean;
  /** share of the single beads inside the plate gates */
  captured: number;
  /** the well's own best shift and the share captured there */
  dx: number;
  dy: number;
  ownCaptured: number;
  reason: string;
}

/** Do the plate gates (as they are) hold this well's beads, or would they hold clearly more somewhere else? */
export function wellMapCheck(platePolygons: BeadPolygon[], ex: Float32Array, ey: Float32Array, limits: MapLimits = MAP_LIMITS): WellMapCheck {
  const f = fitOffset(platePolygons, ex, ey);
  const base = { captured: f?.capturedZero ?? 0, dx: f?.dx ?? 0, dy: f?.dy ?? 0, ownCaptured: f?.captured ?? 0 };
  const no = (reason: string) => ({ ...base, fits: false, assessable: false, reason: `not assessable: ${reason}` });
  if (!f) return no('no events or no bead gates');
  if (f.events < limits.minEvents) return no(`${f.events} single beads, at least ${limits.minEvents} needed`);
  if (!f.score) return no('no events near the bead gates at any shift');
  const far = Math.hypot(f.dx, f.dy) > limits.mapOffset + 1e-9;
  const gain = f.captured > 0 && f.captured >= limits.mapGain * f.capturedZero;
  const pc = (v: number) => `${(100 * v).toFixed(1)} %`;
  const shift = `${f.dx.toFixed(2)} / ${f.dy.toFixed(2)} decades (FITC / PE)`;
  const moved = far && gain;
  // a distorted map or a shift beyond the search range has no better position to show
  const low = f.capturedZero < limits.minCaptured;
  return {
    ...base,
    assessable: true,
    fits: !(moved || low),
    reason: moved
      ? `the gates hold ${pc(f.capturedZero)} of the single beads, but ${pc(f.captured)} when shifted by ${shift}`
      : low
        ? `the gates hold only ${pc(f.capturedZero)} of the single beads (at least ${pc(limits.minCaptured)} expected) and no common shift explains it; best shift ${shift}`
        : `the gates hold ${pc(f.capturedZero)} of the single beads; best shift ${shift}`,
  };
}
