/**
 * After `vite build`: one page per wrapper, so that a link in that wrapper
 * shows that wrapper's share card.
 *
 *   dist/<id>/index.html   the same app, with og:image = /og/<id>.jpg
 *
 * A gift link is `https://egift.cash/<id>/#…`. A chat app asks the host for
 * `/<id>/` (never for what follows `#`) and draws the card named there. The
 * page is otherwise the built index.html, with one addition: it asks for the
 * heavy piece and the wrapper's own scene ahead of time, since a gift needs
 * them. Assets are addressed from the root, and the app reads the fragment only.
 *
 * Fails the build when a wrapper has no card or no thumbnail: draw it with `node scripts/og-cards.mjs <id>`.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { versions } from './art-version.mjs';

const SITE = 'https://egift.cash';
// The share card is asked for with the version of the wrapper's pictures, as the page asks for the pictures.
const VERSION = versions();
// The wrappers on the shelf, by id, from the list of scenes (`scripts/shelf.mjs`): every one but the lock, which no
// link names.
const ids = [...readFileSync('src/wrappers/scenes.gen.ts', 'utf8').matchAll(/^\s*"([a-z0-9-]{1,24})": \(\) => import\(/gm)].map(m => m[1]).filter(id => id !== 'lock');
const html = readFileSync('dist/index.html', 'utf8');
const swap = (page, prop, value) => {
    const re = new RegExp(`(<meta property="${prop}" content=")[^"]*(")`);
    if (!re.test(page)) throw new Error(`share-pages: index.html has no ${prop}`);
    return page.replace(re, `$1${value}$2`);
};
// A wrapper's page is where a gift link lands, and a gift needs the heavy piece and that wrapper's scene: the page
// asks for those files while it is still being read, before the entry script has run. The shop's own page does not.
// The heavy piece imports the small file it shares with the support page (the QR, copying, the shape of a payment
// request), so that file is asked for early too, as it was when it was part of the heavy piece. Each scene file is
// named after its wrapper (`vite.config.ts`); the part the scenes share (`tune-*.js`) comes with it, when the bundler
// made it a file of its own. Only the page's own wrapper: not the default one a paid wrapper stands behind until it
// is seen paid for, nor the lock of a riddle, which the page fetches itself as it starts. The giver's screens
// (`giver-*.js`) are not asked for: a gift's recipient never needs them.
const built = readdirSync('dist/assets');
const preload = f => `      <link rel="modulepreload" crossorigin href="/assets/${f}">\n`;
const ahead = [/^heavy-.*\.js$/, /^signing-.*\.js$/, /^request-.*\.js$/].map(re => {
    const found = built.filter(f => re.test(f));
    if (found.length !== 1) throw new Error(`share-pages: expected one file for ${re}, found ${found.length}`);
    return preload(found[0]);
});
const tunes = built.filter(f => /^tune-[\w-]{8}\.js$/.test(f));
if (tunes.length > 1) throw new Error(`share-pages: expected at most one file for the scenes' shared part, found ${tunes.length}`);
/** The page's own wrapper's scene: `scene-<id>-<hash>.js`, the hash exactly 8 letters, so that `a` is never `a-b`. */
const sceneOf = id => {
    const found = built.filter(f => f.startsWith(`scene-${id}-`) && f.length === `scene-${id}-`.length + 8 + 3 && /^[\w-]{8}\.js$/.test(f.slice(`scene-${id}-`.length)));
    if (found.length !== 1) throw new Error(`share-pages: expected one scene file for ${id}, found ${found.length}`);
    return found[0];
};
if (!html.includes('    </head>')) throw new Error('share-pages: index.html has no closing head to add to');
const missing = [];
for (const id of ids) {
    if (!/^[a-z0-9-]{1,24}$/.test(id)) throw new Error(`share-pages: bad wrapper id "${id}"`);
    if (!existsSync(`public/og/${id}.jpg`) || !existsSync(`public/thumbs/${id}.webp`) || !VERSION[id]) {
        missing.push(id);
        continue;
    }
    let page = swap(html, 'og:image', `${SITE}/og/${id}.jpg?v=${VERSION[id]}`);
    page = swap(page, 'og:url', `${SITE}/${id}/`);
    page = swap(page, 'og:title', 'A gift is waiting inside — eGift');
    page = swap(page, 'og:description', 'Open the link to see it. eCash, wrapped into a link.');
    page = page.replace('    </head>', ahead.join('') + preload(sceneOf(id)) + tunes.map(preload).join('') + '    </head>');
    mkdirSync(`dist/${id}`, { recursive: true });
    writeFileSync(`dist/${id}/index.html`, page);
}
if (missing.length) {
    console.error(`share-pages: no share card or thumbnail for: ${missing.join(', ')}. Run: node scripts/og-cards.mjs ${missing.join(' ')}`);
    process.exit(1);
}
// The signing library starts from a copy of its compiled core carried inside its own JavaScript; the bundler also
// writes the same bytes out as a file. The only thing that names that file is the library's other way of starting
// (a fetch), which nothing calls: so the file is removed. The build stops if the library no longer carries its own
// copy, since the file would then be needed.
const assets = readdirSync('dist/assets');
const carried = assets.filter(f => /^signing-.*\.js$/.test(f));
for (const f of assets.filter(f => f.endsWith('.wasm'))) {
    if (carried.length !== 1) throw new Error('share-pages: the signing core is not in a file of its own; ' + f + ' may be needed');
    rmSync(`dist/assets/${f}`);
}
console.log(`share-pages: ${ids.length} wrapper pages`);
