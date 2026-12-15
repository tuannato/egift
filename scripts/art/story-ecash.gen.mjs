// Generator for the pictures of the eCash story (src/stories/beats-ecash.ts): the same two-ink print as the
// wrapper `ecash`, and the same network, told in five beats.
// The first part is the wrapper's own generator (scripts/art/ecash.gen.mjs), step for step and with the same
// random numbers, so the lattice, its nodes and its facets are exactly the wrapper's: the pictures the story shares
// with the wrapper are drawn again here and must come out byte for byte as they are in public/wrappers/ecash/ (the
// script stops if one does not). The story keeps a copy of each it uses in its own folder.
// The second part draws the story's own pictures on that geometry: the coin, the wrapper's disc made small (the
// official mark in its blue gradient on a paper face inside a deep-navy rim); one bifold wallet seen flat from the
// front (each leaf open, the slots of the right one, the front once closed); your key with a plain bow, and two
// seals, each a solid disc with its owner's key on it; each wallet closed whole, with its seal; what makes a character
// stand out (a wide clearing of paper, a narrow bed of paper, a halftone shadow, a deep plate off its edge); the states
// of the network (a glow on its nodes, the lattice fully inked as one picture, a veil of paper); the lane's two dotted
// rails, the straight line from one wallet to another and the fee; the lattice that closes over the clearing, the ink
// along the line, the line printed as a strut with its two nodes, and one ring; the halo's outer band and a glint.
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
/** Random numbers of the story's own, so the wrapper's are never drawn from here. */
const rs = rng(1215);

/** A rectangle with rounded corners, drawn clockwise; `corners` says which are round: tl, tr, br, bl. */
function roundD(x, y, w, h, rr, corners = [1, 1, 1, 1]) {
    const [a, b, c, d] = corners.map(k => (k ? rr : 0));
    const arc = (k, ex, ey) => (k ? `A${f(k)} ${f(k)} 0 0 1 ${f(ex)} ${f(ey)}` : '');
    return `M${f(x + a)} ${f(y)}H${f(x + w - b)}${arc(b, x + w, y + b)}V${f(y + h - c)}${arc(c, x + w - c, y + h)}H${f(x + d)}${arc(d, x, y + h - d)}V${f(y + a)}${arc(a, x + a, y)}Z`;
}
const seg = (a, b, step) => {
    const n = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / step));
    return Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }));
};
/** A rectangle with a radius of its own at each corner (tl, tr, br, bl), drawn clockwise. */
function cornersD(x, y, w, h, [a, b, c, d]) {
    const arc = (k, ex, ey) => (k ? `A${f(k)} ${f(k)} 0 0 1 ${f(ex)} ${f(ey)}` : '');
    return `M${f(x + a)} ${f(y)}H${f(x + w - b)}${arc(b, x + w, y + b)}V${f(y + h - c)}${arc(c, x + w - c, y + h)}H${f(x + d)}${arc(d, x, y + h - d)}V${f(y + a)}${arc(a, x + a, y)}Z`;
}
/** A shape moved by an offset: the other plate, printed a little off register. */
const moved = (d, [ox, oy]) => `<path d="${d}" fill="${C.cyan}" transform="translate(${ox} ${oy})"/>`;

/* ---- how a character stands out from the network: four things printed under it, never a blur.
   A wide clearing of paper round it, a picture of its own laid under the front plane, so the lattice steps back from
   it: an ellipse of paper, nearly solid near it and fading out (never over the deep ink of the front plane, which a
   veil of paper would turn grey-violet). A narrow bed of clear paper hugging its outline, so nothing runs into it.
   Its shadow on the paper, in the deep ink, as a halftone: the silhouette moved down and to the right, the dots largest
   inside it and smaller out past its edge, so the shadow is soft. And a deep plate a little off its own edge, below
   and to the right, so its outline is firm on any ground ---- */
