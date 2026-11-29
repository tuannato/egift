// Generator for the "egg" wrapper art: a painted Easter egg in the manner of the wax-resist eggs of
// Eastern Europe (pysanka), drawn as a flat folk print: deep red, beeswax yellow, soot black, linen
// white and a little green, two tones per surface at most, no outline effects, no filter.
//
// The egg is drawn twice: once as it stands under its wax (near black, its pattern showing only as
// dark lines), and once in five bands of colour, each shaped to the egg's outline, that fade in from
// the middle outward. Every band line is a latitude seen from a little below the egg's middle: the
// upper ones bow up, the lower ones bow down, the middle one runs straight, so the flat bands wrap
// the egg without any shading.
//
// Motifs: an eight-petal rosette, wheat ears, a running wave (the endless line), triangles, pine
// sprigs. Nothing else: no letters, no emblems.
//
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas),
// each one checked against the allow-list and written in its canonical form.
// Run: node scripts/art/egg.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeSvg } from '../svg-allow.mjs';

const OUT = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'wrappers', 'egg');
if (!OUT.endsWith('wrappers/egg')) throw new Error('out dir must be public/wrappers/egg');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* The palette: soot black and its lifted tone (the pattern under the wax), three reds, beeswax yellow
   and its deeper tone, the flame's pale core, linen in two tones, one green. */
const C = {
    black: '#1B1416',
    ghost: '#48332F',
    red: '#C8321F',
    wall: '#7A1A16',
    wallLo: '#5C120F',
    wax: '#EEB43A',
    waxLo: '#D9822B',
    pale: '#FFF0C2',
    linen: '#F4EBDA',
    linenLo: '#D9CBB0',
    green: '#4C8A3C',
};

const f = n => String(Math.round(n * 100) / 100);
const poly = (pts, fill, extra = '') => `<path d="M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z" fill="${fill}"${extra}/>`;
const line = (pts, stroke, w, extra = '') => `<path d="M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`;
const ellipse = (cx, cy, rx, ry, fill, extra = '') => `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="${fill}"${extra}/>`;
const circle = (cx, cy, r, fill, extra = '') => `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(r)}" fill="${fill}"${extra}/>`;
const rect = (x, y, w, h, fill, extra = '') => `<rect x="${f(x)}" y="${f(y)}" width="${f(w)}" height="${f(h)}" fill="${fill}"${extra}/>`;
const stop = (o, c, a) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`;
const at = (x, y, rot = 0, sx = 1, sy = 1) => {
    const r = (rot * Math.PI) / 180;
    const c = Math.cos(r), s = Math.sin(r);
    return ` transform="matrix(${f(c * sx)} ${f(s * sx)} ${f(-s * sy)} ${f(c * sy)} ${f(x)} ${f(y)})"`;
};

const boxes = {};
function svg(name, box, inner) {
    const [x, y, w, h] = box.map(v => Math.round(v * 100) / 100);
    const text = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`;
    const { svg: clean, problems } = sanitizeSvg(text);
    if (clean === undefined) throw new Error(`${name}: ${problems.join('; ')}`);
    if (clean !== text) throw new Error(`${name}: not in canonical form`);
    writeFileSync(join(OUT, `${name}.svg`), clean);
    boxes[name] = [x, y, w, h];
}

/* A cubic Bezier: its point and its direction at t. */
const bez = (p, t) => {
    const u = 1 - t;
    const pt = [0, 1].map(i => u * u * u * p[0][i] + 3 * u * u * t * p[1][i] + 3 * u * t * t * p[2][i] + t * t * t * p[3][i]);
    const d = [0, 1].map(i => 3 * u * u * (p[1][i] - p[0][i]) + 6 * u * t * (p[2][i] - p[1][i]) + 3 * t * t * (p[3][i] - p[2][i]));
    return { pt, ang: (Math.atan2(d[1], d[0]) * 180) / Math.PI };
};

