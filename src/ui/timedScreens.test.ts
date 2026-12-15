import { LOCK_WRAPPER } from '../wrappers';
/**
 * The screens of a gift that waits for a time.
 *
 * - The receiver: one screen with two faces (before the time; the time has come and the network is waited for),
 *   the wrapper sealed and nothing of the gift shown until the chain's clock has passed the time; with a riddle,
 *   either way round; behind a shared link; and the link a newer page made.
 * - The giver: the fourth option of the create step and its panel (quick choices, limits, a clock the giver did not
 *   set, a time that does not exist), the read-back, and the funding screens that hold the time against that clock
 *   again at every press.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_WRAPPER, createDemoChain, decodeFragment, deriveKey, encodeLink, lockedPlace, plainPlace, setTimedGiftsForTests, stampOpReturnRaw, takeHome, unlockKey, riddleRoot, takeFeeEstimate, formatXec } from '../core';
import { setOfferForDev } from '../wrappers';
import type { DemoChain, PackageLink } from '../core';
import { T_2027 } from '../core/testkit';
import { SAFETY_KEYS, t } from '../i18n';
import type { Ctx } from './ctx';
import { rememberSent } from './kept';
import { mountCreated } from './screens/all';
import { getBatch, getMade, setBatch, setMade } from './session';
import { boot, buttonByText, flush, resetPage, type, type Booted } from './testkit';
import { AHEAD_MAX_SECONDS, AHEAD_MIN_SECONDS, LAG_SECONDS, aroundLine, fmtLeft, fmtWhen, setClockSource } from './timed';
import { judgeWhen, parseWhen, quickTimes, whenValue } from './timedPanel';
import { qrPanel } from './screens/qr';
import { draft } from './draft';

const T = T_2027;
const X = T + LAG_SECONDS;
const SECRET = Uint8Array.from({ length: 16 }, (_, i) => i);
const ORIGIN = 'https://egift.cash';
const key = deriveKey(SECRET);
const timed = lockedPlace(key, T);
const TIMED_FRAG = '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA';
/** Three days, four hours and twelve minutes before the gift is said to open. */
const NOW = X - (3 * 86400 + 4 * 3600 + 12 * 60);
const clockAt = (tip: number): number[] => Array.from({ length: 11 }, (_, i) => tip - (10 - i) * 600);
const ALLOWED = ['gift.lang', 'gift.kept', 'gift.sent', 'gift.auto', 'gift.fav', 'gift.looks', 'gift.dest', 'gift.cover', 'gift.links', 'gift.show', 'gift.gfx', 'gift.wrap', 'gift.story'];

let app: Booted | null = null;
let stop: (() => void) | null = null;
const main = (a: Booted): HTMLElement => a.root.querySelector('main') as HTMLElement;
const text = (a: Booted): string => main(a).textContent ?? '';
/** What is on the page to be read: text inside something hidden does not count. */
const shown = (root: HTMLElement): string => {
    const copy = root.cloneNode(true) as HTMLElement;
    copy.querySelectorAll('[hidden]').forEach(x => x.remove());
    return copy.textContent ?? '';
};
const until = async (ok: () => boolean, ms = 6000): Promise<void> => {
    const t0 = Date.now();
    while (!ok() && Date.now() - t0 < ms) await new Promise(r => setTimeout(r, 10));
    if (!ok()) throw new Error('waited in vain');
};
/** A demo chain whose clock stands at `tip`, and the page's trusted clock reading the same. */
function chainAt(tip: number): DemoChain {
    const chain = createDemoChain({ delayMs: 2 });
    chain.setClock(clockAt(tip), 900_000);
    setClockSource(async () => (await chain.chainTime()).time);
    return chain;
}
function openAt(frag: string, chain: DemoChain): Booted {
    history.replaceState(null, '', '/' + frag);
    app = boot(chain);
    return app;
}
const fragOf = (link: PackageLink): string => {
    const url = encodeLink(link, ORIGIN);
    return url.slice(url.indexOf('#'));
};
/** Six blocks stamped later than the time: the median of eleven is then past it. */
const mineOpen = (chain: DemoChain): void => {
    for (let i = 1; i <= 6; i++) chain.mine(T + i * 600);
};

beforeEach(() => {
    resetPage('en');
    setTimedGiftsForTests(true);
});
afterEach(() => {
    app?.stop();
    app = null;
    stop?.();
    stop = null;
    setTimedGiftsForTests(null);
    setClockSource(null);
    vi.restoreAllMocks();
});

