// Generator for the "fanous" wrapper art: a narrow old Cairo street at blue hour in the weeks before
// Ramadan, seen straight down the street. Plastered house fronts with wooden lattice balconies, a band
// of khayamiya (the tentmakers' appliqué: lotus, rosette and leaf shapes on cream) strung from balcony
// to balcony, two strings of cut-paper flags, and a vendor's pole hung with seven tin lanterns of
// different shapes and sizes, a big one in the middle. Each lantern is a tin frame with coloured glass,
// a pierced cap, a ring to hang it by and one candle standing inside.
// Flat shapes; the only gradients are the sky, the light in the shops and alpha fades of lamplight.
// No outline art, no filter, no blend mode. Every colour is in the palette `C`.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas) and
// prints the boxes and pivots the definition needs.
// Run: node scripts/art/fanous.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'fanous');
if (!OUT.endsWith('wrappers/fanous')) throw new Error('out dir must be public/wrappers/fanous');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: three blues of the evening from the deepest shadow to the plaster, one sky blue that is
   also the blue glass and cloth, the wood of the lattices, the tin of the lanterns, and the red, green,
   amber and cream of the glass, the cloth and the paper. Amber and cream are also the light. */
const C = {
    deep: '#0D1230',
    night: '#1C2856',
    dusk: '#34487F',
    blue: '#3D6BC2',
    wood: '#3B2418',
    tin: '#B8934F',
    red: '#C8382E',
    green: '#2A9070',
    amber: '#F2A93B',
    cream: '#F7E6C1',
};

