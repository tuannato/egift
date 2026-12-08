// Generator for the "echan" wrapper art: a foil pack on a lit stand, and the card inside it: eChan, the eCash community's
// mascot, in one of twelve pictures with the name of the mood under it.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas).
// Run: node scripts/art/echan.gen.mjs [the folder of eChan's pictures]
// The pictures themselves (photo-*.webp) are made again only when their folder is given. They are not this project's
// work: see README.md.
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeSvg } from '../svg-allow.mjs';
import { toWebp } from '../to-webp.mjs';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'echan');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* A dozen colours at most. Every other tone is one of them laid over another. */
const C = { ink: '#0E1538', night: '#161B4E', violet: '#3A1C6B', ice: '#7EF0FF', blue: '#3E8BFF', lilac: '#B9A2FF', pink: '#FF8FD8', white: '#FFFFFF', skin: '#FFE3D6', gold: '#FFD166', coral: '#FF6B6B' };

const n1 = n => String(Math.round(n * 10) / 10);
const path = (d, f, a = 1, x = '') => `<path d="${d}" fill="${f}"${a < 1 ? ` fill-opacity="${a}"` : ''}${x}/>`;
const rect = (x, y, w, h, f, r = 0, a = 1) => `<rect x="${n1(x)}" y="${n1(y)}" width="${n1(w)}" height="${n1(h)}"${r ? ` rx="${r}"` : ''} fill="${f}"${a < 1 ? ` fill-opacity="${a}"` : ''}/>`;
const circ = (x, y, r, f, a = 1) => `<circle cx="${n1(x)}" cy="${n1(y)}" r="${n1(r)}" fill="${f}"${a < 1 ? ` fill-opacity="${a}"` : ''}/>`;
const oval = (x, y, rx, ry, f, a = 1) => `<ellipse cx="${n1(x)}" cy="${n1(y)}" rx="${n1(rx)}" ry="${n1(ry)}" fill="${f}"${a < 1 ? ` fill-opacity="${a}"` : ''}/>`;
const line = (d, c, w, a = 1) => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${a < 1 ? ` stroke-opacity="${a}"` : ''}/>`;
const star = (x, y, r) => `M${n1(x)} ${n1(y - r)}Q${n1(x)} ${n1(y)} ${n1(x + r)} ${n1(y)}Q${n1(x)} ${n1(y)} ${n1(x)} ${n1(y + r)}Q${n1(x)} ${n1(y)} ${n1(x - r)} ${n1(y)}Q${n1(x)} ${n1(y)} ${n1(x)} ${n1(y - r)}Z`;
const stop = (o, c, a = 1) => `<stop offset="${o}" stop-color="${c}"${a < 1 ? ` stop-opacity="${a}"` : ''}/>`;
const lin = (id, x1, y1, x2, y2, stops) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${stops}</linearGradient>`;
const rad = (id, cx, cy, r, stops) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${cx}" cy="${cy}" r="${r}">${stops}</radialGradient>`;
/** The foil: what the pack and the card's frame are made of. */
const FOIL = stop(0, C.ice) + stop(0.26, C.blue) + stop(0.5, C.lilac) + stop(0.74, C.pink) + stop(1, C.ice);

let total = 0;
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    const out = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
    if (out.problems.length > 0) throw new Error(`${name}: ${out.problems.join(' ')}`);
    total += out.svg.length;
    writeFileSync(join(OUT, `${name}.svg`), out.svg);
}