describe('the receiver of a timed gift', () => {
    it('before the time: the wrapper sealed, one countdown to the estimated opening without seconds, the certain line, the block figures, the safety sentence; no amount, no words, nothing to take', async () => {
        const chain = chainAt(NOW);
        const wish = 'Happy new year, Minh';
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', wish, opensAt: T };
        chain.fund(timed.address, 8_888n);
        const a = openAt(fragOf(link), chain);
        await until(() => text(a).includes('3 days'));
        expect(a.root.querySelector('.screen-timed')).not.toBeNull();
        expect(main(a).querySelector('h1')!.textContent).toBe(t('pkg.timed.title'));
        // The estimate: to the time the giver typed (the lock time and the usual fifty minutes), no seconds; this far
        // off, days and whole hours.
        expect(main(a).querySelector('.timed-label')!.textContent).toBe(t('pkg.timed.left'));
        expect(main(a).querySelector('.timed-count')!.textContent).toBe('3 days 4 hours');
        expect(main(a).querySelector('.timed-count')!.textContent).not.toMatch(/second|:\d\d:\d\d/);
        // The one certain line names the lock time itself, with weekday, year and zone; the range stands under it.
        expect(main(a).querySelector('.timed-certain')!.textContent).toBe(t('timed.certain', { time: fmtWhen(T) }));
        expect(fmtWhen(T)).toMatch(/2027/);
        expect(main(a).querySelector('.timed-around')!.textContent).toBe(aroundLine(T));
        // Blocks beside the time: the tip, and the tip plus the countdown at one block every ten minutes, so the two agree.
        const blocks = Math.round((T + LAG_SECONDS - NOW) / 600);
        expect(blocks).toBe(457);
        expect(main(a).querySelector('.timed-blocks')!.textContent).toBe(t('timed.blocks', { at: (900_000 + blocks).toLocaleString('en-GB'), now: '900,000', n: blocks.toLocaleString('en-GB') }));
        // The safety sentence and the scam sentence: in view, never folded.
        const safety = main(a).querySelector('.timed-safety')!;
        expect(safety.textContent).toBe(t('pkg.timed.safety'));
        expect(safety.closest('details')).toBeNull();
        expect(SAFETY_KEYS).toContain('pkg.timed.safety');
        expect(shown(main(a))).toContain(t('pkg.empty.scam'));
        // Sealed: no amount (not even its sealed figure), no words from the link, no way to open or take.
        expect(shown(main(a))).not.toContain('88');
        expect(shown(main(a))).not.toContain(wish);
        expect(main(a).querySelector('.amount-block, .tap, .slide, .wish')).toBeNull();
        expect([...main(a).querySelectorAll('button')].some(b => b.textContent === t('pkg.take'))).toBe(false);
        // No blocks yet, and no word about recovery files on a receiver's screen. The gift is there, and the bar says so
        // in words alone: a link without the giver's opt-in shows no figure.
        expect((main(a).querySelector('.sbar-gate') as HTMLElement | null)?.hidden ?? true).toBe(true);
        await until(() => main(a).querySelector('.sbar .sbar-words')?.textContent === t('pkg.check.there'));
        expect((main(a).querySelector('.sbar .sbar-l2') as HTMLElement).hidden).toBe(true);
        expect(text(a)).not.toContain(t('recover.sum'));
        // Under an hour: minutes alone; up to three hours, hours and minutes; past that, whole hours; past a day, days too.
        expect(fmtLeft(40 * 60)).toBe('40 minutes');
        expect(fmtLeft(3600)).toBe('1 hour 0 minutes');
        expect(fmtLeft(5)).toBe('1 minute');
        expect(fmtLeft(2 * 3600 + 12 * 60)).toBe('2 hours 12 minutes');
        expect(fmtLeft(3 * 3600)).toBe('3 hours 0 minutes');
        expect(fmtLeft(5 * 3600 + 29 * 60)).toBe('5 hours');
        expect(fmtLeft(5 * 3600 + 31 * 60)).toBe('6 hours');
        expect(fmtLeft(2 * 86400)).toBe('2 days');
        expect(fmtLeft(86400 + 3 * 3600)).toBe('1 day 3 hours');
    });

    it('with the giver\'s opt-in the amount shows before the time, beside the safety sentence and the same words; the gate (blocks) is not there yet', async () => {
        const chain = chainAt(NOW);
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', opensAt: T, showAmount: true };
        chain.fund(timed.address, 8_888n);
        const a = openAt(fragOf(link), chain);
        await until(() => main(a).querySelector('.sbar .sbar-l2:not([hidden])') !== null);
        const bar = main(a).querySelector('.sbar') as HTMLElement;
        expect(bar.querySelector('.sbar-words')!.textContent).toBe(t('pkg.check.there'));
        expect(bar.querySelector('.sbar-l2')!.textContent).toContain('88.88');
        expect((bar.querySelector('.sbar-gate') as HTMLElement).hidden).toBe(true);
        // Wherever an amount shows before the time, the safety sentence is on the same screen, never folded.
        expect(main(a).querySelector('.timed-safety')!.textContent).toBe(t('pkg.timed.safety'));
        expect(main(a).querySelector('.timed-safety')!.closest('details')).toBeNull();
        expect(main(a).querySelector('a')).toBeNull();
    });

    it('the gate and the gift in one bar once the time has come: the blocks, then the state; the amount follows each change on the chain', async () => {
        const chain = chainAt(T - 300);
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', opensAt: T, showAmount: true };
        chain.fund(timed.address, 8_888n);
        const a = openAt(fragOf(link), chain);
        await until(() => main(a).querySelector('.sbar .sbar-l2')?.textContent?.includes('88.88') === true);
        chain.mine(T + 60);
        chain.mine(T + 660);
        await until(() => (main(a).querySelector('.sbar-gate') as HTMLElement | null)?.hidden === false);
        expect(main(a).querySelectorAll('.sbar-sq[data-on="yes"]').length).toBe(2);
        // The blocks are said by the time's own line (`need`), never by the bar as well: its sentence has no blocks
        // in it, and a block more changes no word of it.
        const say = main(a).querySelector('.sbar .sbar-say')!;
        const need = main(a).querySelector('.timed-need')!;
        expect(need.getAttribute('aria-live')).toBe('polite');
        expect(say.textContent).not.toContain(t('pkg.timed.dots', { k: 2 }));
        expect(say.textContent).not.toContain(need.textContent ?? '');
        let changes = 0;
        const seen = new MutationObserver(() => void changes++);
        seen.observe(say, { subtree: true, childList: true, characterData: true });
        chain.mine(T + 1260);
        await until(() => main(a).querySelectorAll('.sbar-sq[data-on="yes"]').length === 3);
        seen.disconnect();
        expect(changes).toBe(0);
        // More money arrives at the gift's address: the figure is the latest, without a block or a press.
        chain.fund(timed.address, 1_000n);
        await until(() => main(a).querySelector('.sbar .sbar-l2')?.textContent?.includes('98.88') === true);
        expect(main(a).querySelector('.timed-safety')).not.toBeNull();
    });

    it('a riddle that waits for the time is read once before it: the bar says the gift is there, and the figure when the giver chose so', async () => {
        const chain = chainAt(NOW);
        const root = await riddleRoot(SECRET, 'cat');
        const at = lockedPlace(deriveKey(root), T);
        chain.fund(at.address, 8_888n);
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', spot: at.hash, opensAt: T, riddleWaits: true, showAmount: true };
        const a = openAt(fragOf(link), chain);
        await until(() => main(a).querySelector('.sbar .sbar-l2')?.textContent?.includes('88.88') === true);
        expect(main(a).querySelector('.sbar .sbar-words')!.textContent).toBe(t('pkg.check.there'));
        expect(main(a).querySelector('.timed-safety')).not.toBeNull();
    });

    it('the time has come and the median lags: the title changes, six dots count the blocks stamped later, the estimate is blocks times ten minutes; six of them and the gift opens by itself', async () => {
        const chain = chainAt(T - 300);
        chain.fund(timed.address, 8_888n);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => a.root.querySelector('.screen-timed') !== null && text(a).includes(t('timed.certain', { time: fmtWhen(T) })));
        expect(main(a).querySelector('h1')!.textContent).toBe(t('pkg.timed.title'));
        // Two blocks stamped after the time: four more are needed at the least.
        chain.mine(T + 60);
        chain.mine(T + 660);
        await until(() => main(a).querySelector('h1')!.textContent === t('pkg.timed.title.wait'));
        const pill = main(a).querySelector('.sbar-gate') as HTMLElement;
        expect(pill.hidden).toBe(false);
        expect(pill.querySelectorAll('.sbar-sq[data-on="yes"]').length).toBe(2);
        expect(pill.querySelectorAll('.sbar-sq').length).toBe(6);
        expect(pill.textContent).toBe(t('pkg.timed.dots', { k: 2 }));
        expect(main(a).querySelector('.timed-need')!.textContent).toBe(t('pkg.timed.need', { k: 4, min: 40 }));
        expect(main(a).querySelector('.timed-count')!.textContent).toBe('40 minutes');
        expect(main(a).querySelector('.timed-blocks')!.textContent).toBe(t('timed.blocks.after', { now: '900,002', at: '900,006' }));
        // The certain line stays; the "around" line has given way to the estimate. Still nothing to take.
        expect(shown(main(a))).toContain(t('timed.certain', { time: fmtWhen(T) }));
        expect((main(a).querySelector('.timed-around') as HTMLElement).hidden).toBe(true);
        expect(shown(main(a))).toContain(t('pkg.timed.safety'));
        expect(main(a).querySelector('.tap')).toBeNull();
        // A block stamped before the time adds nothing.
        chain.mine(T - 1);
        await flush(8);
        expect(main(a).querySelector('.timed-need')!.textContent).toBe(t('pkg.timed.need', { k: 4, min: 40 }));
        // Four more after it: the median has passed the time, and the gift's own screen takes over.
        for (let i = 2; i <= 5; i++) chain.mine(T + i * 600);
        await until(() => main(a).querySelector('.tap') !== null);
        expect(a.root.querySelector('.screen-timed')).toBeNull();
        expect(text(a)).not.toContain(t('pkg.timed.title.wait'));
    });

    it('the time has come and no block for half an hour: the figure stays at blocks times ten minutes, never runs out, and the screen says the network is slow; the next block takes that away', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
        try {
            const chain = chainAt(T - 300);
            chain.fund(timed.address, 8_888n);
            const a = openAt(TIMED_FRAG, chain);
            await until(() => a.root.querySelector('.screen-timed') !== null);
            chain.mine(T + 60);
            chain.mine(T + 660);
            await until(() => main(a).querySelector('.timed-count')!.textContent === '40 minutes');
            const slow = main(a).querySelector('.timed-slow') as HTMLElement;
            expect(slow.hidden).toBe(true);
            // Twenty-nine minutes on, no block: the figure stands, nothing said yet.
            const real = performance.now.bind(performance);
            vi.spyOn(performance, 'now').mockImplementation(() => real() + 29 * 60 * 1000);
            vi.advanceTimersByTime(60_000);
            expect(main(a).querySelector('.timed-count')!.textContent).toBe('40 minutes');
            expect(slow.hidden).toBe(true);
            // Thirty-one minutes: the same figure, and the network is said to be slow.
            vi.spyOn(performance, 'now').mockImplementation(() => real() + 31 * 60 * 1000);
            vi.advanceTimersByTime(60_000);
            expect(main(a).querySelector('.timed-count')!.textContent).toBe('40 minutes');
            expect(slow.hidden).toBe(false);
            expect(slow.textContent).toBe(t('pkg.timed.slow'));
            // The next block: one fewer needed, and the wait starts again.
            chain.mine(T + 1260);
            await until(() => main(a).querySelector('.timed-count')!.textContent === '30 minutes');
            expect(slow.hidden).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    it('after the time the figure is held at blocks times ten minutes, never runs out, never negative; a device clock that is wrong changes nothing about whether the gift is open', async () => {
        const chain = chainAt(T - 300);
        chain.fund(timed.address, 8_888n);
        // The device says it is next year already: the chain's clock decides.
        const realNow = Date.now;
        vi.spyOn(Date, 'now').mockImplementation(() => realNow() + 400 * 86400 * 1000);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => a.root.querySelector('.screen-timed') !== null);
        await flush(12);
        expect(main(a).querySelector('.tap')).toBeNull();
        expect(main(a).querySelector('.timed-count')!.textContent).not.toMatch(/-/);
        // The time has come by the trusted clock, the estimate ran out, and no block has come.
        chain.mine(T + 60);
        await until(() => main(a).querySelector('h1')!.textContent === t('pkg.timed.title.wait'));
        const real = performance.now.bind(performance);
        vi.spyOn(performance, 'now').mockImplementation(() => real() + 3 * 3600 * 1000);
        chain.mine(T - 5);
        await flush(8);
        // (That read made a fresh estimate; an hour and more passes with no block.)
        vi.spyOn(performance, 'now').mockImplementation(() => real() + 5 * 3600 * 1000);
        document.dispatchEvent(new Event('visibilitychange'));
        await flush(8);
        const fig = main(a).querySelector('.timed-count')!.textContent!;
        // One block stamped after the time: five more, held however long it has been.
        expect(fig).toBe('50 minutes');
        expect(fig).not.toMatch(/-/);
    });

    it('the clock of the network cannot be read: the screen says so, offers nothing to take, and opens once it can', async () => {
        const chain = chainAt(T + 86400);
        chain.fund(timed.address, 8_888n);
        const real = chain.chainTime.bind(chain);
        let down = true;
        vi.spyOn(chain, 'chainTime').mockImplementation(() => (down ? Promise.reject(new Error('down')) : real()));
        setClockSource(async () => null);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.timed.unread')));
        expect(main(a).querySelector('.tap')).toBeNull();
        expect((main(a).querySelector('.timed-count') as HTMLElement).hidden).toBe(true);
        down = false;
        buttonByText(main(a), t('common.retry')).click();
        await until(() => main(a).querySelector('.tap') !== null);
    });

    it('with a riddle that may be answered any time: the question stands under the time; the right answer leaves the gift waiting, answered, and it opens by itself when the time has come', async () => {
        const chain = chainAt(NOW);
        const base: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', opensAt: T };
        const k = await unlockKey(base, 'cat');
        const at = lockedPlace(k, T);
        chain.fund(at.address, 8_888n);
        const a = openAt(fragOf({ ...base, spot: at.hash }), chain);
        await until(() => text(a).includes('3 days'));
        expect(a.root.querySelector('.screen-locked')).not.toBeNull();
        expect(shown(main(a))).toContain(t('pkg.timed.title'));
        expect(shown(main(a))).not.toContain(t('pkg.riddle.title'));
        expect(shown(main(a))).toContain(t('pkg.timed.riddle.now'));
        expect(shown(main(a))).toContain(t('pkg.timed.safety'));
        expect(shown(main(a))).toContain('What says meow?');
        // A wrong answer is said as ever.
        type(main(a).querySelector('#rd-answer') as HTMLInputElement, 'dog');
        buttonByText(main(a), t('pkg.riddle.submit')).click();
        await until(() => main(a).querySelector('#rd-wrong')!.textContent !== '');
        type(main(a).querySelector('#rd-answer') as HTMLInputElement, 'cat');
        buttonByText(main(a), t('pkg.riddle.submit')).click();
        await until(() => a.root.querySelector('.screen-timed') !== null, 12000);
        // Answered, and waiting: still sealed.
        expect(shown(main(a))).toContain(t('pkg.timed.answered'));
        expect(main(a).querySelector('#rd-answer')).toBeNull();
        expect(main(a).querySelector('.amount-block, .tap')).toBeNull();
        expect(shown(main(a))).toContain('3 days 4 hours');
        mineOpen(chain);
        await until(() => main(a).querySelector('.tap') !== null);
        expect(a.root.querySelector('.screen-timed')).toBeNull();
    }, 40000);

    it('with a riddle that waits for the time: no question and no answer box before it; the question appears once the gift is open', async () => {
        const chain = chainAt(NOW);
        const base: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', opensAt: T, riddleWaits: true };
        const k = await unlockKey(base, 'cat');
        const at = lockedPlace(k, T);
        chain.fund(at.address, 8_888n);
        const a = openAt(fragOf({ ...base, spot: at.hash }), chain);
        await until(() => text(a).includes('3 days'));
        expect(a.root.querySelector('.screen-timed')).not.toBeNull();
        expect(shown(main(a))).toContain(t('pkg.timed.riddle.later'));
        expect(text(a)).not.toContain('What says meow?');
        expect(main(a).querySelector('#rd-answer')).toBeNull();
        mineOpen(chain);
        await until(() => main(a).querySelector('#rd-answer') !== null);
        expect(a.root.querySelector('.screen-locked')).not.toBeNull();
        expect(shown(main(a))).toContain('What says meow?');
        expect(shown(main(a))).toContain(t('pkg.riddle.title'));
        expect(a.root.querySelector('.screen-timed')).toBeNull();
    }, 40000);

    it('a riddle that may be answered now: one press right under the countdown goes to the question and the answer box; never in the other timed states', async () => {
        const chain = chainAt(NOW);
        const base: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', opensAt: T };
        const k = await unlockKey(base, 'cat');
        const at = lockedPlace(k, T);
        chain.fund(at.address, 8_888n);
        const a = openAt(fragOf({ ...base, spot: at.hash }), chain);
        await until(() => text(a).includes('3 days'));
        expect(shown(main(a))).toContain(t('pkg.timed.riddle.now'));
        const go = main(a).querySelector('button.timed-go') as HTMLButtonElement;
        expect(go.type).toBe('button');
        // Its words, then an arrow that is seen but not read out.
        expect(go.firstChild?.textContent).toBe(t('pkg.timed.riddle.go'));
        expect(go.querySelector('span[aria-hidden="true"]')?.textContent).toBe(' ↓');
        expect(go.hidden).toBe(false);
        // Right under the countdown, inside the time's block; the safety sentence stays where it was, after it.
        const block = main(a).querySelector('.stack.timed') as HTMLElement;
        expect(go.parentElement).toBe(block);
        expect(go.previousElementSibling?.classList.contains('timed-need')).toBe(true);
        expect(block.querySelector('.timed-count')!.compareDocumentPosition(go) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(go.compareDocumentPosition(block.querySelector('.timed-safety')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        // Pressed: the capsule is asked to bring the question's form into view, and the cursor is in the answer box.
        const form = main(a).querySelector('.riddle-form') as HTMLElement;
        let asked: EventTarget | null = null;
        a.root.addEventListener('cap:show', e => (asked = e.target), { once: true });
        go.click();
        expect(asked).toBe(form);
        expect(document.activeElement).toBe(main(a).querySelector('#rd-answer'));
        // Answered: the gift waits, and the press is gone with the question.
        type(main(a).querySelector('#rd-answer') as HTMLInputElement, 'cat');
        buttonByText(main(a), t('pkg.riddle.submit')).click();
        await until(() => a.root.querySelector('.screen-timed') !== null, 12000);
        expect(text(a)).not.toContain(t('pkg.timed.riddle.go'));
    }, 40000);

    it('no press to the question on a timed gift without a riddle', async () => {
        const chain = chainAt(NOW);
        chain.fund(timed.address, 8_888n);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => text(a).includes('3 days'));
        expect(text(a)).not.toContain(t('pkg.timed.riddle.go'));
    });

    it('no press to the question when the riddle waits for the time', async () => {
        const chain2 = chainAt(NOW);
        const base: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', opensAt: T, riddleWaits: true };
        const k = await unlockKey(base, 'cat');
        const at = lockedPlace(k, T);
        chain2.fund(at.address, 8_888n);
        const b = openAt(fragOf({ ...base, spot: at.hash }), chain2);
        await until(() => text(b).includes('3 days'));
        expect(shown(main(b))).toContain(t('pkg.timed.riddle.later'));
        expect(text(b)).not.toContain(t('pkg.timed.riddle.go'));
    }, 40000);

    it('a question on the page stays there when the gift opens: only what was said of the time goes', async () => {
        const chain = chainAt(T - 300);
        const base: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', opensAt: T };
        const k = await unlockKey(base, 'cat');
        const at = lockedPlace(k, T);
        chain.fund(at.address, 8_888n);
        const a = openAt(fragOf({ ...base, spot: at.hash }), chain);
        await until(() => main(a).querySelector('#rd-answer') !== null && shown(main(a)).includes(t('pkg.timed.title')));
        const box = main(a).querySelector('#rd-answer') as HTMLInputElement;
        type(box, 'ca');
        mineOpen(chain);
        await until(() => shown(main(a)).includes(t('pkg.riddle.title')));
        // The very box, with what was typed in it.
        expect(main(a).querySelector('#rd-answer')).toBe(box);
        expect(box.value).toBe('ca');
        expect(shown(main(a))).not.toContain(t('pkg.timed.safety'));
        type(box, 'cat');
        buttonByText(main(a), t('pkg.riddle.submit')).click();
        await until(() => main(a).querySelector('.tap') !== null, 12000);
    }, 40000);

    it('one link for several, no riddle: before the time it says there are several and how many are there, with the safety sentence; open, the first gift is on screen', async () => {
        const chain = chainAt(NOW);
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', many: true, opensAt: T };
        for (let i = 0; i < 3; i++) chain.fund(lockedPlace(deriveKey(SECRET, i), T).address, 2_000n + BigInt(i));
        const a = openAt(fragOf(link), chain);
        await until(() => shown(main(a)).includes(t('pkg.many.lead')));
        expect(a.root.querySelector('.screen-timed')).not.toBeNull();
        expect(main(a).querySelector('.sbar .sbar-say')!.textContent).toBe(t('pkg.many.left', { k: 3, n: 3 }));
        // Said right under the title, before the time and its warnings, so that a phone shows it on the first screen.
        const inner = main(a).querySelector('.many-head')!.parentElement!;
        const order = [...inner.children];
        expect(order.indexOf(main(a).querySelector('.many-head')!)).toBe(1);
        expect(order.indexOf(main(a).querySelector('.many-head')!)).toBeLessThan(order.indexOf(main(a).querySelector('.timed')!));
        expect(shown(main(a))).toContain(t('pkg.timed.safety'));
        expect(main(a).querySelector('.amount-block, .tap, .slide')).toBeNull();
        mineOpen(chain);
        await until(() => main(a).querySelector('.tap') !== null);
        expect(a.root.querySelector('.screen-timed')).toBeNull();
        expect(shown(main(a))).toContain(t('pkg.many.lead'));
    });

    it('one link for several with a riddle: the question under the time, the count of gifts read at the addresses of their locks; an answer leaves its gift waiting', async () => {
        const chain = chainAt(NOW);
        const root = await riddleRoot(SECRET, 'cat');
        const places = [0, 1].map(i => lockedPlace(deriveKey(root, i), T));
        for (const p of places) chain.fund(p.address, 3_000n);
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', many: true, spots: places.map(p => p.hash), opensAt: T };
        const a = openAt(fragOf(link), chain);
        await until(() => main(a).querySelector('.sbar[data-state="known"]') !== null);
        expect(main(a).querySelector('.sbar[data-state="known"] .sbar-say')!.textContent).toBe(t('pkg.many.left', { k: 2, n: 2 }));
        expect(shown(main(a))).toContain(t('pkg.timed.title'));
        type(main(a).querySelector('#rd-answer') as HTMLInputElement, 'cat');
        buttonByText(main(a), t('pkg.riddle.submit')).click();
        await until(() => a.root.querySelector('.screen-timed') !== null, 12000);
        expect(shown(main(a))).toContain(t('pkg.timed.answered'));
        expect(main(a).querySelector('.amount-block, .tap')).toBeNull();
    }, 40000);

    it('not funded yet: the timed screen says nothing is here, keeps the time and the warnings, and never reads "taken"', async () => {
        const chain = chainAt(NOW);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        expect(shown(main(a))).toContain(t('pkg.timed.title'));
        expect(shown(main(a))).toContain(t('pkg.timed.safety'));
        expect(shown(main(a))).not.toContain(t('pkg.taken'));
        expect(shown(main(a))).not.toContain(t('pkg.timed.plain'));
    });

    it('a link that carries something only a newer page knows: its own screen, a reload offered, and the network is asked nothing', async () => {
        const chain = chainAt(T + 86400);
        chain.fund(timed.address, 8_888n);
        const reads = vi.spyOn(chain, 'read');
        const clock = vi.spyOn(chain, 'chainTime');
        const a = openAt('#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA_wEA', chain);
        await flush(12);
        expect(a.root.querySelector('.screen-invalid')).not.toBeNull();
        expect(main(a).querySelector('h1')!.textContent).toBe(t('pkg.newer.title'));
        expect(text(a)).toContain(t('pkg.newer.body'));
        expect(text(a)).not.toContain(t('pkg.invalid.title'));
        expect(buttonByText(main(a), t('pkg.newer.cta'))).toBeTruthy();
        expect(main(a).querySelector('.tap, .amount-block')).toBeNull();
        expect(reads).not.toHaveBeenCalled();
        expect(clock).not.toHaveBeenCalled();
        // While timed gifts are switched off, too: a newer link is not "not a link".
        a.stop();
        setTimedGiftsForTests(false);
        resetPage('en');
        const b = openAt('#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyA_wEA', chain);
        await flush(12);
        expect(main(b).querySelector('h1')!.textContent).toBe(t('pkg.newer.title'));
    });

    it('nothing of a timed gift goes into storage: not the link, not the secret, not an answer', async () => {
        const chain = chainAt(T - 300);
        chain.fund(timed.address, 8_888n);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => a.root.querySelector('.screen-timed') !== null);
        mineOpen(chain);
        await until(() => main(a).querySelector('.tap') !== null);
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
        const stored = JSON.stringify(Object.fromEntries(Object.keys(localStorage).map(k => [k, localStorage.getItem(k)])));
        expect(stored).not.toContain('AAECAwQFBgcICQoLDA0ODw');
        expect(stored).not.toContain('AQRrNuyA');
        expect(sessionStorage.length).toBe(0);
    });
});

describe('the receiver of a timed gift: what the review found', () => {
    const plain = plainPlace(key);
    const home = plainPlace(deriveKey(new Uint8Array(16).fill(7))).address;
    async function reveal(a: Booted): Promise<void> {
        (a.root.querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        [...a.root.querySelectorAll('button')].find(x => x.textContent === t('common.skip'))?.click();
        await flush(12);
    }

    it('a lock further off than this page ever sets (93 days by the chain\'s time) is said in one warning line with its date; nearer, nothing is said', async () => {
        const chain = chainAt(T - 94 * 86400);
        chain.fund(timed.address, 8_888n);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.timed.far', { time: fmtWhen(X) })));
        expect(main(a).querySelector('.timed-far')!.closest('details')).toBeNull();
        expect(fmtWhen(X)).toMatch(/2027/);
        // The rest of the screen stands as ever, and the gift opens when its time has come.
        expect(shown(main(a))).toContain(t('pkg.timed.safety'));
        mineOpen(chain);
        await until(() => main(a).querySelector('.tap') !== null);
        a.stop();
        resetPage('en');
        const near = chainAt(T - 92 * 86400);
        near.fund(timed.address, 8_888n);
        const b = openAt(TIMED_FRAG, near);
        await until(() => shown(main(b)).includes('900,000'));
        expect((main(b).querySelector('.timed-far') as HTMLElement).hidden).toBe(true);
    });

    it('"the network\'s clock could not be read" is not said before the first read has come back', async () => {
        const chain = chainAt(NOW);
        chain.fund(timed.address, 8_888n);
        let fail: (e: Error) => void = () => {};
        vi.spyOn(chain, 'chainTime').mockImplementation(() => new Promise((_, rej) => (fail = rej)));
        setClockSource(async () => NOW);
        const a = openAt(TIMED_FRAG, chain);
        await flush(12);
        expect(a.root.querySelector('.screen-timed')).not.toBeNull();
        expect(shown(main(a))).not.toContain(t('pkg.timed.unread'));
        fail(new Error('down'));
        await until(() => shown(main(a)).includes(t('pkg.timed.unread')));
    });

    it('one link for several, answered before the time: the answerer is not held to the gift that was first then; at the opening the first gift still there is the one shown', async () => {
        const chain = chainAt(T - 300);
        const root = await riddleRoot(SECRET, 'cat');
        const places = [0, 1].map(i => lockedPlace(deriveKey(root, i), T));
        chain.fund(places[0]!.address, 3_000n);
        chain.fund(places[1]!.address, 4_000n);
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', many: true, spots: places.map(p => p.hash), opensAt: T };
        const a = openAt(fragOf(link), chain);
        await until(() => main(a).querySelector('#rd-answer') !== null);
        type(main(a).querySelector('#rd-answer') as HTMLInputElement, 'cat');
        buttonByText(main(a), t('pkg.riddle.submit')).click();
        await until(() => a.root.querySelector('.screen-timed') !== null, 12000);
        // Someone quicker takes the first gift the moment it opens.
        mineOpen(chain);
        chain.steal(places[0]!.address);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        expect(shown(main(a))).toContain('40');
        expect(shown(main(a))).not.toContain(t('pkg.taken'));
    }, 40000);

    it('a timed place that reads "taken" is never "nothing here yet": the gift\'s own screen says it was taken', async () => {
        const chain = chainAt(NOW);
        chain.fund(timed.address, 8_888n);
        chain.steal(timed.address);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => main(a).querySelector('.state-title') !== null);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken'));
        expect(shown(main(a))).not.toContain(t('pkg.empty'));
        expect(a.root.querySelector('.screen-timed')).toBeNull();
    });

    it('the right answer that comes back after the question\'s screen had put the heading away: the waiting screen shows its heading again', async () => {
        const chain = chainAt(NOW);
        const base: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', opensAt: T };
        const at = lockedPlace(await unlockKey(base, 'cat'), T);
        // Not funded; and the first look at it is slow, so that it comes back while the answer is being tried.
        const real = chain.read.bind(chain);
        let first = true;
        vi.spyOn(chain, 'read').mockImplementation(async address => {
            if (first) {
                first = false;
                await new Promise(r => setTimeout(r, 250));
            }
            return real(address);
        });
        const a = openAt(fragOf({ ...base, spot: at.hash }), chain);
        await until(() => main(a).querySelector('#rd-answer') !== null);
        type(main(a).querySelector('#rd-answer') as HTMLInputElement, 'cat');
        buttonByText(main(a), t('pkg.riddle.submit')).click();
        await until(() => a.root.querySelector('.screen-timed') !== null, 12000);
        const h1 = main(a).querySelector('h1') as HTMLElement;
        expect(h1.hidden).toBe(false);
        expect(h1.textContent).toBe(t('pkg.timed.title'));
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        expect(shown(main(a))).toContain(t('pkg.timed.answered'));
    }, 40000);

    it('the safety net also after the time: a timed gift found empty once it is open looks at the plain address of its key, says plainly what is there, and it can be taken', async () => {
        const chain = chainAt(T + 86400);
        chain.fund(plain.address, 8_888n);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.timed.plain')));
        expect(shown(main(a))).toContain(t('pkg.empty'));
        buttonByText(main(a), t('pkg.open')).click();
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        expect(shown(main(a))).toContain('qqw8…ym4e');
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        // Never to the timed address of the same key: the money would go behind the lock.
        const box = main(a).querySelector('#th-addr') as HTMLInputElement;
        type(box, timed.address);
        await flush();
        expect(shown(main(a))).toContain(t('take.addr.own'));
        type(box, home);
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => text(a).includes(t('take.done.title')));
        expect((await chain.read(home)).xecSats).toBe(8_888n - 185n);
        // And nothing empty at both places says nothing of the kind.
        a.stop();
        resetPage('en');
        const bare = chainAt(T + 86400);
        const reads = vi.spyOn(bare, 'read');
        const b = openAt(TIMED_FRAG, bare);
        await until(() => shown(main(b)).includes(t('pkg.empty')));
        await flush(12);
        expect(shown(main(b))).not.toContain(t('pkg.timed.plain'));
        expect(reads.mock.calls.filter(c => c[0] === plain.address).length).toBe(1);
    });

    it('"check" on an empty timed gift once it is open: back to "nothing here yet", the safety net\'s place with it; an offer shown stays', async () => {
        const chain = chainAt(T + 86400);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        await flush(12);
        buttonByText(main(a), t('take.check')).click();
        expect(shown(main(a))).toContain(t('pkg.loading'));
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        expect(shown(main(a))).not.toContain(t('pkg.loading'));
        expect(main(a).querySelector('.timed-state')).not.toBeNull();
        // An offer on screen stays through a "check".
        a.stop();
        resetPage('en');
        const funded = chainAt(T + 86400);
        funded.fund(plain.address, 8_888n);
        const b = openAt(TIMED_FRAG, funded);
        await until(() => shown(main(b)).includes(t('pkg.timed.plain')));
        buttonByText(main(b), t('take.check')).click();
        await until(() => !shown(main(b)).includes(t('pkg.loading')));
        expect(shown(main(b))).toContain(t('pkg.timed.plain'));
        expect(shown(main(b))).toContain(t('pkg.empty'));
    });

    it('"check" whose read fails: the loading line goes, and the state read before stays', async () => {
        const chain = chainAt(T + 86400);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        await flush(12);
        chain.read = async () => {
            throw new Error('offline');
        };
        buttonByText(main(a), t('take.check')).click();
        await until(() => !shown(main(a)).includes(t('pkg.loading')));
        expect(shown(main(a))).toContain(t('pkg.empty'));
    });

    it('a timed gift is never sent to the plain address of its own key, in the panel or in the core', async () => {
        const chain = chainAt(T + 86400);
        chain.fund(timed.address, 8_888n);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        type(main(a).querySelector('#th-addr') as HTMLInputElement, plain.address);
        await flush();
        expect(shown(main(a))).toContain(t('take.addr.own'));
        const r = await takeHome({ chain, key, place: plain, to: timed.address, marker: null, avoid: [timed.address] });
        expect(r).toMatchObject({ kind: 'error', code: 'bad-address' });
        const r2 = await takeHome({ chain, key, place: timed, to: plain.address, marker: null });
        expect(r2).toMatchObject({ kind: 'error', code: 'bad-address' });
        expect((await chain.read(timed.address)).xecSats).toBe(8_888n);
    });
});

