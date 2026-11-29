// Generator for the "rings" wrapper art: a velvet ring box on a linen table, seen from above, in
// the manner of a jewellery advertisement: flat shapes, two tones per surface, one hard-edged shade
// shape per form, soft light only as plain gradients with alpha stops. No outline, no filter, no text.
// Every colour is in the palette `C`.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas).
// Run: node scripts/art/rings.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'rings');
if (!OUT.endsWith('wrappers/rings')) throw new Error('out dir must be public/wrappers/rings');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: linen in two tones and an ivory, two golds, two mosses and a sage, one blush in two tones. */
const C = {
    linen: '#F3ECDD',
    linenLo: '#E2D6BF',
    ivory: '#FCF8F0',
    gold: '#D4AC5B',
    goldLo: '#A57F33',
    moss: '#2E4A36',
    mossDeep: '#1B2D21',
    sage: '#6F8A63',
    blush: '#EDC2B8',
    blushLo: '#CF958A',
};

const f = n => String(Math.round(n * 100) / 100);
const P = ([x, y]) => `${f(x)} ${f(y)}`;
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(P).join('L')}Z" fill="${fill}"${extra}/>`;
const circle = (cx, cy, r, fill, extra = '') => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"${extra}/>`;
const rect = (x, y, w, h, rx, fill, extra = '') => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" rx="${f(rx)}" fill="${fill}"${extra}/>`;
const boxes = {};
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    boxes[name] = box;
    writeFileSync(join(OUT, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
}
const rad = d => (d * Math.PI) / 180;
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
const dirOf = deg => [Math.cos(rad(deg)), Math.sin(rad(deg))];

/** A point and the tangent angle (degrees) at `t` on the quadratic curve p0-p1-p2. */
function quad(p0, p1, p2, t) {
    const u = 1 - t;
    const pt = [u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]];
    const d = [2 * u * (p1[0] - p0[0]) + 2 * t * (p2[0] - p1[0]), 2 * u * (p1[1] - p0[1]) + 2 * t * (p2[1] - p1[1])];
    return { pt, ang: (Math.atan2(d[1], d[0]) * 180) / Math.PI };
}

/** A leaf from `base` pointing at `ang`: two halves split along the midrib, each in its own tone. */
function leaf(base, ang, len, wid, a, b) {
    const d = dirOf(ang);
    const n = [-d[1], d[0]];
    const tip = add(base, d, len);
    const mid = add(base, d, len * 0.45);
    const c1 = add(mid, n, wid);
    const c2 = add(mid, n, -wid);
    return `<path d="M${P(base)}Q${P(c1)} ${P(tip)}Z" fill="${a}"/>` + `<path d="M${P(base)}Q${P(c2)} ${P(tip)}Z" fill="${b}"/>`;
}

/** A small white five-petalled flower with a gold heart; its shadow is one hard-edged copy, offset. */
function flower(cx, cy, r, rot) {
    const petals = (dx, dy, fill) =>
        Array.from({ length: 5 }, (_, i) => {
            const a = rot + i * 72;
            const c = add([cx + dx, cy + dy], dirOf(a), r * 0.56);
            return `<ellipse cx="${f(c[0])}" cy="${f(c[1])}" rx="${f(r * 0.5)}" ry="${f(r * 0.36)}" transform="rotate(${f(a)} ${f(c[0])} ${f(c[1])})" fill="${fill}"/>`;
        }).join('');
    return petals(1, 1.5, C.linenLo) + petals(0, 0, C.ivory) + circle(cx, cy, r * 0.24, C.gold);
}

