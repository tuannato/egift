import { describe, expect, it } from 'vitest';
import { openLength, poseAt } from '../stage/timeline';
import { ecash } from './ecash';

type Move = Extract<(typeof ecash.open)[number], { kind: 'move' }>;
const moves = ecash.open.filter((s): s is Move => s.kind === 'move');
const layer = (id: string) => ecash.layers.find(l => l.id === id)!;
const of = (id: string) => moves.filter(m => m.layer === id);
/** The scale a layer ends its opening at (a layer is never scaled back). */
const endScale = (id: string) => of(id).reduce((s, m) => m.to.sx ?? s, layer(id).start?.sx ?? 1);
/** A layer's pose at `ms` into the opening. */
const at = (id: string, ms: number) => poseAt(ecash, ms)[id]!;
/** Every 10 ms of the opening, and its end. */
const TIMES = Array.from({ length: Math.ceil(openLength(ecash) / 10) + 1 }, (_, i) => i * 10);

describe('the eCash wrapper keeps the mark whole', () => {
    const MARKS = ['white', 'mark'];

    it('the mark is never turned, moved off the centre or scaled unevenly, before, during or after the opening', () => {
        for (const id of MARKS) {
            const start = layer(id).start ?? {};
            expect(start.turn ?? 0, id).toBe(0);
            expect(start.sx ?? 1, id).toBe(start.sy ?? 1);
            for (const m of of(id)) {
                expect(Object.keys(m.to).filter(k => !['sx', 'sy', 'opacity'].includes(k)), id).toEqual([]);
                expect(m.to.sx, id).toBe(m.to.sy);
            }
            expect([...(ecash.idle ?? []), ...(ecash.afterglow ?? [])].filter(i => i.layer === id), id).toEqual([]);
        }
        expect(ecash.open.filter(s => s.kind !== 'move' && MARKS.includes(s.layer))).toEqual([]);
    });

    it('the white mark and the gradient mark are one size on screen while one gives way to the other', () => {
        const white = layer('white'), mark = layer('mark');
        // Both stand on the same centre.
        expect(white.box[0] + white.box[2] / 2).toBeCloseTo(mark.box[0] + mark.box[2] / 2, 6);
        expect(white.box[1] + white.box[3] / 2).toBeCloseTo(mark.box[1] + mark.box[3] / 2, 1);
        // They change together: same start, same length, same ease.
        const w = of('white').find(m => m.to.opacity !== undefined)!, g = of('mark').find(m => m.to.opacity !== undefined)!;
        expect([w.at, w.dur, w.ease]).toEqual([g.at, g.dur, g.ease]);
        expect(w.dur).toBeLessThanOrEqual(400);
        // And they are as wide as each other on screen for as long as both are seen.
        for (const t of TIMES) {
            const a = at('white', t), b = at('mark', t);
            if (a.opacity > 0 && b.opacity > 0) expect(white.box[2] * a.sx, `${t} ms`).toBeCloseTo(mark.box[2] * b.sx, 6);
        }
        expect(endScale('mark')).toBe(1);
        // The white mark is seen from the first frame; the gradient mark is all there by the reveal.
        expect(white.start?.opacity ?? 1).toBe(1);
        expect(g.at + g.dur).toBeLessThanOrEqual(ecash.revealAt);
    });

    it('the mark is shown closed at 85 units or more, with clear space of a quarter of its width inside its disc', () => {
        const white = layer('white'), navy = layer('navy');
        expect(white.box[2]).toBeGreaterThanOrEqual(85);
        // The mark is a hexagon standing on a point: its corners are half its height from the centre.
        expect(white.box[3] / 2 + white.box[2] / 4).toBeLessThanOrEqual(Math.min(navy.box[2], navy.box[3]) / 2);
        const mark = layer('mark'), disc = layer('disc');
        expect(mark.box[3] / 2 + mark.box[2] / 4).toBeLessThanOrEqual(disc.box[2] / 2);
    });
});