describe('a paid wrapper while a timed gift waits', () => {
    const maker = plainPlace(deriveKey(new Uint8Array(16).fill(0x33)));
    const offer = { sats: 50_000n, payTo: maker.address };
    const hex = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    /** A funding that carries the stamp of this place and pays the maker: what a giver's paid wrapper looks like on the chain. */
    const stamped = (hash: Uint8Array) => ({
        tx: {
            inputs: ['76a914' + '11'.repeat(20) + '88ac'],
            outputs: [
                { sats: 0n, script: '6a' + stampOpReturnRaw('mecha', hash) },
                { sats: 8_888n, script: `a914${hex(hash)}87` },
                { sats: offer.sats, script: maker.script },
            ],
        },
    });
    const wears = (): string | undefined => document.documentElement.dataset.wears;
    // A page remembers a wrapper it saw paid for, by address, for as long as the tab lives: each case has a gift of its own.
    let n = 0;
    const fresh = () => {
        const secret = Uint8Array.from({ length: 16 }, (_, i) => (i * 7 + 0x40 + ++n) & 0xff);
        const k = deriveKey(secret);
        return { secret, at: lockedPlace(k, T) };
    };
    beforeEach(() => setOfferForDev('mecha', offer));
    afterEach(() => setOfferForDev('mecha', null));

    it('stamped: the waiting screen wears the paid wrapper, and the gift stays sealed', async () => {
        const { secret, at } = fresh();
        const chain = chainAt(NOW);
        chain.fund(at.address, 8_888n, stamped(at.hash));
        const a = openAt(fragOf({ version: 1, secret, wrapper: 'mecha', opensAt: T }), chain);
        await until(() => wears() === 'mecha');
        expect(a.root.querySelector('.screen-timed')).not.toBeNull();
        expect(main(a).querySelector('.amount-block, .tap, .slide')).toBeNull();
        expect(shown(main(a))).toContain(t('pkg.timed.safety'));
        // Opened, the gift keeps it without asking again.
        mineOpen(chain);
        await until(() => main(a).querySelector('.tap') !== null);
        expect(wears()).toBe('mecha');
    });

    it('not stamped, or the funding cannot be read: the default wrapper, and the waiting screen as ever', async () => {
        const one = fresh();
        const chain = chainAt(NOW);
        chain.fund(one.at.address, 8_888n);
        const details = vi.spyOn(chain as Required<DemoChain>, 'detail');
        const a = openAt(fragOf({ version: 1, secret: one.secret, wrapper: 'mecha', opensAt: T }), chain);
        await until(() => details.mock.calls.length > 0 && text(a).includes('3 days'));
        await flush(12);
        expect(wears()).toBe(DEFAULT_WRAPPER);
        expect(a.root.querySelector('.screen-timed')).not.toBeNull();
        a.stop();
        resetPage('en');
        setOfferForDev('mecha', offer);
        const two = fresh();
        const down = chainAt(NOW);
        down.fund(two.at.address, 8_888n, stamped(two.at.hash));
        const failed = vi.spyOn(down as Required<DemoChain>, 'detail').mockRejectedValue(new Error('down'));
        const b = openAt(fragOf({ version: 1, secret: two.secret, wrapper: 'mecha', opensAt: T }), down);
        await until(() => failed.mock.calls.length > 0 && text(b).includes('3 days'));
        await flush(20);
        expect(wears()).toBe(DEFAULT_WRAPPER);
        expect(b.root.querySelector('.screen-timed')).not.toBeNull();
        expect(shown(main(b))).toContain(t('pkg.timed.safety'));
    });

    it('a riddle not answered yet wears the lock, as every locked gift does, whether it names its spot or not; once answered it is dressed', async () => {
        const base: PackageLink = { version: 1, secret: fresh().secret, wrapper: 'mecha', riddle: 'What says meow?', opensAt: T };
        const k = await unlockKey(base, 'cat');
        const at = lockedPlace(k, T);
        // The question waits for the time, and the link names where the gift is.
        const chain = chainAt(NOW);
        chain.fund(at.address, 8_888n, stamped(at.hash));
        const looked = vi.spyOn(chain as Required<DemoChain>, 'detail');
        const a = openAt(fragOf({ ...base, riddleWaits: true, spot: at.hash }), chain);
        await until(() => text(a).includes('3 days'));
        await flush(20);
        expect(a.root.querySelector('.screen-timed')).not.toBeNull();
        // The wrapper stays hidden behind the lock until the riddle is answered, paid for or not.
        expect(wears()).toBe(LOCK_WRAPPER.id);
        // Nothing is asked about the wrapper's payment while it is locked.
        expect(looked).not.toHaveBeenCalled();
        a.stop();
        // The same, hiding its spot: nothing to look at, nothing asked.
        resetPage('en');
        setOfferForDev('mecha', offer);
        const hid = chainAt(NOW);
        hid.fund(at.address, 8_888n, stamped(at.hash));
        const asked = vi.spyOn(hid as Required<DemoChain>, 'detail');
        const b = openAt(fragOf({ ...base, riddleWaits: true }), hid);
        await until(() => text(b).includes('3 days'));
        await flush(20);
        expect(wears()).toBe(LOCK_WRAPPER.id);
        expect(asked).not.toHaveBeenCalled();
        b.stop();
        // Answered any time, hiding its spot: the lock before the answer, the paid wrapper once the key is known.
        resetPage('en');
        setOfferForDev('mecha', offer);
        const any = chainAt(NOW);
        any.fund(at.address, 8_888n, stamped(at.hash));
        const c = openAt(fragOf(base), any);
        await until(() => main(c).querySelector('#rd-answer') !== null);
        expect(wears()).not.toBe('mecha');
        type(main(c).querySelector('#rd-answer') as HTMLInputElement, 'cat');
        buttonByText(main(c), t('pkg.riddle.submit')).click();
        await until(() => c.root.querySelector('.screen-timed') !== null, 12000);
        await until(() => wears() === 'mecha');
        expect(shown(main(c))).toContain(t('pkg.timed.answered'));
        expect(main(c).querySelector('.amount-block, .tap')).toBeNull();
    }, 40000);
});

