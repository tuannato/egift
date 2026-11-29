// Generator for the "speakers" wrapper art: one big loudspeaker seen straight on, in the manner of a
// screen-printed concert poster. Flat inks only (an electric blue, near-blacks, a cream and one hot
// pink, each with at most one darker cut), no outline, no filter; the only gradients are the light at
// the centre. Every colour is in the palette `C`.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas), each
// through the art gate's own serialiser, and prints every layer's box.
// Run: node scripts/art/speakers.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeSvg } from '../svg-allow.mjs';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'speakers');
if (!OUT.endsWith('wrappers/speakers')) throw new Error('out dir must be public/wrappers/speakers');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: two blues for the baffle, two near-blacks, a cream and its shade, one hot pink and its shade. */
const C = {
    blue: '#2B4BF2', // the baffle: the poster's loud ink
    blueLo: '#1E35B8', // the halftone printed over it, the recess round the driver
    ink: '#0E0F16', // cabinet edge, flange, cone
    inkHi: '#262A3D', // the lit half of the cone, the corner caps
    cream: '#F3EBDA', // surround, bolts, cable, sound
    creamLo: '#CFC3AB', // the shaded part of the surround
    hot: '#FF3D7F', // the dust cap, the one loud accent
    hotLo: '#C41F5C', // its shade
};

const f = n => String(Math.round(n * 100) / 100);
const rad = d => (d * Math.PI) / 180;
/** A point on a circle; 0 degrees is up, clockwise. */
const at = (cx, cy, r, deg) => [cx + r * Math.sin(rad(deg)), cy - r * Math.cos(rad(deg))];
const circle = (cx, cy, r, fill, extra = '') => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"${extra}/>`;
/** A ring between two radii, as one path (even-odd). */
const ring = (cx, cy, r0, r1, fill, extra = '') =>
    `<path d="M${f(cx - r1)} ${f(cy)}a${f(r1)} ${f(r1)} 0 1 0 ${f(2 * r1)} 0a${f(r1)} ${f(r1)} 0 1 0 ${f(-2 * r1)} 0ZM${f(cx - r0)} ${f(cy)}a${f(r0)} ${f(r0)} 0 1 0 ${f(2 * r0)} 0a${f(r0)} ${f(r0)} 0 1 0 ${f(-2 * r0)} 0Z" fill="${fill}" fill-rule="evenodd"${extra}/>`;
/** A piece of a ring: between two radii, from one angle to another (clockwise). r0 = 0 makes a pie slice. */
const sector = (cx, cy, r0, r1, a0, a1, fill, extra = '') => {
    const big = (((a1 - a0) % 360) + 360) % 360 > 180 ? 1 : 0;
    const [x0, y0] = at(cx, cy, r1, a0);
    const [x1, y1] = at(cx, cy, r1, a1);
    if (r0 <= 0) return `<path d="M${f(cx)} ${f(cy)}L${f(x0)} ${f(y0)}A${f(r1)} ${f(r1)} 0 ${big} 1 ${f(x1)} ${f(y1)}Z" fill="${fill}"${extra}/>`;
    const [x2, y2] = at(cx, cy, r0, a1);
    const [x3, y3] = at(cx, cy, r0, a0);
    return `<path d="M${f(x0)} ${f(y0)}A${f(r1)} ${f(r1)} 0 ${big} 1 ${f(x1)} ${f(y1)}L${f(x2)} ${f(y2)}A${f(r0)} ${f(r0)} 0 ${big} 0 ${f(x3)} ${f(y3)}Z" fill="${fill}"${extra}/>`;
};
/** A thin arc with round ends, as a stroke. */
const arc = (cx, cy, r, a0, a1, col, w, extra = '') => {
    const big = (((a1 - a0) % 360) + 360) % 360 > 180 ? 1 : 0;
    const [x0, y0] = at(cx, cy, r, a0);
    const [x1, y1] = at(cx, cy, r, a1);
    return `<path d="M${f(x0)} ${f(y0)}A${f(r)} ${f(r)} 0 ${big} 1 ${f(x1)} ${f(y1)}" fill="none" stroke="${col}" stroke-width="${f(w)}" stroke-linecap="round"${extra}/>`;
};

const LAYOUT = {};
function svg(name, box, inner, origin) {
    const [x, y, w, h] = box;
    const { svg: clean, problems } = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
    if (clean === undefined) throw new Error(`${name}: ${problems.join('; ')}`);
    writeFileSync(join(OUT, `${name}.svg`), clean);
    const part = v => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
    LAYOUT[name] = origin ? { box, origin: [part((origin[0] - x) / w), part((origin[1] - y) / h)] } : { box };
}
/** A square box centred on the driver, `r` out each way, in whole units. */
const around = r => [CX - Math.ceil(r), CY - Math.ceil(r), 2 * Math.ceil(r), 2 * Math.ceil(r)];