/* ---- letters, drawn with one line, 20 high ---- */
const P_ = 'M0 20V0H5.8A5.9 5.9 0 0 1 5.8 11.8H0';
const N_ = 'M0 12.5A5.5 5.9 0 0 1 11 12.5V20';
const LETTERS = {
    A: [15, 'M0 20L7.5 0L15 20M3 13.2H12'], B: [12, 'M0 0V20H6A5.3 5.3 0 0 0 6 9.4H0M0 0H5.5A4.7 4.7 0 0 1 5.5 9.4'], C: [13.5, 'M13.5 4.6A7.5 10 0 1 0 13.5 15.4'],
    D: [13.5, 'M0 0V20H4A9.5 10 0 0 0 4 0Z'], E: [10, 'M10 0H0V20H10M0 9.8H8.6'], G: [14.6, 'M13.4 4.2A7.5 10 0 1 0 14.6 11.4H8.6'], H: [12, 'M0 0V20M12 0V20M0 9.8H12'],
    I: [0, 'M0 0V20'], L: [9, 'M0 0V20H9'], N: [13, 'M0 20V0L13 20V0'], O: [15, 'M7.5 0A7.5 10 0 0 1 7.5 20A7.5 10 0 0 1 7.5 0Z'], P: [11.7, P_], R: [12, P_ + 'M6 11.8L12 20'],
    S: [12, 'M11.4 4C10.6 1.4 8.6 0 6 0C2.8 0 .6 1.8 .6 4.8C.6 11.4 12 8 12 14.8C12 18 9.6 20 6.2 20C3 20 .8 18.4 0 15.6'], T: [12.5, 'M0 0H12.5M6.2 0V20'], U: [12, 'M0 0V14A6 6 0 0 0 12 14V0'],
    V: [14, 'M0 0L7 20L14 0'], Y: [13, 'M0 0L6.5 10.5L13 0M6.5 10.5V20'],
    a: [11, 'M11 7V20M11 13.4A5.5 6.6 0 1 0 11 13.6'], e: [12, 'M0 13.3H12A6 6.7 0 1 0 10.4 18'], h: [11, 'M0 0V20' + N_], n: [11, 'M0 7V20' + N_],
};
/** A word, its middle at x 0 and its top at y 0; and how wide it is. */
function word(text, gap) {
    const wide = [...text].reduce((s, l) => s + LETTERS[l][0] + gap, -gap);
    let x = -wide / 2;
    const d = [...text].map(l => {
        const [w, p] = LETTERS[l], at = x;
        x += w + gap;
        return { at, p };
    });
    return { wide, draw: (c, sw) => d.map(({ at, p }) => `<g transform="translate(${n1(at)} 0)">${line(p, c, sw)}</g>`).join('') };
}

/* ---- the badge on the pack: eChan's head, a black bob and the visor that glows; its middle at 0, 0, its radius 54 ---- */
const badge = () => {
    const hair = path('M0-43C-28-44-41-24-41 0C-41 12-43 19-48 25C-40 29-28 30-19 26L19 26C28 30 40 29 48 25C43 19 41 12 41 0C41-24 28-44 0-43Z', C.ink);
    const fringe = path('M-29 4C-28-6-25-12-19-15C-21-11-21.500-7-20.500-3C-14-7-10-12-8-18C-6.500-12-3-7.500 1-5C1-9.500 .5-13-.5-16.500C7-14 15-9 20-2C20.500-7 20-12 18.500-15.500C25-11 28-5 29 4C34-10 29-32 0-32C-29-32-34-10-29 4Z', C.ink);
    const visor = path('M-28-2H28L26.800 9Q25 13.500 17 13.500L8.500 13.500Q4 13.500 0 9Q-4 13.500-8.500 13.500L-17 13.500Q-25 13.500-26.800 9Z', C.ice) + path('M-28-2H28L27.600 2H-27.600Z', C.white, 0.75);
    const eye = x => oval(x, 5.6, 3.3, 4.5, C.ink) + circ(x + 1.1, 3.9, 1.3, C.white);
    const s = path('M-36 60Q-34 40-14 35L0 40L14 35Q34 40 36 60Z', C.white) + path('M-15 32L-14 43Q0 49 14 43L15 32Z', C.lilac) + line('M-14 43Q0 49 14 43', C.blue, 2.6)
        + hair + path('M-8 22H8V35Q0 41-8 35Z', C.skin) + path('M-8 26Q0 36 8 26V30Q0 39-8 30Z', C.pink, 0.4) + path('M-26-12Q-28 10-18 21Q-8 31 0 32Q8 31 18 21Q28 10 26-12Q0-26-26-12Z', C.skin)
        + fringe + line('M-27-25Q-15-37 5-36', C.blue, 3.2) + visor + rect(-34, -4.5, 8, 16, C.blue, 3) + rect(26, -4.5, 8, 16, C.blue, 3) + line('M-30-1V7M30-1V7', C.ice, 2)
        + eye(-12) + eye(12) + oval(-18, 18.5, 4, 2.3, C.pink, 0.7) + oval(18, 18.5, 4, 2.3, C.pink, 0.7) + line('M-5.500 22Q0 27.500 5.500 22', C.ink, 2.2);
    return `<defs>${lin('k', -40, -40, 40, 40, stop(0, C.ice) + stop(0.5, C.lilac) + stop(1, C.pink))}<clipPath id="q"><circle cx="0" cy="0" r="46"/></clipPath></defs>${circ(0, 0, 54, C.white)}${circ(0, 0, 50, 'url(#k)')}<g clip-path="url(#q)">${circ(0, 0, 46, C.white)}${circ(0, 0, 46, C.ice, 0.4)}${s}</g>`;
};

