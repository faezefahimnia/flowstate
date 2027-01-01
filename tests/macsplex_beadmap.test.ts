// The bead map (src/plugins/macsplex/beadmap.ts) on a synthetic map: square gates laid out by the datasheet codes on a
// regular log grid, with events filling each square. Synthetic data only.
import { BEAD_CODES, KIT_BEADS } from '../src/plugins/macsplex/beads';
import { alignMap, checkMapOrder, fitOffset, wellMapCheck, type BeadPolygon } from '../src/plugins/macsplex/beadmap';
import { alignPolygon } from '../src/plugins/macsplex/compute';

const HALF = 0.07;
const centre = (code: number): [number, number] => [2 + 0.3 * (Math.floor(code / 10) - 2), 2 + 0.3 * ((code % 10) - 2)];
const square = (name: string, c = centre(BEAD_CODES[name])): BeadPolygon => ({
  name,
  points: [
    [-HALF, -HALF],
    [HALF, -HALF],
    [HALF, HALF],
    [-HALF, HALF],
  ].map(([a, b]) => [10 ** (c[0] + a), 10 ** (c[1] + b)] as [number, number]),
});
const template = () => KIT_BEADS.map((n) => square(n));

/** Events filling every gate (up to its edge less 0.002 decades), the whole map moved by (dx, dy). */
function events(dx = 0, dy = 0, per = 15): { ex: Float32Array; ey: Float32Array } {
  const x: number[] = [];
  const y: number[] = [];
  const h = HALF - 0.002;
  for (const n of KIT_BEADS) {
    const c = centre(BEAD_CODES[n]);
    for (let i = 0; i < per; i++)
      for (let j = 0; j < per; j++) {
        x.push(10 ** (c[0] + dx - h + (2 * h * i) / (per - 1)));
        y.push(10 ** (c[1] + dy - h + (2 * h * j) / (per - 1)));
      }
  }
  return { ex: Float32Array.from(x), ey: Float32Array.from(y) };
}

describe('bead codes and map order', () => {
  it('has one code per kit bead', () => {
    expect(Object.keys(BEAD_CODES).sort()).toEqual([...KIT_BEADS].sort());
    expect(new Set(Object.values(BEAD_CODES)).size).toBe(KIT_BEADS.length);
  });
  it('passes the correct template', () => {
    expect(checkMapOrder(template())).toEqual({ ok: true, violations: [], missing: [], unknown: [], duplicates: [], notes: [] });
  });
  it('fails two swapped gates', () => {
    const t = template();
    const a = t.find((g) => g.name === 'CD9')!;
    const b = t.find((g) => g.name === 'CD63')!;
    [a.name, b.name] = [b.name, a.name];
    const r = checkMapOrder(t);
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => [v.a, v.b].includes('CD9') && [v.a, v.b].includes('CD63'))).toBe(true);
  });
  it('checks one misspelled name at the free code and does not rename it', () => {
    const t = template();
    t.find((g) => g.name === 'CD63')!.name = 'CD36';
    const r = checkMapOrder(t);
    expect(r).toMatchObject({ ok: true, violations: [], missing: ['CD63'], unknown: ['CD36'] });
    expect(r.notes).toHaveLength(1);
    expect(t.some((g) => g.name === 'CD36')).toBe(true);
  });
  it('reports a missing gate and duplicates', () => {
    expect(checkMapOrder(template().filter((g) => g.name !== 'CD81'))).toMatchObject({ ok: false, missing: ['CD81'], violations: [] });
    expect(checkMapOrder([...template(), square('CD81')])).toMatchObject({ ok: false, duplicates: ['CD81'] });
  });
});

