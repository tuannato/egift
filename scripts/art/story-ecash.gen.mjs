// Generator for the pictures of the eCash story (src/stories/beats-ecash.ts): the same two-ink print as the
// wrapper `ecash`, and the same network, told in five beats.
// The first part is the wrapper's own generator (scripts/art/ecash.gen.mjs), step for step and with the same
// random numbers, so the lattice, its nodes and its facets are exactly the wrapper's: the pictures the story shares
// with the wrapper are drawn again here and must come out byte for byte as they are in public/wrappers/ecash/ (the
// script stops if one does not). The story keeps a copy of each it uses in its own folder.
// The second part draws the story's own pictures on that geometry: small plain discs for the unit; one snap wallet
// seen flat from the front, large (its flap, the flap's lining, its inside, its pocket, its snap) and small; a key,
// and its copy printed as a screen of dots; the straight line from one wallet to another and the fee; the lattice
// that closes over the clearing, the ink along the line, the line printed as a strut with its two nodes, and one
// ring.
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
    // `all`: every cell of the grid in the frame, kept or not (the story fills the clearing with some of them). Asking
    // `keep` in the same order as the wrapper's generator keeps the random numbers the same.
    const cells = [], all = [];
    for (let i = -n; i < n; i++)
        for (let j = -n; j < n; j++) {
            const o = i & 1 ? 1 : 0, p = at(i, j), dl = at(i + 1, j - 1 + o), dr = at(i + 1, j + o), right = at(i, j + 1);
            for (const c of [[p, dl, dr], [p, dr, right]]) {
                if (c.some(q => !q) || !c.some(q => inFrame(q.x, q.y, 2))) continue;
                const m = { x: (c[0].x + c[1].x + c[2].x) / 3, y: (c[0].y + c[1].y + c[2].y) / 3 };
                const cell = Object.assign(c, { m });
                all.push(cell);
                if (keep(m)) cells.push(cell);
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
    return { cells, all, edges: [...edges.values()], nodes: [...nodes.values()] };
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
/** Points along a cubic curve, about `step` apart. */
function along(p0, p1, p2, p3, step) {
    const at = t => {
        const u = 1 - t;
        return { x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x, y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y };
    };
    let len = 0, prev = p0;
    for (let i = 1; i <= 64; i++) {
        const q = at(i / 64);
        len += Math.hypot(q.x - prev.x, q.y - prev.y);
        prev = q;
    }
    const n = Math.max(1, Math.round(len / step));
    return Array.from({ length: n + 1 }, (_, i) => at(i / n));
}
const seg = (a, b, step) => {
    const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step));
    return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
};

/* ---- the wallet: one snap wallet, seen flat from the front: large in beats 2 and 5, small in beats 3 and 4.
   In its own units about its centre: the body is 84 x 58 with round corners; the hinge is its top edge; the pocket's
   mouth runs 20 below it. The flap hangs from the hinge over the mouth, straight down its sides and then in one
   curve to its tip; the snap sits at the middle of that curve. Turned up about the hinge, the flap stands above the
   body with its lining out. Body and pocket are printed with both plates, the flap with the cyan plate ---- */