/** A sprig: a curved stem p0-p1-p2, leaves along it on alternating sides, a last leaf at the tip. */
function sprig(p0, p1, p2, leaves, tones, width = 2) {
    let s = `<path d="M${P(p0)}Q${P(p1)} ${P(p2)}" fill="none" stroke="${C.moss}" stroke-width="${width}" stroke-linecap="round"/>`;
    leaves.forEach(([t, side, len, wid], i) => {
        const { pt, ang } = quad(p0, p1, p2, t);
        const [a, b] = tones[i % tones.length];
        s += leaf(pt, ang + side * 46, len, wid, a, b);
    });
    const end = quad(p0, p1, p2, 1);
    s += leaf(end.pt, end.ang, 26, 7, tones[0][0], tones[0][1]);
    return s;
}
const T1 = [[C.moss, C.sage], [C.sage, C.moss], [C.mossDeep, C.moss]];
const T2 = [[C.sage, C.moss], [C.moss, C.mossDeep], [C.moss, C.sage]];

/** A petal: a soft teardrop, `h` long. */
const petal = (x, y, h, rot, fill) => {
    const w = h * 0.62;
    return `<path d="M0 ${f(-h)}C${f(w)} ${f(-h * 0.45)} ${f(w * 0.85)} ${f(h * 0.62)} 0 ${f(h)}C${f(-w * 0.85)} ${f(h * 0.62)} ${f(-w)} ${f(-h * 0.45)} 0 ${f(-h)}Z" transform="translate(${f(x)} ${f(y)}) rotate(${f(rot)})" fill="${fill}"/>`;
};

/* ---- the table: linen, a napkin of finer ivory laid askew with a stitched hem, scattered petals ---- */
{
    let s = `<rect x="-6" y="-6" width="372" height="462" fill="${C.linen}"/>`;
    // The napkin: a square on a slant; its thickness is one hard-edged shade on two sides.
    const nc = [184, 250], nh = 156, nr = -9;
    const corners = k => [[-k, -k], [k, -k], [k, k], [-k, k]].map(([x, y]) => {
        const c = Math.cos(rad(nr)), sn = Math.sin(rad(nr));
        return [nc[0] + x * c - y * sn, nc[1] + x * sn + y * c];
    });
    s += poly(corners(nh).map(p => add(p, [3, 4])), C.linenLo);
    s += poly(corners(nh), C.ivory);
    s += `<path d="M${corners(nh - 12).map(P).join('L')}Z" fill="none" stroke="${C.linenLo}" stroke-width="1.3" stroke-dasharray="4 3"/>`;
    // Petals lying about, clear of where the box and its lid will be.
    const lying = [
        [150, 28, 8, -40, C.blushLo], [196, 44, 9, 15, C.blush], [64, 162, 7, 70, C.blush], [34, 226, 8, 120, C.blushLo],
        [306, 182, 8, -30, C.blush], [328, 264, 9, 60, C.blushLo], [300, 340, 7, 20, C.blush], [62, 350, 8, 110, C.blush],
        [140, 372, 9, 30, C.blushLo], [176, 352, 6, -70, C.blush], [266, 384, 8, -60, C.blush], [120, 430, 7, 70, C.blushLo],
        [214, 436, 8, 150, C.blush], [338, 418, 7, 20, C.blush],
    ];
    for (const [x, y, h, r, c] of lying) s += petal(x, y, h, r, c);
    // A loose twig lying above the box, where the open lid will come to rest over its end.
    s += sprig([238, 40], [196, 24], [150, 52], [[0.25, 1, 18, 5.5], [0.45, -1, 19, 5.5], [0.65, 1, 17, 5], [0.82, -1, 15, 4.5]], T2, 1.6);
    s += flower(212, 26, 7, 15) + flower(168, 36, 6, 50);
    svg('table', [-6, -6, 372, 462], s);
}