/** An eight-petal rosette: pointed petals in one colour, a ring of the other in each, a round middle. */
const rosette = (cx, cy, r, petal, inner, mid, dot, k = 1) => {
    let s = '';
    for (let i = 0; i < 8; i += 1) {
        const a = i * 45;
        const p = `M0 0C${f(r * 0.34)} ${f(-r * 0.3)} ${f(r * 0.34)} ${f(-r * 0.72)} 0 ${f(-r)}C${f(-r * 0.34)} ${f(-r * 0.72)} ${f(-r * 0.34)} ${f(-r * 0.3)} 0 0Z`;
        const q = `M0 ${f(-r * 0.3)}C${f(r * 0.14)} ${f(-r * 0.42)} ${f(r * 0.14)} ${f(-r * 0.62)} 0 ${f(-r * 0.76)}C${f(-r * 0.14)} ${f(-r * 0.62)} ${f(-r * 0.14)} ${f(-r * 0.42)} 0 ${f(-r * 0.3)}Z`;
        s += `<g${at(cx, cy, 0, k, 1)}><g${at(0, 0, a)}><path d="${p}" fill="${petal}"/><path d="${q}" fill="${inner}"/></g></g>`;
    }
    return s + ellipse(cx, cy, r * 0.27 * k, r * 0.27, mid) + ellipse(cx, cy, r * 0.11 * k, r * 0.11, dot);
};

/** A pine sprig along +x from its root: a stem and needles in pairs, shortening to the tip. */
const sprig = (x, y, rot, len, col, w = 1.4) => {
    let s = `<path d="M0 0L${f(len)} 0" stroke="${col}" stroke-width="${w}" stroke-linecap="round"/>`;
    const n = 5;
    for (let i = 1; i <= n; i += 1) {
        const px = (len * i) / (n + 1);
        const l = len * 0.32 * (1 - i / (n + 2));
        s += `<path d="M${f(px - l * 0.15)} 0L${f(px + l * 0.55)} ${f(-l)}M${f(px - l * 0.15)} 0L${f(px + l * 0.55)} ${f(l)}" stroke="${col}" stroke-width="${f(w * 0.85)}" stroke-linecap="round" fill="none"/>`;
    }
    return `<g${at(x, y, rot)}>${s}</g>`;
};

/** A wheat ear standing on (0,0), growing up: a stem and pairs of grains leaning out. */
const wheat = (h, grain, stem) => {
    let s = `<path d="M0 0L0 ${f(-h)}" stroke="${stem}" stroke-width="1.3" stroke-linecap="round"/>`;
    for (let i = 0; i < 4; i += 1) {
        const y = -h * (0.42 + i * 0.15);
        const g = 3.2 - i * 0.35;
        s += ellipse(0, 0, g * 0.55, g, grain, at(-g * 0.7, y, -32)) + ellipse(0, 0, g * 0.55, g, grain, at(g * 0.7, y, 32));
    }
    return s + ellipse(0, -h - 2.2, 1.5, 3, grain);
};

/* ============================ the egg ============================ */
/** The egg: its axis, its top and bottom; the widest point lies a little below the middle. */
const EX = 180, ETOP = 124, EBOT = 300, EYC = (ETOP + EBOT) / 2, EW = 64;
const half = y => {
    const u = (y - EYC) / ((EBOT - ETOP) / 2);
    return Math.abs(u) >= 1 ? 0 : EW * Math.sqrt(1 - u * u) * (1 + 0.12 * u);
};
const OUTLINE = (() => {
    const right = [], left = [];
    for (let i = 0; i <= 64; i += 1) {
        const t = (i / 64) * Math.PI;
        const y = EYC - Math.cos(t) * ((EBOT - ETOP) / 2);
        const w = half(y);
        right.push([EX + w, y]);
        left.unshift([EX - w, y]);
    }
    return [...right, ...left];
})();
const eggPath = `M${OUTLINE.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z`;
const eggClip = `<defs><clipPath id="qe"><path d="${eggPath}"/></clipPath></defs>`;

/** The eye is a little below the egg's middle: a latitude above it bows up, one below bows down. */
const EYE = 218;
const bow = y0 => (y0 - EYE) * 0.13;
/** A point on the egg: angle `th` (degrees, 0 = facing us) round the latitude `y0`. */
const M = (th, y0) => {
    const r = (th * Math.PI) / 180;
    return [EX + half(y0) * Math.sin(r), y0 + bow(y0) * Math.cos(r) ** 2];
};
/** A latitude as a line of points from edge to edge (and a little past, for the clip). */
const lat = y0 => {
    const pts = [];
    for (let th = -90; th <= 90; th += 6) pts.push(M(th, y0));
    const w = half(y0) + 12;
    return [[EX - w, y0], ...pts, [EX + w, y0]];
};
/** The region between two latitudes. */
const between = (a, b, fill, extra = '') => poly([...lat(a), ...lat(b).reverse()], fill, extra);

