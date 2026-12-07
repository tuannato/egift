/** The room beside a countdown (`waitRoom.ts`), and the characters that may stand in it (`waitCast.ts`). */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLowGraphics } from './calm';
import { resetPage } from './testkit';
import { NAMES, REST, attach, resetCastForTests } from './waitCast';
import { roomFor, waitRoom } from './waitRoom';
import type { RoomIn } from './waitRoom';

const room = (o: Partial<RoomIn> = {}): RoomIn => ({ width: 346, figure: 130, label: 150, figureEnd: 75, labelEnd: 18, above: 16, wide: false, flat: false, now: null, ...o });

describe('where a character has room', () => {
    it('beside a short figure, with nothing added to the block\'s height; large on a wide screen', () => {
        expect(roomFor(room())).toEqual({ spot: 'm', add: 0 });
        expect(roomFor(room({ wide: true, width: 440 }))).toEqual({ spot: 'l', add: 12 });
        expect(roomFor(room({ wide: true, width: 596 }))!.spot).toBe('l');
    });

    it('beside a long figure there is none: at the end of the label\'s row, small or smaller', () => {
        expect(roomFor(room({ figure: 330, above: 30 }))!.spot).toBe('s');
        expect(roomFor(room({ figure: 330, label: 225 }))!.spot).toBe('xs');
        expect(roomFor(room({ figure: 330, label: 245 }))).toBeNull();
    });

    it('never wider than what is left, at any width', () => {
        const W = { l: 200, m: 150, s: 116, xs: 96 };
        for (const wide of [true, false])
            for (let width = 200; width <= 640; width += 7)
                for (let figure = 40; figure <= width; figure += 23)
                    for (let label = 40; label <= width; label += 31) {
                        const at = roomFor(room({ width, figure, label, wide }));
                        if (at === null) continue;
                        const text = at.spot === 'l' || at.spot === 'm' ? figure : label;
                        expect(W[at.spot] + text).toBeLessThanOrEqual(width);
                        // A long label is never drawn over: the first tenth of a drawing's field is bare.
                        expect(W[at.spot] * 0.9 + label).toBeLessThan(width);
                        expect(at.add).toBeLessThanOrEqual(26);
                    }
    });

    it('beside a short figure under a long label: not where it would stand on the label\'s end', () => {
        expect(roomFor(room({ width: 260, figure: 80, label: 184 }))).toBeNull();
        expect(roomFor(room({ width: 330, figure: 100, label: 184 }))!.spot).toBe('m');
    });

    it('where nothing may be added to the height, only where it stands in the block already', () => {
        for (const figure of [130, 330]) for (const above of [0, 8, 16, 40]) expect(roomFor(room({ figure, above, flat: true }))?.add ?? 0).toBe(0);
        expect(roomFor(room({ figure: 330, above: 0, flat: true }))).toBeNull();
    });

    it('one that is there stays where one that is not would not come', () => {
        expect(roomFor(room({ figure: 190 }))!.spot).not.toBe('m');
        expect(roomFor(room({ figure: 190, now: 'm' }))!.spot).toBe('m');
    });

    it('a place whose size is not known holds none, and asks for nothing', async () => {
        const block = document.createElement('div');
        const [label, figure] = [document.createElement('p'), document.createElement('p')];
        block.append(label, figure);
        document.body.append(block);
        const r = waitRoom(block, label, figure);
        figure.textContent = '04:59';
        r.changed();
        await new Promise(x => setTimeout(x, 0));
        expect(block.children.length).toBe(2);
        r.stop();
        block.remove();
    });
});

