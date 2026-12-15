// Generator for the pictures of the eCash story (src/stories/beats-ecash.ts): the same two-ink print as the
// wrapper `ecash`, and the same network, told in five beats.
// The first part is the wrapper's own generator (scripts/art/ecash.gen.mjs), step for step and with the same
// random numbers, so the lattice, its nodes and its facets are exactly the wrapper's: the pictures the story shares
// with the wrapper are drawn again here and must come out byte for byte as they are in public/wrappers/ecash/ (the
// script stops if one does not). The story keeps a copy of each it uses in its own folder.
// The second part draws the story's own pictures on that geometry: small plain discs for the unit; a wallet seen
// flat from the front, large and small; a key, its copy printed as a screen of dots, and a sealed envelope; the
// straight line from one wallet to another, the fee, the line once it is printed, and one ring.
// No picture holds a letter, a digit, a face, a hand or a building. The mark is the official one, copied exactly.
// Writes SVGs in canvas coordinates (each file's viewBox = its layer box on the 360x450 canvas), in the art gate's
// own serialisation (scripts/svg-allow.mjs).
// Run: node scripts/art/story-ecash.gen.mjs
import { writeFileSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sanitizeSvg } from '../svg-allow.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'public', 'stories', 'ecash');
const WRAPPER = join(ROOT, 'public', 'wrappers', 'ecash');
mkdirSync(OUT, { recursive: true });
for (const old of readdirSync(OUT)) if (old.endsWith('.svg')) rmSync(join(OUT, old), { force: true });

/* ======== Part one: the wrapper's pictures, drawn exactly as scripts/art/ecash.gen.mjs draws them ======== */

/* The palette: paper and its specks, the two inks, their overprint (also the mark's deep stop), the warm ink. */
const C = { paper: '#F5F0E4', speck: '#6F6553', blue: '#0074C2', cyan: '#00ABE7', deep: '#273498', warm: '#FF5A36' };
const W = 360, H = 450, CX = 180, CY = 215;
/** How far the cyan plate sits off the blue one: on the lattice, on the inked facets that overprint, on the front plane. */
const REG = [2.1, 1.5], OREG = [4.4, 3.1], FREG = [3.2, 2.3];
/**
 * Where the travelling point waits, and where it leaves a small node behind: on its own straight line to the centre.
 * The node stands higher than the large front node on the left: two round nodes level either side of the hero
 * read as eyes.
 */
const PT = [300, 68], REST = [264, 112.1];

const f = n => String(Math.round(n * 10) / 10);
const dist = (x, y) => Math.hypot(x - CX, y - CY);
const clamp = v => Math.max(0, Math.min(1, v));
const inFrame = (x, y, m = 12) => x > -m && x < W + m && y > -m && y < H + m;

const boxes = {};
/** Every picture drawn, by name: the wrapper's are checked against its folder, the story's are written. */
const made = new Map();
function svg(name, box, inner) {
    const [x, y, w, h] = box;
    boxes[name] = box;
    const { svg: clean, problems } = sanitizeSvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w}" height="${h}">${inner}</svg>`);
    if (clean === undefined) throw new Error(`${name}: ${problems.join('; ')}`);
    made.set(name, clean);
}

/* Deterministic random numbers. */
function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s + 0x6d2b79f5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const r = rng(21);

/** Paper grain: stipple as ONE path of small squares. */
function grain(n, fill, opacity, size) {
    let d = '';
    for (let i = 0; i < n; i++) {
        const x = r() * W, y = r() * H, s = f(size[0] + r() * (size[1] - size[0]));
        d += `M${f(x)} ${f(y)}h${s}v${s}h-${s}z`;
    }
    return `<path d="${d}" fill="${fill}" fill-opacity="${opacity}"/>`;
}
/** Dots of many sizes: one path a size step, each dot a zero-length stroke with a round cap. */
function dots(list, colour, off = [0, 0], opacity = 1) {
    const by = new Map();
    for (const p of list) {
        if (p.r < 0.3 || !inFrame(p.x, p.y, p.r + 3)) continue;
        const k = Math.round(p.r * 4) / 2;
        by.set(k, (by.get(k) ?? '') + `M${f(p.x + off[0])} ${f(p.y + off[1])}h0`);
    }
    let s = '';
    for (const [k, d] of [...by].sort((a, b) => a[0] - b[0])) s += `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${k}" stroke-linecap="round"${opacity < 1 ? ` stroke-opacity="${opacity}"` : ''}/>`;
    return s;
}
function lines(segs, colour, width, off = [0, 0], opacity = 1) {
    let d = '';
    for (const [a, b] of segs) d += `M${f(a.x + off[0])} ${f(a.y + off[1])}L${f(b.x + off[0])} ${f(b.y + off[1])}`;
    return d ? `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round"${opacity < 1 ? ` stroke-opacity="${opacity}"` : ''}/>` : '';
}
const polyD = (cells, off = [0, 0]) => cells.map(c => 'M' + c.map(p => `${f(p.x + off[0])} ${f(p.y + off[1])}`).join('L') + 'Z').join('');
const facets = (cells, colour, off = [0, 0]) => (cells.length ? `<path d="${polyD(cells, off)}" fill="${colour}"/>` : '');
const circleD = (x, y, rr) => `M${f(x - rr)} ${f(y)}a${f(rr)} ${f(rr)} 0 1 0 ${f(2 * rr)} 0a${f(rr)} ${f(rr)} 0 1 0 ${f(-2 * rr)} 0Z`;
/** Two plates printed one over the other: cyan, blue, and the deep tone where the blue shapes cover the cyan ones. */
const overprint = (id, cyanD, blueD) => (blueD ? `<defs><clipPath id="${id}"><path d="${blueD}"/></clipPath></defs><path d="${cyanD}" fill="${C.cyan}"/><path d="${blueD}" fill="${C.blue}"/><path d="${cyanD}" fill="${C.deep}" clip-path="url(#${id})"/>` : '');