/* The five bands: top cap, upper, middle, lower, bottom cap. */
const L = [ETOP - 4, 162, 196, 234, 264, EBOT + 4];
const BAND = ['band-top', 'band-up', 'band-mid', 'band-lo', 'band-bot'];

/** Each band's pattern, given the colours to draw it in: the full colours, or the dark lines under the wax. */
function pattern(i, ghost) {
    const ink = col => (ghost ? C.ghost : col);
    // Under the wax only lines show: shapes become their outlines.
    const shape = (d, fill) => (ghost ? `<path d="${d}" fill="none" stroke="${C.ghost}" stroke-width="1.3" stroke-linejoin="round"/>` : `<path d="${d}" fill="${fill}"/>`);
    const D = pts => `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L')}Z`;
    let s = '';
    if (i === 0) {
        // Top cap: the eight-petal rosette facing us, pine sprigs to either side of it.
        if (!ghost) s += rosette(EX, 141, 14.5, C.red, C.wax, C.wax, C.linen);
        else s += circle(EX, 141, 14.5, 'none', ` stroke="${C.ghost}" stroke-width="1.3"`) + circle(EX, 141, 4, 'none', ` stroke="${C.ghost}" stroke-width="1.3"`);
        const [lx, ly] = M(-48, 152), [rx, ry] = M(48, 152);
        s += sprig(lx, ly, -128, 22, ink(C.green), 1.6) + sprig(rx, ry, -52, 22, ink(C.green), 1.6);
        // A thin line just above the band below.
        s += line(lat(L[1] - 3.5), ink(C.linen), 1.3);
    } else if (i === 1) {
        // Upper band: a ring of triangles, yellow standing up and red hanging down between them.
        const n = 9, step = 180 / n;
        const ya = L[1] + 2, yb = L[2] - 3;
        for (let k = 0; k <= n; k += 1) {
            const c = -90 + k * step;
            if (c - step / 2 < 90) s += shape(D([M(c - step / 2, yb), M(c + step / 2, yb), M(c, ya)]), C.wax);
        }
        for (let k = 0; k <= n; k += 1) {
            const c = -90 + step / 2 + k * step;
            if (c - step / 2 < 90) s += shape(D([M(c - step / 2 + 1.5, ya), M(c + step / 2 - 1.5, ya), M(c, yb - 6)]), C.red);
        }
        s += line(lat(L[2] - 0.5), ink(C.linen), 1.3);
    } else if (i === 2) {
        // Middle band: red, edged in linen, carrying the endless line, a wave that never ends.
        const top = L[2] + 2.5, bot = L[3] - 2.5;
        if (!ghost) s += between(top, bot, C.red);
        const pts = [];
        for (let th = -96; th <= 96; th += 2) {
            const y0 = (top + bot) / 2 + 7 * Math.sin((th * Math.PI) / 22.5);
            pts.push(M(th, y0));
        }
        s += line(pts, ink(C.wax), ghost ? 1.3 : 3.4);
        // A dot of linen in each loop of the wave.
        for (let th = -78.75; th <= 80; th += 22.5) {
            const [x, y] = M(th, (top + bot) / 2 + 7.5);
            const [x2, y2] = M(th + 11.25, (top + bot) / 2 - 7.5);
            const k = Math.cos((th * Math.PI) / 180);
            s += ellipse(x, y, 2.1 * Math.max(0.3, k), 2.1, ink(C.linen));
            if (th + 11.25 < 85) s += ellipse(x2, y2, 2.1 * Math.max(0.3, Math.cos(((th + 11.25) * Math.PI) / 180)), 2.1, ink(C.linen));
        }
        s += line(lat(L[2] + 0.5), ink(C.linen), 1.3) + line(lat(L[3] - 0.5), ink(C.linen), 1.3);
    } else if (i === 3) {
        // Lower band: wheat ears round the egg, each narrowed as the egg turns away.
        for (let th = -75; th <= 75; th += 25) {
            const [x, y] = M(th, L[4] - 3);
            const k = Math.cos((th * Math.PI) / 180);
            const lean = th === 0 ? 0 : th > 0 ? 6 : -6;
            s += `<g${at(x, y, lean, k, 1)}>${ghost ? `<path d="M0 0L0 -22" stroke="${C.ghost}" stroke-width="1.3"/>` + ellipse(0, -14, 4, 9, 'none', ` stroke="${C.ghost}" stroke-width="1.2"`) : wheat(19, C.wax, C.green)}</g>`;
        }
        s += line(lat(L[3] + 0.5), ink(C.linen), 1.3);
    } else {
        // Bottom cap: a red band with a running line of linen waves on it.
        const top = L[4] + 3, bot = L[4] + 22;
        if (!ghost) s += between(top, bot, C.red);
        else s += line(lat(top), C.ghost, 1.3) + line(lat(bot), C.ghost, 1.3);
        const pts = [];
        for (let th = -96; th <= 96; th += 1.5) {
            const ph = ((th + 96) / 16) % 1;
            const y0 = (top + bot) / 2 + 3.6 - 7.2 * Math.abs(Math.sin(ph * Math.PI));
            pts.push(M(th, y0));
        }
        s += line(pts, ink(C.linen), ghost ? 1.3 : 2);
        s += line(lat(L[4] + 0.5), ink(C.linen), 1.3);
    }
    return s;
}

