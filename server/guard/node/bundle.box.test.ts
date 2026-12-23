// @vitest-environment node
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * The bundling script run as it is run by hand, in a small git repository of its own: a file is made from a clean
 * checkout, and a run that is refused leaves none, neither its own nor one of an earlier run.
 */

const SCRIPT = join(resolve(dirname(fileURLToPath(import.meta.url)), '../../..'), 'scripts/guard-bundle.mjs');
const PART = 'server/guard/node/part.ts';
const EARLIER = '/* the file of an earlier run */\n';

let repo = '';
let out = '';
let beside = '';

/** The environment without a commit named in it, and without anything that points git at another repository. */
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'GUARD_COMMIT' && !name.startsWith('GIT_')));
const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, env, encoding: 'utf8' }).trim();
const put = (name: string, text: string): void => {
    mkdirSync(dirname(join(repo, name)), { recursive: true });
    writeFileSync(join(repo, name), text);
};
const run = (): { status: number | null; stdout: string; stderr: string } => spawnSync(process.execPath, [SCRIPT], { cwd: repo, env, encoding: 'utf8' });

beforeAll(() => {
    repo = realpathSync(mkdtempSync(join(tmpdir(), 'guard-bundle-')));
    out = join(repo, 'dist-guard/guard.mjs');
    beside = join(repo, 'dist-guard/beside.txt');
    git('init', '-q');
    put('.gitignore', 'dist-guard\n');
    put('server/guard/node/cli.ts', "import { part } from './part';\ndeclare const __GUARD_COMMIT__: string;\nconsole.log(part, __GUARD_COMMIT__);\n");
    put(PART, "export const part: string = 'the tracked part';\n");
    git('add', '.');
    git('-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--no-verify', '-m', 'first');
});

beforeEach(() => {
    git('checkout', '-q', '--', '.');
    git('clean', '-fdq');
    put('dist-guard/guard.mjs', EARLIER);
    put('dist-guard/beside.txt', 'beside\n');
});

afterAll(() => {
    if (repo !== '') rmSync(repo, { recursive: true, force: true });
});

describe('the bundling script', () => {
    it('makes the file from a clean checkout, in place of an earlier one, with its commit in it', () => {
        const said = run();
        expect(said.stderr).toBe('');
        expect(said.status).toBe(0);
        expect(said.stdout.trim()).toBe('dist-guard/guard.mjs');
        const code = readFileSync(out, 'utf8');
        expect(code).toContain('the tracked part');
        expect(code).toContain(git('rev-parse', 'HEAD'));
        expect(code).not.toContain('an earlier run');
    });

    it('refuses a checkout with a tracked file changed, and leaves no file, and what is beside it as it was', () => {
        put(PART, "export const part: string = 'a changed part';\n");
        const said = run();
        expect(said.status).toBe(1);
        expect(said.stderr).toContain('changes not committed');
        expect(existsSync(out)).toBe(false);
        expect(readFileSync(beside, 'utf8')).toBe('beside\n');
    });

    it('refuses a build that took in a file git does not track, names it, and leaves no file', () => {
        // Found before the tracked `part.ts` when the entry asks for './part'.
        put('server/guard/node/part.js', "export const part = 'a stray part';\n");
        const said = run();
        expect(said.status).toBe(1);
        expect(said.stderr).toContain('files git does not track went into it (server/guard/node/part.js)');
        expect(existsSync(out)).toBe(false);
    });
});
