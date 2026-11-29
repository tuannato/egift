// Generator for the "aisle" wrapper art: a garden aisle for a wedding, in flat botanical gouache.
// A white runner leads in perspective between rows of chairs and small lanterns, walled by clipped
// hedges with big trees behind, to a plain white arch; a blush ribbon is tied across the aisle in
// the foreground with a bow. Opening: the bow comes undone, the ribbon falls away, the arch blooms
// from its base to its crown, and light opens behind it.
// Flat fills, at most one hard-edged shade shape per form, no outline, no filter, no blend mode.
// The only gradients are alpha fades of the light behind the arch. Every colour is in the palette `C`.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas) and
// prints the boxes and pivots the definition (src/wrappers/aisle.ts) carries.
// Run: node scripts/art/aisle.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'aisle');
if (!OUT.endsWith('wrappers/aisle')) throw new Error('out dir must be public/wrappers/aisle');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: warm cream and white, a sand shade; blush, rose and a deep wine-rose; three greens
   from sage to a deep garden green; one gold for the light. */
const C = {
    cream: '#F6EEDF',
    white: '#FFFCF5',
    sand: '#E6D5BD',
    blush: '#F0C6C3',
    rose: '#D98F98',
    wine: '#A64B5E',
    sage: '#B7C9A3',
    sageMid: '#88A585',
    green: '#57795F',
    deep: '#2B4637',
    gold: '#D9AD5E',
};

const TAU = Math.PI * 2;
const f = n => String(Math.round(n * 100) / 100);
const rad = d => (d * Math.PI) / 180;

/* ---- bounding box of what is drawn, so each layer's box is tight ---- */
let BB = null;
const tr = (x, y) => {
    if (BB === null) BB = [x, y, x, y];
    else BB = [Math.min(BB[0], x), Math.min(BB[1], y), Math.max(BB[2], x), Math.max(BB[3], y)];
};
const P = ([x, y]) => (tr(x, y), `${f(x)} ${f(y)}`);
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(P).join('L')}Z" fill="${fill}"${extra}/>`;
const rect = (x, y, w, h, fill, extra = '') => (tr(x, y), tr(x + w, y + h), `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}"${extra}/>`);
const circle = (cx, cy, r, fill, extra = '') => (tr(cx - r, cy - r), tr(cx + r, cy + r), `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"${extra}/>`);