/** The box of the egg between two heights, tight. */
const eggBox = (y0, y1) => {
    let w = 0;
    for (let y = Math.max(y0, ETOP); y <= Math.min(y1, EBOT); y += 0.5) w = Math.max(w, half(y));
    const x0 = Math.floor(EX - w - 1), x1 = Math.ceil(EX + w + 1);
    return [x0, Math.floor(Math.max(y0, ETOP - 1)), x1 - x0, Math.ceil(Math.min(y1, EBOT + 1)) - Math.floor(Math.max(y0, ETOP - 1))];
};

/* ---- the egg under its wax: soot black, a dim reflection of the candle, the pattern as dark lines ---- */
{
    let s = eggClip + `<defs><radialGradient id="qr">${stop(0, C.pale, 0.2)}${stop(1, C.pale, 0)}</radialGradient></defs>`;
    s += `<path d="${eggPath}" fill="${C.black}"/><g clip-path="url(#qe)">`;
    for (let i = 0; i < 5; i += 1) s += pattern(i, true);
    for (let i = 1; i < 5; i += 1) s += line(lat(L[i]), C.ghost, 1.3);
    s += ellipse(219, 176, 13, 22, 'url(#qr)', ' transform="rotate(-18 219 176)"');
    s += '</g>';
    svg('egg', eggBox(ETOP - 2, EBOT + 2), s);
}

/* ---- the five bands, each the egg's own shape between two latitudes, black ground and its pattern ---- */
for (let i = 0; i < 5; i += 1) {
    const a = L[i], b = L[i + 1];
    const lo = Math.min(...lat(a).map(p => p[1])) - 2, hi = Math.max(...lat(b).map(p => p[1])) + 2;
    let s = eggClip + `<g clip-path="url(#qe)">` + between(a, b, C.black) + pattern(i, false) + '</g>';
    svg(BAND[i], eggBox(lo, hi), s);
}

/* ---- one shade on the egg, away from the candle: a crescent down its left side ---- */
{
    const s = eggClip + `<g clip-path="url(#qe)"><path d="M100 110L262 110L262 310L100 310ZM${f(EX + 13)} ${f(EYC - 95)}A${f(EW + 2)} 95 0 0 0 ${f(EX + 13)} ${f(EYC + 95)}A${f(EW + 2)} 95 0 0 0 ${f(EX + 13)} ${f(EYC - 95)}Z" fill="${C.black}" fill-rule="evenodd" opacity="0.3"/></g>`;
    svg('shade', [EX - EW - 2, ETOP - 1, EW + 4, EBOT - ETOP + 2], s);
}

/* ---- the glint: the candle caught on the bright egg, a warm sliver on its upper right and a round catch ---- */
{
    const y0 = 154, y1 = 196;
    const pts = [];
    for (let y = y0; y <= y1; y += 2) pts.push([EX + half(y) - 5, y]);
    const inner = [];
    for (let y = y1; y >= y0; y -= 2) {
        const t = Math.sin(((y - y0) / (y1 - y0)) * Math.PI);
        inner.push([EX + half(y) - 5 - 8 * t, y]);
    }
    let s = `<defs><radialGradient id="qg">${stop(0, C.pale, 0.7)}${stop(0.45, C.pale, 0.22)}${stop(1, C.pale, 0)}</radialGradient></defs>`;
    s += circle(220, 176, 26, 'url(#qg)');
    s += poly([...pts, ...inner], C.pale);
    s += ellipse(222, 206, 3, 4.2, C.pale);
    svg('glint', [194, 150, 52, 62], s);
}

