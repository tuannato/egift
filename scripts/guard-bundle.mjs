/**
 * The guard for a host that runs it as one long process: ONE file, `dist-guard/guard.mjs`, run by Node alone.
 *
 *   node scripts/guard-bundle.mjs
 *
 * Its entry is `server/guard/node/cli.ts`. Everything it reaches is put inside the file, the database's schema and
 * the checker the guard loads on first use included; only Node's own modules (`node:…`) are left to Node. The page's
 * build settings (`vite.config.ts`) are not read: they are the page's, not the guard's.
 *
 * The commit the file is made from is written into it, for `version` to tell: `GUARD_COMMIT` from the environment
 * when it is set, else the checkout's `HEAD`. A checkout whose tracked files have changes not yet committed makes no
 * file then: the file would tell a commit whose code it does not hold. Files git does not track do not count.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { build } from 'vite';

const OUT_DIR = 'dist-guard';
const OUT_FILE = 'guard.mjs';

function commitOf() {
    const set = (process.env.GUARD_COMMIT ?? '').trim().toLowerCase();
    if (set !== '') {
        if (!/^[0-9a-f]{7,40}$/.test(set)) throw new Error('guard-bundle: GUARD_COMMIT is not a commit');
        return set;
    }
    const changed = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], { encoding: 'utf8' }).trim();
    if (changed !== '') throw new Error('guard-bundle: tracked files have changes not committed; commit them first, or name the commit with GUARD_COMMIT');
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim().toLowerCase();
}

const ENTRY = 'server/guard/node/cli.ts';

/**
 * Makes the file from `entry` into `outDir`, with `commit` written in, and gives its path. A caller that names the
 * commit itself (a test) is not asked whether the checkout has changes.
 */
export async function bundle({ entry = ENTRY, outDir = OUT_DIR, commit = commitOf() } = {}) {
    await build({
        configFile: false,
        logLevel: 'warn',
        publicDir: false,
        define: { __GUARD_COMMIT__: JSON.stringify(commit) },
        ssr: { target: 'node', noExternal: true },
        build: {
            ssr: entry,
            outDir,
            emptyOutDir: true,
            target: 'node22',
            sourcemap: false,
            minify: false,
            rollupOptions: {
                // Node's own modules are Node's; everything else goes into the one file.
                external: [/^node:/],
                output: { format: 'es', entryFileNames: OUT_FILE, inlineDynamicImports: true },
            },
        },
    });
    const file = `${outDir}/${OUT_FILE}`;
    const code = readFileSync(file, 'utf8');
    // The file asks Node for its own modules and for nothing else.
    const asked = [...code.matchAll(/(?:^|[\s;])(?:import|export)\s*(?:[^'"]*?\sfrom\s*)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/gm)].map(m => m[1] ?? m[2] ?? m[3]);
    const other = asked.filter(spec => !spec.startsWith('node:'));
    if (other.length > 0) throw new Error(`guard-bundle: the file asks for ${[...new Set(other)].join(', ')}`);
    if (entry === ENTRY && !code.includes(JSON.stringify(commit))) throw new Error('guard-bundle: the commit is not in the file');
    return file;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    try {
        process.stdout.write(`${await bundle()}\n`);
    } catch (err) {
        process.stderr.write(`${err instanceof Error ? err.message : 'guard-bundle: failed'}\n`);
        process.exit(1);
    }
}