/** A halftone screen turned by `deg`: dot radius from `size(x, y)`. */
function screen(pitch, deg, size) {
    const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), out = [];
    for (let i = -90; i <= 90; i++)
        for (let j = -90; j <= 90; j++) {
            const x = CX + (i * ca - j * sa) * pitch, y = CY + (i * sa + j * ca) * pitch;
            if (!inFrame(x, y, 4)) continue;
            const rr = size(x, y);
            if (rr > 0.3) out.push({ x, y, r: rr });
        }
    return out;
}
const inside = (c, x, y) => {
    let sign = 0;
    for (let i = 0; i < c.length; i++) {
        const a = c[i], b = c[(i + 1) % c.length], z = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
        if (z !== 0) {
            if (sign && Math.sign(z) !== sign) return false;
            sign = Math.sign(z);
        }
    }
    return true;
};
/** The dots of a screen that fall inside any of the cells. */
function halftone(cells, pitch, deg, rr) {
    if (!cells.length) return [];
    const bb = cells.map(c => [Math.min(...c.map(p => p.x)), Math.min(...c.map(p => p.y)), Math.max(...c.map(p => p.x)), Math.max(...c.map(p => p.y))]);
    return screen(pitch, deg, () => rr).filter(d => cells.some((c, k) => d.x >= bb[k][0] && d.x <= bb[k][2] && d.y >= bb[k][1] && d.y <= bb[k][3] && inside(c, d.x, d.y)));
}

/** A jittered triangular lattice turned by `deg` about the centre: the cells `keep` lets stay, their edges and nodes. */
function lattice(P, jit, deg, keep) {
    const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), rowH = P * 0.866, n = Math.ceil(420 / P) + 2, grid = [];
    for (let i = -n; i <= n; i++) {
        const row = [];
        for (let j = -n; j <= n; j++) {
            const u = (j + (i & 1 ? 0.5 : 0)) * P + (r() - 0.5) * 2 * jit * P, v = i * rowH + (r() - 0.5) * 2 * jit * P;
            row.push({ x: CX + u * ca - v * sa, y: CY + u * sa + v * ca, k: `${i},${j}` });
        }
        grid.push(row);
    }
    const at = (i, j) => grid[i + n]?.[j + n];
    const cells = [];
    for (let i = -n; i < n; i++)
        for (let j = -n; j < n; j++) {
            const o = i & 1 ? 1 : 0, p = at(i, j), dl = at(i + 1, j - 1 + o), dr = at(i + 1, j + o), right = at(i, j + 1);
            for (const c of [[p, dl, dr], [p, dr, right]]) {
                if (c.some(q => !q) || !c.some(q => inFrame(q.x, q.y, 2))) continue;
                const m = { x: (c[0].x + c[1].x + c[2].x) / 3, y: (c[0].y + c[1].y + c[2].y) / 3 };
                if (keep(m)) cells.push(Object.assign(c, { m }));
            }
        }
    // A cell that shares at most one edge with the rest stands out of the lattice as a spike (a chevron, or a fork
    // where it meets a line): inside the frame, such cells are left out.
    const key = (p, q) => (p.k < q.k ? p.k + '|' + q.k : q.k + '|' + p.k);
    const uses = new Map();
    for (const c of cells) for (let i = 0; i < 3; i++) uses.set(key(c[i], c[(i + 1) % 3]), (uses.get(key(c[i], c[(i + 1) % 3])) ?? 0) + 1);
    const lone = c => c.every(q => inFrame(q.x, q.y, -10)) && [0, 1, 2].filter(i => uses.get(key(c[i], c[(i + 1) % 3])) > 1).length <= 1;
    cells.splice(0, cells.length, ...cells.filter(c => !lone(c)));
    const edges = new Map(), nodes = new Map();
    for (const c of cells)
        for (let i = 0; i < 3; i++) {
            const p = c[i], q = c[(i + 1) % 3];
            edges.set(p.k < q.k ? p.k + '|' + q.k : q.k + '|' + p.k, [p, q]);
            nodes.set(p.k, p);
        }
    return { cells, edges: [...edges.values()], nodes: [...nodes.values()] };
}

/* ---- the composition ---- */
/** Signed distance from the lattice band's axis (top left to bottom right, through the centre): positive towards the top right. */
const band = (x, y) => ((x - CX) * 1.1 - (y - CY)) / 1.487;
/** The back plane's cyan dots: a full field in the top right; in the bottom left a lighter one, a step smaller. */
const field = (x, y) => (band(x, y) > 0 ? 3.3 * clamp((band(x, y) - 128) / 165) : 1.8 * clamp((-band(x, y) - 128) / 165));
/** A coarser blue screen over the far top right corner only. */
const field2 = (x, y) => 1.9 * clamp((band(x, y) - 195) / 85);