/* ---- the stand: a small turned cup of red wood ---- */
{
    let s = `<path d="M152 289Q180 296 208 289L199 306L161 306Z" fill="${C.wall}"/>`;
    s += `<path d="M152 289Q180 296 208 289L206.5 292Q180 299 153.5 292Z" fill="${C.wax}"/>`;
    s += `<path d="M199 306L161 306L163 300Q180 303 197 300Z" fill="${C.black}"/>`;
    s += rect(172, 306, 16, 6, C.black) + `<path d="M160 318L163 311L197 311L200 318Z" fill="${C.red}"/>` + rect(160, 316, 40, 2.5, C.wall);
    svg('stand', [150, 286, 60, 33], s);
}

/* ============================ the room ============================ */
/* ---- wall: deep red, a frieze of triangles above the table, and a folk plate propped behind the egg ---- */
const PX = 180, PY = 198, PR = 128;
{
    let s = rect(-6, -6, 372, 316, C.wall);
    // Large quiet rosettes in the wall's own darker red, half hidden.
    s += rosette(20, 54, 36, C.wallLo, C.wall, C.wallLo, C.wall) + rosette(346, 250, 34, C.wallLo, C.wall, C.wallLo, C.wall) + rosette(340, 30, 22, C.wallLo, C.wall, C.wallLo, C.wall);
    // A painted frieze above the table: a dark band of standing triangles.
    s += rect(-6, 278, 372, 28, C.wallLo);
    for (let x = -6; x < 366; x += 18) s += poly([[x, 304], [x + 18, 304], [x + 9, 286]], C.wall);
    // The plate: a red rim with linen dots, a black ring, a plain linen field with a ring of scallops.
    s += circle(PX, PY, PR, C.red) + circle(PX, PY, PR - 14, C.black) + circle(PX, PY, PR - 17, C.linen);
    for (let i = 0; i < 36; i += 1) {
        const a = (i * 10 * Math.PI) / 180;
        s += circle(PX + Math.cos(a) * (PR - 7), PY + Math.sin(a) * (PR - 7), 2.3, C.linen);
    }
    // Scallops round the field, in the linen's lower tone.
    let d = '';
    const n = 30, rr = PR - 30;
    for (let i = 0; i < n; i += 1) {
        const a0 = (i / n) * 2 * Math.PI, a1 = ((i + 1) / n) * 2 * Math.PI;
        const p0 = [PX + Math.cos(a0) * rr, PY + Math.sin(a0) * rr], p1 = [PX + Math.cos(a1) * rr, PY + Math.sin(a1) * rr];
        d += `M${f(p0[0])} ${f(p0[1])}A7 7 0 0 1 ${f(p1[0])} ${f(p1[1])}`;
    }
    s += `<path d="${d}" fill="none" stroke="${C.linenLo}" stroke-width="2"/>`;
    // The plate's one shade: its lower left, turned from the candle.
    s += `<path d="M${f(PX - (PR - 17))} ${PY}A${PR - 17} ${PR - 17} 0 0 0 ${PX} ${PY + PR - 17}A${PR - 6} ${PR - 6} 0 0 1 ${f(PX - (PR - 17))} ${PY}Z" fill="${C.linenLo}"/>`;
    svg('wall', [-6, -6, 372, 316], s);
}

/* ---- a bloom of warm light behind the egg: it opens as the colours come ---- */
{
    const R = 150;
    const s = `<defs><radialGradient id="qb">${stop(0, C.pale, 0.85)}${stop(0.32, C.wax, 0.5)}${stop(0.62, C.wax, 0.2)}${stop(1, C.wax, 0)}</radialGradient></defs>` + circle(EX, 214, R, 'url(#qb)');
    svg('bloom', [EX - R, 214 - R, 2 * R, 2 * R], s);
}

/* ---- the candle's warm air ---- */
const FX = 324, FY = 164;
{
    const R = 62;
    const s = `<defs><radialGradient id="qw">${stop(0, C.pale, 0.6)}${stop(0.35, C.wax, 0.3)}${stop(1, C.wax, 0)}</radialGradient></defs>` + circle(FX, FY - 18, R, 'url(#qw)');
    svg('warm', [FX - R, FY - 18 - R, 2 * R, 2 * R], s);
}