/* ---- a sealed envelope, its corner come in from the top right ---- */
{
    const ec = [326, 30], ew = 176, eh = 118, er = 14;
    const R = p => {
        const c = Math.cos(rad(er)), sn = Math.sin(rad(er));
        const x = p[0] - ec[0], y = p[1] - ec[1];
        return [ec[0] + x * c - y * sn, ec[1] + x * sn + y * c];
    };
    const tl = [ec[0] - ew / 2, ec[1] - eh / 2], tr = [ec[0] + ew / 2, ec[1] - eh / 2], br = [ec[0] + ew / 2, ec[1] + eh / 2], bl = [ec[0] - ew / 2, ec[1] + eh / 2];
    const tip = [ec[0], ec[1] + 18];
    let s = poly([tl, tr, br, bl].map(R).map(p => add(p, [3, 4])), C.linenLo);
    s += poly([tl, tr, br, bl].map(R), C.ivory);
    // The side and bottom flaps meet under the top one: two pressed lines.
    s += `<path d="M${P(R(bl))}L${P(R([ec[0] - 10, ec[1] + 8]))}M${P(R(br))}L${P(R([ec[0] + 10, ec[1] + 8]))}" fill="none" stroke="${C.linenLo}" stroke-width="1.4"/>`;
    // The top flap, closed: its one shade.
    s += poly([tl, tr, tip].map(R), C.linen);
    s += `<path d="M${P(R(tl))}L${P(R(tip))}L${P(R(tr))}" fill="none" stroke="${C.linenLo}" stroke-width="1.4" stroke-linejoin="round"/>`;
    // The wax seal: an uneven round of blush, a pressed ring and a pressed sprig of three leaves.
    const sc = R([tip[0], tip[1] - 3]);
    const wax = Array.from({ length: 14 }, (_, i) => add(sc, dirOf(i * (360 / 14) + 7), 15 + (i % 3 === 0 ? 1.6 : i % 2 ? -0.6 : 0.6)));
    s += poly(wax, C.blushLo);
    s += circle(sc[0], sc[1], 10.5, 'none', ` stroke="${C.blush}" stroke-width="1.3"`);
    s += leaf(add(sc, [-1, 5]), -90, 11, 3.2, C.blush, C.blush) + leaf(add(sc, [-1, 3]), -140, 8, 2.6, C.blush, C.blush) + leaf(add(sc, [-1, 3]), -40, 8, 2.6, C.blush, C.blush);
    svg('envelope', [224, -6, 142, 124], s);
}

/* ---- the silk ribbon: in from the lower left, under the box, out to the right; one twist shows its back ---- */
{
    const band = (d, fill) => `<path d="${d}" fill="none" stroke="${fill}" stroke-width="17" stroke-linecap="butt"/>`;
    let s = band('M-12 420C8 406 22 396 38 384', C.blushLo);
    s += band('M37 385C66 362 78 326 110 300C160 262 220 240 282 226C316 218 334 192 372 176', C.blush);
    // The twist: where the back of the silk turns to the front.
    s += poly([[30, 377], [46, 393], [40, 380]], C.blushLo);
    svg('ribbon', [-6, 160, 372, 274], s);
}

/* ---- the ribbon's free end, from under the box, cut in a fork. It sways about its root. ---- */
const TAIL_ROOT = [206, 312];
{
    const p0 = TAIL_ROOT, p1 = [216, 368], p2 = [252, 414];
    const pts = Array.from({ length: 13 }, (_, i) => quad(p0, p1, p2, i / 12));
    const side = k => pts.map(({ pt, ang }) => add(pt, dirOf(ang + 90), k));
    const L = side(8.5), Rr = side(-8.5);
    const end = pts[pts.length - 1];
    const notch = add(end.pt, dirOf(end.ang), -11);
    // Front of the silk to two thirds, then the twist and the back of it to the forked end.
    const cut = 8;
    const front = [...L.slice(0, cut + 1), ...Rr.slice(0, cut + 1).reverse()];
    const back = [...L.slice(cut), L[L.length - 1], notch, Rr[Rr.length - 1], ...Rr.slice(cut).reverse()];
    let s = poly(back, C.blushLo) + poly(front, C.blush);
    s += poly([L[cut], add(L[cut], dirOf(pts[cut].ang), 9), Rr[cut]], C.blush);
    svg('ribbon-end', [190, 300, 76, 122], s);
}

