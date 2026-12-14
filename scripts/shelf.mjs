/**
 * What the shop needs of each wrapper before anything is touched — its id, its words, its colours, the size of
 * its picture — written out on its own, so the page can draw the shelf without fetching every wrapper's scene.
 * And the list of the wrappers' scenes, each fetched on its own when it is first needed.
 *
 *   node scripts/shelf.mjs        writes src/wrappers/shelf.gen.ts and src/wrappers/scenes.gen.ts
 *
 * Run it after a wrapper is added or its name, blurb, theme or picture size changes (`pnpm build` runs it first;
 * `shelf.test.ts` fails while either file is out of date).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'vite';

/** The fields the shelf reads. Everything else (layers, the opening, the tune) stays with the full definition. */
export const SHELF_FIELDS = ['id', 'name', 'blurb', 'credit', 'ambient', 'theme', 'focus', 'size', 'backdrop'];

/** The light entry of one definition: its shelf fields, whether it has a tune of its own, and how many pictures it gives from. */
export function shelfEntry(def) {
    const out = Object.fromEntries(SHELF_FIELDS.filter(k => def[k] !== undefined).map(k => [k, def[k]]));
    out.tune = def.sound?.score !== undefined;
    out.picks = def.layers.find(l => l.picks !== undefined)?.picks?.length ?? 0;
    return out;
}

/** Each definition file the registry imports, with the name it is imported by: `import { wafer } from './wafer';`. */
export function registryImports(text) {
    return [...text.matchAll(/^import \{ ([A-Za-z0-9_$]+) \} from '\.\/([A-Za-z0-9_-]+)';$/gm)].map(m => ({ name: m[1], file: m[2] }));
}

const server = await createServer({ server: { middlewareMode: true, hmr: false }, appType: 'custom', logLevel: 'error', optimizeDeps: { noDiscovery: true, include: [] } });
try {
    const { WRAPPERS, LOCK_WRAPPER } = await server.ssrLoadModule('/src/wrappers/index.ts');
    const shelf = WRAPPERS.map(shelfEntry);
    const body = shelf.map(d => '    ' + JSON.stringify(d)).join(',\n');
    writeFileSync(
        'src/wrappers/shelf.gen.ts',
        `// Written by scripts/shelf.mjs from the wrappers' definitions. Do not edit by hand.\n` +
            `import type { WrapperDef } from '../stage/format';\n\n` +
            `/**\n` +
            ` * What the page needs of a wrapper before its scene is here: its words, its colours, the size of its picture,\n` +
            ` * whether it has a tune of its own (\`tune\`) and how many pictures it gives from (\`picks\`). The rest of it (layers,\n` +
            ` * the opening, the tune itself) is its scene, fetched on its own (\`./scenes\`).\n` +
            ` */\n` +
            `export type ShelfDef = Pick<WrapperDef, ${SHELF_FIELDS.map(f => `'${f}'`).join(' | ')}> & { readonly tune: boolean; readonly picks: number };\n\n` +
            `/** Every wrapper on the shelf, in the order of \`WRAPPERS\`. */\n` +
            `export const SHELF: readonly ShelfDef[] = [\n${body},\n];\n\n` +
            `/** The same of the lock a riddle gift wears before it is answered: never on the shelf, never named by a link. */\n` +
            `export const LOCK_SHELF: ShelfDef = ${JSON.stringify(shelfEntry(LOCK_WRAPPER))};\n`,
    );
    // Every definition the registry imports, by its id: one literal import each, so that the bundler gives each its own
    // file. Never a template: the bundler sees only what is written out.
    const registry = readFileSync('src/wrappers/index.ts', 'utf8');
    const byId = new Map();
    for (const { name, file } of registryImports(registry)) {
        const m = await server.ssrLoadModule(`/src/wrappers/${file}.ts`);
        const def = m[name];
        if (!def || typeof def.id !== 'string' || !Array.isArray(def.layers)) continue;
        if (!/^[a-z0-9-]{1,24}$/.test(def.id)) throw new Error(`shelf: bad wrapper id "${def.id}"`);
        if (byId.has(def.id)) throw new Error(`shelf: wrapper id "${def.id}" twice`);
        byId.set(def.id, { name, file });
    }
    const ids = [...WRAPPERS.map(d => d.id), LOCK_WRAPPER.id];
    for (const id of ids) if (!byId.has(id)) throw new Error(`shelf: no definition file found for "${id}"`);
    if (byId.size !== ids.length) throw new Error(`shelf: ${byId.size} definition files for ${ids.length} wrappers`);
    const loaders = ids.map(id => {
        const { name, file } = byId.get(id);
        return `    ${JSON.stringify(id)}: () => import('./${file}').then(m => m.${name}),`;
    });
    writeFileSync(
        'src/wrappers/scenes.gen.ts',
        `// Written by scripts/shelf.mjs from the wrappers' registry (\`./index\`). Do not edit by hand.\n` +
            `import type { WrapperDef } from '../stage/format';\n\n` +
            `/**\n` +
            ` * Each wrapper's scene (layers, opening, tune), fetched on its own: one file per wrapper, the shelf's and the\n` +
            ` * lock's. Read only through \`./scenes\`, which looks an id up as the object's own key.\n` +
            ` */\n` +
            `export const SCENES: Readonly<Record<string, () => Promise<WrapperDef>>> = {\n${loaders.join('\n')}\n};\n`,
    );
    console.log(`shelf: ${shelf.length} wrappers, ${ids.length} scenes`);
} finally {
    await server.close();
}
