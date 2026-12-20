/**
 * The last step of `pnpm build`: the build fails when the page has grown past
 * what it is allowed to weigh. The numbers are ceilings, not targets; raise
 * one only on purpose, in the same change that needs it.
 *
 *   - what the shop must fetch before it can draw (the entry script and what
 *     it preloads), gzipped
 *   - each wrapper's scene, a file of its own fetched when it is needed, and the part they share, gzipped
 *   - the heavy piece (everything beyond the shop): the file that holds the
 *     page's own code, and that file with the signing core beside it, gzipped
 *   - the rules in `_headers` (the host reads at most 100)
 *   - each wrapper's pictures: its small still, its share card, its art
 *   - the characters beside a countdown, fetched only where one has room, gzipped
 *   - the support page, fetched only when it is opened, gzipped
 *   - the giver's piece for a guarded link, fetched only when it is chosen, gzipped
 *   - the receiver's piece for a guarded link, fetched only when one is opened, gzipped
 *   - the giver's screens (the create step and the screen after it), fetched only when a gift is being made, gzipped
 *   - a story: the player with its styles, each story's beats, each language's words, and each story's pictures
 *   - the number of files the host is given
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const KB = 1024;
const LIMITS = {
    // The shop's own code with English (one more language adds about 9 kB). The wrappers' scenes are not part of it.
    entryGzip: 140 * KB,
    // The heavy piece is what a gift's recipient waits for, in two files. The first holds the screens and the
    // libraries' own code: the part that grows with features. The second is the signing core, which only changes with
    // the library. They stood at 133 kB, and 1287 kB together, when the limits were set. The first was raised from 150
    // to 153 kB (2026-12-02, approved by the owner) for the list behind the status bar, then to 155 kB (2026-12-02,
    // approved by the owner) for packages of up to 45 gifts: payments of up to nine on the funding screen, then to
    // 156 kB (2026-12-02, approved by the owner) so that a gift of a shared link is never sent to another gift's place,
    // then to 159 kB, and the whole to 1313 kB (2026-12-02, approved by the owner), so that a gift of a shared link that
    // goes to someone else is followed by another of the same link without starting again (`ui/screens/switch.ts`),
    // then to 161 kB, and the whole to 1315 kB (2026-12-02, approved by the owner up to about 162 kB): the count of
    // gifts with its steps in "several people" (`ui/people.ts`), and the switched gift's figure counting to the new
    // amount (`swapAmount` in `ui/amount.ts`), then to 162 kB, and the whole to 1316 kB (2026-12-02, within the
    // owner's approval of about 162 kB): one payment for a package of up to 45 gifts, its funding transaction read
    // whole before a top-up is offered, and the split into payments of up to nine by hand. Then down to 133 kB, and
    // the whole to 1287 kB (2026-12-14, approved by the owner), when the giver's screens left this piece for one of
    // their own (`giverScreensGzip` below). These two lines are what every gift's recipient waits for: they go up
    // again only with the owner's approval.
    heavyOwnGzip: 133 * KB,
    heavyGzip: 1287 * KB,
    // The giver's screens (`src/ui/screens/giver.ts`: the create step, the screen after it, the "several people" step
    // and what only they use), fetched through the heavy piece only when a gift is being made: never by the shop
    // before it draws, never by a gift's recipient. It stood at 33 kB when the limit was set (2026-12-14). A gift's
    // recipient never pays for it, so it may be raised for a giver's feature, with the owner's approval.
    giverScreensGzip: 38 * KB,
    // The receivers' board of a batch on "Gifts sent" (`ui/sentBoard.ts` with the rule behind it, `core/receivers.ts`),
    // fetched with a batch's card: never by the shop before it draws, never by a gift's recipient. It stood at 6 kB
    // when the limit was set (2026-12-04).
    boardGzip: 8 * KB,
    // The receivers' board on a gift link's screens (`ui/receiverBoard.ts`, with the nicknames and the same rule), fetched
    // only when its button is pressed: never by the shop, never before the receiver asks. The rule it shares with the
    // giver's board is in a file of their own, weighed with each. It stood at 9 kB when the limit was set (2026-12-04).
    receiverBoardGzip: 11 * KB,
    // The summary of every batch on "Gifts sent" (`ui/sentEvery.ts`), fetched with its card on the list's first page:
    // never by the shop before it draws, never by a gift's recipient. What it shares with the batch's board is weighed
    // with the board. It stood at 4 kB when the limit was set (2026-12-20).
    sentEveryGzip: 6 * KB,
    // Each language's nickname list, fetched with the board, one language at a time. About 1 kB each.
    nickGzip: 2 * KB,
    // The characters that stand beside a countdown (`ui/waitCast.ts`), fetched only on a screen that waits and only where
    // one has room: never by the shop. It stood at 6 kB, its styles with it, when the limit was set (2026-12-07).
    castGzip: 10 * KB,
    // The support page on the shop (`ui/support.ts`), fetched only when its page is opened: never by the shop before it
    // draws, never by a gift's recipient. Weighed with the small file it shares with the heavy piece (the QR, copying and
    // the shape of a payment request). It stood at 11 kB when the limit was set (2026-12-13).
    supportGzip: 14 * KB,
    // The giver's piece for a guarded link (`ui/guardGiver.ts` with the panel, the big link's parts and their styles),
    // fetched only when a giver chooses "one guarded link": never by the shop before it draws, never by a gift's
    // recipient. It stood at 15 kB when the limit was set (2026-12-13), and at 22 kB with the create screen's rule cards,
    // summary and rules page (2026-12-14), when the limit was raised from 20 kB.
    guardGiverGzip: 24 * KB,
    // The receiver's piece for a guarded link (`ui/guardReceiver.ts` with what only it uses, and its styles), fetched only
    // when a guarded link is opened: never by the shop before it draws, never for a plain link. It stood at 13 kB before
    // the screens of names taken ahead, and at 15 kB with them, when the limit was set (2026-12-20).
    guardReceiverGzip: 16 * KB,
    // One wrapper's layers, opening and tune: a file of its own (`src/wrappers/scenes.ts`), fetched only for the
    // wrappers a screen draws. They stood at 1 to 2.6 kB each when the limit was set (2026-12-15).
    sceneGzip: 8 * KB,
    // What the scenes share (`src/wrappers/tune.ts`), fetched with the first scene that has a tune. It stood at 1 kB.
    tuneGzip: 2 * KB,
    // A story (`src/ui/story.ts` and `src/stories/`), fetched only when one is watched: never by the shop before it
    // draws. The player with its styles, the beats of one story, and the words of one story in one language.
    storyGzip: 8 * KB,
    beatsGzip: 10 * KB,
    storyWordsGzip: 3 * KB,
    // All the pictures of one story, on disk.
    storyArt: 400 * KB,
    headerRules: 40,
    thumb: 90 * KB,
    card: 320 * KB,
    art: 900 * KB, // all the layers of one wrapper
    files: 15000,
};

const fail = [];
const check = (what, value, limit, unit = 'kB') => {
    const show = unit === 'kB' ? `${(value / KB).toFixed(0)} kB of ${(limit / KB).toFixed(0)} kB` : `${value} of ${limit}`;
    if (value > limit) fail.push(`${what}: ${show}`);
    return show;
};
const walk = dir => readdirSync(dir).flatMap(n => (statSync(join(dir, n)).isDirectory() ? walk(join(dir, n)) : [join(dir, n)]));

const html = readFileSync('dist/index.html', 'utf8');
const eager = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map(m => m[1]);
const entry = eager.reduce((sum, f) => sum + gzipSync(readFileSync('dist' + f)).length, 0);
// The heavy piece is two files: the screens with the libraries' own code, and the signing core on its own.
const named = re => readdirSync('dist/assets').filter(f => re.test(f));
const heavyFiles = named(/^heavy-.*\.js$/);
// Each wrapper's scene is a file of its own, named after the wrapper (`vite.config.ts`), one for each id in the list
// of scenes (`src/wrappers/scenes.gen.ts`): read here, never written down, so a new wrapper moves the count by itself.
const SCENE_IDS = [...readFileSync('src/wrappers/scenes.gen.ts', 'utf8').matchAll(/^\s*"([a-z0-9-]{1,24})": \(\) => import\(/gm)].map(m => m[1]);
const sceneHint = 'a file imports src/wrappers/index.ts or a wrapper\'s definition directly: only src/wrappers/scenes.gen.ts may name them, and only through import()';
/** The scene file of one id: `scene-<id>-<hash>.js`, the hash exactly 8 letters, so that `a` is never `a-b`. */
const sceneFileOf = id => named(/\.js$/).filter(f => f.startsWith(`scene-${id}-`) && /^[\w-]{8}\.js$/.test(f.slice(`scene-${id}-`.length)));
const sceneFiles = named(/^scene-.*\.js$/);
if (SCENE_IDS.length < 2) fail.push(`scenes: the list of scenes names ${SCENE_IDS.length} wrappers`);
for (const id of SCENE_IDS) if (sceneFileOf(id).length !== 1) fail.push(`scene of ${id}: expected one file, found ${sceneFileOf(id).length} (${sceneHint})`);
if (sceneFiles.length !== SCENE_IDS.length) fail.push(`scenes: expected ${SCENE_IDS.length} files, one per wrapper, found ${sceneFiles.length} (${sceneHint})`);
if (named(/^wrappers-.*\.js$/).length > 0) fail.push(`every wrapper's scene is in one file again (${sceneHint})`);
const tuneFiles = named(/^tune-.*\.js$/);
if (tuneFiles.length > 1) fail.push(`the scenes' shared part: expected at most one file, found ${tuneFiles.length}`);
// The shop fetches no scene before it draws: each door fetches its own when it is worn.
if (eager.some(f => /\/(?:scene|tune)-/.test(f))) fail.push(`the shop fetches a wrapper's scene at once (${sceneHint})`);
const sceneGz = Object.fromEntries(sceneFiles.map(f => [f, gzipSync(readFileSync(`dist/assets/${f}`)).length]));
const sceneMax = Math.max(0, ...Object.values(sceneGz));
const scenesAll = Object.values(sceneGz).reduce((a, b) => a + b, 0);
for (const [f, gz] of Object.entries(sceneGz)) if (gz > LIMITS.sceneGzip) fail.push(`${f}: ${(gz / KB).toFixed(1)} kB of ${LIMITS.sceneGzip / KB} kB`);
const tuneGz = tuneFiles.reduce((s, f) => s + gzipSync(readFileSync(`dist/assets/${f}`)).length, 0);
const signingFiles = named(/^signing-.*\.js$/);
if (heavyFiles.length !== 1) fail.push(`heavy piece: expected one file, found ${heavyFiles.length}`);
if (signingFiles.length !== 1) fail.push(`signing core: expected one file, found ${signingFiles.length}`);
const gzFile = f => gzipSync(readFileSync(`dist/assets/${f}`)).length;
// Where a take went (`core/takes.ts`) is read by the heavy piece (the chain client) and by the receivers' board: the
// bundler gives it a small file of its own, which the heavy piece fetches with it. It is weighed with the heavy piece's
// own code, where it was before the board shared it, so that the split hides no growth.
const takesFiles = named(/^takes-.*\.js$/);
if (takesFiles.length > 1) fail.push(`takes: expected at most one file, found ${takesFiles.length}`);
// The QR, copying and the shape of a payment request are shared with the support page (`vite.config.ts` names the
// file): the heavy piece fetches it too, so it is weighed with the heavy piece's own code as well, and hides no growth.
const requestFiles = named(/^request-.*\.js$/);
// The heavy piece keeps this file whole by naming the roads of a payment request itself (the `roads` line in
// `src/heavy.ts`): without that line the bundler splits it, and the copying code lands in a file of its own.
const copyFiles = named(/^copy-.*\.js$/);
if (requestFiles.length !== 1 || copyFiles.length > 0) fail.push(`payment request pieces: expected one file, found ${requestFiles.length}${copyFiles.length ? ` and ${copyFiles.join(', ')}` : ''}: see the \`roads\` line in src/heavy.ts`);
const requestGz = requestFiles.reduce((s, f) => s + gzFile(f), 0);
const heavyOwn = heavyFiles.reduce((s, f) => s + gzFile(f), 0) + takesFiles.reduce((s, f) => s + gzFile(f), 0) + requestGz;
const supportFiles = named(/^support-.*\.js$/);
if (supportFiles.length !== 1) fail.push(`support page: expected one file, found ${supportFiles.length}`);
if (eager.some(f => /\/(?:support|request)-/.test(f))) fail.push('the shop fetches the support page at once');
const supportGz = supportFiles.reduce((s, f) => s + gzFile(f), 0) + requestGz;
// What the support page and its shared file load at once must stay within the shop's entry, the shared file and
// nothing else: one stray import of the whole core would make "Support" fetch the heavy piece, and its weight above
// would not show it. A new shared file fails here until it is named.
const importsOf = f => [...readFileSync(`dist/assets/${f}`, 'utf8').matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)].map(m => m[1]);
for (const [files, allowed] of [[supportFiles, /^(?:index|link|request)-/], [requestFiles, /^(?:index|link)-/]]) {
    for (const f of files) for (const n of importsOf(f)) if (!allowed.test(n)) fail.push(`${f} loads ${n}, which it must not`);
}
// The receivers' boards: the giver's (one file of its own, fetched only with a batch's card on "Gifts sent") and the
// receiver's (fetched only when its button is pressed). What the two share (the rule behind them) the bundler puts in a
// file of their own, named after one of its parts: found as what either board imports that is none of the page's known
// pieces, and weighed with each board, so that a split hides no growth.
const boardFiles = named(/^sentBoard-.*\.js$/);
const receiverFiles = named(/^receiverBoard-.*\.js$/);
const nickFiles = named(/^nick-.*\.js$/);
if (boardFiles.length !== 1) fail.push(`receivers' board: expected one file, found ${boardFiles.length}`);
if (receiverFiles.length !== 1) fail.push(`receivers' board on a gift's screen: expected one file, found ${receiverFiles.length}`);
if (nickFiles.length !== 13) fail.push(`nicknames: expected one file per language (13), found ${nickFiles.length}`);
const KNOWN = /^(?:heavy|signing|takes|request|support|scene|tune|looks|link|index|timedPanel|qrCard|qrFull|sentBoard|sentEvery|receiverBoard|nick|waitCast|giver|story|beats|storyWords)-/;
const sharedOf = f => [...readFileSync(`dist/assets/${f}`, 'utf8').matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)].map(m => m[1]).filter(n => !KNOWN.test(n));
const shared = [...new Set([...boardFiles, ...receiverFiles].flatMap(sharedOf))];
if (shared.length > 1) fail.push(`receivers' boards: expected at most one file shared by them, found ${shared.join(', ')}`);
if (eager.some(f => /\/(?:sentBoard|receiverBoard|nick|takes)-/.test(f) || shared.some(n => f.endsWith('/' + n)))) fail.push("the shop fetches a receivers' board at once");
const sharedGz = shared.reduce((s, f) => s + gzFile(f), 0);
const boardGz = boardFiles.reduce((s, f) => s + gzFile(f), 0) + sharedGz;
const receiverGz = receiverFiles.reduce((s, f) => s + gzFile(f), 0) + sharedGz;
// The summary of every batch: one file of its own, fetched with its card.
const everyFiles = named(/^sentEvery-.*\.js$/);
if (everyFiles.length !== 1) fail.push(`summary of every batch: expected one file, found ${everyFiles.length}`);
if (eager.some(f => /\/sentEvery-/.test(f))) fail.push('the shop fetches the summary of every batch at once');
const everyGz = everyFiles.reduce((s, f) => s + gzFile(f), 0);
const castFiles = named(/^waitCast-.*\.js$/);
if (castFiles.length !== 1) fail.push(`characters beside a countdown: expected one file, found ${castFiles.length}`);
if (eager.some(f => /\/waitCast-/.test(f))) fail.push('the shop fetches the characters beside a countdown at once');
// Their motion is in a style file that comes with them.
const castGz = [...castFiles, ...named(/^waitCast-.*\.css$/)].reduce((s, f) => s + gzFile(f), 0);
// The giver's guarded piece: one script, with the style file that comes with it.
const giverFiles = named(/^guardGiver-.*\.js$/);
if (giverFiles.length !== 1) fail.push(`giver's guarded piece: expected one file, found ${giverFiles.length}`);
if (eager.some(f => /\/guardGiver-/.test(f))) fail.push("the shop fetches the giver's guarded piece at once");
const giverGz = [...giverFiles, ...named(/^guardGiver-.*\.css$/)].reduce((s, f) => s + gzFile(f), 0);
// The receiver's guarded piece: one script, with the style file that comes with it.
const guardedFiles = named(/^guardReceiver-.*\.js$/);
if (guardedFiles.length !== 1) fail.push(`receiver's guarded piece: expected one file, found ${guardedFiles.length}`);
if (eager.some(f => /\/guardReceiver-/.test(f))) fail.push("the shop fetches the receiver's guarded piece at once");
const guardedGz = [...guardedFiles, ...named(/^guardReceiver-.*\.css$/)].reduce((s, f) => s + gzFile(f), 0);
// The giver's screens: one script (and a style file, if the bundler ever gives it one), fetched through the heavy piece.
const screensFiles = named(/^giver-.*\.js$/);
if (screensFiles.length !== 1) fail.push(`giver's screens: expected one file, found ${screensFiles.length}`);
if (eager.some(f => /\/giver-/.test(f))) fail.push("the shop fetches the giver's screens at once");
const screensGz = [...screensFiles, ...named(/^giver-.*\.css$/)].reduce((s, f) => s + gzFile(f), 0);
// Only the giver's guarded piece, which the giver's screens fetch themselves, may load them at once: any other file
// that does would make that file's visitor fetch them too. Only it and the heavy piece (which fetches them when a gift
// is being made) may name their file at all, so that no other file asks for them later either. No page names them
// (a wrapper's page asks early only for what a gift's recipient needs). And the heavy piece holds none of their code:
// one name that only the create step has (the id of its line under the Create button) is looked for in it.
// The files that may name the giver's screens: the heavy piece, the giver's guarded piece, and the giver's file itself.
const MAY_NAME_GIVER = /^(?:heavy|guardGiver|giver)-/;
const giverHint = "if a new piece is fetched only by the giver's screens, add its name to MAY_NAME_GIVER in scripts/budget.mjs";
for (const f of named(/\.js$/)) {
    // The heavy piece may name them, never load them at once (a gift's recipient would fetch them).
    if (MAY_NAME_GIVER.test(f) && !/^heavy-/.test(f)) continue;
    for (const n of importsOf(f)) if (/^giver-/.test(n)) fail.push(`${f} loads the giver's screens (${n}) at once, which it must not (${giverHint})`);
    if (MAY_NAME_GIVER.test(f)) continue;
    const code = readFileSync(`dist/assets/${f}`, 'utf8');
    for (const n of screensFiles) if (code.includes(n)) fail.push(`${f} names the giver's screens (${n}), so it may fetch them; only heavy-*.js and guardGiver-*.js may (${giverHint})`);
}
for (const f of walk('dist').filter(f => f.endsWith('.html'))) if (/\/assets\/giver-/.test(readFileSync(f, 'utf8'))) fail.push(`${f} names the giver's screens`);
for (const f of heavyFiles) if (readFileSync(`dist/assets/${f}`, 'utf8').includes('"f-why"')) fail.push("heavy piece: it holds the create step's code (\"f-why\"), which belongs in the giver's screens");
for (const f of screensFiles) if (!readFileSync(`dist/assets/${f}`, 'utf8').includes('"f-why"')) fail.push(`giver's screens: "f-why" not found in ${f}, so the check that the heavy piece holds none of their code looks for nothing (choose another name of the create step's)`);
// A story: the player (with its style file), each story's beats, each story's words in each language. None is fetched by
// the shop at once and no page names one; they load at once only the shop's shared files, the scenes' shared part (the
// beats write their notes with it) and each other, never the heavy piece, the signing core, the giver's screens or a
// scene. The heavy piece and the giver's screens hold none of the player's code: one name of its own is looked for. Each
// rule holds over no files as well.
const storyFiles = named(/^story-.*\.js$/);
const beatsFiles = named(/^beats-.*\.js$/);
const wordsFiles = named(/^storyWords-.*\.js$/);
const storyParts = [...storyFiles, ...beatsFiles, ...wordsFiles];
const STORY_NAME = 'story-ends';
if (eager.some(f => /\/(?:story|beats|storyWords)-/.test(f))) fail.push('the shop fetches a story at once');
for (const f of walk('dist').filter(f => f.endsWith('.html'))) if (/\/assets\/(?:story|beats|storyWords)-/.test(readFileSync(f, 'utf8'))) fail.push(`${f} names a story's file`);
for (const f of storyParts) for (const n of importsOf(f)) if (!/^(?:index|link|tune|story|beats|storyWords)-/.test(n)) fail.push(`${f} loads ${n}, which a story's file must not`);
for (const f of [...heavyFiles, ...screensFiles]) if (readFileSync(`dist/assets/${f}`, 'utf8').includes(STORY_NAME)) fail.push(`${f} holds the story player's code ("${STORY_NAME}")`);
// The giver's screens open a story through the shop's own entry: they load none of a story's files at once and name
// none, so only the entry can fetch one.
for (const f of screensFiles) {
    for (const n of importsOf(f)) if (/^(?:story|beats|storyWords)-/.test(n)) fail.push(`${f} loads a story's file (${n}) at once`);
    const code = readFileSync(`dist/assets/${f}`, 'utf8');
    for (const n of storyParts) if (code.includes(n)) fail.push(`${f} names a story's file (${n}), so it may fetch it; only the shop's entry may`);
}
for (const f of storyFiles) if (!readFileSync(`dist/assets/${f}`, 'utf8').includes(STORY_NAME)) fail.push(`story player: "${STORY_NAME}" not found in ${f}, so the check that the heavy piece holds none of its code looks for nothing (choose another name of the player's)`);
// From the moment the page reaches a story, exactly: one player; one beats file for each story of the list of stories
// (`src/stories/index.ts`); one words file for each of those stories in each language of the page (`src/i18n/index.ts`).
const STORY_IDS = [...readFileSync('src/stories/index.ts', 'utf8').matchAll(/^\s*'?([a-z0-9-]{1,24})'?: \(\) => import\('\.\/beats-/gm)].map(m => m[1]);
const PAGE_LANGS = JSON.parse(/ALL_LANGS = (\[[^\]]*\])/.exec(readFileSync('src/i18n/index.ts', 'utf8'))[1].replace(/'/g, '"')).map(l => l.replace('-', ''));
if (STORY_IDS.length === 0) fail.push('no story found in src/stories/index.ts: the count of its files checks nothing');
if (PAGE_LANGS.length !== 13) fail.push(`the page's languages read from src/i18n/index.ts: ${PAGE_LANGS.length}, not 13`);
if (storyFiles.length !== 1) fail.push(`story player: ${storyFiles.length} files (story-*.js), not exactly one`);
if (beatsFiles.length !== STORY_IDS.length) fail.push(`stories' beats: ${beatsFiles.length} files (beats-*.js) for ${STORY_IDS.length} stories`);
if (wordsFiles.length !== STORY_IDS.length * PAGE_LANGS.length) fail.push(`stories' words: ${wordsFiles.length} files (storyWords-*.js), not ${STORY_IDS.length * PAGE_LANGS.length}`);
for (const id of STORY_IDS) {
    const beats = beatsFiles.filter(f => f.startsWith(`beats-${id}-`));
    if (beats.length !== 1) fail.push(`story ${id}: ${beats.length} beats files, not one`);
    for (const l of PAGE_LANGS) {
        const words = wordsFiles.filter(f => f.startsWith(`storyWords-${id}-${l}-`));
        if (words.length !== 1) fail.push(`story ${id}: ${words.length} words files in ${l}, not one`);
    }
}
const storyGz = [...storyFiles, ...named(/^story-.*\.css$/)].reduce((s, f) => s + gzFile(f), 0);
const beatsMax = Math.max(0, ...beatsFiles.map(gzFile));
const wordsMax = Math.max(0, ...wordsFiles.map(gzFile));
for (const f of beatsFiles) if (gzFile(f) > LIMITS.beatsGzip) fail.push(`${f}: ${(gzFile(f) / KB).toFixed(1)} kB of ${LIMITS.beatsGzip / KB} kB`);
for (const f of wordsFiles) if (gzFile(f) > LIMITS.storyWordsGzip) fail.push(`${f}: ${(gzFile(f) / KB).toFixed(1)} kB of ${LIMITS.storyWordsGzip / KB} kB`);
const storyIds = existsSync('dist/stories') ? readdirSync('dist/stories').filter(n => statSync(join('dist/stories', n)).isDirectory()) : [];
const storyArt = Object.fromEntries(storyIds.map(id => [id, walk(`dist/stories/${id}`).reduce((s, f) => s + statSync(f).size, 0)]));
for (const [id, size] of Object.entries(storyArt)) check(`pictures of the story ${id}`, size, LIMITS.storyArt);
if (existsSync('dist/stories')) for (const f of walk('dist/stories')) if (f.includes('scene-')) fail.push(`${f}: a story's picture is named like a scene's file ("scene-")`);
// No file loads a scene at once, nor the part the scenes share, but a scene its shared part: a file that did would make
// whoever opens it fetch that scene (or every scene) with it. Scenes load nothing else the page has: a scene that
// leaned on a piece of the heavy piece would pull that piece out of it. Only the shared files of the entry (`index-`,
// `link-`, which hold the list of scenes) name a scene's file at all: no other file can ask for one.
for (const f of named(/\.js$/)) {
    const isScene = /^scene-/.test(f);
    for (const n of importsOf(f)) {
        if (/^scene-/.test(n)) fail.push(`${f} loads ${n} at once, which it must not (${sceneHint})`);
        if (/^tune-/.test(n) && !isScene && !/^beats-/.test(f)) fail.push(`${f} loads the scenes' shared part (${n}) at once, which only a scene or a story's beats may`);
        if (isScene && !/^(?:tune|index|link)-/.test(n)) fail.push(`${f} loads ${n}, which a scene must not`);
    }
    if (isScene || /^(?:index|link)-/.test(f)) continue;
    if (readFileSync(`dist/assets/${f}`, 'utf8').includes('scene-')) fail.push(`${f} names a scene's file ("scene-"), so it may fetch one; only the entry's index-*.js and link-*.js may (${sceneHint})`);
}
// A wrapper's page asks early for its own wrapper's scene, and no other.
for (const id of SCENE_IDS) {
    const page = `dist/${id}/index.html`;
    if (!existsSync(page)) continue;
    const text = readFileSync(page, 'utf8');
    const asked = [...text.matchAll(/\/assets\/(scene-[^"]+\.js)"/g)].map(m => m[1]);
    if (asked.length !== 1 || asked[0] !== sceneFileOf(id)[0]) fail.push(`${page}: expected to ask early for its own scene only, asks for ${asked.join(', ') || 'none'}`);
    if (/\/assets\/wrappers-/.test(text)) fail.push(`${page} asks for every wrapper's scene`);
}
const nickMax = Math.max(0, ...nickFiles.map(gzFile));
const heavyAll = heavyOwn + signingFiles.reduce((s, f) => s + gzFile(f), 0);
// The signing core must stay out of what the shop fetches, and must not lean on a file that changes with the page.
if (eager.some(f => /\/(?:heavy|signing)-/.test(f))) fail.push('the shop fetches the heavy piece at once');
// The page reaches the signing library through `src/core/ecashLib.ts`, which starts its compiled core once. Two
// copies of the library's `ecc.js` would leave one of them without that core (signing fails); none would mean the
// start-up was dropped. Counted by text that survives minification: the export `.__setEcc=` (ecc.js) and the call
// `.initSync(` (initWasm.js). After a library or bundler upgrade a count may move with no real fault: then read the
// heavy file around those names and check there is still one ecc.js, started once, before changing the patterns.
for (const f of heavyFiles) {
    const code = readFileSync(`dist/assets/${f}`, 'utf8');
    const count = re => (code.match(re) ?? []).length;
    const setEcc = count(/\.__setEcc=/g);
    const initSync = count(/\.initSync\(/g);
    if (setEcc !== 1 || initSync !== 1) fail.push(`heavy piece: expected the signing library's ecc.js once (".__setEcc=" x1) and its start-up once (".initSync(" x1), found x${setEcc} and x${initSync}: a duplicated or missing copy of the library (see src/core/ecashLib.ts), or a library/minifier change that moved the text (read the heavy file around those names)`);
}
for (const f of signingFiles) if (/import\s*(?:[^"']*from\s*)?["']\.\//.test(readFileSync(`dist/assets/${f}`, 'utf8').slice(0, 2000))) fail.push('signing core: it imports another file, so it changes when that file does');
// The recovery tool is one file of its own (`scripts/recover-page.mjs`): a download, never part of what a page
// fetches, so it is weighed with none of the pieces above. It must stand alone, and the app must name it in one
// place only: the funding step's download button, which is in the heavy piece. Anything else that names it (a page
// that links or fetches it, the shop, a share page) fails the build.
const RECOVER = 'egift-recover.html';
if (!existsSync(`dist/${RECOVER}`)) fail.push('recovery tool: dist/egift-recover.html is missing');
else {
    const tool = readFileSync(`dist/${RECOVER}`, 'utf8');
    // Everything of the page but its script: no second file is asked for.
    const page = tool.slice(0, tool.indexOf('<script type="module">'));
    if (/<script[^>]*\bsrc=|<link\b|<img\b|<iframe\b|\burl\(|@import/i.test(page) || /<script[^>]*\bsrc=/i.test(tool.slice(tool.lastIndexOf('</script>')))) fail.push('recovery tool: it asks for another file');
    if (!/<script type="module">[\s\S]{100000,}<\/script>/.test(tool)) fail.push('recovery tool: its script is not inside it');
    const naming = walk('dist')
        .filter(f => /\.(?:html|js|css|json|txt|webmanifest)$/.test(f) && !f.endsWith(RECOVER))
        .map(f => [f, readFileSync(f, 'utf8').split('egift-recover').length - 1])
        .filter(([, n]) => n > 0);
    const ok = naming.length === 1 && /[\\/]assets[\\/]heavy-[^\\/]+\.js$/.test(naming[0][0]) && naming[0][1] === 1;
    if (!ok) fail.push(`recovery tool: named outside the one download button (${naming.map(([f, n]) => `${f} x${n}`).join(', ') || 'nowhere'})`);
}
// What one receiver fetches to open a plain gift link for the first time: the shop's scripts, the heavy piece, and
// every script either of them imports at once (the signing core, the chain client), with the
// style files that come with them. One language file and the gift's pictures come on top, and so do the fonts: they
// are not counted here. It is said with every build and has no ceiling of its own: the lines above are the ceilings;
// this one is what they add up to for a person.
const closure = new Set(eager.map(f => f.slice('/assets/'.length)));
for (const f of heavyFiles) closure.add(f);
for (const f of closure) for (const n of importsOf(f)) if (existsSync(`dist/assets/${n}`)) closure.add(n);
const closureCss = new Set([...html.matchAll(/href="\/assets\/([^"]+\.css)"/g)].map(m => m[1]));
for (const f of named(/^heavy-.*\.css$/)) closureCss.add(f);
// The gift's scene comes beside it: the default wrapper's, as a plain link in it fetches (`src/wrappers/scenes.ts`), with
// the scenes' shared part. A gift in another wrapper fetches that one's instead (from 1 to 2.6 kB), a paid one both.
const DEFAULT_ID = /DEFAULT_WRAPPER = '([a-z0-9-]+)'/.exec(readFileSync('src/core/limits.ts', 'utf8'))[1];
const FIRST_ID = /FIRST_WRAPPER = '([a-z0-9-]+)'/.exec(readFileSync('src/core/limits.ts', 'utf8'))[1];
for (const f of [...sceneFileOf(DEFAULT_ID), ...tuneFiles]) closure.add(f);
const receiverOpen = [...closure, ...closureCss].reduce((s, f) => s + gzFile(f), 0);
for (const f of closure) if (/^giver-/.test(f)) fail.push(`a receiver's first open of a plain link loads the giver's screens (${f})`);
// What a giver fetches beyond the shop on the first open of the create step: the heavy piece and what it imports at
// once, then the giver's screens and what they import at once, with the style files that come with them. Said with
// every build, no ceiling of its own.
const shop = new Set(eager.map(f => f.slice('/assets/'.length)));
// With the scene of the wrapper the create step starts in, and the scenes' shared part.
const createStep = new Set([...heavyFiles, ...screensFiles, ...sceneFileOf(FIRST_ID), ...tuneFiles]);
for (const f of createStep) for (const n of importsOf(f)) if (existsSync(`dist/assets/${n}`)) createStep.add(n);
for (const f of shop) createStep.delete(f);
for (const f of [...named(/^heavy-.*\.css$/), ...named(/^giver-.*\.css$/)]) createStep.add(f);
const createOpen = [...createStep].reduce((s, f) => s + gzFile(f), 0);
const rules = readFileSync('dist/_headers', 'utf8').split('\n').filter(l => /^\/\S*$/.test(l)).length;
const files = walk('dist');
const lines = [
    `shop code, gzipped: ${check('shop code (gzip)', entry, LIMITS.entryGzip)}`,
    `heavy piece, own code: ${check('heavy piece, own code (gzip)', heavyOwn, LIMITS.heavyOwnGzip)}`,
    `heavy piece, whole: ${check('heavy piece, whole (gzip)', heavyAll, LIMITS.heavyGzip)}`,
    `largest wrapper scene, gzipped: ${(sceneMax / KB).toFixed(1)} kB of ${LIMITS.sceneGzip / KB} kB, ${sceneFiles.length} scenes, all together ${(scenesAll / KB).toFixed(0)} kB`,
    `the scenes' shared part, gzipped: ${check("the scenes' shared part (gzip)", tuneGz, LIMITS.tuneGzip)}`,
    `receivers' board, gzipped: ${check("receivers' board (gzip)", boardGz, LIMITS.boardGzip)}`,
    `receivers' board on a gift's screen, gzipped: ${check("receivers' board on a gift's screen (gzip)", receiverGz, LIMITS.receiverBoardGzip)}`,
    `summary of every batch, gzipped: ${check('summary of every batch (gzip)', everyGz, LIMITS.sentEveryGzip)}`,
    `nicknames, largest language, gzipped: ${check('nicknames of one language (gzip)', nickMax, LIMITS.nickGzip)}`,
    `characters beside a countdown, gzipped: ${check('characters beside a countdown (gzip)', castGz, LIMITS.castGzip)}`,
    `support page, gzipped: ${check('support page (gzip)', supportGz, LIMITS.supportGzip)}`,
    `giver's guarded piece, gzipped: ${check("giver's guarded piece (gzip)", giverGz, LIMITS.guardGiverGzip)}`,
    `receiver's guarded piece, gzipped: ${check("receiver's guarded piece (gzip)", guardedGz, LIMITS.guardReceiverGzip)}`,
    `giver's screens, gzipped: ${check("giver's screens (gzip)", screensGz, LIMITS.giverScreensGzip)}`,
    `a receiver's first open of a plain link in ${DEFAULT_ID}, every script and style, gzipped: ${(receiverOpen / KB).toFixed(0)} kB in ${closure.size + closureCss.size} files`,
    `a giver's first open of the create step, beyond the shop, gzipped: ${(createOpen / KB).toFixed(0)} kB in ${createStep.size} files`,
    `story player, gzipped: ${storyFiles.length ? check('story player (gzip)', storyGz, LIMITS.storyGzip) : `none built (${LIMITS.storyGzip / KB} kB allowed)`}`,
    `a story's beats, largest, gzipped: ${beatsFiles.length ? check("a story's beats (gzip)", beatsMax, LIMITS.beatsGzip) : `none built (${LIMITS.beatsGzip / KB} kB allowed)`}`,
    `a story's words, largest language, gzipped: ${wordsFiles.length ? check("a story's words (gzip)", wordsMax, LIMITS.storyWordsGzip) : `none built (${LIMITS.storyWordsGzip / KB} kB allowed)`}`,
    ...Object.entries(storyArt).map(([id, size]) => `pictures of the story ${id}: ${(size / KB).toFixed(0)} kB of ${LIMITS.storyArt / KB} kB`),
    `_headers rules: ${check('_headers rules', rules, LIMITS.headerRules, 'n')}`, `files: ${check('files in dist', files.length, LIMITS.files, 'n')}`,
];
for (const id of readdirSync('dist/wrappers')) {
    // A wrapper that is not on the shelf (the lock of a riddle gift) has art and nothing else.
    if (!existsSync(`dist/thumbs/${id}.webp`)) {
        check(`art of ${id}`, walk(`dist/wrappers/${id}`).reduce((s, f) => s + statSync(f).size, 0), LIMITS.art);
        continue;
    }
    const art = walk(`dist/wrappers/${id}`).reduce((s, f) => s + statSync(f).size, 0);
    check(`art of ${id}`, art, LIMITS.art);
    check(`thumbnail of ${id}`, statSync(`dist/thumbs/${id}.webp`).size, LIMITS.thumb);
    check(`share card of ${id}`, statSync(`dist/og/${id}.jpg`).size, LIMITS.card);
}
console.log('budget: ' + lines.join('; '));
if (fail.length) {
    console.error('budget: over the limit\n  ' + fail.join('\n  '));
    process.exit(1);
}