/** A soft clearing of paper: solid to `knee` of the ellipse's radii, then fading to nothing at its edge. */
function paperHalo(id, cx, cy, rx, ry, knee = 0.7, alpha = 0.95) {
    const at = k => f(knee + (1 - knee) * k);
    const stop = (o, a) => `<stop offset="${o}" stop-color="${C.paper}" stop-opacity="${a}"/>`;
    return (
        `<defs><radialGradient id="${id}">${stop(0, alpha)}${stop(f(knee), alpha)}${stop(at(0.35), f(alpha * 0.72))}${stop(at(0.7), f(alpha * 0.3))}${stop(1, 0)}</radialGradient></defs>` +
        `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="url(#${id})"/>`
    );
}
/** Signed distance from a rounded rectangle `b` (centre, half sizes, one corner radius): negative inside. */
const sdBox = (x, y, b) => {
    const qx = Math.abs(x - b.cx) - (b.hw - b.r), qy = Math.abs(y - b.cy) - (b.hh - b.r);
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - b.r;
};
const SHADOW = { off: [6, 8], soft: 11, r: 1.35, opacity: 0.7 };
/** The halftone shadow of the rounded rectangle `b`, only where `b` itself leaves it in view and `keep` allows. */
function shadow(b, keep = () => true) {
    const s = { ...b, cx: b.cx + SHADOW.off[0], cy: b.cy + SHADOW.off[1] };
    const pts = screen(3.1, 45, (x, y) => (sdBox(x, y, b) < -1.5 || !keep(x, y) ? 0 : SHADOW.r * clamp(0.55 - sdBox(x, y, s) / SHADOW.soft)));
    return dots(pts, C.deep, [0, 0], SHADOW.opacity);
}
/** The deep plate under a shape, a little off it below and to the right. */
const UNDER = [1.7, 2.3];
const underPlate = d => `<path d="${d}" fill="${C.deep}" transform="translate(${UNDER[0]} ${UNDER[1]})"/>`;
/** The bed of clear paper hugging a shape's outline, this wide. */
const BED_W = 4.5;
const bedOf = d => `<path d="${d}" fill="${C.paper}" stroke="${C.paper}" stroke-width="${2 * BED_W}" stroke-linejoin="round"/>`;

/* ---- the wallet: one bifold wallet, seen flat from the front, landscape (1.25 to 1), printed as the network is: its
   leather in the cyan plate with the blue plate's edge a little off it, a dashed seam of blue stitches inside its
   edge, a lining of clear paper shaded by a cyan screen under its top edge. Drawn once, open and large as beat 2 has
   it (the right leaf at x 180..330, the left leaf at 30..180, the fold between them); the other beats draw the same
   pictures into boxes scaled from these. Closed, the left leaf lies over the right one: the front's fold side has
   rounder corners, and on the open side the right leaf's edge shows beside the front's, two edges. No snap, flap,
   zip or handle. Inside, stitched slots for cards at uneven heights, all empty. Under each leaf, its clearing of
   paper, its shadow and its deep plate ---- */
const LEAF = { x: 180, y: 235, w: 150, h: 120 };
/** The corners: round on the fold side, small on the open side. */
const FOLD_R = 11, OPEN_R = 4.5;
/** The front, once closed, is this much narrower on the open side, so the leaf behind it shows its edge there. */
const SHOW = 3.5;
/** The lining's inset; the seam's. */
const MARGIN = 8, SEAM = 4.2;
/** The slots' mouths, measured from the leaf's top: uneven, the lower ones in front. */
const SLOTS_R = [64, 86], SLOTS_L = [40, 61, 85];
/** How far the left leaf's leather runs on past the fold, under nothing: the open wallet's two leaves meet with no notch. */
const PAST = 8;
/** A leaf's clearing of paper: solid a little past its edge, gone this far out (radii of the ellipse). */
const HALO = { knee: 0.7, rx: (LEAF.w / 2 + 6) / 0.7, ry: (LEAF.h / 2 + 6) / 0.7 };