const f = n => String(Math.round(n * 100) / 100);
const pt = ([x, y]) => `${f(x)} ${f(y)}`;
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(pt).join('L')}Z" fill="${fill}"${extra}/>`;
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}"${extra}/>`;
const circle = (cx, cy, r, fill, extra = '') => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"${extra}/>`;
const ellipse = (cx, cy, rx, ry, fill, extra = '') => `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}"${extra}/>`;
const stop = (o, c, a = 1) => `<stop offset="${f(o)}" stop-color="${c}" stop-opacity="${f(a)}"/>`;
const op = a => ` opacity="${f(a)}"`;
const radial = (id, cx, cy, r, stops) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}">${stops.map(s => stop(...s)).join('')}</radialGradient>`;
const linear = (id, x1, y1, x2, y2, stops) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f(x1)}" y1="${f(y1)}" x2="${f(x2)}" y2="${f(y2)}">${stops.map(s => stop(...s)).join('')}</linearGradient>`;
/** A circle as a sub-path, so that a shape can be pierced with `fill-rule="evenodd"`. */
const hole = (cx, cy, r) => `M${f(cx - r)} ${f(cy)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
/** Many small squares in one path. */
const squares = list => list.map(([x, y, s]) => `M${f(x)} ${f(y)}h${f(s)}v${f(s)}h${f(-s)}Z`).join('');
const g = (x, y, deg, s, inner) => `<g transform="translate(${f(x)} ${f(y)}) rotate(${f(deg)}) scale(${f(s)})">${inner}</g>`;

const BOXES = {};
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    BOXES[name] = box;
    writeFileSync(join(OUT, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
}
/** A fixed run of numbers in 0..1 from a seed: the art is the same on every run. */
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

/* ---- the plan of the picture ---- */
/** The vendor's pole the lanterns hang from, and the top of the stall's counter. */
const POLE = 146, COUNTER = 372;
/** The far houses' fronts start under their roofs; the shops are lit along the bottom. */
const SHOP_TOP = 298;

/* ---- khayamiya motifs, drawn upright about (0, 0) ---- */
/** An Egyptian lotus: a fan of pointed petals from a little cup, two green sepals curling out. */
const lotus = (petal, inner, sepal, cup) =>
    `<path d="M0 8C-6 6-13-1-15-9C-9-7-4-2 0 4Z" fill="${sepal}"/><path d="M0 8C6 6 13-1 15-9C9-7 4-2 0 4Z" fill="${sepal}"/>` +
    `<path d="M0 7C-5 2-9-6-8-15C-4-10-1-4 0 3Z" fill="${petal}"/><path d="M0 7C5 2 9-6 8-15C4-10 1-4 0 3Z" fill="${petal}"/>` +
    `<path d="M0 6C-4 0-4-10 0-18C4-10 4 0 0 6Z" fill="${petal}"/><path d="M0 3C-2-1-2-7 0-12C2-7 2-1 0 3Z" fill="${inner}"/>` +
    ellipse(0, 8, 6, 3, cup);
/** A round medallion: a ground disc, a ring of `n` rounded petals, a centre. */
const rosette = (ground, petal, centre, dot, n = 8) => {
    let s = circle(0, 0, 15, ground);
    for (let i = 0; i < n; i += 1) s += `<ellipse cx="0" cy="-8.4" rx="2.9" ry="5.4" fill="${petal}" transform="rotate(${f((360 / n) * i + 180 / n)})"/>`;
    return s + circle(0, 0, 4.2, centre) + circle(0, 0, 1.7, dot);
};
/** A split palmette: two leaves from one stem, a bud between them. */
const leaves = (leaf, bud) => `<path d="M0 2C-3-4-10-6-15-2C-10 0-5 2 0 2Z" fill="${leaf}"/><path d="M0 2C3-4 10-6 15-2C10 0 5 2 0 2Z" fill="${leaf}"/>` + circle(0, -3, 2.2, bud);

/* ---- a small dark lantern seen inside a lit shop: cap, body, tapered foot ---- */
const silhouette = (cx, y, s, fill) =>
    `<path d="M${f(cx)} ${f(y)}V${f(y + 4 * s)}" stroke="${fill}" stroke-width="${f(0.8)}"/>` +
    poly([[cx - 4 * s, y + 9 * s], [cx, y + 4 * s], [cx + 4 * s, y + 9 * s]], fill) +
    rect(cx - 5 * s, y + 9 * s, 10 * s, 11 * s, fill) +
    poly([[cx - 5 * s, y + 20 * s], [cx + 5 * s, y + 20 * s], [cx + 1.5 * s, y + 26 * s], [cx - 1.5 * s, y + 26 * s]], fill);

/* ---- one tin lantern: the closed (unlit) drawing and the lit glass over it ---- */
/**
 * A fanous seen from the front. `panes` are the widths of the facets that face us, in units of the front
 * facet `a` (a hexagonal body shows one face and two half faces; an octagonal one shows faces of 0.71;
 * an octagon turned shows four). Top to bottom: the ring, a knob, the pierced cap, the gallery with its
 * cresting, the glass body with the candle standing in it, a pierced band, the tapered lower glass, a foot
 * and a drop. Returns both drawings and where the flame is.
 */
function fanous(o) {
    const { cx, hook, top, a, panes, cap, tier = false, bodyH, lowH, glass, lowGlass, id } = o;
    const u = a / 44;
    const sw = Math.max(1.2, 3 * u);
    const ws = panes.map(p => p * a);
    const W = ws.reduce((s, w) => s + w, 0);
    let unlit = '';
    let lit = '';
    const both = s => {
        unlit += s;
        lit += s;
    };
    /** Tin that never lies over the glass: the lit drawing, laid exactly over the closed one, leaves it out. */
    const tin = s => {
        unlit += s;
    };
    const dotsOf = [];
    /** Holes in the tin: dark while the lantern is out, light once it burns. */
    const pierce = (x, y, r) => dotsOf.push([x, y, r]);
    const flushHoles = () => {
        unlit += dotsOf.map(([x, y, r]) => circle(x, y, r, C.deep)).join('');
        lit += dotsOf.map(([x, y, r]) => circle(x, y, r, C.cream)).join('');
        dotsOf.length = 0;
    };
    const glassDefs = new Map();
    const gradFor = colour => {
        if (!glassDefs.has(colour)) glassDefs.set(colour, `${id}-${glassDefs.size}`);
        return `url(#${glassDefs.get(colour)})`;
    };

    // The chain from the hook, link by link, and the hook on the pole.
    let chain = `<circle cx="${f(cx)}" cy="${f(hook)}" r="1.8" fill="none" stroke="${C.tin}" stroke-width="1"/>`;
    for (let y = hook + 3, i = 0; y < top - 1; y += 4.2, i += 1) {
        chain += i % 2 === 0 ? ellipse(cx, y + 1.8, 1.5, 2.4, 'none', ` stroke="${C.tin}" stroke-width="0.9"`) : rect(cx - 0.45, y, 0.9, 4, C.tin);
    }
    tin(chain);

    let y = top;
    // The ring.
    const rr = Math.max(2.4, 5.5 * u);
    tin(circle(cx, y + rr, rr - 0.9 * Math.max(1, 2 * u) / 2, 'none', ` stroke="${C.tin}" stroke-width="${f(Math.max(1.1, 2 * u))}"`));
    y += 2 * rr - 0.4;
    // A knob under the ring.
    const kn = Math.max(1.4, 3 * u);
    tin(circle(cx, y + kn, kn, C.tin));
    y += 2 * kn - 0.6;

    // The cap: a pointed dome, a cone, or a low pyramid over a small upper tier of glass.
    const capH = cap === 'dome' ? 30 * u : cap === 'cone' ? 32 * u : 14 * u;
    const capW = cap === 'dome' ? W * 0.8 : cap === 'cone' ? W * 0.86 : W * 0.5;
    const yb = y + capH;
    if (cap === 'dome') {
        tin(`<path d="M${pt([cx - capW / 2, yb])}C${pt([cx - capW / 2, yb - capH * 0.62])} ${pt([cx - capW * 0.12, y + capH * 0.32])} ${pt([cx, y])}C${pt([cx + capW * 0.12, y + capH * 0.32])} ${pt([cx + capW / 2, yb - capH * 0.62])} ${pt([cx + capW / 2, yb])}Z" fill="${C.tin}"/>`);
    } else if (cap === 'cone') {
        tin(`<path d="M${pt([cx - capW / 2, yb])}Q${pt([cx - capW * 0.1, yb - capH * 0.45])} ${pt([cx, y])}Q${pt([cx + capW * 0.1, yb - capH * 0.45])} ${pt([cx + capW / 2, yb])}Z" fill="${C.tin}"/>`);
    } else {
        tin(poly([[cx - capW / 2, yb], [cx - capW * 0.14, y], [cx + capW * 0.14, y], [cx + capW / 2, yb]], C.tin));
    }
    // The cap is pierced: rows of holes, fewer and smaller toward the top.
    const capRows = cap === 'pyramid' ? [0.62] : [0.42, 0.66, 0.88];
    capRows.forEach((t, ri) => {
        const half = (capW / 2) * (cap === 'dome' ? Math.pow(t, 0.55) : t) * 0.78;
        const n = Math.max(1, Math.round((half * 2) / Math.max(3.4, 8 * u)));
        for (let i = 0; i <= n; i += 1) {
            const x = cx - half + (2 * half * i) / Math.max(1, n);
            pierce(x, y + capH * t, Math.max(0.5, (i + ri) % 2 === 0 ? 1.7 * u : 1.1 * u));
        }
    });
    flushHoles();
    y = yb;

    /** A body of glass panes in a tin frame, `h` high, facets `wsx` wide; the candle stands in it if `candle`. */
    const body = (y0, h, wsx, colours, candle) => {
        const Wx = wsx.reduce((s, w) => s + w, 0);
        const x0 = cx - Wx / 2;
        tin(rect(x0, y0, Wx, h, C.tin));
        const panesAt = [];
        let x = x0;
        wsx.forEach((w, i) => {
            const l = x + (i === 0 ? sw : sw / 2);
            const r = x + w - (i === wsx.length - 1 ? sw : sw / 2);
            panesAt.push([l, r, colours[i % colours.length]]);
            x += w;
        });
        const it = y0 + sw;
        const ib = y0 + h - sw;
        unlit += panesAt.map(([l, r]) => rect(l, it, r - l, ib - it, C.deep)).join('');
        let flame;
        if (candle) {
            const cw = Math.max(2.6, 7 * u);
            const ch = h * 0.42;
            const ct = ib - ch;
            unlit += rect(cx - cw / 2, ct, cw, ch, C.cream, op(0.5));
            lit += rect(cx - cw / 2, ct, cw, ch, C.cream);
            // The holder the candle stands in.
            both(rect(cx - cw * 0.9, ib - Math.max(1.5, 4 * u), cw * 1.8, Math.max(1.5, 4 * u), C.tin));
            flame = [cx, ct];
        }
        // The glass: dull over the dark inside while the lantern is out; lit from the candle once it burns.
        unlit += panesAt.map(([l, r, c]) => rect(l, it, r - l, ib - it, c, op(0.68))).join('');
        lit += panesAt.map(([l, r, c]) => rect(l, it, r - l, ib - it, gradFor(c))).join('');
        if (candle) lit += rect(cx - Math.max(2.6, 7 * u) / 2, flame[1], Math.max(2.6, 7 * u), ib - flame[1], C.cream, op(0.85));
        // The tin over the top of each pane, cut in a pointed arch, with two holes in the corners.
        panesAt.forEach(([l, r]) => {
            const m = (l + r) / 2;
            const spring = it + h * 0.3;
            const apex = it + h * 0.07;
            both(`<path d="M${pt([l, it])}L${pt([r, it])}L${pt([r, spring])}C${pt([r, spring - h * 0.12])} ${pt([m + (r - l) * 0.1, apex + h * 0.05])} ${pt([m, apex])}C${pt([m - (r - l) * 0.1, apex + h * 0.05])} ${pt([l, spring - h * 0.12])} ${pt([l, spring])}Z" fill="${C.tin}"/>`);
            if (r - l > 9) {
                pierce(l + (r - l) * 0.16, it + h * 0.07, Math.max(0.5, 1.2 * u));
                pierce(r - (r - l) * 0.16, it + h * 0.07, Math.max(0.5, 1.2 * u));
            }
        });
        flushHoles();
        return flame;
    };

    // A small upper tier of glass under the pyramid cap, on its own little flared rim.
    if (tier) {
        const tws = ws.map(w => w * 0.6);
        const tW = W * 0.6;
        const th = bodyH * 0.36;
        body(y, th, tws, [glass[1], glass[0]], false);
        y += th;
        tin(poly([[cx - tW / 2, y], [cx + tW / 2, y], [cx + W / 2 + 4 * u, y + 7 * u], [cx - W / 2 - 4 * u, y + 7 * u]], C.tin));
        y += 7 * u;
    }

    // The gallery: a wider band with a cresting of small points above it, pierced.
    const gH = Math.max(3, 7 * u);
    const gW = W + 10 * u;
    const crest = Math.max(4, Math.round(gW / Math.max(7, 16 * u)));
    for (let i = 0; i <= crest; i += 1) {
        const x = cx - gW / 2 + (gW * i) / crest;
        const k = Math.max(1.6, 4 * u);
        tin(`<path d="M${pt([x - k, y + 0.5])}C${pt([x - k * 0.5, y - k * 0.4])} ${pt([x - k * 0.1, y - k * 0.8])} ${pt([x, y - k * 1.5])}C${pt([x + k * 0.1, y - k * 0.8])} ${pt([x + k * 0.5, y - k * 0.4])} ${pt([x + k, y + 0.5])}Z" fill="${C.tin}"/>`);
    }
    tin(rect(cx - gW / 2, y, gW, gH, C.tin));
    for (let i = 1; i < crest; i += 1) pierce(cx - gW / 2 + (gW * i) / crest, y + gH / 2, Math.max(0.5, 1.3 * u));
    flushHoles();
    y += gH;

    // The body and the candle.
    const flame = body(y, bodyH, ws, glass, true);
    y += bodyH;

    // A pierced band, a little wider than the body.
    const bH = Math.max(3, 9 * u);
    const bW = W + 6 * u;
    tin(rect(cx - bW / 2, y, bW, bH, C.tin));
    const nb = Math.max(3, Math.round(bW / Math.max(4.5, 9 * u)));
    for (let i = 0; i < nb; i += 1) pierce(cx - bW / 2 + (bW * (i + 0.5)) / nb, y + bH / 2, Math.max(0.5, (i % 2 === 0 ? 2 : 1.2) * u));
    flushHoles();
    y += bH;

    // The tapered lower glass: the facets of the body narrowing to a foot.
    const k = 0.34;
    const yl = y + lowH;
    const edges = [];
    {
        let x = cx - W / 2;
        edges.push(x);
        for (const w of ws) {
            x += w;
            edges.push(x);
        }
    }
    const at = (x, t) => cx + (x - cx) * (1 - (1 - k) * t);
    tin(poly([[cx - W / 2, y], [cx + W / 2, y], [cx + (W / 2) * k, yl], [cx - (W / 2) * k, yl]], C.tin));
    const inset = sw * 0.75;
    for (let i = 0; i < ws.length; i += 1) {
        const t0 = inset / lowH;
        const t1 = 1 - inset / lowH;
        const l0 = at(edges[i], t0) + inset * (i === 0 ? 1.2 : 0.6);
        const r0 = at(edges[i + 1], t0) - inset * (i === ws.length - 1 ? 1.2 : 0.6);
        const l1 = at(edges[i], t1) + inset * (i === 0 ? 0.9 : 0.45);
        const r1 = at(edges[i + 1], t1) - inset * (i === ws.length - 1 ? 0.9 : 0.45);
        if (r0 - l0 < 1 || r1 - l1 < 0.3) continue;
        const q = [[l0, y + inset], [r0, y + inset], [r1, yl - inset], [l1, yl - inset]];
        const c = lowGlass[i % lowGlass.length];
        unlit += poly(q, C.deep) + poly(q, c, op(0.68));
        lit += poly(q, gradFor(c));
    }
    y = yl;
    // The foot, a knob and a drop.
    const fw = W * k;
    tin(poly([[cx - fw / 2, y], [cx + fw / 2, y], [cx + fw * 0.28, y + 5 * u + 1], [cx - fw * 0.28, y + 5 * u + 1]], C.tin));
    y += 5 * u + 1;
    tin(circle(cx, y + kn * 0.9, kn * 0.9, C.tin));
    y += kn * 1.8;
    tin(`<path d="M${pt([cx, y + 9 * u + 2])}C${pt([cx - 3 * u - 1, y + 5 * u])} ${pt([cx - 2 * u - 0.6, y])} ${pt([cx, y - 0.5])}C${pt([cx + 2 * u + 0.6, y])} ${pt([cx + 3 * u + 1, y + 5 * u])} ${pt([cx, y + 9 * u + 2])}Z" fill="${C.tin}"/>`);
    y += 9 * u + 2;

    // The lit glass is coloured from a warm heart at the flame out to the glass's own colour.
    const fh = Math.max(6, 17 * u);
    const heart = [flame[0], flame[1] - fh * 0.35];
    const R = W * 0.78;
    const defs = [...glassDefs].map(([c, gid]) => radial(gid, heart[0], heart[1], R, [[0, C.cream], [0.24, C.amber], [0.8, c]])).join('');
    lit = `<defs>${defs}</defs>` + lit;
    const half = Math.max(gW, W + 6 * u) / 2;
    return { unlit, lit, flame, fh, heart, W, half, bottom: y, top, hook, cx };
}

