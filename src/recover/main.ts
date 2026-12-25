/*
 * The recovery tool's page: one file that works from disk, with no server and no other file. It is built into
 * `dist/egift-recover.html` by `scripts/recover-page.mjs`, which puts this script inside the page itself. No page
 * of the app fetches it; the funding step offers it as a download.
 *
 * It speaks the site's thirteen languages, from a table of its own (`text.ts`): the browser's language first, a menu
 * to change it, nothing stored. It leans on nothing of the app but its core.
 *
 * A guarded link's rescue line (or a big link's root link) opens the take of everything at once (`core/takeAll.ts`):
 * what is left, what arrives after the network fee, one address, one button. For a link of 100 gifts or fewer the
 * gift-by-gift way stays below it, folded. Every other link is read gift by gift, as it always was. Where the places
 * hold tokens the take can move, a switch right above its button brings them home too; it is off when the page is drawn.
 */
import { createChronikChain, formatXec, isValidDestination } from '../core';
import type { Chain, ChainErrorCode, Coin, PackageState } from '../core';
import { chronikMany } from '../core/chain/chronikMany';
import { buildTakeAll, readLeft, settleTakeAll, takeAll, takeAllEstimate, takeOnItsWay, topUps } from '../core/takeAll';
import type { LeftReading, ManyReader, RootGift, TakeAllResult, TakeEstimate, TakeTxResult, TopUp } from '../core/takeAll';
import { findGifts, findGuardedRoot, namedByLink, namedPlaces, parseCoins, summaryOf, sweepOf, toHex } from './recover';
import type { Found } from './recover';
import { LANGS, LANG_INFO, TEXT, pickLang } from './text';
import type { Key, Lang } from './text';

const browserTags = (): string[] => (typeof navigator === 'undefined' ? [] : [...(navigator.languages ?? []), navigator.language ?? '']);
let lang: Lang = pickLang(browserTags());
const say = (k: Key, vars: Record<string, string> = {}): string => TEXT[lang][k].replace(/\{(\w+)\}/g, (_, n: string) => vars[n] ?? '');
const xec = (sats: bigint): string => formatXec(sats, lang);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (cls !== '') e.className = cls;
    if (text !== '') e.textContent = text;
    return e;
}

/** The chain, when a host answers. Made once; a tool opened from disk may have none to reach. */
let chain: Chain | null = null;
const getChain = (): Chain => (chain ??= createChronikChain());
/** Many places in one question, for a guarded link's take: over the same hosts. Made on first use. */
let many: ManyReader | null = null;
const getMany = (): ManyReader => (many ??= chronikMany());

const note = (cls: string, text: string): HTMLElement => el('p', cls, text);
/** A note that counts something, where there is any of it. */
const counted = (k: Key, n: number): HTMLElement[] => (n > 0 ? [note('note', say(k, { k: String(n) }))] : []);
/** An id by its two ends: enough to tell one from another. */
const shortId = (id: string): string => `${id.slice(0, 8)}…${id.slice(-6)}`;

type Draft = { link: string; answer: string; to: string };

/** What a reading or a take tells the form around it. */
interface Page {
    readonly draft: Draft;
    /** A take is running: the form's button and the language menu wait for it. */
    hold(on: boolean): void;
    /** A guarded link's view has its own address field: the form's one is hidden, so there is one destination on screen. */
    guarded(on: boolean): void;
}