/* ---- the room: night, a few far stars, and the stand ---- */
{
    let s = `<defs>${lin('w', 0, 0, 0, 450, stop(0, C.night) + stop(0.72, C.violet) + stop(1, C.ink))}${rad('h', 180, 200, 250, stop(0, C.blue, 0.4) + stop(1, C.blue, 0))}${lin('r', 60, 0, 300, 0, stop(0, C.blue) + stop(0.5, C.ice) + stop(1, C.pink))}${lin('p', 0, 396, 0, 456, stop(0, C.violet) + stop(1, C.ink))}</defs>`;
    s += rect(-6, -6, 372, 462, 'url(#w)') + rect(-6, -6, 372, 462, 'url(#h)');
    const far = [[28, 60, 5], [332, 44, 6], [52, 190, 3.5], [322, 212, 4.5], [30, 310, 5], [338, 330, 3.5], [96, 30, 3], [264, 78, 3], [300, 130, 2.6], [64, 118, 2.6]];
    s += path(far.map(f => star(...f)).join(''), C.lilac, 0.55);
    // The stand: a round step, its rim lit.
    s += oval(180, 404, 150, 30, C.ink, 0.6) + path('M54 396V424Q54 452 180 452T306 424V396Z', 'url(#p)') + oval(180, 396, 126, 24, C.night) + oval(180, 396, 126, 24, C.lilac, 0.22);
    s += `<ellipse cx="180" cy="396" rx="126" ry="24" fill="none" stroke="url(#r)" stroke-width="3"/><ellipse cx="180" cy="396" rx="104" ry="18" fill="none" stroke="${C.ice}" stroke-width="1.2" stroke-opacity="0.5"/>`;
    s += line('M62 418Q84 444 180 444T298 418', C.ice, 1.6, 0.5);
    svg('room', [-6, -6, 372, 462], s);
}
/* ---- the light out of the pack ---- */
svg('glow', [-100, -100, 200, 200], `<defs>${rad('g', 0, 0, 100, stop(0, C.white, 0.95) + stop(0.35, C.ice, 0.6) + stop(1, C.ice, 0))}</defs>${circ(0, 0, 100, 'url(#g)')}`);

