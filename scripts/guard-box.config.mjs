/**
 * The tests of the guard's host run as a process of its own (`pnpm test:box`): over a real Unix socket and a real
 * port, with the bundled file started as a child process, stopped, and killed in the middle of its writes. They are
 * not part of `pnpm test` (and so not of `pnpm build`): they wait on processes and on the clock.
 */
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    root: fileURLToPath(new URL('..', import.meta.url)),
    test: {
        environment: 'node',
        include: ['server/**/*.box.test.ts'],
        testTimeout: 60000,
        hookTimeout: 180000,
        fileParallelism: false,
    },
});
