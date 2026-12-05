// The outline's last arc is closed 0.05 units lower than in the official file, onto its start point:
// the gap left a stroke spike at the bar's free end. The overlay with the official outline is unchanged.
// Generator for the "wafer" wrapper art: a chip in the making, photolithography drawn as a
// flat graphic. Close on one chip of a silicon wafer under an amber safelight: thin-film colour lies on
// the wafer in stepped flat bands (teal, violet, gold), never smooth modelling; organic metal routing in
// copper and silver runs over the chip, unlabelled, and its first level already outlines the eCash
// mark's band. Three tinted photomask sheets slide over and register, each leaving a new level; the
// last, brand blue, completes the bar. Neighbouring chips are cropped by the frame.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas).
// Run: node scripts/art/wafer.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'wafer');
if (!OUT.endsWith('wrappers/wafer')) throw new Error('out dir must be public/wrappers/wafer');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: three wafer violets, copper and silver metal, the amber safelight, three thin-film steps, brand blue, a pale glint. */
const C = {
    deep: '#16121F',
    wafer: '#262033',
    waferHi: '#3A3150',
    copper: '#D0814F',
    silver: '#B8BCCC',
    amber: '#F2A33A',
    teal: '#2EC4B0',
    violet: '#8C6CE0',
    gold: '#E6C15A',
    blue: '#0074C2',
    pale: '#F4EEE2',
};