describe('common shift', () => {
  const offsets: [number, number][] = [
    [0, 0],
    [-0.16, -0.1],
    [0.12, 0.08],
    [-0.05, 0.11],
    [0.2, -0.13],
  ];
  it.each(offsets)('recovers %f / %f', (dx, dy) => {
    const e = events(dx, dy);
    const f = fitOffset(template(), e.ex, e.ey)!;
    expect(Math.abs(f.dx - dx)).toBeLessThanOrEqual(0.01 + 1e-9);
    expect(Math.abs(f.dy - dy)).toBeLessThanOrEqual(0.01 + 1e-9);
    expect(f.captured).toBeGreaterThan(0.95);
    expect(f.populated).toBe(KIT_BEADS.length);
  });
  it('does not slip by one grid step, and the margin tells how close the next best position is', () => {
    // true shift +0.16: a slip to -0.14 is inside the search range and holds all but one column or row of beads
    const e = events(0.16, 0);
    const f = fitOffset(template(), e.ex, e.ey)!;
    expect(f.dx).toBeCloseTo(0.16, 2);
    expect(Math.abs(f.rival!.dx - f.dx)).toBeGreaterThan(0.15);
    expect(f.rival!.score).toBeLessThan(f.score);
    expect(f.margin).toBeGreaterThan(0.05);
    // events only in beads that exist at both positions: the two cannot be told apart
    const amb = { ex: [] as number[], ey: [] as number[] };
    for (const n of ['CD3', 'CD8']) {
      const c = centre(BEAD_CODES[n]);
      for (let i = 0; i < 20; i++) (amb.ex.push(10 ** (c[0] + 0.15)), amb.ey.push(10 ** c[1]));
    }
    const g = fitOffset(template(), Float32Array.from(amb.ex), Float32Array.from(amb.ey))!;
    expect(g.margin).toBe(0);
  });
  it('gives null without events or gates', () => {
    expect(fitOffset(template(), new Float32Array(0), new Float32Array(0))).toBeNull();
    expect(fitOffset([], new Float32Array(3), new Float32Array(3))).toBeNull();
  });
});