/* ---- table: linen top seen low, the cloth falling in front with a border of the endless line ---- */
{
    let s = rect(-6, 304, 372, 30, C.linen);
    // Shadows where things stand.
    s += ellipse(60, 312, 40, 3.5, C.linenLo) + ellipse(180, 319, 30, 3, C.linenLo) + ellipse(324, 312, 36, 3.5, C.linenLo) + ellipse(66, 342, 44, 4, C.linenLo);
    // The cloth hanging down, in the linen's lower tone, its folds the lighter.
    s += rect(-6, 334, 372, 122, C.linenLo);
    for (const [x, w] of [[22, 10], [70, 7], [104, 9], [262, 8], [300, 11], [346, 7]]) s += poly([[x, 336], [x + w, 336], [x + w * 0.4, 456], [x - w * 0.5, 456]], C.linen, ' opacity="0.55"');
    s += rect(-6, 334, 372, 4, C.linen);
    // The border: a red stripe, the endless line above it with a dot in each loop, a black hem.
    s += rect(-6, 424, 372, 9, C.red) + rect(-6, 440, 372, 3, C.black);
    const pts = [];
    for (let x = -6; x <= 366; x += 2) pts.push([x, 410 + 6 * Math.sin(((x + 6) * Math.PI) / 18)]);
    s += line(pts, C.red, 2.4);
    for (let x = 3; x < 366; x += 36) s += circle(x, 404, 2, C.red) + circle(x + 18, 416, 2, C.red);
    svg('table', [-6, 304, 372, 152], s);
}

/* ---- the runner: folded in half on the table, its end hanging over the edge, worked in red and black ---- */
{
    const X0 = 128, X1 = 232;
    let s = poly([[134, 306], [226, 306], [X1, 334], [X0, 334]], C.linen);
    s += poly([[134, 306], [140, 306], [X0 + 7, 334], [X0, 334]], C.red) + poly([[220, 306], [226, 306], [X1, 334], [X1 - 7, 334]], C.red);
    s += rect(X0, 334, X1 - X0, 122, C.linen);
    // The fold at the table's edge.
    s += rect(X0, 334, X1 - X0, 3, C.linenLo);
    // Side borders: a red stripe and a black zigzag inside it.
    s += rect(X0, 337, 7, 119, C.red) + rect(X1 - 7, 337, 7, 119, C.red);
    const zig = x => {
        const pts = [];
        for (let y = 340, k = 0; y <= 456; y += 6, k += 1) pts.push([x + (k % 2 ? 3 : -3), y]);
        return line(pts, C.black, 1.6);
    };
    s += zig(X0 + 13) + zig(X1 - 13);
    // The worked end: a big rosette, a band of triangles, a black hem line.
    s += rosette(180, 378, 26, C.red, C.black, C.black, C.wax);
    s += rect(X0 + 20, 408, X1 - X0 - 40, 2, C.black);
    // Red triangles hanging from the line above, black ones standing between them.
    const TX0 = X0 + 21, TN = 7, TW = (X1 - X0 - 42) / TN;
    for (let k = 0; k < TN; k += 1) s += poly([[TX0 + k * TW, 412], [TX0 + (k + 1) * TW, 412], [TX0 + (k + 0.5) * TW, 424]], C.red);
    for (let k = 0; k < TN - 1; k += 1) s += poly([[TX0 + (k + 0.5) * TW + 1, 424], [TX0 + (k + 1.5) * TW - 1, 424], [TX0 + (k + 1) * TW, 414]], C.black);
    s += rect(X0 + 20, 426, X1 - X0 - 40, 2, C.black);
    s += rosette(152, 442, 9, C.red, C.linen, C.black, C.linen) + rosette(208, 442, 9, C.red, C.linen, C.black, C.linen);
    svg('runner', [X0, 305, X1 - X0, 151], s);
}