/* ---- sprigs: leaves in moss and sage, small white flowers among them ---- */
{
    // Upper left, down the left side.
    let s = sprig([-10, 150], [26, 46], [128, -4], [[0.12, 1, 24, 7], [0.22, -1, 26, 7], [0.34, 1, 25, 7], [0.46, -1, 24, 6.5], [0.58, 1, 22, 6], [0.7, -1, 21, 6], [0.82, 1, 19, 5.5]], T1);
    s += sprig([-10, 296], [26, 250], [60, 190], [[0.2, -1, 24, 7], [0.36, 1, 24, 7], [0.52, -1, 22, 6.5], [0.68, 1, 20, 6], [0.84, -1, 18, 5]], T2);
    s += sprig([12, 96], [44, 116], [70, 112], [[0.4, 1, 16, 5], [0.7, -1, 15, 4.5]], T2, 1.6);
    for (const [x, y, r, a] of [[56, 70, 9, 10], [74, 52, 7, 40], [44, 92, 6.5, 70], [96, 22, 7.5, 20], [22, 126, 7, 50], [40, 238, 8.5, 30], [58, 214, 6.5, 0], [18, 262, 6, 60], [80, 112, 6, 30]]) s += flower(x, y, r, a);
    svg('sprig-l', [-6, -6, 140, 308], s);
}
{
    // Right side and lower right.
    let s = sprig([372, 336], [326, 300], [296, 248], [[0.18, 1, 24, 7], [0.34, -1, 24, 7], [0.5, 1, 22, 6.5], [0.66, -1, 20, 6], [0.82, 1, 18, 5]], T1);
    s += sprig([372, 458], [318, 420], [278, 354], [[0.14, -1, 26, 7.5], [0.28, 1, 26, 7.5], [0.42, -1, 25, 7], [0.56, 1, 23, 6.5], [0.7, -1, 21, 6], [0.84, 1, 19, 5.5]], T2);
    for (const [x, y, r, a] of [[318, 282, 8.5, 20], [338, 306, 6.5, 50], [306, 262, 6, 0], [296, 384, 9, 10], [318, 400, 7, 45], [282, 366, 6, 70], [344, 436, 7.5, 30]]) s += flower(x, y, r, a);
    svg('sprig-r', [262, 222, 104, 234], s);
}
{
    // In front: a short sprig across the box's lower left corner.
    let s = sprig([18, 444], [44, 372], [112, 318], [[0.2, 1, 24, 7], [0.36, -1, 24, 7], [0.52, 1, 22, 6.5], [0.68, -1, 20, 6], [0.84, 1, 17, 5]], T2);
    for (const [x, y, r, a] of [[52, 392, 8.5, 15], [34, 414, 6.5, 45], [76, 346, 6.5, 70]]) s += flower(x, y, r, a);
    svg('sprig-front', [4, 298, 124, 152], s);
}

