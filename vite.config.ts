import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';
import { devGuard } from './dev/guard';

/**
 * Each wrapper's scene is a file of its own, named after the wrapper: `scene-<id>-<hash>.js`. The ids are read from the
 * list of scenes (`src/wrappers/scenes.gen.ts`, written by `scripts/shelf.mjs`), not guessed from file names, so no
 * other small module the bundler happens to put in a file of its own is ever named a scene. The one part they share
 * (`src/wrappers/tune.ts`) is named too: `tune-<hash>.js`.
 */
const WRAPPERS_DIR = fileURLToPath(new URL('./src/wrappers/', import.meta.url));
const SCENE_OF = new Map(
    [...readFileSync(new URL('./src/wrappers/scenes.gen.ts', import.meta.url), 'utf8').matchAll(/^\s*"([a-z0-9-]{1,24})": \(\) => import\('\.\/([A-Za-z0-9_-]+)'\)/gm)].map(m => [WRAPPERS_DIR + m[2] + '.ts', m[1]!]),
);
const TUNE = WRAPPERS_DIR + 'tune.ts';

export default defineConfig({
    server: { port: 5183, strictPort: true },
    // The guard of guarded links, for the dev server only (`dev/guard.ts`): it applies to `serve` and is in no build.
    plugins: [devGuard()],
    // The signing library's index pulls in every part of it; the page goes through `src/core/ecashLib.ts`, which does
    // the library's own start-up and then names only the files the page uses. Exactly 'ecash-lib': the files that
    // door reads ('ecash-lib/dist/…') are not redirected. Vitest reads this file too, so the tests go the same way.
    // `scripts/recover-page.mjs` builds without this file and keeps the whole library.
    resolve: { alias: [{ find: /^ecash-lib$/, replacement: fileURLToPath(new URL('./src/core/ecashLib.ts', import.meta.url)) }] },
    preview: { port: 5184, strictPort: true },
    build: {
        target: 'es2022',
        sourcemap: false,
        rollupOptions: {
            output: {
                // Each wrapper's scene (layers, opening, tune) is fetched on its own when it is first needed: its file is
                // named after the wrapper (`SCENE_OF` above), so `scripts/budget.mjs` can weigh each and fail the build if
                // anything loads one at once. Only the name is set here: what goes into the file is left to the bundler.
                //
                // The file the shop's entry shares with every lazy piece (reading a link, the shelf, the list of scenes)
                // is named after the link's reader, as the bundler used to name it on its own: `scripts/budget.mjs`
                // knows it by that name.
                //
                // What the heavy piece and the support page (`src/ui/support.ts`) both use (drawing a QR, copying, the
                // shape of a payment request) the bundler puts in a file of its own: it is named here too, so the budget
                // weighs it with each of the two. Only the name: the bundler still decides what goes in it.
                chunkFileNames: info =>
                    info.facadeModuleId != null && SCENE_OF.has(info.facadeModuleId)
                        ? `assets/scene-${SCENE_OF.get(info.facadeModuleId)}-[hash].js`
                        : info.facadeModuleId === TUNE
                          ? 'assets/tune-[hash].js'
                          : info.moduleIds.some(id => id.endsWith('/src/core/roads.ts'))
                            ? 'assets/request-[hash].js'
                            : info.moduleIds.some(id => id.endsWith('/src/core/link.ts'))
                              ? 'assets/link-[hash].js'
                              : 'assets/[name]-[hash].js',
                // The signing library's compiled core (one long block that does not compress, most of what a gift's
                // recipient fetches) goes into a file of its own: it changes only when the library does, so a release
                // that changes the page's own code does not make a visitor fetch it again. Only that one module is
                // named: it depends on nothing, so nothing the shop needs follows it out of the shop's files.
                manualChunks: id => {
                    if (id.endsWith('/ecash-lib/dist/ffi/ecash_lib_wasm_bg_browser.js')) return 'signing';
                    return undefined;
                },
            },
        },
    },
    test: {
        environment: 'happy-dom',
        include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
        // The tests of the guard's host as a process of its own run apart (`pnpm test:box`).
        exclude: [...configDefaults.exclude, 'server/**/*.box.test.ts'],
        testTimeout: 20000,
    },
});