/* ---- paper: ivory, stippled; the back plane's halftone fields printed on it ---- */
{
    let s = `<rect x="0" y="0" width="${W}" height="${H}" fill="${C.paper}"/>` + grain(800, C.speck, 0.2, [0.5, 1.2]) + grain(250, '#FFFFFF', 0.7, [0.6, 1.3]);
    s += dots(screen(6.2, 30, field), C.cyan, REG, 0.8) + dots(screen(8.4, 62, field2), C.blue, [0, 0], 0.9);
    svg('paper', [0, 0, W, H], s);
}

/* ---- ring: the one thin warm ring; it lies under the lattice ---- */
svg('ring', [CX - 101, CY - 101, 202, 202], `<circle cx="${CX}" cy="${CY}" r="100" fill="none" stroke="${C.warm}" stroke-width="1.1"/>`);

/* ---- mid: the lattice. Blue lines with their cyan twin off register; halftone nodes; a few facets already inked.
   The clearing round the hero is round and ragged: each cell decides for itself. ---- */
const mesh = lattice(40, 0.12, -14, m => dist(m.x, m.y) > 95 + r() * 12 && Math.abs(band(m.x, m.y)) < 168 + r() * 24 && r() > 0.035);
for (const p of mesh.nodes) p.r = 1.2 + 2.6 * clamp(dist(p.x, p.y) / 280) * (0.5 + r() * 0.7);
/**
 * The facets printed solid so far, and those printed with both plates. Solid facets never touch (two of them tip to
 * tip are a figure of their own), and the dark ones stand well apart.
 */
const solid = [], both = [];
const apart = (list, c, d) => list.every(o => Math.hypot(o.x - c.m.x, o.y - c.m.y) > d);
/**
 * The facet nearest to a place. A dark facet is a figure of its own, so for one of those the facet must also be
 * turned neither tip nor side to the centre (such tips round the hero read as rays): its nearest corner lies about
 * 30 degrees off the line to the centre. The nearest facet so turned, within reach of the place.
 */
function near(cells, [x, y], turned) {
    const offTurn = c => {
        const toCentre = Math.atan2(CY - c.m.y, CX - c.m.x);
        const off = Math.min(...c.map(p => Math.abs(((Math.atan2(p.y - c.m.y, p.x - c.m.x) - toCentre + 3 * Math.PI) % (2 * Math.PI)) - Math.PI)));
        return Math.abs(off - Math.PI / 6);
    };
    // Two facets side by side are turned the same way to the centre, so a facet turned right is looked for a little
    // further out (the way a facet is turned changes with its direction from the centre).
    const d = c => Math.hypot(c.m.x - x, c.m.y - y);
    const c = (turned ? cells.filter(c => d(c) < 48 && offTurn(c) < 0.2) : cells.filter(c => d(c) < 30)).sort((a, b) => d(a) - d(b))[0];
    if (!c) throw new Error(`no facet near ${x},${y}`);
    return c;
}
/**
 * Ink for some of the facets (`share` of them), a few of each kind: flat cyan, cyan screens of three dot sizes,
 * a blue screen, and both plates flat, which gives the deep tone with a cyan and a blue edge. The facets asked for
 * by place (`placed`: [x, y, 'deep' | 'flat']) take theirs first; `chance` says whether any others may print deep.
 */
function ink(id, cells, share, placed = [], chance = true) {
    const asked = { deep: [], flat: [] };
    for (const [x, y, k] of placed) {
        const c = near(cells.filter(c => !asked.deep.includes(c) && !asked.flat.includes(c)), [x, y], k === 'deep');
        asked[k].push(c);
        solid.push(c.m);
        if (k === 'deep') both.push(c.m);
    }
    cells = cells.filter(c => !asked.deep.includes(c) && !asked.flat.includes(c));
    const kind = cells.map(() => r());
    const pick = (lo, hi) => cells.filter((c, i) => kind[i] >= lo * share && kind[i] < hi * share);
    const over = chance ? pick(0.86, 1).filter(c => apart(both, c, 84) && apart(solid, c, 50) && both.push(c.m) && solid.push(c.m)) : [];
    const flat = pick(0, 0.32).filter(c => apart(solid, c, 50) && solid.push(c.m)), fine = pick(0.32, 0.48), coarse = pick(0.48, 0.62), mid = pick(0.62, 0.72), blue = pick(0.72, 0.86);
    flat.push(...asked.flat);
    over.push(...asked.deep);
    let s = facets(flat, C.cyan, REG) + dots(halftone(fine, 3.3, 30, 0.95), C.cyan, REG) + dots(halftone(coarse, 6.6, 30, 2.1), C.cyan, REG) + dots(halftone(mid, 4.6, 15, 1.3), C.cyan, REG);
    s += dots(halftone(blue, 4.6, 62, 1.15), C.blue) + overprint(id, polyD(over, OREG), polyD(over));
    const used = [...flat, ...fine, ...coarse, ...mid, ...blue, ...over];
    return { s, n: used.length, used };
}
/**
 * Facets inked by place. Closed: one deep facet below right of the hero and one flat cyan one above left, so the ink
 * is not all on one side. Open: two more deep ones, on the side the point came from and where a phone keeps the
 * picture in view; no others are printed deep, so the dark facets never stand in a ring round the hero.
 */