const rightD = cornersD(LEAF.x, LEAF.y, LEAF.w, LEAF.h, [FOLD_R, OPEN_R, OPEN_R, FOLD_R]);
const leftD = cornersD(LEAF.x - LEAF.w, LEAF.y, LEAF.w + PAST, LEAF.h, [OPEN_R, FOLD_R, FOLD_R, OPEN_R]);
const frontD = cornersD(LEAF.x, LEAF.y, LEAF.w - SHOW, LEAF.h, [FOLD_R, OPEN_R, OPEN_R, FOLD_R]);
/** Each leaf as a rounded rectangle, for its shadow. */
const rightB = { cx: LEAF.x + LEAF.w / 2, cy: LEAF.y + LEAF.h / 2, hw: LEAF.w / 2, hh: LEAF.h / 2, r: 7 };
const leftB = { ...rightB, cx: LEAF.x - LEAF.w / 2 };
const haloBox = b => [b.cx - HALO.rx, b.cy - HALO.ry, 2 * HALO.rx, 2 * HALO.ry];
/** Leather: the cyan plate a little off the blue plate's edge. */
const leather = (d, edge = 2.4) => moved(d, REG) + `<path d="${d}" fill="none" stroke="${C.blue}" stroke-width="${edge}"/>`;
/** A dashed seam of blue stitches along a path. */
const seam = (d, w = 1.3, dash = '4.2 3') => `<path d="${d}" fill="none" stroke="${C.blue}" stroke-width="${w}" stroke-dasharray="${dash}" stroke-linecap="round"/>`;
/** The inside of a leaf from x0, w wide: its lining, shaded under the top edge, and its seam. */
function lining(name, x0, w, corners) {
    const x = x0 + MARGIN, y = LEAF.y + MARGIN, lw = w - 2 * MARGIN, lh = LEAF.h - 2 * MARGIN;
    const d = cornersD(x, y, lw, lh, corners.map(k => Math.max(2, k - MARGIN + 2)));
    const shade = screen(4.4, 30, (px, py) => (px > x - 2 && px < x + lw + 2 && py > y - 2 && py < y + lh ? 1.55 * clamp(1 - (py - y) / 46) : 0));
    const s = SEAM;
    return (
        seam(cornersD(x0 + s, LEAF.y + s, w - 2 * s, LEAF.h - 2 * s, corners.map(k => Math.max(1, k - s)))) +
        `<defs><clipPath id="${name}"><path d="${d}"/></clipPath></defs><path d="${d}" fill="${C.paper}"/>` +
        `<g clip-path="url(#${name})">${dots(shade, C.cyan, [0, 0], 0.85)}</g><path d="${d}" fill="none" stroke="${C.deep}" stroke-width="1.2"/>`
    );
}
/** The slots for cards inside a leaf from x0, w wide: each from its mouth to the lining's foot, the lower in front. */
function slots(x0, w, mouths) {
    const x = x0 + MARGIN - 2.5, sw = w - 2 * MARGIN + 5, foot = LEAF.y + LEAF.h - MARGIN + 2;
    return mouths
        .map(m => {
            const y = LEAF.y + m, d = cornersD(x, y, sw, foot - y, [0, 0, 4, 4]);
            return leather(d, 1.6) + lines([[{ x: x + 1, y }, { x: x + sw - 1, y }]], C.deep, 1.8) + seam(`M${f(x + 4)} ${f(y + 4)}H${f(x + sw - 4)}`, 1.1, '3.4 2.6');
        })
        .join('');
}
/** The front, closed: the left leaf's outer face, lying over the right leaf. Its seam runs all round; a cyan screen
 *  shades the rounder fold side, and a blue screen comes up towards its lower right, the print's own shading. */
function frontFace(k) {
    const R = LEAF;
    const inFace = (px, py) => px > R.x && px < R.x + R.w - SHOW && py > R.y && py < R.y + R.h;
    const fold = screen(3.6, 30, (px, py) => (inFace(px, py) ? 1.5 * clamp(1 - (px - R.x) / 24) : 0));
    const grit = screen(4.6, 62, (px, py) => (inFace(px, py) ? 1.25 * clamp((px - R.x + (py - R.y) * 1.4 - 150) / 120) : 0));
    return (
        moved(frontD, REG) +
        `<defs><clipPath id="fr${k}"><path d="${frontD}"/></clipPath></defs><g clip-path="url(#fr${k})">${dots(fold, C.blue, [0, 0], 0.6)}${dots(grit, C.blue, [0, 0], 0.5)}</g>` +
        `<path d="${frontD}" fill="none" stroke="${C.blue}" stroke-width="2.4"/>` +
        seam(cornersD(R.x + 5.5, R.y + 5.5, R.w - SHOW - 11, R.h - 11, [FOLD_R - 4, OPEN_R - 4, OPEN_R - 4, FOLD_R - 4]))
    );
}
/** Under a leaf, open or closed: its bed of paper, then its shadow on it. */
const under = (d, b) => bedOf(d) + shadow(b);
/** A leaf's picture reaches as far as its bed and its shadow do. */
const leafReach = b => {
    const reach = SHADOW.soft * 0.55 + SHADOW.r;
    const x0 = b.cx - b.hw - BED_W - 1, y0 = b.cy - b.hh - BED_W - 1;
    return [x0, y0, b.cx + b.hw + SHADOW.off[0] + reach + 1 - x0, b.cy + b.hh + SHADOW.off[1] + reach + 1 - y0];
};
{
    const R = LEAF;
    // The right leaf, open: its ground, its leather, its lining. The key stands in it; the slots are drawn over the key.
    draw('rinside', pad(leafReach(rightB)), under(rightD, rightB) + underPlate(rightD) + leather(rightD) + lining('lr', R.x, R.w, [FOLD_R, OPEN_R, OPEN_R, FOLD_R]));
    draw('rslots', pad([R.x + MARGIN - 4, R.y + SLOTS_R[0] - 2, R.w - 2 * MARGIN + 8 + REG[0], R.h - SLOTS_R[0] - MARGIN + 5 + REG[1]]), slots(R.x, R.w, SLOTS_R));
    // The left leaf, open: the same, its slots at other heights, and the fold where it meets the right leaf. It folds
    // over about the fold, so its box's right part runs on past it. Its ground stops at the fold, so it never lies
    // over the right leaf.
    const L = R.x - R.w;
    const hb = leafReach(leftB);
    draw(
        'linside',
        pad([hb[0], hb[1], R.x + PAST + REG[0] + 1 - hb[0], hb[3]]),
        `<defs><clipPath id="lb"><path d="M${f(hb[0] - 2)} ${f(hb[1] - 2)}H${R.x}V${f(hb[1] + hb[3] + 2)}H${f(hb[0] - 2)}Z"/></clipPath></defs>` +
            `<g clip-path="url(#lb)">${under(leftD, leftB)}${underPlate(leftD)}</g>` +
            leather(leftD) + lining('ll', L, R.w, [OPEN_R, FOLD_R, FOLD_R, OPEN_R]) + slots(L, R.w, SLOTS_L) + lines([[{ x: R.x, y: R.y + 2 }, { x: R.x, y: R.y + R.h - 2 }]], C.blue, 1.4),
    );
    // The front, closed.
    draw('wouter', pad([R.x - 1, R.y - 1, R.w - SHOW + 2 + REG[0], R.h + 2 + REG[1]]), frontFace(1));
    // A closed wallet's wide clearing of paper, as a picture of its own: it lies under the front plane (and under the
    // line between two wallets).
    draw('ground', pad(haloBox(rightB)), paperHalo('hg', rightB.cx, rightB.cy, HALO.rx, HALO.ry, HALO.knee));
}

