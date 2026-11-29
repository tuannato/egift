// Generator for the "wish" wrapper art: one candle on a slice of birthday cake, close up, in a party room
// at night. Flat chiaroscuro: the flame lights the cake and the plate; round them, in deep shadow, a
// garland of notched paper flags across the top, two glasses, a wrapped box and confetti on the table.
// The room is drawn in its lit colours; its dark is one veil over everything behind the cake (a gradient
// of the plum-black, clear round the flame, deep at the edges) and one shade over the plate and the
// slice, both faded away when the lights come on. Then tassels and corkscrew streamers drop in from the
// ceiling, big pieces of confetti fall and land, and small foil pieces on the cloth glint.
// No outline art, no filter, no blend mode. The only gradients are alpha fades: light, the dark, smoke.
// Every colour is in the palette `C`.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas).
// Run: node scripts/art/wish.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'wish');
if (!OUT.endsWith('wrappers/wish')) throw new Error('out dir must be public/wrappers/wish');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: the plum-black, two plums, the mauve wall and the lilac cloth, the flame, two creams, the
   sponge, the one soft accent (a rose) and its shade. */
const C = {
    ink: '#0E0B12',
    night: '#2A1E33',
    plum: '#4A3352',
    mauve: '#7A5878',
    lilac: '#C7A3C4',
    flame: '#FFB347',
    cream: '#FFF1D6',
    creamLo: '#E8CFA6',
    sponge: '#C98B5A',
    rose: '#E7899A',
    roseLo: '#A8506A',
};

const f = n => String(Math.round(n * 100) / 100);
const pt = ([x, y]) => `${f(x)} ${f(y)}`;
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(pt).join('L')}Z" fill="${fill}"${extra}/>`;
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}"${extra}/>`;
const circle = (cx, cy, r, fill, extra = '') => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"${extra}/>`;
const ellipse = (cx, cy, rx, ry, fill, extra = '') => `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}"${extra}/>`;
const stop = (o, c, a) => `<stop offset="${f(o)}" stop-color="${c}" stop-opacity="${f(a)}"/>`;
const op = a => ` opacity="${f(a)}"`;
/** A four-pointed glint, `k` from centre to tip. */
const glint = (x, y, k, fill, extra = '') => poly([[x, y - k], [x + k * 0.18, y - k * 0.18], [x + k, y], [x + k * 0.18, y + k * 0.18], [x, y + k], [x - k * 0.18, y + k * 0.18], [x - k, y], [x - k * 0.18, y - k * 0.18]], fill, extra);
/** Points of a shape given in its own frame, turned by `deg` and placed at `at`. */
const place = (pts, [ox, oy], deg) => {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return pts.map(([x, y]) => [ox + x * c - y * s, oy + x * s + y * c]);
};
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
/** Where the table's far edge meets the wall. */
const TABLE = 284;
/** The candle: its middle, the top of its wick, how wide. The flame stands on the wick; the light comes from the flame's heart. */
const CX = 180, WICK = 218, CW = 11;
const LIGHT = [CX, 202];
/** The plate: centre and radii of its top. */
const PL = { cx: 178, cy: 338, rx: 156, ry: 40 };
/** The slice: its tip at the front left, the front-right corner of the cut, the back of the slice, and its height.
    Its outline spans 79..277 across (the plate 22..334) and its foot 314..354 deep (the plate 298..378): centred. */
const SL = { tip: [79, 342], front: [243, 354], back: [277, 314], h: 72 };
const up = ([x, y], k) => [x, y - SL.h * k];
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
/** A paper streamer hanging from `y0`, twisting: a wavy ribbon whose turns show its other side. */
const ribbon = (x0, y0, len, amp, k, a, b, wmax = 3.4, grow = 0.4) => {
    let o = '';
    const N = Math.max(26, Math.round(k * 8));
    const P = i => {
        const t = i / N;
        return [x0 + Math.sin(t * Math.PI * k) * amp * (grow + t * (1 - grow) * 2.5), y0 + t * len];
    };
    for (let i = 0; i < N; i += 1) {
        const [x1, y1] = P(i), [x2, y2] = P(i + 1);
        const w1 = wmax * Math.abs(Math.cos((i / N) * Math.PI * k)) + 0.6, w2 = wmax * Math.abs(Math.cos(((i + 1) / N) * Math.PI * k)) + 0.6;
        const side = Math.floor(((i + 0.5) / N) * k + 0.5) % 2 === 0;
        o += poly([[x1 - w1, y1], [x1 + w1, y1], [x2 + w2, y2 + 0.4], [x2 - w2, y2 + 0.4]], side ? a : b);
    }
    return o;
};