const f = n => String(Math.round(n * 10) / 10);
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    writeFileSync(join(OUT, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
}
let seed = 11;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = a => a[Math.floor(rnd() * a.length)];

/* ---- the mark: the official outline as the chip's design data, scaled and placed at the focus ---- */
const MARK_D =
    'M58.19,86.51c15.68-9.09,31.51-18.17,47.19-27.26a15,15,0,0,1,15.25,0l23.3,13.34a2.06,2.06,0,0,1,0,3.52l-57,32.83a4.68,4.68,0,0,0-2.34,4.1V140.6a4.45,4.45,0,0,0,2.34,4l23.9,13.78a4.23,4.23,0,0,0,4.54,0l98.49-56.72c16.71-9.68,16.71-37.52,0-47.2l-88.52-51a23.66,23.66,0,0,0-24.48,0l-88.53,51A24.2,24.2,0,0,0,0,75.67c0,34.15.15,68.15,0,102.15a24.22,24.22,0,0,0,12.31,21.26l88.53,51.15a24.4,24.4,0,0,0,24.48,0l88.52-51.15A23.92,23.92,0,0,0,226,177.82V133.41l-105.38,61a15,15,0,0,1-15.25,0l-47-27.27a14.91,14.91,0,0,1-7.62-13.19V99.56a15,15,0,0,1,7.48-13.05Z';
const MS = 0.98, MX = 69, MY = 81;
const MT = `translate(${MX} ${MY}) scale(${MS})`;
const markPath = attrs => `<path transform="${MT}" d="${MARK_D}" stroke-linejoin="round"${attrs}/>`;
/** Mark-space test (official units), approximate: the hexagonal ring open lower right, and the bar. */
function inMarkU(x, y) {
    const dx = x - 113.2, dy = y - 126.8;
    const c = Math.cos(Math.PI / 3), s = Math.sin(Math.PI / 3);
    const hr = Math.max(Math.abs(dx), Math.abs(dx * c + dy * s), Math.abs(-dx * c + dy * s));
    if (hr > 113.2) return false;
    const yt = 108.9 - 0.576 * (x - 86.9), yb = 158.4 - 0.576 * (x - 115.4), yl = 194.4 - 0.579 * (x - 120.6);
    if (x > 150 && y > yb && y < yl) return false;
    if (hr >= 62.5) return true;
    return x >= 85 && y >= yt && y <= yb && y <= 144.6 + 0.577 * (x - 86.9);
}
const inMark = (x, y) => inMarkU((x - MX) / MS, (y - MY) / MS);
const nearMark = (x, y, d) => {
    for (const [ox, oy] of [[0, 0], [d, 0], [-d, 0], [0, d], [0, -d], [d * 0.7, d * 0.7], [-d * 0.7, d * 0.7], [d * 0.7, -d * 0.7], [-d * 0.7, -d * 0.7]]) if (inMark(x + ox, y + oy)) return true;
    return false;
};
/** A clip of the whole mark, and one of the mark without the bar's left part up to x (canvas), for the levels in progress. */
const barCut = x => {
    // A quadrilateral around the bar from its left end to x, between lines a little outside its two edges.
    const u = (x - MX) / MS;
    const P = [[80, 108.9 - 0.576 * (80 - 86.9) - 8], [u, 108.9 - 0.576 * (u - 86.9) - 8], [u, 158.4 - 0.576 * (u - 115.4) + 4], [80, 158.4 - 0.576 * (80 - 115.4) + 4]];
    return P.map(([a, b]) => [MX + a * MS, MY + b * MS]);
};

/* ---- chip geometry ---- */
const CHIP = [49, 62, 262, 286]; // x, y, w, h: this chip
/* The wafer: a disc whose edge crosses the lower left corner. */
const WC = [480, -70], WR = 630;
const ST = 12; // scribe street width

/* ---- routing: organic walks over the chip, in directions of 0/60/90/120... degrees, avoiding each other ---- */
const DIRS = [0, 60, 90, 120, 180, 240, 270, 300].map(a => [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)]);
function route(area, n, avoidMark, rng = rnd) {
    const [ax, ay, aw, ah] = area;
    const cell = 5, occ = new Set();
    const key = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
    const traces = [], vias = [];
    for (let i = 0; i < n * 8 && traces.length < n; i++) {
        let x = ax + 4 + rng() * (aw - 8), y = ay + 4 + rng() * (ah - 8);
        if (occ.has(key(x, y)) || (avoidMark && nearMark(x, y, 9))) continue;
        let d = Math.floor(rng() * 8), d0 = d, turn = 0;
        const pts = [[x, y]];
        let hit = false;
        for (let k = 0; k < 14; k++) {
            const len = 14 + rng() * 40;
            let nx = x, ny = y, ok = true;
            for (let t = 3; t <= len; t += 3) {
                const px = x + DIRS[d][0] * t, py = y + DIRS[d][1] * t;
                if (px < ax + 3 || px > ax + aw - 3 || py < ay + 3 || py > ay + ah - 3 || occ.has(key(px, py))) { ok = false; break; }
                if (avoidMark && nearMark(px, py, 4)) { hit = true; ok = false; nx = px; ny = py; break; }
                nx = px; ny = py;
            }
            if (nx !== x || ny !== y) { pts.push([nx, ny]); x = nx; y = ny; }
            if (!ok) break;
            // Turn a little either way, never more than two steps from the first heading: no loops, no hooks.
            let t = pick([1, -1]);
            if (Math.abs(turn + t) > 2) t = -Math.sign(turn);
            turn += t;
            d = (d0 + turn + 16) % 8;
        }
        let total = 0;
        for (let k = 1; k < pts.length; k++) total += Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
        // Short hooks read as letters: keep only long runs.
        if (pts.length < 3 || total < 70) continue;
        for (let k = 1; k < pts.length; k++) {
            const [x0, y0] = pts[k - 1], [x1, y1] = pts[k];
            const L = Math.hypot(x1 - x0, y1 - y0);
            for (let t = 0; t <= L; t += 2.5) occ.add(key(x0 + ((x1 - x0) * t) / L, y0 + ((y1 - y0) * t) / L));
        }
        traces.push({ pts, w: total > 140 ? pick([1.2, 2.2]) : pick([0.8, 0.8, 1.2]), metal: pick(['copper', 'copper', 'silver']) });
        vias.push({ p: pts[0], end: false });
        vias.push({ p: pts[pts.length - 1], end: hit });
    }
    return { traces, vias };
}
const tracePath = t => `M${t.pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}`;
function drawRouting(r, alpha) {
    let s = '';
    for (const metal of ['copper', 'silver'])
        for (const w of [0.8, 1.2, 2.2]) {
            const ts = r.traces.filter(t => t.metal === metal && t.w === w);
            if (ts.length) s += `<path d="${ts.map(tracePath).join('')}" fill="none" stroke="${C[metal]}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round" stroke-opacity="${alpha}"/>`;
        }
    const v = r.vias.filter((x, i) => x.end || rnd() < 0.25);
    s += `<path d="${v.map(({ p: [x, y], end }) => { const rr = end ? 2.2 : 1.4; return `M${f(x - rr)} ${f(y)}a${rr} ${rr} 0 1 0 ${rr * 2} 0a${rr} ${rr} 0 1 0 ${-rr * 2} 0`; }).join('')}" fill="${C.deep}" stroke="${C.gold}" stroke-width="1" stroke-opacity="${alpha}"/>`;
    return s;
}

