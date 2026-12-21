// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { PAGES_IN_ONE_STEP, backupMain } from './backup';

/* The copy of the guard's database: taken in one step, whole, on the Node it runs on. */

const dirs: string[] = [];
const dirOf = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-backup-'));
    dirs.push(dir);
    return dir;
};
afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A database of many pages, in write-ahead mode as the guard keeps it. */
function manyPages(file: string, rows = 400): void {
    const db = new DatabaseSync(file);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('CREATE TABLE t (n INTEGER PRIMARY KEY, x BLOB)');
    const put = db.prepare('INSERT INTO t (x) VALUES (randomblob(3000))');
    db.exec('BEGIN');
    for (let i = 0; i < rows; i++) put.run();
    db.exec('COMMIT');
    db.close();
}

describe('guard backup', () => {
    it('takes every page of a database of many pages in one step', async () => {
        const dir = dirOf();
        const from = join(dir, 'guard.db');
        manyPages(from);
        const source = new DatabaseSync(from, { readOnly: true });
        let between = 0;
        try {
            const pages = await backup(source, join(dir, 'copy.db'), { rate: PAGES_IN_ONE_STEP, progress: () => void between++ });
            expect(pages).toBeGreaterThan(300);
        } finally {
            source.close();
        }
        expect(between).toBe(0);
    });

    it('makes a whole copy, and says ok', async () => {
        const dir = dirOf();
        const from = join(dir, 'guard.db');
        manyPages(from);
        const said = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
        vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
        const to = join(dir, 'copy.db');
        expect(await backupMain(from, [to])).toBe(0);
        expect(said).toHaveBeenCalledWith('ok\n');
        const copy = new DatabaseSync(to, { readOnly: true });
        try {
            expect(copy.prepare('SELECT count(*) AS n FROM t').get()).toEqual({ n: 400 });
        } finally {
            copy.close();
        }
    });
});