/* ---- room: the mauve wall with a plum dado, the lilac cloth on the table, and the party things in it, all in
   their lit colours (the veil darkens them while the candle burns) ---- */
{
    const rnd = seeded(7);
    let s = rect(-6, -6, 372, 462, C.mauve);
    // Long paper streamers hanging down the corners of the wall.
    s += ribbon(16, -6, 236, 9, 3.2, C.rose, C.roseLo) + ribbon(344, -6, 214, 8, 2.8, C.flame, C.sponge) + ribbon(40, -6, 150, 6, 2.2, C.cream, C.creamLo);
    // The dado: the lower wall in plum, with a pale rail on top.
    s += rect(-6, 214, 372, TABLE - 214, C.plum) + rect(-6, 212, 372, 3, C.lilac, op(0.8));
    // The cloth on the table: one flat lilac, its far edge a thin dark line.
    s += rect(-6, TABLE, 372, 456 - TABLE, C.lilac) + rect(-6, TABLE, 372, 2.5, C.night, op(0.5));
    // Two glasses on the left, the near one taller: a flute, its wine, a pale edge on the side of the flame.
    const flute = (x, foot, h, w) => {
        const rim = foot - h, bowlLo = rim + h * 0.58;
        let o = ellipse(x, foot, w * 0.62, w * 0.16, C.cream, op(0.55));
        o += rect(x - 0.9, bowlLo, 1.8, foot - bowlLo, C.cream, op(0.75));
        const bowl = [[x - w / 2, rim], [x + w / 2, rim], [x + w * 0.38, bowlLo - h * 0.12], [x, bowlLo + 2], [x - w * 0.38, bowlLo - h * 0.12]];
        o += poly(bowl, C.cream, op(0.22));
        const wine = rim + h * 0.16;
        o += poly([[x - w * 0.47, wine], [x + w * 0.47, wine], [x + w * 0.38, bowlLo - h * 0.12], [x, bowlLo + 2], [x - w * 0.38, bowlLo - h * 0.12]], C.flame, op(0.85));
        o += rect(x - w * 0.47, wine, w * 0.94, 1.6, C.cream, op(0.7));
        // The pale edge: one sliver down the side that faces the candle.
        o += poly([[x + w / 2, rim], [x + w / 2 - 2.4, rim], [x + w * 0.34, bowlLo - h * 0.12], [x + w * 0.38, bowlLo - h * 0.12]], C.cream);
        // Three bubbles rising, not in line.
        o += circle(x - w * 0.1, wine + h * 0.14, 1.1, C.cream) + circle(x + w * 0.06, wine + h * 0.27, 0.9, C.cream) + circle(x - w * 0.02, wine + h * 0.4, 0.8, C.cream);
        return o;
    };
    s += flute(60, TABLE + 14, 94, 22) + flute(28, TABLE + 26, 112, 26);
    // A wrapped box on the right: rose with its shaded side, a cream ribbon both ways, a bow of two loops and two tails.
    {
        const x = 280, y = 226, w = 62, h = 72, d = 14;
        s += ellipse(x + w / 2 + 6, y + h + 2, w * 0.62, 6, C.ink, op(0.35));
        s += poly([[x + w, y + 6], [x + w + d, y], [x + w + d, y + h - 6], [x + w, y + h]], C.roseLo);
        s += rect(x, y + 6, w, h - 6, C.rose);
        s += poly([[x - 3, y], [x + w + 3, y], [x + w + d + 2, y - 7], [x + d - 1, y - 7]], C.rose) + rect(x - 3, y, w + 6, 9, C.rose) + rect(x - 3, y + 7, w + 6, 2, C.roseLo);
        s += poly([[x + w + 3, y], [x + w + d + 2, y - 7], [x + w + d + 2, y + 1], [x + w + 3, y + 9]], C.roseLo);
        s += rect(x + 24, y - 1, 8, h + 1, C.cream) + rect(x, y + 34, w, 7, C.creamLo) + poly([[x + w, y + 34], [x + w + d, y + 29], [x + w + d, y + 36], [x + w, y + 41]], C.sponge);
        s += poly([[x + 27, y - 8], [x + 35, y - 3], [x + 35, y + 2], [x + 27, y]], C.cream);
        // The bow: two loops leaning out, two tails.
        const bx = x + 28, by = y - 7;
        s += `<path d="M${bx} ${by}C${bx - 10} ${by - 22} ${bx - 30} ${by - 14} ${bx - 22} ${by - 2}Z" fill="${C.cream}"/>`;
        s += `<path d="M${bx} ${by}C${bx + 12} ${by - 24} ${bx + 32} ${by - 12} ${bx + 22} ${by - 1}Z" fill="${C.creamLo}"/>`;
        s += poly([[bx - 2, by], [bx - 14, by + 18], [bx - 9, by + 16], [bx - 6, by + 20], [bx + 1, by + 2]], C.creamLo);
        s += poly([[bx + 1, by], [bx + 16, by + 14], [bx + 11, by + 15], [bx + 12, by + 19], [bx - 1, by + 2]], C.cream);
        s += ellipse(bx, by, 4.5, 3.6, C.cream);
    }
    // The plate's shadow on the cloth.
    s += ellipse(PL.cx + 6, PL.cy + 12, PL.rx + 6, PL.ry + 4, C.ink, op(0.3));
    // Confetti on the cloth: small strips, dots and curls, thrown, never in rows; fewer near the plate.
    const cols = [C.rose, C.flame, C.roseLo, C.cream, C.sponge, C.flame];
    let n = 0;
    for (let i = 0; i < 400 && n < 46; i += 1) {
        const x = rnd() * 360, y = TABLE + 8 + rnd() * (450 - TABLE - 8);
        const inPlate = ((x - PL.cx) / (PL.rx + 10)) ** 2 + ((y - PL.cy - 4) / (PL.ry + 12)) ** 2 < 1;
        const nearBox = x > 268 && y < 306;
        const nearFlutes = x < 80 && y < TABLE + 30;
        if (inPlate || nearBox || nearFlutes) continue;
        const c = cols[n % cols.length], kind = n % 3, a = rnd() * 180, k = 0.8 + (y - TABLE) / 260;
        if (kind === 0) s += poly(place([[-4, -1.6], [4, -1.6], [4, 1.6], [-4, 1.6]].map(([u, v]) => [u * k, v * k]), [x, y], a), c);
        else if (kind === 1) s += ellipse(x, y, 2.4 * k, 1.5 * k, c);
        else s += `<path d="M${f(x - 5 * k)} ${f(y)}Q${f(x - 2.5 * k)} ${f(y - 4 * k)} ${f(x)} ${f(y)}T${f(x + 5 * k)} ${f(y)}" stroke="${c}" stroke-width="${f(1.6 * k)}" fill="none" stroke-linecap="round"/>`;
        n += 1;
    }
    // A curl of ribbon lying in the front, left of the middle.
    s += `<path d="M96 432C110 404 150 420 132 436C118 450 104 424 130 414C150 406 176 420 196 412" stroke="${C.rose}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`;
    s += `<path d="M262 444C276 424 306 432 296 446" stroke="${C.flame}" stroke-width="2.6" fill="none" stroke-linecap="round"/>`;
    svg('room', [-6, -6, 372, 462], s);
}

