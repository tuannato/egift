/*
 * The guard's settings on a host that keeps running between requests: the same names and the same text as the
 * platform's settings (`HostEnv` of `../host/serve.ts`), read once from the process's environment. Only the names the
 * guard reads are taken; nothing else of the environment reaches it.
 *
 * The salt is read from a file named `guard-salt` in the directory the service manager names for the service's
 * credentials (`CREDENTIALS_DIRECTORY`) when there is one, and from `GUARD_SALT` otherwise. The commit is the one the
 * bundle was made from, written into it when it was made; `GUARD_COMMIT` is read only where nothing was written.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HostEnv } from '../host/serve';

/** Written in by the bundle when it is made: the commit it was made from. */
declare const __GUARD_COMMIT__: string | undefined;

/** The settings the guard reads, by their names. */
export const SETTINGS = [
    'GUARD_MODE',
    'GUARD_HOSTS',
    'GUARD_PAGES',
    'GUARD_SWEEP_EVERY',
    'GUARD_BIG_MOST',
    'GUARD_FEE_SMALL',
    'GUARD_FEE_BIG',
    'GUARD_LINKS_MOST',
    'GUARD_ROWS_MOST',
    'GUARD_SQL_MOST',
    'GUARD_FETCH_MOST',
    'GUARD_TIDY_MOST',
    'GUARD_CALLS_MOST',
    'GUARD_LINE',
    'GUARD_LINE_LIGHT',
    'GUARD_LINE_EARLY',
    'GUARD_SURGE_AT',
    'GUARD_PROOF',
] as const;

/** The environment, as far as it is read here. */
export type Environment = Readonly<Record<string, string | undefined>>;

/** The name of the salt's file among the service's credentials. */
export const SALT_FILE = 'guard-salt';

/** The salt as text: from the service's credentials when they are there and hold it, else from `GUARD_SALT`. */
export function saltOf(source: Environment): string | undefined {
    const dir = source.CREDENTIALS_DIRECTORY;
    if (typeof dir === 'string' && dir.length > 0) {
        try {
            return readFileSync(join(dir, SALT_FILE), 'utf8');
        } catch {
            /* not there: the setting is read instead */
        }
    }
    return source.GUARD_SALT;
}

/** The commit written into the bundle, else `GUARD_COMMIT`. */
export function commitOf(source: Environment): string | undefined {
    return typeof __GUARD_COMMIT__ === 'string' && __GUARD_COMMIT__.length > 0 ? __GUARD_COMMIT__ : source.GUARD_COMMIT;
}

/** The guard's settings from the environment, without its database. */
export function envOf(source: Environment): HostEnv {
    const env: Record<string, string> = {};
    for (const name of SETTINGS) {
        const value = source[name];
        if (typeof value === 'string') env[name] = value;
    }
    const salt = saltOf(source);
    if (typeof salt === 'string') env.GUARD_SALT = salt;
    const commit = commitOf(source);
    if (typeof commit === 'string') env.GUARD_COMMIT = commit;
    return Object.freeze(env) as HostEnv;
}
