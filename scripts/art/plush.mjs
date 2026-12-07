// The twelve plush toys the claw wrappers give (scripts/art/claw.gen.mjs, scripts/art/plushies.gen.mjs). Not a generator
// itself: it draws nothing on disk. A toy stands in its own units: x from -90 to 90 about its middle, its head's top
// near y 0, its feet near y 150.
//
// A palette names each colour a toy uses: a hex colour, or [under, over, how much] for a tint of two of them, so that
// a wrapper keeps to its twelve colours.
const r1 = n => Math.round(n * 10) / 10;
/** An ellipse as a path. */
const E = (cx, cy, rx, ry, rot = 0) => {
  const a = rot * Math.PI / 180, dx = rx * Math.cos(a), dy = rx * Math.sin(a);
  return `M${r1(cx - dx)} ${r1(cy - dy)}A${rx} ${ry} ${rot} 1 0 ${r1(cx + dx)} ${r1(cy + dy)}A${rx} ${ry} ${rot} 1 0 ${r1(cx - dx)} ${r1(cy - dy)}Z`;
};
/** A closed smooth blob through points. */
const B = pts => {
  const n = pts.length, g = i => pts[(i + n) % n];
  let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [g(i - 1), g(i), g(i + 1), g(i + 2)], k = 6;
    d += `C${r1(p1[0] + (p2[0] - p0[0]) / k)} ${r1(p1[1] + (p2[1] - p0[1]) / k)} ${r1(p2[0] - (p3[0] - p1[0]) / k)} ${r1(p2[1] - (p3[1] - p1[1]) / k)} ${r1(p2[0])} ${r1(p2[1])}`;
  }
  return d + 'Z';
};
/** A part: path, colour, its middle (for the stitch), shaded or not, stitched or not. */
const P = (d, f, o = {}) => ({ d, f, ...o });
const el = (cx, cy, rx, ry, rot, f, o = {}) => P(E(cx, cy, rx, ry, rot), f, { c: [cx, cy], oval: [cx, cy, rx, ry, rot], ...o });
const ln = (d, w = 2, col = 'ink') => ({ line: d, w, col });
const flat = { s: 0, st: 0 };
const eyes = (x = 15, y = 38, r = 3.4) => [el(-x, y, r, r * 1.1, 0, 'ink', flat), el(x, y, r, r * 1.1, 0, 'ink', flat), el(-x + 1, y - 1.2, .9, .9, 0, 'white', flat), el(x + 1, y - 1.2, .9, .9, 0, 'white', flat)];
const sleepy = (x = 15, y = 38, w = 5.5) => [ln(`M${-x - w} ${y}q${w} ${w} ${2 * w} 0M${x - w} ${y}q${w} ${w} ${2 * w} 0`, 2.4)];
const mouth = (y = 53, w = 6) => ln(`M0 ${y - 4}v4q${-w / 2} ${w * .8} ${-w} 0M0 ${y}q${w / 2} ${w * .8} ${w} 0`, 1.9);
const blush = (x = 25, y = 49) => [el(-x, y, 5.5, 3.4, 0, 'rose', { ...flat, o: .55 }), el(x, y, 5.5, 3.4, 0, 'rose', { ...flat, o: .55 })];
const limbs = (c, pad, o = {}) => [
  el(-22, 133, 15, 19, 14, o.leg ?? c), el(22, 133, 15, 19, -14, o.leg ?? c),
  el(-24, 140, 7.5, 8.5, 10, pad, { s: 0 }), el(24, 140, 7.5, 8.5, -10, pad, { s: 0 }),
  el(-36, 92, 11, 26, 30, o.arm ?? c), el(36, 92, 11, 26, -30, o.arm ?? c)];