/* ---- wafer: the chuck, the wafer disc with its edge, the chip grid and scribe lanes, thin-film rings,
   blocks, routing level 0, the mark's band outlined ---- */
{
    const [wx, wy] = WC;
    const disc = r => `M${f(wx - r)} ${f(wy)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z`;
    let s = `<rect x="0" y="0" width="360" height="450" fill="${C.deep}"/>`;
    // The vacuum chuck under the wafer, beyond its edge: a few wide flat rings.
    s += `<path d="${disc(WR + 22)}${disc(WR + 16)}${disc(WR + 52)}${disc(WR + 44)}" fill="${C.waferHi}" fill-opacity="0.35" fill-rule="evenodd"/>`;
    // No notch: drawn this small, a bite reads as a hole and a V as an arrowhead. The clean edge carries the wafer.
    s += `<defs><clipPath id="w"><path d="${disc(WR)}"/></clipPath></defs>`;
    s += `<g clip-path="url(#w)"><rect x="0" y="0" width="360" height="450" fill="${C.deep}"/>`;
    // Chip grid: the neighbours, cropped by the frame and by the wafer's edge; the scribe lanes are the dark between.
    const [dx, dy, dw, dh] = CHIP;
    const neigh = [];
    for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) if (i || j) neigh.push([dx + i * (dw + ST), dy + j * (dh + ST), dw, dh]);
    for (const n of neigh) s += `<rect x="${n[0]}" y="${n[1]}" width="${n[2]}" height="${n[3]}" fill="${C.wafer}" fill-opacity="0.8"/>`;
    s += `<rect x="${dx}" y="${dy}" width="${dw}" height="${dh}" fill="${C.wafer}"/>`;
    // Test structures in the scribe lanes: a few small pads, irregularly spaced, never a row.
    for (const [px, py, pw, ph] of [[18, 52, 6, 4], [140, 52, 9, 5], [318, 120, 5, 8], [318, 262, 4, 6], [36, 214, 5, 9], [212, 352, 10, 4], [92, 352, 5, 5]]) s += `<rect x="${px}" y="${py}" width="${pw}" height="${ph}" fill="${C.copper}" fill-opacity="0.55"/>`;
    // Thin-film interference: stepped flat rings concentric with the wafer.
    const steps = [[C.teal, 0.1], [C.violet, 0.13], [C.gold, 0.08], [C.teal, 0.08], [C.violet, 0.11], [C.gold, 0.07], [C.violet, 0.09]];
    let r0 = 300;
    for (const [col, a] of steps) {
        const r1 = r0 + 30 + rnd() * 26;
        s += `<path d="${disc(r1)}${disc(r0)}" fill="${col}" fill-opacity="${a}" fill-rule="evenodd"/>`;
        r0 = r1 + 14 + rnd() * 18;
    }
    // Edge bead: the wafer's rim is a little lighter, with the edge-exclusion line just inside it.
    s += `<path d="${disc(WR)}${disc(WR - 7)}" fill="${C.silver}" fill-opacity="0.22" fill-rule="evenodd"/>`;
    s += `<path d="${disc(WR - 13)}" fill="none" stroke="${C.silver}" stroke-opacity="0.35" stroke-width="0.8" stroke-dasharray="7 3 2 3"/>`;
    // Irregular cell blocks on the chip, hatched (one path of fine diagonals each), away from the mark.
    let hatch = '';
    const blocks = [[56, 70, 54, 38], [262, 68, 42, 52], [56, 300, 64, 42], [236, 318, 68, 24], [286, 170, 20, 70], [54, 150, 16, 90]];
    for (const [bx, by, bw, bh] of blocks) {
        s += `<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="${C.waferHi}" fill-opacity="0.55"/>`;
        for (let t = -bh; t < bw; t += 3.2) {
            const x0 = bx + Math.max(0, t), y0 = by + Math.max(0, -t);
            const L = Math.min(bw - Math.max(0, t), bh - Math.max(0, -t));
            hatch += `M${f(x0)} ${f(y0)}l${f(L)} ${f(L)}`;
        }
    }
    s += `<path d="${hatch}" stroke="${C.silver}" stroke-width="0.5" stroke-opacity="0.22"/>`;
    // Grain on the chip: one path of fine specks, sparser over the mark.
    let grain = '';
    for (let i = 0; i < 600; i++) {
        const gx = dx + rnd() * dw, gy = dy + rnd() * dh;
        if (inMark(gx, gy) && rnd() < 0.6) continue;
        grain += `M${f(gx)} ${f(gy)}h0.9v0.9h-0.9Z`;
    }
    s += `<path d="${grain}" fill="${C.silver}" fill-opacity="0.3"/>`;
    // Neighbours' routing, dim.
    for (const n of neigh) {
        const cx = Math.max(n[0], -4), cy = Math.max(n[1], -4);
        const cw = Math.min(n[0] + n[2], 364) - cx, ch = Math.min(n[1] + n[3], 454) - cy;
        if (cw > 4 && ch > 4) s += drawRouting(route([cx, cy, cw, ch], Math.ceil((cw * ch) / 1100), false), 0.38);
    }
    s += `</g>`;
    // The band of the mark, toned, then level 0 outlines it: traces following its edges (clip + stroke).
    s += `<defs><clipPath id="m">${markPath('')}</clipPath></defs>`;
    s += markPath(` fill="${C.waferHi}"`);
    s += `<g clip-path="url(#m)">${markPath(` fill="none" stroke="${C.copper}" stroke-width="17"`)}${markPath(` fill="none" stroke="${C.waferHi}" stroke-width="12.4"`)}${markPath(` fill="none" stroke="${C.silver}" stroke-opacity="0.6" stroke-width="30"`)}${markPath(` fill="none" stroke="${C.waferHi}" stroke-width="27.4"`)}</g>`;
    s += markPath(` fill="none" stroke="${C.copper}" stroke-width="2.4"`);
    // Level-0 routing on the chip, organic, reaching the band.
    s += drawRouting(route([dx, dy, dw, dh], 220, true), 0.8);
    // Bond pads, a few, of different sizes, in the corners only.
    for (const [px, py, pw] of [[56, 116, 11], [56, 131, 8], [294, 134, 10], [70, 334, 9], [288, 334, 10]]) s += `<rect x="${px}" y="${py}" width="${pw}" height="${pw}" fill="${C.silver}" fill-opacity="0.8" stroke="${C.copper}" stroke-width="1"/>`;
    // The lower band settles a little darker, so the page's words have calm ground there; its detail stays visible.
    s += `<defs><linearGradient id="q" x1="0" y1="340" x2="0" y2="450" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${C.deep}" stop-opacity="0"/><stop offset="1" stop-color="${C.deep}" stop-opacity="0.42"/></linearGradient></defs><rect x="0" y="340" width="360" height="110" fill="url(#q)"/>`;
    svg('wafer', [0, 0, 360, 450], s);
}