/** A candle flame: an amber drop with a cream heart, standing on the wick at `wick`, `h` tall. */
const flameShape = ([x, y], h) => {
    const w = h * 0.44;
    const tear = (hh, ww, c) => `<path d="M${pt([x, y - hh])}C${pt([x + ww * 0.25, y - hh * 0.6])} ${pt([x + ww * 0.62, y - hh * 0.32])} ${pt([x + ww * 0.5, y - hh * 0.12])}C${pt([x + ww * 0.4, y + 0.6])} ${pt([x - ww * 0.4, y + 0.6])} ${pt([x - ww * 0.5, y - hh * 0.12])}C${pt([x - ww * 0.62, y - hh * 0.32])} ${pt([x - ww * 0.25, y - hh * 0.6])} ${pt([x, y - hh])}Z" fill="${c}"/>`;
    return tear(h, w * 2, C.amber) + tear(h * 0.6, w * 1.15, C.cream) + rect(x - 0.4, y - 1.6, 0.8, 2.2, C.wood);
};

/* ---- the seven lanterns: where they hang, their shapes, their glass ---- */
const LANTERNS = [
    // The two small ones hung high, either side of the big one.
    { id: 'l3', cx: 120, top: 158, a: 11, panes: [0.5, 1, 0.5], cap: 'cone', bodyH: 26, lowH: 15, glass: [C.green, C.red, C.blue], lowGlass: [C.red, C.blue, C.red] },
    { id: 'r3', cx: 240, top: 162, a: 12, panes: [0.71, 1, 0.71], cap: 'dome', bodyH: 26, lowH: 14, glass: [C.red, C.blue, C.red], lowGlass: [C.blue, C.green, C.blue] },
    // Outer pair, by the walls.
    { id: 'l2', cx: 34, top: 160, a: 20, panes: [0.5, 1, 0.5], cap: 'dome', bodyH: 42, lowH: 24, glass: [C.blue, C.red, C.blue], lowGlass: [C.green, C.blue, C.green] },
    { id: 'r2', cx: 327, top: 166, a: 16, panes: [0.71, 1, 0.71], cap: 'cone', bodyH: 44, lowH: 22, glass: [C.red, C.green, C.red], lowGlass: [C.blue, C.red, C.blue] },
    // Inner pair, hung low on long chains.
    { id: 'l1', cx: 92, top: 212, a: 26, panes: [0.71, 1, 0.71], cap: 'cone', bodyH: 50, lowH: 28, glass: [C.green, C.red, C.green], lowGlass: [C.blue, C.red, C.blue] },
    { id: 'r1', cx: 270, top: 196, a: 24, panes: [0.38, 0.92, 0.92, 0.38], cap: 'pyramid', tier: true, bodyH: 46, lowH: 28, glass: [C.blue, C.green, C.red, C.blue], lowGlass: [C.green, C.red, C.blue, C.green] },
    // The big one in the middle.
    { id: 'c', cx: 180, top: 158, a: 44, panes: [0.5, 1, 0.5], cap: 'dome', bodyH: 72, lowH: 40, glass: [C.green, C.red, C.blue], lowGlass: [C.blue, C.red, C.green] },
];