describe('the eCash wrapper, the disc turning to paper', () => {
    it('the paper disc comes in over the whole navy disc, and grows past it only once the halo is half up', () => {
        // The lattice's nearest lines are 80 from the centre: a disc's edge out there, on bare paper, cuts them short.
        const disc = layer('disc'), navy = layer('navy');
        const radius = (t: number) => (disc.box[2] / 2) * at('disc', t).sx;
        const first = TIMES.find(t => at('disc', t).opacity > 0)!;
        expect(radius(first)).toBeGreaterThanOrEqual(navy.box[2] / 2);
        for (const t of TIMES) if (at('halo', t).opacity < 0.5) expect(radius(t), `${t} ms`).toBeLessThanOrEqual(75);
        expect(endScale('disc')).toBe(1);
    });

    it('the disc turns to paper one plate at a time: the navy is never seen half through ivory, a lavender grey', () => {
        // Navy half over cyan is the blue ink, and cyan half over ivory a pale cyan; navy half over ivory is grey.
        for (const t of TIMES) {
            const n = at('navy', t).opacity, c = at('cyan', t).opacity, p = at('disc', t).opacity;
            const navy = n * (1 - c) * (1 - p), ivory = p + (1 - n) * (1 - c) * (1 - p);
            expect(navy * ivory, `${t} ms`).toBe(0);
        }
        // The ring shows only once the paper is all there.
        expect(at('disc', Math.min(...of('ring').map(m => m.at))).opacity).toBe(1);
    });

    it("the gradient mark's lower part, the cyan's own colour, is seen apart from the disc but for a short crossing", () => {
        type RGB = [number, number, number];
        const mix = (a: RGB, b: RGB, x: number): RGB => [0, 1, 2].map(i => a[i]! * x + b[i]! * (1 - x)) as RGB;
        const lin = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
        const lum = ([r, g, b]: RGB) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
        const ratio = (a: RGB, b: RGB) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
        // The pictures' colours: the cyan disc, the paper disc, the white mark, and the gradient mark 84% of the way
        // down its gradient (between its stops #0074C2 at 53% and #00ABE7 at 100%), its lower third.
        const CYAN: RGB = [0, 171, 231], PAPER: RGB = [245, 240, 228], WHITE: RGB = [255, 255, 255];
        const LOW = mix([0, 171, 231], [0, 116, 194], (0.84 - 0.53) / 0.47);
        let faint = 0;
        for (let t = 600; t <= 900; t++) {
            const c = at('cyan', t).opacity, p = at('disc', t).opacity, w = at('white', t).opacity, g = at('mark', t).opacity;
            // Until the cyan is all there the navy shows under it: the swap is weighed from then on.
            if (c < 1 && p < 1) continue;
            const round = mix(PAPER, CYAN, p);
            const inside = mix(LOW, mix(PAPER, mix(WHITE, CYAN, w), p), g);
            if (ratio(inside, round) < 1.5) faint++;
            // Once the gradient mark is all there, its lower part stands clear of the disc round it.
            if (g === 1) expect(ratio(inside, round), `${t} ms`).toBeGreaterThanOrEqual(1.5);
        }
        // A lighter mark giving way to a darker one passes once through the disc's own brightness: kept short.
        expect(faint).toBeLessThanOrEqual(45);
    });
});

describe('the eCash wrapper, the warm ink', () => {
    it('the ring grows once, fades to nothing and ends well inside the frame, between the track and the halo', () => {
        const ring = layer('ring');
        const widest = (ring.box[2] / 2) * endScale('ring');
        expect(widest).toBeLessThanOrEqual(ecash.size[0] / 2 - 20);
        expect(of('ring').at(-1)!.to.opacity).toBe(0);
        const shows = Math.min(...of('ring').map(m => m.at));
        const trackGone = of('track').find(m => m.to.opacity === 0)!;
        expect(trackGone.at + trackGone.dur).toBeLessThanOrEqual(shows);
        // It is gone before the halo starts to show: the two are never seen as rings round one centre.
        const ringGone = of('ring').at(-1)!;
        expect(ringGone.at + ringGone.dur).toBeLessThanOrEqual(Math.min(...of('halo').map(m => m.at)));
        // The ring is printed under the lattice.
        const order = ecash.layers.map(l => l.id);
        expect(order.indexOf('ring')).toBeLessThan(order.indexOf('mid'));
    });

    it('the ring shows only once the navy disc is gone, and leaves from the edge of the paper disc', () => {
        // With the disc's edge still in sight, disc and ring would be two circles round one centre: a target.
        const navyGone = of('navy').find(m => m.to.opacity === 0)!;
        expect(navyGone.at + navyGone.dur).toBeLessThanOrEqual(Math.min(...of('ring').map(m => m.at)));
        const ring = layer('ring'), disc = layer('disc');
        const shows = Math.min(...of('ring').map(m => m.at));
        expect(Math.abs((ring.box[2] / 2) * (ring.start?.sx ?? 1) - (disc.box[2] / 2) * at('disc', shows).sx)).toBeLessThanOrEqual(2);
    });

    it('the point runs to the centre of the mark, and a small node stays once the wrapper is open', () => {
        const point = layer('point'), mark = layer('mark');
        const run = of('point').find(m => m.to.x !== undefined)!;
        expect(point.box[0] + point.box[2] / 2 + run.to.x!).toBeCloseTo(mark.box[0] + mark.box[2] / 2, 6);
        expect(point.box[1] + point.box[3] / 2 + run.to.y!).toBeCloseTo(mark.box[1] + mark.box[3] / 2, 1);
        expect(of('rest').at(-1)!.to.opacity).toBe(1);
    });
});