describe('the safety net of a riddle link, once it is answered', () => {
    const home = plainPlace(deriveKey(new Uint8Array(16).fill(7))).address;
    const base: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', opensAt: T };
    async function answer(a: Booted): Promise<void> {
        await until(() => main(a).querySelector('#rd-answer') !== null);
        type(main(a).querySelector('#rd-answer') as HTMLInputElement, 'cat');
        buttonByText(main(a), t('pkg.riddle.submit')).click();
    }
    async function takeTo(a: Booted, forbidden: string, why: 'take.addr.own' | 'take.addr.link' = 'take.addr.own'): Promise<void> {
        buttonByText(main(a), t('pkg.open')).click();
        await until(() => main(a).querySelector('.tap') !== null);
        (a.root.querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        [...a.root.querySelectorAll('button')].find(x => x.textContent === t('common.skip'))?.click();
        await flush(12);
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        // Never to a place of the same link: behind the lock again, or another gift of it.
        const box = main(a).querySelector('#th-addr') as HTMLInputElement;
        type(box, forbidden);
        await flush();
        expect(shown(main(a))).toContain(t(why));
        type(box, home);
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => text(a).includes(t('take.done.title')));
    }

    for (const when of ['before the time', 'after the time'] as const) {
        it(`a single riddle link, ${when}: the question stays beside "nothing here yet"; the right answer says plainly what is at the plain address, and it can be taken`, async () => {
            const k = await unlockKey(base, 'cat');
            const at = lockedPlace(k, T);
            const chain = chainAt(when === 'before the time' ? NOW : T + 86400);
            chain.fund(plainPlace(k).address, 8_888n);
            const a = openAt(fragOf({ ...base, spot: at.hash }), chain);
            await until(() => shown(main(a)).includes(t('pkg.empty')));
            expect(shown(main(a))).not.toContain(t('pkg.timed.plain'));
            await answer(a);
            await until(() => shown(main(a)).includes(t('pkg.timed.plain')), 12000);
            if (when === 'before the time') expect(a.root.querySelector('.screen-timed')).not.toBeNull();
            await takeTo(a, at.address);
            expect((await chain.read(home)).xecSats).toBe(8_888n - 185n);
        }, 40000);

        it(`a riddle link shared by several, ${when}: every slot of the answer is looked behind, and the gift found there can be taken`, async () => {
            const root = await riddleRoot(SECRET, 'cat');
            const places = [0, 1].map(i => lockedPlace(deriveKey(root, i), T));
            const chain = chainAt(when === 'before the time' ? NOW : T + 86400);
            // The money went to the plain address of the second gift's key.
            chain.fund(plainPlace(deriveKey(root, 1)).address, 8_888n);
            const a = openAt(fragOf({ ...base, many: true, spots: places.map(p => p.hash) }), chain);
            await until(() => shown(main(a)).includes(t('pkg.empty')));
            await answer(a);
            await until(() => shown(main(a)).includes(t('pkg.timed.plain')), 12000);
            // Another gift of the link: said as such.
            await takeTo(a, places[0]!.address, 'take.addr.link');
            expect((await chain.read(home)).xecSats).toBe(8_888n - 185n);
        }, 40000);
    }

    /**
     * A riddle link shared by two, answered, at `tip`: nothing behind either lock; slot 0's plain address answers
     * empty, slot 1's fails until `up`. The page's watches are told by hand (`tell`).
     */
    async function answeredPartly(tip: number) {
        const root = await riddleRoot(SECRET, 'cat');
        const places = [0, 1].map(i => lockedPlace(deriveKey(root, i), T));
        const plains = [0, 1].map(i => plainPlace(deriveKey(root, i)).address);
        const chain = chainAt(tip);
        const read = chain.read.bind(chain);
        let down = true;
        chain.read = async (address: string) => {
            if (down && address === plains[1]) throw new Error('offline');
            return read(address);
        };
        const told: ((beat?: boolean) => void)[] = [];
        const watch = chain.watch.bind(chain);
        chain.watch = (at, fn) => (told.push(fn), watch(at, fn));
        const a = openAt(fragOf({ ...base, many: true, spots: places.map(p => p.hash) }), chain);
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        const reads = vi.spyOn(chain, 'read');
        const readsOf = (at: string): number => reads.mock.calls.filter(c => c[0] === at).length;
        await answer(a);
        await until(() => readsOf(plains[1]!) === 2 && readsOf(plains[0]!) === 1);
        await flush(12);
        expect(shown(main(a))).not.toContain(t('pkg.timed.plain'));
        return { a, chain, places, plains, reads, readsOf, tell: (beat: boolean) => told.forEach(fn => fn(beat)), up: () => void (down = false) };
    }

    for (const when of ['before the time', 'after the time'] as const) {
        it(`${when}, the safety net partly answered: the next read asks the slot not answered (that one only), and the gift found there (slot 1's) is offered and taken home`, async () => {
            const { a, chain, places, plains, reads, readsOf, tell, up } = await answeredPartly(when === 'before the time' ? NOW : T + 86400);
            if (when === 'before the time') expect(a.root.querySelector('.screen-timed')).not.toBeNull();
            chain.fund(plains[1]!, 8_888n);
            up();
            reads.mockClear();
            // The next read of the gift's place (a beat of its watch) asks the safety net again.
            tell(true);
            await until(() => shown(main(a)).includes(t('pkg.timed.plain')));
            expect(readsOf(plains[1]!)).toBe(1);
            expect(readsOf(plains[0]!)).toBe(0);
            // And it is taken home like any gift found by the safety net: the money of slot 1's plain address.
            await takeTo(a, places[0]!.address, 'take.addr.link');
            expect((await chain.read(home)).xecSats).toBe(8_888n - 185n);
            expect((await chain.read(plains[1]!)).kind).toBe('taken');
        }, 40000);
    }

    it('after the time, a plain address that never answers: every beat asks it for twenty misses, then every 4th beat; a press of "check" always asks', async () => {
        const { a, plains, reads, readsOf, tell } = await answeredPartly(T + 86400);
        reads.mockClear();
        // The read that drew the empty state was the first miss: 19 more beats ask at once (twice each, a second try).
        for (let i = 1; i <= 19; i++) {
            tell(true);
            await until(() => readsOf(plains[1]!) === 2 * i);
        }
        await flush(12);
        reads.mockClear();
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(12);
        }
        expect(readsOf(plains[1]!)).toBe(0);
        tell(true);
        await until(() => readsOf(plains[1]!) === 2);
        // A return or news (not a slow beat) asks, and so does "check", whatever the count of beats.
        tell(false);
        await until(() => readsOf(plains[1]!) === 4);
        buttonByText(main(a), t('take.check')).click();
        await until(() => readsOf(plains[1]!) === 6);
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        expect(readsOf(plains[0]!)).toBe(0);
    }, 40000);

    it('a single riddle link that hides its spot: the right answer finds the money at the plain address; a wrong one is wrong', async () => {
        const k = await unlockKey(base, 'cat');
        const chain = chainAt(NOW);
        chain.fund(plainPlace(k).address, 8_888n);
        const a = openAt(fragOf(base), chain);
        await until(() => main(a).querySelector('#rd-answer') !== null);
        type(main(a).querySelector('#rd-answer') as HTMLInputElement, 'dog');
        buttonByText(main(a), t('pkg.riddle.submit')).click();
        await until(() => main(a).querySelector('#rd-wrong')!.textContent !== '', 12000);
        await answer(a);
        await until(() => shown(main(a)).includes(t('pkg.timed.plain')), 12000);
        expect(a.root.querySelector('.screen-timed')).not.toBeNull();
    }, 40000);

    it('a riddle not answered: nothing is looked at behind it and nothing is said, whether its question is asked now or waits', async () => {
        const k = await unlockKey(base, 'cat');
        const at = lockedPlace(k, T);
        const plain = plainPlace(k).address;
        for (const link of [{ ...base, spot: at.hash }, { ...base, spot: at.hash, riddleWaits: true as const }, base]) {
            resetPage('en');
            const chain = chainAt(NOW);
            chain.fund(plain, 8_888n);
            const reads = vi.spyOn(chain, 'read');
            const a = openAt(fragOf(link), chain);
            await until(() => text(a).includes('3 days'));
            await flush(20);
            expect(shown(main(a))).not.toContain(t('pkg.timed.plain'));
            expect(reads.mock.calls.some(c => c[0] === plain)).toBe(false);
            a.stop();
            app = null;
        }
    });
});