/* ---- geometry (canvas units) ---- */
const CX = 180, CY = 206; // the centre of the driver: the focus
const EDGE = 12; // the cabinet's dark edge round the baffle
const FL = [149, 166]; // the driver's flange
const SU = [124, 149]; // the surround
const CO = [47, 124]; // the cone
const CAP = 45; // the dust cap

/* ---- the cabinet: dark edge, blue baffle with a halftone, corner caps, the driver's flange and bolts, the cable and jack ---- */
{
    let s = `<rect x="-6" y="-6" width="372" height="462" fill="${C.ink}"/>`;
    s += `<rect x="${EDGE}" y="${EDGE}" width="${360 - 2 * EDGE}" height="${450 - 2 * EDGE}" rx="6" fill="${C.blue}"/>`;
    // Halftone: dots in a printed grid (rows offset), larger towards the corners and the bottom, none near
    // the driver. Grouped by size, each group one stroked path of round dots.
    const dots = [];
    const step = 9;
    for (let row = 0, y = EDGE + 6; y < 450 - EDGE - 3; row += 1, y += step * 0.866) {
        for (let x = EDGE + 6 + (row % 2) * step / 2; x < 360 - EDGE - 3; x += step) {
            const d = Math.hypot(x - CX, y - CY);
            if (d < FL[1] + 12) continue;
            // Size grows with distance from the driver's rim.
            const t = Math.min(1, (d - FL[1] - 12) / 120);
            const size = 1.2 + 4.6 * t;
            dots.push([x, y, size]);
        }
    }
    const groups = 7;
    let g = '';
    for (let i = 0; i < groups; i += 1) {
        const a = 1.2 + (4.6 * i) / groups, b = 1.2 + (4.6 * (i + 1)) / groups;
        const list = dots.filter(d => d[2] >= a && (i === groups - 1 ? d[2] <= b + 1e-9 : d[2] < b));
        if (list.length) g += `<path d="${list.map(d => `M${f(d[0])} ${f(d[1])}h.1`).join('')}" stroke-width="${f((a + b) / 2)}"/>`;
    }
    s += `<g fill="none" stroke="${C.blueLo}" stroke-linecap="round">${g}</g>`;
    // Sound printed on the poster: broken arcs round the driver, seen only in the four corners.
    for (const [r, w, list] of [[186, 2.6, [[-38, -22], [24, 40], [140, 156], [204, 220]]], [200, 2.2, [[-46, -30], [30, 50], [128, 146], [212, 232]]], [214, 1.8, [[-40, -33], [36, 44], [136, 150], [214, 222]]]]) {
        for (const [a0, a1] of list) s += arc(CX, CY, r, a0, a1, C.cream, w);
    }
    // The recess the driver sits in: one hard-edged shade, offset down and right.
    s += circle(CX + 5, CY + 6, FL[1] + 4, C.blueLo);
    // Corner caps: rounded metal corners in the dark ink, each with one cream screw.
    const corner = (cx, cy, sx, sy, slot) => {
        const R = 64;
        const p = `M${f(cx)} ${f(cy)}h${f(sx * R)}l${f(-sx * 12)} ${f(sy * 22)}q${f(-sx * 6)} ${f(sy * 10)} ${f(-sx * 16)} ${f(sy * 16)}q${f(-sx * 10)} ${f(sy * 6)} ${f(-sx * 16)} ${f(sy * 16)}l${f(-sx * 22)} ${f(sy * 12)}Z`;
        const sxp = cx + sx * 30, syp = cy + sy * 30;
        const [a0, b0] = at(sxp, syp, 5.4, slot), [a1, b1] = at(sxp, syp, 5.4, slot + 180);
        return `<path d="${p}" fill="${C.inkHi}"/>` + circle(sxp, syp, 7.2, C.cream) + `<path d="M${f(a0)} ${f(b0)}L${f(a1)} ${f(b1)}" stroke="${C.ink}" stroke-width="2.2" stroke-linecap="round"/>`;
    };
    s += corner(-6, -6, 1, 1, 30) + corner(366, -6, -1, 1, 75) + corner(-6, 456, 1, -1, 110) + corner(366, 456, -1, -1, 160);
    // The flange: a dark ring with eight cream bolts.
    s += circle(CX, CY, FL[1], C.ink);
    for (let k = 0; k < 8; k += 1) {
        const [bx, by] = at(CX, CY, 158.5, 22.5 + 45 * k);
        s += circle(bx, by, 4.3, C.cream) + circle(bx, by, 1.6, C.ink);
    }
    // The input jack low on the right, a plug in it seen end on, and its cable lying off to the left edge.
    const JX = 300, JY = 404;
    const CABLE = `M${JX - 4} ${JY + 6}C${JX - 20} ${JY + 40} ${JX - 70} ${JY + 36} ${JX - 112} ${JY + 20}S${JX - 182} ${JY - 10} ${JX - 210} ${JY + 16}S${JX - 226} ${JY + 48} ${JX - 232} ${JY + 60}`;
    s += `<path d="${CABLE}" fill="none" stroke="${C.ink}" stroke-width="11" stroke-linecap="round"/>`;
    s += `<path d="${CABLE}" fill="none" stroke="${C.hot}" stroke-width="6" stroke-linecap="round"/>`;
    s += `<rect x="${JX - 24}" y="${JY - 20}" width="48" height="40" rx="6" fill="${C.ink}"/>`;
    s += circle(JX, JY, 13, C.cream) + circle(JX, JY, 9.5, C.inkHi) + circle(JX, JY, 5.5, C.hot);
    svg('cabinet', [-6, -6, 372, 462], s);
}