/* ---- the key and the seal. Your open wallet holds your key, standing in the right leaf, its bow a plain ring above
   the leaf's top edge; it goes into the pocket before the wallet is closed. Closed, a wallet shows only its seal: a
   solid round seal in the middle of its front, its owner's key drawn on it, slanted. Yours is a navy seal with the key
   in clear paper; theirs the other way round, a paper seal with a navy key. No letters, no padlock, no keyhole ---- */
const BOW = { R: 19, hole: 8 };
/** The plain ring, its outer edge clockwise and its hole the other way round, so the hole stays open. */
const ringD = (cx, cy) => `M${f(cx)} ${f(cy - BOW.R)}A${BOW.R} ${BOW.R} 0 0 1 ${f(cx)} ${f(cy + BOW.R)}A${BOW.R} ${BOW.R} 0 0 1 ${f(cx)} ${f(cy - BOW.R)}Z` + circleD(cx, cy, BOW.hole);
/** A key standing up, its bow's centre at x, y: the ring, a collar, the shank `len` long, two teeth. */
const KEY = { shank: 11, len: 92, collar: [17, 5], teeth: [[22, 9, 10], [36, 6, 8]] };
function keyD(cx, cy, [ox, oy] = [0, 0], len = KEY.len) {
    const x = cx + ox, y = cy + oy, top = y + BOW.R - 3, hw = KEY.shank / 2;
    return (
        ringD(x, y) +
        roundD(x - KEY.collar[0] / 2, top + 1, KEY.collar[0], KEY.collar[1], 1.5) +
        roundD(x - hw, top, KEY.shank, len, 3, [0, 0, 1, 1]) +
        KEY.teeth.map(([at, w, h]) => roundD(x + hw - 1, top + at, w + 1, h, 1.5, [0, 1, 1, 0])).join('')
    );
}
/** Your key's bow sits above the right leaf's top edge, near the fold. */
const KEY_A = { x: LEAF.x + 0.3 * LEAF.w, y: LEAF.y - 7 };
/** The seal: in the middle of the closed front, its diameter 45 % of the wallet's height. */
const SEAL = { x: LEAF.x + (LEAF.w - SHOW) / 2, y: LEAF.y + LEAF.h / 2, R: 27 };
/** The key on the seal: shorter in the shank, scaled to lie across the seal, slanted, its bow to the upper left. */
const SEAL_KEY = { len: 58, scale: 0.46, turn: -45 };
/** The seal stands a little off the front: its shadow, below and to the right, in the other plate. */
const EMBOSS = [1.6, 1.6];
/** Clear paper behind the bow where it stands above the leaf, so the lattice's lines stay off it. */
function bowBed(id, at) {
    return `<defs><clipPath id="${id}"><path d="M${f(at.x - 40)} ${f(at.y - 40)}H${f(at.x + 40)}V${f(LEAF.y)}H${f(at.x - 40)}Z"/></clipPath></defs><circle cx="${f(at.x)}" cy="${f(at.y)}" r="${BOW.R + 4}" fill="${C.paper}" clip-path="url(#${id})"/>`;
}
const keyBox = at => pad([at.x - BOW.R - 5, at.y - BOW.R - 5, BOW.R + 5 + KEY.shank / 2 + 11 + REG[0] + FREG[0], BOW.R + KEY.len + 5 + FREG[1]]);
const keyA = () => bowBed('kb', KEY_A) + overprint('k', keyD(KEY_A.x, KEY_A.y, FREG), keyD(KEY_A.x, KEY_A.y));
// The key on the seal: drawn with its middle (from the bow's top to the shank's end) at 0, 0, then scaled and turned
// onto the seal's centre.
const emblemD = keyD(0, -(SEAL_KEY.len - 3) / 2, [0, 0], SEAL_KEY.len);
const emblem = ink => `<path d="${emblemD}" fill="${ink}" transform="translate(${f(SEAL.x)} ${f(SEAL.y)}) rotate(${SEAL_KEY.turn}) scale(${SEAL_KEY.scale})"/>`;
const sealBox = pad([SEAL.x - SEAL.R - 2, SEAL.y - SEAL.R - 2, 2 * SEAL.R + 4 + EMBOSS[0], 2 * SEAL.R + 4 + EMBOSS[1]]);
const sealDisc = (shadowInk, ink, edge) =>
    `<circle cx="${f(SEAL.x + EMBOSS[0])}" cy="${f(SEAL.y + EMBOSS[1])}" r="${SEAL.R}" fill="${shadowInk}"/>` +
    `<circle cx="${f(SEAL.x)}" cy="${f(SEAL.y)}" r="${edge ? SEAL.R - 0.9 : SEAL.R}" fill="${ink}"${edge ? ` stroke="${edge}" stroke-width="1.8"` : ''}/>`;