const PLACED_CLOSED = [[262, 318, 'deep'], [100, 112, 'flat']], DEEP_OPEN = [[214, 78, 'deep'], [306, 206, 'deep']];
const first = ink('o0', mesh.cells.filter(c => dist(c.m.x, c.m.y) > 125), 0.09, PLACED_CLOSED);
svg('mid', [0, 0, W, H], first.s + lines(mesh.edges, C.cyan, 1, REG, 0.8) + dots(mesh.nodes, C.cyan, REG, 0.8) + lines(mesh.edges, C.blue, 1) + dots(mesh.nodes, C.blue));

/* ---- lit: the ink that arrives in three passes from the centre outwards. It favours the upper part of the picture
   (the part a gift's page keeps in view once open) and leaves the lower third quiet; with the first facets, never
   more than a third of the lattice ---- */
{
    const zones = [[0, 150], [150, 222], [222, 999]];
    let lit = first.n;
    zones.forEach(([lo, hi], i) => {
        const all = mesh.cells.filter(c => dist(c.m.x, c.m.y) >= lo && dist(c.m.x, c.m.y) < hi);
        const z = all.filter(c => r() < (c.m.y > 305 ? 0.3 : c.m.y > 255 ? 0.65 : 1));
        const deep = DEEP_OPEN.filter(([x, y]) => dist(x, y) >= lo && dist(x, y) < hi);
        // A facet asked for by place takes ink even where the lower part is thinned out.
        for (const at of deep) {
            const c = near(all, at, true);
            if (!z.includes(c)) z.push(c);
        }
        const k = ink(`o${i + 1}`, z, 0.27, deep, false);
        lit += k.n;
        // The layer's box: the inked facets, the cyan plate's offset and a dot's reach, inside the canvas.
        const xs = k.used.flat().map(p => p.x), ys = k.used.flat().map(p => p.y);
        const x0 = Math.max(0, Math.floor(Math.min(...xs) - 3)), y0 = Math.max(0, Math.floor(Math.min(...ys) - 3));
        const x1 = Math.min(W, Math.ceil(Math.max(...xs) + OREG[0] + 3)), y1 = Math.min(H, Math.ceil(Math.max(...ys) + OREG[1] + 3));
        svg(`lit${i + 1}`, [x0, y0, x1 - x0, y1 - y0], k.s);
    });
    if (lit * 3 > mesh.cells.length) throw new Error(`too many facets take ink: ${lit} of ${mesh.cells.length}`);
}

/* ---- front: oversize struts and nodes, cropped by the frame. Every strut is one straight line that runs THROUGH
   its nodes and on out of the frame (nothing forks); its weight steps down at each node. Both plates print it,
   so it is deep, with a cyan edge on one side and a blue one on the other ---- */
{
    /** A straight strut from `a` to `b` through `nodes` ([distance along it 0..1, radius]); `w` is its width on each stretch. */
    const strut = (a, b, nodes, w) => {
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]), nx = -(b[1] - a[1]) / l / 2, ny = (b[0] - a[0]) / l / 2;
        const at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        const stops = [0, ...nodes.map(n => n[0]), 1];
        let d = '';
        w.forEach((wd, i) => {
            const p = at(stops[i]), q = at(stops[i + 1]);
            d += `M${f(p[0] + nx * wd)} ${f(p[1] + ny * wd)}L${f(q[0] + nx * wd)} ${f(q[1] + ny * wd)}L${f(q[0] - nx * wd)} ${f(q[1] - ny * wd)}L${f(p[0] - nx * wd)} ${f(p[1] - ny * wd)}Z`;
        });
        for (const [t, rr] of nodes) d += circleD(...at(t), rr);
        return d;
    };
    const plate = ([ox, oy]) =>
        // top left: a heavy strut through two nodes, and a lighter one beside it through one
        strut([-24 + ox, 196 + oy], [150 + ox, -26 + oy], [[0.24, 13], [0.735, 8]], [7.5, 5.5, 4]) +
        strut([-24 + ox, 92 + oy], [78 + ox, -26 + oy], [[0.745, 6.5]], [4.5, 4]) +
        // bottom right: the same, the other way up, at other distances
        strut([384 + ox, 262 + oy], [176 + ox, 478 + oy], [[0.26, 8], [0.635, 15]], [4, 6, 8]) +
        strut([384 + ox, 372 + oy], [300 + ox, 478 + oy], [[0.62, 7]], [4.5, 4]);
    svg('front', [0, 0, W, H], overprint('f', plate(FREG), plate([0, 0])));
}

/* ---- halo: a cyan halftone ring that comes up round the clear paper as the mark opens; mid-tone where it is nearest ---- */
{
    const halo = screen(5.4, 30, (x, y) => { const d = dist(x, y); return d < 80 || d > 140 ? 0 : 2.5 * clamp(1 - (d - 92) / 48) * clamp((d - 78) / 6); });
    svg('halo', [CX - 142, CY - 142, 284, 284], dots(halo, C.cyan, REG));
}

