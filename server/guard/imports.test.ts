// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The server never loads the page's signing library, nor the page's keys or its way of signing: the library starts by
 * compiling its core from bytes, which the platform does not allow, and all the guard's operations would stop with it.
 * Every file the server's code reaches is walked here, as written (`import … from`, `export … from`, `import(…)`).
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const FORBIDDEN_FILES = ['src/core/keys.ts', 'src/core/ecashLib.ts', 'src/core/guard/ownSign.ts', 'src/core/guard/gifts.ts', 'src/core/tx.ts'];
const FORBIDDEN_PACKAGES = /^ecash-lib(?:\/|$)/;

const walk = (dir: string): string[] => readdirSync(dir).flatMap(n => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));
const isOwn = (f: string): boolean => /\.ts$/.test(f) && !/\.test\.ts$/.test(f) && !/[\\/]testkit\.ts$/.test(f);

function specifiers(file: string): string[] {
    const code = readFileSync(file, 'utf8');
    const out: string[] = [];
    for (const m of code.matchAll(/(?:^|[\s;])(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) out.push(m[1]!);
    for (const m of code.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]!);
    return out;
}

function resolveFile(from: string, spec: string): string | null {
    // A file read as text (`?raw`) is the file itself.
    const base = resolve(dirname(from), spec.replace(/\?raw$/, ''));
    for (const f of [base, `${base}.ts`, join(base, 'index.ts'), base.replace(/\.js$/, '.ts')]) if (existsSync(f) && statSync(f).isFile()) return f;
    return null;
}

/** Every file reached from the server's own, and every package named on the way, with one path that reaches it. */
function reach(): { files: Map<string, string>; packages: Map<string, string> } {
    const starts = [...walk(join(ROOT, 'server')), ...walk(join(ROOT, 'functions'))].filter(isOwn);
    const files = new Map<string, string>(starts.map(f => [f, relative(ROOT, f)]));
    const packages = new Map<string, string>();
    const todo = [...starts];
    while (todo.length > 0) {
        const f = todo.pop()!;
        for (const spec of specifiers(f)) {
            if (!spec.startsWith('.')) {
                if (!packages.has(spec)) packages.set(spec, `${files.get(f)} -> ${spec}`);
                continue;
            }
            const to = resolveFile(f, spec);
            if (to === null) throw new Error(`${relative(ROOT, f)} names ${spec}, which is not found`);
            if (!files.has(to)) {
                files.set(to, `${files.get(f)} -> ${relative(ROOT, to)}`);
                todo.push(to);
            }
        }
    }
    return { files, packages };
}

describe("what the server's code reaches", () => {
    it("is never the page's signing library, its keys, or its way of signing", () => {
        const { files, packages } = reach();
        const bad = [...FORBIDDEN_FILES.map(f => join(ROOT, f)).filter(f => files.has(f)).map(f => files.get(f)!), ...[...packages].filter(([p]) => FORBIDDEN_PACKAGES.test(p)).map(([, path]) => path)];
        expect(bad).toEqual([]);
        // The walk sees what it must: the checker the server does use, loaded where it is.
        expect([...packages.keys()]).toContain('@noble/curves/secp256k1.js');
        expect(files.has(join(ROOT, 'server/guard/own.ts'))).toBe(true);
        expect(files.has(join(ROOT, 'src/core/guard/own.ts'))).toBe(true);
    });

    it('of a host that runs as one process is Node\'s own modules and the server\'s own files, and no package', () => {
        const NODE = join(ROOT, 'server/guard/node');
        const own = walk(NODE).filter(isOwn);
        expect(own.map(f => relative(NODE, f)).sort()).toEqual(expect.arrayContaining(['cli.ts', 'db.ts', 'main.ts', 'ops.ts']));
        const bad = own.flatMap(f =>
            specifiers(f)
                .filter(spec => (spec.startsWith('.') ? !(resolveFile(f, spec) ?? '').startsWith(join(ROOT, 'server') + '/') : !spec.startsWith('node:')))
                .map(spec => `${relative(ROOT, f)} -> ${spec}`),
        );
        expect(bad).toEqual([]);
    });

    it('would see one that did', () => {
        expect(specifiers(join(ROOT, 'src/core/guard/ownSign.ts'))).toContain('../keys');
        expect(specifiers(join(ROOT, 'src/core/ecashLib.ts')).some(s => FORBIDDEN_PACKAGES.test(s))).toBe(true);
    });
});