/* ---- the pack: the torn-off strip and the body, one picture cut along a line of teeth ---- */
const L = 84, R = 276, TOP = 54, CUT = 92, END = 390;
const teeth = (x0, x1, y, n, up) => Array.from({ length: 2 * n + 1 }, (_, i) => `L${n1(x0 + ((x1 - x0) * i) / (2 * n))} ${n1(y + (i % 2 ? up : 0))}`).join('');
const packFoil = `<defs>${lin('f', L, TOP, R, END, FOIL)}${lin('e', L, 0, R, 0, stop(0, C.ink, 0.4) + stop(0.1, C.ink, 0) + stop(0.9, C.ink, 0) + stop(1, C.ink, 0.4))}</defs>`;
const crimp = (y, n) => line(Array.from({ length: n }, (_, i) => `M${L + 5} ${y + i * 4.5}H${R - 5}`).join(''), C.white, 1.3, 0.55);
{
    const body = `M${L} ${CUT}${teeth(L, R, CUT, 16, 5)}L${R} ${END}${teeth(R, L, END, 16, 5)}Z`;
    let s = packFoil + path(body, 'url(#f)');
    // Creases and the shine of the foil.
    s += path(`M${L + 10} 116L${L + 66} 116L${L + 22} 366L${L + 10} 366Z`, C.white, 0.2) + path('M196 112L212 112L176 370L160 370Z', C.white, 0.16) + path('M246 112L252 112L228 370L222 370Z', C.white, 0.22);
    s += crimp(370, 4) + path(body, 'url(#e)');
    s += `<g transform="translate(180 214) scale(1.18)">${badge()}</g>`;
    // The name under the badge, on a ribbon.
    s += rect(118, 296, 124, 42, C.ink, 21) + `<g transform="translate(180 306.500)">${word('eChan', 7).draw(C.white, 4)}</g>`;
    s += path(star(116, 136, 11) + star(246, 152, 8) + star(250, 276, 6) + star(106, 286, 5), C.white, 0.95);
    svg('pack', [80, 84, 200, 314], s);
    const top = `M${L} ${TOP}${teeth(L, R, TOP, 16, -5)}L${R} ${CUT}${teeth(R, L, CUT, 16, 5)}Z`;
    svg('strip', [80, 48, 200, 52], packFoil + path(top, 'url(#f)') + crimp(62, 4) + path(top, 'url(#e)'));
}

/* ---- the card, both sides. Short: on a phone the panel covers all that is lower ---- */
const X = 78, Y = 72, W = 204, H = 238, MID = Y + H / 2;
{
    const defs = `<defs>${lin('f', X, Y, X + W, Y + H, FOIL)}</defs>`;
    const edge = rect(X, Y, W, H, 'url(#f)', 18) + `<rect x="${X + 1}" y="${Y + 1}" width="${W - 2}" height="${H - 2}" rx="17" fill="none" stroke="${C.white}" stroke-width="2" stroke-opacity="0.8"/>`;
    const diamonds = [68, 51, 34].map((r, i) => line(`M180 ${MID - r * 1.15}L${180 + r} ${MID}L180 ${MID + r * 1.15}L${180 - r} ${MID}Z`, [C.blue, C.lilac, C.ice][i], 3, 0.9)).join('');
    const corner = (x, y) => path(star(x, y, 10), C.ice);
    svg('back', [X, Y, W, H], defs + edge + rect(X + 9, Y + 9, W - 18, H - 18, C.night, 11) + rect(X + 9, Y + 9, W - 18, H - 18, C.violet, 11, 0.5) + diamonds + path(star(180, MID, 22), C.white) + corner(X + 28, Y + 28) + corner(X + W - 28, Y + 28) + corner(X + 28, Y + H - 28) + corner(X + W - 28, Y + H - 28));
    svg('card', [X, Y, W, H], defs + edge + rect(X + 8, Y + 8, W - 16, H - 16, C.ink, 12));
    // Over the picture: its frame, and the shine of a glossy card.
    svg('gloss', [X, Y, W, H], `<defs>${lin('s', X, Y, X + 150, Y + 200, stop(0, C.white, 0.2) + stop(0.5, C.ice, 0.03) + stop(1, C.pink, 0.12))}</defs><rect x="${X + 12}" y="${Y + 12}" width="${W - 24}" height="${W - 24}" rx="3" fill="none" stroke="${C.ice}" stroke-width="2" stroke-opacity="0.7"/>` + path(`M${X + 12} ${Y + 12}H${X + 92}L${X + 38} ${Y + 192}H${X + 12}Z`, 'url(#s)') + path(`M${X + 108} ${Y + 12}H${X + 124}L${X + 70} ${Y + 192}H${X + 54}Z`, C.white, 0.07));
}
/* ---- the mood's name, under the picture ---- */
for (const mood of ['celebrate', 'happy', 'shy', 'studying', 'observing', 'neutral', 'alert']) {
    const w = word(mood.toUpperCase(), 5.4), k = 0.86, side = (w.wide * k) / 2 + 15;
    svg(`mood-${mood}`, [90, 266, 180, 34], `<g transform="translate(180 274.500) scale(${k})">${w.draw(C.white, 3.4)}</g>` + path(star(180 - side, 283, 6) + star(180 + side, 283, 6), C.ice));
}