const sealA = () => sealDisc(C.blue, C.deep) + emblem(C.paper);
const sealB = () => sealDisc(C.blue, C.paper, C.deep) + emblem(C.deep);
draw('key', keyBox(KEY_A), keyA());
draw('seal', sealBox, sealA());
{
    // Each wallet closed whole, for beats 3 and 4: its bed and shadow, the right leaf's deep plate and leather, the
    // front and its seal.
    const body = under(rightD, rightB) + underPlate(rightD) + leather(rightD) + frontFace(2);
    draw('walleta', pad(leafReach(rightB)), body + sealA());
    draw('walletb', pad(leafReach(rightB)), body + sealB());
}

/* ---- the coin: the official mark in its own blue gradient, untouched, on a face of clear paper inside a deep-navy
   rim, as the wrapper's paper disc carries it. The face is 1.63 times the mark's width, the wrapper's own ratio, so the
   rim never comes near the mark. A narrow bed of clear paper round it, fading at its edge. Drawn once, 22 units in radius; every beat
   scales it ---- */
const COIN = { x: 285, y: 140, R: 22 };
/** The paper face, of the coin's radius; the rest is its rim. The clearing reaches this far past the rim. */
const FACE = 0.8, COIN_CLEAR = 6;
{
    const { x, y, R } = COIN, face = FACE * R, w = (2 * face) / 1.63, s = w / 226.37, h = 253.53 * s;
    const mx = x - w / 2, my = y - h / 2, HR = R + COIN_CLEAR, k = R / HR;
    const stop = (o, a) => `<stop offset="${f(o)}" stop-color="${C.paper}" stop-opacity="${a}"/>`;
    draw(
        'coin',
        pad([x - HR, y - HR, 2 * HR, 2 * HR]),
        `<defs><radialGradient id="cc">${stop(0, 1)}${stop(k + (1 - k) * 0.45, 1)}${stop(k + (1 - k) * 0.75, 0.5)}${stop(1, 0)}</radialGradient>${GRAD}</defs>` +
            `<circle cx="${f(x)}" cy="${f(y)}" r="${f(HR)}" fill="url(#cc)"/>` +
            overprint('cr', circleD(x + REG[0], y + REG[1], R), circleD(x, y, R)) +
            `<circle cx="${f(x)}" cy="${f(y)}" r="${f(face)}" fill="${C.paper}"/>` +
            `<path fill-rule="evenodd" fill="url(#ecash-blue)" transform="translate(${Math.round(mx * 100) / 100} ${Math.round(my * 100) / 100}) scale(${Math.round(s * 1e5) / 1e5})" d="${MARK_D}"/>`,
    );
}