/* ---- the warm ink: the track the point leaves, the small node that stays on it, and the point ---- */
svg('track', [CX, PT[1], PT[0] - CX, CY - PT[1]], `<path d="M${PT[0]} ${PT[1]}L${CX} ${CY}" fill="none" stroke="${C.warm}" stroke-width="2"/>`);
svg('rest', [REST[0] - 10, REST[1] - 10, 20, 20], `<circle cx="${REST[0]}" cy="${REST[1]}" r="9.4" fill="${C.paper}"/><circle cx="${REST[0]}" cy="${REST[1]}" r="6" fill="${C.warm}"/>`);
// The point waits on a patch of clear paper, so it reads on the dot field; the patch is a layer of its own and goes as the point leaves.
svg('bed', [PT[0] - 16, PT[1] - 16, 32, 32], `<circle cx="${PT[0]}" cy="${PT[1]}" r="15.5" fill="${C.paper}"/>`);
svg('point', [PT[0] - 11, PT[1] - 11, 22, 22], `<circle cx="${PT[0]}" cy="${PT[1]}" r="10" fill="${C.warm}"/>`);

/* ---- the hero. Closed: a navy disc (both plates, so a hair of cyan at its rim) carrying the official mark in white.
   Opening: the blue plate lifts first, leaving a cyan disc; then the cyan lifts too, leaving clear paper.
   Open: clear paper carrying the official mark in its blue gradient. Path and gradient are copied exactly ---- */
const GRAD = '<linearGradient id="ecash-blue" x1="40.73" y1="-42.34" x2="163.57" y2="245.29" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#273498"/><stop offset="0.53" stop-color="#0074c2"/><stop offset="1" stop-color="#00abe7"/></linearGradient>';
const MARK_D = 'M58.19,86.51c15.68-9.09,31.51-18.17,47.19-27.26a15,15,0,0,1,15.25,0l23.3,13.34a2.06,2.06,0,0,1,0,3.52l-57,32.83a4.68,4.68,0,0,0-2.34,4.1V140.6a4.45,4.45,0,0,0,2.34,4l23.9,13.78a4.23,4.23,0,0,0,4.54,0l98.49-56.72c16.71-9.68,16.71-37.52,0-47.2l-88.52-51a23.66,23.66,0,0,0-24.48,0l-88.53,51A24.2,24.2,0,0,0,0,75.67c0,34.15.15,68.15,0,102.15a24.22,24.22,0,0,0,12.31,21.26l88.53,51.15a24.4,24.4,0,0,0,24.48,0l88.52-51.15A23.92,23.92,0,0,0,226,177.82V133.41l-105.38,61a15,15,0,0,1-15.25,0l-47-27.27a14.91,14.91,0,0,1-7.62-13.19V99.56a15,15,0,0,1,7.48-13Z';
/** The mark, `w` wide, centred on the focus. */
function mark(name, w, white) {
    const s = w / 226.37, h = 253.53 * s;
    const box = [Math.round((CX - w / 2) * 100) / 100, Math.round((CY - h / 2) * 100) / 100, w, Math.round(h * 100) / 100];
    svg(name, box, `${white ? '' : `<defs>${GRAD}</defs>`}<path fill-rule="evenodd" fill="${white ? '#FFFFFF' : 'url(#ecash-blue)'}" transform="translate(${box[0]} ${box[1]}) scale(${Math.round(s * 1e5) / 1e5})" d="${MARK_D}"/>`);
}
svg('navy', [CX - 71, CY - 71, 145, 144], `<circle cx="${CX + REG[0]}" cy="${CY + REG[1]}" r="70" fill="${C.cyan}"/><circle cx="${CX}" cy="${CY}" r="70" fill="${C.deep}"/>`);
// A hair wider than the navy disc, so no dark edge of it is left round the cyan.
svg('cyan', [CX - 71, CY - 71, 142, 142], `<circle cx="${CX}" cy="${CY}" r="71" fill="${C.cyan}"/>`);
mark('white', 86, true);
svg('disc', [CX - 88, CY - 88, 176, 176], `<circle cx="${CX}" cy="${CY}" r="88" fill="${C.paper}"/>`);
mark('mark', 108, false);


/* ======== Part two: the story's own pictures ======== */

// The wrapper's pictures, drawn again here, must be the wrapper's exactly: then the geometry below is the wrapper's.
for (const [name, text] of made) {
    if (readFileSync(join(WRAPPER, `${name}.svg`), 'utf8') !== text) throw new Error(`${name}.svg does not come out as the wrapper's: this script and scripts/art/ecash.gen.mjs have drifted apart`);
}
/** The wrapper's pictures the story shows, kept in its own folder too. */
const SHARED = ['paper', 'mid', 'front', 'halo', 'lit1', 'lit2', 'lit3', 'disc', 'mark'];
const own = [];
/** A picture of the story's own. */
function draw(name, box, inner) {
    if (made.has(name)) throw new Error(`${name} is a name of the wrapper's`);
    svg(name, box, inner);
    own.push(name);
}
const pad = b => [Math.floor(b[0]), Math.floor(b[1]), Math.ceil(b[0] + b[2]) - Math.floor(b[0]), Math.ceil(b[1] + b[3]) - Math.floor(b[1])];

