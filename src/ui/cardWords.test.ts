import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WRAPPERS } from '../wrappers';
import { ACCENTS, colourwaysOf, dressed } from '../wrappers/looks';
import { formatRecipe } from '../core/recipe';
import { contrast, mix } from '../stage';
import type { ThemeTokens } from './theme';
import { MOST_STEPS, PAINT, READABLE_FLOOR, applyTheme, cardFill, grounds, themeTokens } from './theme';

const css = (f: string): string => readFileSync(join(process.cwd(), 'src/styles', f), 'utf8');

/** Every look of a wrapper: its own and each of its colourways, each in its own accent and in every shared one. */
function* looks(): Generator<readonly [string, ThemeTokens]> {
    for (const w of WRAPPERS) {
        for (const art of [undefined, ...colourwaysOf(w.id).keys()]) {
            for (const accent of [undefined, ...ACCENTS.keys()]) {
                const look = art === undefined && accent === undefined ? '' : formatRecipe({ ...(art === undefined ? {} : { art }), ...(accent === undefined ? {} : { accent }) });
                yield [`${w.id} ${look}`, themeTokens(dressed(w, look))];
            }
        }
    }
}
/** The colours of the bare card, what each is made from, and the ground it stands on. */
const words = (tk: ThemeTokens): readonly (readonly [name: string, from: string, got: string, ground: string])[] => {
    const on = grounds(tk);
    return [
        ['link', tk.accent, tk.bareLink, on.words],
        ['danger', tk.danger, tk.bareDanger, on.words],
        ['warn', tk.warn, tk.bareWarn, on.words],
        ['ok', tk.ok, tk.bareOk, on.words],
        ['bar', tk.danger, tk.barDanger, mix(tk.danger, on.bar, 0.14)],
    ];
};
/** How many steps of four in a hundred toward `ink` lie between two colours. */
const steps = (from: string, got: string, ink: string): number => Array.from({ length: 26 }, (_, i) => i).findIndex(i => mix(ink, from, i * 0.04).toLowerCase() === got.toLowerCase());
const seeThrough = (tk: ThemeTokens): boolean => tk.tone === 'dark' && tk.material !== 'lacquer';