/* ---- the network's nodes, glowing: a soft cyan glow round about half the lattice's nodes, larger on the larger nodes
   further out. Spread out from the clearing, it brings the network to life; drawn in towards it, it gathers there;
   once lit, it breathes ---- */
{
    const lit = mesh.nodes.filter(p => inFrame(p.x, p.y, -3) && rs() < 0.58).map(p => ({ x: p.x, y: p.y, g: 5 + 2.1 * p.r }));
    draw(
        'glow',
        [0, 0, W, H],
        `<defs><radialGradient id="g"><stop offset="0" stop-color="${C.cyan}" stop-opacity="0.62"/><stop offset="0.38" stop-color="${C.cyan}" stop-opacity="0.34"/><stop offset="1" stop-color="${C.cyan}" stop-opacity="0"/></radialGradient></defs>` +
            lit.map(p => `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="${f(p.g)}" fill="url(#g)"/>`).join(''),
    );
}
/* ---- the lattice split by ink. The deep ink is never shown faded or under a veil of paper (it turns lavender): where
   the lattice is faded or veiled, it is the lattice without its one deep facet, and that facet is a picture of its
   own, printed on whole. And the network fully inked, as one picture: that light lattice and the ink of its three
   passes, printed in the order the wrapper prints them; the last beat shows it whole, with the deep facet over the
   clearing round your wallet ---- */
{
    const inner = name => made.get(name).replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
    const mid = inner('mid');
    const deep = [...mid.matchAll(new RegExp(`<path d="([^"]*)" fill="${C.deep}" clip-path="url\\(#(\\w+)\\)"/>`, 'g'))];
    if (deep.length !== 1) throw new Error(`the lattice has ${deep.length} deep facets, not one`);
    const [whole, , id] = deep[0];
    const clip = new RegExp(`<clipPath id="${id}">.*?</clipPath>`).exec(mid)?.[0];
    if (!clip) throw new Error(`no clip ${id} for the deep facet`);
    const light = mid.replace(whole, '').replace(clip, '').replace('<defs></defs>', '');
    draw('midlight', [0, 0, W, H], light);
    // On the whole canvas, as the lattice is, so that it can move about the canvas's centre with it.
    draw('middeep', [0, 0, W, H], `<defs>${clip}</defs>${whole}`);
    draw('inked', [0, 0, W, H], light + ['lit1', 'lit2', 'lit3'].map(inner).join(''));
}

/* ---- beat 1: the unit. Four coins of the official mark, each on a lattice node round the clearing: uneven angles and
   distances, and never two level on either side of the mark ---- */
const UNIT_R = 18;
const units = [[255, 150], [345, 148], [148, 160], [62, 158]].map(([deg, rad]) => {
    const a = (deg * Math.PI) / 180, tx = CX + rad * Math.cos(a), ty = CY + rad * Math.sin(a);
    const n = mesh.nodes.filter(p => inFrame(p.x, p.y, -UNIT_R - 8)).sort((p, q) => Math.hypot(p.x - tx, p.y - ty) - Math.hypot(q.x - tx, q.y - ty))[0];
    return { x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10 };
});

/* ---- beats 3 and 4: your wallet, closed and sealed, low on the left; another, sealed with another key, high on the
   right; the clearing between. The coin leaves your wallet's mouth (its top edge, towards the open side) and runs one
   straight line to the other's mouth, between the two rails of a lane that opens across the clearing ---- */
/** Where the closed wallets stand: the closed wallet's top left corner, and its scale to beat 2's. */
const SMALL = 0.95;
const WA = { x: 16, y: 302 }, WB = { x: 202, y: 58 };
const P0 = { x: WA.x + 0.72 * LEAF.w * SMALL, y: WA.y }, P1 = { x: WB.x + 0.12 * LEAF.w * SMALL, y: WB.y };
const LINE = pad([P0.x - 2, P1.y - 2, P1.x - P0.x + 4, P0.y - P1.y + 4]);
draw('trail', LINE, `<path d="M${f(P0.x)} ${f(P0.y)}L${f(P1.x)} ${f(P1.y)}" fill="none" stroke="${C.warm}" stroke-width="2.2"/>`);
const RUN_L = Math.hypot(P1.x - P0.x, P1.y - P0.y);
/** Square to the line, to its right (down and to the right on the canvas). */
const NRM = { x: (P0.y - P1.y) / RUN_L, y: (P1.x - P0.x) / RUN_L };
/** The lane: two rails of the lattice's dots, this far either side of the line. Each opens from your wallet's end. */
const LANE = 13;
const rails = [-1, 1].map((side, i) => {
    const a = { x: P0.x + NRM.x * LANE * side, y: P0.y + NRM.y * LANE * side }, b = { x: P1.x + NRM.x * LANE * side, y: P1.y + NRM.y * LANE * side };
    const pts = seg(a, b, 5.2).map(p => ({ ...p, r: 1.25 }));
    const box = pad([Math.min(a.x, b.x) - 3, Math.min(a.y, b.y) - 3, Math.abs(b.x - a.x) + 6 + REG[0], Math.abs(b.y - a.y) + 6 + REG[1]]);
    draw(`lane${i + 1}`, box, dots(pts, C.cyan, REG, 0.8) + dots(pts, C.blue));
    return { from: { x: Math.round(a.x * 100) / 100, y: Math.round(a.y * 100) / 100 }, box };
});
// The fee: a very small plain disc leaves the coin near the middle of the clearing and settles on the nearest lattice
// node at its rim.
const SPLIT = 0.45;
const PS = { x: P0.x + (P1.x - P0.x) * SPLIT, y: P0.y + (P1.y - P0.y) * SPLIT };
const offLine = p => Math.abs((P1.x - P0.x) * (p.y - P0.y) - (P1.y - P0.y) * (p.x - P0.x)) / RUN_L;
const alongLine = p => ((p.x - P0.x) * (P1.x - P0.x) + (p.y - P0.y) * (P1.y - P0.y)) / RUN_L ** 2;
// It drifts off the line, square to it and down to the right, to the first node at the clearing's rim.
const AIM = { x: PS.x + NRM.x * 78, y: PS.y + NRM.y * 78 };
const FEE = mesh.nodes.filter(p => dist(p.x, p.y) > 100 && offLine(p) > 30).sort((p, q) => Math.hypot(p.x - AIM.x, p.y - AIM.y) - Math.hypot(q.x - AIM.x, q.y - AIM.y))[0];
if (!FEE) throw new Error('no lattice node for the fee');
draw('fee', pad([FEE.x - 5, FEE.y - 5, 10, 10]), `<circle cx="${f(FEE.x)}" cy="${f(FEE.y)}" r="4.4" fill="${C.warm}"/>`);