export function mountRecover(root: HTMLElement): void {
    const draft: Draft = { link: '', answer: '', to: '' };
    const out = el('div', 'out');
    let busy = false;
    let taking = false;
    let inGuarded = false;
    let findBtn: HTMLButtonElement | null = null;
    let pick: HTMLSelectElement | null = null;
    let toField: HTMLElement | null = null;
    let toInput: HTMLInputElement | null = null;
    const refresh = (): void => {
        if (findBtn) {
            findBtn.disabled = busy || taking;
            findBtn.textContent = say(busy ? 'working' : 'find');
        }
        // The language waits for a reading or a take: what is on screen is in one language and one way of writing numbers.
        if (pick) pick.disabled = busy || taking;
        toField?.classList.toggle('hidden', inGuarded);
        if (toInput && !inGuarded) toInput.value = draft.to;
    };
    const page: Page = {
        draft,
        hold(on) {
            taking = on;
            refresh();
        },
        guarded(on) {
            inGuarded = on;
            refresh();
        },
    };
    function draw(): void {
        document.documentElement.lang = lang;
        document.title = say('title');
        root.replaceChildren();
        const menu = el('select', 'lang');
        menu.setAttribute('aria-label', say('lang'));
        for (const l of LANGS) {
            const o = el('option', '', LANG_INFO[l].name);
            o.value = l;
            o.lang = l;
            menu.append(o);
        }
        menu.value = lang;
        menu.addEventListener('change', () => {
            const l = LANGS.find(x => x === menu.value);
            if (l === undefined || l === lang || busy || taking) return;
            lang = l;
            // What was found was said in the other language: it goes, and "Find the gift" says it again.
            out.replaceChildren();
            inGuarded = false;
            draw();
        });
        pick = menu;
        const link = el('textarea');
        link.rows = 3;
        link.spellcheck = false;
        link.autocapitalize = 'off';
        link.autocomplete = 'off';
        link.value = draft.link;
        const answer = el('input');
        answer.type = 'text';
        answer.autocomplete = 'off';
        answer.value = draft.answer;
        const to = el('input');
        to.type = 'text';
        to.autocomplete = 'off';
        to.spellcheck = false;
        to.value = draft.to;
        toInput = to;
        link.addEventListener('input', () => (draft.link = link.value));
        answer.addEventListener('input', () => (draft.answer = answer.value));
        to.addEventListener('input', () => (draft.to = to.value));
        const field = (label: string, input: HTMLElement): HTMLElement => {
            const l = el('label', 'field');
            l.append(el('span', 'label', label), input);
            return l;
        };
        const go = el('button', 'go');
        go.type = 'button';
        findBtn = go;
        go.addEventListener('click', () => {
            if (busy || taking) return;
            busy = true;
            refresh();
            void run(out, page).finally(() => {
                busy = false;
                refresh();
            });
        });
        const warn = el('ul', 'warn');
        warn.append(el('li', '', say('w1')), el('li', '', say('w2')), el('li', '', say('w3')));
        const head = el('div', 'head');
        head.append(el('h1', '', say('title')), menu);
        toField = field(say('to'), to);
        root.append(head, el('p', '', say('intro')), warn, field(say('link'), link), field(say('answer'), answer), toField, go, out);
        refresh();
    }
    draw();
}

/**
 * Read what was pasted and say it in `out`. `byOne`: the gift-by-gift way, also for a guarded link's rescue line (its
 * fold), with the link text the guarded view was read from.
 */