const PRINT = [];
const made = {};
for (const L of LANTERNS) {
    const m = fanous({ ...L, hook: POLE + 4 });
    made[L.id] = m;
    const small = L.id !== 'c';
    // A small lantern's lit drawing carries its own flame and the warm air round it.
    const glowR = m.W * 1.15;
    let lit = m.lit;
    if (small) {
        const halo = radial(`${L.id}-air`, m.heart[0], m.heart[1], glowR, [[0, C.amber, 0.5], [0.45, C.amber, 0.16], [1, C.amber, 0]]);
        lit = lit.replace('<defs>', `<defs>${halo}`);
        lit = lit.replace('</defs>', `</defs>${circle(m.heart[0], m.heart[1], glowR, `url(#${L.id}-air)`)}`);
        lit += flameShape(m.flame, m.fh);
    }
    const half = Math.max(m.half, small ? glowR : 0);
    const x0 = Math.floor(m.cx - half - 1);
    const x1 = Math.ceil(m.cx + half + 1);
    const y0 = m.hook - 3;
    const y1 = Math.ceil(Math.max(m.bottom + 1, small ? m.heart[1] + glowR : 0));
    const box = [x0, y0, x1 - x0, y1 - y0];
    svg(`fanous-${L.id}`, box, m.unlit);
    svg(`lit-${L.id}`, box, lit);
    PRINT.push(`${L.id}: box [${box.join(', ')}], origin [${f((m.cx - x0) / box[2])}, ${f(3 / box[3])}], heart [${f(m.heart[0])}, ${f(m.heart[1])}], flame [${f(m.flame[0])}, ${f(m.flame[1])}], bottom ${f(m.bottom)}`);
}

/* ---- the big lantern's flame: its own layer, hung from the same hook so that it sways with the lantern ---- */
{
    const m = made.c;
    const r = 26;
    const box = [m.cx - r, m.hook - 3, 2 * r, Math.ceil(m.heart[1] + r - (m.hook - 3))];
    let s = `<defs>${radial('air', m.heart[0], m.heart[1], r, [[0, C.cream, 0.85], [0.35, C.amber, 0.45], [1, C.amber, 0]])}</defs>`;
    s += circle(m.heart[0], m.heart[1], r, 'url(#air)') + flameShape(m.flame, m.fh);
    svg('flame', box, s);
}

/* ---- the street: sky, far houses with lit shops, near house fronts with lattice balconies, the pole, the stall ---- */
{
    let s = '<defs>';
    s += linear('sky', 0, -6, 0, 214, [[0, C.night], [0.55, C.dusk], [1, C.blue]]);
    s += linear('haze', 0, 140, 0, 214, [[0, C.amber, 0], [1, C.amber, 0.26]]);
    s += linear('shop', 0, SHOP_TOP, 0, COUNTER, [[0, C.amber], [0.45, C.cream], [1, C.amber]]);
    s += linear('lattice-r', 0, 40, 0, 120, [[0, C.night], [0.45, C.night], [1, C.amber]]);
    s += '</defs>';
    // The sky at blue hour, warm haze over the roofs from the lit streets below.
    s += rect(-6, -6, 372, 230, 'url(#sky)') + rect(-6, 140, 372, 74, 'url(#haze)');

    // The far houses, down the street: flat roofs at different heights, a rooftop room, a water tank.
    const far = [[56, 200], [118, 192], [150, 206], [214, 196], [262, 204], [304, 204]];
    let roof = `M${far[0][0]} ${COUNTER}`;
    for (let i = 0; i < far.length - 1; i += 1) roof += `L${far[i][0]} ${far[i][1]}L${far[i + 1][0]} ${far[i][1]}`;
    roof += `L${far[far.length - 1][0]} ${COUNTER}Z`;
    s += `<path d="${roof}" fill="${C.dusk}"/>`;
    s += rect(128, 176, 18, 16, C.dusk) + rect(126, 174, 22, 3, C.dusk);
    s += rect(232, 184, 14, 12, C.dusk) + rect(236, 180, 6, 4, C.dusk);
    // A wash of blue over the far fronts: they stand in the air of the street.
    s += `<path d="${roof}" fill="${C.blue}"${op(0.22)}/>`;
    // A thin parapet line on each roof.
    for (let i = 0; i < far.length - 1; i += 1) s += rect(far[i][0], far[i][1], far[i + 1][0] - far[i][0], 2.4, C.night, op(0.5));
    // Windows on the far fronts: a few lit, one with a small lattice.
    const win = (x, y, w, h, fill, extra = '') => `<path d="M${f(x)} ${f(y + h)}V${f(y + w / 2)}A${f(w / 2)} ${f(w / 2)} 0 0 1 ${f(x + w)} ${f(y + w / 2)}V${f(y + h)}Z" fill="${fill}"${extra}/>`;
    s += win(66, 222, 12, 22, C.night) + win(90, 218, 12, 24, C.amber, op(0.9)) + win(66, 256, 12, 22, C.amber, op(0.75)) + win(98, 258, 10, 18, C.night);
    s += win(160, 224, 12, 22, C.night) + win(198, 224, 12, 22, C.amber, op(0.85));
    s += win(250, 220, 12, 22, C.night) + win(280, 226, 11, 20, C.amber, op(0.8)) + win(282, 258, 11, 20, C.night);
    s += rect(224, 252, 22, 30, C.wood) + `<path d="${squares(Array.from({ length: 12 }, (_, i) => [227 + (i % 3) * 6, 255 + Math.floor(i / 3) * 6.5, 4]))}" fill="${C.amber}"/>`;
    // The shops along the bottom, lit inside, small dark lanterns hanging in their doorways.
    s += rect(56, SHOP_TOP - 8, 248, 8, C.wood);
    const shop = (x, w) => {
        let o = `<path d="M${f(x)} ${COUNTER}V${f(SHOP_TOP + 12)}Q${f(x)} ${SHOP_TOP + 2} ${f(x + 10)} ${SHOP_TOP + 2}H${f(x + w - 10)}Q${f(x + w)} ${SHOP_TOP + 2} ${f(x + w)} ${f(SHOP_TOP + 12)}V${COUNTER}Z" fill="url(#shop)"/>`;
        for (let k = 0; k < Math.floor(w / 14); k += 1) o += silhouette(x + 9 + k * 14 + (k % 2) * 2, SHOP_TOP + 3, 0.7 + (k % 3) * 0.12, C.wood);
        // A shelf of small lanterns standing in a row of different sizes, and the shop's own counter below it.
        o += rect(x + 4, 344, w - 8, 2.4, C.wood);
        for (let k = 0; k < Math.floor((w - 8) / 12); k += 1) {
            const sc = 0.5 + ((k * 7) % 3) * 0.12;
            o += silhouette(x + 10 + k * 12, 344 - 26 * sc, sc, C.wood);
        }
        o += rect(x + 2, 356, w - 4, 16, C.wood);
        return o;
    };
    s += shop(62, 56) + shop(126, 108) + shop(242, 56);

    // The near house fronts, left and right, running up out of the picture.
    s += rect(-6, -6, 80, COUNTER + 6, C.dusk) + rect(70, -6, 4, COUNTER + 6, C.night, op(0.6));
    s += rect(286, -6, 80, COUNTER + 6, C.dusk) + rect(286, -6, 4, COUNTER + 6, C.night, op(0.6));
    // A plain string course on each, where a floor ends.
    s += rect(-6, 168, 80, 4, C.night, op(0.45)) + rect(286, 150, 80, 4, C.night, op(0.45));

    /** A wooden lattice balcony: cornice, a lattice of small square holes lit from the room behind, a closed lower panel, a corbel. */
    const balcony = (x, y, w, h, holes, holeFill) => {
        let o = rect(x - 6, y - 8, w + 12, 8, C.wood) + rect(x - 3, y - 11, w + 6, 3, C.wood);
        o += rect(x, y, w, h, C.wood);
        const lx = x + 7, ly = y + 7, lw = w - 14, lh = h * 0.62;
        const cells = [];
        const step = 6.2;
        for (let yy = ly; yy + 4 <= ly + lh; yy += step) for (let xx = lx; xx + 4 <= lx + lw; xx += step) cells.push([xx, yy, holes]);
        o += `<path d="${squares(cells)}" fill="${holeFill}"/>`;
        // The closed lower panel, one plain recessed field.
        o += rect(x + 7, y + lh + 13, w - 14, h - lh - 20, C.night, op(0.35));
        // The corbel under it.
        o += poly([[x, y + h], [x + w, y + h], [x + w - 8, y + h + 10], [x + 8, y + h + 10]], C.wood);
        return o;
    };
    s += balcony(22, 46, 76, 92, 3.8, C.amber);
    s += balcony(264, 30, 78, 90, 3.8, 'url(#lattice-r)');

    // Below the balconies: a shuttered window on the left, a small lit lattice window on the right.
    s += win(14, 172, 40, 76, C.wood) + rect(33.4, 194, 1.2, 54, C.night, op(0.7));
    s += rect(300, 172, 40, 46, C.wood) + `<path d="${squares(Array.from({ length: 30 }, (_, i) => [304 + (i % 6) * 5.6, 176 + Math.floor(i / 6) * 7.6, 3.6]))}" fill="${C.amber}"${op(0.9)}/>`;

    // A lit shop in each near house, its arch cut in the plaster.
    const arch = (x, w) => {
        const top = 284;
        let o = `<path d="M${f(x - 5)} ${COUNTER}V${top + 18}Q${f(x - 5)} ${top - 6} ${f(x + w / 2)} ${top - 8}Q${f(x + w + 5)} ${top - 6} ${f(x + w + 5)} ${top + 18}V${COUNTER}Z" fill="${C.night}"/>`;
        o += `<path d="M${f(x)} ${COUNTER}V${top + 18}Q${f(x)} ${top} ${f(x + w / 2)} ${top - 2}Q${f(x + w)} ${top} ${f(x + w)} ${top + 18}V${COUNTER}Z" fill="url(#shop)"/>`;
        for (let k = 0; k < 3; k += 1) o += silhouette(x + 12 + k * ((w - 24) / 2), top + 6 + (k % 2) * 4, 0.75 + (k % 2) * 0.15, C.wood);
        return o;
    };
    s += arch(10, 50) + arch(298, 52);

    // The vendor's pole across the street, lashed at both ends, on two posts down to the stall.
    s += rect(-6, POLE, 372, 7, C.wood) + rect(-6, POLE + 7, 372, 1.6, C.deep, op(0.4));
    s += rect(4, POLE, 8, COUNTER - POLE, C.wood) + rect(348, POLE, 8, COUNTER - POLE, C.wood);

    // The stall's counter, and a khayamiya cloth hung over its front: red ground, cream border,
    // cream medallions with blue rosettes, green lotuses between.
    s += rect(-6, COUNTER, 372, 10, C.wood) + rect(-6, COUNTER + 10, 372, 3, C.deep, op(0.5));
    s += rect(-6, COUNTER + 13, 372, 75, C.red);
    s += rect(-6, COUNTER + 15, 372, 4, C.cream) + rect(-6, COUNTER + 21, 372, 1.6, C.amber);
    for (let i = 0; i < 6; i += 1) {
        const x = 30 + i * 60;
        s += g(x, 421, 0, 1.05, rosette(C.cream, C.blue, C.amber, C.red, 6));
        s += g(x + 30, 426, 0, 0.95, lotus(C.cream, C.amber, C.green, C.amber));
    }
    s += rect(-6, 444, 372, 12, C.cream) + rect(-6, 442, 372, 1.6, C.amber);
    svg('street', [-6, -6, 372, 462], s);
}

/* ---- the khayamiya band strung from balcony to balcony, and its warm twin ---- */
const BAND = { x0: 50, x1: 312, yl: 56, yr: 46, sag: 13, t: 40 };
const bandTop = x => {
    const s = (x - BAND.x0) / (BAND.x1 - BAND.x0);
    return BAND.yl + (BAND.yr - BAND.yl) * s + BAND.sag * 4 * s * (1 - s);
};
const bandSlope = x => (bandTop(x + 0.5) - bandTop(x - 0.5));
const ribbon = (dy0, dy1) => {
    const top = [];
    const bot = [];
    for (let x = BAND.x0; x <= BAND.x1 + 0.01; x += (BAND.x1 - BAND.x0) / 24) {
        top.push([x, bandTop(x) + dy0]);
        bot.push([x, bandTop(x) + dy1]);
    }
    return [...top, ...bot.reverse()];
};
{
    const yMin = Math.floor(BAND.yr - 6);
    const yMax = Math.ceil(bandTop((BAND.x0 + BAND.x1) / 2) + BAND.t + 2);
    const box = [BAND.x0 - 18, yMin, BAND.x1 - BAND.x0 + 36, yMax - yMin];
    let s = poly(ribbon(0, BAND.t), C.cream);
    s += poly(ribbon(0, 4), C.red) + poly(ribbon(5.2, 6.6), C.green) + poly(ribbon(BAND.t - 6.6, BAND.t - 5.2), C.green) + poly(ribbon(BAND.t - 4, BAND.t), C.blue);
    const N = 5;
    const step = (BAND.x1 - BAND.x0) / N;
    for (let i = 0; i < N; i += 1) {
        const x = BAND.x0 + step * (i + 0.5);
        const y = bandTop(x) + BAND.t / 2;
        const deg = (Math.atan(bandSlope(x)) * 180) / Math.PI;
        if (i % 2 === 0) s += g(x, y, deg, 0.92, rosette(i === 2 ? C.red : C.blue, C.cream, C.amber, i === 2 ? C.blue : C.red, 8));
        else s += g(x, y + 2, deg, 0.9, lotus(C.red, C.amber, C.green, C.amber));
        if (i < N - 1) {
            const xm = x + step / 2;
            s += g(xm, bandTop(xm) + BAND.t / 2 + 1, (Math.atan(bandSlope(xm)) * 180) / Math.PI, 0.62, leaves(C.green, C.red));
        }
    }
    // The ropes it is tied with, to the balconies' posts.
    s += `<path d="M${f(BAND.x0)} ${f(BAND.yl + 3)}L${f(BAND.x0 - 16)} ${f(BAND.yl - 2)}M${f(BAND.x0)} ${f(BAND.yl + BAND.t - 3)}L${f(BAND.x0 - 16)} ${f(BAND.yl + BAND.t + 2)}M${f(BAND.x1)} ${f(BAND.yr + 3)}L${f(BAND.x1 + 16)} ${f(BAND.yr - 2)}M${f(BAND.x1)} ${f(BAND.yr + BAND.t - 3)}L${f(BAND.x1 + 16)} ${f(BAND.yr + BAND.t + 2)}" stroke="${C.cream}" stroke-width="1.2" stroke-opacity="0.8"/>`;
    svg('band', box, s);
    // Its warm twin: the same cloth washed with lamplight from below, brightest over the big lantern.
    const w = `<defs>${radial('warm', 180, 150, 170, [[0, C.amber, 0.62], [0.5, C.amber, 0.34], [1, C.amber, 0.12]])}</defs>` + poly(ribbon(0, BAND.t), 'url(#warm)');
    svg('band-warm', box, w);
}

/* ---- strings of cut-paper flags ---- */
/** A string from (x0, y0) to (x1, y1) sagging by `sag`, `n` flags on it: swallowtails and pennants, each pierced. */
function paperString(name, x0, y0, x1, y1, sag, n, seed) {
    const rnd = seeded(seed);
    const yAt = x => {
        const s = (x - x0) / (x1 - x0);
        return y0 + (y1 - y0) * s + sag * 4 * s * (1 - s);
    };
    const pts = [];
    for (let i = 0; i <= 24; i += 1) {
        const x = x0 + ((x1 - x0) * i) / 24;
        pts.push([x, yAt(x)]);
    }
    let s = `<path d="M${pts.map(pt).join('L')}" fill="none" stroke="${C.cream}" stroke-width="0.9" stroke-opacity="0.75"/>`;
    const colours = [C.red, C.amber, C.green, C.cream, C.blue];
    let last = -1;
    let yMax = -Infinity;
    for (let i = 0; i < n; i += 1) {
        const x = x0 + ((x1 - x0) * (i + 0.5)) / n + (rnd() - 0.5) * 4;
        const y = yAt(x);
        const ang = Math.atan(yAt(x + 0.5) - yAt(x - 0.5)) + (rnd() - 0.5) * 0.16;
        let ci = Math.floor(rnd() * colours.length);
        if (ci === last) ci = (ci + 2) % colours.length;
        last = ci;
        const w = 9 + rnd() * 4;
        const h = 12 + rnd() * 6;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const P = ([px, py]) => [x + px * ca - py * sa, y + px * sa + py * ca];
        const pennant = rnd() < 0.35;
        const shape = pennant ? [[-w / 2, 0], [w / 2, 0], [0, h]] : [[-w / 2, 0], [w / 2, 0], [w / 2, h], [0, h * 0.72], [-w / 2, h]];
        const [hx, hy] = P([0, pennant ? h * 0.32 : h * 0.4]);
        s += `<path d="M${shape.map(P).map(pt).join('L')}Z${hole(hx, hy, pennant ? 1.3 : 1.6)}" fill="${colours[ci]}" fill-rule="evenodd"/>`;
        yMax = Math.max(yMax, y + h + 2);
    }
    const yMin = Math.floor(Math.min(y0, y1, yAt((x0 + x1) / 2)) - 2);
    svg(name, [-6, yMin, 372, Math.ceil(yMax - yMin)], s);
}
paperString('paper-a', -6, 2, 366, 30, 16, 18, 11);
paperString('paper-b', -6, 120, 366, 104, 12, 16, 29);

/* ---- the light the pierced tin throws on the walls: small dots and rings, no other shape ---- */
/** Dots on rings round (cx, cy), kept to the surfaces `on` allows; bigger the further out, as a projection is. */
function sprinkle(cx, cy, radii, on, seed, tone) {
    const rnd = seeded(seed);
    let dots = '';
    let rings = '';
    radii.forEach((r, k) => {
        const n = Math.round((2 * Math.PI * r) / (11 + k * 2));
        const turn = rnd() * Math.PI;
        for (let i = 0; i < n; i += 1) {
            const a = turn + (2 * Math.PI * i) / n;
            const x = cx + Math.cos(a) * r;
            const y = cy + Math.sin(a) * r * 0.9;
            if (!on(x, y)) continue;
            const size = 1 + k * 0.38;
            if ((i + k) % 4 === 1) rings += circle(x, y, size * 1.5, 'none', ` stroke="${tone}" stroke-width="${f(0.6 + k * 0.12)}"`);
            else dots += circle(x, y, size * (i % 2 === 0 ? 1 : 0.7), tone);
        }
    });
    return dots + rings;
}
{
    const c = made.c;
    // On the far house fronts, round the big lantern: above the shops, under the roofs.
    const farWall = (x, y) => x > 58 && x < 302 && y > 212 && y < SHOP_TOP - 10;
    const s = sprinkle(c.heart[0], c.heart[1], [58, 74, 92, 112, 134], farWall, 5, C.amber) + sprinkle(c.heart[0], c.heart[1], [66, 100, 124], farWall, 9, C.cream);
    svg('dots-back', [54, 206, 252, 86], `<g opacity="0.85">${s}</g>`);
}
{
    const l = made.l2, r = made.r2;
    const left = (x, y) => x > -4 && x < 68 && y > 156 && y < 280 && !(x > 10 && x < 58 && y > 172 && y < 252);
    const right = (x, y) => x > 292 && x < 364 && y > 140 && y < 280 && !(x > 296 && x < 344 && y > 166 && y < 222);
    const s = sprinkle(l.heart[0], l.heart[1], [26, 38, 52, 68, 86], left, 21, C.amber) + sprinkle(r.heart[0], r.heart[1], [24, 36, 50, 66, 84], right, 23, C.amber);
    svg('dots-side', [-6, 136, 372, 148], `<g opacity="0.8">${s}</g>`);
}

/* ---- the halo round the big lantern ---- */
{
    const c = made.c;
    const r = 150;
    const box = [Math.round(c.heart[0] - r), Math.round(c.heart[1] - r), 2 * r, 2 * r];
    svg('halo', box, `<defs>${radial('h', c.heart[0], c.heart[1], r, [[0, C.amber, 0.8], [0.3, C.amber, 0.42], [0.62, C.amber, 0.14], [1, C.amber, 0]])}</defs>` + circle(c.heart[0], c.heart[1], r, 'url(#h)'));
    PRINT.push(`halo: box [${box.join(', ')}]`);
}

/* ---- a fleck of paper for the one scatter ---- */
{
    const c = made.c;
    const x = Math.round(c.heart[0]), y = Math.round(c.heart[1]);
    svg('fleck', [x - 3, y - 4, 6, 8], poly([[x - 3, y - 4], [x + 3, y - 4], [x + 3, y + 4], [x, y + 2], [x - 3, y + 4]], C.amber));
}

PRINT.push(`flame: box [${BOXES.flame.join(', ')}]`);
for (const [k, v] of Object.entries(BOXES)) PRINT.push(`  ${k}: [${v.join(', ')}]`);
console.log(PRINT.join('\n'));