const WAL = { hw: 48, hinge: -27, mouth: -4, side: -2, tip: 8, top: 3, corner: 11, snapY: 3, snap: 3.2, rim: 4.3 };
function walletD(cx, cy, k, [ox, oy] = [0, 0]) {
    const X = v => cx + v * k + ox, Y = v => cy + v * k + oy;
    const t = WAL.top, hw = WAL.hw, hh = -WAL.hinge, cw = hw * 0.57;
    /** The flap: `dir` 1 hangs down over the front, -1 is turned up above the hinge (the same shape, mirrored). */
    const flap = dir => {
        const y = v => Y(WAL.hinge + dir * (v - WAL.hinge));
        const sw = dir > 0 ? 1 : 0, rr = f(t * k);
        return (
            `M${f(X(-hw))} ${f(y(WAL.hinge + t))}A${rr} ${rr} 0 0 ${sw} ${f(X(-hw + t))} ${f(y(WAL.hinge))}H${f(X(hw - t))}A${rr} ${rr} 0 0 ${sw} ${f(X(hw))} ${f(y(WAL.hinge + t))}` +
            `V${f(y(WAL.side))}C${f(X(hw))} ${f(y(WAL.side + 5))} ${f(X(cw))} ${f(y(WAL.tip))} ${f(X(0))} ${f(y(WAL.tip))}C${f(X(-cw))} ${f(y(WAL.tip))} ${f(X(-hw))} ${f(y(WAL.side + 5))} ${f(X(-hw))} ${f(y(WAL.side))}Z`
        );
    };
    /** A seam of small stitches just inside the flap's free edge. */
    const stitches = (dir, inset, step) => {
        const P = (x, v) => ({ x: X(x), y: Y(WAL.hinge + dir * (v - WAL.hinge)) });
        const s = hw - inset, tip = WAL.tip - inset, top = WAL.hinge + inset + 2;
        return [
            ...seg(P(-s, top), P(-s, WAL.side), step * k),
            ...along(P(-s, WAL.side), P(-s, WAL.side + 5 - inset * 0.6), P(-cw + inset * 0.4, tip), P(0, tip), step * k).slice(1),
            ...along(P(0, tip), P(cw - inset * 0.4, tip), P(s, WAL.side + 5 - inset * 0.6), P(s, WAL.side), step * k).slice(1),
            ...seg(P(s, WAL.side), P(s, top), step * k).slice(1),
        ];
    };
    /** The body: small corners at the hinge, round ones below. */
    const bodyD = () => {
        const x = X(-hw), y = Y(-hh), w = 2 * hw * k, h = 2 * hh * k, a = t * k, b = WAL.corner * k;
        return `M${f(x + a)} ${f(y)}H${f(x + w - a)}A${f(a)} ${f(a)} 0 0 1 ${f(x + w)} ${f(y + a)}V${f(y + h - b)}A${f(b)} ${f(b)} 0 0 1 ${f(x + w - b)} ${f(y + h)}H${f(x + b)}A${f(b)} ${f(b)} 0 0 1 ${f(x)} ${f(y + h - b)}V${f(y + a)}A${f(a)} ${f(a)} 0 0 1 ${f(x + a)} ${f(y)}Z`;
    };
    return {
        body: bodyD(),
        pocket: roundD(X(-hw), Y(WAL.mouth), 2 * hw * k, (hh - WAL.mouth) * k, WAL.corner * k, [0, 0, 1, 1]),
        flap,
        stitches,
        snap: [X(0), Y(WAL.snapY)],
        /** Where the snap's other half sits on the lining, once the flap is turned up. */
        stud: [X(0), Y(2 * WAL.hinge - WAL.snapY)],
        X,
        Y,
    };
}
const SMALL_REG = [2.2, 1.6];

/* ---- beat 1: the unit. Three small plain discs in the warm ink, each on a lattice node round the clearing, at the
   size of the wrapper's own warm node: uneven angles and distances, and never two level on either side of the mark ---- */
const UNIT_R = 6.4;
const units = [[262, 150], [345, 128], [128, 160]].map(([deg, rad], i) => {
    const a = (deg * Math.PI) / 180, tx = CX + rad * Math.cos(a), ty = CY + rad * Math.sin(a);
    const n = mesh.nodes.filter(p => inFrame(p.x, p.y, -16)).sort((p, q) => Math.hypot(p.x - tx, p.y - ty) - Math.hypot(q.x - tx, q.y - ty))[0];
    // A plain disc in the warm ink, as the point that runs in beat 3 and the fee are: no ring, no sign on it.
    draw(`unit${i + 1}`, pad([n.x - UNIT_R - 0.5, n.y - UNIT_R - 0.5, 2 * UNIT_R + 1, 2 * UNIT_R + 1]), `<circle cx="${f(n.x)}" cy="${f(n.y)}" r="${UNIT_R}" fill="${C.warm}"/>`);
    return { x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10 };
});

/* ---- beat 2: your wallet, large, at the foot of the frame. The flap turns up about its hinge and shows its lining;
   the key rises out of the pocket; its copy, printed as dots alone, comes out from behind it and is tucked into the
   pocket beside it. Nothing leaves the wallet ---- */