/* ---- garland: a string in two swags from the corners to the middle, notched paper flags along it, a paper rosette where
   the swags meet. It sways as one piece. ---- */
{
    const swags = [
        [[-6, 12], [87, 104], [180, 20]],
        [[180, 20], [273, 104], [366, 12]],
    ];
    const q = ([a, b, c], t) => [(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * b[0] + t * t * c[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * b[1] + t * t * c[1]];
    const dq = ([a, b, c], t) => [2 * (1 - t) * (b[0] - a[0]) + 2 * t * (c[0] - b[0]), 2 * (1 - t) * (b[1] - a[1]) + 2 * t * (c[1] - b[1])];
    let s = '';
    for (const sw of swags) s += `<path d="M${pt(sw[0])}Q${pt(sw[1])} ${pt(sw[2])}" stroke="${C.creamLo}" stroke-width="1.6" fill="none"/>`;
    const tones = [C.rose, C.cream, C.flame, C.roseLo, C.creamLo, C.flame, C.rose, C.cream, C.roseLo, C.flame];
    const ts = [0.1, 0.27, 0.44, 0.61, 0.78];
    let k = 0;
    for (const sw of swags) {
        for (const t of ts) {
            const tt = sw === swags[0] ? t : 1 - t - 0.03;
            const [x, y] = q(sw, tt), [dx, dy] = dq(sw, tt);
            const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
            const w = 26, L = 34 - (k % 3) * 2;
            // Hung square to the string, a notch cut in its foot; a little fold of paper over the string.
            const flag = [[-w / 2, 0], [w / 2, 0], [w / 2 - 1, L], [0, L - 10], [-w / 2 + 1, L]];
            s += poly(place(flag, [x, y], deg), tones[k % tones.length]);
            k += 1;
        }
    }
    // The rosette: a scalloped paper disc, a smaller disc on it, two ribbon tails below.
    const R = [180, 22];
    s += poly([[R[0] - 3, R[1] + 6], [R[0] - 12, R[1] + 46], [R[0] - 6, R[1] + 41], [R[0] - 4, R[1] + 49], [R[0] + 2, R[1] + 8]], C.roseLo);
    s += poly([[R[0] + 1, R[1] + 6], [R[0] + 13, R[1] + 38], [R[0] + 7, R[1] + 35], [R[0] + 7, R[1] + 42], [R[0] - 2, R[1] + 8]], C.rose);
    let d = '';
    const lobes = 14;
    for (let i = 0; i < lobes; i += 1) {
        const a0 = (i / lobes) * Math.PI * 2, a1 = ((i + 1) / lobes) * Math.PI * 2;
        const p0 = [R[0] + Math.cos(a0) * 17, R[1] + Math.sin(a0) * 17], p1 = [R[0] + Math.cos(a1) * 17, R[1] + Math.sin(a1) * 17];
        d += `${i === 0 ? `M${pt(p0)}` : ''}A3.9 3.9 0 0 1 ${pt(p1)}`;
    }
    s += `<path d="${d}Z" fill="${C.flame}"/>` + circle(R[0], R[1], 10, C.cream) + circle(R[0], R[1], 4, C.rose);
    svg('garland', [-6, -6, 372, 92], s);
}

/* ---- veil: the dark of the room. Clear round the flame, deep at the edges. ---- */
{
    const s = `<defs><radialGradient id="v" gradientUnits="userSpaceOnUse" cx="${LIGHT[0]}" cy="${LIGHT[1] + 60}" r="340">${stop(0, C.ink, 0)}${stop(0.14, C.ink, 0.06)}${stop(0.34, C.ink, 0.5)}${stop(0.56, C.ink, 0.78)}${stop(1, C.ink, 0.88)}</radialGradient></defs>` + rect(-6, -6, 372, 462, 'url(#v)');
    svg('veil', [-6, -6, 372, 462], s);
}

/* ---- cake: the plate, the slice, the candle in it. Lit from the flame above: the top of the slice is the lightest. ---- */
{
    let s = '';
    // The plate: its edge seen below the rim, the rim, the well.
    s += ellipse(PL.cx, PL.cy + 6, PL.rx - 2, PL.ry, C.creamLo);
    s += ellipse(PL.cx, PL.cy, PL.rx, PL.ry, C.cream);
    s += ellipse(PL.cx + 2, PL.cy + 2, PL.rx - 30, PL.ry - 10, C.creamLo);
    // The slice's shadow on the plate, to the right, away from the flame.
    s += poly([[SL.tip[0] + 6, SL.tip[1] + 2], [SL.front[0] + 18, SL.front[1] + 4], [SL.back[0] + 26, SL.back[1] + 6], [SL.back[0] - 10, SL.back[1] - 2]], C.sponge, op(0.35));
    // Crumbs.
    s += ellipse(60, 346, 2.4, 1.5, C.sponge) + ellipse(52, 340, 1.5, 1, C.sponge) + ellipse(250, 356, 2, 1.3, C.sponge) + ellipse(118, 360, 1.6, 1, C.sponge);
    const { tip, front, back, h } = SL;
    // The rind: the frosted outside of the cake, turned away from the flame; one hard-edged shade on it.
    s += poly([front, back, up(back, 1), up(front, 1)], C.rose);
    s += poly([lerp(front, back, 0.45), back, up(back, 1), up(lerp(front, back, 0.45), 1)], C.roseLo, op(0.55));
    // The cut: layers of sponge, cream and jam, a band of frosting on top, the frosting running down in drips.
    const band = (k0, k1, fill) => poly([up(tip, k0), up(front, k0), up(front, k1), up(tip, k1)], fill);
    s += band(0, 0.3, C.sponge) + band(0.3, 0.4, C.cream) + band(0.4, 0.47, C.roseLo) + band(0.47, 0.8, C.sponge) + band(0.8, 1, C.rose);
    // A few holes in the sponge.
    const rnd = seeded(5);
    for (let i = 0; i < 14; i += 1) {
        const t = 0.06 + rnd() * 0.88, kk = rnd() < 0.5 ? 0.05 + rnd() * 0.2 : 0.52 + rnd() * 0.22;
        const [x, y] = up(lerp(tip, front, t), kk);
        s += ellipse(x, y, 1.6 + rnd(), 0.9 + rnd() * 0.5, C.creamLo, op(0.7));
    }
    // Drips of the rose frosting down the cut, of different lengths.
    for (const [t, len, w] of [[0.12, 0.1, 7], [0.3, 0.2, 9], [0.52, 0.08, 6], [0.7, 0.16, 8], [0.88, 0.11, 7]]) {
        const [x, y] = up(lerp(tip, front, t), 0.8);
        s += `<path d="M${f(x - w / 2)} ${f(y - 1)}L${f(x - w / 2)} ${f(y + h * len)}A${f(w / 2)} ${f(w / 2)} 0 0 0 ${f(x + w / 2)} ${f(y + h * len)}L${f(x + w / 2)} ${f(y - 1)}Z" fill="${C.rose}"/>`;
    }
    // The top: cream, lit; a few sprinkles; a raspberry at the back.
    const top = [up(tip, 1), up(front, 1), up(back, 1)];
    s += poly(top, C.cream);
    s += poly([up(tip, 1), up(front, 1), lerp(up(front, 1), up(back, 1), 0.08), lerp(up(tip, 1), up(back, 1), 0.04)], C.creamLo, op(0.6));
    const sp = seeded(31), spc = [C.rose, C.flame, C.roseLo, C.sponge];
    for (let i = 0, n = 0; i < 80 && n < 13; i += 1) {
        const a = sp(), b = sp() * (1 - a);
        const p = [top[0][0] + (top[1][0] - top[0][0]) * a + (top[2][0] - top[0][0]) * b, top[0][1] + (top[1][1] - top[0][1]) * a + (top[2][1] - top[0][1]) * b];
        if (Math.abs(p[0] - CX) < 14 || a + b > 0.9 || a + b < 0.12) continue;
        s += poly(place([[-2.6, -0.9], [2.6, -0.9], [2.6, 0.9], [-2.6, 0.9]], p, sp() * 180), spc[n % spc.length]);
        n += 1;
    }
    {
        const [bx, by] = lerp(up(back, 1), up(front, 1), 0.22);
        s += circle(bx + 2, by - 6, 8.5, C.rose) + `<path d="M${f(bx + 2)} ${f(by - 14.5)}A8.5 8.5 0 0 1 ${f(bx + 2)} ${f(by + 2.5)}A5.5 8.5 0 0 0 ${f(bx + 2)} ${f(by - 14.5)}Z" fill="${C.roseLo}"/>`;
        s += circle(bx - 1, by - 10, 1.3, C.cream, op(0.8));
    }
    // The candle: cream, a rose stripe winding round it, a little melted wax at its foot, the wick.
    const foot = 274, topY = WICK + 3;
    s += `<defs><clipPath id="c"><rect x="${CX - CW / 2}" y="${topY}" width="${CW}" height="${foot - topY}"/></clipPath></defs>`;
    let stripes = '';
    for (let y = topY - 10; y < foot + 10; y += 12) stripes += poly([[CX - CW / 2 - 1, y + 7], [CX + CW / 2 + 1, y], [CX + CW / 2 + 1, y + 4.5], [CX - CW / 2 - 1, y + 11.5]], C.rose);
    s += rect(CX - CW / 2, topY, CW, foot - topY, C.cream) + `<g clip-path="url(#c)">${stripes}${rect(CX + CW / 2 - 3, topY, 3, foot - topY, C.ink, op(0.12))}</g>`;
    s += ellipse(CX, foot, 9, 2.6, C.cream);
    s += ellipse(CX, topY, CW / 2, 1.6, C.creamLo);
    s += `<path d="M${CX} ${topY}L${CX + 0.6} ${WICK - 5}" stroke="${C.ink}" stroke-width="1.6" stroke-linecap="round"/>`;
    svg('cake', [18, 200, 320, 186], s);
}

/* ---- shade: the dark on the plate and the slice away from the flame, in their own outlines (so that it never
   darkens the room twice) ---- */
{
    let s = `<defs><radialGradient id="d" gradientUnits="userSpaceOnUse" cx="${CX}" cy="${LIGHT[1] + 60}" r="190">${stop(0, C.ink, 0)}${stop(0.5, C.ink, 0)}${stop(0.78, C.ink, 0.14)}${stop(1, C.ink, 0.34)}</radialGradient></defs>`;
    s += ellipse(PL.cx, PL.cy + 6, PL.rx - 2, PL.ry, 'url(#d)') + ellipse(PL.cx, PL.cy, PL.rx, PL.ry, 'url(#d)');
    s += poly([SL.tip, SL.front, SL.back, up(SL.back, 1), up(SL.tip, 1)], 'url(#d)');
    svg('shade', [18, 200, 320, 186], s);
}

/* ---- glow: the warm light of the flame on the air, the cake and the plate ---- */
{
    const R = 150;
    svg('glow', [LIGHT[0] - R, LIGHT[1] - R + 20, 2 * R, 2 * R], `<defs><radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${LIGHT[0]}" cy="${LIGHT[1] + 20}" r="${R}">${stop(0, C.flame, 0.55)}${stop(0.3, C.flame, 0.3)}${stop(0.62, C.flame, 0.1)}${stop(1, C.flame, 0)}</radialGradient></defs>${circle(LIGHT[0], LIGHT[1] + 20, R, 'url(#g)')}`);
}

/* ---- flame: a drop of light on the wick, its bright heart, the small glow round it ---- */
{
    const drop = (h, w, b) => `M${f(CX)} ${f(b - h)}C${f(CX + w * 0.22)} ${f(b - h * 0.62)} ${f(CX + w / 2)} ${f(b - h * 0.46)} ${f(CX + w / 2)} ${f(b - w / 2)}A${f(w / 2)} ${f(w / 2)} 0 0 1 ${f(CX - w / 2)} ${f(b - w / 2)}C${f(CX - w / 2)} ${f(b - h * 0.46)} ${f(CX - w * 0.22)} ${f(b - h * 0.62)} ${f(CX)} ${f(b - h)}Z`;
    let s = `<defs><radialGradient id="f">${stop(0, C.flame, 0.6)}${stop(0.5, C.flame, 0.2)}${stop(1, C.flame, 0)}</radialGradient></defs>`;
    s += circle(CX, LIGHT[1], 26, 'url(#f)');
    s += `<path d="${drop(42, 17, WICK + 2)}" fill="${C.flame}"/><path d="${drop(24, 9, WICK + 1)}" fill="${C.cream}"/>`;
    svg('flame', [CX - 26, LIGHT[1] - 26, 52, 52], s);
}

/* ---- smoke: a thin curl rising from the wick, and a fainter second strand ---- */
{
    const strand = (amp, turns, w0, ph, len) => {
        const N = 30, L = [], Rr = [];
        for (let i = 0; i <= N; i += 1) {
            const t = i / N, y = WICK - 2 - t * len, x = CX + Math.sin(t * Math.PI * turns + ph) * amp * t + t * 6;
            const w = w0 * (1 - t * 0.6);
            L.push([x - w, y]);
            Rr.push([x + w, y]);
        }
        return poly([...L, ...Rr.reverse()], 'url(#s)');
    };
    const top = WICK - 120;
    let s = `<defs><linearGradient id="s" gradientUnits="userSpaceOnUse" x1="0" y1="${WICK}" x2="0" y2="${top}">${stop(0, C.cream, 0.8)}${stop(0.5, C.creamLo, 0.4)}${stop(1, C.creamLo, 0)}</linearGradient></defs>`;
    s += strand(11, 2.4, 2.2, 0, 116) + strand(8, 2, 1.4, 2.2, 96);
    svg('smoke', [CX - 14, top - 2, 36, 120], s);
}

/* ---- tassels: paper tassels on long cords from the ceiling, two to a layer; each is a bell of fringe under a
   knot, with a few cuts in it, never a row of equal strips ---- */
const tassel = (x, cord, fill, shade, len = 36) => {
    const y = cord, cut = seeded(Math.round(x * 7 + cord));
    let o = `<path d="M${f(x)} -6L${f(x)} ${f(y)}" stroke="${C.creamLo}" stroke-width="1.2"/>`;
    o += circle(x, y + 2, 3.4, 'none', ` stroke="${shade}" stroke-width="1.6"`);
    // The bell, its foot a ragged fringe.
    const foot = [];
    for (let i = 0; i <= 8; i += 1) foot.push([x + 9 - (18 * i) / 8, y + 6 + len - (i % 2) * (2 + cut() * 3) - (i === 0 || i === 8 ? 3 : 0)]);
    o += poly([[x - 3, y + 6], [x + 3, y + 6], [x + 6, y + 14], [x + 9, y + 3 + len], ...foot, [x - 9, y + 3 + len], [x - 6, y + 14]], fill);
    for (const dx of [-3.6, 0.6, 4.2]) {
        const l = len * (0.55 + cut() * 0.3);
        o += `<path d="M${f(x + dx * 0.4)} ${f(y + 13)}L${f(x + dx)} ${f(y + 10 + l)}" stroke="${shade}" stroke-width="1"/>`;
    }
    o += rect(x - 4.5, y + 5, 9, 5, shade, ' rx="1.5"');
    return o;
};
svg('tassel-l', [76, -6, 60, 200], tassel(90, 138, C.rose, C.roseLo) + tassel(122, 98, C.cream, C.creamLo, 32));
svg('tassel-r', [234, -6, 62, 214], tassel(248, 116, C.flame, C.sponge, 32) + tassel(280, 156, C.rose, C.roseLo));

/* ---- corkscrew streamers from the ceiling, tight curls ---- */
svg('streamer-l', [138, -6, 26, 156], ribbon(150, -6, 150, 4.4, 7, C.rose, C.roseLo, 3, 1));
svg('streamer-r', [200, -6, 26, 138], ribbon(212, -6, 132, 4.2, 6, C.cream, C.creamLo, 3, 1));

/* ---- big confetti: four larger pieces that fall from above and land; drawn where they land ---- */
const BIG = {
    'big-1': [[50, 404, 40, 24], `<path d="M54 420C60 404 72 404 72 414C72 424 60 422 66 412C70 406 80 406 86 412" stroke="${C.rose}" stroke-width="3.4" fill="none" stroke-linecap="round"/>`],
    'big-2': [[290, 396, 22, 22], poly(place([[-7, -5], [7, -5], [7, 5], [-7, 5]], [301, 407], 28), C.flame)],
    'big-3': [[218, 424, 30, 18], poly(place([[-12, -2.6], [12, -2.6], [12, 2.6], [-12, 2.6]], [233, 433], -18), C.roseLo)],
    'big-4': [[104, 360, 30, 22], `<path d="M108 374Q114 364 118 372T130 370" stroke="${C.flame}" stroke-width="3.2" fill="none" stroke-linecap="round"/>`],
};
for (const [name, [box, inner]] of Object.entries(BIG)) svg(name, box, inner);

/* ---- glints: foil pieces on the cloth that catch the light; two layers, to twinkle out of step ---- */
const foil = (x, y, k) => poly([[x, y - 3 * k], [x + 4 * k, y], [x, y + 3 * k], [x - 4 * k, y]], C.flame) + glint(x + 1.5 * k, y - 1.5 * k, 4.6 * k, C.cream);
svg('glints-a', [30, 384, 300, 50], foil(42, 398, 1) + foil(206, 424, 1.1) + foil(318, 392, 0.9));
svg('glints-b', [12, 388, 290, 52], foil(24, 430, 1) + foil(150, 402, 0.9) + foil(286, 428, 1.1));

/* ---- confetti: three small pieces the stage throws out in a burst and lets fall ---- */
svg('conf-a', [116, 94, 10, 6], rect(117, 95, 8, 4, C.rose));
svg('conf-b', [236, 94, 10, 6], rect(237, 95, 8, 4, C.flame));
svg('conf-c', [174, 146, 12, 8], `<path d="M175.5 150Q178 146 180 150T184.5 150" stroke="${C.cream}" stroke-width="1.8" fill="none" stroke-linecap="round"/>`);

const area = Object.values(BOXES).reduce((a, b) => a + b[2] * b[3], 0) / (360 * 450);
console.log(Object.entries(BOXES).map(([k, b]) => `${k}: [${b.map(f).join(', ')}]`).join('\n'));
console.log('layers', Object.keys(BOXES).length, 'area', area.toFixed(2), 'canvases');