/** A rectangle with rounded corners, drawn clockwise; `corners` says which are round: tl, tr, br, bl. */
function roundD(x, y, w, h, rr, corners = [1, 1, 1, 1]) {
    const [a, b, c, d] = corners.map(k => (k ? rr : 0));
    const arc = (k, ex, ey) => (k ? `A${f(k)} ${f(k)} 0 0 1 ${f(ex)} ${f(ey)}` : '');
    return `M${f(x + a)} ${f(y)}H${f(x + w - b)}${arc(b, x + w, y + b)}V${f(y + h - c)}${arc(c, x + w - c, y + h)}H${f(x + d)}${arc(d, x, y + h - d)}V${f(y + a)}${arc(a, x + a, y)}Z`;
}
/** A circle drawn the other way round: inside a shape drawn clockwise it is a hole, without changing the fill rule. */
const holeD = (x, y, rr) => `M${f(x - rr)} ${f(y)}a${f(rr)} ${f(rr)} 0 1 1 ${f(2 * rr)} 0a${f(rr)} ${f(rr)} 0 1 1 ${f(-2 * rr)} 0Z`;

/* ---- the wallet: seen flat from the front. Its body is printed with both plates (deep, with a cyan edge on one side
   and a blue one on the other); its flap with the cyan plate alone; a tab on the flap's right end carries the clasp.
   In its own units the body is 84 x 58 about its centre ---- */
function walletD(cx, cy, k, [ox, oy] = [0, 0]) {
    const X = v => cx + v * k + ox, Y = v => cy + v * k + oy;
    return {
        body: roundD(X(-42), Y(-29), 84 * k, 58 * k, 9 * k),
        flap: roundD(X(-42), Y(-29), 84 * k, 22 * k, 9 * k, [1, 1, 0, 0]) + roundD(X(28), Y(-24), 24 * k, 16 * k, 8 * k),
        pocket: roundD(X(-42), Y(-14), 84 * k, 43 * k, 9 * k, [0, 0, 1, 1]),
        clasp: [X(43), Y(-16), 3.6 * k],
        /** The knocked-out paper round the whole wallet, so it reads on dots and lines. */
        bed: roundD(X(-47), Y(-34), 94 * k, 68 * k, 13 * k) + roundD(X(23), Y(-29), 34 * k, 26 * k, 12 * k),
    };
}
const SMALL_REG = [2.2, 1.6];
/** A small wallet, closed, on its bed of clear paper; the clasp in paper. */
function smallWallet(name, cx, cy) {
    const w = walletD(cx, cy, 1), c = walletD(cx, cy, 1, SMALL_REG);
    const inner =
        `<path d="${w.bed}" fill="${C.paper}"/>` +
        overprint(name, c.body, w.body) +
        `<path d="${c.flap}" fill="${C.cyan}"/>` +
        lines([[{ x: cx - 42 + SMALL_REG[0], y: cy - 7 + SMALL_REG[1] }, { x: cx + 28 + SMALL_REG[0], y: cy - 7 + SMALL_REG[1] }]], C.blue, 1.2) +
        `<circle cx="${f(c.clasp[0])}" cy="${f(c.clasp[1])}" r="${f(c.clasp[2])}" fill="${C.paper}"/>`;
    draw(name, pad([cx - 48, cy - 35, 107, 70]), inner);
    return c.clasp;
}
/** A warm dot over a clasp, a little larger than it, so that it shows at a phone's size: the wallet holds eCash. */
const warmClasp = (name, [x, y, r0]) => {
    const rr = r0 + 1.4;
    return draw(name, pad([x - rr - 0.5, y - rr - 0.5, 2 * rr + 1, 2 * rr + 1]), `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rr)}" fill="${C.warm}"/>`);
};

/* ---- beat 1: the unit. Small plain discs, printed with both plates, waiting on lattice nodes round the clearing:
   uneven angles and distances, and never two level on either side of the mark ---- */
const UNIT_R = 10.5;
const units = [[200, 128], [262, 150], [318, 136], [28, 160], [128, 146]].map(([deg, rad], i) => {
    const a = (deg * Math.PI) / 180, tx = CX + rad * Math.cos(a), ty = CY + rad * Math.sin(a);
    const n = mesh.nodes.filter(p => inFrame(p.x, p.y, -16)).sort((p, q) => Math.hypot(p.x - tx, p.y - ty) - Math.hypot(q.x - tx, q.y - ty))[0];
    const box = pad([n.x - UNIT_R - 1, n.y - UNIT_R - 1, 2 * UNIT_R + 2 + FREG[0], 2 * UNIT_R + 2 + FREG[1]]);
    // A plain disc in the warm ink, on a ring of paper: what holds value, as the point that runs in beat 3 and the fee
    // are. No sign on it.
    draw(`unit${i + 1}`, box, `<circle cx="${f(n.x)}" cy="${f(n.y)}" r="${UNIT_R}" fill="${C.paper}"/><circle cx="${f(n.x)}" cy="${f(n.y)}" r="${UNIT_R - 3}" fill="${C.warm}"/>`);
    return { x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10 };
});

/* ---- beat 2: your wallet, close, cropped by the frame at the left and the bottom. The inside shows as the flap
   turns up about its hinge; the key rises out of the pocket; its copy lifts off as a screen of dots and goes into an
   envelope, which is closed and sealed ---- */