/* ---- the willow: a black jug with a red band, pussy-willow branches rising out of it ---- */
const JX = 60;
{
    // Branches first, so the jug's mouth covers their feet.
    const branches = [
        [[JX - 2, 234], [52, 170], [32, 108], [12, 34]],
        [[JX, 234], [66, 166], [84, 96], [104, 22]],
        [[JX + 2, 234], [92, 160], [126, 92], [176, 46]],
        [[JX - 4, 236], [34, 214], [12, 190], [-8, 178]],
        [[JX + 3, 234], [112, 132], [196, 34], [312, 26]],
        [[JX - 1, 234], [40, 180], [8, 128], [-8, 104]],
    ];
    let stems = '', buds = '';
    branches.forEach((p, bi) => {
        stems += `<path d="M${f(p[0][0])} ${f(p[0][1])}C${p.slice(1).map(q => `${f(q[0])} ${f(q[1])}`).join(' ')}" fill="none" stroke="${C.black}" stroke-width="2.4" stroke-linecap="round"/>`;
        const n = bi === 4 ? 13 : 7;
        for (let k = 1; k <= n; k += 1) {
            const t = 0.18 + (k / (n + 0.6)) * 0.82;
            const { pt, ang } = bez(p, t);
            const side = (k + bi) % 2 ? 1 : -1;
            const a = ang + side * 34;
            const r = (ang * Math.PI) / 180;
            const off = 3;
            const x = pt[0] + Math.cos(r + side * Math.PI / 2) * off, y = pt[1] + Math.sin(r + side * Math.PI / 2) * off;
            const s = 1 - t * 0.35;
            buds += `<g${at(x, y, a, s, s)}>` + ellipse(7, 0, 7, 4.2, C.linen) + `<path d="M1 0.6A7 4.2 0 0 0 14 0.6Z" fill="${C.linenLo}"/>` + ellipse(0.5, 0, 2.2, 3, C.wallLo) + '</g>';
        }
    });
    let s = stems + buds;
    // The jug: a round body, a neck, a flared lip; a red band with the endless line in yellow.
    s += `<path d="M${JX - 14} 232L${JX + 14} 232L${JX + 11} 248Q${JX + 36} 258 ${JX + 36} 280Q${JX + 34} 306 ${JX + 18} 312L${JX - 18} 312Q${JX - 34} 306 ${JX - 36} 280Q${JX - 36} 258 ${JX - 11} 248Z" fill="${C.black}"/>`;
    s += rect(JX - 16, 228, 32, 5, C.black, ' rx="2"');
    s += `<path d="M${JX - 35.5} 268Q${JX} 274 ${JX + 35.5} 268L${JX + 36} 286Q${JX} 292 ${JX - 36} 286Z" fill="${C.red}"/>`;
    const w = [];
    for (let x = JX - 34; x <= JX + 34; x += 1.5) w.push([x, 279.5 + ((x - JX) / 36) ** 2 * -3 + 3.6 * Math.sin(((x - JX + 34) * Math.PI) / 8.5)]);
    s += line(w, C.wax, 2);
    // The jug's one shade, on its left.
    s += `<path d="M${JX - 11} 248Q${JX - 36} 258 ${JX - 36} 280Q${JX - 34} 306 ${JX - 18} 312L${JX - 10} 312Q${JX - 24} 300 ${JX - 25} 280Q${JX - 25} 260 ${JX - 11} 248Z" fill="${C.black}" opacity="0.45"/>`;
    svg('willow', [-8, 16, 324, 298], s);
}

/* ---- the candle: a beeswax taper in a red clay candlestick with a saucer ---- */
{
    let s = '';
    // Saucer and candlestick.
    s += `<path d="M${FX - 34} 306Q${FX} 316 ${FX + 34} 306L${FX + 30} 312Q${FX} 320 ${FX - 30} 312Z" fill="${C.red}"/>`;
    s += ellipse(FX, 306, 34, 4, C.wall);
    s += `<path d="M${FX - 10} 270L${FX + 10} 270L${FX + 12} 278Q${FX + 22} 284 ${FX + 20} 296Q${FX + 14} 306 ${FX} 306Q${FX - 14} 306 ${FX - 20} 296Q${FX - 22} 284 ${FX - 12} 278Z" fill="${C.red}"/>`;
    s += `<path d="M${FX - 21} 288Q${FX} 292 ${FX + 21} 288L${FX + 20} 294Q${FX} 298 ${FX - 20} 294Z" fill="${C.black}"/>`;
    s += rect(FX - 12, 264, 24, 7, C.black, ' rx="2"');
    // The taper, its one shade on the left, two drips over its rim.
    s += rect(FX - 9, 172, 18, 93, C.wax);
    s += rect(FX - 9, 172, 5, 93, C.waxLo);
    s += `<path d="M${FX + 2} 172L${FX + 9} 172L${FX + 9} 190Q${FX + 9} 194 ${FX + 6.5} 194Q${FX + 4} 194 ${FX + 4} 190L${FX + 4} 180Q${FX + 2} 176 ${FX + 2} 172Z" fill="${C.pale}" opacity="0.7"/>`;
    s += `<path d="M${FX - 9} 172L${FX - 3} 172Q${FX - 4} 178 ${FX - 6} 182Q${FX - 7} 185 ${FX - 9} 183Z" fill="${C.wax}"/>`;
    s += `<path d="M${FX - 9} 172L${FX + 9} 172L${FX + 9} 174Q${FX} 176 ${FX - 9} 174Z" fill="${C.pale}" opacity="0.6"/>`;
    s += `<path d="M${FX} 172L${FX + 0.5} 162" stroke="${C.black}" stroke-width="1.6" stroke-linecap="round"/>`;
    svg('candle', [FX - 35, 160, 70, 161], s);
}