const scarf = c => [P(B([[-27, 70], [0, 77], [27, 70], [31, 79], [0, 90], [-31, 79]]), c, { c: [0, 80] }), P(B([[8, 82], [22, 80], [26, 112], [12, 115]]), c, { c: [17, 98] })];
const bow = c => [P(B([[0, 80], [-20, 70], [-24, 84], [-18, 92]]), c), P(B([[0, 80], [20, 70], [24, 84], [18, 92]]), c), el(0, 81, 6, 6.5, 0, c)];
const TOYS = {
  bear: () => [...limbs('caramel', 'cream'), el(0, 98, 32, 39, 0, 'caramel'), el(0, 106, 19, 24, 0, 'cream', { o: .75 }),
    el(-32, 13, 15, 15, 0, 'caramel'), el(32, 13, 15, 15, 0, 'caramel'), el(-32, 14, 8, 8, 0, 'cream', { ...flat, o: .75 }), el(32, 14, 8, 8, 0, 'cream', { ...flat, o: .75 }),
    el(0, 42, 43, 37, 0, 'caramel'), el(0, 55, 19, 14.5, 0, 'cream', { s: 0 }), el(0, 48, 6.5, 4.8, 0, 'ink', flat), mouth(57), ...eyes(17, 37), ...bow('teal')],
  rabbit: () => [P(B([[-22, 16], [-34, -2], [-58, 18], [-63, 62], [-50, 84], [-38, 56], [-30, 30]]), 'cream', { c: [-48, 40] }), P(B([[-36, 12], [-50, 26], [-55, 60], [-50, 72], [-44, 50]]), 'rose', { ...flat, o: .8 }),
    ...limbs('cream', 'rose'), el(0, 98, 30, 38, 0, 'cream'),
    P(B([[6, 12], [10, -26], [24, -46], [38, -30], [36, -2], [28, 16]]), 'cream', { c: [24, -14] }), P(B([[16, 2], [20, -24], [26, -34], [30, -18], [26, 2]]), 'rose', { ...flat, o: .8 }),
    el(0, 42, 40, 35, 0, 'cream'), el(0, 50, 4.5, 3.4, 0, 'coral', flat), mouth(57), ...eyes(16, 41), ...blush(26, 52), ...bow('slate')],
  cat: () => [P(B([[20, 122], [48, 128], [60, 104], [54, 84], [64, 80], [72, 104], [58, 138], [26, 140]]), 'grey', { c: [56, 112], st: 0 }), ...limbs('grey', 'rose', {}), el(0, 98, 30, 38, 0, 'grey'), el(0, 106, 17, 23, 0, 'cream'),
    P('M-40 34L-42 -6Q-40 -11 -35 -8L-8 14Z', 'grey', { c: [-30, 12] }), P('M40 34L42 -6Q40 -11 35 -8L8 14Z', 'grey', { c: [30, 12] }), P('M-34 18L-36 3L-22 12Z', 'rose', flat), P('M34 18L36 3L22 12Z', 'rose', flat),
    el(0, 42, 42, 35, 0, 'grey'), P(B([[-13, 8], [0, 7], [13, 8], [8, 24], [0, 18], [-8, 24]]), 'ink', { ...flat, o: .32 }), el(0, 55, 17, 12, 0, 'cream', { s: 0 }), P('M-5 47h10l-5 6z', 'coral', flat), mouth(57), ...eyes(18, 40, 3.8),
    ln('M-32 52l-14 -3M-32 57l-14 2M32 52l14 -3M32 57l14 2', 1.5)],
  fox: () => [P(B([[18, 124], [46, 132], [66, 108], [64, 72], [78, 92], [82, 122], [60, 146], [28, 144]]), 'orange', { c: [60, 120], st: 0 }), P(B([[64, 72], [60, 92], [68, 98], [77, 92]]), 'cream', { s: 0 }), ...limbs('orange', 'cream', { leg: 'orange', arm: 'brown' }), el(0, 98, 29, 38, 0, 'orange'), P(B([[0, 78], [18, 86], [17, 116], [0, 126], [-17, 116], [-18, 86]]), 'cream', { s: 0 }),
    P('M-42 36L-47 -12Q-44 -17 -39 -13L-8 12Z', 'orange', { c: [-32, 12] }), P('M42 36L47 -12Q44 -17 39 -13L8 12Z', 'orange', { c: [32, 12] }), P('M-45 4L-47 -12Q-44 -17 -39 -13L-28 -4Z', 'brown', flat), P('M45 4L47 -12Q44 -17 39 -13L28 -4Z', 'brown', flat),
    P(B([[0, 8], [30, 16], [44, 40], [26, 62], [0, 76], [-26, 62], [-44, 40], [-30, 16]]), 'orange', { c: [0, 42] }), P(B([[-43, 42], [-22, 42], [0, 58], [22, 42], [43, 42], [26, 63], [0, 76], [-26, 63]]), 'cream', { s: 0, st: 0 }), el(0, 63, 5.5, 4.4, 0, 'ink', flat), ...eyes(18, 40, 3.6)],
  panda: () => [...limbs('ink2', 'grey'), el(0, 98, 33, 38, 0, 'cream'), P(B([[-32, 86], [-14, 76], [0, 74], [14, 76], [32, 86], [20, 92], [0, 90], [-20, 92]]), 'ink2', flat), el(-33, 13, 14, 14, 0, 'ink2'), el(33, 13, 14, 14, 0, 'ink2'), el(0, 42, 43, 37, 0, 'cream'), el(-18, 42, 10, 13, 28, 'ink2', flat), el(18, 42, 10, 13, -28, 'ink2', flat), el(-16, 41, 3, 3.4, 0, 'white', flat), el(16, 41, 3, 3.4, 0, 'white', flat), el(-15.6, 41.4, 1.7, 2, 0, 'ink', flat), el(15.6, 41.4, 1.7, 2, 0, 'ink', flat), el(0, 54, 6, 4.2, 0, 'ink', flat), mouth(62)],
  elephant: () => [P(B([[-28, 20], [-52, 8], [-74, 28], [-70, 62], [-46, 74], [-30, 58]]), 'slate', { c: [-52, 42] }), P(B([[28, 20], [52, 8], [74, 28], [70, 62], [46, 74], [30, 58]]), 'slate', { c: [52, 42] }), P(B([[-40, 26], [-54, 20], [-64, 34], [-60, 56], [-46, 62]]), 'rose', { ...flat, o: .75 }), P(B([[40, 26], [54, 20], [64, 34], [60, 56], [46, 62]]), 'rose', { ...flat, o: .75 }), ...limbs('slate', 'cream'), el(0, 98, 33, 38, 0, 'slate'), el(0, 108, 21, 23, 0, 'cream', { s: 0 }), el(0, 42, 39, 36, 0, 'slate'),
    P(B([[-14, 48], [0, 42], [16, 48], [18, 66], [21, 80], [26, 83], [30, 75], [47, 80], [44, 102], [26, 111], [4, 105], [-12, 88], [-16, 64]]), 'ink', { s: 0, o: .22 }), P(B([[-12, 46], [0, 42], [12, 46], [13, 66], [17, 84], [26, 88], [33, 80], [43, 84], [40, 98], [24, 106], [6, 100], [-9, 84], [-13, 64]]), 'slate', { c: [4, 70], st: 0 }), ...eyes(21, 41), ...blush(28, 53)],
  penguin: () => [el(-18, 143, 17, 8, -6, 'mustard'), el(18, 143, 17, 8, 6, 'mustard'), P(B([[-38, 70], [-58, 98], [-60, 118], [-46, 112], [-34, 96]]), 'ink2'), P(B([[38, 70], [58, 98], [60, 118], [46, 112], [34, 96]]), 'ink2'), P(B([[0, 2], [32, 12], [44, 46], [46, 100], [34, 136], [0, 144], [-34, 136], [-46, 100], [-44, 46], [-32, 12]]), 'ink2', { c: [0, 74] }), P(B([[0, 32], [16, 22], [31, 34], [30, 56], [33, 98], [24, 128], [0, 134], [-24, 128], [-33, 98], [-30, 56], [-31, 34], [-16, 22]]), 'cream', { s: 0, c: [0, 80] }), P(B([[-9, 50], [0, 45], [9, 50], [0, 60]]), 'mustard', { s: 0, st: 0 }), ...eyes(15, 42), ...scarf('coral')],
  frog: () => [P(B([[-18, 118], [-34, 128], [-40, 152], [-54, 160], [-46, 168], [-26, 160], [-22, 140]]), 'sage'), P(B([[18, 118], [34, 128], [40, 152], [54, 160], [46, 168], [26, 160], [22, 140]]), 'sage'), el(-38, 94, 9, 27, 32, 'sage'), el(38, 94, 9, 27, -32, 'sage'), el(0, 98, 30, 36, 0, 'sage'), el(0, 106, 20, 24, 0, 'cream', { s: 0 }), el(-24, 14, 16, 16, 0, 'sage'), el(24, 14, 16, 16, 0, 'sage'), P(B([[0, 14], [36, 20], [49, 46], [34, 68], [0, 74], [-34, 68], [-49, 46], [-36, 20]]), 'sage', { c: [0, 44] }), el(-24, 13, 9, 9, 0, 'cream', { s: 0, st: 0 }), el(24, 13, 9, 9, 0, 'cream', { s: 0, st: 0 }), P('M-33 13a9 9 0 0 0 18 0z', 'ink', flat), P('M15 13a9 9 0 0 0 18 0z', 'ink', flat), ln('M-30 48q30 16 60 0', 2.4), ...blush(34, 54)],
  octopus: () => [...[[-44, -20], [-24, -9], [24, 9], [44, 20]].map(([x, t]) => P(B([[x * .6 - 8, 74], [x * .6 + 8, 74], [x + 8, 108], [x + t + 10, 134], [x + t - 2, 144], [x + t - 12, 132], [x - 8, 108]]), 'rose', { c: [x * .85, 108] })), P(B([[-10, 74], [10, 74], [10, 116], [14, 144], [0, 152], [-12, 144], [-10, 116]]), 'rose', { c: [0, 112] }), ...[[-54, 128], [-30, 126], [0, 134], [32, 126], [56, 128]].map(([x, y]) => el(x, y, 3.6, 3.6, 0, 'cream', { ...flat, o: .85 })), P(B([[0, -8], [38, 4], [52, 40], [42, 78], [0, 92], [-42, 78], [-52, 40], [-38, 4]]), 'rose', { c: [0, 42] }), el(-24, 12, 7, 5, -20, 'cream', { ...flat, o: .5 }), el(-34, 24, 4, 3, -20, 'cream', { ...flat, o: .5 }), ...sleepy(19, 50, 6), ln('M-5 60q5 4 10 0', 2), ...blush(33, 58).map(p => ({ ...p, f: 'coral' }))],
  capy: () => [...limbs('brown', 'caramel'), P(B([[0, 64], [30, 70], [36, 104], [28, 132], [0, 138], [-28, 132], [-36, 104], [-30, 70]]), 'brown', { c: [0, 100] }), el(-33, 14, 10, 9, -20, 'brown'), el(33, 14, 10, 9, 20, 'brown'), P(B([[0, 6], [34, 12], [44, 40], [40, 70], [20, 82], [0, 84], [-20, 82], [-40, 70], [-44, 40], [-34, 12]]), 'brown', { c: [0, 44] }), P(B([[0, 44], [24, 46], [31, 64], [22, 79], [0, 82], [-22, 79], [-31, 64], [-24, 46]]), 'caramel', { s: 0, c: [0, 63] }), el(-9, 55, 2.4, 1.8, 0, 'ink', flat), el(9, 55, 2.4, 1.8, 0, 'ink', flat), ln('M-8 69q8 5 16 0', 2), ...sleepy(22, 36, 5), el(0, -6, 15, 14, 0, 'orange'), P(B([[1, -19], [10, -30], [20, -27], [12, -19]]), 'sage', flat)],
  owl: () => [el(-14, 143, 10, 6, 0, 'mustard', { s: 0 }), el(14, 143, 10, 6, 0, 'mustard', { s: 0 }), P('M-40 22Q-46 -2 -38 -12Q-24 -4 -14 8Z', 'teal'), P('M40 22Q46 -2 38 -12Q24 -4 14 8Z', 'teal'), P(B([[0, 2], [34, 12], [46, 48], [46, 104], [30, 136], [0, 143], [-30, 136], [-46, 104], [-46, 48], [-34, 12]]), 'teal', { c: [0, 74] }), P(B([[0, 78], [26, 84], [30, 110], [16, 132], [0, 135], [-16, 132], [-30, 110], [-26, 84]]), 'cream', { s: 0, c: [0, 108] }), ln('M-20 98q5 6 10 0q5 6 10 0q5 6 10 0q5 6 10 0M-15 110q5 6 10 0q5 6 10 0q5 6 10 0M-10 122q5 6 10 0q5 6 10 0', 1.8, 'teal'), P(B([[-42, 64], [-54, 92], [-48, 122], [-36, 108], [-34, 80]]), 'teal'), P(B([[42, 64], [54, 92], [48, 122], [36, 108], [34, 80]]), 'teal'), el(-19, 42, 20, 20, 0, 'cream', { s: 0 }), el(19, 42, 20, 20, 0, 'cream', { s: 0 }), el(-17, 43, 9, 9.5, 0, 'ink', flat), el(17, 43, 9, 9.5, 0, 'ink', flat), el(-14, 39, 2.6, 2.6, 0, 'white', flat), el(20, 39, 2.6, 2.6, 0, 'white', flat), P('M-7 50Q0 46 7 50L0 64Z', 'mustard', flat)],
  whale: () => [P(B([[34, 128], [58, 124], [72, 106], [70, 88], [56, 80], [54, 68], [68, 66], [78, 74], [84, 62], [98, 62], [98, 76], [86, 86], [88, 110], [70, 136], [44, 144]]), 'slate', { c: [72, 100], st: 0 }),
    P(B([[-3, 26], [3, 26], [5, 8], [15, -3], [25, 6], [31, -2], [21, -15], [6, -11], [0, -2], [-6, -11], [-21, -15], [-31, -2], [-25, 6], [-15, -3], [-5, 8]]), 'slate', { c: [0, 2], s: 0, o: .75 }),
    P(B([[0, 20], [42, 32], [61, 72], [56, 114], [32, 141], [0, 147], [-32, 141], [-56, 114], [-61, 72], [-42, 32]]), 'slate', { c: [0, 84] }), P(B([[-55, 93], [-30, 101], [0, 103], [30, 101], [55, 93], [54, 115], [32, 140], [0, 146], [-32, 140], [-54, 115]]), 'cream', { s: 0, st: 0 }), ln('M-38 106q2 14 8 27M-20 108q1 16 5 32M0 109v33M20 108q-1 16 -5 32M38 106q-2 14 -8 27', 1.7, 'slate'),
    P(B([[-48, 100], [-66, 108], [-78, 126], [-64, 130], [-46, 118]]), 'slate'), P(B([[48, 100], [66, 108], [74, 126], [62, 130], [46, 118]]), 'slate'), ...eyes(18, 64, 4), ln('M-9 76q9 7 18 0', 2.2), ...blush(31, 78)],
};
/** The twelve, in the order a gift's number counts them: fixed, like every list a link's look goes by. */
export const ORDER = ['bear', 'rabbit', 'capy', 'fox', 'panda', 'cat', 'octopus', 'penguin', 'frog', 'elephant', 'owl', 'whale'];

