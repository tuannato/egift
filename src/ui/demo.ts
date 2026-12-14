/**
 * Development-only helpers for `?demo`. Every use in the app is guarded by
 * `import.meta.env.DEV`, so none of this reaches a production build.
 */
import { DEFAULT_WRAPPER, FIRST_WRAPPER, FLOOR_SATS, GIFTS_MAX, REQUEST_MAX, deriveKey, encodeLink, lockedPlace, parseXec, plainPlace, riddleRoot, stampOpReturnRaw } from '../core';
import type { DemoChain, PackageKey, Place } from '../core';
import { LAG_SECONDS, setClockSource } from './timed';
import { whenValue } from './timedPanel';
import { clearMade, setMade } from './session';
import { chooseWrapper } from './screens/create';
import { draft } from './draft';
import { setOfferForDev } from '../wrappers/meta';

/** Read the demo query. Returns what the router should show first. */
export function prepareDemo(chain: DemoChain, params: URLSearchParams): 'created' | 'package' | 'create' | 'home' {
    const DEMO_SECRET = new Uint8Array(16).fill(0x2a);
    // `&freshtx=1`: every pretend payment of this page gets a txid of its own. The dev guard remembers the
    // payments a link named for as long as the dev server runs, and a new page counts its pretend txids from zero, so a
    // second guarded link made on the same server would name the first one's payments and be refused.
    if (params.get('freshtx') === '1') {
        const fund = chain.fund.bind(chain);
        chain.fund = (address, sats, o = {}) => fund(address, sats, o.txid !== undefined ? o : { ...o, txid: [...crypto.getRandomValues(new Uint8Array(32))].map(b => b.toString(16).padStart(2, '0')).join('') });
    }
    const lang = params.get('lang') === 'vi' ? 'vi' : 'en';
    const wrapper = params.get('wrapper') ?? DEFAULT_WRAPPER;
    const sats = parseXec(params.get('amount') ?? '88.88') ?? 8888n;
    // `&recipe=1cdft`: the look the giver chose, as it rides in the link (`core/recipe.ts`). Anything a link could carry is passed on.
    const asked = params.get('recipe') ?? '';
    const recipe = /^[A-Za-z0-9_-]{1,64}$/.test(asked) ? asked : undefined;
    // `&price=5`: put a price (in XEC) on the wrapper, paid to a made-up maker. `&stamped=1`: the demo funding pays it.
    const maker = plainPlace(deriveKey(new Uint8Array(16).fill(0x33)));
    const price = parseXec(params.get('price') ?? '');
    const LICENCE = 'ab'.repeat(32);
    const OWNER = '76a914' + '22'.repeat(20) + '88ac';
    const offer = price !== null && price >= 546n ? { sats: price, payTo: maker.address, ...(params.get('licence') === '1' ? { licence: { tokenId: LICENCE, buyAt: 'https://cashtab.com/' } } : {}) } : null;
    if (offer && params.get('owned') === '1') chain.grant(LICENCE, OWNER);
    if (offer) setOfferForDev(wrapper, offer);
    // `&opens=<minutes>`: a timed gift, meant to open that many minutes from now (the lock time is fifty minutes
    // earlier; a negative number is a time already past). `&blocks=<0..6>`: how many of the chain's newest blocks
    // are stamped later than the lock time (six and the gift is open); without it the demo chain's clock is the
    // device's. `&waits=1`: a riddle that is asked only once the time has come. The page's trusted clock is the
    // demo chain's newest block: no request leaves a demo page.
    const asked0 = params.get('opens');
    const opensAt = asked0 !== null && asked0 !== '' && Number.isFinite(Number(asked0)) ? Math.floor((Date.now() / 1000 + Number(asked0) * 60 - LAG_SECONDS) / 60) * 60 : undefined;
    setClockSource(async () => (await chain.chainTime()).time);
    const later = Number(params.get('blocks') ?? NaN);
    if (opensAt !== undefined && Number.isInteger(later) && later >= 0 && later <= 11)
        chain.setClock(Array.from({ length: 11 }, (_, i) => (i < 11 - later ? opensAt - 300 - (10 - later - i) * 600 : opensAt + 60 + (i - (11 - later)) * 600)), 978_228);
    const timedBody = { opensAt, ...(opensAt !== undefined && params.get('riddle') === '1' && params.get('waits') === '1' ? { riddleWaits: true as const } : {}) };
    // `&show=1`: the giver's opt-in to show the amount before opening (only where the link has something to hold back).
    const shownIf = (holds: boolean): { showAmount?: true } => (params.get('show') === '1' && holds ? { showAmount: true as const } : {});
    // `&tokenonly=1`: the package holds the least XEC and the giver's token (with `&token=alp|nft`).
    const xecSats = params.get('tokenonly') === '1' ? FLOOR_SATS : sats;
    /** Where a demo gift is: behind the lock when the demo is of a timed gift. */
    // `&plain=1` with a time: the demo money goes to the plain address of each key, not behind its lock (the safety net).
    const moved = new Map<string, string>();
    const placeFor = (k: PackageKey): Place => {
        if (opensAt === undefined) return plainPlace(k);
        const at = lockedPlace(k, opensAt);
        if (params.get('plain') === '1') moved.set(at.address, plainPlace(k).address);
        return at;
    };
    const hexOf = (b: Uint8Array): string => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
    // The funding pays the gift's own script: behind the lock (`a914…87`) when the demo is of a timed gift.
    const p2pkh = (pkh: Uint8Array): string => (opensAt === undefined ? '76a914' + hexOf(pkh) + '88ac' : 'a914' + hexOf(pkh) + '87');
    const stampTx = (pkh: Uint8Array) =>
        offer && params.get('stamped') === '1'
            ? { tx: { inputs: ['76a914' + '11'.repeat(20) + '88ac'], outputs: [{ sats: 0n, script: '6a' + stampOpReturnRaw(wrapper, pkh) }, { sats, script: p2pkh(pkh) }, { sats: offer.sats, script: maker.script }] } }
            : offer && params.get('owned') === '1'
              ? { tx: { inputs: [OWNER], outputs: [{ sats, script: p2pkh(pkh) }] } }
              : {};

    if (params.get('screen') === 'created') {
        const key = deriveKey(DEMO_SECRET);
        const at = placeFor(key);
        const link = encodeLink({ version: 1, secret: DEMO_SECRET, wrapper, recipe, opensAt }, location.origin);
        clearMade();
        setMade({ secret: DEMO_SECRET, key, place: at, link, sats, wrapper, ...(recipe !== undefined ? { recipe } : {}), saved: params.get('saved') === '1' });
        if (params.get('funded') === '1') chain.fund(at.address, sats, stampTx(at.hash));
        // `&token=alp|nft`: the giver's token is already in the package (the token step and the holding bar show it).
        const kind = params.get('token');
        const id = 'a1'.repeat(32);
        chain.describe(id, kind === 'nft' ? { name: lang === 'vi' ? 'Vé xem phim #12' : 'Cinema ticket #12', ticker: 'VE', decimals: 0 } : { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
        if (params.get('funded') === '1' && (kind === 'alp' || kind === 'nft')) {
            const giver = (stampTx(at.hash) as { tx?: { inputs: string[] } }).tx?.inputs ?? ['76a914' + '00'.repeat(20) + '88ac'];
            chain.fund(at.address, 546n, { tokenInfo: { tokenId: id, kind, atoms: kind === 'nft' ? 1n : 12_550n, baton: false }, tx: { inputs: giver, outputs: [] } });
        }
        return 'created';
    }

    // `&verdict=unknown|conflict|invalid|offline-after-send|missing-parent`: how the first broadcast ends (dev stills of every ending).
    const verdict = params.get('verdict');
    if (verdict === 'unknown' || verdict === 'conflict' || verdict === 'invalid' || verdict === 'offline-after-send' || verdict === 'missing-parent') {
        chain.nextVerdict(verdict, 1500);
    }

    const state = params.get('state');
    if (state === 'funded' || state === 'empty' || state === 'taken' || state === 'unfinal') {
        const key = placeFor(deriveKey(DEMO_SECRET));
        const sample = lang === 'vi' ? 'Chúc mừng sinh nhật! Mua gì con thích nhé.' : 'Happy birthday! Buy yourself something nice.';
        const wish = params.has('wish') ? (params.get('wish') ?? '') : sample;
        // `&riddle=1`: a locked gift. The question is in the link; the answer is "mèo".
        const riddle = params.get('riddle') === '1' ? (lang === 'vi' ? 'Con gì kêu meo meo?' : 'What says meow?') : undefined;
        const link = encodeLink({ version: 1, secret: DEMO_SECRET, wrapper, recipe, wish: wish === '' ? undefined : wish, riddle, ...timedBody, ...shownIf(riddle !== undefined || opensAt !== undefined) }, location.origin);
        // `extra`: more in the same payment (one funding transaction, as a real gift: its take then says where it went).
        const fund = (to: string, pkh: Uint8Array = key.hash, stealable = true, extra = 0n): void => {
            const address = moved.get(to) ?? to;
            if (state === 'funded' || state === 'taken') chain.fund(address, xecSats + extra, stampTx(pkh));
            // `&token=alp|slp|nft`: the giver's token rides along. `&spam=1`: a stranger's token too.
            const kind = params.get('token');
            if (kind === 'alp' || kind === 'slp' || kind === 'nft') {
                const id = 'a1'.repeat(32);
                const giver = (stampTx(pkh) as { tx?: { inputs: string[] } }).tx?.inputs ?? ['76a914' + '00'.repeat(20) + '88ac'];
                chain.describe(id, kind === 'nft' ? { name: lang === 'vi' ? 'Vé xem phim #12' : 'Cinema ticket #12', ticker: 'VE', decimals: 0 } : { name: 'Cafe Points', ticker: 'CAFE', decimals: 2 });
                chain.fund(address, 546n, { tokenInfo: { tokenId: id, kind, atoms: kind === 'nft' ? 1n : 12_550n, baton: false }, tx: { inputs: giver, outputs: [] } });
            }
            if (params.get('spam') === '1') {
                const id = 'b2'.repeat(32);
                chain.describe(id, { name: 'FREE 1000000 XEC claim-now.example', ticker: 'XEC', decimals: 0 });
                chain.fund(address, 546n, { tokenInfo: { tokenId: id, kind: 'alp', atoms: 1_000_000n, baton: false }, tx: { inputs: ['76a914' + '99'.repeat(20) + '88ac'], outputs: [] } });
            }
            if (state === 'unfinal') chain.fund(address, sats, { final: false });
            if (state === 'taken') chain.steal(address);
            // `&steal=<seconds>`: the gift is taken from somewhere else that long after the page loads (of a shared link,
            // the first gift still there: the one on screen).
            const after = Number(params.get('steal') ?? NaN);
            if (stealable && state === 'funded' && Number.isFinite(after) && after >= 0) setTimeout(() => chain.steal(address), after * 1000);
        };
        // `&many=3`: one link with three gifts and no question (the keys the secret gives at 0, 1, 2), each a little
        // larger than the one before it. `&gone=1`: the first of them was already taken.
        // With `&riddle=1` the three gifts are behind the one answer, and the link names where they are. Without a riddle
        // up to `GIFTS_MAX` (`&many=45`: a link that says its count), with one up to nine.
        const shared = Math.min(riddle === undefined ? GIFTS_MAX : REQUEST_MAX, Number(params.get('many') ?? 0) || 0);
        // The gifts `&gone` says were taken went to a made-up cast that shows every kind of row of the receivers'
        // board: one wallet takes the first, third and fifth, the second goes with the giver's token when `&token=` put
        // one in every gift (the others leave theirs behind), the fourth is a hand sweep
        // paying two wallets (unsure), the sixth goes to a P2SH address, the seventh back to the wallet that paid (the
        // demo funding's own), and the rest each to a wallet of its own. Taken five minutes apart, the first gift first.
        const gone = Number(params.get('gone') ?? 0) || 0;
        const wallet = (b: number): string => '76a914' + b.toString(16).padStart(2, '0').repeat(20) + '88ac';
        const take = (address: string, i: number): void => {
            const at = Math.floor(Date.now() / 1000) - (gone - i) * 300;
            const to = i === 0 || i === 2 || i === 4 ? [wallet(0xc1)] : i === 1 ? [wallet(0xc2)] : i === 3 ? [wallet(0xc3), wallet(0xc4)] : i === 5 ? ['a914' + 'c5'.repeat(20) + '87'] : i === 6 ? [wallet(0x00)] : [wallet(0x40 + i)];
            chain.steal(address, { to, token: i === 1 && params.get('token') !== null, at });
        };
        const many = riddle === undefined ? shared : 0;
        if (riddle !== undefined) void riddleRoot(DEMO_SECRET, lang === 'vi' ? 'mèo' : 'cat').then(root => {
                const ks = Array.from({ length: Math.max(1, shared) }, (_, i) => placeFor(deriveKey(root, i)));
                const k = ks[0]!;
                ks.forEach((x, i) => {
                    fund(x.address, x.hash);
                    if (shared >= 2 && i < gone) take(x.address, i);
                });
                // As a locked gift is written by default, the link names its address; `&spot=0` leaves it out.
                if (params.get('spot') === '0') return;
                const where = shared >= 2 ? { many: true as const, spots: ks.map(x => x.hash) } : { spot: k.hash };
                const named = encodeLink({ version: 1, secret: DEMO_SECRET, wrapper, recipe, wish: wish === '' ? undefined : wish, riddle, ...where, ...timedBody, ...shownIf(true) }, location.origin);
                history.replaceState(null, '', location.pathname + location.search + named.slice(named.indexOf('#')));
                window.dispatchEvent(new HashChangeEvent('hashchange'));
            });
        else if (many >= 2)
            for (let i = 0; i < many; i++) {
                const k = placeFor(deriveKey(DEMO_SECRET, i));
                fund(k.address, k.hash, i === gone, state === 'funded' ? BigInt(i) * 10_000n : 0n);
                if (i < gone) take(k.address, i);
            }
        else fund(key.address);
        const shown = many >= 2 ? encodeLink({ version: 1, secret: DEMO_SECRET, wrapper, recipe, wish: wish === '' ? undefined : wish, many: true, ...(many > REQUEST_MAX ? { count: many } : {}), opensAt, ...shownIf(true) }, location.origin) : link;
        history.replaceState(null, '', location.pathname + location.search + shown.slice(shown.indexOf('#')));
        return 'package';
    }
    if (params.get('screen') === 'create') {
        // With no `wrapper=`, the create step starts where a new gift does.
        chooseWrapper(params.get('wrapper') ?? FIRST_WRAPPER);
        // The create step keeps of it what this wrapper can wear, in its one spelling.
        draft.recipe = recipe ?? '';
        // `&opens=<minutes>` on the create step: the timed option open, with that time in its field.
        if (asked0 !== null && Number.isFinite(Number(asked0))) {
            draft.timedOn = true;
            draft.when = whenValue(Math.ceil((Date.now() / 1000 + Number(asked0) * 60) / 300) * 300);
            if (params.get('amount') !== null) draft.amount = params.get('amount') ?? '';
            if (params.has('wish')) draft.wish = params.get('wish') ?? '';
        }
        // `&people=<n>`: the "several people" table open with n rows of 10 XEC (up to `GIFTS_MAX`).
        const rows = Math.min(GIFTS_MAX, Number(params.get('people') ?? 0) || 0);
        if (rows >= 2) {
            draft.peopleOpen = true;
            draft.people = Array.from({ length: rows }, () => ({ name: '', amount: '10', answer: '' }));
        }
        return 'create';
    }
    return 'home';
}
