// Generator for the "plushies" wrapper art: a claw over a heap of plush toys, seen from close by, all of it cut from felt
// and sewn: a hard shadow under each piece, and stitches inside it.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas), but for the twelve
// toys, which are drawn in their own units.
// Run: node scripts/art/plushies.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORDER, bounds, toys } from './plush.mjs';
import { sanitizeSvg } from '../svg-allow.mjs';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'plushies');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* Twelve colours in all. Every other tone is one of them laid over another. */
const C = {
    ink: '#0F2A2D',
    pine: '#1B6A6A',
    plum: '#4C2F63',
    cream: '#FFEFD6',
    caramel: '#D2945A',
    rose: '#F2A097',
    coral: '#FF6B5E',
    orange: '#F08A4B',
    mustard: '#FFC46B',
    sage: '#8DBB8B',
    slate: '#7C93D6',
    teal: '#3FA79E',
};
/** [under, over, how much]: what stands for a tone between two. */
const METAL = [C.plum, C.cream, 0.62], DARK = [C.plum, C.cream, 0.3];
const PAL = { ...C, white: C.cream, brown: [C.caramel, C.ink, 0.28], ink2: [C.ink, C.cream, 0.14], grey: [C.plum, C.cream, 0.58] };

const n1 = n => String(Math.round(n * 10) / 10);
const paints = f => (Array.isArray(f) ? [[f[0], 1], [f[1], f[2]]] : [[f, 1]]);
const alpha = (a, what = 'fill') => (a < 1 ? ` ${what}-opacity="${Math.round(a * 100) / 100}"` : '');
const path = (d, f, a = 1, x = '') => paints(f).map(([c, k]) => `<path d="${d}" fill="${c}"${alpha(k * a)}${x}/>`).join('');
const rect = (x, y, w, h, f, r = 0, a = 1) => paints(f).map(([c, k]) => `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}"${r ? ` rx="${r}"` : ''} fill="${c}"${alpha(k * a)}/>`).join('');
const circ = (x, y, r, f, a = 1) => paints(f).map(([c, k]) => `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}" fill="${c}"${alpha(k * a)}/>`).join('');
const line = (d, c, w, a = 1, x = '') => paints(c).map(([col, k]) => `<path d="${d}" fill="none" stroke="${col}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${alpha(k * a, 'stroke')}${x}/>`).join('');
/** A running stitch. */
const stitch = (d, c = C.cream, a = 0.7, w = 1.4) => line(d, c, w, a, ' stroke-dasharray="4.6 4"');
const ring = (cx, cy, r) => `M${n1(cx - r)} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
/** A disc of felt with a scalloped edge. */
const scallop = (cx, cy, r, n, b) => {
    let d = '';
    for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2, at = `${n1(cx + r * Math.cos(a))} ${n1(cy + r * Math.sin(a))}`;
        d += i ? `A${b} ${b} 0 0 1 ${at}` : `M${at}`;
    }
    return d + 'Z';
};

let total = 0;
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    const out = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
    if (out.problems.length > 0) throw new Error(`${name}: ${out.problems.join(' ')}`);
    total += out.svg.length;
    writeFileSync(join(OUT, `${name}.svg`), out.svg);
}

/** Where the claw hangs, closed: its hub. It is drawn at this scale. */
const HUB = [180, 64], K = 1.3;

/* ---- the booth: striped felt, a scalloped valance along the top ---- */
{
    let s = rect(-6, -6, 372, 462, C.pine) + rect(-6, -6, 372, 462, C.ink, 0, 0.45);
    let bars = '', seams = '';
    for (let i = 1; i < 10; i += 2) {
        const x = i * 38 - 12;
        bars += `M${x} -6h38v462h-38z`;
        seams += `M${x + 4} -6V456M${x + 34} -6V456`;
    }
    s += path(bars, C.pine) + stitch(seams, C.cream, 0.3, 1.2);
    // Felt dots on the dark stripes: the wall behind a fairground stall is never bare.
    let spots = '';
    for (let i = 0; i < 10; i += 2) for (let y = 62; y < 220; y += 46) spots += ring(i * 38 + 7, y + (i % 4 ? 23 : 0), 7);
    s += path(spots, C.teal, 0.4) + `<ellipse cx="180" cy="150" rx="240" ry="190" fill="url(#g)"/><radialGradient id="g"><stop offset="0" stop-color="${C.mustard}" stop-opacity=".38"/><stop offset="1" stop-color="${C.mustard}" stop-opacity="0"/></radialGradient>`;
    const hem = 'M-10 -10h380v26' + 'q-19 22 -38 0'.repeat(10) + 'z';
    s += path(hem, C.ink, 0.5, ' transform="translate(0 4)"') + path(hem, C.coral) + stitch('M-10 9' + 'q19 20 38 0'.repeat(10), C.cream, 0.9);
    svg('booth', [-6, -6, 372, 462], s);
}

/* ---- the flower of felt that opens behind the toy ---- */
{
    const big = scallop(160, 160, 132, 20, 22);
    let s = path(big, C.ink, 0.35, ' transform="translate(2 5)"') + path(big, C.mustard) + stitch(ring(160, 160, 130), C.cream, 0.95, 1.6);
    s += path(scallop(160, 160, 112, 26, 14), C.coral) + circ(160, 160, 102, C.plum) + stitch(ring(160, 160, 94));
    svg('flower', [0, 0, 320, 320], s);
}

/* ---- the claw: a cable with its hub and the finger behind, and two fingers that turn about the hub ---- */
{
    const claw = inner => `<g transform="translate(${HUB}) scale(${K})">${inner}</g>`;
    const mirror = inner => `<g transform="scale(-1 1)">${inner}</g>`;
    const finger = 'M6 -2C34 2 47 22 45 46C44 66 37 80 25 90';
    const whole = line(finger, C.ink, 11) + line(finger, METAL, 7.5) + line('M10 -1C33 4 42 22 41 44', C.cream, 2) + circ(25, 90, 6.4, C.ink) + circ(25, 90, 4.8, C.coral) + circ(36, 14, 4.5, C.ink) + circ(36, 14, 2.6, C.cream);
    let twist = '';
    for (let y = -38; y > -206; y -= 8) twist += `M-2.4 ${y}l4.8 -4`;
    const behind = line('M0 -2Q3 30 0 46', C.ink, 10) + line('M0 -2Q3 30 0 46', DARK, 6.5) + circ(0, 48, 5.5, C.ink) + circ(0, 48, 3.8, C.coral);
    const hub = rect(-3, -210, 6, 182, C.ink) + line(twist, C.cream, 1.3) + path('M-13 -34h26l5 12h-36z', C.ink) + rect(-23, -24, 46, 28, C.ink, 9) + rect(-20, -21, 40, 22, C.mustard, 7) + rect(-20, -13, 40, 6, C.coral) + circ(0, 3, 9, C.ink) + circ(0, 3, 6, METAL) + circ(0, 3, 2, C.ink);
    svg('hub', [148, -210, 64, 346], claw(behind + hub));
    svg('finger-r', [178, 52, 74, 140], claw(whole));
    svg('finger-l', [108, 52, 74, 140], claw(mirror(whole)));
}

/* ---- the heap, in three rows; only what shows of each toy is drawn ---- */
{
    /** The pieces of a toy that begin above this line of its own. */
    const above = y => p => (p.oval ? p.oval[1] - p.oval[3] < y : p.d ? Math.min(...p.d.match(/-?[\d.]+ -?[\d.]+/g).map(x => Number(x.split(' ')[1]))) < y : Number(/M-?[\d.]+ (-?[\d.]+)/.exec(p.line)[1]) < y);
    const row = (name, box, list) => {
        const t = toys('felt', PAL, 'k');
        svg(name, box, list.map(([k, x, y, turn, z, to]) => t.put(k, x, y, turn, z, above(to))).join(''));
    };
    row('heap-3', [-50, 124, 460, 236], [['whale', 24, 232, -8, 0.84, 120], ['penguin', 268, 214, 10, 0.86, 100], ['owl', 94, 216, -8, 0.86, 100], ['elephant', 340, 232, 8, 0.86, 100], ['rabbit', 178, 234, 2, 0.82, 200]]);
    row('heap-2', [-54, 206, 468, 200], [['frog', 36, 306, -14, 0.98, 92], ['octopus', 326, 308, 12, 0.96, 74], ['bear', 118, 306, -6, 1, 100], ['panda', 238, 308, 8, 1, 100]]);
    row('heap-1', [-60, 300, 480, 190], [['fox', 26, 404, -10, 1.14, 100], ['cat', 334, 402, 12, 1.14, 100], ['capy', 126, 414, 6, 1.16, 92], ['penguin', 232, 414, -6, 1.14, 90]]);
}

/* ---- buttons and ends of thread ---- */
const button = c => circ(6, 6, 6, c) + circ(4.2, 6, 1.1, C.ink) + circ(7.8, 6, 1.1, C.ink);
svg('button-a', [0, 0, 12, 12], button(C.coral));
svg('button-b', [0, 0, 12, 12], button(C.mustard));
svg('button-c', [0, 0, 12, 12], button(C.cream));
svg('thread-a', [0, 0, 18, 10], line('M2 5q3.5 -6 7 0t7 0', C.sage, 2.2));
svg('thread-b', [0, 0, 18, 10], line('M2 5q3.5 -6 7 0t7 0', C.rose, 2.2));

/* ---- the twelve toys, one file each, all in one box: hung by the head, so the tops line up. The whale is all
   head, so its tail pushes it over a little; the capybara hangs lower, for the fruit on its head to clear the claw. ---- */
const TOY = [-104, -52, 208, 224];
for (const kind of ORDER) {
    const t = toys('felt', PAL, 't');
    const [left, , right] = bounds(kind);
    const x = kind === 'whale' ? -0.25 * (left + right) : 0;
    svg(`toy-${kind}`, TOY, `<g transform="translate(${n1(x)} ${kind === 'capy' ? 11 : 0})">${t.edge(kind, 'cream', 3.6)}${t.toy(kind)}</g>`);
}
console.log(`plushies: ${(total / 1024).toFixed(0)} kB`);