const BIG = { cx: 180, cy: 352, k: 3 };
const BED = 6;
{
    const { cx, cy, k } = BIG, w = walletD(cx, cy, k), c = walletD(cx, cy, k, FREG);
    const hw = WAL.hw, left = w.X(-hw), width = 2 * hw * k;
    const hinge = w.Y(WAL.hinge), mouth = w.Y(WAL.mouth), bottom = w.Y(-WAL.hinge);
    // The lining of the flap, turned up: blue dots on clear paper, a seam of cyan stitches, edged by both plates; the
    // snap's other half, a stud, at its tip.
    {
        const shape = w.flap(-1), top = w.Y(WAL.hinge - (WAL.tip - WAL.hinge));
        const lining = screen(5.6, 62, (x, y) => (y > top - 4 && y < hinge + 2 && x > left - 2 && x < left + width + 2 ? 1.3 : 0));
        const [sx, sy] = w.stud, sr = 2.2 * k;
        draw(
            'wlining',
            pad([left - BED, top - BED, width + 2 * BED + FREG[0], hinge - top + BED]),
            `<defs><clipPath id="wl"><path d="${shape}"/></clipPath></defs>` +
                `<path d="${shape}" fill="${C.paper}" stroke="${C.paper}" stroke-width="${2 * BED}" stroke-linejoin="round"/>` +
                `<g clip-path="url(#wl)">${dots(lining, C.blue)}</g>` +
                dots(w.stitches(-1, 3.4, 2.4).map(p => ({ ...p, r: 1.15 })), C.cyan) +
                `<path d="${c.flap(-1)}" fill="none" stroke="${C.cyan}" stroke-width="3.2"/><path d="${shape}" fill="none" stroke="${C.deep}" stroke-width="3.2"/>` +
                `<circle cx="${f(sx)}" cy="${f(sy)}" r="${f(sr + 3)}" fill="${C.paper}"/>` + overprint('ws', circleD(sx + REG[0], sy + REG[1], sr), circleD(sx, sy, sr)),
        );
    }
    // The body's inside, on its bed of clear paper: paper, a cyan screen as shade under the hinge, edged by both plates.
    {
        const shade = screen(4.6, 30, (x, y) => (y > hinge && y < mouth + 4 ? 1.6 * clamp(1 - (y - hinge) / 46) : 0));
        const bed = roundD(left - BED, hinge, width + 2 * BED, bottom - hinge + BED, WAL.corner * k + BED, [0, 0, 1, 1]);
        draw(
            'wback',
            pad([left - BED, hinge, width + 2 * BED + FREG[0], bottom - hinge + BED + FREG[1]]),
            `<defs><clipPath id="wb"><path d="${w.body}"/></clipPath></defs><path d="${bed}" fill="${C.paper}"/>` +
                `<g clip-path="url(#wb)">${dots(shade, C.cyan, REG)}</g>` +
                `<path d="${c.body}" fill="none" stroke="${C.cyan}" stroke-width="3.2"/><path d="${w.body}" fill="none" stroke="${C.deep}" stroke-width="3.2"/>` +
                lines([[{ x: w.X(-hw + WAL.top), y: hinge }, { x: w.X(hw - WAL.top), y: hinge }]], C.deep, 3.2),
        );
    }
    // The pocket's front: both plates, with a cyan screen coming up towards its lower right, and its mouth's edge.
    {
        const grit = screen(5.4, 30, (x, y) => (y > mouth && y < bottom + 4 ? 1.9 * clamp((x - w.X(-30) + (y - mouth) * 1.2) / 300) : 0));
        draw(
            'wpocket',
            pad([left, mouth, width + FREG[0], bottom - mouth + FREG[1]]),
            overprint('wp', c.pocket, w.pocket) + `<g clip-path="url(#wp)">${dots(grit, C.cyan, [0, 0], 0.7)}</g>` + lines([[{ x: left + 1.5, y: mouth + 2.4 }, { x: left + width - 1.5, y: mouth + 2.4 }]], C.cyan, 2.4),
        );
    }
    // The flap, closed: the cyan plate, the blue plate's edge a little off it, a seam of blue stitches. Its box's top
    // edge is the hinge: it folds up over it.
    {
        const shape = w.flap(1), tip = w.Y(WAL.tip);
        draw(
            'wflap',
            pad([left - 2, hinge, width + 4 + FREG[0], tip - hinge + 2 + FREG[1]]),
            `<path d="${c.flap(1)}" fill="${C.cyan}"/><path d="${shape}" fill="none" stroke="${C.blue}" stroke-width="2.4"/>` + dots(w.stitches(1, 3.4, 2.4).map(p => ({ ...p, r: 1.15 })), C.blue),
        );
    }
    // The snap, in the warm ink, on a deep rim: this wallet holds eCash. On the flap's tip while it is closed, on the
    // pocket's front once it is turned up.
    {
        const [x, y] = w.snap, rim = WAL.rim * k, dot = WAL.snap * k;
        draw('clasp', pad([x - rim - 1, y - rim - 1, 2 * rim + 2 + REG[0], 2 * rim + 2 + REG[1]]), `<circle cx="${f(x + REG[0])}" cy="${f(y + REG[1])}" r="${f(rim)}" fill="${C.cyan}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(rim)}" fill="${C.deep}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(dot)}" fill="${C.warm}"/>`);
    }
}

