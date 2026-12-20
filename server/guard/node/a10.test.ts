// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { FULL, QUICK, a10Main, addressOf, giverOf } from './a10';
import { netOf } from '../host/net';

/*
 * The measure of the host under set loads, at a tenth of its size: it runs every load over a new database file,
 * prints a row for each, leaves a whole database with its big link in it, and refuses where it could reach a guard
 * that runs.
 */

const dirs: string[] = [];
const dirOf = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'guard-a10-'));
    dirs.push(dir);
    return dir;
};

// The measure asks no network: a fetch from anywhere in it fails the run.
beforeEach(() => {
    vi.stubGlobal('fetch', () => {
        throw new Error('no network in a10');
    });
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const LOADS = ['commit', 'draw: enter', 'draw: read', 'check-in: ahead', 'check-in: draw read', 'big link: new', 'big link: asks', 'sweep: one run', 'sweep: every slice'];

describe('a10', () => {
    it('runs every load over a new file, prints a row for each, and leaves a whole database with its big link', async () => {
        const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
        const file = join(dirOf(), 'a10.db');
        let out = '';
        expect(await a10Main({ GUARD_DB: file }, ['--quick'], text => void (out += text))).toBe(0);
        expect(errors).not.toHaveBeenCalled();
        const lines = out.trim().split('\n');
        expect(lines[0]).toMatch(/^load\s+count\s+total ms/);
        for (const load of LOADS) {
            const row = lines.find(l => l.startsWith(load + ' '));
            expect(row, load).toBeDefined();
            expect(row!.trim().endsWith('yes'), load).toBe(true);
        }
        expect(lines.at(-1)).toMatch(/^database: whole;/);

        const db = new DatabaseSync(file, { readOnly: true });
        try {
            expect(db.prepare('PRAGMA integrity_check').all()).toEqual([{ integrity_check: 'ok' }]);
            const big = db.prepare("SELECT json_array_length(data, '$.sealed') AS gifts FROM links WHERE live = 2").all() as { gifts: number }[];
            expect(big).toEqual([{ gifts: QUICK.bigGifts }]);
            // The sweep's records are there, and the payments of no record are gone.
            expect(Number((db.prepare('SELECT count(*) AS n FROM links').get() as { n: number }).n)).toBeGreaterThanOrEqual(QUICK.records);
            expect(Number((db.prepare('SELECT count(*) AS n FROM funds WHERE lid NOT IN (SELECT lid FROM links)').get() as { n: number }).n)).toBe(0);
        } finally {
            db.close();
        }
    }, 120_000);

    it('refuses a file that is there already, and touches it not', async () => {
        const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
        const file = join(dirOf(), 'a10.db');
        writeFileSync(file, 'kept');
        let out = '';
        expect(await a10Main({ GUARD_DB: file }, ['--quick'], text => void (out += text))).toBe(1);
        expect(out).toBe('');
        expect(errors).toHaveBeenCalledWith(expect.stringContaining('not there yet'));
        const wal = join(dirOf(), 'b.db');
        writeFileSync(`${wal}-wal`, '');
        expect(await a10Main({ GUARD_DB: wal }, ['--quick'], text => void (out += text))).toBe(1);
        expect(await a10Main({}, ['--quick'], text => void (out += text))).toBe(1);
        expect(out).toBe('');
    });

    it.each(['on', 'off', ''])('refuses while GUARD_MODE is set, to %j included', async mode => {
        const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
        const file = join(dirOf(), 'a10.db');
        expect(await a10Main({ GUARD_DB: file, GUARD_MODE: mode }, ['--quick'], () => undefined)).toBe(1);
        expect(errors).toHaveBeenCalledWith(expect.stringContaining('GUARD_MODE'));
        expect(() => new DatabaseSync(file, { readOnly: true })).toThrow();
    });

    it('tells how it is used when given another word', async () => {
        const errors = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
        expect(await a10Main({ GUARD_DB: join(dirOf(), 'a10.db') }, ['--fast'], () => undefined)).toBe(2);
        expect(errors).toHaveBeenCalledWith(expect.stringContaining('usage'));
    });
});

describe('the addresses of a10', () => {
    const inRange = (address: string, prefix: number[], bits: number): boolean => {
        const value = (q: number[]): number => q.reduce((a, b) => a * 256 + b, 0);
        const quad = address.split('.').map(Number);
        const span = 2 ** (32 - bits);
        return Math.floor(value(quad) / span) === Math.floor(value(prefix) / span);
    };

    it('come from the ranges set aside for tests, and each asker is a network of its own', () => {
        const nets = new Set<string>();
        let askers = 0;
        for (const load of [2, 3, 4]) {
            for (let n = 0; n < Math.max(FULL.drawSeats, FULL.checkins, FULL.bigGifts); n++) {
                const address = addressOf(load, n);
                expect(inRange(address, [198, 18, 0, 0], 15), address).toBe(true);
                nets.add(netOf(address)!);
                askers++;
            }
        }
        expect(nets.size).toBe(askers);
        const givers = Array.from({ length: 768 }, (_, n) => giverOf(n));
        for (const address of givers) expect(inRange(address, [192, 0, 2, 0], 24) || inRange(address, [198, 51, 100, 0], 24) || inRange(address, [203, 0, 113, 0], 24), address).toBe(true);
        expect(new Set(givers.map(a => netOf(a))).size).toBe(768);
    });

    it('run out rather than leave those ranges', () => {
        expect(() => addressOf(2, 4096)).toThrow();
        expect(() => addressOf(32, 0)).toThrow();
        expect(() => giverOf(768)).toThrow();
    });
});
