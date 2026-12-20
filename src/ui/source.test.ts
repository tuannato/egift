import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function files(dir: string): string[] {
    return readdirSync(dir).flatMap(n => {
        const p = join(dir, n);
        return statSync(p).isDirectory() ? files(p) : [p];
    });
}

describe('source hygiene', () => {
    const root = join(process.cwd(), 'src');
    // Every file under `src` that is shipped: the screens, the money core, the stage and the wrappers alike.
    // And the guard's own code under `server/`, with the platform's file that calls it under `functions/`: it is
    // never part of the page, and is held to the same rules.
    const shipped = (f: string): boolean => f.endsWith('.ts') && !f.endsWith('.test.ts') && !/testkit|fakestage/.test(f);
    const sources = [...files(root), ...files(join(process.cwd(), 'server')), ...files(join(process.cwd(), 'functions'))].filter(shipped);

    it('no-source-file-uses-innerHTML', () => {
        expect(sources.length).toBeGreaterThan(100);
        for (const part of ['/core/', '/stage/', '/wrappers/', '/ui/', '/i18n/', '/server/guard/', '/server/guard/host/', '/functions/api/guard/']) expect(sources.some(f => f.includes(part)), part).toBe(true);
        // The count above is the page's own: the server's files are few and must not be what reaches it.
        expect(sources.filter(f => f.startsWith(root)).length).toBeGreaterThan(100);
        const bad = /innerHTML|insertAdjacentHTML|outerHTML|document\.write|eval\(|new Function/;
        for (const f of sources) expect(bad.test(readFileSync(f, 'utf8')), f).toBe(false);
    });

    it('the one file that keeps gifts writes two named keys and one switch, and never looks at the link', () => {
        const f = sources.find(x => x.endsWith('ui/kept.ts'))!;
        const s = readFileSync(f, 'utf8');
        expect(s.match(/localStorage\.setItem\(/g)?.length).toBe(2);
        expect(s).toContain("const STORE_KEY = 'gift.kept';");
        expect(s).toContain("const SENT_KEY = 'gift.sent';");
        expect(s).toContain("const AUTO_KEY = 'gift.auto';");
        // The switch holds one fixed word and nothing else.
        expect(s).toContain("localStorage.setItem(AUTO_KEY, 'off');");
        // Storage is only ever touched through a key that is one of the two record constants, or the switch.
        expect(s.match(/localStorage\.\w+\(([^,)]+)/g)?.every(c => c.endsWith('(key') || c.endsWith('(AUTO_KEY') || c === 'localStorage.getItem(BIG_KEY')).toBe(true);
        // The key of a big link's records is only looked at, never written, and is the very key its own file writes.
        expect(s).toContain("const BIG_KEY = 'gift.big';");
        expect(readFileSync(sources.find(x => x.endsWith('ui/bigSent.ts'))!, 'utf8')).toContain("const BIG_KEY = 'gift.big';");
        expect(s).toContain('function write(key: typeof STORE_KEY | typeof SENT_KEY,');
        expect(s).toContain('function readList(key: typeof STORE_KEY | typeof SENT_KEY)');
        expect(/location|\.hash\b|secret\b|\.sk\b|decodeFragment|encodeLink|\.link\b/.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
    });

    it('the file that keeps favourite wrappers writes one named key, wrapper ids only, and never looks at a gift', () => {
        const f = sources.find(x => x.endsWith('ui/fav.ts'))!;
        const s = readFileSync(f, 'utf8');
        expect(s).toContain("const FAV_KEY = 'gift.fav';");
        expect(s.match(/localStorage\.\w+\(([^,)]+)/g)?.every(c => c.endsWith('(FAV_KEY'))).toBe(true);
        expect(/location|\.hash\b|secret\b|\.sk\b|decodeFragment|encodeLink|\.link\b|address|sats/.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
    });

    it('the file that keeps saved looks writes one named key, recipes only, and never looks at a gift or a wrapper', () => {
        const f = sources.find(x => x.endsWith('ui/looks.ts'))!;
        const s = readFileSync(f, 'utf8');
        expect(s).toContain("const LOOKS_KEY = 'gift.looks';");
        expect(s.match(/localStorage\.\w+\(([^,)]+)/g)?.every(c => c.endsWith('(LOOKS_KEY'))).toBe(true);
        expect(s.match(/localStorage\.setItem\(/g)?.length).toBe(1);
        // Whatever goes in or comes out has been through the recipe's own reader and writer.
        expect(s).toContain('canon(x) === x');
        expect(/location|\.hash\b|secret\b|\.sk\b|decodeFragment|encodeLink|\.link\b|address|sats|wrapper/i.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
    });

    it('the file that keeps the take-home address writes one named key, and never looks at a gift or the link', () => {
        const f = sources.find(x => x.endsWith('ui/dest.ts'))!;
        const s = readFileSync(f, 'utf8');
        expect(s).toContain("const DEST_KEY = 'gift.dest';");
        expect(s.match(/localStorage\.\w+\(([^,)]+)/g)?.every(c => c.endsWith('(DEST_KEY'))).toBe(true);
        expect(s.match(/localStorage\.setItem\(/g)?.length).toBe(2);
        // What is written is the switch's one word, or a string that passed the shape.
        expect(s).toContain('localStorage.setItem(DEST_KEY, OFF);');
        expect(s).toContain('if (!SHAPE.test(v) || !keepsDest()) return false;');
        expect(/location|\.hash\b|secret\b|\.sk\b|decodeFragment|encodeLink|\.link\b|sats|wrapper|wish/i.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
    });

    it('the file that keeps the giver\'s three choices writes three named keys, each with one fixed word', () => {
        const f = sources.find(x => x.endsWith('ui/prefs.ts'))!;
        const s = readFileSync(f, 'utf8');
        expect(s).toContain("const COVER_KEY = 'gift.cover';");
        expect(s).toContain("const LINKS_KEY = 'gift.links';");
        expect(s).toContain("const SHOW_KEY = 'gift.show';");
        expect(s.match(/localStorage\.\w+\(([^,)]+)/g)?.every(c => c.endsWith('(COVER_KEY') || c.endsWith('(LINKS_KEY') || c.endsWith('(SHOW_KEY'))).toBe(true);
        expect(s.match(/localStorage\.setItem\(/g)?.length).toBe(3);
        expect(s).toContain("localStorage.setItem(COVER_KEY, 'off');");
        expect(s).toContain("localStorage.setItem(LINKS_KEY, 'each');");
        expect(s).toContain("localStorage.setItem(SHOW_KEY, 'on');");
        expect(/location|\.hash\b|secret\b|\.sk\b|decodeFragment|encodeLink|\.link\b|address|sats|wrapper|wish/i.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
    });

    it('the file that keeps the size of the wrapper on a wide screen writes one named key, with one fixed word', () => {
        const f = sources.find(x => x.endsWith('ui/wrapSize.ts'))!;
        const s = readFileSync(f, 'utf8');
        expect(s).toContain("const WRAP_KEY = 'gift.wrap';");
        expect(s.match(/localStorage\.\w+\(([^,)]+)/g)?.every(c => c.endsWith('(WRAP_KEY'))).toBe(true);
        expect(s.match(/localStorage\.setItem\(/g)?.length).toBe(1);
        expect(s).toContain("localStorage.setItem(WRAP_KEY, 'large');");
        expect(/location|\.hash\b|secret\b|\.sk\b|decodeFragment|encodeLink|\.link\b|address|sats|wish/i.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
    });

    it('the file that keeps a guarded link\'s choices writes one named key, from its own reading, and never a password or a time', () => {
        const f = sources.find(x => x.endsWith('ui/guardPrefs.ts'))!;
        const s = readFileSync(f, 'utf8');
        expect(s).toContain("const GUARD_KEY = 'gift.guard';");
        expect(s.match(/localStorage\.\w+\(([^,)]+)/g)?.every(c => c.endsWith('(GUARD_KEY'))).toBe(true);
        expect(s.match(/localStorage\.setItem\(/g)?.length).toBe(1);
        // What is written has been through the same reading as what is read.
        expect(s).toContain('localStorage.setItem(GUARD_KEY, JSON.stringify({ v: PREFS_V, ...cleanPrefs(p, true) }));');
        expect(/location|\.hash\b|secret\b|\.sk\b|decodeFragment|encodeLink|\.link\b|password\b|\.at\b|address|sats|wish/i.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
        // The fields it may hold, each read on its own: the choices of the panel, and what receivers may see as one of
        // three words (the counts only, only where the way they are kept is marked), and how long a gift is kept and how
        // long ahead names are taken, each as one of the rule's own lengths.
        expect([...s.matchAll(/\{ (\w+): r\.\1 \}/g)].map(m => m[1])).toEqual(['when', 'window', 'perNet', 'k', 'every', 'pwOn', 'board', 'hold', 'early']);
        expect(s).toContain('isHoldStep(r.hold) ? { hold: r.hold } : {}');
        expect(s).toContain('isEarlyStep(r.early) ? { early: r.early } : {}');
        expect(s).toContain("r.board === 'given' || r.board === 'all' || (versioned && r.board === 'count') ? { board: r.board } : {}");
    });

    it('the file that keeps this browser\'s seat at guarded links writes one named key: sixteen random bytes, and nothing of a link, a gift or a password', () => {
        const f = sources.find(x => x.endsWith('ui/guardSeat.ts'))!;
        const s = readFileSync(f, 'utf8');
        expect(s).toContain("const SEAT_KEY = 'gift.seat';");
        expect(s.match(/localStorage\.\w+\(([^,)]+)/g)?.every(c => c.endsWith('(SEAT_KEY'))).toBe(true);
        expect(s.match(/localStorage\.setItem\(/g)?.length).toBe(1);
        // What is written is the bytes made by chance on this very line's page, as hexadecimal digits.
        expect(s).toContain('own = crypto.getRandomValues(new Uint8Array(16));');
        expect(s).toContain('localStorage.setItem(SEAT_KEY, toHex(own));');
        // It reaches no other file: nothing of a link, a key or the guard's answers can come into it.
        expect(/\bimport\b/.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
        expect(/location|\.hash\b|secret\b|\.sk\b|decodeFragment|encodeLink|\.link\b|password\b|address|sats|wish|lid\b|pkh|Date\b/i.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
    });

    it('the file that keeps the record of a big link writes one named key, from its own reading, and nothing of a link, a key or an address', () => {
        const f = sources.find(x => x.endsWith('ui/bigSent.ts'))!;
        const s = readFileSync(f, 'utf8');
        expect(s).toContain("const BIG_KEY = 'gift.big';");
        expect(s.match(/localStorage\.\w+\(([^,)]+)/g)?.every(c => c.endsWith('(BIG_KEY'))).toBe(true);
        expect(s.match(/localStorage\.setItem\(/g)?.length).toBe(1);
        // What is written has been through the same reading as what is read.
        expect(s).toContain('const k = cleanBig(record);');
        expect(s).toContain('.map(cleanBig)');
        expect(/location|\.hash\b|secret\b|\.sk\b|\.pk\b|decodeFragment|encodeLink|\.link\b|posted|rescue|address|place|password\b|lid\b/i.test(s.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).toBe(false);
        // The fields of a record, each read on its own.
        expect(s.match(/readonly (\w+)\??:/g)?.map(x => x.replace(/readonly |\??:/g, ''))).toEqual(['at', 'n', 'sats', 'min', 'max', 'wrapper', 'dress', 'rule', 'until', 'mark']);
    });

    it('no source file writes to storage except the language, the kept gifts, the favourites, the saved looks, the take-home address, the giver\'s fee choice, the choice of light graphics, the wrapper\'s size, the record of a big link and which story was shown once, and none uses style attributes', () => {
        for (const f of sources) {
            const s = readFileSync(f, 'utf8');
            expect(/sessionStorage|indexedDB|document\.cookie/.test(s), f).toBe(false);
            if (!f.endsWith('i18n/index.ts') && !f.endsWith('ui/kept.ts') && !f.endsWith('ui/fav.ts') && !f.endsWith('ui/looks.ts') && !f.endsWith('ui/dest.ts') && !f.endsWith('ui/prefs.ts') && !f.endsWith('ui/calm.ts') && !f.endsWith('ui/guardPrefs.ts') && !f.endsWith('ui/guardSeat.ts') && !f.endsWith('ui/wrapSize.ts') && !f.endsWith('ui/bigSent.ts')) expect(/localStorage/.test(s), f).toBe(false);
            expect(/cssText|\bstyle:\s*['"`]|setAttribute\(\s*['"]style/.test(s), f).toBe(false);
            expect(/console\./.test(s), f).toBe(false);
        }
    });

    it('the guard\'s address is written in one place, from the build\'s setting, and never from where the page was opened', () => {
        const code = (f: string): string => readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
        const page = sources.filter(f => f.startsWith(root));
        expect(page.filter(f => code(f).includes('/api/guard')).map(f => f.slice(root.length))).toEqual(['/ui/guardClient.ts']);
        const s = code(page.find(f => f.endsWith('ui/guardClient.ts'))!);
        expect(s.match(/\/api\/guard/g)).toHaveLength(1);
        expect(s.match(/fetch\(/g)).toHaveLength(1);
        expect(s).toContain('import.meta.env.VITE_GUARD_BASE');
        expect(/location|\bdocument\b|\bwindow\b|\bhref\b/.test(s)).toBe(false);
    });

    it('no file under src reaches the hosted guard or the platform\'s functions: they are the server\'s, never the page\'s', () => {
        const all = files(root).filter(f => f.endsWith('.ts'));
        expect(all.length).toBeGreaterThan(sources.filter(f => f.startsWith(root)).length);
        // Any text in quotes that names either folder, whether an import that is read at once or one that waits.
        const reaches = /['"`][^'"`\n]*(?:server\/guard\/host|functions\/)[^'"`\n]*['"`]/;
        for (const f of all) {
            if (f.endsWith('ui/source.test.ts')) continue;
            expect(reaches.test(readFileSync(f, 'utf8')), f).toBe(false);
        }
        // The rule finds what it is for.
        expect(reaches.test("import { serve } from '../../server/guard/host/serve';")).toBe(true);
        expect(reaches.test("await import('../../functions/api/guard/[op]')")).toBe(true);
    });
});