/* ---- beat 5: your wallet, open, smaller, low on the right; three coins come to it from lattice nodes, one by one,
   each by a straight way that keeps clear of the coin standing in the centre ---- */
const HELD = { x: 222, y: 318, s: 118 / 150 };
const MOUTH5 = { x: HELD.x + 0.7 * LEAF.w * HELD.s, y: HELD.y + SLOTS_R[0] * HELD.s };
const CENTRE_R = 40, SMALL_R = 13;
/**
 * Near where each starts, in the order they come: the nearest first, so no coin passes over a coin still waiting; each
 * from a node above the mouth, right of the centre coin.
 */
const arrivals = [[287, 225], [306, 146], [240, 125]].map(([tx, ty]) => {
    const to = { x: MOUTH5.x, y: MOUTH5.y - 6 };
    const clear = p => {
        const dx = to.x - p.x, dy = to.y - p.y, l = Math.hypot(dx, dy), t = clamp(((CX - p.x) * dx + (CY - p.y) * dy) / (l * l));
        return Math.hypot(p.x + dx * t - CX, p.y + dy * t - CY) > CENTRE_R + SMALL_R + 6;
    };
    const n = mesh.nodes.filter(p => inFrame(p.x, p.y, -SMALL_R - 8) && clear(p)).sort((p, q) => Math.hypot(p.x - tx, p.y - ty) - Math.hypot(q.x - tx, q.y - ty))[0];
    if (!n) throw new Error(`no node for a coin near ${tx}, ${ty}`);
    return { x: Math.round(n.x * 10) / 10, y: Math.round(n.y * 10) / 10 };
});
/* The close: the halo the mark opened with is completed by an outer band of finer dots, and your seal, low in the
   corner, catches the light once: a glint of four thin rays on its upper left edge. */
{
    const band = screen(5.2, 75, (x, y) => {
        const d = dist(x, y);
        return d < 130 || d > 172 ? 0 : 1.6 * clamp((d - 130) / 9) * clamp(1 - (d - 142) / 30);
    });
    draw('halo2', [CX - 174, CY - 174, 348, 348], dots(band, C.blue, [0, 0], 0.8));
    // The glint, where the seal sits once your wallet has sunk into the corner (in the beat's own units).
    const gx = SEAL.x - 0.62 * SEAL.R, gy = SEAL.y - 0.62 * SEAL.R, L = 17, l = 9.5, w = 2;
    const ray = (dx, dy, len, wid) => `M${f(gx - dx * len)} ${f(gy - dy * len)}L${f(gx + dy * wid)} ${f(gy - dx * wid)}L${f(gx + dx * len)} ${f(gy + dy * len)}L${f(gx - dy * wid)} ${f(gy + dx * wid)}Z`;
    draw('glint', pad([gx - L - 1, gy - L - 1, 2 * L + 2, 2 * L + 2]), `<circle cx="${f(gx)}" cy="${f(gy)}" r="4.5" fill="${C.cyan}" fill-opacity="0.55"/><path d="${ray(0, 1, L, w)}${ray(1, 0, l, w * 0.85)}" fill="#FFFFFF"/>`);
}

/** The box of some cells: their corners, the cyan plate's offset and a dot's reach, inside the canvas. */
function boxOf(cells, m) {
    const pts = cells.flat(), xs = pts.map(p => p.x), ys = pts.map(p => p.y);
    const x0 = Math.max(0, Math.floor(Math.min(...xs) - m)), y0 = Math.max(0, Math.floor(Math.min(...ys) - m));
    const x1 = Math.min(W, Math.ceil(Math.max(...xs) + OREG[0] + m)), y1 = Math.min(H, Math.ceil(Math.max(...ys) + OREG[1] + m));
    return [x0, y0, x1 - x0, y1 - y0];
}