describe('the characters', () => {
    const motion = (less: boolean): void => {
        vi.stubGlobal('matchMedia', (q: string) => ({ matches: less && q.includes('prefers-reduced-motion'), addEventListener() {}, removeEventListener() {} }));
    };
    let slot: HTMLElement;
    const here = (): SVGElement | null => slot.querySelector('svg');
    const who = (): string | undefined => here()?.dataset.who;
    const moves = (): boolean => here()!.classList.contains('is-on');
    const wait = (sec: number): void => void vi.advanceTimersByTime(sec * 1000);
    const hand = (): void => void window.dispatchEvent(new Event('pointermove'));
    let off: () => void = () => {};

    beforeEach(() => {
        resetPage('en');
        motion(false);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
        resetCastForTests();
        slot = document.createElement('div');
        document.body.append(slot);
    });
    afterEach(() => {
        off();
        off = () => {};
        resetCastForTests();
        setLowGraphics(false);
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        slot.remove();
    });

    it('seven, each drawn in the same field, said to nobody, with no style of its own and no name another drawing could have', () => {
        expect(NAMES).toEqual(['coin', 'chain', 'miner', 'sand', 'cat', 'guard', 'peek']);
        for (const name of NAMES) {
            resetCastForTests([name]);
            off = attach(slot);
            const el = here()!;
            expect(el.dataset.who).toBe(name);
            expect(el.getAttribute('viewBox')).toBe('0 0 200 100');
            expect(el.getAttribute('aria-hidden')).toBe('true');
            expect(el.querySelectorAll('*').length).toBeGreaterThan(5);
            expect(el.querySelectorAll('[style], style, script, a, title, image, [tabindex]').length).toBe(0);
            for (const x of el.querySelectorAll('[id]')) expect(x.id.startsWith('wc-')).toBe(true);
            for (const m of el.outerHTML.matchAll(/url\(#([^)]+)\)/g)) expect(el.querySelector('#' + m[1])).not.toBeNull();
            off();
        }
    });

    it('every motion in the styles is of a class that is drawn, and is there', () => {
        const css = readFileSync(join(__dirname, '../styles/waitcast.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        const frames = new Set([...css.matchAll(/@keyframes ([\w-]+)/g)].map(m => m[1]!));
        const used = new Set([...css.matchAll(/animation: (wc-[\w-]+)/g)].map(m => m[1]!));
        expect([...used].sort()).toEqual([...frames].sort());
        const ts = readFileSync(join(__dirname, 'waitCast.ts'), 'utf8');
        for (const m of css.matchAll(/\.(wc-[a-z]+-[a-z]+)\b/g)) expect(ts, m[1]).toContain(m[1]!);
    });

    it('every part at rest stands as it does in its loop at the moment the character rests at', () => {
        const css = readFileSync(join(__dirname, '../styles/waitcast.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
        type Pose = Record<'transform' | 'opacity', string>;
        const read = (decl: string): Partial<Pose> => {
            const of = (p: string): string | undefined => new RegExp(`(?:^|[;\\s])${p}: ([^;]+)`).exec(decl)?.[1]!.trim();
            // Written in several ways, the same: no turn, no shift, no change of size.
            const tr = of('transform')?.replace(/translateX\(0\) ?|rotate\(0\)|scaleY\(1\)|^none$/g, '').trim();
            return { ...(tr !== undefined ? { transform: tr } : {}), ...(of('opacity') !== undefined ? { opacity: of('opacity')! } : {}) };
        };
        const frames = new Map<string, { at: number; pose: Partial<Pose> }[]>();
        for (const m of css.matchAll(/@keyframes ([\w-]+) \{((?:[^{}]+\{[^}]*\})+)\s*\}/g)) {
            const list = [...m[2]!.matchAll(/([^{}]+)\{([^}]*)\}/g)].flatMap(f => f[1]!.split(',').map(x => ({ at: x.trim() === 'from' ? 0 : x.trim() === 'to' ? 100 : parseFloat(x), pose: read(f[2]!) })));
            frames.set(m[1]!, list.sort((a, b) => a.at - b.at));
        }
        const rules = css.replace(/@keyframes [\w-]+ \{(?:[^{}]+\{[^}]*\})+\s*\}/g, '');
        let held = 0;
        for (const m of rules.matchAll(/([^{}]+)\{([^}]*animation: (wc-[\w-]+) ([\d.]+)s[^}]*)\}/g)) {
            const part = /\.wc-([a-z]+)-[a-z]+$/.exec(m[1]!.trim())!;
            const who = part[1] as (typeof NAMES)[number];
            expect(NAMES).toContain(who);
            const dur = Number(m[4]) * 1000;
            const at = (((REST[who] ?? 0) % dur) / dur) * 100;
            const base = { transform: '', opacity: '1', ...read(m[2]!) };
            // Of a part that is not seen then, only that it is not seen.
            for (const p of base.opacity === '0' ? (['opacity'] as const) : (['transform', 'opacity'] as const)) {
                const list = frames.get(m[3]!)!.filter(f => f.pose[p] !== undefined);
                if (list.length === 0) continue;
                const a = list.filter(f => f.at <= at).at(-1)!;
                const b = list.find(f => f.at >= at) ?? a;
                let want = a.pose[p]!;
                if (a.pose[p] !== b.pose[p] && !m[2]!.includes('step-end')) {
                    // Between two poses: only the sand is, which runs evenly from a full glass to an empty one.
                    const size = (x: string): number => (x === '' ? 1 : Number(/^scaleY\(([\d.]+)\)$/.exec(x)![1]));
                    want = `scaleY(${size(a.pose[p]!) + (size(b.pose[p]!) - size(a.pose[p]!)) * ((at - a.at) / (b.at - a.at))})`;
                }
                expect(base[p], `${m[1]!.trim()} ${p}`).toBe(want);
                held++;
            }
        }
        expect(held).toBeGreaterThan(25);
    });

    it('not moving, or with low graphics, no part of it has a loop', () => {
        const css = readFileSync(join(__dirname, '../styles/waitcast.css'), 'utf8');
        expect(css).toContain('.wc:not(.is-on) *, :root[data-gfx="low"] .wc * { animation: none !important; }');
    });

    it('moves while a hand is at the page, and for 25 seconds after; a hand starts it again', () => {
        resetCastForTests(['cat']);
        vi.spyOn(Math, 'random').mockReturnValue(0.99);
        off = attach(slot);
        expect(moves()).toBe(true);
        wait(20);
        hand();
        wait(24);
        expect(moves()).toBe(true);
        // At rest at the end of a loop, not in the middle of one.
        wait(8);
        expect(moves()).toBe(false);
        hand();
        expect(moves()).toBe(true);
    });

    it('with nobody at the page another comes after 40 to 70 seconds, plays twice and rests', () => {
        resetCastForTests(['cat', 'coin', 'chain']);
        vi.spyOn(Math, 'random').mockReturnValue(0);
        off = attach(slot);
        wait(39);
        expect(who()).toBe('cat');
        expect(moves()).toBe(false);
        wait(2);
        expect(slot.querySelectorAll('svg').length).toBe(1);
        expect(who()).toBe('coin');
        expect(moves()).toBe(true);
        wait(10);
        expect(moves()).toBe(true);
        wait(3);
        expect(who()).toBe('coin');
        expect(moves()).toBe(false);
    });

    it('all seven come before any comes again, and none follows itself', () => {
        off = attach(slot);
        const seen = [who()!];
        for (let i = 0; i < 400 && seen.length < 21; i++) {
            wait(5);
            if (who() !== undefined && who() !== seen.at(-1)) seen.push(who()!);
        }
        expect(seen.length).toBe(21);
        for (const i of [0, 7, 14]) expect(new Set(seen.slice(i, i + 7)).size).toBe(7);
    });

    it('no motion wanted, by the system or the page\'s own switch: one, at rest, that stays', () => {
        for (const how of ['system', 'switch']) {
            resetCastForTests(['sand', 'peek']);
            motion(how === 'system');
            setLowGraphics(how === 'switch');
            off = attach(slot);
            expect(moves(), how).toBe(false);
            hand();
            expect(moves(), how).toBe(false);
            wait(300);
            expect(who(), how).toBe('sand');
            off();
        }
    });

    it('motion that is no longer wanted ends where the character next stands as it rests', () => {
        resetCastForTests(['cat', 'coin']);
        vi.spyOn(Math, 'random').mockReturnValue(0);
        off = attach(slot);
        wait(2);
        motion(true);
        wait(3);
        expect(moves()).toBe(true);
        wait(1.1);
        expect(moves()).toBe(false);
        hand();
        wait(200);
        expect(who()).toBe('cat');
        expect(moves()).toBe(false);
    });

    it('it comes to rest at its own resting moment, and at no other', () => {
        vi.spyOn(Math, 'random').mockReturnValue(0);
        for (const name of NAMES) {
            resetCastForTests([name]);
            off = attach(slot);
            // The loop began now: 25 seconds with no hand end inside the fifth.
            const at = 24 + (REST[name] ?? 6000) / 1000;
            wait(at - 0.1);
            expect(moves(), name).toBe(true);
            wait(0.2);
            expect(moves(), name).toBe(false);
            off();
        }
    });

    it('on a page nobody sees, the one that is there stays; seen again, another comes', () => {
        resetCastForTests(['cat', 'coin', 'chain']);
        vi.spyOn(Math, 'random').mockReturnValue(0);
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        off = attach(slot);
        wait(500);
        expect(who()).toBe('cat');
        hidden.mockReturnValue(false);
        wait(41);
        expect(who()).toBe('coin');
    });

    it('a new screen takes over the one that is there; what is let go of late takes nothing from it', () => {
        resetCastForTests(['guard']);
        const first = attach(slot);
        wait(2);
        const el = here();
        const other = document.createElement('div');
        document.body.append(other);
        off = attach(other);
        expect(slot.children.length).toBe(0);
        expect(other.firstElementChild).toBe(el);
        first();
        expect(other.firstElementChild).toBe(el);
        off();
        expect(other.children.length).toBe(0);
        other.remove();
    });

    it('taken out, it leaves nothing that runs: no timer, nothing that listens', () => {
        const add = vi.spyOn(window, 'addEventListener');
        const remove = vi.spyOn(window, 'removeEventListener');
        off = attach(slot);
        expect(vi.getTimerCount()).toBeGreaterThan(0);
        const kinds = add.mock.calls.map(c => c[0]);
        expect(kinds.length).toBeGreaterThan(0);
        off();
        expect(vi.getTimerCount()).toBe(0);
        expect(remove.mock.calls.map(c => c[0])).toEqual(expect.arrayContaining(kinds));
        hand();
        expect(slot.children.length).toBe(0);
    });

    it('fetched from one place, only when there is room; it reaches nothing of a gift', () => {
        const src = join(__dirname, '..');
        const all = (readdirSync(src, { recursive: true }) as string[]).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'));
        const naming = all.filter(f => /['"][^'"\n]*\/waitCast['"]/.test(readFileSync(join(src, f), 'utf8')));
        expect(naming).toEqual([join('ui', 'waitRoom.ts')]);
        expect(readFileSync(join(__dirname, 'waitRoom.ts'), 'utf8').match(/['"]\.\/waitCast['"]/g)).toEqual(["'./waitCast'"]);
        expect(readFileSync(join(__dirname, 'waitRoom.ts'), 'utf8')).toContain("import('./waitCast')");
        const own = readFileSync(join(__dirname, 'waitCast.ts'), 'utf8');
        expect([...own.matchAll(/from '([^']+)'/g)].map(m => m[1])).toEqual(['./calm', './dom', './dom']);
    });
});
