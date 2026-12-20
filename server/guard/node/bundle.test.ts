// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/*
 * The one file of the guard is made only from files the commit it tells holds: the modules that went into it and lie
 * in the checkout must all be tracked by git.
 */

const ROOT = resolve(__dirname, '../../..');
type UntrackedOf = (ids: readonly string[], tracked: readonly string[], root: string) => string[];
const untrackedOf = async (): Promise<UntrackedOf> =>
    ((await import(/* @vite-ignore */ pathToFileURL(join(ROOT, 'scripts/guard-bundle.mjs')).href)) as { untrackedOf: UntrackedOf }).untrackedOf;

describe('the files the guard\'s one file is made from', () => {
    const root = '/work/gift';
    const tracked = ['server/guard/node/cli.ts', 'server/guard/node/a10.ts', 'server/guard/host/schema.sql'];

    it('pass when every one in the checkout is tracked, whatever the build made up or took from the packages', async () => {
        const check = await untrackedOf();
        const ids = [
            `${root}/server/guard/node/cli.ts`,
            `${root}/server/guard/node/a10.ts`,
            `${root}/server/guard/host/schema.sql?raw`,
            '\0vite/preload-helper',
            `${root}/node_modules/.pnpm/some@1.0.0/node_modules/some/index.js`,
            '/elsewhere/outside.js',
            'node:fs',
        ];
        expect(check(ids, tracked, root)).toEqual([]);
    });

    it('name each one in the checkout that is not tracked, such as a file standing in for a tracked one', async () => {
        const check = await untrackedOf();
        const ids = [`${root}/server/guard/node/cli.ts`, `${root}/server/guard/node/a10.js`, `${root}/server/guard/node/a10.js`, `${root}/server/extra.ts?x=1`];
        expect(check(ids, tracked, root)).toEqual(['server/extra.ts', 'server/guard/node/a10.js']);
    });
});