/* ---- the flame: a drop of yellow round a pale core; it leans and sways about its root ---- */
{
    const s = `<path d="M${FX} 128C${FX + 3} 140 ${FX + 8} 150 ${FX + 7.5} 157C${FX + 7} 164 ${FX - 7} 164 ${FX - 7.5} 157C${FX - 8} 150 ${FX - 3} 140 ${FX} 128Z" fill="${C.wax}"/>` + `<path d="M${FX} 141C${FX + 2} 148 ${FX + 4.5} 153 ${FX + 4} 157.5C${FX + 3.5} 161 ${FX - 3.5} 161 ${FX - 4} 157.5C${FX - 4.5} 153 ${FX - 2} 148 ${FX} 141Z" fill="${C.pale}"/>`;
    svg('flame', [FX - 9, 126, 18, 38], s);
}

/* ---- the dish of dye, front left, and a pine sprig lying by it ---- */
{
    const DX = 66, DY = 322;
    let s = '';
    s += `<path d="M${DX - 46} ${DY}Q${DX - 42} ${DY + 20} ${DX} ${DY + 21}Q${DX + 42} ${DY + 20} ${DX + 46} ${DY}Z" fill="${C.green}"/>`;
    s += `<path d="M${DX - 44} ${DY + 6}Q${DX} ${DY + 12} ${DX + 44} ${DY + 6}L${DX + 43} ${DY + 9}Q${DX} ${DY + 15} ${DX - 43} ${DY + 9}Z" fill="${C.wax}"/>`;
    s += `<path d="M${DX - 46} ${DY}Q${DX - 42} ${DY + 20} ${DX} ${DY + 21}Q${DX - 30} ${DY + 16} ${DX - 34} ${DY}Z" fill="${C.black}" opacity="0.3"/>`;
    s += rect(DX - 16, DY + 20, 32, 4, C.black, ' rx="1.5"');
    s += ellipse(DX, DY, 46, 5.5, C.black) + ellipse(DX, DY + 0.6, 42, 4, C.red);
    s += sprig(112, 334, -8, 40, C.green, 1.8);
    svg('dish', [18, 316, 118, 30], s);
}

/* ---- the tools: a wax stylus lying on the table, a cake of beeswax ---- */
{
    let s = '';
    // Stylus: a wooden handle, a wire binding, a little brass funnel at its tip pointing at the egg.
    s += `<g${at(244, 326, -9)}>` + rect(8, -2.2, 48, 4.4, C.waxLo, ' rx="2"') + rect(5, -2.6, 6, 5.2, C.black) + `<path d="M5 -2.6L-6 -0.6L-6 0.6L5 2.6Z" fill="${C.wax}"/>` + rect(-9, -0.5, 4, 1, C.black) + '</g>';
    // A sprig of pine lying by the candlestick.
    s += sprig(352, 331, 188, 34, C.green, 1.8);
    svg('tools', [232, 312, 128, 28], s);
}

/* ---- a fleck of melted wax: a tiny round drop, never a chip (the egg is never broken) ---- */
svg('fleck', [177, 207, 6, 6], circle(180, 210, 2.6, C.wax));

process.stdout.write(Object.entries(boxes).map(([k, v]) => `${k}: [${v.join(', ')}]`).join('\n') + '\n');
