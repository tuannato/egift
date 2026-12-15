#!/usr/bin/env node
/**
 * Measure every wrapper's tune and write the trim that brings it to the standard (src/wrappers/tuneLevel.ts):
 * src/wrappers/tuneLevel.gen.ts. Each story's figures, as one piece (src/stories/tuneLevel.ts), are measured the
 * same way: src/stories/tuneLevel.gen.ts.
 *
 *   node scripts/tune-levels.mjs [--base=http://localhost:5183]
 *
 * The dev server must be running (`pnpm dev`, on http://localhost:5183 unless `--base` says otherwise). Each tune is
 * rendered in headless Chrome with the page's own synthesizer (an OfflineAudioContext, nothing is heard), and its
 * loudest 0.4 s is measured. Run it again after a tune or a figure is written or changed: the tests of tuneLevel.ts
 * fail until then.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Written next to the code that reads it, wherever the script is run from. */
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'wrappers', 'tuneLevel.gen.ts');
const OUT_STORIES = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'stories', 'tuneLevel.gen.ts');
/** Where the dev server answers. */
const BASE = (process.argv.find(a => a.startsWith('--base=')) ?? '--base=http://localhost:5183').slice('--base='.length).replace(/\/$/, '');
if (!/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(BASE)) throw new Error('--base must be a local dev server, as http://localhost:5183');

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const port = 9800 + Math.floor(Math.random() * 150);
const profile = mkdtempSync(join(tmpdir(), 'gift-tunes-'));
const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--autoplay-policy=no-user-gesture-required', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost', `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MEASURE = `(async () => {
    const syn = await import('/src/ui/synth.ts');
    const W = await import('/src/wrappers/index.ts');
    const L = await import('/src/wrappers/tuneLevel.ts');
    const S = await import('/src/stories/index.ts');
    const SL = await import('/src/stories/tuneLevel.ts');
    // The rate a phone plays at, so that the upper partials of high notes are measured too.
    const SR = 48000, out = {}, stories = {};
    // The lock wears a tune of its own and is not on the shelf.
    for (const w of [...W.WRAPPERS, W.LOCK_WRAPPER]) {
        const s = w.sound;
        if (!s || !s.score || s.score.length === 0) continue;
        out[w.id] = { trim: await trim(s), sig: L.tuneSig(s) };
    }
    for (const id of Object.keys(S.STORIES)) {
        const s = SL.storyTune(await S.STORIES[id]());
        if (!s || s.score.length === 0) continue;
        stories[id] = { trim: await trim(s), sig: L.tuneSig(s) };
    }
    return JSON.stringify({ out, stories });

    async function trim(s) {
        const len = Math.max(...s.score.map(n => n.at + syn.noteLength(n, n.inst ?? s.inst))) / 1000 + 0.5;
        const ctx = new OfflineAudioContext(1, Math.ceil(SR * len), SR);
        const g = ctx.createGain();
        g.connect(ctx.destination);
        for (const n of s.score) syn.schedule(ctx, g, n, 0.03, s.inst);
        const d = (await ctx.startRendering()).getChannelData(0);
        const win = Math.round(0.4 * SR), hop = Math.round(0.05 * SR);
        let best = 0;
        for (let i = 0; i + win <= d.length; i += hop) {
            let sq = 0;
            for (let j = i; j < i + win; j++) sq += d[j] * d[j];
            best = Math.max(best, sq / win);
        }
        const loud = 10 * Math.log10(best);
        return Math.round((L.TUNE_STANDARD_DB - loud) * 10) / 10;
    }
})()`;

try {
    let tabs;
    for (let i = 0; i < 40 && !tabs; i++) {
        try {
            tabs = await (await fetch(`http://localhost:${port}/json`)).json();
        } catch {
            await sleep(250);
        }
    }
    const ws = new WebSocket(tabs.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => (ws.onopen = r));
    let id = 0;
    const wait = new Map();
    ws.onmessage = e => {
        const m = JSON.parse(e.data);
        if (m.id && wait.has(m.id)) {
            wait.get(m.id)(m);
            wait.delete(m.id);
        }
    };
    const send = (method, params = {}) => new Promise(r => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Page.navigate', { url: `${BASE}/` });
    await sleep(2500);
    const r = await send('Runtime.evaluate', { expression: MEASURE, awaitPromise: true });
    if (r.result?.exceptionDetails || typeof r.result?.result?.value !== 'string') throw new Error('measuring failed: ' + JSON.stringify(r.result).slice(0, 400));
    const { out: levels, stories } = JSON.parse(r.result.result.value);
    const rows = o => Object.entries(o).map(([k, v]) => `    ${JSON.stringify(k)}: { trim: ${v.trim}, sig: ${JSON.stringify(v.sig)} },`);
    const lines = rows(levels), storyLines = rows(stories);
    writeFileSync(OUT, `// Written by scripts/tune-levels.mjs from the wrappers' tunes. Do not edit by hand.\n\n/** Per wrapper: the trim in dB that brings its tune to the standard, and the signature of the tune it was measured on. */\nexport const TUNE_LEVEL: Readonly<Record<string, { readonly trim: number; readonly sig: string }>> = {\n${lines.join('\n')}\n};\n`);
    writeFileSync(OUT_STORIES, `// Written by scripts/tune-levels.mjs from the stories' figures. Do not edit by hand.\n\n/** Per story: the trim in dB that brings its figures to the standard, and the signature of the figures it was measured on. */\nexport const STORY_TUNE_LEVEL: Readonly<Record<string, { readonly trim: number; readonly sig: string }>> = {\n${storyLines.map(l => l + '\n').join('')}};\n`);
    console.log(`tune levels: ${lines.length} tunes, ${storyLines.length} stories`);
    ws.close();
} finally {
    proc.kill();
    await sleep(300);
    rmSync(profile, { recursive: true, force: true });
}