/* ---- the box, seen from above and a little in front: the top face and a band of its front face ---- */
const BX = 82, BY = 158, BW = 196, BR = 12;
const TOP = 306; // where the top face ends and the front face begins (closed)
const FRONT = 320; // the bottom of the front face
{
    // A soft shadow on the table, down and to the right.
    const s = `<defs><radialGradient id="sh"><stop offset="0" stop-color="${C.mossDeep}" stop-opacity="0.32"/><stop offset="0.68" stop-color="${C.mossDeep}" stop-opacity="0.16"/><stop offset="1" stop-color="${C.mossDeep}" stop-opacity="0"/></radialGradient></defs>` + `<ellipse cx="190" cy="252" rx="122" ry="104" fill="url(#sh)"/>`;
    svg('shadow', [68, 148, 244, 208], s);
}
{
    // The base, open: its rim, its inside walls and a velvet cushion.
    let s = rect(BX, BY, BW, FRONT - BY, BR, C.mossDeep);
    s += rect(BX, BY, BW, TOP + 4 - BY, BR, C.moss);
    s += `<rect x="${BX + 10}" y="${TOP + 4}" width="${BW - 20}" height="1.2" fill="${C.moss}"/>`;
    // The lower half of the clasp, on the base's front face.
    s += rect(173, TOP + 6, 14, 7, 2, C.goldLo);
    // The opening, and the far inside wall seen above the cushion: one hard-edged shade.
    s += rect(BX + 9, BY + 9, BW - 18, TOP - BY - 14, 6, C.mossDeep);
    s += `<defs><radialGradient id="cu" cx="0.42" cy="0.38" r="0.7"><stop offset="0" stop-color="${C.sage}" stop-opacity="0.55"/><stop offset="1" stop-color="${C.sage}" stop-opacity="0"/></radialGradient></defs>`;
    s += rect(BX + 13, BY + 19, BW - 26, TOP - BY - 28, 8, C.moss);
    s += rect(BX + 13, BY + 19, BW - 26, TOP - BY - 28, 8, 'url(#cu)');
    svg('base', [80, 156, 200, 166], s);
}
{
    // The lid, closed: velvet with a soft sheen, a hairline of gold set in from its edge, its front band.
    let s = rect(BX, BY, BW, TOP + 4 - BY, BR, C.mossDeep);
    s += rect(BX, BY, BW, TOP - 4 - BY, BR, C.moss);
    s += `<defs><radialGradient id="lv" cx="0.36" cy="0.3" r="0.75"><stop offset="0" stop-color="${C.sage}" stop-opacity="0.6"/><stop offset="1" stop-color="${C.sage}" stop-opacity="0"/></radialGradient></defs>`;
    s += rect(BX, BY, BW, TOP - 4 - BY, BR, 'url(#lv)');
    s += rect(BX + 9, BY + 9, BW - 18, TOP - 4 - BY - 18, 6, 'none', ` stroke="${C.gold}" stroke-width="1.4"`);
    // The upper half of the gold clasp, on the lid's front edge.
    s += rect(170, TOP - 3, 20, 9, 2, C.gold) + `<rect x="170" y="${TOP + 3}" width="20" height="3" fill="${C.goldLo}"/>`;
    svg('lid', [80, 156, 200, 158], s);
}
{
    // The lid, open and leaning back past upright: seen short, its satin lining facing us.
    const y0 = 70, y1 = BY;
    let s = rect(BX, y0, BW, y1 - y0 + 4, BR, C.moss);
    s += rect(BX + 9, y0 + 9, BW - 18, y1 - y0 - 14, 6, C.ivory);
    // The satin's one fold: a soft fall of shade across it, and its seam with the rim.
    s += `<defs><linearGradient id="sat" x1="0" y1="0" x2="1" y2="0.6"><stop offset="0" stop-color="${C.linenLo}" stop-opacity="0"/><stop offset="0.45" stop-color="${C.linenLo}" stop-opacity="0.85"/><stop offset="0.62" stop-color="${C.linenLo}" stop-opacity="0"/></linearGradient></defs>`;
    s += rect(BX + 9, y0 + 9, BW - 18, y1 - y0 - 14, 6, 'url(#sat)');
    s += rect(BX + 15, y0 + 15, BW - 30, y1 - y0 - 26, 4, 'none', ` stroke="${C.gold}" stroke-width="1.2"`);
    // The hinge.
    s += `<rect x="${BX + BR}" y="${y1}" width="${BW - 2 * BR}" height="3" fill="${C.mossDeep}"/>`;
    svg('lid-in', [80, 68, 200, 94], s);
}

/* ---- light at the focus once the rings meet ---- */
const FX = 180, FY = 226;
{
    const s = `<defs><radialGradient id="hl"><stop offset="0" stop-color="${C.ivory}" stop-opacity="0.5"/><stop offset="0.45" stop-color="${C.gold}" stop-opacity="0.22"/><stop offset="1" stop-color="${C.gold}" stop-opacity="0"/></radialGradient></defs>` + `<ellipse cx="${FX}" cy="${FY}" rx="84" ry="66" fill="url(#hl)"/>`;
    svg('halo', [96, 160, 168, 132], s);
}

/* ---- the rings, drawn where they end, interlocked. Each is split along its middle into an upper and a
   lower arc on separate layers, so that one can lie over the other at one crossing and under it at the
   other. Seen a little from the front, so the inner wall shows on the upper arcs only (one shade each);
   each arc throws a hard shadow down and to the right. The right ring carries a stone. ---- */
