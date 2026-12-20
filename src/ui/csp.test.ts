import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnv } from 'vite';
import { describe, expect, it } from 'vitest';
import { CHRONIK_HOSTS } from '../core';
import { guardBaseOf } from './guardClient';
import { TOKEN_ICON_HOST } from './tokens';

const HOSTS = ['chronik.e.cash', 'chronik-native1.fabien.cash', 'chronik-native2.fabien.cash', 'chronik-native3.fabien.cash', 'chronik.pay2stay.com', 'chronik1.ecashlive.net'];
/** The guard's own host, under the page's domain: asked over https alone (`src/ui/guardClient.ts`). */
const GUARD_HOST = 'api.egift.cash';

describe('public/_headers', () => {
    const text = readFileSync(join(process.cwd(), 'public/_headers'), 'utf8');
    const csp = text.split('\n').find(l => l.trim().startsWith('Content-Security-Policy:'))!;
    const directives = Object.fromEntries(
        csp
            .replace(/^\s*Content-Security-Policy:\s*/, '')
            .split(';')
            .map(d => d.trim().split(/\s+/))
            .filter(d => d[0])
            .map(d => [d[0], d.slice(1)]),
    );

    it('csp-names-every-chronik-host-the-guard-host-and-no-other', () => {
        const want = ["'self'", 'https://' + GUARD_HOST, ...HOSTS.map(h => 'https://' + h), ...HOSTS.map(h => 'wss://' + h)].sort();
        expect([...directives['connect-src']].sort()).toEqual(want);
        if (CHRONIK_HOSTS.length > 0) expect(CHRONIK_HOSTS.map(u => new URL(u).host).sort()).toEqual([...HOSTS].sort());
    });

    it('allows the guard\'s host that this build names, when it names one', () => {
        // Read as `vite build` reads it: the environment, then the .env files of a production build. `pnpm build` runs
        // these tests first, so a build that would send the page to a host its own policy forbids stops here.
        const named = loadEnv('production', process.cwd(), 'VITE_').VITE_GUARD_BASE;
        if (named === undefined || named.trim() === '') return;
        const base = guardBaseOf(named);
        expect(base, `VITE_GUARD_BASE is not a bare https origin: ${named}`).not.toBe('');
        expect(directives['connect-src'], `connect-src in public/_headers does not allow VITE_GUARD_BASE (${base})`).toContain(base);
    });

    it('pictures come from the page itself and from the one token icon host', () => {
        expect(directives['img-src']).toEqual(["'self'", TOKEN_ICON_HOST]);
    });

    it('forbids inline styles and scripts and framing', () => {
        expect(directives['style-src']).toEqual(["'self'"]);
        expect(directives['script-src']).toEqual(["'self'", "'wasm-unsafe-eval'"]);
        expect(directives['frame-ancestors']).toEqual(["'none'"]);
        expect(directives['form-action']).toEqual(["'none'"]);
    });

    it('every page is sent with the headers that keep it from being framed, sniffed, tracked or downgraded', () => {
        // The block for every path: one line each, exactly as meant. A change here is a change on purpose.
        const all = text.slice(text.indexOf('\n/*\n'), text.indexOf('\n\n', text.indexOf('\n/*\n') + 1));
        const header = (name: string): string | undefined => all.split('\n').map(l => l.trim()).find(l => l.startsWith(name + ':'))?.slice(name.length + 1).trim();
        expect(header('X-Frame-Options')).toBe('DENY');
        expect(header('X-Content-Type-Options')).toBe('nosniff');
        expect(header('Referrer-Policy')).toBe('no-referrer');
        expect(header('Cross-Origin-Opener-Policy')).toBe('same-origin');
        expect(header('Cross-Origin-Resource-Policy')).toBe('same-origin');
        expect(header('Strict-Transport-Security')).toMatch(/^max-age=(\d+)/);
        expect(Number(/max-age=(\d+)/.exec(header('Strict-Transport-Security')!)![1])).toBeGreaterThanOrEqual(31536000);
        const policy = header('Permissions-Policy')!;
        for (const feature of ['camera', 'microphone', 'geolocation', 'payment', 'usb', 'bluetooth', 'serial', 'display-capture']) expect(policy, feature).toContain(`${feature}=()`);
        expect(directives['object-src']).toEqual(["'none'"]);
        expect(directives['frame-src']).toEqual(["'none'"]);
        expect(directives['base-uri']).toEqual(["'self'"]);
        expect(directives['default-src']).toEqual(["'self'"]);
    });

    it('caches the document never and assets forever, on separate paths', () => {
        expect(text).toMatch(/\n\/\n\s+Cache-Control: no-store/);
        expect(text).toMatch(/\n\/assets\/\*\n\s+Cache-Control: public, max-age=31536000, immutable/);
        const star = text.split(/\n(?=\S)/).find(b => b.startsWith('/*'))!;
        expect(star).not.toContain('Cache-Control');
    });

    it('the corner size of a cut corner is never read where it may be unset: a rule that reads it unset loses its whole background', () => {
        // `--c` is set only with a cut corner. Read without a default anywhere else, the background it sits in is
        // dropped, and a button can lose its colour (it happened to the main button of every plate wrapper with soft corners).
        const css = readFileSync(join(process.cwd(), 'src/styles/capsule.css'), 'utf8');
        const bare = css.split('\n').filter(l => /var\(--c\)/.test(l) && !/--c:/.test(l));
        expect(bare).toEqual([]);
    });
});