const BIG = 'M-300-300h600v600h-600z';
/** The parts of a toy's picture, filled ones only. */
const solid = kind => TOYS[kind]().filter(p => p.d);

/** The box a toy fills: [left, top, right, bottom], its edge not counted. */
export function bounds(kind) {
    let [l, t, r, b] = [Infinity, Infinity, -Infinity, -Infinity];
    const at = (x, y) => ([l, t, r, b] = [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)]);
    for (const p of solid(kind)) {
        if (p.oval) {
            const [cx, cy, rx, ry, rot] = p.oval, a = (rot * Math.PI) / 180;
            const w = Math.hypot(rx * Math.cos(a), ry * Math.sin(a)), h = Math.hypot(rx * Math.sin(a), ry * Math.cos(a));
            at(cx - w, cy - h);
            at(cx + w, cy + h);
        } else {
            const n = p.d.replace(/a[^z]*z/gi, 'z').match(/-?[\d.]+/g).map(Number);
            for (let i = 0; i + 1 < n.length; i += 2) at(n[i], n[i + 1]);
        }
    }
    return [l, t, r, b].map(r1);
}

/**
 * A toy drawer for one SVG file: `style` 'flat' (one stepped shade) or 'felt' (a hard shadow under each piece, and
 * stitches inside it). The ids it makes begin with `pre`: one drawer per file, or two that begin differently, and never
 * with a letter from a to f (`#c1a` reads as a colour).
 * `only(part, index)`: which parts to draw, for a toy of which little shows.
 */