/* ---- amber safelight, from the top right ---- */
{
    const s = `<defs><radialGradient id="g" cx="360" cy="0" r="300" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${C.amber}" stop-opacity="0.24"/><stop offset="0.35" stop-color="${C.amber}" stop-opacity="0.12"/><stop offset="0.7" stop-color="${C.amber}" stop-opacity="0.04"/><stop offset="1" stop-color="${C.amber}" stop-opacity="0"/></radialGradient></defs><rect x="120" y="0" width="240" height="260" fill="url(#g)"/>`;
    svg('glow', [120, 0, 240, 260], s);
}

/* ---- the three levels. Final look, top down: a copper outline, one gold stepped band inside it, thin copper
   routing lanes over a brand-blue fill. Layer order is l3 (blue, under), l1 (gold band), l2 (copper lanes): each
   lies over the blue, but l1 and l2 arrive first. l1 and l2 leave the bar's free part to l3, which draws the
   whole final look on its own, so the bar is completed in blue. ---- */
const LB = [67, 79, 226, 252];
const clipWithout = (id, cutX) => `<clipPath id="${id}"><path clip-rule="evenodd" d="M${LB[0]} ${LB[1]}h${LB[2]}v${LB[3]}h${-LB[2]}ZM${barCut(cutX).map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z"/></clipPath>`;
const CUT = MX + 168 * MS;
/** The gold band: from 1.3 to 3.2 inside the edge, and the copper outline on the edge: a thin inlay, so the blue leads. */
const goldBand = () => markPath(` fill="none" stroke="${C.gold}" stroke-width="6.4"`) + markPath(` fill="none" stroke="${C.copper}" stroke-width="2.6"`);
/** Copper lanes a set distance inside the edge: an SVG mask of two strokes (wide white, narrower black) on a copper rect. */
/** Mask values: pale for on, the deep violet for off (luminance under 1%: it hides the lane, and adds no colour to the count). */
const LANES = [[18.5, 0.8], [11.5, 1]]; // widest first: each lane's dark stroke must not erase the one outside it
const laneMask = id => `<mask id="${id}" maskUnits="userSpaceOnUse" x="${LB[0]}" y="${LB[1]}" width="${LB[2]}" height="${LB[3]}"><g clip-path="url(#m)">${LANES.map(([d, w]) => markPath(` fill="none" stroke="${C.pale}" stroke-width="${2 * d + w}"`) + markPath(` fill="none" stroke="${C.deep}" stroke-width="${2 * d - w}"`)).join('')}</g></mask>`;
const lanes = id => `<rect x="${LB[0]}" y="${LB[1]}" width="${LB[2]}" height="${LB[3]}" fill="${C.copper}" mask="url(#${id})"/>`;
/** Vias where the lanes turn: small gold rings at a few of the hexagon's corners (mark units, on the band's middle). */
const VIAS = [[113.2, 26], [26, 76.6], [26, 177], [113.2, 227.6], [200, 76.6]].map(([u, v]) => [MX + u * MS, MY + v * MS]);
const vias = () => VIAS.map(([x, y]) => `<circle cx="${f(x)}" cy="${f(y)}" r="2.6" fill="${C.blue}" stroke="${C.gold}" stroke-width="1.2"/>`).join('');
{
    // Level 1, gold: the stepped band inside the outline, not yet along the bar's free part.
    const s = `<defs><clipPath id="m">${markPath('')}</clipPath>${clipWithout('c', CUT)}</defs><g clip-path="url(#c)"><g clip-path="url(#m)">${goldBand()}</g></g>`;
    svg('l1', LB, s);
}
{
    // Level 2, copper: the routing lanes inside the band, and their vias; not yet along the bar's free part.
    const s = `<defs><clipPath id="m">${markPath('')}</clipPath>${clipWithout('c', CUT)}${laneMask('k')}</defs><g clip-path="url(#c)">${lanes('k')}${vias()}</g>`;
    svg('l2', LB, s);
}
{
    // Level 3, brand blue: the fill of the whole mark, and on it the final band, lanes and vias, the bar's free part included.
    const s = `<defs><clipPath id="m">${markPath('')}</clipPath>${laneMask('k')}</defs><g clip-path="url(#m)"><rect x="${LB[0]}" y="${LB[1]}" width="${LB[2]}" height="${LB[3]}" fill="${C.blue}"/>${goldBand()}</g>${lanes('k')}${vias()}`;
    svg('l3', LB, s);
}