describe('alignment of the map', () => {
  it('moves all gates onto a shifted map', () => {
    const e = events(-0.16, -0.1);
    const a = alignMap(template(), e.ex, e.ey);
    expect(a.captured).toBeGreaterThan(0.95);
    expect(a.guarded).toEqual([]);
    expect(a.order.ok).toBe(true);
  });
  // one map of a few beads: events as clusters (centre in log10, number of events, spread)
  const cloud = (parts: [number, number, number, number][]) => {
    const x: number[] = [];
    const y: number[] = [];
    for (const [u, v, n, w] of parts)
      for (let i = 0; i < n; i++) {
        x.push(10 ** (u + w * (((i * 7) % 11) / 5 - 1)));
        y.push(10 ** (v + w * (((i * 3) % 13) / 6 - 1)));
      }
    return { ex: Float32Array.from(x), ey: Float32Array.from(y) };
  };
  const centreOf = (p: BeadPolygon) => [0, 1].map((a) => p.points.reduce((s, q) => s + Math.log10(q[a]), 0) / p.points.length);
  const gap = (g: BeadPolygon[]) => Math.hypot(...centreOf(g[0]).map((v, a) => v - centreOf(g[1])[a]));
  /** two gates 0.16 decades apart, as the closest pairs of a real map */
  const pair = (): BeadPolygon[] => [square('CD41b', [3, 3]), square('CD326', [3.16, 3])];
  /** what moving each gate alone does (the method before) */
  const alone = (t: BeadPolygon[], e: { ex: Float32Array; ey: Float32Array }) => {
    const f = fitOffset(t, e.ex, e.ey)!;
    return t.map((p) => ({ name: p.name, points: alignPolygon(p.points.map(([x, y]) => [x * 10 ** f.dx, y * 10 ** f.dy] as [number, number]), e.ex, e.ey).points }));
  };

  it('two close populations of unequal size stay apart when the start is shifted', () => {
    // Gaussian clouds (seeded); the pair lies 0.05 decades off its gates, a large third population holds the common shift
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const x: number[] = [];
    const y: number[] = [];
    for (const [u, v, n, sd] of [
      [3.05, 3, 1000, 0.04],
      [3.21, 3, 150, 0.02],
      [2, 2, 20000, 0.02],
    ])
      for (let i = 0; i < n; i++) {
        const r = sd * Math.sqrt(-2 * Math.log(random()));
        const w = 2 * Math.PI * random();
        x.push(10 ** (u + r * Math.cos(w)));
        y.push(10 ** (v + r * Math.sin(w)));
      }
    const e = { ex: Float32Array.from(x), ey: Float32Array.from(y) };
    const t = [...pair(), square('CD3', [2, 2])];
    expect(gap(alone(t, e))).toBeLessThan(0.02); // moved alone, both gates end on the large population
    const a = alignMap(t, e.ex, e.ey);
    expect([a.close, a.guarded]).toEqual([[], []]);
    expect(Math.abs(centreOf(a.polygons[0])[0] - 3.05)).toBeLessThan(0.02);
    expect(Math.abs(centreOf(a.polygons[1])[0] - 3.21)).toBeLessThan(0.02);
  });

  it('a gate without a population does not slide onto the full one beside it', () => {
    const e = cloud([[3, 3, 3000, 0.1]]);
    expect(gap(alone(pair(), e))).toBeLessThan(0.08); // moved alone, the empty gate ends on its neighbour's beads
    const a = alignMap(pair(), e.ex, e.ey);
    expect(gap(a.polygons)).toBeGreaterThanOrEqual(0.08);
    expect(a.close).toEqual([]);
  });

  it('does not depend on the order of the gates', () => {
    const e = events(-0.07, 0.03);
    const a = alignMap(template(), e.ex, e.ey);
    const b = alignMap(template().reverse(), e.ex, e.ey);
    expect(b.polygons.reverse()).toEqual(a.polygons);
  });

  it('a bead that follows its neighbour further than half the distance goes back to the common shift', () => {
    const c = centre(BEAD_CODES.CD3);
    const big = square('CD3');
    big.points = [
      [-0.25, -0.25],
      [0.25, -0.25],
      [0.25, 0.25],
      [-0.25, 0.25],
    ].map(([a, b]) => [10 ** (c[0] + a), 10 ** (c[1] + b)] as [number, number]);
    // the neighbour (0.3 away) moves further off, which leaves events 0.17 from CD3 to CD3; the rest holds the shift at 0
    const t = [big, square('CD8'), square('CD14')];
    const far = centre(BEAD_CODES.CD14);
    const e = cloud([
      [c[0] + 0.17, c[1], 100, 0.005],
      [c[0] + 0.365, c[1], 400, 0.004],
      [far[0], far[1], 5000, 0.07],
    ]);
    const a = alignMap(t, e.ex, e.ey);
    expect(a.guarded).toContain('CD3');
    expect(a.polygons[0].points[0][0] / big.points[0][0]).toBeCloseTo(10 ** a.fit!.dx, 5);
  });

  it('is deterministic and does not change its input', () => {
    const t = template();
    const e = events(-0.07, 0.03);
    const before = { t: structuredClone(t), ex: e.ex.slice(), ey: e.ey.slice() };
    const a = alignMap(t, e.ex, e.ey);
    const b = alignMap(t, e.ex, e.ey);
    expect(b).toEqual(a);
    expect(wellMapCheck(t, e.ex, e.ey)).toEqual(wellMapCheck(t, e.ex, e.ey));
    expect(t).toEqual(before.t);
    expect(e.ex).toEqual(before.ex);
    expect(e.ey).toEqual(before.ey);
  });
});

describe('one well against the plate gates', () => {
  it('passes a well where the gates are', () => {
    const e = events(0.02, -0.01);
    expect(wellMapCheck(template(), e.ex, e.ey)).toMatchObject({ fits: true, assessable: true });
  });
  it('fails a well with a different offset', () => {
    const e = events(-0.16, -0.1);
    const r = wellMapCheck(template(), e.ex, e.ey);
    expect(r).toMatchObject({ fits: false, assessable: true });
    expect(r.dx).toBeCloseTo(-0.16, 2);
    expect(r.ownCaptured).toBeGreaterThan(r.captured);
  });
  it('never passes a well with too few events or none near the gates', () => {
    const e = events(0, 0, 3);
    expect(wellMapCheck(template(), e.ex.slice(0, 100), e.ey.slice(0, 100))).toMatchObject({ fits: false, assessable: false });
    const off = new Float32Array(1000).fill(2);
    expect(wellMapCheck(template(), off, off)).toMatchObject({ fits: false, assessable: false });
    expect(wellMapCheck(template(), new Float32Array(0), new Float32Array(0))).toMatchObject({ fits: false, assessable: false });
  });
});