async function run(out: HTMLElement, page: Page, byOne?: { readonly link: string }): Promise<void> {
    const draft = page.draft;
    out.replaceChildren();
    const pasted = byOne?.link ?? draft.link;
    if (!byOne) {
        let guarded: ReturnType<typeof findGuardedRoot> = null;
        try {
            guarded = findGuardedRoot(pasted);
        } catch {
            guarded = null;
        }
        page.guarded(guarded !== null);
        if (guarded !== null) return runGuarded(out, guarded, page, pasted);
    }
    const r = await findGifts(pasted, draft.answer).catch(() => ({ kind: 'none' as const }));
    if (r.kind === 'none') return void out.append(note('bad', say('none')));
    if (r.kind === 'newer') return void out.append(note('bad', say('newer')));
    if (r.kind === 'posted') return void out.append(note('bad', say('gPosted')));
    if (r.kind === 'answer') return void out.append(note('bad', say('needAnswer')));
    const to = draft.to.trim();
    if (!isValidDestination(to)) return void out.append(note('bad', say('badTo')));
    // A link that names its gifts tells a wrong answer from a right one without asking anybody.
    const found = r.found.filter(f => namedByLink(r.link, f));
    if (found.length === 0) return void out.append(note('bad', say('wrong')));
    const opensAt = r.link.opensAt;
    if (opensAt !== undefined) out.append(note('note', say('when', { time: new Date(opensAt * 1000).toLocaleString(LANG_INFO[lang].locale, { dateStyle: 'full', timeStyle: 'long' }) })));
    out.append(el('h2', '', say('where')));
    // A link with many places to look at: a place nothing was ever put at is not listed, and one that cannot be read
    // is typed by hand only when asked for (a box for each of a hundred places would bury the one that matters).
    const many = found.length > 2;
    const progress = el('p', 'state progress');
    out.append(progress);
    // Every place has its box from the start, in the link's order: a reader fills it; nothing is read twice or skipped.
    const rows = found.map(f => {
        const box = el('div', 'place');
        const title = `${r.link.many === true ? `${say('gift')} ${f.index + 1} · ` : ''}${say(f.kind)}`;
        const addr = el('code', 'addr', f.place.address);
        const state = el('p', 'state');
        const result = el('div', 'result');
        box.append(el('p', 'label', title), addr, state, result);
        out.append(box);
        return { f, box, state, result };
    });
    type Row = (typeof rows)[number];
    let done = 0;
    const paintProgress = (): void => void (progress.textContent = say('readOf', { k: String(done), n: String(found.length) }));
    paintProgress();
    let offline = false;
    /** One read, asked again once if it fails, unless the tool already went offline. */
    const readPlace = async (address: string): Promise<PackageState> => {
        try {
            return await getChain().read(address);
        } catch (e) {
            if (offline) throw e;
            return await getChain().read(address);
        }
    };
    const fill = (row: Row, s: PackageState): void => {
        row.state.textContent = s.kind === 'funded' ? say('holds', { x: xec(s.xecSats) }) + (s.hasToken ? ' ' + say('token') : '') : say(s.kind === 'taken' ? 'taken' : 'empty');
        if (s.kind === 'empty' && many) row.box.remove();
        else if (s.kind === 'funded') sign(row.result, row.f, s.coins, to, true);
    };
    // No host: the coins are typed by hand, and the transaction is signed for somebody else to broadcast.
    const byHand = (row: Row): void => {
        const open = (): HTMLTextAreaElement => {
            const coins = el('textarea');
            coins.rows = 3;
            coins.spellcheck = false;
            const btn = el('button', '', say('sign'));
            btn.type = 'button';
            btn.addEventListener('click', () => {
                const list = parseCoins(coins.value);
                if (list === null) return void row.result.replaceChildren(note('bad', say('badCoins')));
                sign(row.result, row.f, list, to, false);
            });
            const l = el('label', 'field');
            l.append(el('span', 'label', say('coins')), coins);
            row.box.insertBefore(l, row.result);
            row.box.insertBefore(btn, row.result);
            return coins;
        };
        if (!many) return void open();
        const ask = el('button', 'quiet', say('typeCoins'));
        ask.type = 'button';
        ask.addEventListener('click', () => {
            ask.remove();
            open().focus();
        });
        row.box.insertBefore(ask, row.result);
    };
    // Three readers, each taking the next place in order. Once offline, none takes another.
    let at = 0;
    const reader = async (): Promise<void> => {
        while (!offline && at < rows.length) {
            const row = rows[at++]!;
            let s: PackageState | null = null;
            try {
                s = await readPlace(row.f.place.address);
            } catch {
                offline = true;
            }
            if (s === null) byHand(row);
            else {
                fill(row, s);
                done++;
                paintProgress();
            }
        }
    };
    await Promise.all([reader(), reader(), reader()]);
    // The places no reader took (the tool went offline first).
    for (const row of rows.slice(at)) byHand(row);
    if (offline) {
        out.insertBefore(note('bad', say('burn')), out.firstChild);
        // Some places were read: said as that (not "no host answered"), with the way to try the rest again.
        if (done > 0) {
            out.insertBefore(note('bad', say('byHand')), out.firstChild);
            out.insertBefore(note('bad', say('partly', { k: String(done), n: String(found.length) })), out.firstChild);
        } else out.insertBefore(note('bad', say('offline')), out.firstChild);
    }

    function sign(host: HTMLElement, f: Found, coins: readonly Coin[], dest: string, canSend: boolean): void {
        host.replaceChildren();
        try {
            const sweep = sweepOf(f, coins, dest, r.kind === 'gifts' ? r.found : [f], r.kind === 'gifts' ? namedPlaces(r.link) : []);
            // Said before the bytes: what they do. Coins typed by hand are taken at their word, so a slip shows here or nowhere.
            const sum = summaryOf(sweep, coins, dest);
            const what = el('div', 'does');
            what.append(
                el('p', 'label', say('does')),
                note('state', say('doesXec', { x: xec(sum.sentSats), to: sum.to, fee: xec(sum.feeSats), n: String(sum.coins) })),
                note('state', sum.token ? say('doesToken', { id: shortId(sum.token.tokenId), atoms: sum.token.atoms.toString() }) : say('doesNoToken')),
            );
            host.append(what);
            const raw = el('textarea', 'raw');
            raw.readOnly = true;
            raw.rows = 5;
            raw.value = toHex(sweep.raw);
            const l = el('label', 'field');
            l.append(el('span', 'label', say('raw')), raw);
            host.append(l, ...(canSend ? [] : [note('bad', say('burn'))]), note('note', `${say('txid')}: ${sweep.txid}`), note('note', say('how')));
            if (!canSend) return;
            const send = el('button', 'go', say('send'));
            send.type = 'button';
            const said = el('p', 'state');
            send.addEventListener('click', () => {
                send.disabled = true;
                getChain()
                    .broadcast(sweep.raw)
                    .then(
                        () => (said.textContent = say('sent')),
                        (e: unknown) => {
                            send.disabled = false;
                            const code = (e as { code?: string } | null)?.code;
                            said.textContent = say('refused', { why: code === 'early' ? say('early') : (code ?? 'offline') });
                        },
                    );
            });
            host.append(send, said);
        } catch (e) {
            const code = (e as { code?: string } | null)?.code;
            host.append(note('bad', say('cannot', { why: code === 'dust' ? say('dust') : code === 'bad-address' ? say('toSelf') : say('nothing') })));
        }
    }
}