const BIG = { cx: 90, cy: 377, k: 3 };
{
    const w = walletD(BIG.cx, BIG.cy, BIG.k), c = walletD(BIG.cx, BIG.cy, BIG.k, FREG);
    // The inside: clear paper with a fine cyan screen, edged by both plates.
    const inside = screen(4.6, 30, (x, y) => (x > -40 && x < BIG.cx + 126 && y > BIG.cy - 87 && y < BIG.cy - 30 ? 1.25 : 0));
    draw('wback', [0, 288, 220, 162], `<defs><clipPath id="wb"><path d="${w.body}"/></clipPath></defs><path d="${w.body}" fill="${C.paper}"/><g clip-path="url(#wb)">${dots(inside, C.cyan, REG)}</g><path d="${c.body}" fill="none" stroke="${C.cyan}" stroke-width="4"/><path d="${w.body}" fill="none" stroke="${C.deep}" stroke-width="4"/>`);
    // The pocket's front, with a cyan screen coming up towards its lower right: the print's own shading.
    const grit = screen(5.4, 30, (x, y) => (y > BIG.cy - 30 && x < BIG.cx + 120 ? 1.9 * clamp((x - 40 + (y - BIG.cy) * 1.4) / 190) : 0));
    draw('wpocket', [0, 333, 220, 117], overprint('wp', c.pocket, w.pocket) + `<g clip-path="url(#wp)">${dots(grit, C.cyan, [0, 0], 0.7)}</g>` + lines([[{ x: -40, y: BIG.cy - 42 + 2.2 }, { x: BIG.cx + 126, y: BIG.cy - 42 + 2.2 }]], C.cyan, 2.2));
    // The flap, with its clasp in warm ink: this wallet holds eCash. Its box's top edge is its hinge: it folds up.
    draw('wflap', [-36, 290, 286, 70], `<path d="${c.flap}" fill="${C.cyan}"/>` + lines([[{ x: -36 + FREG[0], y: BIG.cy - 21 + FREG[1] }, { x: BIG.cx + 84 + FREG[0], y: BIG.cy - 21 + FREG[1] }]], C.blue, 2) + `<circle cx="${f(c.clasp[0])}" cy="${f(c.clasp[1])}" r="${f(c.clasp[2] + 3)}" fill="${C.paper}"/><circle cx="${f(c.clasp[0])}" cy="${f(c.clasp[1])}" r="${f(c.clasp[2])}" fill="${C.warm}"/>`);
}
/** The key: a ring for a bow, a straight shank, two teeth of different lengths. Printed like the struts. */
const KEY = { x: 46, y: 312 };
function keyD([ox, oy] = [0, 0]) {
    const x = KEY.x + ox, y = KEY.y + oy;
    return circleD(x, y, 22) + holeD(x, y, 9.5) + roundD(x + 20, y - 6.5, 140, 13, 2.5, [0, 1, 1, 0]) + roundD(x + 122, y + 5, 12, 18, 2, [0, 0, 1, 1]) + roundD(x + 141, y + 5, 11, 12, 2, [0, 0, 1, 1]);
}
const inKey = (px, py) => {
    const d = Math.hypot(px - KEY.x, py - KEY.y);
    return (d < 21 && d > 10.5) || (px > KEY.x + 21 && px < KEY.x + 159 && Math.abs(py - KEY.y) < 6) || (px > KEY.x + 122.5 && px < KEY.x + 133.5 && py > KEY.y && py < KEY.y + 22.5) || (px > KEY.x + 141.5 && px < KEY.x + 151.5 && py > KEY.y && py < KEY.y + 16.5);
};
const KEY_BOX = [KEY.x - 24, KEY.y - 24, 190, 52];
draw('key', KEY_BOX, overprint('k', keyD(FREG), keyD()));
// Its copy: the same key printed as a screen of blue dots alone: lighter than the key, plainly the same key.
draw('ghost', KEY_BOX, dots(screen(3.3, 30, (x, y) => (inKey(x, y) ? 1.35 : 0)), C.blue));