/** The key: a ring for a bow, a straight shank, two teeth of different lengths. Printed like the struts. */
const KEYS = { bow: 22, hole: 9, len: 176, shank: 13, teeth: [[124, 13, 18], [146, 11, 12]] };
const KEY = { x: 88, y: 289 };
/** Where the copy rests once tucked in beside the key: lower, to the right, half in the pocket. */
const COPY = { x: 30, y: 32 };
function keyD(x, y) {
    const { bow, hole, len, shank, teeth } = KEYS;
    return circleD(x, y, bow) + holeD(x, y, hole) + roundD(x + bow - 2, y - shank / 2, len - bow + 2, shank, 2.5, [0, 1, 1, 0]) + teeth.map(([at, w, h]) => roundD(x + at, y + shank / 2 - 1, w, h + 1, 2, [0, 0, 1, 1])).join('');
}
const inKey = (x0, y0) => (px, py) => {
    const { bow, hole, len, shank, teeth } = KEYS, d = Math.hypot(px - x0, py - y0);
    return (d < bow - 0.8 && d > hole + 0.8) || (px > x0 + bow - 1 && px < x0 + len - 0.8 && Math.abs(py - y0) < shank / 2 - 0.8) || teeth.some(([at, w, h]) => px > x0 + at + 0.8 && px < x0 + at + w - 0.8 && py > y0 && py < y0 + shank / 2 + h - 0.8);
};
const KEY_BOX = pad([KEY.x - KEYS.bow - 1, KEY.y - KEYS.bow - 1, KEYS.len + KEYS.bow + 2 + FREG[0], 2 * KEYS.bow + 2 + FREG[1]]);
draw('key', KEY_BOX, overprint('k', keyD(KEY.x + FREG[0], KEY.y + FREG[1]), keyD(KEY.x, KEY.y)));
// Its copy: the same key printed as a screen of blue dots alone, lighter than the key, plainly the same key. Drawn
// where the key is; it rests beside it.
draw('copy', KEY_BOX, dots(screen(3.3, 30, (x, y) => (inKey(KEY.x, KEY.y)(x, y) ? 1.35 : 0)), C.blue));

/* ---- beats 3 and 4: your wallet in the bottom left dot field, another in the top right one, the lattice between.
   The point runs one straight line from the one snap to the other, through the empty clearing ---- */