describe('losing a race is said where the page knows it', () => {
    const plain = plainPlace(key);
    const PLAIN_FRAG = '#1.0.AAECAwQFBgcICQoLDA0ODw.snowbox';

    it('seen there and then gone without a press here: "taken from somewhere else"; found gone on arrival, or after a reload: the plain heading', async () => {
        const chain = createDemoChain({ delayMs: 2 });
        chain.fund(plain.address, 8_888n);
        const a = openAt(PLAIN_FRAG, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        chain.steal(plain.address);
        await until(() => main(a).querySelector('.state-title') !== null);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.elsewhere'));
        // It may have been the reader's own other device: never "by someone else" here.
        expect(text(a)).not.toContain(t('pkg.taken.lost'));
        // A reload knows nothing of what this tab saw.
        a.stop();
        resetPage('en');
        const b = openAt(PLAIN_FRAG, chain);
        await until(() => main(b).querySelector('.state-title') !== null);
        expect(main(b).querySelector('.state-title')!.textContent).toBe(t('pkg.taken'));
    });

    it('this tab pressed take-home and another transaction won: "someone else took this gift first"', async () => {
        const chain = createDemoChain({ delayMs: 2 });
        chain.fund(plain.address, 8_888n);
        const a = openAt(PLAIN_FRAG, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        (a.root.querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        [...a.root.querySelectorAll('button')].find(x => x.textContent === t('common.skip'))?.click();
        await flush(12);
        buttonByText(main(a), t('pkg.take')).click();
        await flush();
        chain.nextVerdict('conflict', 5);
        type(main(a).querySelector('#th-addr') as HTMLInputElement, plainPlace(deriveKey(new Uint8Array(16).fill(7))).address);
        buttonByText(main(a).querySelector('.panel-take') as HTMLElement, t('take.go')).click();
        await until(() => main(a).querySelector('.state-title') !== null);
        expect(main(a).querySelector('.state-title')!.textContent).toBe(t('pkg.taken.lost'));
        // One gift: there is no other to take in its place, and nothing is said of one.
        await flush(20);
        expect(text(a)).not.toContain(t('take.switching'));
        expect(text(a)).not.toContain(t('take.lost.tried', { n: 2 }));
        expect(main(a).querySelector('.panel-take')).toBeNull();
    });
});

describe('the list of gifts sent', () => {
    it('a timed gift says when it opens, from its record; a gift with no time says nothing of the kind', async () => {
        rememberSent({ address: timed.address, at: 5, wrapper: 'snowbox', sats: '8888', opensAt: T });
        rememberSent({ address: plainPlace(key).address, at: 6, wrapper: 'snowbox', sats: '7777' });
        const chain = createDemoChain({ delayMs: 2 });
        chain.fund(timed.address, 8_888n);
        app = boot(chain, { stay: true });
        (app.root.querySelector('[data-view="sent"], .home-card [data-open="sent"]') as HTMLElement | null)?.click();
        const nav = [...app.root.querySelectorAll('button')].find(b => b.textContent === t('sent.nav'));
        nav?.click();
        await until(() => app!.root.querySelectorAll('.kept-card').length === 2);
        const lines = [...app.root.querySelectorAll('.sent-opens')].map(x => x.textContent);
        expect(lines).toEqual([t('timed.opens', { time: fmtWhen(X) })]);
        // The record holds the time and the address, never anything of the link.
        expect(localStorage.getItem('gift.sent')).not.toContain('AAECAwQFBgcICQoLDA0ODw');
    });
});

describe('picking the time: what is typed, the limits, the quick choices', () => {
    const inZone = <R>(zone: string, run: () => R): R => {
        const was = process.env.TZ;
        process.env.TZ = zone;
        try {
            return run();
        } finally {
            if (was === undefined) delete process.env.TZ;
            else process.env.TZ = was;
        }
    };

    it('read by its pattern into numbers, as a time of the device\'s zone; what is not a date and time is none', () => {
        inZone('Asia/Ho_Chi_Minh', () => {
            expect(parseWhen('2026-12-24T20:00')).toBe(Date.UTC(2026, 11, 24, 13, 0) / 1000);
            expect(parseWhen(' 2026-12-24T20:00:00 ')).toBe(Date.UTC(2026, 11, 24, 13, 0) / 1000);
            expect(whenValue(Date.UTC(2026, 11, 24, 13, 0) / 1000)).toBe('2026-12-24T20:00');
        });
        inZone('UTC', () => expect(parseWhen('2027-01-01T00:00')).toBe(1_798_761_600));
        for (const bad of ['', 'tomorrow', '24/12/2026 20:00', '2026-12-24', '2026-12-24 20:00', '2026-13-01T10:00', '2026-02-30T10:00', '2026-12-24T24:00', '2026-12-24T10:60', '26-12-24T10:00', '1999-12-24T10:00', '2026-12-24T10:00Z', '2026-12-24T10:00+07:00']) {
            expect(parseWhen(bad), bad).toBeNull();
        }
    });

    it('a local time that does not exist (the clocks go forward over it) is asked for again, never moved', () => {
        inZone('Europe/Berlin', () => {
            // 28 March 2027: 02:00 becomes 03:00.
            expect(parseWhen('2027-03-28T02:30')).toBe('gap');
            expect(parseWhen('2027-03-28T02:00')).toBe('gap');
            expect(typeof parseWhen('2027-03-28T01:59')).toBe('number');
            expect(typeof parseWhen('2027-03-28T03:00')).toBe('number');
            expect(judgeWhen('2027-03-28T02:30', Date.UTC(2027, 2, 20) / 1000)).toEqual({ bad: 'gap' });
            // A time that comes twice (the clocks go back) is a time: the read-back names its zone.
            expect(typeof parseWhen('2026-10-25T02:30')).toBe('number');
        });
        inZone('America/New_York', () => expect(parseWhen('2027-03-14T02:30')).toBe('gap'));
        inZone('Asia/Ho_Chi_Minh', () => expect(typeof parseWhen('2027-03-28T02:30')).toBe('number'));
    });

    it('the limits are on what is typed, by the trusted clock: an hour and a half to 92 days ahead; the lock is fifty minutes earlier, on a whole minute', () => {
        const now = 1_796_000_017;
        const at = (ahead: number): string => whenValue(Math.ceil(now / 60) * 60 + ahead);
        expect(judgeWhen(at(AHEAD_MIN_SECONDS), now)).toEqual({ opensAt: Math.ceil(now / 60) * 60 + AHEAD_MIN_SECONDS - LAG_SECONDS });
        expect(judgeWhen(at(AHEAD_MIN_SECONDS - 60), now)).toEqual({ bad: 'early' });
        expect(judgeWhen(at(3600), now)).toEqual({ bad: 'early' });
        expect(judgeWhen(at(-86400), now)).toEqual({ bad: 'early' });
        expect(judgeWhen(at(AHEAD_MAX_SECONDS - 60), now)).toEqual({ opensAt: Math.ceil(now / 60) * 60 + AHEAD_MAX_SECONDS - 60 - LAG_SECONDS });
        expect(judgeWhen(at(AHEAD_MAX_SECONDS + 60), now)).toEqual({ bad: 'late' });
        expect(judgeWhen('', now)).toEqual({ bad: 'empty' });
        // No trusted time: nothing is a time, whatever was typed.
        expect(judgeWhen(at(7200), null)).toEqual({ bad: 'noclock' });
        const ok = judgeWhen(at(7200), now) as { opensAt: number };
        expect(ok.opensAt % 60).toBe(0);
        // Forty minutes at the least between now and the lock: time to fund before it.
        expect((judgeWhen(at(AHEAD_MIN_SECONDS), now) as { opensAt: number }).opensAt - now).toBeGreaterThanOrEqual(39 * 60);
    });

    it('the quick choices are worked out from the trusted clock and offered only when the limits allow them', () => {
        inZone('Asia/Ho_Chi_Minh', () => {
            const local = (y: number, m: number, d: number, hh: number, mi = 0): number => new Date(y, m - 1, d, hh, mi).getTime() / 1000;
            // 30 November, 10:02 in the morning: two hours (on the next five minutes), tonight, tomorrow morning, the turn of the year.
            let q = quickTimes(local(2026, 11, 30, 10, 2));
            expect(q.map(x => x.id)).toEqual(['2h', 'tonight', 'morning', 'newyear']);
            expect(q.map(x => whenValue(x.at))).toEqual(['2026-11-30T12:05', '2026-11-30T20:00', '2026-12-01T08:00', '2027-01-01T00:00']);
            // 19:00: tonight at 20:00 is too soon.
            q = quickTimes(local(2026, 11, 30, 19, 0));
            expect(q.map(x => x.id)).toEqual(['2h', 'morning', 'newyear']);
            // 1 September: the turn of the year is more than 92 days away.
            q = quickTimes(local(2026, 9, 1, 9, 0));
            expect(q.map(x => x.id)).toEqual(['2h', 'tonight', 'morning']);
            // 31 December, 23:00: midnight is an hour away, too soon; tomorrow morning is next year.
            q = quickTimes(local(2026, 12, 31, 23, 0));
            expect(q.map(x => whenValue(x.at))).toEqual(['2027-01-01T01:00', '2027-01-01T08:00']);
        });
    });
});

describe('the create step: open at a set time', () => {
    const $ = <E extends HTMLElement = HTMLElement>(sel: string): E => app!.root.querySelector(sel) as E;
    const submit = (): HTMLButtonElement => $('button[type="submit"]');
    const send = (): boolean => $('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    /** A "now" on a whole minute, so the figures below are whole. */
    const NOW0 = 1_796_000_040;
    async function openPanel(clock: number | null = NOW0): Promise<void> {
        setClockSource(async () => clock);
        app = boot(chainAt(NOW0));
        setClockSource(async () => clock);
        type($('#f-amount') as HTMLInputElement, '100');
        $('.opt-btn[data-opt="timed"]').click();
        await until(() => $('#f-when') !== null);
        await flush();
    }
    const pick = (value: string): void => {
        const f = $<HTMLInputElement>('#f-when');
        f.value = value;
        f.dispatchEvent(new Event('input', { bubbles: true }));
    };
    async function hold(): Promise<void> {
        const b = buttonByText(app!.root, t('create.confirm.hold'));
        b.click();
        b.click();
        await until(() => getMade() !== null || getBatch() !== null, 15000);
        await flush();
    }

    it('switched off: the option is not on the page at all, and the three others are as they were', () => {
        setTimedGiftsForTests(false);
        app = boot();
        expect(app.root.querySelector('.opt-btn[data-opt="timed"]')).toBeNull();
        expect(app.root.querySelector('.opt-panel[data-opt="timed"]')).toBeNull();
        expect(app.root.querySelectorAll('.opt-btn').length).toBe(3);
    });

    it('a fourth option of the same kind as the other three, on a row of its own; its panel has a cancel that puts the button back and forgets the time', async () => {
        await openPanel();
        const panel = $('.opt-panel[data-opt="timed"]');
        expect(panel.hidden).toBe(false);
        expect(panel.querySelector('.opt-title')!.textContent).toBe(t('create.timed.toggle'));
        expect($('.opt-btn[data-opt="timed"]').hidden).toBe(true);
        expect($('.opt-btn[data-opt="timed"]').classList.contains('opt-btn--row')).toBe(true);
        expect([...app!.root.querySelectorAll('.opt-btn')].map(b => (b as HTMLElement).dataset.opt)).toEqual(['people', 'token', 'riddle', 'timed']);
        // The warning is in view, not folded, and a safety sentence of every language.
        expect(shown(panel)).toContain(t('create.timed.warn'));
        expect(SAFETY_KEYS).toContain('create.timed.warn');
        expect(shown(panel)).toContain(t('create.timed.limits'));
        pick(whenValue(NOW0 + 7200));
        expect(submit().disabled).toBe(false);
        (panel.querySelector('.opt-cancel') as HTMLButtonElement).click();
        expect(panel.hidden).toBe(true);
        expect($('.opt-btn[data-opt="timed"]').hidden).toBe(false);
        // A plain gift again, made without a read-back.
        send();
        await until(() => getMade() !== null);
        expect(decodeFragment(getMade()!.link.slice(getMade()!.link.indexOf('#')))!.opensAt).toBeUndefined();
        expect(getMade()!.place.address.startsWith('ecash:q')).toBe(true);
    });

    it('the network fee said and paid for a timed gift is the timed one (its lock goes with every coin taken out)', async () => {
        await openPanel();
        const plain = takeFeeEstimate();
        const timed = takeFeeEstimate(false, true);
        expect(timed).toBeGreaterThan(plain);
        const feeBox = $<HTMLInputElement>('#f-fee');
        if (!feeBox.checked) feeBox.click();
        expect(shown(app!.root)).toContain(t('create.fee.toggle', { fee: formatXec(timed, 'en') }));
        expect(shown(app!.root)).toContain(t('create.fee.on', { total: formatXec(10_000n + timed, 'en'), amount: formatXec(10_000n, 'en'), fee: formatXec(timed, 'en') }));
        pick(whenValue(NOW0 + 7200));
        send();
        await hold();
        expect(getMade()!.sats).toBe(10_000n + timed);
        expect(getMade()!.feeCovered).toBe(timed);
    });

    it('the switch that shows the amount first is offered for a timed gift; the read-back says it; switched under it, the hold makes nothing; the choice is remembered for the next gift', async () => {
        await openPanel();
        const row = $('.check--show');
        const show = $<HTMLInputElement>('#f-show');
        expect(row.hidden).toBe(false);
        expect(show.checked).toBe(false);
        show.click();
        pick(whenValue(NOW0 + 7200));
        send();
        await flush();
        expect($('.confirm-step').textContent).toContain(t('create.show.read'));
        // Switched off under the read-back: the press makes nothing and the read-back goes.
        show.click();
        const b = buttonByText(app!.root, t('create.confirm.hold'));
        b.click();
        b.click();
        await flush(12);
        expect(getMade()).toBeNull();
        expect(app!.root.querySelector('.confirm-step')).toBeNull();
        show.click();
        send();
        await flush();
        expect($('.confirm-step').textContent).toContain(t('create.show.read'));
        await hold();
        const link = decodeFragment(getMade()!.link.slice(getMade()!.link.indexOf('#')))!;
        expect(link.showAmount).toBe(true);
        expect(link.opensAt).toBeDefined();
        // Only the one word is kept, and the next gift starts with it on.
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
        expect(localStorage.getItem('gift.show')).toBe('on');
        expect(draft.showAmount).toBe(true);
    });

    it('the timed option cancelled takes the switch away but not the giver\'s choice; offered again, it is as it was left', async () => {
        await openPanel();
        $<HTMLInputElement>('#f-show').click();
        expect(draft.showAmount).toBe(true);
        ($('.opt-panel[data-opt="timed"] .opt-cancel') as HTMLButtonElement).click();
        await flush();
        expect($('.check--show').hidden).toBe(true);
        expect(draft.showAmount).toBe(true);
        // Offered again by the time: on, as remembered (the read-back still says it before anything is made).
        $('.opt-btn[data-opt="timed"]').click();
        await until(() => $('#f-when') !== null);
        await flush();
        expect($('.check--show').hidden).toBe(false);
        expect($<HTMLInputElement>('#f-show').checked).toBe(true);
        // With a riddle on as well, the riddle cancelled leaves it to the time: it stays on.
        $('.opt-btn[data-opt="riddle"]').click();
        await flush();
        ($('.opt-panel[data-opt="riddle"] .opt-cancel') as HTMLButtonElement).click();
        await flush();
        expect(draft.showAmount).toBe(true);
        expect($<HTMLInputElement>('#f-show').checked).toBe(true);
    });

    it('with the choice remembered on, a gift that holds nothing back shows no switch', async () => {
        localStorage.setItem('gift.show', 'on');
        draft.showAmount = true;
        await openPanel();
        ($('.opt-panel[data-opt="timed"] .opt-cancel') as HTMLButtonElement).click();
        await flush();
        expect($('.check--show').hidden).toBe(true);
    });

    it('no trusted time, no timed gift: said plainly, the button stays shut, and a retry asks again', async () => {
        await openPanel(null);
        pick(whenValue(NOW0 + 7200));
        expect(shown($('.opt-panel[data-opt="timed"]'))).toContain(t('create.timed.err.noclock'));
        expect(submit().disabled).toBe(true);
        expect($('#f-why').textContent).toContain(t('create.timed.err.noclock'));
        expect(app!.root.querySelector('.timed-chips .chip')).toBeNull();
        send();
        await flush();
        expect(getMade()).toBeNull();
        expect(app!.root.querySelector('.confirm-step')).toBeNull();
        // The device clock alone is never enough; once the host answers, the panel works.
        setClockSource(async () => NOW0);
        buttonByText($('.opt-panel[data-opt="timed"]'), t('common.retry')).click();
        await until(() => !submit().disabled);
        expect(shown($('.opt-panel[data-opt="timed"]'))).not.toContain(t('create.timed.err.noclock'));
    });

    it('what is typed is held against the limits and read back: the time it opens around with its usual range, the certain line fifty minutes earlier, the block line', async () => {
        await openPanel();
        const panel = $('.opt-panel[data-opt="timed"]');
        // Nothing typed: nothing said, nothing made.
        expect(submit().disabled).toBe(true);
        expect($('#f-why').textContent).toContain(t('create.timed.need'));
        pick(whenValue(NOW0 + 3600));
        expect(shown(panel)).toContain(t('create.timed.err.early'));
        expect(submit().disabled).toBe(true);
        pick(whenValue(NOW0 + 93 * 86400));
        expect(shown(panel)).toContain(t('create.timed.err.late'));
        expect(submit().disabled).toBe(true);
        const x = NOW0 + 3 * 86400;
        pick(whenValue(x));
        expect(submit().disabled).toBe(false);
        expect(shown(panel)).not.toContain(t('create.timed.err.late'));
        expect(shown(panel)).toContain(aroundLine(x - LAG_SECONDS));
        expect(shown(panel)).toContain(fmtWhen(x));
        expect(shown(panel)).toContain(t('timed.certain.you', { time: fmtWhen(x - LAG_SECONDS) }));
        await until(() => shown(panel).includes('900,000'));
        // The tip plus the time it opens around at one block every ten minutes, from the newest block's time.
        const blocks = Math.round((x - NOW0) / 600);
        expect(shown(panel)).toContain(t('timed.blocks', { at: (900_000 + blocks).toLocaleString('en-GB'), now: '900,000', n: blocks.toLocaleString('en-GB') }));
    });

    it('a quick choice, tapped or pressed from a keyboard, fills the field; the focus goes to the same choice drawn anew, shown pressed, never to the field (no picker comes up)', async () => {
        await openPanel();
        for (const how of [new MouseEvent('click', { bubbles: true, detail: 1 }), new MouseEvent('click', { bubbles: true, detail: 0 })]) {
            const chip = $('.timed-chips .chip[data-quick="2h"]');
            chip.focus();
            chip.dispatchEvent(how);
            expect($<HTMLInputElement>('#f-when').value).not.toBe('');
            const again = $('.timed-chips .chip[data-quick="2h"]');
            expect(again).not.toBe(chip);
            expect(document.activeElement).toBe(again);
            expect(again.getAttribute('aria-pressed')).toBe('true');
            expect($('.timed-chips .chip[data-quick="newyear"]').getAttribute('aria-pressed')).toBe('false');
        }
    });

    it('a quick choice fills the field; the gift is always read back, with the two lines, and made with the lock time in its link and at the address of its lock', async () => {
        await openPanel();
        const chip = $('.timed-chips .chip[data-quick="2h"]');
        expect(chip.textContent).toBe(t('create.timed.q.2h'));
        chip.click();
        const x = Math.ceil((NOW0 + 7200) / 300) * 300;
        expect($<HTMLInputElement>('#f-when').value).toBe(whenValue(x));
        // Always read back: the switch is on and cannot be taken off.
        expect($<HTMLInputElement>('#f-confirm').checked).toBe(true);
        expect($<HTMLInputElement>('#f-confirm').disabled).toBe(true);
        expect(shown(app!.root)).toContain(t('create.timed.forced'));
        send();
        await flush();
        expect(getMade()).toBeNull();
        const step = $('.confirm-step');
        expect(step.querySelector('.confirm-timed')!.textContent).toBe(t('timed.certain.you', { time: fmtWhen(x - LAG_SECONDS) }));
        expect(step.textContent).toContain(aroundLine(x - LAG_SECONDS));
        await hold();
        const made = getMade()!;
        const link = decodeFragment(made.link.slice(made.link.indexOf('#')))!;
        expect(link.opensAt).toBe(x - LAG_SECONDS);
        expect(link.opensAt! % 60).toBe(0);
        expect(made.place.address.startsWith('ecash:p')).toBe(true);
        expect(made.place.address).toBe(lockedPlace(made.key, x - LAG_SECONDS).address);
        // The funding screen: the time lines, nobody before the lock time, fund ten minutes before it.
        await until(() => app!.root.querySelector('.screen-created') !== null);
        const note = $('.timed-note');
        expect(note.textContent).toContain(t('timed.certain.you', { time: fmtWhen(x - LAG_SECONDS) }));
        expect(note.textContent).toContain(aroundLine(x - LAG_SECONDS));
        expect(note.textContent).toContain(t('created.timed.fundby', { time: fmtWhen(x - LAG_SECONDS - 600) }));
        // Nothing new in storage, and nothing of the link.
        expect(Object.keys(localStorage).every(k => ALLOWED.includes(k))).toBe(true);
    });

    it('the time is changed under the read-back: nothing is made from what was not read back', async () => {
        await openPanel();
        pick(whenValue(NOW0 + 7200));
        send();
        await flush();
        const b = buttonByText(app!.root, t('create.confirm.hold'));
        pick(whenValue(NOW0 + 9000));
        b.click();
        b.click();
        await flush(12);
        expect(getMade()).toBeNull();
        expect(app!.root.querySelector('.confirm-step')).toBeNull();
    });

    it('with a riddle: two positions, "any time" first; the choice rides in the link as its own mark and changes no address', async () => {
        await openPanel();
        expect($('.timed-riddle').hidden).toBe(true);
        $('.opt-btn[data-opt="riddle"]').click();
        type($('#f-riddle-q') as HTMLInputElement, 'What says meow?');
        type($('#f-riddle-a') as HTMLInputElement, 'cat');
        type($('#f-riddle-a2') as HTMLInputElement, 'cat');
        expect($('.timed-riddle').hidden).toBe(false);
        expect($<HTMLInputElement>('#f-when-any').checked).toBe(true);
        expect($<HTMLInputElement>('#f-when-wait').checked).toBe(false);
        $<HTMLInputElement>('#f-when-wait').click();
        const x = NOW0 + 86400;
        pick(whenValue(x));
        send();
        await flush();
        expect($('.confirm-step').textContent).toContain(t('create.timed.riddle.wait'));
        await hold();
        const made = getMade()!;
        const link = decodeFragment(made.link.slice(made.link.indexOf('#')))!;
        expect(link.riddleWaits).toBe(true);
        expect(link.opensAt).toBe(x - LAG_SECONDS);
        // The spot the link names is the hash of the lock's address.
        expect([...link.spot!]).toEqual([...made.place.hash]);
        expect(made.place.address).toBe(lockedPlace(made.key, x - LAG_SECONDS).address);
    }, 40000);

    it('several people share one time: a link each, and one link for all, every gift at the address of its own lock', async () => {
        for (const one of [false, true]) {
            resetPage('en');
            setTimedGiftsForTests(true);
            await openPanel();
            $('.opt-btn[data-opt="people"]').click();
            await flush();
            if (one) $('.people-mode [data-mode="one"]').click();
            const x = NOW0 + 86400;
            pick(whenValue(x));
            send();
            await flush();
            expect($('.confirm-step').textContent).toContain(t('timed.certain.you', { time: fmtWhen(x - LAG_SECONDS) }));
            await hold();
            const batch = getBatch()!;
            expect(batch.gifts.length).toBeGreaterThanOrEqual(2);
            for (const g of batch.gifts) {
                expect(g.place.opensAt).toBe(x - LAG_SECONDS);
                expect(g.place.address).toBe(lockedPlace(g.key, x - LAG_SECONDS).address);
                if (!one) expect(decodeFragment(g.link!.slice(g.link!.indexOf('#')))!.opensAt).toBe(x - LAG_SECONDS);
            }
            if (one) {
                const link = decodeFragment(batch.link!.slice(batch.link!.indexOf('#')))!;
                expect(link.many).toBe(true);
                expect(link.opensAt).toBe(x - LAG_SECONDS);
            }
            await until(() => app!.root.querySelector('.screen-batch') !== null);
            expect($('.timed-note').textContent).toContain(t('created.timed.fundby', { time: fmtWhen(x - LAG_SECONDS - 600) }));
            app!.stop();
            app = null;
        }
    }, 40000);

    it('a token gift with a time: the token step says the token waits too', async () => {
        await openPanel();
        $('.opt-btn[data-opt="token"]').click();
        pick(whenValue(NOW0 + 86400));
        send();
        await flush();
        await hold();
        await until(() => app!.root.querySelector('.screen-created') !== null);
        expect(app!.root.textContent).toContain(t('created.timed.token'));
    });
});

describe('funding a timed gift: the time is held against the trusted clock again at the press', () => {
    const opened: string[] = [];
    const ctx = (chain: DemoChain = createDemoChain()): Ctx => ({ chain, guard: async () => ({ refused: 'busy' }), nav: { toHome() {}, toCreate() {}, toCreated() {} } });
    const timedLink = encodeLink({ version: 1, secret: SECRET, wrapper: 'snowbox', opensAt: T }, ORIGIN);
    function mount(): HTMLElement {
        opened.length = 0;
        vi.spyOn(window, 'open').mockImplementation(((url: string) => {
            opened.push(url);
            return null;
        }) as typeof window.open);
        setMade({ secret: SECRET, key, place: timed, link: timedLink, sats: 8_888n, wrapper: 'snowbox', saved: true });
        const root = document.createElement('div');
        document.body.append(root);
        stop = mountCreated(root, ctx());
        return root;
    }
    const fund = (root: HTMLElement): HTMLButtonElement => [...root.querySelectorAll('button')].find(b => b.textContent === t('created.fund.web')) as HTMLButtonElement;

    it('more than ten minutes to the lock time: funded; the margin runs out while the screen stands: the same press sends nothing', async () => {
        setClockSource(async () => T - 11 * 60);
        const root = mount();
        // Until the clock has answered, nothing can be pressed.
        expect(fund(root).disabled).toBe(true);
        await flush();
        expect(fund(root).disabled).toBe(false);
        expect((root.querySelector('.timed-warn') as HTMLElement).hidden).toBe(true);
        fund(root).click();
        expect(opened.length).toBe(1);
        expect(opened[0]).toContain('ecash:pzzd86xy5rks5vfqz2p9ehum5fu7gam48cff9dea0s');
        // Two minutes later, by the page's own steady time: under ten minutes to the lock.
        const real = performance.now.bind(performance);
        vi.spyOn(performance, 'now').mockImplementation(() => real() + 2 * 60 * 1000);
        fund(root).click();
        expect(opened.length).toBe(1);
    });

    it('under ten minutes to the lock time, or past it: not funded as a timed gift; the screen says to pick again and offers no request', async () => {
        for (const now of [T - 9 * 60, T + 60, T + 86400]) {
            setClockSource(async () => now);
            const root = mount();
            await flush();
            expect(fund(root).disabled, String(now)).toBe(true);
            fund(root).click();
            expect(opened).toEqual([]);
            const warn = root.querySelector('.timed-warn') as HTMLElement;
            expect(warn.hidden).toBe(false);
            expect(shown(warn)).toContain(t('created.timed.late'));
            // Every way to pay is shut, the QR too.
            const qr = [...root.querySelectorAll('button')].find(b => b.textContent === t('created.fund.qr')) as HTMLButtonElement;
            expect(qr.disabled).toBe(true);
            expect(root.querySelector('.qr-panel')).toBeNull();
            stop?.();
            stop = null;
            root.remove();
        }
    });

    it('no trusted time: nothing is funded, said plainly, and a retry asks again', async () => {
        setClockSource(async () => null);
        const root = mount();
        await flush();
        expect(fund(root).disabled).toBe(true);
        expect(shown(root.querySelector('.timed-warn') as HTMLElement)).toContain(t('created.timed.noclock'));
        setClockSource(async () => T - 3600);
        buttonByText(root.querySelector('.timed-warn') as HTMLElement, t('common.retry')).click();
        await flush();
        expect(fund(root).disabled).toBe(false);
        expect((root.querySelector('.timed-warn') as HTMLElement).hidden).toBe(true);
    });

    it('a gift with no time is funded as ever: no clock is asked, nothing is held back', () => {
        let asked = 0;
        setClockSource(async () => {
            asked++;
            return null;
        });
        const plain = plainPlace(key);
        setMade({ secret: SECRET, key, place: plain, link: encodeLink({ version: 1, secret: SECRET, wrapper: 'snowbox' }, ORIGIN), sats: 8_888n, wrapper: 'snowbox', saved: true });
        const root = document.createElement('div');
        document.body.append(root);
        stop = mountCreated(root, ctx());
        expect(fund(root).disabled).toBe(false);
        expect(root.querySelector('.timed-note, .timed-warn')).toBeNull();
        expect(asked).toBe(0);
    });

    it('several timed gifts: one clock for the whole request', async () => {
        const secret = new Uint8Array(16).fill(5);
        const gifts = [0, 1, 2].map(i => ({ name: '', key: deriveKey(secret, i), place: lockedPlace(deriveKey(secret, i), T), sats: 2_000n }));
        const link = encodeLink({ version: 1, secret, wrapper: 'snowbox', many: true, opensAt: T }, ORIGIN);
        for (const [now, ok] of [[T - 3600, true], [T - 300, false]] as const) {
            opened.length = 0;
            vi.spyOn(window, 'open').mockImplementation(((url: string) => {
                opened.push(url);
                return null;
            }) as typeof window.open);
            setClockSource(async () => now);
            setBatch({ kind: 'open', gifts, link, wrapper: 'snowbox', at: 1, saved: true, opened: false });
            const root = document.createElement('div');
            document.body.append(root);
            stop = mountCreated(root, ctx());
            expect(root.querySelector('.screen-batch')).not.toBeNull();
            await flush();
            expect(fund(root).disabled).toBe(!ok);
            fund(root).click();
            expect(opened.length).toBe(ok ? 1 : 0);
            if (ok) for (const g of gifts) expect(opened[0]).toContain(g.place.address.slice('ecash:'.length));
            expect((root.querySelector('.timed-warn') as HTMLElement).hidden).toBe(ok);
            stop?.();
            stop = null;
            root.remove();
        }
    });

    it('the same gate holds the token controls, the address copy and the warning while a token is still due', async () => {
        // The gate looks again twice a minute: the test turns that beat by hand.
        const beats: (() => void)[] = [];
        const realInterval = globalThis.setInterval;
        vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
            if (ms === 30_000) {
                beats.push(fn);
                return 0 as unknown as ReturnType<typeof setInterval>;
            }
            return realInterval(fn, ms, ...(rest as []));
        }) as typeof setInterval);
        for (const withToken of [true, false]) {
            setClockSource(async () => T - 11 * 60);
            opened.length = 0;
            vi.spyOn(window, 'open').mockImplementation(((url: string) => {
                opened.push(url);
                return null;
            }) as typeof window.open);
            setMade({ secret: SECRET, key, place: timed, link: timedLink, sats: 8_888n, wrapper: 'snowbox', saved: true, ...(withToken ? { withToken: true } : {}) });
            const chain = createDemoChain({ delayMs: 2 });
            chain.fund(timed.address, 8_888n);
            const root = document.createElement('div');
            document.body.append(root);
            stop = mountCreated(root, ctx(chain));
            const byText = (key: Parameters<typeof t>[0]): HTMLButtonElement => [...root.querySelectorAll('button')].find(b => b.textContent === t(key)) as HTMLButtonElement;
            await until(() => root.textContent!.includes(t('created.status.funded')));
            await flush(8);
            const held = [byText('created.tok.open'), byText('created.tok.copy'), byText('created.tok.qr'), root.querySelector('.ref-copy') as HTMLButtonElement];
            expect(held.every(b => b !== undefined && b !== null && !b.disabled), String(withToken)).toBe(true);
            expect((root.querySelector('.timed-warn') as HTMLElement).hidden).toBe(true);
            // Two minutes on: under ten minutes to the lock.
            const real = performance.now.bind(performance);
            const skew = vi.spyOn(performance, 'now').mockImplementation(() => real() + 2 * 60 * 1000);
            beats.forEach(fn => fn());
            expect(held.every(b => b.disabled), String(withToken)).toBe(true);
            held[0]!.click();
            held[2]!.click();
            expect(opened).toEqual([]);
            expect(root.querySelector('.qr-panel')).toBeNull();
            // The warning stays while the token the giver promised has not come; with nothing more due it is not shown.
            expect((root.querySelector('.timed-warn') as HTMLElement).hidden).toBe(!withToken);
            if (withToken) expect(shown(root.querySelector('.timed-warn') as HTMLElement)).toContain(t('created.timed.late'));
            skew.mockRestore();
            stop?.();
            stop = null;
            root.remove();
            beats.length = 0;
        }
    });

    it('several timed gifts: the QR put away by the gate is closed as its button would close it, and the token request is held too', async () => {
        const beats: (() => void)[] = [];
        const realInterval = globalThis.setInterval;
        vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
            if (ms === 30_000) {
                beats.push(fn);
                return 0 as unknown as ReturnType<typeof setInterval>;
            }
            return realInterval(fn, ms, ...(rest as []));
        }) as typeof setInterval);
        const secret = new Uint8Array(16).fill(5);
        const gifts = [0, 1].map(i => ({ name: '', key: deriveKey(secret, i), place: lockedPlace(deriveKey(secret, i), T), sats: 2_000n }));
        const link = encodeLink({ version: 1, secret, wrapper: 'snowbox', many: true, opensAt: T }, ORIGIN);
        setClockSource(async () => T - 11 * 60);
        setBatch({ kind: 'open', gifts, link, wrapper: 'snowbox', at: 1, saved: true, opened: false });
        const root = document.createElement('div');
        document.body.append(root);
        stop = mountCreated(root, ctx());
        await flush();
        const qr = [...root.querySelectorAll('button')].find(b => b.textContent === t('created.fund.qr')) as HTMLButtonElement;
        qr.click();
        expect(qr.getAttribute('aria-expanded')).toBe('true');
        expect(root.querySelector('.qr-panel')).not.toBeNull();
        const real = performance.now.bind(performance);
        vi.spyOn(performance, 'now').mockImplementation(() => real() + 2 * 60 * 1000);
        beats.forEach(fn => fn());
        expect(root.querySelector('.qr-panel')).toBeNull();
        expect(qr.getAttribute('aria-expanded')).toBe('false');
        expect(qr.disabled).toBe(true);
        // The clock is right again (a retry): one press shows the QR, not two.
        vi.spyOn(performance, 'now').mockImplementation(() => real());
        beats.forEach(fn => fn());
        expect(qr.disabled).toBe(false);
        qr.click();
        expect(root.querySelector('.qr-panel')).not.toBeNull();
        expect(qr.getAttribute('aria-expanded')).toBe('true');
        // The token request of the batch stays shut while the gate is shut.
        const tok = [...root.querySelectorAll('button')].find(b => b.textContent === t('batch.tok.open', { n: 2 })) as HTMLButtonElement;
        expect(tok.disabled).toBe(true);
    });

    it('the recovery file: one quiet fold on the funding step with a download, for every kind of gift; never a warning, never a link on the page', () => {
        setClockSource(async () => T - 3600);
        const root = mount();
        const box = root.querySelector('.recover-box') as HTMLElement;
        expect(box.querySelector('details')).not.toBeNull();
        expect(box.querySelector('summary')!.textContent).toBe(t('recover.sum'));
        expect(box.querySelector('.warning')).toBeNull();
        expect(root.querySelector('a')).toBeNull();
        const clicked: string[] = [];
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
            clicked.push(`${this.getAttribute('href')}|${this.download}`);
        });
        buttonByText(box, t('recover.get')).click();
        expect(clicked).toEqual(['/egift-recover.html|egift-recover.html']);
        expect(document.querySelector('a')).toBeNull();
        expect(box.textContent).toContain(t('recover.done'));
    });
});