describe('small words on a card', () => {
    it('the figures of a card\'s paint are the stylesheet\'s', () => {
        const cap = css('capsule.css');
        // Light glass: 4% black at 60% of the way down, 10% at the foot.
        expect(PAINT.light).toEqual({ mid: 0.04, midAt: 0.6, foot: 0.1 });
        expect(cap).toContain('linear-gradient(180deg, var(--surface), color-mix(in srgb, var(--surface) 96%, #000) 60%, color-mix(in srgb, var(--surface) 90%, #000))');
        // Plate: its surface down to 70%, then 12% of a grey.
        expect(PAINT.plate).toEqual({ grey: '#5b6470', flatTo: 0.7, foot: 0.12 });
        expect(cap.slice(cap.lastIndexOf('--panel:'))).toMatch(/^[^;]*var\(--surface\) 70%, color-mix\(in srgb, var\(--surface\) 88%, #5b6470\) 100%\);/);
        // Lacquer: its gloss, and from the surface at the head to a near-black body at the foot.
        const lacquer = cap.slice(cap.lastIndexOf('--lacquer:'), cap.indexOf(';', cap.lastIndexOf('--lacquer:')));
        expect(lacquer).toContain('rgba(255, 255, 255, 0.09), transparent 70%)');
        expect(lacquer).toContain('linear-gradient(180deg, var(--surface) 0%, color-mix(in srgb, var(--surface) 46%, var(--body)) 24%, color-mix(in srgb, var(--surface) 14%, var(--body)) 52%, var(--body) 100%)');
        expect(cap).toContain('--body: #1d070a;');
        // The light on a dark glass or wire card: 13% white at its edge, gone at 70% of 120px.
        expect(PAINT.sheen).toEqual({ white: 0.13, reach: 120 * 0.7 });
        expect(cap).toMatch(/\n\.capsule\.layout-body::before \{[^}]*radial-gradient\(90% 120px at [^}]*rgba\(255, 255, 255, 0\.13\), transparent 70%\)/);
        // The status bar is tinted in its own colour.
        expect(PAINT.tint).toBe(0.14);
        expect(css('bar.css')).toMatch(/\.sbar\[data-tone="bad"\] \{[^}]*--sb-fill: color-mix\(in srgb, var\(--danger\) 14%, transparent\)/);
    });

    it('the grounds words are measured on lie on that paint', () => {
        for (const w of [...WRAPPERS, undefined]) {
            const tk = themeTokens(w), on = grounds(tk), at = w?.id ?? 'neutral';
            if (tk.material === 'plate') {
                expect(on, at).toEqual({ mute: mix(tk.ink, mix('#5b6470', tk.surface, 0.12), 0.04), words: mix('#5b6470', tk.surface, 0.12 * (0.72 - 0.7) / (1 - 0.7)), bar: mix('#000000', tk.surface, 0) });
            } else if (tk.tone === 'light') {
                expect(on, at).toEqual({ mute: mix(tk.ink, mix('#000000', tk.surface, 0.1), 0.04), words: mix('#000000', tk.surface, 0.04 + 0.06 * (0.72 - 0.6) / 0.4), bar: mix('#000000', tk.surface, 0.04 * 0.5 / 0.6) });
            } else if (tk.material === 'lacquer') {
                expect(on, at).toEqual({ mute: mix(tk.ink, mix('#000000', tk.surface, 0.25), 0.13), words: tk.surface, bar: mix('#000000', tk.surface, 0.25) });
            } else {
                expect(on, at).toEqual({ mute: cardFill(tk), words: mix('#ffffff', tk.surface, 0.13 * (1 - 62 / 84)), bar: mix('#ffffff', tk.surface, 0.13 * (1 - 52 / 84)) });
            }
        }
    });

    it('in every look the quiet text is the frame\'s own colour, and the card does not set another', () => {
        for (const [at, tk] of looks()) {
            // The first mix of ink from 66% on, two in a hundred at a time, that reads at 6:1 on the surface.
            let p = 0.66;
            while (contrast(mix(tk.ink, tk.surface, p), tk.surface) < 6) p += 0.02;
            expect(tk.dim, at).toBe(mix(tk.ink, tk.surface, p));
            if (tk.tone === 'dark') expect(tk.cardDim, at).toBe(tk.dim);
        }
        const cap = css('capsule.css');
        expect(cap).toContain('\n    --dim: var(--th-dim);');
        for (const [rule] of cap.matchAll(/\n[^\n{}]*\.capsule(?:\.layout-body)? \{[^}]*\}/g)) expect(rule).not.toMatch(/--dim:/);
    });

    it('in every look the quietest text goes as far as the foot of the card asks, and no further than its limit or the quiet text', () => {
        const moved = new Set<string>();
        for (const [at, tk] of looks()) {
            const most = seeThrough(tk) ? MOST_STEPS - 1 : MOST_STEPS;
            expect(contrast(tk.bareMute, tk.surface), at).toBeLessThanOrEqual(contrast(tk.dim, tk.surface));
            const ground = grounds(tk).mute;
            const k = steps(tk.mute, tk.bareMute, tk.ink);
            if (tk.bareMute === tk.dim) {
                // The step that would have read lies at the quiet text or past it.
                const reads = Array.from({ length: most + 1 }, (_, i) => i).find(i => i === most || contrast(mix(tk.ink, tk.mute, i * 0.04), ground) >= READABLE_FLOOR)!;
                expect(contrast(mix(tk.ink, tk.mute, reads * 0.04), tk.surface), at).toBeGreaterThanOrEqual(contrast(tk.dim, tk.surface));
            } else {
                expect(k, at).toBeGreaterThanOrEqual(0);
                expect(k, at).toBeLessThanOrEqual(most);
                if (k > 0) expect(contrast(mix(tk.ink, tk.mute, (k - 1) * 0.04), ground), at).toBeLessThan(READABLE_FLOOR);
                if (k < most) expect(contrast(tk.bareMute, ground), at).toBeGreaterThanOrEqual(READABLE_FLOOR);
            }
            if (k !== 0) moved.add(at.split(' ')[0]!);
            // Lacquer is never short of it. On a light card it may lack a little at the very foot, where the limit ends it.
            if (tk.material === 'lacquer') expect(contrast(tk.bareMute, ground), at).toBeGreaterThanOrEqual(READABLE_FLOOR);
            if (tk.tone === 'light') expect(contrast(tk.bareMute, ground), at).toBeGreaterThanOrEqual(4.25);
        }
        expect(moved.size).toBeGreaterThan(0);
    });

    it('in every look the word eCash and the words of a state take the least their ground asks, five steps at most', () => {
        const short = new Set<string>();
        for (const [at, tk] of looks()) {
            for (const [name, from, got, ground] of words(tk)) {
                const k = steps(from, got, tk.ink);
                expect(k, `${at} ${name}`).toBeGreaterThanOrEqual(0);
                expect(k, `${at} ${name}`).toBeLessThanOrEqual(5);
                if (k > 0) expect(contrast(mix(tk.ink, from, (k - 1) * 0.04), ground), `${at} ${name}`).toBeLessThan(READABLE_FLOOR);
                if (contrast(got, ground) >= READABLE_FLOOR) continue;
                expect(k, `${at} ${name}`).toBe(5);
                short.add(`${at.split(' ')[0]} ${name}`);
            }
        }
        // What the limit leaves short, all of it on dark glass: the bar's words in red, and one wrapper's word eCash in some shared accents.
        expect([...short].sort()).toEqual(['diya bar', 'plushies bar', 'pop bar', 'umbrella bar', 'umbrella link']);
    });

    it('a success keeps its colour on every dark wrapper; on lacquer so do an error and a caution', () => {
        for (const w of WRAPPERS) {
            const tk = themeTokens(w);
            if (tk.tone === 'light') continue;
            expect(tk.bareOk, w.id).toBe(tk.ok);
            if (tk.material === 'lacquer') expect([tk.bareDanger, tk.bareWarn, tk.barDanger], w.id).toEqual([tk.danger, tk.warn, tk.danger]);
        }
    });

    it('a panel on a light card is darker than the card, and its words are not paler than the card\'s', () => {
        for (const [at, tk] of looks()) {
            if (tk.tone !== 'light') {
                expect([tk.link, tk.cardMute], at).toEqual([tk.bareLink, tk.bareMute]);
                continue;
            }
            for (const c of [tk.link, tk.cardDim, tk.cardMute]) expect(contrast(c, cardFill(tk)), at).toBeGreaterThanOrEqual(READABLE_FLOOR);
            expect(contrast(tk.cardMute, tk.surface), at).toBeGreaterThanOrEqual(contrast(tk.bareMute, tk.surface));
            expect(contrast(tk.link, tk.surface), at).toBeGreaterThanOrEqual(contrast(tk.bareLink, tk.surface));
        }
        expect(css('capsule.css')).toContain('.kept-card { --dim: var(--th-card-dim); --mute: var(--th-card-mute); --link: var(--th-link);');
    });

    it('the card takes those colours: its quietest text, the word eCash, the time a gift waits, the word of a state', () => {
        const cap = css('capsule.css');
        expect(cap).toContain('.capsule { --mute: var(--th-bare-mute); }');
        expect(cap).toContain('--link: var(--th-bare-link);');
        expect(cap).toMatch(/\n\.ecash \{ color: var\(--link, var\(--th-link\)\);/);
        expect(cap).toMatch(/\.timed-label \{[^}]*color: var\(--link\)/);
        expect(cap).toContain(':root[data-material="wire"] .label { color: color-mix(in srgb, var(--link) 70%, var(--ink)); }');
        expect(css('frame.css')).toMatch(/\.status--ok \{ color: var\(--th-bare-ok, var\(--ok\)\)/);
        expect(css('frame.css')).toMatch(/\.field-msg--bad \{ color: var\(--th-bare-danger, var\(--danger\)\)/);
        expect(css('guardpanel.css')).toMatch(/\.guard-sum-mod \{[^}]*color: var\(--th-bare-warn, var\(--warn\)\)/);
        expect(css('bar.css')).toMatch(/\.sbar\[data-tone="bad"\] \{[^}]*--sb-ink: var\(--th-bar-danger, var\(--danger\)\)/);
    });

    it('in the last line of a card, lower than any other, the word eCash takes a panel\'s accent and reads there', () => {
        expect(css('capsule.css')).toContain('\n.cap-inner > .footer .ecash, .home-small .ecash { color: var(--th-link); }\n');
        for (const [at, tk] of looks()) {
            if (tk.tone !== 'light') {
                expect(tk.link, at).toBe(tk.bareLink);
                continue;
            }
            // That line stands 0.89 of the way down the card's paint.
            const paint = tk.material === 'plate' ? mix('#5b6470', tk.surface, 0.12 * (0.89 - 0.7) / (1 - 0.7)) : mix('#000000', tk.surface, 0.04 + 0.06 * (0.89 - 0.6) / 0.4);
            expect(contrast(tk.link, paint), at).toBeGreaterThanOrEqual(READABLE_FLOOR);
        }
    });

    it('what is switched off says so in the quietest colour of the bare surface, not in the card\'s', () => {
        const cap = css('capsule.css'), frame = css('frame.css'), panel = css('guardpanel.css');
        expect(cap.match(/--off:[^;]*;/g)).toEqual(['--off: var(--th-mute);', '--off: #96a0ad;', '--off: var(--th-card-mute);']);
        // In a panel on a light card it is quiet by the panel's measure; on a dark card a panel changes nothing.
        expect(cap).toContain('\n:root[data-tone="light"] .kept-card { --off: var(--th-card-mute); }\n');
        expect(cap).toMatch(/\n\.btn:disabled, \.btn-primary:disabled \{[^}]*[ ;]color: var\(--off\);/);
        expect(frame).toMatch(/\n\.btn:disabled, \.btn-primary:disabled \{[^}]*[ ;]color: var\(--off, var\(--mute\)\);/);
        expect(cap).toMatch(/\.look-mute \{[^}]*[ ;]color: var\(--off\);/);
        expect(cap).toMatch(/\.pick--workshop \{ background: transparent; color: var\(--th-mute\);/);
        expect(frame).toMatch(/\.guard-row\[data-off="yes"\] \.guard-row-name \{ color: var\(--off\); \}/);
        expect(panel).toMatch(/\.guard-sum\[data-stale="yes"\] \.guard-sum-v \{ color: var\(--off\);/);
        expect(panel).toMatch(/\.guard-kind-dot \{[^}]*box-shadow: inset 0 0 0 2px var\(--off\);/);
        // No rule for a disabled control borrows the card's quietest text.
        for (const f of [cap, frame, panel, css('bar.css'), css('home.css'), css('theatre.css')]) {
            for (const [, sel, body] of f.matchAll(/\n([^\n{}]*:disabled[^\n{}]*) \{([^}]*)\}/g)) if (!/:not\(:disabled\)/.test(sel!)) expect(body, sel).not.toMatch(/[ ;]color: var\(--mute\)/);
        }
    });

    it('the line over the address box stands three quarters of the way from the quiet text to the ink on dark glass, and nowhere else', () => {
        // The page's own style files as it loads them, then those that come later.
        const first = ['frame.css', 'theatre.css', 'capsule.css', 'home.css'];
        const all = [...first, ...readdirSync(join(process.cwd(), 'src/styles')).filter(f => f.endsWith('.css') && !first.includes(f))].map(css).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
        const every = [...all.matchAll(/([^{};]+)\{([^{}]*)\}/g)].map(([, on, body]) => ({ on: on!.trim(), body: body! }));
        const rules = every.map(r => ({ on: r.on, color: /(?:^|[\s;])color: ([^;]+);/.exec(r.body)?.[1] })).filter(r => r.color !== undefined);
        // Who gives the two colours of the mix another value.
        const mixed = every.filter(r => /(?:^|[\s;])--(?:dim|ink):/.test(r.body) && r.on !== ':root');
        const own = rules.filter(r => r.on.includes('th-addr'));
        expect(own.map(r => r.color)).toEqual(['color-mix(in srgb, var(--dim) 25%, var(--ink))']);
        const rule = own[0]!.on;
        expect(css('capsule.css')).toContain(`\n${rule} {`);
        expect(readFileSync(join(process.cwd(), 'src/ui/screens/takeHome.ts'), 'utf8')).toContain("for: 'th-addr' }");
        const root = document.documentElement;
        // The box as the take-home screen has it, beside a label like every other.
        document.body.innerHTML = '<div class="capsule layout-body"><div class="cap-inner"><div class="panel stack panel-take"><div class="field"><label class="label" for="th-addr"></label><div class="input-row"><input id="th-addr" class="input mono"><button class="btn"></button></div><p id="th-msg" class="field-msg"></p></div><div class="field"><label class="label" for="x-addr"></label></div></div></div></div>';
        const [line, other] = document.querySelectorAll('label');
        const colours = (el: Element): string[] => rules.filter(r => !r.on.startsWith('@') && [...document.querySelectorAll(r.on)].includes(el)).map(r => r.color!);
        const worn: string[] = [];
        try {
            for (const w of WRAPPERS) {
                const tk = applyTheme(w);
                const caught = [...document.querySelectorAll(rule)];
                if (tk.tone === 'dark' && tk.material === 'glass') {
                    worn.push(w.id);
                    expect(caught, w.id).toEqual([line]);
                    expect(colours(line!), w.id).toEqual([...colours(other!), own[0]!.color]);
                    // Quiet text and ink are the frame's own there: nothing around the line sets another.
                    expect(mixed.filter(r => [...document.querySelectorAll(r.on)].some(e => e.contains(line!))).map(r => r.on), w.id).toEqual([]);
                } else {
                    // Everywhere else it is coloured by the same rules as any label: on wire, by wire's own.
                    expect(caught, w.id).toEqual([]);
                    expect(colours(line!), w.id).toEqual(colours(other!));
                    expect(colours(line!).at(-1), w.id).toBe(tk.material === 'wire' ? 'color-mix(in srgb, var(--link) 70%, var(--ink))' : 'var(--mute)');
                }
            }
        } finally {
            applyTheme(undefined);
            root.removeAttribute('style');
            document.body.innerHTML = '';
        }
        expect(worn).toHaveLength(18);
    });

    it('before the script runs the stylesheet holds the neutral theme\'s own colours, and a dressed element every one of them', () => {
        const cap = css('capsule.css');
        const root = cap.slice(cap.indexOf(':root {'), cap.indexOf('/* What the frame builds from it. */'));
        const el = document.createElement('div');
        const tk = applyTheme(undefined, el);
        const names: readonly (readonly [string, string])[] = [
            ['ground', tk.ground], ['surface', tk.surface], ['ink', tk.ink], ['accent', tk.accent], ['on-accent', tk.onAccent], ['dim', tk.dim], ['mute', tk.mute], ['faint', tk.faint], ['link', tk.link],
            ['card-dim', tk.cardDim], ['card-mute', tk.cardMute], ['bare-mute', tk.bareMute], ['bare-link', tk.bareLink], ['bare-danger', tk.bareDanger], ['bare-warn', tk.bareWarn], ['bare-ok', tk.bareOk], ['bar-danger', tk.barDanger],
        ];
        for (const [name, c] of names) {
            expect(root, name).toContain(`\n    --th-${name}: ${c.toLowerCase()};`);
            expect(el.style.getPropertyValue(`--th-${name}`), name).toBe(c);
        }
        expect(root.match(/--th-[a-z-]+:/g)!.length).toBe(names.length);
    });

    it('a well cut into the plate sets every colour of the card again, and each reads in it', () => {
        const cap = css('capsule.css');
        const at = cap.indexOf(':root[data-material="plate"] :is(.input, .linkbox, .textarea--wish, .giant, .warning');
        const well = cap.slice(at, cap.indexOf('}', at));
        const vars = new Map([...well.matchAll(/(--[a-z-]+): ([^;]+);/g)].map(m => [m[1]!, m[2]!] as const));
        for (const name of ['dim', 'mute', 'off', 'link', 'danger', 'warn', 'ok', 'th-link', 'th-card-dim', 'th-card-mute', 'th-bare-mute', 'th-bare-link', 'th-bare-danger', 'th-bare-warn', 'th-bare-ok', 'th-bar-danger']) {
            const c = vars.get(`--${name}`);
            expect(c, name).toBeDefined();
            expect(contrast(c === 'var(--on-well)' ? '#f2f4f7' : c!, '#14181e'), name).toBeGreaterThanOrEqual(READABLE_FLOOR);
        }
        expect(cap).toContain('--well: #14181e;');
        expect(cap).toContain('--on-well: #f2f4f7;');
    });

    it('the solid parts by a card have a colour of their own, which is the surface while none is given; the menu and the banner keep the surface', () => {
        const cap = css('capsule.css');
        expect(cap).toContain('--solid: var(--th-solid, var(--th-surface));');
        const el = document.createElement('div');
        applyTheme(WRAPPERS[0], el);
        expect(el.style.getPropertyValue('--th-solid')).toBe('');
        expect(cap).toMatch(/\n\.hold \{[^}]*background: var\(--solid\);/);
        expect(css('story.css')).toMatch(/\.story-band \{[^}]*background: var\(--solid, #141417\);/);
        expect(css('story.css')).toMatch(/\.story-row \{[^}]*background: var\(--solid, #141417\);/);
        expect(css('bar.css')).toMatch(/\n\.sbl \{[^}]*background: var\(--solid\)/);
        expect(cap).toMatch(/\.lang-menu \{[^}]*background: var\(--th-surface\)/);
        expect(cap).toMatch(/\.banner \{ background: var\(--surface\); \}/);
    });
});