export function toys(style, pal, pre = 'k') {
    let n = 0;
    const paints = name => {
        const c = pal[name];
        if (c === undefined) throw new Error(`The palette has no "${name}"`);
        return typeof c === 'string' ? [[c, 1]] : [[c[0], 1], [c[1], c[2]]];
    };
    const op = x => (x < 1 ? ` fill-opacity="${Math.round(x * 100) / 100}"` : '');
    const fill = (d, name, o = 1) => paints(name).map(([c, a]) => `<path d="${d}" fill="${c}"${op(a * o)}/>`).join('');
    const line = (d, c, w, x = '') => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${x}/>`;
    function toy(kind, only = () => true) {
        let out = '';
        let run = null;
        const flush = () => {
            if (run) out += fill(run.d, run.f, run.o);
            run = null;
        };
        TOYS[kind]().forEach((p, i) => {
            if (!only(p, i)) return;
            if (p.line) {
                flush();
                out += line(p.line, paints(p.col)[0][0], p.w);
                return;
            }
            // Pieces with nothing of their own but a colour go down in one path.
            if (p.s === 0) {
                const o = p.o ?? 1;
                if (run && run.f === p.f && run.o === o) run.d += p.d;
                else {
                    flush();
                    run = { d: p.d, f: p.f, o };
                }
                return;
            }
            flush();
            const id = pre + (++n).toString(36);
            const inner = (dx, dy, a) => `<clipPath id="${id}"><path d="${p.d}"/></clipPath><g clip-path="url(#${id})"><path d="${BIG}${p.d}" fill-rule="evenodd" transform="translate(${dx} ${dy})" fill="${paints('ink')[0][0]}" fill-opacity="${a}"/></g>`;
            if (style === 'flat') out += fill(p.d, p.f, p.o ?? 1) + inner(-6, -6, 0.2);
            else {
                out += `<path d="${p.d}" fill="${paints('ink')[0][0]}" fill-opacity=".28" transform="translate(1.6 2.6)"/>` + fill(p.d, p.f, p.o ?? 1);
                // Stitches, a little inside the edge; on a pale piece, in a darker thread.
                if (p.st !== 0 && p.c) out += line(p.d, p.f === 'cream' ? paints('caramel')[0][0] : paints('cream')[0][0], 1.3, ` stroke-opacity=".8" stroke-dasharray="3.6 3" transform="translate(${r1(p.c[0] * 0.16)} ${r1(p.c[1] * 0.16)}) scale(.84)"`);
            }
        });
        flush();
        return out;
    }
    /** The toy's whole edge, like a sticker's: `w` wide, in one colour, to go under it. */
    const edge = (kind, name, w) => {
        const c = paints(name)[0][0];
        return `<path d="${solid(kind).map(p => p.d).join('')}" fill="${c}" stroke="${c}" stroke-width="${w * 2}" stroke-linejoin="round"/>`;
    };
    /** A toy in a heap: its middle at x, y, turned and scaled. */
    const put = (kind, x, y, turn, scale, only) => `<g transform="translate(${x} ${y})${turn ? ` rotate(${turn})` : ''} scale(${scale}) translate(0 -72)">${toy(kind, only)}</g>`;
    return { toy, edge, put };
}
