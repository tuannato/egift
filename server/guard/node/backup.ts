/*
 * `backup <file>`: a copy of the guard's database, whole and as it was at one moment, taken while the guard runs and
 * writes. It is made on a connection of its own, in one step: the copy reads one moment of the database from its
 * first page to its last, and a write of the guard meanwhile is in the database but not in the copy. The file must
 * not be there yet; the copy is made readable by its owner alone, and checked before it is told done.
 */
import { chmodSync, existsSync } from 'node:fs';
import { DatabaseSync, backup as copy } from 'node:sqlite';

/**
 * How many pages one step of the copy takes: the most Node takes (the largest signed whole number of 32 bits), far
 * more pages than a database of the guard holds, so the copy is one step.
 */
export const PAGES_IN_ONE_STEP = 2 ** 31 - 1;

/** Takes the copy of the database at `from` into `to`. Says the code to exit with. */
export async function backupMain(from: string | undefined, args: readonly string[]): Promise<number> {
    const to = args[0];
    if (typeof from !== 'string' || from.length === 0 || typeof to !== 'string' || to.length === 0 || args.length !== 1) {
        process.stderr.write('usage: GUARD_DB=<database> guard backup <file>\n');
        return 2;
    }
    if (existsSync(to) || existsSync(`${to}-wal`) || existsSync(`${to}-journal`)) {
        process.stderr.write('guard backup: the file is there already\n');
        return 1;
    }
    if (!existsSync(from)) {
        process.stderr.write('guard backup: there is no database\n');
        return 1;
    }
    let source: DatabaseSync | null = null;
    try {
        source = new DatabaseSync(from, { readOnly: true });
        // Every page in one step: a copy made in many steps starts again whenever the guard writes between two.
        await copy(source, to, { rate: PAGES_IN_ONE_STEP });
        chmodSync(to, 0o600);
    } catch {
        process.stderr.write('guard backup: the copy could not be made\n');
        return 1;
    } finally {
        source?.close();
    }
    let check: DatabaseSync | null = null;
    try {
        check = new DatabaseSync(to, { readOnly: true });
        const said = check.prepare('PRAGMA integrity_check').all();
        if (said.length !== 1 || said[0]!.integrity_check !== 'ok') throw new Error('not whole');
    } catch {
        process.stderr.write('guard backup: the copy did not pass its check\n');
        return 1;
    } finally {
        check?.close();
    }
    process.stdout.write('ok\n');
    return 0;
}