/* ---- the cone: surround and cone body, which pump together ---- */
{
    // The surround: a cream roll, its shade on the lower right. It gives a little on each pump.
    svg('surround', around(SU[1]), ring(CX, CY, SU[0] - 2, SU[1], C.cream) + sector(CX, CY, SU[0] - 2, SU[1] - 7, 60, 200, C.creamLo), [CX, CY]);
    // The cone: dark, its one shade the lower right half catching the light (it is hollow). It pumps.
    svg('cone', around(CO[1]), circle(CX, CY, CO[1], C.ink) + sector(CX, CY, CO[0], CO[1], 45, 225, C.inkHi), [CX, CY]);
}

/* ---- the dust cap: the hot dome at the centre, one shade on its lower right ---- */
svg('cap', around(CAP + 1), circle(CX, CY, CAP, C.hotLo) + circle(CX - 4, CY - 4, CAP - 4, C.hot) + ring(CX, CY, CAP - 0.01, CAP + 1, C.ink), [CX, CY]);

/* ---- the light that opens at the centre ---- */
{
    const R = 120;
    const g = `<defs><radialGradient id="g"><stop offset="0" stop-color="${C.cream}" stop-opacity="1"/><stop offset="0.2" stop-color="${C.cream}" stop-opacity="0.96"/><stop offset="0.3" stop-color="${C.cream}" stop-opacity="0.42"/><stop offset="0.48" stop-color="${C.cream}" stop-opacity="0.14"/><stop offset="0.7" stop-color="${C.cream}" stop-opacity="0.04"/><stop offset="0.9" stop-color="${C.cream}" stop-opacity="0"/></radialGradient></defs>`;
    svg('glow', around(R), g + circle(CX, CY, R, 'url(#g)'), [CX, CY]);
}

/* ---- sound: four rings of thin arcs, each a band of two or three broken circles ---- */
{
    const R = 100;
    const band = (seed, col, w) => {
        let s = '';
        // Arcs of uneven length round the circle, in three radii, never a closed row of equal marks.
        const plan = [
            [R, [[8, 74], [92, 150], [168, 252], [270, 338]]],
            [R - 9, [[30, 118], [140, 200], [216, 300], [318, 372]]],
            [R - 17, [[60, 96], [196, 232]]],
        ];
        for (const [r, list] of plan) for (const [a0, a1] of list) s += arc(CX, CY, r, a0 + seed, a1 + seed, col, w);
        return s;
    };
    svg('wave-a', around(R + 3), band(0, C.cream, 2.2), [CX, CY]);
    svg('wave-b', around(R + 3), band(40, C.hot, 2.2), [CX, CY]);
    svg('wave-c', around(R + 3), band(85, C.cream, 2.2), [CX, CY]);
    svg('wave-d', around(R + 3), band(130, C.hot, 2.2), [CX, CY]);
}

/* ---- the ring of sound that stays round the light once open ---- */
{
    const R = 74;
    let s = '';
    for (const [a0, a1] of [[-20, 52], [70, 160], [178, 236], [254, 322]]) s += arc(CX, CY, R, a0, a1, C.cream, 2.4);
    for (const [a0, a1] of [[20, 100], [124, 204], [224, 300], [318, 368]]) s += arc(CX, CY, R + 9, a0, a1, C.hot, 2);
    svg('halo', around(R + 11), s, [CX, CY]);
}

/* ---- paper bits for the one scatter: a pink one and a cream one ---- */
svg('bit-a', [CX - 5, CY - 3, 10, 6], `<rect x="${CX - 5}" y="${CY - 3}" width="10" height="6" fill="${C.hot}"/>`);
svg('bit-b', [CX - 4, CY - 4, 8, 8], `<path d="M${CX - 4} ${CY + 4}L${CX} ${CY - 4}L${CX + 4} ${CY + 4}Z" fill="${C.cream}"/>`);

process.stdout.write(Object.entries(LAYOUT).map(([k, v]) => `${k}: box ${JSON.stringify(v.box)}${v.origin ? ` origin ${JSON.stringify(v.origin)}` : ''}`).join('\n') + '\n');