const SMALL_K = 1.1;
const A = { x: 82, y: 352 }, B = { x: 280, y: 92 };
/** A small wallet, closed, on its bed of clear paper; its snap empty (paper in a deep rim) until the warm ink is on it. */
function smallWallet(name, cx, cy) {
    const k = SMALL_K, w = walletD(cx, cy, k), c = walletD(cx, cy, k, SMALL_REG);
    const hw = WAL.hw, hh = -WAL.hinge;
    const bed = roundD(w.X(-hw) - 5, w.Y(-hh) - 5, 2 * hw * k + 10, 2 * hh * k + 10, WAL.corner * k + 5);
    const inner =
        `<path d="${bed}" fill="${C.paper}"/>` +
        overprint(name, c.body, w.body) +
        `<path d="${c.flap(1)}" fill="${C.cyan}"/><path d="${w.flap(1)}" fill="none" stroke="${C.blue}" stroke-width="1.3"/>` +
        `<circle cx="${f(w.snap[0])}" cy="${f(w.snap[1])}" r="${f(SNAP_S + 1.6)}" fill="${C.deep}"/><circle cx="${f(w.snap[0])}" cy="${f(w.snap[1])}" r="${f(SNAP_S)}" fill="${C.paper}"/>`;
    draw(name, pad([w.X(-hw) - 5, w.Y(-hh) - 5, 2 * hw * k + 10 + SMALL_REG[0], 2 * hh * k + 10 + SMALL_REG[1]]), inner);
    return w.snap;
}
/** The small snap's warm dot: large enough to show at a phone's size. */
const SNAP_S = 5;
const sa = smallWallet('walleta', A.x, A.y), sb = smallWallet('walletb', B.x, B.y);
const warmSnap = (name, [x, y]) => draw(name, pad([x - SNAP_S - 0.5, y - SNAP_S - 0.5, 2 * SNAP_S + 1, 2 * SNAP_S + 1]), `<circle cx="${f(x)}" cy="${f(y)}" r="${SNAP_S}" fill="${C.warm}"/>`);
warmSnap('claspa', sa);
warmSnap('claspb', sb);
const P0 = { x: sa[0], y: sa[1] }, P1 = { x: sb[0], y: sb[1] };
const LINE = pad([P0.x - 2, P1.y - 2, P1.x - P0.x + 4, P0.y - P1.y + 4]);
draw('trail', LINE, `<path d="M${f(P0.x)} ${f(P0.y)}L${f(P1.x)} ${f(P1.y)}" fill="none" stroke="${C.warm}" stroke-width="2.2"/>`);
draw('mover', pad([P0.x - 9, P0.y - 9, 18, 18]), `<circle cx="${f(P0.x)}" cy="${f(P0.y)}" r="8" fill="${C.warm}"/>`);
// The fee: a very small disc leaves the point near the middle of the clearing and settles on the nearest lattice node
// at its rim.
const SPLIT = 0.45;
const PS = { x: P0.x + (P1.x - P0.x) * SPLIT, y: P0.y + (P1.y - P0.y) * SPLIT };
const offLine = p => Math.abs((P1.x - P0.x) * (p.y - P0.y) - (P1.y - P0.y) * (p.x - P0.x)) / Math.hypot(P1.x - P0.x, P1.y - P0.y);
const alongLine = p => ((p.x - P0.x) * (P1.x - P0.x) + (p.y - P0.y) * (P1.y - P0.y)) / ((P1.x - P0.x) ** 2 + (P1.y - P0.y) ** 2);
// It drifts off the line, square to it and down to the right, to the first node at the clearing's rim.
const RUN_L = Math.hypot(P1.x - P0.x, P1.y - P0.y), AIM = { x: PS.x + ((P0.y - P1.y) / RUN_L) * 78, y: PS.y + ((P1.x - P0.x) / RUN_L) * 78 };
const FEE = mesh.nodes.filter(p => dist(p.x, p.y) > 100 && offLine(p) > 30).sort((p, q) => Math.hypot(p.x - AIM.x, p.y - AIM.y) - Math.hypot(q.x - AIM.x, q.y - AIM.y))[0];
if (!FEE) throw new Error('no lattice node for the fee');
draw('fee', pad([FEE.x - 5, FEE.y - 5, 10, 10]), `<circle cx="${f(FEE.x)}" cy="${f(FEE.y)}" r="4.4" fill="${C.warm}"/>`);

/** The box of some cells: their corners, the cyan plate's offset and a dot's reach, inside the canvas. */
function boxOf(cells, m) {
    const pts = cells.flat(), xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - m)), y0 = Math.max(0, Math.floor(Math.min(...ys) - m));
    const x1 = Math.min(W, Math.ceil(Math.max(...xs) + OREG[0] + m)), y1 = Math.min(H, Math.ceil(Math.max(...ys) + OREG[1] + m));
    return [x0, y0, x1 - x0, y1 - y0];
}