/** Why nothing can be signed, from a builder's error. */
function whyNot(e: unknown): string {
    const code = (e as { code?: string } | null)?.code;
    return code === 'dust' ? say('dust') : code === 'bad-address' ? say('toSelf') : say('nothing');
}

/** A node's reason, in words (the code itself is kept beside it in a note, for anyone helping). */
function whyOf(code: ChainErrorCode | 'token' | undefined): string {
    return code === 'token'
        ? say('whyToken')
        : code === 'offline'
          ? say('whyOffline')
          : code === 'early'
            ? say('early')
            : code === 'conflict'
              ? say('whyConflict')
              : code === 'disagree'
                ? say('whyDisagree')
                : say('whyRejected');
}

/** What the network said of one transaction of a take, in words. */
function stateOf(t: TakeTxResult): string {
    const s =
        t.state === 'sent'
            ? say('sSent')
            : t.state === 'final'
              ? say('sFinal')
              : t.state === 'lost'
                ? say('sLost')
                : t.state === 'refused'
                  ? t.token !== undefined && t.why === 'token'
                      ? say('gTokRefused')
                      : say('sRefused', { why: whyOf(t.why) })
                  : say('sUnknown');
    return t.earlier === true ? `${s} (${say('sEarlier')})` : s;
}

/** What a transaction of a take is: the token it carries, by its id in short, or XEC alone. */
function nameOf(t: TakeTxResult, i: number): string {
    const vars = { i: String(i + 1), g: String(t.gifts.length), x: xec(t.sentSats) };
    return t.token !== undefined ? say('gTokTx', { ...vars, id: shortId(t.token.tokenId) }) : say('gTx', vars);
}

/** What a reading of the places left unsaid elsewhere: places not read, coins still arriving, token coins left alone. */
function readingNotes(r: { readonly unread: readonly number[]; readonly arriving: number; readonly tokenCoins: number }, onlyTokens = false): HTMLElement[] {
    const out: HTMLElement[] = [];
    // No XEC is counted above it: the token coins still there are said first.
    if (onlyTokens) out.push(...counted('gOnlyTokens', r.tokenCoins));
    if (r.unread.length > 0) out.push(note('bad', say('gUnread', { k: String(r.unread.length) })));
    if (r.arriving > 0) out.push(note('note', say('gArriving', { k: String(r.arriving) })));
    if (!onlyTokens) out.push(...counted('gTokens', r.tokenCoins));
    return out;
}