describe('a timed link with the mark that shows its amount first: the QR, and the way to the plain address', () => {
    const plain = plainPlace(key);
    const MARKED = '#1.64.AAECAwQFBgcICQoLDA0ODw.snowbox.AQRrNuyAAwA';
    async function reveal(a: Booted): Promise<void> {
        (a.root.querySelector('.tap') as HTMLButtonElement).click();
        await flush();
        [...a.root.querySelectorAll('button')].find(x => x.textContent === t('common.skip'))?.click();
        await flush(12);
    }
    const qrOf = (frag: string): string => qrPanel({ text: location.origin + '/snowbox/' + frag }).querySelector('svg')!.outerHTML;

    it('opened at its time, the QR of "this link" is the link as it was opened, mark and all', async () => {
        const chain = chainAt(T + 86400);
        chain.fund(timed.address, 8_888n);
        const a = openAt(MARKED, chain);
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        buttonByText(main(a), t('pkg.qr')).click();
        await flush();
        expect(main(a).querySelector('.qr-panel svg')!.outerHTML).toBe(qrOf(MARKED));
        expect(qrOf(MARKED)).not.toBe(qrOf(TIMED_FRAG));
    });

    it('found at the plain address of its key, the gift is a plain link\'s: the mark goes with the time, and its QR is the plain link', async () => {
        const chain = chainAt(T + 86400);
        chain.fund(plain.address, 8_888n);
        const a = openAt(MARKED, chain);
        await until(() => shown(main(a)).includes(t('pkg.timed.plain')));
        buttonByText(main(a), t('pkg.open')).click();
        await until(() => main(a).querySelector('.tap') !== null);
        await reveal(a);
        expect(shown(main(a))).toContain('qqw8…ym4e');
        // A plain link cannot carry the mark (nothing is held back): kept, it could not be written again at all.
        buttonByText(main(a), t('pkg.qr')).click();
        await flush();
        expect(main(a).querySelector('.qr-panel svg')!.outerHTML).toBe(qrOf('#1.0.AAECAwQFBgcICQoLDA0ODw.snowbox'));
    });
});

