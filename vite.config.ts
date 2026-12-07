import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { devGuard } from './dev/guard';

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
                // Every wrapper's full definition (layers, opening, tune) is fetched when a scene is first needed: its
                // file is named so `scripts/budget.mjs` can weigh it and fail the build if the shop ever fetches it at
                // once. Only the name is set here: what goes into the file is left to the bundler.
                chunkFileNames: info => (info.facadeModuleId?.endsWith('/src/wrappers/index.ts') ? 'assets/wrappers-[hash].js' : 'assets/[name]-[hash].js'),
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
        testTimeout: 20000,
    },
});