/** The token coins a take that brings them leaves for later, or for good. */
const tokenNotes = (r: { readonly tokensArriving: number; readonly tokensStuck: number }): HTMLElement[] => [...counted('gTokArriving', r.tokensArriving), ...counted('gTokStuck', r.tokensStuck)];
/** Token coins that wait for XEC to pay their way: those it is already on its way to, and those it must be paid in for. */
const shortNotes = (waiting: number, short: number): HTMLElement[] => [...counted('gTokWait', waiting), ...counted('gTokShort', short)];

/** How long a take is followed before "Check again" is offered: the core's own wait unless a test sets a shorter one. */
let settleWait: { timeoutMs?: number } = {};
export function setSettleWaitForTests(ms: number): void {
    settleWait = { timeoutMs: ms };
}

/** A reading older than this is read again when the take is pressed. */
const READING_FRESH_MS = 60_000;

/**
 * A guarded link, from its rescue line: read what is left at every gift's place, say it with what arrives after the
 * network fee at the one address given, and take everything home there in one press. Signed only from what the chain
 * was read to hold. For a link of 100 gifts or fewer the gift-by-gift way stays below, folded, in every case (with no
 * host, it is where coins are typed by hand). Nothing is kept beyond the page: the core keeps, for the life of the
 * page, the transactions that may still be on their way, so that a second press settles them first.
 *
 * The tokens go with it only where the switch is on. Where there are some to bring, the places are read again after a
 * take: what is left then is said from what they hold.
 */