/** The envelope the copy goes into, on clear paper in the top right dot field. */
const ENV = { x: 214, y: 100, w: 124, h: 80 };
{
    const { x, y, w, h } = ENV, vy = y + h * 0.55, fy = y + h * 0.62;
    const rect = roundD(x, y, w, h, 3);
    const inside = screen(4.6, 62, (px, py) => (py < vy - Math.abs(px - (x + w / 2)) * ((vy - y) / (w / 2)) - 1 && py > y + 1 ? 1.15 : 0));
    draw('envback', pad([x - 6, y - 6, w + 12, h + 12]), `<path d="${roundD(x - 5, y - 5, w + 10, h + 10, 6)}" fill="${C.paper}"/><path d="${rect}" fill="${C.paper}"/>${dots(inside, C.blue)}` + lines([[{ x, y }, { x: x + w, y }]], C.deep, 2.2));
    const pocket = `M${f(x)} ${f(y)}L${f(x + w / 2)} ${f(vy)}L${f(x + w)} ${f(y)}V${f(y + h - 3)}A3 3 0 0 1 ${f(x + w - 3)} ${f(y + h)}H${f(x + 3)}A3 3 0 0 1 ${f(x)} ${f(y + h - 3)}Z`;
    const tint = screen(3.3, 30, (px, py) => (py > vy - Math.abs(px - (x + w / 2)) * ((vy - y) / (w / 2)) + 2 && py < y + h - 1.5 && px > x + 1.5 && px < x + w - 1.5 ? 0.85 : 0));
    const edges = [[{ x, y }, { x: x + w / 2, y: vy }], [{ x: x + w / 2, y: vy }, { x: x + w, y }]];
    draw('envfront', pad([x - 2, y - 2, w + 4 + REG[0], h + 4 + REG[1]]), `<path d="${pocket}" fill="${C.paper}"/>${dots(tint, C.cyan, REG)}` + lines(edges, C.cyan, 2, REG) + lines(edges, C.blue, 2) + `<path d="${rect}" fill="none" stroke="${C.cyan}" stroke-width="2.2" transform="translate(${REG[0]} ${REG[1]})"/><path d="${rect}" fill="none" stroke="${C.deep}" stroke-width="2.2"/>`);
    // The flap is drawn closed (pointing down); the beat starts it turned up through its top edge.
    const tri = `M${f(x)} ${f(y)}L${f(x + w)} ${f(y)}L${f(x + w / 2)} ${f(fy)}Z`;
    draw('envflap', pad([x - 2, y - 1, w + 4, fy - y + 4]), `<path d="${tri}" fill="${C.cyan}"/><path d="${tri}" fill="none" stroke="${C.blue}" stroke-width="2" stroke-linejoin="round"/>`);
    draw('seal', pad([x + w / 2 - 12, fy - 15, 24, 24]), `<circle cx="${f(x + w / 2)}" cy="${f(fy - 3)}" r="11.5" fill="${C.paper}"/><circle cx="${f(x + w / 2)}" cy="${f(fy - 3)}" r="8.5" fill="${C.warm}"/>`);
}

/* ---- beats 3 to 5: your wallet in the bottom left dot field, another in the top right one, the lattice between.
   The point runs one straight line from the one clasp to the other, through the empty clearing ---- */
const A = { x: 82, y: 352 }, B = { x: 280, y: 92 };
const ca = smallWallet('walleta', A.x, A.y), cb = smallWallet('walletb', B.x, B.y);
warmClasp('claspa', ca);
warmClasp('claspb', cb);
const P0 = { x: ca[0], y: ca[1] }, P1 = { x: cb[0], y: cb[1] };
const LINE = pad([P0.x - 2, P1.y - 2, P1.x - P0.x + 4, P0.y - P1.y + 4]);
draw('trail', LINE, `<path d="M${f(P0.x)} ${f(P0.y)}L${f(P1.x)} ${f(P1.y)}" fill="none" stroke="${C.warm}" stroke-width="2.2"/>`);
draw('mover', pad([P0.x - 9, P0.y - 9, 18, 18]), `<circle cx="${f(P0.x)}" cy="${f(P0.y)}" r="8" fill="${C.warm}"/>`);
// Once settled, the line is printed with both plates, as the struts are.
draw('printed', pad([P0.x - 2, P1.y - 2, P1.x - P0.x + 4 + REG[0], P0.y - P1.y + 4 + REG[1]]), lines([[P0, P1]], C.cyan, 3.2, REG) + lines([[P0, P1]], C.deep, 3.2));
// The fee: a very small disc leaves the point just past the clearing and settles on the nearest lattice node.
const SPLIT = 0.45;
const PS = { x: P0.x + (P1.x - P0.x) * SPLIT, y: P0.y + (P1.y - P0.y) * SPLIT };
const offLine = p => Math.abs((P1.x - P0.x) * (p.y - P0.y) - (P1.y - P0.y) * (p.x - P0.x)) / Math.hypot(P1.x - P0.x, P1.y - P0.y);
// It drifts off the line, square to it and down to the right, to the first node at the clearing's rim.
const RUN_L = Math.hypot(P1.x - P0.x, P1.y - P0.y), AIM = { x: PS.x + ((P0.y - P1.y) / RUN_L) * 78, y: PS.y + ((P1.x - P0.x) / RUN_L) * 78 };
const FEE = mesh.nodes.filter(p => dist(p.x, p.y) > 100 && offLine(p) > 30).sort((p, q) => Math.hypot(p.x - AIM.x, p.y - AIM.y) - Math.hypot(q.x - AIM.x, q.y - AIM.y))[0];
if (!FEE) throw new Error('no lattice node for the fee');
draw('fee', pad([FEE.x - 7, FEE.y - 7, 14, 14]), `<circle cx="${f(FEE.x)}" cy="${f(FEE.y)}" r="6.6" fill="${C.paper}"/><circle cx="${f(FEE.x)}" cy="${f(FEE.y)}" r="4.4" fill="${C.warm}"/>`);
// One thin ring, once, round the wallet that receives.
draw('echo', pad([B.x - 47, B.y - 47, 94, 94]), `<circle cx="${B.x}" cy="${B.y}" r="46" fill="none" stroke="${C.warm}" stroke-width="1.2"/>`);

/* ---- write the story's folder ---- */
for (const name of [...SHARED, ...own]) writeFileSync(join(OUT, `${name}.svg`), made.get(name));
const report = Object.fromEntries([...SHARED, ...own].map(n => [n, boxes[n]]));
console.log(JSON.stringify({ boxes: report, units, fee: { x: Math.round(FEE.x * 10) / 10, y: Math.round(FEE.y * 10) / 10, from: { x: Math.round(PS.x * 10) / 10, y: Math.round(PS.y * 10) / 10 } }, line: { from: P0, to: P1 } }));
