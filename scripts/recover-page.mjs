/**
 * After `vite build`: the recovery tool, as ONE file that works from disk.
 *
 *   dist/egift-recover.html
 *
 * It opens a gift from its link, or every gift of a guarded link from its rescue line, when the site cannot be
 * reached (`src/recover/`), in the site's thirteen languages. Everything it needs is inside the
 * file: its script (the page's own core, with the signing library), its styles, no picture, no font. It asks
 * nothing of the host it was fetched from, so a copy saved today works for as long as browsers run it.
 *
 * No page of the app fetches it: the funding step hands it to the browser as a download, and `scripts/budget.mjs`
 * fails the build if anything else ever names it. The site's own headers forbid a script written into a page, so
 * the file does nothing when opened at the site's address: it is a file to keep, not a page to visit.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'vite';

if (!existsSync('dist/index.html')) throw new Error('recover-page: run after `vite build`');

const made = await build({
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    build: {
        write: false,
        target: 'es2022',
        sourcemap: false,
        // One module with everything in it: a file opened from disk can fetch no second one.
        rollupOptions: { input: 'src/recover/main.ts', output: { format: 'es', inlineDynamicImports: true } },
    },
});
const chunks = (Array.isArray(made) ? made : [made]).flatMap(o => o.output).filter(c => c.type === 'chunk');
if (chunks.length !== 1) throw new Error(`recover-page: expected one script, got ${chunks.length}`);
// Written into the page: nothing in it may read as the end of the script element.
const script = chunks[0].code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
if (/\bimport\s*\(|\bfrom\s*["']\.{0,2}\//.test(script.slice(0, 4000))) throw new Error('recover-page: the script still asks for another file');

// The file may talk to the eCash hosts the site talks to, and to nothing else: read from the site's own headers,
// keeping a source only when its host is one of the chain's hosts, as the page itself lists them
// (`src/core/chain/hosts.ts`). The headers also name other hosts (the guard's own), which this file never asks: a
// rule by the list, not by a name, so no host added to the headers later can reach this file without being a chain host.
const listed = /CHRONIK_HOSTS: readonly string\[\] = \[([\s\S]*?)\];/.exec(readFileSync('src/core/chain/hosts.ts', 'utf8'))?.[1] ?? '';
const chain = [...listed.matchAll(/^\s*'(https:\/\/[^']+)',/gm)].map(m => new URL(m[1]).host);
// Every string in the list must be read as a host, or the list was written in a way this reading does not know.
if (chain.length === 0 || chain.length !== (listed.match(/['"`]/g) ?? []).length / 2) throw new Error('recover-page: the chain hosts in src/core/chain/hosts.ts were not all read');
const headers = readFileSync('public/_headers', 'utf8');
const sources = /connect-src 'self' ([^;]+);/.exec(headers)?.[1]?.split(/\s+/).filter(source => source !== '') ?? [];
const kept = sources.filter(source => /^(https|wss):\/\/[^/\s]+$/.test(source) && chain.includes(new URL(source).host));
// Every chain host, for reads and for news, or the file could not do its work: the build stops instead.
const missing = chain.flatMap(host => [`https://${host}`, `wss://${host}`]).filter(source => !kept.includes(source));
if (missing.length > 0) throw new Error(`recover-page: public/_headers does not name ${missing.join(' ')}`);
const connect = kept.join(' ');
if (!/^https:\/\/\S+( (https|wss):\/\/\S+)+$/.test(connect)) throw new Error('recover-page: no chronik hosts in public/_headers');
const csp = `default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; connect-src ${connect}; img-src 'none'; base-uri 'none'; form-action 'none'`;

const style = `
:root{color-scheme:light dark;--ink:#16202b;--dim:#5b6875;--line:#c9d2dc;--fill:#f3f6f9;--bg:#fff;--accent:#0b6bcb;--bad:#b3261e}
@media (prefers-color-scheme:dark){:root{--ink:#e6edf3;--dim:#9aa7b4;--line:#33404d;--fill:#141c24;--bg:#0b1117;--accent:#58a6ff;--bad:#ff8a80}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:680px;margin:0 auto;padding:24px 16px 64px}
.head{display:flex;align-items:baseline;justify-content:space-between;gap:12px}
h1{font-size:24px;margin:0 0 8px}
h2{font-size:17px;margin:28px 0 8px}
p{margin:8px 0}
.warn{margin:16px 0;padding:12px 14px 12px 32px;border-left:3px solid var(--bad);background:var(--fill);border-radius:6px}
.warn li{margin:4px 0}
.field{display:block;margin:16px 0}
.label{display:block;font-size:13px;color:var(--dim);margin:0 0 6px}
input,textarea{width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink);font:14px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
textarea{resize:vertical}
button{font:600 15px/1 inherit;padding:12px 18px;border-radius:8px;border:1px solid var(--line);background:var(--fill);color:var(--ink);cursor:pointer}
button.go{background:var(--accent);border-color:var(--accent);color:#fff}
button.quiet{border:0;background:none;color:var(--accent);padding:6px 0}
button:disabled{opacity:.5;cursor:default}
.out{margin-top:24px}
.place{margin:16px 0;padding:14px;border:1px solid var(--line);border-radius:10px}
.addr{display:block;overflow-wrap:anywhere;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.state{font-weight:600}
.does{margin:12px 0;padding:10px 12px;border:1px solid var(--line);border-radius:8px;overflow-wrap:anywhere}
.note{font-size:14px;color:var(--dim);overflow-wrap:anywhere}
.bad{color:var(--bad);font-weight:600}
select{font:15px/1.2 inherit;padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--ink)}
.left{margin:12px 0;padding:12px 14px;border-radius:10px;background:var(--fill)}
.big{font-size:20px;font-weight:700;margin:0}
.status{margin-top:12px}
.txs{padding-left:22px}
.tx{margin:8px 0}
.byone{margin:20px 0;padding-top:12px;border-top:1px solid var(--line)}
.byone summary{cursor:pointer;color:var(--accent);font-weight:600}
.tokens{display:flex;align-items:center;gap:12px;min-height:44px;margin:12px 0;cursor:pointer}
.tokens input{flex:none;width:24px;height:24px;margin:0;padding:0;accent-color:var(--accent)}
.tokens .note{display:block}
.short{margin:12px 0}
.pay{margin:12px 0}
.pay p{margin:0}
.short .addr{user-select:all;-webkit-user-select:all}
.again{min-height:44px}
.hidden{display:none}
.state{overflow-wrap:anywhere}
`.replace(/\n/g, '');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>eGift recovery tool</title>
<style>${style}</style>
</head>
<body>
<main id="recover"><noscript>This tool needs JavaScript. Open it in a current browser.</noscript></main>
<script type="module">${script}</script>
</body>
</html>
`;
writeFileSync('dist/egift-recover.html', html);
console.log(`recover-page: dist/egift-recover.html, ${(html.length / 1024).toFixed(0)} kB`);