async function runGuarded(out: HTMLElement, g: { readonly link: { readonly rootCount?: number }; readonly gifts: readonly RootGift[] }, page: Page, pasted: string): Promise<void> {
    const { gifts } = g;
    const draft = page.draft;
    const n = gifts.length;
    const small = g.link.rootCount === undefined;
    out.append(el('h2', '', say('gTitle', { n: String(n) })));
    const progress = el('p', 'state progress');
    out.append(progress);
    const paint = (k: number): void => void (progress.textContent = say('gReading', { k: String(Math.min(k, n)), n: String(n) }));
    paint(0);
    let left: LeftReading = await readLeft(getChain(), getMany(), gifts, done => paint(done));
    let readAt = Date.now();
    const paintRead = (r: LeftReading): void => void (progress.textContent = say('readOf', { k: String(n - r.unread.length), n: String(n) }));
    paintRead(left);
    const offlineSays = (): string => say(small ? 'gOfflineFold' : 'gOffline', { each: say('gByOne') });

    // The gift-by-gift way, for a link of 100 or fewer: read on its first opening, from the very line read above.
    let fold: HTMLElement | null = null;
    if (small) {
        const f = el('details', 'byone');
        const inner = el('div', 'out');
        f.append(el('summary', '', say('gByOne')), inner);
        let opened = false;
        f.addEventListener('toggle', () => {
            if (!f.open || opened) return;
            opened = true;
            void run(inner, page, { link: pasted });
        });
        fold = f;
    }
    const end = (...els: HTMLElement[]): void => void out.append(...els, ...(fold ? [fold] : []));

    if (left.unread.length === n) return end(note('bad', offlineSays()));
    const box = el('div', 'left');
    const big = el('p', 'big');
    box.append(big);
    const paintLeft = (): void => void (big.textContent = say('gLeft', { k: String(left.giftsLeft), n: String(n), x: xec(left.xecSats) }));
    paintLeft();
    const nothingLeft = (): HTMLElement[] => (left.unread.length === 0 && left.giftsLeft === 0 && left.tokenCoins === 0 ? [note('state', say('gNothing'))] : []);
    if (left.giftsLeft === 0 && left.tokensReady === 0) return end(box, ...readingNotes(left, true), ...nothingLeft());
    const notes = el('div', 'notes');
    out.append(box, notes);

    const addr = el('input');
    addr.type = 'text';
    addr.autocomplete = 'off';
    addr.spellcheck = false;
    addr.autocapitalize = 'off';
    addr.value = draft.to;
    const label = el('label', 'field');
    label.append(el('span', 'label', say('gAddr')), addr);
    const net = el('p', 'state');
    const go = el('button', 'go', say('gGo'));
    go.type = 'button';
    // The tokens too: right above the button, and off until it is pressed.
    const withTokens = el('input');
    withTokens.type = 'checkbox';
    const walletSays = el('span', 'note');
    const tokensSay = el('span');
    tokensSay.append(el('span', '', say('gTokSwitch')), walletSays);
    const tokensRow = el('label', 'tokens');
    tokensRow.append(withTokens, tokensSay);
    // Tokens that wait for XEC, or for the network: where to pay it, and a way to read the places again.
    const shortSays = el('div');
    const again = el('button', 'again', say('gTokAgain'));
    again.type = 'button';
    const shortBox = el('div', 'short');
    shortBox.append(shortSays, again);
    const status = el('div', 'status');
    out.append(label, net, tokensRow, go, shortBox, note('note', say('gStill')), note('note', say('gRace')), status);
    end();

    let busy = false;
    /** Would a press send anything? Asked only where there may be nothing for it: no XEC left, or the tokens asked for. */
    let goes = true;
    const setBusy = (on: boolean): void => {
        busy = on;
        go.disabled = on || !goes;
        addr.disabled = on;
        withTokens.disabled = on;
        again.disabled = on;
        page.hold(on);
    };
    /** The tokens are asked for, and there are some to bring. */
    const tokensOn = (): boolean => withTokens.checked && left.tokensReady > 0;
    /** The tokens are asked for, and some are not final yet: "Read again" stays, though nothing else may be left to press. */
    const tokensAwaited = (): boolean => withTokens.checked && left.tokensArriving > 0;

    /** One payment: how much, then where, the address alone in its own line. */
    const payRow = (x: TopUp): HTMLElement => {
        const li = el('div', 'pay');
        li.append(el('p', 'state', `${xec(x.sats)} XEC`), el('code', 'addr', x.gift.place.address));
        return li;
    };

    /** The notes over the address, the switch, and what tokens still wait for: all by the reading and the switch. */
    const paintAround = (est: TakeEstimate, on: boolean): void => {
        const only = left.giftsLeft === 0;
        notes.replaceChildren(
            // On, the tokens are not "left where they are": what comes and what does not is said in place of that.
            ...readingNotes(on && !only ? { ...left, tokenCoins: 0 } : left, only),
            ...(on ? [...counted('gTokCome', est.tokenCoins), ...tokenNotes(left)] : left.tokensReady > 0 ? [note('note', say('gTokLeft'))] : tokensAwaited() ? counted('gTokArriving', left.tokensArriving) : []),
            ...nothingLeft(),
        );
        tokensRow.classList.toggle('hidden', left.tokensReady === 0);
        walletSays.textContent = on ? say('gTokWallet') : '';
        const pay = topUps(gifts, est.short);
        shortSays.replaceChildren(
            ...shortNotes(est.waiting, est.short.coins),
            ...(pay.length > 0 ? [note('note', say('gTokPay', { again: say('gTokAgain') })), ...pay.map(payRow)] : []),
            ...(pay.length > 0 && pay.length < est.short.txs ? [note('note', say('gTokRounds'))] : []),
        );
        shortBox.classList.toggle('hidden', !tokensAwaited() && (!on || (est.short.coins === 0 && est.waiting === 0)));
    };

    // What arrives, worked out from the very transactions a press would send to that address, which it names.
    const paintNet = (): void => {
        const to = addr.value.trim();
        const valid = isValidDestination(to);
        const tokens = tokensOn();
        const est = takeAllEstimate(left, valid ? to : undefined, undefined, { tokens });
        // With XEC there and the switch off the button is there to be pressed, and a press says what is wrong.
        const asked = tokens || left.giftsLeft === 0;
        // A place no host answered for may hold XEC: with the switch off a press asks for it again, and says what it finds.
        goes = !asked || (!withTokens.checked && left.unread.length > 0);
        let says = '';
        if (tokens && est.mixed === true) says = say('cannot', { why: say('whyDisagree') });
        else if (!asked || est.sentSats > 0n) {
            if (!valid) says = say('gAddrFirst');
            else
                try {
                    const plan = buildTakeAll({ gifts, left, to, tokens });
                    const sent = plan.txs.reduce((s, t) => s + t.sentSats, 0n);
                    const fee = plan.txs.reduce((s, t) => s + t.feeSats, 0n);
                    says = [
                        say('gNet', { to: plan.to, amount: xec(sent), fee: xec(fee) }),
                        // The sats a token coin sits on are in the amount, and a wallet does not show them as XEC: said right after it.
                        ...(plan.txs.some(t => t.token !== undefined) ? [say('gTokSits')] : []),
                        ...(plan.txs.length > 1 ? [say('gTxs', { t: String(plan.txs.length) })] : []),
                    ].join(' ');
                    goes = true;
                } catch (e) {
                    says = say('cannot', { why: whyNot(e) });
                }
        }
        net.textContent = says;
        net.classList.toggle('hidden', says === '');
        paintAround(est, tokens);
        go.disabled = busy || !goes;
    };
    paintNet();
    withTokens.addEventListener('change', paintNet);

    /** Read the places again and draw the box from what they hold now; the switch stays as it is. False: no host answered. */
    const reread = async (): Promise<boolean> => {
        paint(0);
        const fresh = await readLeft(getChain(), getMany(), gifts, done => paint(done));
        paintRead(fresh);
        if (fresh.unread.length === n) return false;
        left = fresh;
        readAt = Date.now();
        paintLeft();
        paintNet();
        return true;
    };
    again.addEventListener('click', () => {
        if (busy) return;
        setBusy(true);
        // What the last take said is over: the box says what is there now.
        status.replaceChildren();
        void reread()
            .then(some => {
                if (!some) status.replaceChildren(note('bad', offlineSays()));
            })
            .finally(() => setBusy(false));
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The one address on screen: the fold's gift-by-gift signing uses it too.
    addr.addEventListener('input', () => {
        draft.to = addr.value;
        clearTimeout(timer);
        timer = setTimeout(paintNet, 300);
    });

    go.addEventListener('click', () => {
        const to = addr.value.trim();
        if (!isValidDestination(to)) return void status.replaceChildren(note('bad', say('badTo')));
        clearTimeout(timer);
        setBusy(true);
        const tokens = tokensOn();
        /** There were tokens to bring: what is left of them is read again once the take is over. */
        const hadTokens = left.tokensReady > 0;
        const head = note('state', say('gSending', { to }));
        const list = el('ol', 'txs');
        const after = el('div');
        status.replaceChildren(head, list, after);
        const paintTxs = (txs: readonly TakeTxResult[]): void =>
            list.replaceChildren(
                ...txs.map((t, i) => {
                    const li = el('li', 'tx');
                    li.append(el('p', 'state', `${nameOf(t, i)} · ${stateOf(t)}`), el('code', 'addr', t.txid));
                    if (t.state === 'refused' && t.why !== undefined) li.append(note('note', t.why));
                    return li;
                }),
            );
        // A reading made just now is signed from; an older one, or one from which this press would send nothing, is read again by the take itself.
        const fresh = Date.now() - readAt < READING_FRESH_MS && takeAllEstimate(left, to, undefined, { tokens }).sentSats > 0n;
        const asked = takeAll({ chain: getChain(), many: getMany(), gifts, to, left: fresh ? left : undefined, tokens, onSent: paintTxs });
        readAt = 0;
        void asked
            .then(async (r: TakeAllResult) => {
                if (r.kind === 'error') {
                    // The XEC went since the reading, and tokens may still be there: what is left now is read and said.
                    if (hadTokens && (r.code === 'nothing' || (tokens && r.code === 'dust')) && (await reread()) && left.tokenCoins > 0) {
                        // Where the button can be pressed, so it is said; with the switch off, that only XEC would go.
                        status.replaceChildren(...(goes ? [note('state', say('gAgain', { go: say('gGo') }))] : tokens ? [] : counted('gTokens', left.tokenCoins)));
                        return;
                    }
                    // Refused here, before anything was sent: a take of this link still on its way, or one running now.
                    const way = r.code === 'rejected' ? takeOnItsWay(gifts) : null;
                    const text =
                        r.code === 'offline'
                            ? offlineSays()
                            : r.code === 'rejected' && way !== null
                              ? say('gInFlight', { to: way })
                              : r.code === 'rejected'
                                ? say('gBusy')
                                : r.code === 'bad-address' || r.code === 'dust' || r.code === 'nothing'
                                  ? say('cannot', { why: whyNot(r) })
                                  : say('refused', { why: whyOf(r.code) });
                    status.replaceChildren(note('bad', text), note('note', r.code));
                    return;
                }
                paintTxs(r.txs);
                let txs = r.txs;
                const shortOf = (waiting: boolean): number => r.short.filter(x => x.waiting === waiting).reduce((s, x) => s + x.coins, 0);
                /** What the take says of itself, by what the network has said of each transaction up to now. */
                const says = (): HTMLElement[] => [
                    ...(r.rebuilt > 0 ? [note('note', say('gRebuilt', { r: String(r.rebuilt) }))] : []),
                    ...counted('gTokWent', txs.reduce((s, t) => s + (t.earlier !== true && (t.state === 'sent' || t.state === 'final') ? (t.token?.coins ?? 0) : 0), 0)),
                    ...readingNotes({ unread: r.unread, arriving: r.arriving, tokenCoins: tokens ? 0 : r.tokenCoinsSkipped }),
                    ...(tokens ? [...shortNotes(shortOf(true), shortOf(false)), ...tokenNotes(r), ...(r.xecDust > 0 ? [note('note', say('gTokDust'))] : [])] : []),
                ];
                after.replaceChildren(...says());
                // Followed until the network says, or until the core stops waiting: then a button to look again.
                const open = (): boolean => txs.some(t => t.state === 'sent' || t.state === 'unknown');
                const settle = async (): Promise<void> => {
                    head.textContent = say('gWaiting');
                    txs = await settleTakeAll(getChain(), gifts, txs, settleWait);
                    paintTxs(txs);
                };
                const paintAfter = (): void => {
                    // Only what a later press can clear asks for one; coins a node would not clear for tokens are said once.
                    const later = r.arriving > 0 || (tokens && r.tokensArriving > 0) || r.unread.length > 0;
                    const rest = later || txs.some(t => t.state === 'lost' || (t.state === 'refused' && (t.why === 'offline' || t.why === 'conflict')));
                    // A token's own transaction says in its row that it was not sent.
                    const stuck = txs.some(t => t.token === undefined && t.state === 'refused' && t.why === 'token');
                    const allFinal = txs.length > 0 && txs.every(t => t.state === 'final') && !later;
                    head.textContent = allFinal ? say('gAllFinal', { to: r.to }) : '';
                    const more: HTMLElement[] = says();
                    if (stuck) more.push(note('note', small ? say('gTokenStuckFold', { each: say('gByOne') }) : say('gTokenStuck')));
                    // Asked for only where the button can be pressed: else what is waited for is said beside "Read again".
                    if (rest && goes) more.push(note('state', say('gAgain', { go: say('gGo') })));
                    if (open()) {
                        const look = el('button', '', say('gCheck'));
                        look.type = 'button';
                        look.addEventListener('click', () => {
                            if (busy) return;
                            look.disabled = true;
                            setBusy(true);
                            void settle()
                                .then(finish)
                                .finally(() => setBusy(false));
                        });
                        more.push(look);
                    }
                    after.replaceChildren(...more);
                };
                const finish = async (): Promise<void> => {
                    if (hadTokens) await reread();
                    paintAfter();
                };
                if (open()) await settle();
                await finish();
            })
            .catch(() => status.replaceChildren(note('bad', offlineSays())))
            .finally(() => setBusy(false));
    });
}

const root = typeof document !== 'undefined' ? document.getElementById('recover') : null;
if (root) mountRecover(root);