/* ---- each mood's own firework: what opens behind the card (rays-*), and the three kinds of bit that fly (bit-*) ---- */
const at = (r, a) => `${n1(r * Math.cos(a))} ${n1(r * Math.sin(a))}`;
const wedges = (n, half, r, off = 0) => Array.from({ length: n }, (_, i) => `M0 0L${at(r, off + (i * 2 * Math.PI) / n - half)}L${at(r, off + (i * 2 * Math.PI) / n + half)}Z`).join('');
const spiky = (n, r1, r2, off = 0) => `M${Array.from({ length: 2 * n }, (_, i) => at(i % 2 ? r2 : r1, off + (i * Math.PI) / n)).join('L')}Z`;
const heart = (x, y, k) => `M${n1(x)} ${n1(y + 9 * k)}C${n1(x - 15 * k)} ${n1(y - 1 * k)} ${n1(x - 11 * k)} ${n1(y - 13 * k)} ${n1(x)} ${n1(y - 5 * k)}C${n1(x + 11 * k)} ${n1(y - 13 * k)} ${n1(x + 15 * k)} ${n1(y - 1 * k)} ${n1(x)} ${n1(y + 9 * k)}Z`;
const ring = (r, c, w, a = 1, dash = '') => `<circle cx="0" cy="0" r="${r}" fill="none" stroke="${c}" stroke-width="${w}"${a < 1 ? ` stroke-opacity="${a}"` : ''}${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
const round = (n, r, f) => Array.from({ length: n }, (_, i) => f(r * Math.cos((i * 2 * Math.PI) / n), r * Math.sin((i * 2 * Math.PI) / n), i)).join('');
/** A ray's colour, fading towards its end. */
const fade = (id, c, a = 0.55) => rad(id, 0, 0, 220, stop(0, c, a) + stop(0.6, c, a * 0.6) + stop(1, c, 0));
const RAYS = {
    // Bands of every colour.
    celebrate: () => `<defs>${fade('y', C.gold, 0.7)}${fade('z', C.pink, 0.6)}${fade('x', C.ice, 0.6)}</defs>` + ['y', 'z', 'x'].map((id, i) => path(wedges(5, 0.13, 220, (i * 2 * Math.PI) / 15), `url(#${id})`)).join('') + round(30, 178, (x, y, i) => circ(x, y, 4, [C.gold, C.pink, C.ice][i % 3], 0.9)),
    // A sun.
    happy: () => `<defs>${fade('y', C.gold, 0.75)}</defs>` + path(wedges(16, 0.1, 220), 'url(#y)') + round(16, 172, (x, y, i) => (i % 2 ? circ(x, y, 7, C.gold, 0.9) : path(star(x, y, 13), C.white, 0.9))),
    // Hearts within hearts.
    shy: () => [17.5, 14.6, 11.8].map((k, i) => line(heart(0, 14, k), [C.pink, C.white, C.pink][i], [7, 3, 5][i], [0.8, 0.55, 0.65][i])).join('') + path(round(9, 196, (x, y) => heart(x, y, 0.9)), C.pink, 0.85),
    // What is known, and what goes round it.
    studying: () => `<defs>${fade('y', C.ice, 0.35)}</defs>` + path(wedges(6, 0.3, 220), 'url(#y)') + ring(170, C.ice, 2.5, 0.8) + ring(192, C.lilac, 8, 0.55, '3 9') + ring(150, C.blue, 2, 0.8, '14 8') + round(6, 170, (x, y) => circ(x, y, 9, C.night) + circ(x, y, 6, C.ice)) + round(6, 210, (x, y) => path(`M${n1(x)} ${n1(y - 8)}l7 4v8l-7 4l-7 -4v-8z`, C.gold, 0.85)),
    // A radar.
    observing: () => `<defs>${fade('y', C.ice, 0.75)}</defs>` + path(`M0 0L${at(212, -0.2)}A212 212 0 0 0 ${at(212, -1.2)}Z`, 'url(#y)') + path(`M0 0L${at(212, Math.PI - 0.2)}A212 212 0 0 0 ${at(212, Math.PI - 1.2)}Z`, 'url(#y)') + [150, 180, 208].map((r, i) => ring(r, C.ice, [2, 3, 2][i], [0.6, 0.85, 0.5][i])).join('') + line('M-218 0H-138M138 0H218M0 -218V-138M0 138V218', C.ice, 3, 0.8) + ring(194, C.white, 7, 0.4, '2 14'),
    // Still water.
    neutral: () => `<defs>${fade('y', C.lilac, 0.6)}</defs>` + circ(0, 0, 220, 'url(#y)') + [142, 162, 184, 208].map((r, i) => ring(r, [C.white, C.lilac][i % 2], 2.5, 0.7 - i * 0.13)).join(''),
    // A start.
    alert: () => `<defs>${fade('y', C.gold, 0.5)}</defs>` + path(wedges(20, 0.05, 220, 0.08), 'url(#y)') + path(spiky(20, 206, 158), C.coral, 0.9) + path(spiky(20, 188, 146, 0.05), C.gold, 0.95) + path(spiky(20, 172, 136), C.white, 0.9),
};
const flower = (x, y, r) => Array.from({ length: 6 }, (_, i) => circ(x + r * 0.62 * Math.cos(i * Math.PI / 3), y + r * 0.62 * Math.sin(i * Math.PI / 3), r * 0.38, C.white)).join('') + circ(x, y, r * 0.36, C.gold);
const star5 = (x, y, r) => `M${Array.from({ length: 10 }, (_, i) => `${n1(x + (i % 2 ? r * 0.46 : r) * Math.sin((i * Math.PI) / 5))} ${n1(y - (i % 2 ? r * 0.46 : r) * Math.cos((i * Math.PI) / 5))}`).join('L')}Z`;
const BITS = {
    celebrate: [line('M4 22Q0 16 6 14T8 6T16 2', C.gold, 3.4), rect(3, 4, 7, 11, C.pink, 1.5) + rect(13, 10, 8, 8, C.ice, 1.5), rect(2, 6, 9, 6, C.gold, 1.5) + rect(14, 12, 6, 9, C.white, 1.5)],
    happy: [path(star5(12, 12, 11), C.gold), flower(12, 12, 11), flower(8, 9, 7) + path(star5(18, 18, 5), C.gold)],
    shy: [path(heart(12, 13, 0.85), C.pink), path(heart(8, 9, 0.5), C.white) + path(heart(17, 17, 0.45), C.lilac), path(heart(12, 13, 0.85), C.pink) + path('M6.500 9Q7 7 9 7', C.white, 0.9)],
    studying: [circ(12, 9.5, 7.5, C.gold) + path('M8 15h8l-1 3h-6z', C.gold) + rect(9, 18.5, 6, 3.6, C.white, 1.4) + line('M9.500 10l2.500 2l2.500 -2v4', C.coral, 1.3), path('M1 6Q7 3 12 6V20Q7 17 1 20Z', C.white) + path('M23 6Q17 3 12 6V20Q17 17 23 20Z', C.ice) + line('M4 9.500q3 -1 5 0M4 13q3 -1 5 0M15 9.500q2 -1 5 0M15 13q2 -1 5 0', C.blue, 1.3), `<path d="M12 2l8.500 5v10l-8.500 5l-8.500 -5v-10z" fill="none" stroke="${C.ice}" stroke-width="2.4" stroke-linejoin="round"/>` + circ(12, 12, 3, C.white)],
    observing: [`<circle cx="12" cy="12" r="9.500" fill="none" stroke="${C.ice}" stroke-width="2.400"/>` + circ(12, 12, 3.6, C.ice), line('M3 8V3H8M16 3H21V8M21 16V21H16M8 21H3V16M12 9V15M9 12H15', C.white, 2.2), `<circle cx="9.500" cy="9.500" r="6.500" fill="none" stroke="${C.lilac}" stroke-width="2.600"/>` + line('M14.500 14.500L21 21', C.lilac, 3.4)],
    neutral: [path('M12 2Q22 10 12 22Q2 10 12 2Z', C.lilac), circ(8, 8, 4, C.white, 0.9) + circ(17, 16, 2.6, C.ice, 0.9), path('M12 3Q21 8 17 18Q14 22 12 20Q10 22 7 18Q3 8 12 3Z', C.pink, 0.9)],
    alert: [path('M14 1L4 14H11L9 23L20 9H13Z', C.gold), path('M9 1H15L13.800 15H10.200Z', C.coral) + circ(12, 20, 3, C.coral), line('M3 16L8 8L13 16L18 8L22 14', C.white, 2.6)],
};
for (const mood of Object.keys(RAYS)) {
    svg(`rays-${mood}`, [-220, -220, 440, 440], RAYS[mood]());
    BITS[mood].forEach((b, i) => svg(`bit-${mood}-${'abc'[i]}`, [0, 0, 24, 24], b));
}
/* Nothing: a bit that a mood has no use for. */
svg('bit-none', [0, 0, 24, 24], '');
svg('foil-a', [0, 0, 12, 9], path('M1 1L11 0L10 8L0 9Z', C.lilac));
svg('foil-b', [0, 0, 10, 10], path('M0 2L9 0L10 8L2 10Z', C.blue));