/* ---- beat 4: the network takes the payment in. The lattice closes over the clearing, first along the line, then
   the rest; the facets along the line take ink; the line itself is printed as a strut of the front plane, through
   two nodes, from snap to snap. One warm ring spreads once round the wallet that received ---- */
{
    const known = new Set(mesh.edges.map(([p, q]) => (p.k < q.k ? p.k + '|' + q.k : q.k + '|' + p.k)));
    const knownNodes = new Set(mesh.nodes.map(p => p.k));
    const kept = new Set(mesh.cells);
    // The clearing's own cells: those the wrapper left out round the hero, inside the lattice's band.
    const clearing = mesh.all.filter(c => !kept.has(c) && dist(c.m.x, c.m.y) < 128 && Math.abs(band(c.m.x, c.m.y)) < 168);
    const near = c => offLine(c.m) < 34 && alongLine(c.m) > 0.04 && alongLine(c.m) < 0.96;
    const waves = [clearing.filter(near), clearing.filter(c => !near(c))];
    const drawn = new Set(known), drawnNodes = new Set(knownNodes);
    waves.forEach((cells, i) => {
        const edges = [], nodes = [];
        for (const c of cells)
            for (let j = 0; j < 3; j++) {
                const p = c[j], q = c[(j + 1) % 3], key = p.k < q.k ? p.k + '|' + q.k : q.k + '|' + p.k;
                if (!drawn.has(key)) drawn.add(key), edges.push([p, q]);
                if (!drawnNodes.has(p.k)) drawnNodes.add(p.k), nodes.push({ x: p.x, y: p.y, r: 1.2 + 2.6 * clamp(dist(p.x, p.y) / 280) * 0.85 });
            }
        const s = lines(edges, C.cyan, 1, REG, 0.8) + dots(nodes, C.cyan, REG, 0.8) + lines(edges, C.blue, 1) + dots(nodes, C.blue);
        draw(`fill${i + 1}`, boxOf(cells, 4), s);
    });
    // Ink on the facets the line crosses, in the clearing: flat cyan, cyan and blue screens, a few printed with both
    // plates. The ink stays.
    {
        const byNear = clearing.filter(c => offLine(c.m) < 26 && alongLine(c.m) > 0.08 && alongLine(c.m) < 0.92).sort((a, b) => alongLine(a.m) - alongLine(b.m));
        const flat = byNear.filter((_, j) => j % 4 === 0), fine = byNear.filter((_, j) => j % 4 === 1), blue = byNear.filter((_, j) => j % 4 === 2), deep = byNear.filter((_, j) => j % 4 === 3);
        draw('pathink', boxOf(byNear, 4), facets(flat, C.cyan, REG) + dots(halftone(fine, 3.3, 30, 0.95), C.cyan, REG) + dots(halftone(blue, 4.6, 62, 1.15), C.blue) + overprint('fo', polyD(deep, OREG), polyD(deep)));
    }
    // The strut: both plates, deep with a cyan edge on one side and a blue one on the other, as the front plane's.
    const sw = 11, nx = (-(P1.y - P0.y) / RUN_L) * (sw / 2), ny = ((P1.x - P0.x) / RUN_L) * (sw / 2);
    const band2 = ([ox, oy]) => `M${f(P0.x + nx + ox)} ${f(P0.y + ny + oy)}L${f(P1.x + nx + ox)} ${f(P1.y + ny + oy)}L${f(P1.x - nx + ox)} ${f(P1.y - ny + oy)}L${f(P0.x - nx + ox)} ${f(P0.y - ny + oy)}Z`;
    draw('strut', pad([P0.x - sw, P1.y - sw, P1.x - P0.x + 2 * sw + FREG[0], P0.y - P1.y + 2 * sw + FREG[1]]), overprint('st', band2(FREG), band2([0, 0])));
    // Its two nodes, where it passes through the lattice: they close on it last.
    [[0.3, 15], [0.7, 11.5]].forEach(([t, rr], i) => {
        const x = P0.x + (P1.x - P0.x) * t, y = P0.y + (P1.y - P0.y) * t;
        draw(`rivet${i + 1}`, pad([x - rr - 1, y - rr - 1, 2 * rr + 2 + FREG[0], 2 * rr + 2 + FREG[1]]), overprint(`rv${i}`, circleD(x + FREG[0], y + FREG[1], rr), circleD(x, y, rr)));
    });
}
// One warm ring, once, round the wallet that receives.
draw('echo', pad([P1.x - 50, P1.y - 50, 100, 100]), `<circle cx="${f(P1.x)}" cy="${f(P1.y)}" r="48" fill="none" stroke="${C.warm}" stroke-width="2.4"/>`);

/* ---- write the story's folder ---- */
for (const name of [...SHARED, ...own]) writeFileSync(join(OUT, `${name}.svg`), made.get(name));
const report = Object.fromEntries([...SHARED, ...own].map(n => [n, boxes[n]]));
console.log(JSON.stringify({ boxes: report, units, big: BIG, key: KEY, copy: COPY, fee: { x: Math.round(FEE.x * 10) / 10, y: Math.round(FEE.y * 10) / 10, from: { x: Math.round(PS.x * 10) / 10, y: Math.round(PS.y * 10) / 10 } }, line: { from: P0, to: P1 } }));