const boxes = {};
/** Write a layer. With no `box`, the box is what was drawn, rounded out by `pad`. */
function svg(name, inner, o = {}) {
    let box = o.box;
    if (!box) {
        const p = o.pad ?? 1;
        const x = Math.floor(BB[0] - p), y = Math.floor(BB[1] - p);
        box = [x, y, Math.ceil(BB[2] + p) - x, Math.ceil(BB[3] + p) - y];
    }
    BB = null;
    const [x, y, w, h] = box;
    writeFileSync(join(OUT, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
    boxes[name] = o.origin ? { box, origin: [Math.round(((o.origin[0] - x) / w) * 1000) / 1000, Math.round(((o.origin[1] - y) / h) * 1000) / 1000] } : { box };
}

/** A small seeded generator, so every run draws the same garden. */
function seeded(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let z = a;
        z = Math.imul(z ^ (z >>> 15), z | 1);
        z ^= z + Math.imul(z ^ (z >>> 7), z | 61);
        return ((z ^ (z >>> 14)) >>> 0) / 4294967296;
    };
}

/**
 * An irregular lobed mass: valleys on an inner ring, each span between two valleys a bulging lobe
 * of its own size. Blossoms, canopies and clouds are all made of these, never of equal circles.
 */
function lobed(cx, cy, r, n, rnd, fill, o = {}) {
    const sx = o.sx ?? 1, sy = o.sy ?? 1, rot = rad(o.rot ?? 0), valley = o.valley ?? 0.76, jit = o.jit ?? 0.16;
    const a0 = o.a0 ?? rnd() * TAU;
    const angs = [];
    for (let i = 0; i < n; i += 1) angs.push(a0 + (i + (rnd() - 0.5) * 0.45) * (TAU / n));
    const at = (a, k) => {
        const x = Math.cos(a) * k * r * sx, y = Math.sin(a) * k * r * sy;
        return [cx + x * Math.cos(rot) - y * Math.sin(rot), cy + x * Math.sin(rot) + y * Math.cos(rot)];
    };
    const vs = angs.map(a => at(a, valley * (1 + (rnd() - 0.5) * 0.12)));
    let d = `M${P(vs[0])}`;
    for (let i = 0; i < n; i += 1) {
        const a = angs[i], b = i === n - 1 ? angs[0] + TAU : angs[i + 1];
        const tip = 1 + (rnd() - 0.5) * 2 * jit;
        const half = (b - a) / 2;
        const c = at(a + half, 2 * tip - valley * Math.cos(half));
        const v0 = vs[i], v1 = vs[(i + 1) % n];
        for (const t of [0.25, 0.5, 0.75]) tr((1 - t) ** 2 * v0[0] + 2 * t * (1 - t) * c[0] + t * t * v1[0], (1 - t) ** 2 * v0[1] + 2 * t * (1 - t) * c[1] + t * t * v1[1]);
        d += `Q${f(c[0])} ${f(c[1])} ${f(v1[0])} ${f(v1[1])}`;
    }
    return `<path d="${d}Z" fill="${fill}"${o.extra ?? ''}/>`;
}

/** An almond leaf from its base, `deg` its direction; the half on one side of the midrib a tone darker. */
function leaf(x, y, len, w, deg, fill, shade) {
    const dx = Math.cos(rad(deg)), dy = Math.sin(rad(deg));
    const tip = [x + dx * len, y + dy * len];
    const m = [x + dx * len * 0.45, y + dy * len * 0.45];
    const c1 = [m[0] - dy * w, m[1] + dx * w], c2 = [m[0] + dy * w, m[1] - dx * w];
    tr(...[m[0] - dy * w * 0.5, m[1] + dx * w * 0.5]);
    tr(...[m[0] + dy * w * 0.5, m[1] - dx * w * 0.5]);
    let s = `<path d="M${P([x, y])}Q${f(c1[0])} ${f(c1[1])} ${P(tip)}Q${f(c2[0])} ${f(c2[1])} ${f(x)} ${f(y)}Z" fill="${fill}"/>`;
    if (shade) s += `<path d="M${f(x)} ${f(y)}Q${f(c2[0])} ${f(c2[1])} ${f(tip[0])} ${f(tip[1])}Z" fill="${shade}"/>`;
    return s;
}

/** The flower kinds: outer tone, shade tone, heart. */
const KIND = {
    white: [C.white, C.sand, C.gold],
    blush: [C.blush, C.rose, C.wine],
    rose: [C.rose, C.wine, C.gold],
};

/** A garden rose seen from above: an outer lobed ring, a shaded inner ring, a tighter ring, a heart. */
function flower(cx, cy, r, kind, rnd) {
    const [a, b, h] = KIND[kind];
    let s = lobed(cx, cy, r, 5 + Math.floor(rnd() * 3), rnd, a, { valley: 0.74, jit: 0.14 });
    s += lobed(cx + r * 0.1, cy + r * 0.12, r * 0.66, 5, rnd, b, { valley: 0.72 });
    s += lobed(cx - r * 0.04, cy - r * 0.03, r * 0.44, 4 + Math.floor(rnd() * 2), rnd, a, { valley: 0.7 });
    s += lobed(cx + r * 0.02, cy, r * 0.17, 4, rnd, h, { valley: 0.7, jit: 0.1 });
    return s;
}

/** A closed bud: a fat drop of colour in a cup of two small leaves. */
function bud(x, y, len, deg, kind) {
    const [a, b] = KIND[kind];
    return leaf(x, y, len, len * 0.42, deg, a, b) + leaf(x, y, len * 0.5, len * 0.2, deg - 28, C.sageMid) + leaf(x, y, len * 0.5, len * 0.2, deg + 28, C.green);
}

/**
 * A cluster of flowers along a line: leaves first, radiating along and out of the line, then the
 * blooms small to large, then buds at the ends. `deg` is the direction of the line.
 */
function cluster(cx, cy, deg, len, rnd, o = {}) {
    const T = [Math.cos(rad(deg)), Math.sin(rad(deg))], N = [-T[1], T[0]];
    const at = (t, n) => [cx + T[0] * t + N[0] * n, cy + T[1] * t + N[1] * n];
    const r0 = o.r ?? 11, kinds = o.kinds ?? ['white', 'blush', 'rose'];
    let s = '';
    const nl = o.leaves ?? 8;
    for (let i = 0; i < nl; i += 1) {
        const t = ((i + 0.5) / nl - 0.5) * len * 1.15;
        const [x, y] = at(t, (rnd() - 0.5) * r0 * 0.8);
        const out = (t >= 0 ? deg : deg + 180) + (i % 2 ? 1 : -1) * (25 + rnd() * 40);
        const dark = i % 3 === 0;
        s += leaf(x, y, r0 * (1.3 + rnd() * 0.8), r0 * 0.42, out, dark ? C.green : C.sageMid, dark ? C.deep : C.green);
    }
    const nf = o.n ?? 4;
    const fl = [];
    for (let i = 0; i < nf; i += 1) {
        const t = ((i + 0.5) / nf - 0.5) * len + (rnd() - 0.5) * 4;
        fl.push({ p: at(t, (i % 2 ? 1 : -1) * r0 * 0.35 + (rnd() - 0.5) * 3), r: r0 * (0.68 + rnd() * 0.5) * (o.big === i ? 1.3 : 1), k: kinds[i % kinds.length] });
    }
    fl.sort((a, b) => a.r - b.r);
    for (const q of fl) s += flower(q.p[0], q.p[1], q.r, q.k, rnd);
    if (o.buds !== false) {
        s += bud(...at(len * 0.62, -2), r0 * 0.9, deg - 10, kinds[1]);
        s += bud(...at(-len * 0.6, 2), r0 * 0.8, deg + 190, kinds[0]);
    }
    return s;
}

/* ---- the view: the ground falls away to a horizon at y 206 with its vanishing point at x 180. At
   depth k (1 at the canvas's foot) a metre across is 150k and the ground lies at 206 + 244k. ---- */
const VX = 180, HOR = 206;
const gx = (X, k) => VX + 150 * X * k;
const gy = k => HOR + 244 * k;
const hy = (h, k) => gy(k) - 150 * h * k;
/** The arch: its feet at depth K_ARCH, outer half-width 72, frame 10 thick, crown centre 200. */
const K_ARCH = 0.369, AB = gy(K_ARCH), AR = 72, AW = 10, AC = 200;

/* ---- sky: blush above, cream at the horizon, two soft clouds, and the far trees standing behind the arch ---- */
{
    const rnd = seeded(11);
    let s = rect(-6, -6, 372, 222, C.blush);
    // The cream band low in the sky, its top edge a slow wave.
    const band = [[-6, 216], [-6, 128]];
    for (let x = -6; x <= 366; x += 12) band.push([x, 128 + 10 * Math.sin(x / 38) + 5 * Math.sin(x / 13)]);
    band.push([366, 216]);
    s += poly(band, C.cream);
    s += lobed(130, 52, 34, 7, rnd, C.white, { sy: 0.36, jit: 0.22 }) + lobed(166, 50, 22, 6, rnd, C.white, { sy: 0.4 });
    s += lobed(262, 90, 28, 6, rnd, C.white, { sy: 0.34, jit: 0.2 });
    // Far trees: a low line of crowns across, rising behind the arch; the light side sage, a shade lobe green.
    const crowns = [[30, 176, 40], [76, 160, 36], [118, 150, 40], [156, 128, 46], [204, 124, 50], [246, 146, 42], [290, 160, 38], [336, 172, 40]];
    for (const [x, y, r] of crowns) s += lobed(x, y + 30, r, 7, rnd, C.sageMid, { sy: 1.05, jit: 0.12 });
    s += rect(-6, 190, 372, 26, C.sageMid);
    for (const [x, y, r] of crowns) s += lobed(x + r * 0.28, y + 48, r * 0.62, 6, rnd, C.green, { sy: 0.9 });
    s += rect(-6, 202, 372, 14, C.green);
    svg('sky', s, { box: [-6, -6, 372, 222] });
}

/* ---- trees on both sides: big lobed canopies, lit sage on the upper side, a deep shade low and inside ---- */
function canopy(base, lit, shade, rnd, trunks) {
    let s = '';
    for (const [x, y, w] of trunks) s += poly([[x - w, 240], [x - w * 0.6, y], [x + w * 0.6, y], [x + w, 240]], C.deep);
    // Many shallow lobes of uneven size: a canopy's edge, not a rosette.
    const leafy = { valley: 0.88, jit: 0.24 };
    for (const [x, y, r] of base) s += lobed(x, y, r, 11, rnd, C.green, leafy);
    for (const [x, y, r] of shade) s += lobed(x, y, r, 10, rnd, C.deep, { ...leafy, sy: 0.78, rot: -18 });
    for (const [x, y, r] of lit) s += lobed(x, y, r, 10, rnd, C.sageMid, { ...leafy, sy: 0.74, rot: -14 });
    return s;
}
{
    const rnd = seeded(21);
    const s = canopy(
        [[14, 20, 62], [74, 8, 44], [36, 98, 56], [96, 82, 32], [8, 168, 52], [62, 162, 40], [100, 146, 22]],
        [[8, 2, 40], [60, -6, 30], [24, 74, 34], [84, 64, 18], [-4, 140, 30], [48, 140, 20]],
        [[70, 120, 26], [44, 196, 30], [96, 172, 16], [14, 214, 26]],
        rnd,
        [[58, 190, 7], [18, 196, 8]],
    );
    svg('trees-l', s, { origin: [40, 240] });
}
{
    const rnd = seeded(31);
    const s = canopy(
        [[350, 30, 60], [292, 10, 40], [330, 112, 58], [270, 96, 30], [356, 182, 52], [300, 168, 38], [264, 150, 20]],
        [[338, 10, 40], [290, -6, 26], [316, 86, 34], [268, 74, 16], [340, 150, 30], [296, 146, 18]],
        [[296, 130, 26], [320, 204, 30], [268, 176, 14], [356, 220, 24]],
        rnd,
        [[304, 190, 7], [344, 196, 8]],
    );
    svg('trees-r', s, { origin: [320, 240] });
}

/* ---- the ground: lawn, the hedges that wall the garden, the path beyond the arch, the runner with
   its petals, lanterns along the runner and rows of chairs set back on both sides ---- */
{
    const rnd = seeded(41);
    let s = rect(-6, HOR, 372, 456 - HOR, C.sage);
    // The path beyond the arch, narrowing through the gap in the far hedge.
    s += poly([[gx(-0.5, K_ARCH), AB], [gx(-0.3, 0.2), gy(0.2)], [gx(0.3, 0.2), gy(0.2)], [gx(0.5, K_ARCH), AB]], C.sand);
    // The far hedge across the garden, with a gap for the path; its top a lighter sliver.
    const KF = 0.3, XW = 2.75, KB = 1 / (1 / KF + 0.6);
    for (const side of [-1, 1]) {
        const xi = gx(side * 0.42, KF), xo = gx(side * XW, KF);
        const top = hy(1.2, KF), bot = gy(KF);
        const wob = [];
        const n = 8;
        for (let i = 0; i <= n; i += 1) wob.push([xi + (xo - xi) * (i / n), top + (i % 2 ? 1.2 : -0.4)]);
        s += poly([[xi, bot], ...wob, [xo, bot]], C.sageMid);
        s += poly([[xi, top], [gx(side * 0.42, KB), hy(1.2, KB)], [gx(side * XW, KB), hy(1.2, KB)], [xo, top]], C.sage);
        // The hedge's foot in its own shade.
        s += poly([[xi, bot - 7], [xo, bot - 7], [xo, bot], [xi, bot]], C.green);
        // The end of the hedge at the gap, seen side on.
        s += poly([[xi, top], [gx(side * 0.42, KB), hy(1.2, KB)], [gx(side * 0.42, KB), gy(KB)], [xi, bot]], C.green);
    }
    // The tall hedge walls down both sides, from the far hedge to beyond the canvas.
    const KE = 0.47;
    for (const side of [-1, 1]) {
        const far = [gx(side * XW, KF), hy(1.8, KF)], farB = [gx(side * XW, KF), gy(KF)];
        const near = [gx(side * XW, KE), hy(1.8, KE)], nearB = [gx(side * XW, KE), gy(KE)];
        const top = [far];
        for (let i = 1; i <= 6; i += 1) {
            const k = KF + ((KE - KF) * i) / 6;
            top.push([gx(side * XW, k), hy(1.8, k) + (i % 2 ? -1.5 : 0.5)]);
        }
        s += poly([farB, ...top, nearB], C.sageMid);
        // The lower third of the wall in shade.
        s += poly([[farB[0], farB[1] - 16], [nearB[0], nearB[1] - 24], nearB, farB], C.green);
        // Its foot on the lawn, a strip of shadow toward the aisle.
        s += poly([farB, nearB, [gx(side * (XW - 0.3), KE), gy(KE)], [gx(side * (XW - 0.3), KF), gy(KF)]], C.sageMid);
        void near;
    }
    // The runner: white, a blush hem along each edge.
    const K0 = K_ARCH, K1 = 1.03;
    s += poly([[gx(-0.6, K1), gy(K1)], [gx(-0.6, K0), gy(K0)], [gx(0.6, K0), gy(K0)], [gx(0.6, K1), gy(K1)]], C.blush);
    s += poly([[gx(-0.54, K1), gy(K1)], [gx(-0.54, K0), gy(K0)], [gx(0.54, K0), gy(K0)], [gx(0.54, K1), gy(K1)]], C.white);
    // Petals strewn on the runner, more toward the edges and the front.
    for (let i = 0; i < 46; i += 1) {
        const k = K0 + 0.04 + Math.pow(rnd(), 0.7) * (K1 - K0 - 0.04);
        const side = rnd() < 0.5 ? -1 : 1;
        const X = side * (0.54 - Math.pow(rnd(), 1.6) * 0.5);
        const x = gx(X, k), y = gy(k), r = 2 + 4.4 * k * (0.7 + rnd() * 0.5);
        const kind = rnd() < 0.62 ? 'blush' : 'rose';
        s += leaf(x - r, y, r * 2, r * 0.55, rnd() * 360, KIND[kind][0], kind === 'rose' ? C.wine : C.rose);
    }
    // Rows of chairs on both sides, seen from behind and a little above: an open back (two posts, a
    // rounded top rail, one cross rail), the seat seen beyond it, four thin legs; the chair by the
    // aisle wears a small posy. Far rows first.
    const chair = (X0, X1, k, posy, side) => {
        const xa = gx(X0, k), xb = gx(X1, k);
        const l = Math.min(xa, xb), w = Math.abs(xb - xa);
        const top = hy(0.95, k), seat = hy(0.47, k), g = gy(k);
        // The seat runs on beyond the back; drawn short, or the near chairs smear into planks.
        const k2 = 1 / (1 / k + 0.12);
        const fa = gx(X0, k2), fb = gx(X1, k2), fl = Math.min(fa, fb), fw = Math.abs(fb - fa), seatF = hy(0.47, k2), gF = gy(k2);
        const lw = Math.max(1.1, 2.6 * k), H = seat - top, pw = w * 0.13, rr = w * 0.3;
        // Front legs, then the seat, then the rear legs.
        let c = rect(fl + fw * 0.08, seatF, lw, gF - seatF, C.sand) + rect(fl + fw * 0.92 - lw, seatF, lw, gF - seatF, C.sand);
        c += poly([[l, seat], [fl, seatF], [fl + fw, seatF], [l + w, seat]], C.sand);
        c += rect(l, seat, w, Math.max(1.5, 4 * k), C.sand);
        c += rect(l + w * 0.06, seat, lw, g - seat, C.sand) + rect(l + w * 0.94 - lw, seat, lw, g - seat, C.sand);
        // The back: an outline with two openings, the lawn seen through them.
        const outer = `M${P([l, seat])}L${P([l, top + rr])}Q${f(l)} ${f(top)} ${P([l + rr, top])}L${P([l + w - rr, top])}Q${f(l + w)} ${f(top)} ${P([l + w, top + rr])}L${P([l + w, seat])}Z`;
        const hole = (y0, y1) => `M${f(l + pw)} ${f(y0)}L${f(l + w - pw)} ${f(y0)}L${f(l + w - pw)} ${f(y1)}L${f(l + pw)} ${f(y1)}Z`;
        c += `<path d="${outer}${hole(top + H * 0.24, top + H * 0.56)}${hole(top + H * 0.68, seat)}" fill="${C.white}" fill-rule="evenodd"/>`;
        // The shaded post: the side away from the light.
        c += rect(l + w - pw * 0.55, top + rr * 0.7, pw * 0.55, seat - top - rr * 0.7, C.sand);
        if (posy) {
            const px = side < 0 ? l + w : l, py = top + (seat - top) * 0.28;
            c += leaf(px, py, 15 * k, 5 * k, 70 + side * 20, C.blush, C.rose) + leaf(px, py, 11 * k, 4 * k, 110 + side * 30, C.blush, C.rose);
            c += leaf(px, py, 16 * k, 6 * k, side < 0 ? 200 : -20, C.sageMid, C.green) + leaf(px, py, 14 * k, 5 * k, side < 0 ? 240 : -60, C.green, C.deep);
            c += flower(px, py, 9 * k, 'blush', rnd) + flower(px + side * 7 * k, py + 6 * k, 6.5 * k, 'white', rnd);
        }
        return c;
    };
    // Lanterns on the lawn along the runner: a gold cap, a white glass with a flame, a gold foot.
    const lantern = (X, k) => {
        const x = gx(X, k), g = gy(k), w = 0.2 * 150 * k, h = 0.44 * 150 * k;
        let c = poly([[x - w * 0.62, g - h * 0.74], [x - w * 0.3, g - h * 0.92], [x + w * 0.3, g - h * 0.92], [x + w * 0.62, g - h * 0.74]], C.gold);
        c += rect(x - w * 0.12, g - h, w * 0.24, h * 0.1, C.gold);
        c += rect(x - w * 0.5, g - h * 0.74, w, h * 0.64, C.white);
        c += rect(x + w * 0.22, g - h * 0.74, w * 0.28, h * 0.64, C.cream);
        c += leaf(x, g - h * 0.24, h * 0.3, w * 0.16, -90, C.gold);
        c += rect(x - w * 0.58, g - h * 0.12, w * 1.16, h * 0.12, C.gold);
        return c;
    };
    const ROWS = [0.5, 0.63, 0.8, 1.0];
    const LANTERNS = [0.44, 0.53, 0.66, 0.84, 1.08];
    // Everything in depth order, far to near, so nearer things cover farther ones.
    const items = [];
    for (const k of ROWS) for (const side of [-1, 1]) {
        items.push({ k, d: () => chair(side * 1.3, side * 1.75, k, true, side) });
        items.push({ k: k + 1e-4, d: () => chair(side * 1.85, side * 2.3, k, false, side) });
    }
    for (const k of LANTERNS) for (const side of [-1, 1]) items.push({ k, d: () => lantern(side * 0.8, k) });
    items.sort((a, b) => a.k - b.k);
    for (const it of items) s += it.d();
    svg('ground', s, { box: [-6, 190, 372, 266] });
}

/* ---- the light behind the arch: a pale sun low in the gap, a wide warm glow, rays fading as they go ---- */
const SUN = [VX, AC + 6];
{
    let s = `<defs><radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${SUN[0]}" cy="${SUN[1]}" r="132"><stop offset="0" stop-color="${C.white}" stop-opacity="0.9"/><stop offset="0.13" stop-color="${C.white}" stop-opacity="0.55"/><stop offset="0.4" stop-color="${C.white}" stop-opacity="0.3"/><stop offset="0.7" stop-color="${C.gold}" stop-opacity="0.09"/><stop offset="1" stop-color="${C.gold}" stop-opacity="0"/></radialGradient>`;
    s += `<radialGradient id="r" gradientUnits="userSpaceOnUse" cx="${SUN[0]}" cy="${SUN[1]}" r="130"><stop offset="0" stop-color="${C.white}" stop-opacity="0.55"/><stop offset="0.35" stop-color="${C.white}" stop-opacity="0.22"/><stop offset="0.6" stop-color="${C.gold}" stop-opacity="0.12"/><stop offset="1" stop-color="${C.gold}" stop-opacity="0"/></radialGradient></defs>`;
    s += circle(SUN[0], SUN[1], 132, 'url(#g)');
    for (let i = 0; i < 14; i += 1) {
        const a = rad(-90 + (i - 6.5) * (360 / 14) + (i % 2 ? 4 : -3)), h = rad(i % 3 ? 3.2 : 5);
        const L = i % 2 ? 118 : 130;
        s += poly([SUN, [SUN[0] + Math.cos(a - h) * L, SUN[1] + Math.sin(a - h) * L], [SUN[0] + Math.cos(a + h) * L, SUN[1] + Math.sin(a + h) * L]], 'url(#r)');
    }
    s += circle(SUN[0], SUN[1], 21, C.white, ' opacity="0.45"') + circle(SUN[0], SUN[1], 15, C.white);
    BB = null;
    svg('glow', s, { box: [48, 74, 264, 264], origin: SUN });
}

/* ---- the arch: a plain white frame, its inner faces a sand sliver, feet on the lawn, a vine and a few leaves ---- */
{
    const rnd = seeded(51);
    const xl = VX - AR, xr = VX + AR, ri = AR - AW;
    let s = `<path d="M${P([xl, AB])}L${P([xl, AC])}A${AR} ${AR} 0 0 1 ${P([xr, AC])}L${P([xr, AB])}L${f(xr - AW)} ${f(AB)}L${f(xr - AW)} ${f(AC)}A${ri} ${ri} 0 0 0 ${f(xl + AW)} ${f(AC)}L${f(xl + AW)} ${f(AB)}Z" fill="${C.white}"/>`;
    tr(VX, AC - AR);
    // The inner faces of the frame, seen a little from the front: a sand sliver along the inside.
    const ri2 = ri - 3;
    s += `<path d="M${f(xl + AW)} ${f(AB)}L${f(xl + AW)} ${f(AC)}A${ri} ${ri} 0 0 1 ${f(xr - AW)} ${f(AC)}L${f(xr - AW)} ${f(AB)}L${f(xr - AW - 3)} ${f(AB - 2)}L${f(xr - AW - 3)} ${f(AC)}A${ri2} ${ri2} 0 0 0 ${f(xl + AW + 3)} ${f(AC)}L${f(xl + AW + 3)} ${f(AB - 2)}Z" fill="${C.sand}"/>`;
    // Feet.
    s += rect(xl - 4, AB - 7, AW + 8, 9, C.sand) + rect(xr - AW - 4, AB - 7, AW + 8, 9, C.sand);
    // A vine climbing the left post, a sprig on the right shoulder.
    let vine = `M${P([xl + 5, AB - 8])}`;
    for (let y = AB - 8, i = 0; y > AC - 4; y -= 14, i += 1) vine += `Q${f(xl + 5 + (i % 2 ? 9 : -9))} ${f(y - 7)} ${P([xl + 5, y - 14])}`;
    s += `<path d="${vine}" stroke="${C.green}" stroke-width="1.6" fill="none"/>`;
    for (let y = AB - 16, i = 0; y > AC; y -= 15, i += 1) s += leaf(xl + 5 + (i % 2 ? 4 : -4), y, 9 + rnd() * 4, 3.4, i % 2 ? -20 + rnd() * 20 : 200 - rnd() * 20, i % 3 ? C.sageMid : C.green, i % 3 ? C.green : C.deep);
    const th = rad(32);
    const sp = [VX + Math.cos(th) * (AR - 5), AC - Math.sin(th) * (AR - 5)];
    for (const [d, l] of [[-40, 13], [10, 11], [-95, 10], [60, 9]]) s += leaf(sp[0], sp[1], l, 3.8, d, C.sageMid, C.green);
    s += leaf(xr - 5, AB - 10, 12, 4, -110, C.green, C.deep) + leaf(xr - 5, AB - 10, 10, 3.6, -60, C.sageMid, C.green);
    svg('arch', s);
}

/* ---- the blossoms on the arch, in four tiers from its feet to its crown; each tier its own layer on
   each side, pivoting where it holds to the frame. The left side is the fuller. ---- */
const onArc = deg => [VX + Math.cos(rad(deg)) * (AR - AW / 2), AC - Math.sin(rad(deg)) * (AR - AW / 2)];
const tangent = deg => (Math.atan2(-Math.cos(rad(deg)), -Math.sin(rad(deg))) * 180) / Math.PI;
const TIERS = [
    ['bloom-l1', [VX - AR + AW / 2, AB - 20], 90, 44, { r: 12, n: 4, kinds: ['white', 'blush', 'rose'], big: 2 }],
    ['bloom-r1', [VX + AR - AW / 2, AB - 16], 90, 34, { r: 10, n: 3, kinds: ['blush', 'white', 'rose'] }],
    ['bloom-l2', [VX - AR + AW / 2, AC + 26], 90, 46, { r: 11, n: 4, kinds: ['blush', 'white', 'rose'] }],
    ['bloom-r2', [VX + AR - AW / 2, AC + 32], 90, 30, { r: 9, n: 3, kinds: ['white', 'rose', 'blush'] }],
    ['bloom-l3', onArc(146), tangent(146), 50, { r: 12, n: 4, kinds: ['white', 'rose', 'blush'], big: 1 }],
    ['bloom-r3', onArc(30), tangent(30), 38, { r: 10, n: 3, kinds: ['blush', 'white', 'rose'] }],
];
TIERS.forEach(([name, at, deg, len, o], i) => {
    const rnd = seeded(60 + i);
    svg(name, cluster(at[0], at[1], deg, len, rnd, o), { origin: at });
});
{
    // The crown: the fullest spray, weighted to the left of the top.
    const rnd = seeded(70);
    const at = onArc(98);
    let s = cluster(at[0], at[1], tangent(98), 74, rnd, { r: 13, n: 6, kinds: ['blush', 'white', 'rose', 'white', 'blush', 'white'], big: 3, leaves: 12 });
    svg('crown', s, { origin: at });
}

/* ---- the posts at the front corners: a white pillar under a big arrangement; the ribbon ties into it ---- */
const TIE_L = [38, 362], TIE_R = [322, 360];
function post(x, top, w, side, rnd) {
    let s = rect(x, top, w, 470 - top, C.white) + rect(side < 0 ? x + w - w * 0.2 : x, top, w * 0.2, 470 - top, C.sand);
    s += rect(x - 6, top - 8, w + 12, 10, C.white) + rect(x - 6, top, w + 12, 3, C.sand);
    return s;
}
{
    const rnd = seeded(81);
    let s = post(-12, 384, 56, -1, rnd);
    // Trailing greenery, then the blooms.
    for (const [x, y, l, d, c] of [[30, 372, 34, 110, 0], [8, 368, 30, 150, 1], [48, 366, 28, 30, 1], [20, 360, 26, 230, 0], [52, 380, 30, 75, 0], [-2, 376, 26, 120, 1], [40, 352, 24, -40, 0]]) s += leaf(x, y, l, l * 0.3, d, c ? C.green : C.sageMid, c ? C.deep : C.green);
    s += flower(4, 350, 17, 'blush', rnd) + flower(44, 380, 11, 'white', rnd) + flower(-4, 382, 13, 'rose', rnd) + flower(36, 346, 15, 'white', rnd) + flower(18, 372, 19, 'white', rnd);
    s += bud(52, 344, 12, -60, 'blush') + bud(58, 360, 10, -20, 'white');
    svg('front-l', s, { origin: [16, 420] });
}
{
    const rnd = seeded(91);
    let s = post(316, 380, 56, 1, rnd);
    for (const [x, y, l, d, c] of [[330, 368, 34, 70, 0], [352, 366, 30, 30, 1], [312, 364, 28, 150, 1], [340, 356, 26, -50, 0], [306, 380, 30, 105, 0], [362, 374, 26, 60, 1], [318, 350, 24, 220, 0]]) s += leaf(x, y, l, l * 0.3, d, c ? C.green : C.sageMid, c ? C.deep : C.green);
    s += flower(356, 346, 16, 'white', rnd) + flower(314, 378, 11, 'blush', rnd) + flower(364, 380, 12, 'white', rnd) + flower(324, 344, 14, 'rose', rnd) + flower(342, 370, 19, 'blush', rnd);
    s += bud(306, 342, 12, 240, 'white') + bud(300, 358, 10, 200, 'blush');
    svg('front-r', s, { origin: [344, 420] });
}

/* ---- the ribbon across the aisle, in two halves from the posts to the knot ---- */
const KNOT = [VX, 374];
function band(a, c, b, w) {
    const at = t => [(1 - t) ** 2 * a[0] + 2 * t * (1 - t) * c[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * t * (1 - t) * c[1] + t * t * b[1]];
    const top = [], bot = [], lip = [];
    const n = 24;
    for (let i = 0; i <= n; i += 1) {
        const t = i / n, p = at(t), q = at(Math.min(1, t + 0.01)), o = at(Math.max(0, t - 0.01));
        const dx = q[0] - o[0], dy = q[1] - o[1], L = Math.hypot(dx, dy);
        const nx = -dy / L, ny = dx / L;
        top.push([p[0] - nx * w / 2, p[1] - ny * w / 2]);
        bot.push([p[0] + nx * w / 2, p[1] + ny * w / 2]);
        lip.push([p[0] + nx * w * 0.14, p[1] + ny * w * 0.14]);
    }
    return poly([...top, ...bot.reverse()], C.blush) + poly([...lip, ...bot.slice().reverse()], C.rose);
}
svg('ribbon-l', band(TIE_L, [112, 392], [KNOT[0] - 2, KNOT[1]], 11), { origin: TIE_L });
svg('ribbon-r', band([KNOT[0] + 2, KNOT[1]], [250, 392], TIE_R, 11), { origin: TIE_R });

/* ---- the bow: two loops, a knot, two tails with cut ends ---- */
{
    const [kx, ky] = KNOT;
    // A loop: a long drop pointing up and out from the knot, pinched at the knot, its tip turned over.
    const loop = s => {
        const X = x => kx + s * x;
        let d = `<path d="M${P([X(4), ky - 5])}C${f(X(14))} ${f(ky - 24)} ${f(X(42))} ${f(ky - 36)} ${P([X(60), ky - 26])}C${f(X(68))} ${f(ky - 20)} ${f(X(62))} ${f(ky - 2)} ${P([X(48), ky + 4])}C${f(X(34))} ${f(ky + 9)} ${f(X(16))} ${f(ky + 8)} ${P([X(4), ky + 5])}Z" fill="${C.blush}"/>`;
        tr(X(48), ky - 31);
        tr(X(64), ky - 14);
        // The inside of the loop, a crescent along its lower edge.
        d += `<path d="M${f(X(6))} ${f(ky + 4)}C${f(X(20))} ${f(ky + 8)} ${f(X(40))} ${f(ky + 8)} ${f(X(52))} ${f(ky + 1)}C${f(X(60))} ${f(ky - 4)} ${f(X(63))} ${f(ky - 14)} ${f(X(62))} ${f(ky - 20)}C${f(X(56))} ${f(ky - 10)} ${f(X(36))} ${f(ky - 2)} ${f(X(6))} ${f(ky - 1)}Z" fill="${C.rose}"/>`;
        return d;
    };
    svg('loop-l', loop(-1), { origin: [kx - 4, ky] });
    svg('loop-r', loop(1), { origin: [kx + 4, ky] });
    const tail = (s, len, sw) => {
        const top = [kx + s * 3, ky + 2], end = [kx + s * (sw + 3), ky + len];
        const w = 12;
        const pts = [[top[0] - w / 2, top[1]], [top[0] + w / 2, top[1]], [end[0] + w / 2 + 2, end[1]], [end[0], end[1] - 8], [end[0] - w / 2 - 2, end[1] + 3]];
        return poly(pts, C.blush) + poly([[top[0] + s * w / 2, top[1]], [end[0] + s * (w / 2 + 2), end[1] + (s > 0 ? 0 : 3)], [end[0] + s * (w / 2 - 3), end[1] - 2], [top[0] + s * w * 0.1, top[1]]], C.rose);
    };
    svg('tails', tail(-1, 52, 26) + tail(1, 58, 24), { origin: [kx, ky + 2] });
    svg('knot', rect(kx - 8, ky - 8, 16, 16, C.blush, ' rx="5"') + poly([[kx + 2, ky - 8], [kx + 8, ky - 4], [kx + 8, ky + 4], [kx + 2, ky + 8]], C.rose), { origin: KNOT });
}

/* ---- one petal, scattered from the crown when it opens ---- */
svg('petal', leaf(170, 132, 11, 4.2, -20, C.blush, C.rose), { pad: 1 });

console.log(JSON.stringify(boxes));