/* ---- eChan ---- */
const PICTURES = ['celebrate_2', 'happy', 'shy_3', 'celebrate_3', 'happy_2', 'studying', 'shy_2', 'observing', 'neutral_2', 'celebrate', 'alert_2', 'studying_2'];
/** A WebP without the colour profile Chrome writes into it (the page's own colours are the same ones). */
function bare(file) {
    const b = readFileSync(file), parts = [];
    for (let at = 12; at + 8 <= b.length; at += 8 + b.readUInt32LE(at + 4) + (b.readUInt32LE(at + 4) % 2)) parts.push(b.subarray(at, at + 8 + b.readUInt32LE(at + 4) + (b.readUInt32LE(at + 4) % 2)));
    const kept = parts.filter(p => p.toString('latin1', 0, 4) !== 'ICCP');
    for (const p of kept) if (p.toString('latin1', 0, 4) === 'VP8X') p[8] &= ~0x20;
    const body = Buffer.concat([Buffer.from('WEBP'), ...kept]), head = Buffer.from('RIFF\0\0\0\0', 'latin1');
    head.writeUInt32LE(body.length, 4);
    writeFileSync(file, Buffer.concat([head, body]));
}
if (process.argv[2]) {
    // 180x180 of the canvas; a little lighter than they are, for the bright room about them.
    for (const p of PICTURES) {
        const out = join(OUT, `photo-${p.replace('_', '-')}.webp`);
        toWebp(join(process.argv[2], `echan_${p}.webp`), out, 368, 368, 0.5, null, { gamma: 0.78, gain: 1.16 });
        bare(out);
    }
}
console.log(`echan: ${(total / 1024).toFixed(0)} kB of SVG`);
