/**
 * The door to the signing library (`ecashLib.ts`, which `vite.config.ts` puts in place of 'ecash-lib'):
 * - it is really in place, for the tests as for the build;
 * - it offers every name the page imports from 'ecash-lib' (TypeScript reads the package's types, so it would
 *   not notice a missing one);
 * - each name is the library's own object, the same one its full index gives, so nothing is loaded twice and a
 *   class checked with `instanceof` inside the library is the class the page uses.
 * The first signing after a cold start is in `ecashLibCold.test.ts`, a file of its own so nothing warms it first.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as viaAlias from 'ecash-lib';
import * as door from './ecashLib';

const SRC = join(__dirname, '..');
const ROOT = join(SRC, '..');
const LIB = join(ROOT, 'node_modules', 'ecash-lib');

function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? sources(join(dir, e.name)) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : []));
}

/** Every value name imported from exactly 'ecash-lib' anywhere in `src` (type-only names left out). */
function importedNames(): Set<string> {
    const names = new Set<string>();
    for (const file of sources(SRC)) {
        const text = readFileSync(file, 'utf8');
        expect(/from\s*['"]ecash-lib\/|import\(\s*['"]ecash-lib|\*\s+as\s+\w+\s+from\s*['"]ecash-lib['"]/.test(text) && !file.endsWith('ecashLib.ts') && !file.endsWith('ecashLib.test.ts'), file).toBe(false);
        for (const m of text.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s*from\s*['"]ecash-lib['"]/g)) {
            if (m[1]) continue;
            for (const part of m[2]!.split(',')) {
                const name = part.trim();
                if (name && !name.startsWith('type ')) names.add(name.split(/\s+as\s+/)[0]!.trim());
            }
        }
    }
    return names;
}

describe('ecash-lib door', () => {
    it('is what "ecash-lib" resolves to', () => {
        expect(viaAlias).toBe(door);
    });

    it('offers every name the page imports from ecash-lib', () => {
        const names = importedNames();
        expect(names.size).toBeGreaterThan(20);
        const missing = [...names].filter(n => !(n in door) || (door as Record<string, unknown>)[n] === undefined);
        expect(missing).toEqual([]);
    });

    it('gives the library its own objects, the ones its full index gives', async () => {
        const full = (await import('ecash-lib/dist/index.js')) as Record<string, unknown>;
        for (const [name, value] of Object.entries(door)) {
            expect(value, name).toBeDefined();
            expect(value, name).toBe(full[name]);
        }
    });
});

describe('ecash-lib door: what it was written against', () => {
    // The door copies the start-up of ecash-lib 4.13.0's index. A new version may start differently or move a
    // name: read its dist/index.js again, then change ecashLib.ts and this test together.
    it('is ecash-lib 4.13.0', () => {
        expect(JSON.parse(readFileSync(join(LIB, 'package.json'), 'utf8')).version).toBe('4.13.0');
    });

    it("the library's index does nothing at start but initWasm.js; everything else it only re-exports", () => {
        const index = readFileSync(join(LIB, 'dist', 'index.js'), 'utf8');
        const all = [...index.matchAll(/require\(\s*"([^"]+)"\s*\)/g)];
        const reexports = [...index.matchAll(/__(?:exportStar|importStar)\(\s*require\(\s*"([^"]+)"\s*\)/g)];
        // Never pass on a file this test cannot read: the index as known has 38 requires, 37 of them re-exports.
        expect(all.length, 'ecash-lib/dist/index.js: no require() found, its format changed').toBeGreaterThan(10);
        expect(reexports.length, 'ecash-lib/dist/index.js: no re-export found, its format changed').toBeGreaterThan(10);
        const reexported = reexports.map(m => m.index! + m[0].indexOf('require'));
        const others = all.filter(m => !reexported.includes(m.index!)).map(m => m[1]);
        expect(others).toEqual(['./initWasm.js']);
    });
});

describe('the alias reaches no library', () => {
    // `vite.config.ts` sends every bare 'ecash-lib' to the door, a library's own require included: a library that
    // needs a name the door lacks would get undefined. None of the page's runtime libraries, at any depth, uses it.
    it('no runtime dependency depends on ecash-lib', () => {
        const manifest = (dir: string): Record<string, unknown> => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
        const depsOf = (m: Record<string, unknown>): string[] =>
            ['dependencies', 'peerDependencies', 'optionalDependencies'].flatMap(k => Object.keys((m[k] as Record<string, string> | undefined) ?? {}));
        /** Where pnpm puts a package's own dependencies: the node_modules folder the package sits in. */
        const storeOf = (dir: string): string => {
            const at = dir.lastIndexOf('/node_modules/');
            expect(at, `not inside node_modules: ${dir}`).toBeGreaterThan(-1);
            return dir.slice(0, at + '/node_modules'.length);
        };
        const top = depsOf(manifest(ROOT));
        expect(top).toContain('ecash-lib');
        const seen = new Set<string>();
        const users: string[] = [];
        const visit = (name: string, store: string, from: string): void => {
            const dir = join(store, name);
            if (!existsSync(dir)) {
                // An optional or peer dependency that is not installed is not shipped either.
                const m = manifest(from);
                const required = Object.keys((m.dependencies as Record<string, string> | undefined) ?? {}).includes(name);
                expect(required, `${name}, needed by ${from}, is not installed`).toBe(false);
                return;
            }
            const real = realpathSync(dir);
            if (seen.has(real)) return;
            seen.add(real);
            const m = manifest(real);
            for (const dep of depsOf(m)) {
                if (dep === 'ecash-lib' && m.name !== 'gift') users.push(`${String(m.name)} (${real})`);
                if (dep !== 'ecash-lib') visit(dep, storeOf(real), real);
            }
        };
        for (const name of top) if (name !== 'ecash-lib') visit(name, join(ROOT, 'node_modules'), ROOT);
        // ecash-lib's own dependencies too: it must not reach itself by the bare name either.
        for (const dep of depsOf(manifest(realpathSync(LIB)))) visit(dep, storeOf(realpathSync(LIB)), realpathSync(LIB));
        expect(seen.size).toBeGreaterThan(top.length);
        expect(users).toEqual([]);
        expect(dirname(LIB)).toBe(join(ROOT, 'node_modules'));
    });
});