/* ---- the sheen: a slanted band of stepped flat tones that passes once over the chip ---- */
const SH = [0, 40, 120, 380];
{
    // Each band fades out towards its two ends (a gradient of alpha stops, one per tone).
    const grad = (id, col, a) => `<linearGradient id="${id}" x1="0" y1="40" x2="0" y2="420" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${col}" stop-opacity="0"/><stop offset="0.3" stop-color="${col}" stop-opacity="${a}"/><stop offset="0.75" stop-color="${col}" stop-opacity="${a}"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient>`;
    const band = (x0, w, id) => `<path d="M${x0} 420L${x0 + 70} 40l${w} 0L${x0 + w} 420Z" fill="url(#${id})"/>`;
    svg('sheen', SH, `<defs>${grad('a', C.gold, 0.16)}${grad('b', C.pale, 0.24)}${grad('c', C.pale, 0.38)}${grad('d', C.teal, 0.16)}</defs>` + band(10, 40, 'a') + band(24, 18, 'b') + band(30, 6, 'c') + band(50, 10, 'd'));
}

/* ---- the mask sheets: faintly tinted glass, carrying only their own level's pattern, in register with the mark ---- */
const MB = [LB[0] - 10, LB[1] - 10, LB[2] + 20, LB[3] + 20];
function mask(name, tint, pattern, defs = '') {
    const [x, y, w, h] = MB;
    let s = `<defs><clipPath id="m">${markPath('')}</clipPath>${defs}</defs>`;
    s += `<rect x="${x + 0.5}" y="${y + 0.5}" width="${w - 1}" height="${h - 1}" rx="3" fill="${tint}" fill-opacity="0.12" stroke="${tint}" stroke-width="1" stroke-opacity="0.55"/>`;
    s += pattern;
    // A glint along the glass edge.
    s += `<path d="M${x + 2} ${y + 50}L${x + 2} ${y + 2}L${x + 70} ${y + 2}" fill="none" stroke="${C.pale}" stroke-width="1" stroke-opacity="0.5"/>`;
    svg(name, MB, s);
}
mask('mask1', C.gold, `<g clip-path="url(#c)" opacity="0.75"><g clip-path="url(#m)">${goldBand()}</g></g>`, clipWithout('c', CUT));
mask('mask2', C.copper, `<g clip-path="url(#c)" opacity="0.8">${lanes('k')}</g>`, clipWithout('c', CUT) + laneMask('k'));
mask('mask3', C.blue, markPath(` fill="${C.blue}" fill-opacity="0.45"`));

console.log('wafer art written');