const RR = 37, RW = 10, RD = 25;
const ringBox = cx => [cx - 50, FY - 56, 100, 108];
function arc(cx, cy, r, a0, a1) {
    const p0 = add([cx, cy], dirOf(a0), r), p1 = add([cx, cy], dirOf(a1), r);
    return `M${P(p0)}A${f(r)} ${f(r)} 0 ${Math.abs(a1 - a0) > 180 ? 1 : 0} 1 ${P(p1)}`;
}
function half(cx, upper, stone) {
    const [a0, a1] = upper ? [-180, 0] : [0, 180];
    const sh = add([cx, FY], [2.5, 3.5]);
    let s = `<path d="${arc(sh[0], sh[1], RR, a0 + 10, a1 - 10)}" fill="none" stroke="${C.mossDeep}" stroke-width="${RW}" stroke-opacity="0.45"/>`;
    // Each half runs a few degrees past the middle, so the two halves overlap and leave no seam.
    s += `<path d="${arc(cx, FY, RR, a0 - 4, a1 + 4)}" fill="none" stroke="${C.gold}" stroke-width="${RW}"/>`;
    if (upper) s += `<path d="${arc(cx, FY, RR - RW / 2 + 1.6, a0 + 22, a1 - 22)}" fill="none" stroke="${C.goldLo}" stroke-width="3.2"/>`;
    if (stone) {
        const [x, y] = [cx, FY - RR];
        s += circle(x + 1.5, y + 2.5, 9.5, C.mossDeep, ' opacity="0.45"');
        s += circle(x, y, 9.5, C.gold);
        s += circle(x, y, 7.4, C.ivory);
        // The stone's one shade: its lower right half.
        s += `<path d="M${P(add([x, y], dirOf(-45), 7.4))}A7.4 7.4 0 0 1 ${P(add([x, y], dirOf(135), 7.4))}Z" fill="${C.linenLo}"/>`;
        s += poly([[x, y - 3.4], [x + 3.4, y], [x, y + 3.4], [x - 3.4, y]], C.ivory);
        for (const a of [-135, -45, 45, 135]) {
            const p = add([x, y], dirOf(a), 8.4);
            s += circle(p[0], p[1], 1.6, C.goldLo);
        }
    }
    return s;
}
const LX = FX - RD, RX = FX + RD;
svg('ring-l-lo', ringBox(LX), half(LX, false, false));
svg('ring-r-up', ringBox(RX), half(RX, true, true));
svg('ring-l-up', ringBox(LX), half(LX, true, false));
svg('ring-r-lo', ringBox(RX), half(RX, false, false));

/* ---- glints: a four-pointed spark of ivory on a small warm glow ---- */
function glint(name, cx, cy, k) {
    const a = 11 * k, b = 1.8 * k;
    let s = `<defs><radialGradient id="g"><stop offset="0" stop-color="${C.ivory}" stop-opacity="0.9"/><stop offset="0.35" stop-color="${C.gold}" stop-opacity="0.35"/><stop offset="1" stop-color="${C.gold}" stop-opacity="0"/></radialGradient></defs>`;
    s += circle(cx, cy, 10 * k, 'url(#g)');
    s += poly([[cx, cy - a], [cx + b, cy - b], [cx + a, cy], [cx + b, cy + b], [cx, cy + a], [cx - b, cy + b], [cx - a, cy], [cx - b, cy - b]], C.ivory);
    const h = Math.round(12 * k);
    svg(name, [Math.round(cx) - h, Math.round(cy) - h, 2 * h, 2 * h], s);
}
glint('glint-a', RX + 4, FY - RR - 6, 1.15);
glint('glint-b', LX - 33, FY - 16, 0.9);
glint('glint-c', FX + 1, FY + 27, 0.8);

/* ---- a petal for the scatter ---- */
svg('petal', [FX - 6, FY - 8, 12, 16], petal(FX, FY, 7, 20, C.blush));

for (const [k, b] of Object.entries(boxes)) console.log(k.padEnd(12), JSON.stringify(b));