describe('a timed gift under a watch that beats', () => {
    const plain = plainPlace(key);
    /** The page's watches, told by hand: a beat, or news. As the real one, it also says that it beats. */
    function beating(chain: DemoChain): (beat: boolean) => void {
        const told: ((beat?: boolean) => void)[] = [];
        const real = chain.watch.bind(chain);
        (chain as { watchBeats?: boolean }).watchBeats = true;
        chain.watch = (at, fn) => (told.push(fn), real(at, fn));
        return beat => told.forEach(fn => fn(beat));
    }
    const state = (a: Booted): HTMLElement => main(a).querySelector('.timed-state') as HTMLElement;

    it('money found at the plain address stays offered through every later look, and the live region is not written again', async () => {
        const chain = chainAt(NOW);
        chain.fund(plain.address, 8_888n);
        const tell = beating(chain);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.timed.plain')));
        let changes = 0;
        const seen = new MutationObserver(() => void changes++);
        seen.observe(state(a), { subtree: true, childList: true, characterData: true });
        for (const beat of [true, false, false, true]) {
            tell(beat);
            await flush(12);
        }
        await new Promise(r => setTimeout(r, 60));
        seen.disconnect();
        expect(shown(main(a))).toContain(t('pkg.timed.plain'));
        expect(shown(main(a))).not.toContain(t('pkg.empty.next'));
        expect(changes).toBe(0);
    });

    it('a look of the plain address overtaken by a later look is made again, and the offer shows', async () => {
        const chain = chainAt(NOW);
        chain.fund(plain.address, 8_888n);
        const tell = beating(chain);
        const read = chain.read.bind(chain);
        let slowed = false;
        chain.read = async (address: string) => {
            if (address === plain.address && !slowed) {
                slowed = true;
                // News arrives while the first plain read is on its way: a newer look overtakes it.
                tell(false);
                await new Promise(r => setTimeout(r, 80));
            }
            return read(address);
        };
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.timed.plain')));
        expect(slowed).toBe(true);
    });

    it('a shared timed link with 3 of its 9 places funded is settled: beats 1 to 3 read none of the nine', async () => {
        const chain = chainAt(NOW);
        for (let i = 0; i < 3; i++) chain.fund(lockedPlace(deriveKey(SECRET, i), T).address, 5_000n);
        const tell = beating(chain);
        const a = openAt(fragOf({ version: 1, secret: SECRET, wrapper: 'snowbox', many: true, opensAt: T }), chain);
        await until(() => main(a).querySelector('.sbar .sbar-words')?.textContent === t('pkg.many.left.short', { k: 3, n: 3 }));
        await flush(12);
        const reads = vi.spyOn(chain, 'read');
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(12);
        }
        expect(reads).not.toHaveBeenCalled();
    });

    // Ten minutes before the lock time (inside the last fifteen), and after it with the gate still shut: today's pace.
    for (const [when, tip] of [['ten minutes before the time', T - 600], ['the time has come, the chain not open yet', T + 600]] as const) {
        it(`settled (the gift is there), ${when}: beats 1 to 3 read nothing and the 4th reads, in case the socket died; news reads at once`, async () => {
            const chain = chainAt(tip);
            chain.fund(timed.address, 8_888n);
            const tell = beating(chain);
            const a = openAt(TIMED_FRAG, chain);
            await until(() => main(a).querySelector('.sbar .sbar-words')?.textContent === t('pkg.check.there'));
            await flush(12);
            expect(shown(main(a))).toContain(t(tip > T ? 'pkg.timed.title.wait' : 'pkg.timed.title'));
            const reads = vi.spyOn(chain, 'read');
            for (let i = 0; i < 3; i++) {
                tell(true);
                await flush(12);
            }
            expect(reads).not.toHaveBeenCalled();
            tell(true);
            await until(() => reads.mock.calls.length > 0);
            const after = reads.mock.calls.length;
            tell(false);
            await until(() => reads.mock.calls.length > after);
        });
    }

    /** How many times `at` was read (one per full look). */
    const readsOf = (spy: { mock: { calls: unknown[][] } }, at: string): number => spy.mock.calls.filter(c => c[0] === at).length;
    /** Thirty minutes of the watch's 25-second beat. */
    const halfHour = async (tell: (beat: boolean) => void): Promise<void> => {
        for (let i = 0; i < 72; i++) {
            tell(true);
            await flush(4);
        }
        await flush(12);
    };

    it('days before the time, a shared link of 45 gifts: thirty minutes of beats read the 45 three times (every ten minutes), not eighteen; news reads at once', async () => {
        const chain = chainAt(NOW);
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', many: true, count: 45, opensAt: T };
        const first = lockedPlace(deriveKey(SECRET, 0), T).address;
        for (let i = 0; i < 45; i++) chain.fund(lockedPlace(deriveKey(SECRET, i), T).address, 5_000n);
        const tell = beating(chain);
        const a = openAt(fragOf(link), chain);
        await until(() => main(a).querySelector('.sbar .sbar-words')?.textContent === t('pkg.many.left.short', { k: 45, n: 45 }));
        await flush(12);
        const reads = vi.spyOn(chain, 'read');
        await halfHour(tell);
        expect(readsOf(reads, first)).toBe(3);
        expect(reads.mock.calls.length).toBe(3 * 45);
        tell(false);
        await until(() => readsOf(reads, first) === 4);
    }, 30000);

    it('days before the time, a place that could not be read is asked again on every beat, until it is read', async () => {
        const chain = chainAt(NOW);
        chain.fund(timed.address, 8_888n);
        const read = chain.read.bind(chain);
        let down = true;
        chain.read = async (address: string) => {
            if (down && address === timed.address) throw new Error('offline');
            return read(address);
        };
        const tell = beating(chain);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.timed.safety')));
        await new Promise(r => setTimeout(r, 60));
        const reads = vi.spyOn(chain, 'read');
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(12);
        }
        // Each beat a look, and each look asks twice (a second try).
        expect(readsOf(reads, timed.address)).toBe(6);
        down = false;
        tell(true);
        await until(() => main(a).querySelector('.sbar .sbar-words')?.textContent === t('pkg.check.there'));
        await flush(12);
        reads.mockClear();
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(12);
        }
        expect(reads).not.toHaveBeenCalled();
    });

    it('days before the time, the single gift: beats 1 to 23 read nothing, the 24th (ten minutes) reads', async () => {
        const chain = chainAt(NOW);
        chain.fund(timed.address, 8_888n);
        const tell = beating(chain);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => main(a).querySelector('.sbar .sbar-words')?.textContent === t('pkg.check.there'));
        await flush(12);
        const reads = vi.spyOn(chain, 'read');
        for (let i = 0; i < 23; i++) {
            tell(true);
            await flush(4);
        }
        await flush(12);
        expect(reads).not.toHaveBeenCalled();
        tell(true);
        await until(() => readsOf(reads, timed.address) === 1);
    });

    /** Beats 1 to 3 read nothing at `at`, the 4th reads it. */
    const fourth = async (tell: (beat: boolean) => void, chain: DemoChain, at: string): Promise<void> => {
        const reads = vi.spyOn(chain, 'read');
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(12);
        }
        expect(readsOf(reads, at)).toBe(0);
        tell(true);
        await until(() => readsOf(reads, at) === 1);
        reads.mockRestore();
    };
    /** The gift is there, by the status bar: the first look is over. */
    const there = (a: Booted): Promise<void> => until(() => main(a).querySelector('.sbar .sbar-words')?.textContent === t('pkg.check.there'));

    it('days before the time, a gift not there yet: every 4th beat reads (~100 s), so a funding a dead socket missed shows soon', async () => {
        const chain = chainAt(NOW);
        const tell = beating(chain);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        await new Promise(r => setTimeout(r, 60));
        await fourth(tell, chain, timed.address);
    });

    it('days before the time, the safety net that could not be asked is asked again on every beat', async () => {
        const chain = chainAt(NOW);
        const read = chain.read.bind(chain);
        chain.read = async (address: string) => {
            if (address === plain.address) throw new Error('offline');
            return read(address);
        };
        const tell = beating(chain);
        const a = openAt(TIMED_FRAG, chain);
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        await new Promise(r => setTimeout(r, 60));
        const reads = vi.spyOn(chain, 'read');
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(12);
        }
        expect(readsOf(reads, timed.address)).toBe(3);
    });

    /** A shared link of nine, none at its lock; the plain address of key 1 fails until `up`, the others answer empty. */
    async function netPartly(): Promise<{ chain: DemoChain; tell: (beat: boolean) => void; a: Booted; plains: string[]; up: () => void }> {
        const chain = chainAt(NOW);
        const plains = Array.from({ length: 9 }, (_, i) => plainPlace(deriveKey(SECRET, i)).address);
        const read = chain.read.bind(chain);
        let down = true;
        chain.read = async (address: string) => {
            if (down && address === plains[1]) throw new Error('offline');
            return read(address);
        };
        const tell = beating(chain);
        const a = openAt(fragOf({ version: 1, secret: SECRET, wrapper: 'snowbox', many: true, opensAt: T }), chain);
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        await new Promise(r => setTimeout(r, 60));
        return { chain, tell, a, plains, up: () => void (down = false) };
    }

    it('days before the time, the safety net partly answered: only the key not answered is asked again, on every beat, until it answers; then it stops', async () => {
        const { chain, tell, plains, up } = await netPartly();
        const reads = vi.spyOn(chain, 'read');
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(12);
        }
        // Each beat a look (the fast pace), and each look asks key 1 twice (a second try); the others never again.
        expect(readsOf(reads, plains[1]!)).toBe(6);
        expect(plains.filter((_, i) => i !== 1).map(p => readsOf(reads, p))).toEqual(Array(8).fill(0));
        up();
        tell(true);
        await until(() => readsOf(reads, plains[1]!) === 7);
        await flush(12);
        reads.mockClear();
        // Every key answered: the safety net asks no more, and the pace is the slow one again (beats 1 to 3 read nothing).
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(12);
        }
        expect(reads).not.toHaveBeenCalled();
    });

    it('days before the time, a plain address that never answers keeps the fast pace for twenty misses, then the usual one (and is still asked)', async () => {
        const { chain, tell, plains } = await netPartly();
        const reads = vi.spyOn(chain, 'read');
        // Twenty looks that missed it (the first one and 19 beats) each keep the next beat fast: 20 beats read at once.
        for (let i = 0; i < 20; i++) {
            tell(true);
            await flush(12);
        }
        expect(readsOf(reads, plains[1]!)).toBe(40);
        reads.mockClear();
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(12);
        }
        expect(reads).not.toHaveBeenCalled();
        tell(true);
        await until(() => readsOf(reads, plains[1]!) === 2);
    });

    it('days before the time, the key whose plain address had not answered turns out funded: the offer shows', async () => {
        const { chain, tell, a, plains, up } = await netPartly();
        expect(shown(main(a))).not.toContain(t('pkg.timed.plain'));
        chain.fund(plains[1]!, 8_888n);
        up();
        tell(true);
        await until(() => shown(main(a)).includes(t('pkg.timed.plain')));
    });

    it('a trusted clock days behind the newest block, ten minutes before the time by that block: today\'s pace', async () => {
        const chain = chainAt(T - 600);
        setClockSource(async () => NOW);
        chain.fund(timed.address, 8_888n);
        const tell = beating(chain);
        const a = openAt(TIMED_FRAG, chain);
        await there(a);
        // The countdown is drawn from the trusted clock: it is read.
        await until(() => (main(a).querySelector('.timed-count')!.textContent ?? '').includes(fmtLeft(X - NOW).split(' ')[0]!));
        await flush(12);
        await fourth(tell, chain, timed.address);
    });

    it('the gate by a block stamped past the time while the newest one is stamped twenty minutes before it, and a trusted clock behind: today\'s pace', async () => {
        const chain = chainAt(T - 1200);
        const times = clockAt(T - 1200);
        times[8] = T + 600;
        chain.setClock(times, 900_000);
        setClockSource(async () => T - 3600);
        chain.fund(timed.address, 8_888n);
        const tell = beating(chain);
        const a = openAt(TIMED_FRAG, chain);
        await there(a);
        await until(() => shown(main(a)).includes(t('pkg.timed.title.wait')));
        await new Promise(r => setTimeout(r, 60));
        await fourth(tell, chain, timed.address);
    });

    it('fifteen minutes before the time is crossed by the clock alone, no news, no block: today\'s pace comes back', async () => {
        const real = Date.now.bind(Date);
        const t0 = real();
        let at = NOW * 1000;
        vi.spyOn(Date, 'now').mockImplementation(() => at + (real() - t0));
        const chain = chainAt(NOW);
        setClockSource(async () => Math.floor(Date.now() / 1000));
        chain.fund(timed.address, 8_888n);
        const tell = beating(chain);
        const a = openAt(TIMED_FRAG, chain);
        await there(a);
        await new Promise(r => setTimeout(r, 60));
        const reads = vi.spyOn(chain, 'read');
        for (let i = 0; i < 4; i++) {
            tell(true);
            await flush(12);
        }
        expect(reads).not.toHaveBeenCalled();
        reads.mockRestore();
        at = (T - 600) * 1000;
        await fourth(tell, chain, timed.address);
    });

    it('days before the time, the question of a single riddle link whose gift is not there yet: every 4th beat reads', async () => {
        const base: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', opensAt: T };
        const at = lockedPlace(await unlockKey(base, 'cat'), T);
        const chain = chainAt(NOW);
        const tell = beating(chain);
        const a = openAt(fragOf({ ...base, spot: at.hash }), chain);
        await until(() => shown(main(a)).includes(t('pkg.empty')));
        await new Promise(r => setTimeout(r, 60));
        await fourth(tell, chain, at.address);
    });

    it('days before the time, the question of a shared riddle link: a place that could not be read is asked again on every beat', async () => {
        const chain = chainAt(NOW);
        const root = await riddleRoot(SECRET, 'cat');
        const places = [0, 1].map(i => lockedPlace(deriveKey(root, i), T));
        for (const p of places) chain.fund(p.address, 3_000n);
        const read = chain.read.bind(chain);
        chain.read = async (address: string) => {
            if (address === places[0]!.address) throw new Error('offline');
            return read(address);
        };
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', many: true, spots: places.map(p => p.hash), opensAt: T };
        const tell = beating(chain);
        const a = openAt(fragOf(link), chain);
        await until(() => shown(main(a)).includes(t('pkg.timed.title')));
        await new Promise(r => setTimeout(r, 80));
        const reads = vi.spyOn(chain, 'read');
        for (let i = 0; i < 3; i++) {
            tell(true);
            await flush(12);
        }
        expect(readsOf(reads, places[1]!.address)).toBe(3);
    });

    it('days before the time, the question of a shared riddle link: thirty minutes of beats count the gifts three times', async () => {
        const chain = chainAt(NOW);
        const root = await riddleRoot(SECRET, 'cat');
        const places = [0, 1].map(i => lockedPlace(deriveKey(root, i), T));
        for (const p of places) chain.fund(p.address, 3_000n);
        const link: PackageLink = { version: 1, secret: SECRET, wrapper: 'snowbox', riddle: 'What says meow?', many: true, spots: places.map(p => p.hash), opensAt: T };
        const tell = beating(chain);
        const a = openAt(fragOf(link), chain);
        await until(() => main(a).querySelector('.sbar[data-state="known"]') !== null);
        await flush(12);
        const reads = vi.spyOn(chain, 'read');
        await halfHour(tell);
        expect(readsOf(reads, places[0]!.address)).toBe(3);
    }, 30000);
});
