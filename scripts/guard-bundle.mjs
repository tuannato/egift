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
 * when it is set, else the checkout's `HEAD`. The file is then made only from what that commit holds: a checkout
 * whose tracked files have changes not yet committed makes no file, and neither does one where a file git does not
 * track went into it (a file of the checkout can stand in for a tracked one of the same name). Either way the file
 * would tell a commit whose code it does not hold. The packages it takes in are pinned by the lockfile, not by git.
 *
 * The file is there only after a run that passed every check: the one of an earlier run is removed before anything is
 * asked, and the one just built is removed when a check refuses it. Nothing else in its directory is removed for that.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, rmSync } from 'node:fs';
import { isAbsolute, relative, sep } from 'node:path';
import { build } from 'vite';

const OUT_DIR = 'dist-guard';
const OUT_FILE = 'guard.mjs';

/** The commit named in the environment, or '' when none is. */
const namedCommit = () => (process.env.GUARD_COMMIT ?? '').trim().toLowerCase();

function commitOf() {
    const set = namedCommit();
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
 * The modules among `ids` (as the build names them) that lie in the checkout at `root` and are not among `tracked`
 * (paths from `root`, with `/` between their parts). Modules the build made up itself, and the packages, are not asked
 * about.
 */
export function untrackedOf(ids, tracked, root) {
    const known = new Set(tracked);
    const found = new Set();
    for (const id of ids) {
        if (typeof id !== 'string' || id.startsWith('\0')) continue;
        const path = id.split('?')[0];
        if (!isAbsolute(path)) continue;
        const from = relative(root, path);
        if (from === '' || from.startsWith('..') || isAbsolute(from)) continue;
        const parts = from.split(sep);
        if (parts.includes('node_modules')) continue;
        const name = parts.join('/');
        if (!known.has(name)) found.add(name);
    }
    return [...found].sort();
}

/** The files git tracks in the checkout, and where it is. */
function trackedFiles() {
    const root = realpathSync(execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim());
    const tracked = execFileSync('git', ['-C', root, 'ls-files', '-z', '--full-name'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(name => name !== '');
    return { root, tracked };
}

/**
 * Makes the file from `entry` into `outDir`, with `commit` written in, and gives its path. A caller that names the
 * commit itself (a test), here or in GUARD_COMMIT, is not asked whether the checkout has changes or what it tracks.
 * When it throws, there is no file at that path.
 */
export async function bundle({ entry = ENTRY, outDir = OUT_DIR, commit } = {}) {
    const file = `${outDir}/${OUT_FILE}`;
    rmSync(file, { force: true });
    try {
        await buildChecked({ entry, outDir, commit, file });
    } catch (err) {
        rmSync(file, { force: true });
        throw err;
    }
    return file;
}

/** Builds `file` in `outDir` and checks it: throws when it may not be used, and leaves it to the caller to remove. */
async function buildChecked({ entry, outDir, commit, file }) {
    // Only a commit taken from the checkout itself is held to what the checkout tracks.
    const fromCheckout = commit === undefined && namedCommit() === '';
    commit ??= commitOf();
    const built = await build({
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
    if (fromCheckout) {
        const outputs = Array.isArray(built) ? built : [built];
        const ids = outputs.flatMap(o => (o && Array.isArray(o.output) ? o.output.flatMap(part => part.moduleIds ?? []) : []));
        if (ids.length === 0) throw new Error('guard-bundle: the build named none of the files that went into it');
        const { root, tracked } = trackedFiles();
        const stray = untrackedOf(ids, tracked, root);
        if (stray.length > 0) throw new Error(`guard-bundle: files git does not track went into it (${stray.join(', ')}); commit them or remove them, or name the commit with GUARD_COMMIT`);
    }
    const code = readFileSync(file, 'utf8');
    // The file asks Node for its own modules and for nothing else.
    const asked = [...code.matchAll(/(?:^|[\s;])(?:import|export)\s*(?:[^'"]*?\sfrom\s*)?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)|\brequire\(\s*['"]([^'"]+)['"]\s*\)/gm)].map(m => m[1] ?? m[2] ?? m[3]);
    const other = asked.filter(spec => !spec.startsWith('node:'));
    if (other.length > 0) throw new Error(`guard-bundle: the file asks for ${[...new Set(other)].join(', ')}`);
    if (entry === ENTRY && !code.includes(JSON.stringify(commit))) throw new Error('guard-bundle: the commit is not in the file');
}

if (import.meta.url === `file://${process.argv[1]}`) {
    try {
        process.stdout.write(`${await bundle()}\n`);
    } catch (err) {
        process.stderr.write(`${err instanceof Error ? err.message : 'guard-bundle: failed'}\n`);
        process.exit(1);
    }
}