/* ---- beat 2: behind your wallet the network steps back, as a stage: a wide veil of paper, thickest round the wallet ---- */
{
    const stop = (o, a) => `<stop offset="${o}" stop-color="${C.paper}" stop-opacity="${a}"/>`;
    draw('veil', [0, 0, W, H], `<defs><radialGradient id="v">${stop(0, 0.9)}${stop(0.42, 0.84)}${stop(0.72, 0.42)}${stop(1, 0)}</radialGradient></defs><ellipse cx="${CX}" cy="290" rx="270" ry="235" fill="url(#v)"/>`);
}

/* ---- beat 4: the network takes the payment in. The lattice closes over the clearing, first along the line, then
   the rest; the facets along the line take ink; the line itself is printed as a strut of the front plane, through
   two nodes, from mouth to mouth. One warm ring spreads once round the wallet that received ---- */
const fills = [];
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
        const box = boxOf(cells, 4);
        fills.push(box);
        draw(`fill${i + 1}`, box, s);
    });
    // Ink on the facets the line crosses, in the clearing: flat cyan, cyan and blue screens, a few printed with both
    // plates. The ink stays.
    {
        const byNear = clearing.filter(c => offLine(c.m) < 26 && alongLine(c.m) > 0.08 && alongLine(c.m) < 0.92).sort((a, b) => alongLine(a.m) - alongLine(b.m));
        const flat = byNear.filter((_, j) => j % 4 === 0), fine = byNear.filter((_, j) => j % 4 === 1), blue = byNear.filter((_, j) => j % 4 === 2), deep = byNear.filter((_, j) => j % 4 === 3);
        const box = boxOf(byNear, 4);
        fills.push(box);
        draw('pathink', box, facets(flat, C.cyan, REG) + dots(halftone(fine, 3.3, 30, 0.95), C.cyan, REG) + dots(halftone(blue, 4.6, 62, 1.15), C.blue) + overprint('fo', polyD(deep, OREG), polyD(deep)));
    }
    // The strut: both plates, deep with a cyan edge on one side and a blue one on the other, as the front plane's.
    const sw = 11, nx = NRM.x * (sw / 2), ny = NRM.y * (sw / 2);
    const band2 = ([ox, oy]) => `M${f(P0.x + nx + ox)} ${f(P0.y + ny + oy)}L${f(P1.x + nx + ox)} ${f(P1.y + ny + oy)}L${f(P1.x - nx + ox)} ${f(P1.y - ny + oy)}L${f(P0.x - nx + ox)} ${f(P0.y - ny + oy)}Z`;
    draw('strut', pad([P0.x - sw, P1.y - sw, P1.x - P0.x + 2 * sw + FREG[0], P0.y - P1.y + 2 * sw + FREG[1]]), overprint('st', band2(FREG), band2([0, 0])));
    // Its two nodes, where it passes through the lattice: they close on it last.
    [[0.3, 15], [0.68, 11.5]].forEach(([t, rr], i) => {
        const x = P0.x + (P1.x - P0.x) * t, y = P0.y + (P1.y - P0.y) * t;
        draw(`rivet${i + 1}`, pad([x - rr - 1, y - rr - 1, 2 * rr + 2 + FREG[0], 2 * rr + 2 + FREG[1]]), overprint(`rv${i}`, circleD(x + FREG[0], y + FREG[1], rr), circleD(x, y, rr)));
    });
}
// One warm ring, once, round the wallet that receives.
const EC = { x: WB.x + ((LEAF.w - SHOW) * SMALL) / 2, y: WB.y + (LEAF.h * SMALL) / 2 }, ER = 84;
draw('echo', pad([EC.x - ER - 2, EC.y - ER - 2, 2 * ER + 4, 2 * ER + 4]), `<circle cx="${f(EC.x)}" cy="${f(EC.y)}" r="${ER}" fill="none" stroke="${C.warm}" stroke-width="2.4"/>`);

/* ---- write the story's folder ---- */
for (const name of [...SHARED, ...own]) writeFileSync(join(OUT, `${name}.svg`), made.get(name));
const report = Object.fromEntries([...SHARED, ...own].map(n => [n, boxes[n]]));
const r1 = v => Math.round(v * 100) / 100;
console.log(
    JSON.stringify({
        boxes: report,
        units,
        arrivals,
        mouth5: MOUTH5,
        coin: COIN,
        coinMark: r1((2 * FACE * COIN.R) / 1.63),
        keyA: KEY_A,
        seal: SEAL,
        fee: { x: r1(FEE.x), y: r1(FEE.y), from: { x: r1(PS.x), y: r1(PS.y) } },
        line: { from: P0, to: P1 },
        lanes: rails.map(r => r.from),
        echo: EC,
    }),
);
