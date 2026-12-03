/*
 * The recovery tool's page: one file that works from disk, with no server and no other file. It is built into
 * `dist/egift-recover.html` by `scripts/recover-page.mjs`, which puts this script inside the page itself. No page
 * of the app fetches it; the funding step offers it as a download.
 *
 * English and Vietnamese, written here: the tool leans on nothing of the app but its core.
 */
import { createChronikChain, formatXec, isValidDestination } from '../core';
import type { Chain, Coin, PackageState } from '../core';
import { findGifts, namedByLink, namedPlaces, parseCoins, summaryOf, sweepOf, toHex } from './recover';
import type { Found } from './recover';

const TEXT = {
    en: {
        title: 'eGift recovery tool',
        intro: 'Opens a gift from its link when the eGift site cannot be reached. Everything is worked out on this device; only questions to the eCash network leave it, never the link.',
        w1: 'eGift never asks anyone to “recover” a gift.',
        w2: 'There is no recovery page on the web: only this file, from the project’s own repository.',
        w3: 'Pasting a gift link anywhere else gives the gift away.',
        link: 'Gift link',
        answer: 'Answer to the riddle (one try at a time)',
        to: 'Send the gift to (an ecash: address of your own wallet)',
        find: 'Find the gift',
        working: 'Working…',
        none: 'This is not a gift link. Paste the whole link, with everything after the #.',
        newer: 'This link was made by a newer eGift. Get the current recovery file from the project’s repository.',
        needAnswer: 'This gift is locked with a riddle: type its answer.',
        wrong: 'Not the answer: it opens none of the gifts this link names.',
        badTo: 'That is not a valid ecash: address.',
        where: 'Where the gift is',
        timed: 'behind the time lock',
        plain: 'ordinary address',
        gift: 'Gift',
        holds: 'holds {x} XEC',
        token: 'and a token',
        empty: 'nothing there',
        taken: 'already taken',
        offline: 'No eCash host answered. Look the address up in a block explorer and type its coins by hand, one to a line: txid:index:sats (a token coin: txid:index:sats:tokenid:kind:atoms, kind alp, slp or nft).',
        coins: 'Coins at this address',
        readOf: 'Read {k} of {n} places.',
        partly: 'Read {k} of {n} places; then no eCash host answered. Press “Find the gift” to try the rest again.',
        byHand: 'Or look an address up in a block explorer and type its coins by hand, one to a line: txid:index:sats (a token coin: txid:index:sats:tokenid:kind:atoms, kind alp, slp or nft).',
        typeCoins: 'Type its coins by hand',
        sign: 'Sign',
        badCoins: 'Those lines are not coins.',
        raw: 'Signed transaction (hex)',
        txid: 'Transaction id',
        how: 'It can be broadcast from here, or pasted into any eCash node (sendrawtransaction) or a block explorer’s broadcast page. It moves the whole gift to the address above.',
        when: 'A timed gift: the network takes this transaction only once its clock has passed {time}, usually about 50 minutes after that time. Until then it is refused and nothing is lost; the same transaction is good later.',
        send: 'Broadcast',
        sent: 'Sent. The gift is on its way to your wallet.',
        refused: 'The network did not take it: {why}. Nothing is lost.',
        early: 'not open yet',
        cannot: 'Nothing can be signed here: {why}',
        dust: 'too little to arrive after the fee',
        nothing: 'nothing there to take',
        toSelf: 'the address to send to belongs to a gift of this same link (anyone with the link could take it there); give an address of your wallet',
        does: 'What this transaction does',
        doesXec: 'Sends {x} XEC to {to}. Network fee: {fee} XEC. It spends {n} coin(s).',
        doesToken: 'Carries token {id}: {atoms} atoms (base units), to the same address.',
        doesNoToken: 'It carries NO token.',
        burn: 'A token coin typed without its token data (as txid:index:sats alone) is spent as plain XEC and its token is DESTROYED for good. The token id, the kind and the atoms must be exact. If the gift holds a token and the summary above does not show it, do not broadcast.',
    },
    vi: {
        title: 'Công cụ khôi phục eGift',
        intro: 'Mở một món quà từ link của nó khi không vào được trang eGift. Mọi thứ được tính ngay trên máy này; chỉ có các câu hỏi gửi tới mạng eCash rời khỏi máy, link thì không bao giờ.',
        w1: 'eGift không bao giờ yêu cầu ai “khôi phục” quà.',
        w2: 'Không có trang khôi phục nào trên mạng: chỉ có tệp này, lấy từ kho mã của chính dự án.',
        w3: 'Dán link quà vào bất cứ nơi nào khác là trao món quà cho người khác.',
        link: 'Link quà',
        answer: 'Đáp án câu đố (mỗi lần thử một đáp án)',
        to: 'Gửi quà tới (địa chỉ ecash: của ví bạn)',
        find: 'Tìm món quà',
        working: 'Đang xử lý…',
        none: 'Đây không phải link quà. Hãy dán nguyên link, kể cả phần sau dấu #.',
        newer: 'Link này do bản eGift mới hơn tạo. Hãy lấy tệp khôi phục hiện hành từ kho mã của dự án.',
        needAnswer: 'Quà này khoá bằng một câu đố: hãy nhập đáp án.',
        wrong: 'Chưa đúng: đáp án này không mở phần quà nào mà link nêu.',
        badTo: 'Đó không phải địa chỉ ecash: hợp lệ.',
        where: 'Món quà nằm ở',
        timed: 'sau khoá hẹn giờ',
        plain: 'địa chỉ thường',
        gift: 'Phần quà',
        holds: 'đang có {x} XEC',
        token: 'và một token',
        empty: 'chưa có gì',
        taken: 'đã được mang về',
        offline: 'Không máy chủ eCash nào trả lời. Hãy tra địa chỉ trên một trang xem khối rồi nhập tay các đồng coin của nó, mỗi dòng một đồng: txid:index:sats (coin token: txid:index:sats:tokenid:kind:atoms, kind là alp, slp hoặc nft).',
        coins: 'Các coin ở địa chỉ này',
        readOf: 'Đã đọc {k}/{n} địa chỉ.',
        partly: 'Đã đọc {k}/{n} địa chỉ; sau đó không máy chủ eCash nào trả lời. Bấm “Tìm món quà” để thử lại phần còn lại.',
        byHand: 'Hoặc tra địa chỉ trên một trang xem khối rồi nhập tay các đồng coin của nó, mỗi dòng một đồng: txid:index:sats (coin token: txid:index:sats:tokenid:kind:atoms, kind là alp, slp hoặc nft).',
        typeCoins: 'Nhập tay các coin của nó',
        sign: 'Ký',
        badCoins: 'Các dòng này không phải coin.',
        raw: 'Giao dịch đã ký (hex)',
        txid: 'Mã giao dịch',
        how: 'Có thể phát ngay từ đây, hoặc dán vào một nút eCash bất kỳ (sendrawtransaction) hay trang phát giao dịch của một trang xem khối. Nó chuyển cả món quà tới địa chỉ ở trên.',
        when: 'Quà hẹn giờ: mạng lưới chỉ nhận giao dịch này khi đồng hồ của mạng đã qua {time}, thường khoảng 50 phút sau giờ đó. Trước đó giao dịch bị từ chối và không mất gì; chính giao dịch này dùng lại được sau.',
        send: 'Phát giao dịch',
        sent: 'Đã gửi. Món quà đang về ví của bạn.',
        refused: 'Mạng lưới chưa nhận: {why}. Không mất gì.',
        early: 'chưa tới giờ mở',
        cannot: 'Chưa ký được: {why}',
        dust: 'quá ít, trừ phí thì không còn gì tới nơi',
        nothing: 'không có gì để mang về',
        toSelf: 'địa chỉ nhận thuộc về một phần quà của cùng link này (ai có link cũng lấy được ở đó); hãy nhập địa chỉ ví của bạn',
        does: 'Giao dịch này làm gì',
        doesXec: 'Gửi {x} XEC tới {to}. Phí mạng lưới: {fee} XEC. Tiêu {n} coin.',
        doesToken: 'Mang theo token {id}: {atoms} atoms (đơn vị nhỏ nhất), tới cùng địa chỉ đó.',
        doesNoToken: 'KHÔNG mang theo token nào.',
        burn: 'Một coin token nhập thiếu dữ liệu token (chỉ có txid:index:sats) sẽ bị tiêu như XEC thường và token đó bị HUỶ vĩnh viễn. Mã token, loại và số atoms phải chính xác. Nếu món quà có token mà phần tóm tắt ở trên không nêu, đừng phát giao dịch.',
    },
} as const;
type Lang = keyof typeof TEXT;
type Key = keyof (typeof TEXT)['en'];

let lang: Lang = (typeof navigator !== 'undefined' ? navigator.language : '').toLowerCase().startsWith('vi') ? 'vi' : 'en';
const say = (k: Key, vars: Record<string, string> = {}): string => TEXT[lang][k].replace(/\{(\w+)\}/g, (_, n: string) => vars[n] ?? '');

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
    const e = document.createElement(tag);
    if (cls !== '') e.className = cls;
    if (text !== '') e.textContent = text;
    return e;
}

/** The chain, when a host answers. Made once; a tool opened from disk may have none to reach. */
let chain: Chain | null = null;
const getChain = (): Chain => (chain ??= createChronikChain());

export function mountRecover(root: HTMLElement): void {
    const draft = { link: '', answer: '', to: '' };
    function draw(): void {
        document.documentElement.lang = lang;
        document.title = say('title');
        root.replaceChildren();
        const other: Lang = lang === 'en' ? 'vi' : 'en';
        const swap = el('button', 'quiet', other === 'vi' ? 'Tiếng Việt' : 'English');
        swap.type = 'button';
        swap.addEventListener('click', () => {
            lang = other;
            draw();
        });
        const link = el('textarea');
        link.rows = 3;
        link.spellcheck = false;
        link.autocapitalize = 'off';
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
        link.addEventListener('input', () => (draft.link = link.value));
        answer.addEventListener('input', () => (draft.answer = answer.value));
        to.addEventListener('input', () => (draft.to = to.value));
        const field = (label: string, input: HTMLElement): HTMLElement => {
            const l = el('label', 'field');
            l.append(el('span', 'label', label), input);
            return l;
        };
        const go = el('button', 'go', say('find'));
        go.type = 'button';
        const out = el('div', 'out');
        const note = (cls: string, text: string): HTMLElement => el('p', cls, text);
        go.addEventListener('click', () => {
            go.disabled = true;
            go.textContent = say('working');
            void run(out, draft, note).finally(() => {
                go.disabled = false;
                go.textContent = say('find');
            });
        });
        const warn = el('ul', 'warn');
        warn.append(el('li', '', say('w1')), el('li', '', say('w2')), el('li', '', say('w3')));
        const head = el('div', 'head');
        head.append(el('h1', '', say('title')), swap);
        root.append(head, el('p', '', say('intro')), warn, field(say('link'), link), field(say('answer'), answer), field(say('to'), to), go, out);
    }
    draw();
}

async function run(out: HTMLElement, draft: { link: string; answer: string; to: string }, note: (cls: string, text: string) => HTMLElement): Promise<void> {
    out.replaceChildren();
    const r = await findGifts(draft.link, draft.answer).catch(() => ({ kind: 'none' as const }));
    if (r.kind === 'none') return void out.append(note('bad', say('none')));
    if (r.kind === 'newer') return void out.append(note('bad', say('newer')));
    if (r.kind === 'answer') return void out.append(note('bad', say('needAnswer')));
    const to = draft.to.trim();
    if (!isValidDestination(to)) return void out.append(note('bad', say('badTo')));
    // A link that names its gifts tells a wrong answer from a right one without asking anybody.
    const found = r.found.filter(f => namedByLink(r.link, f));
    if (found.length === 0) return void out.append(note('bad', say('wrong')));
    const opensAt = r.link.opensAt;
    if (opensAt !== undefined) out.append(note('note', say('when', { time: new Date(opensAt * 1000).toString() })));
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
        row.state.textContent = s.kind === 'funded' ? say('holds', { x: formatXec(s.xecSats, lang) }) + (s.hasToken ? ' ' + say('token') : '') : say(s.kind === 'taken' ? 'taken' : 'empty');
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
            const short = (id: string): string => `${id.slice(0, 8)}…${id.slice(-6)}`;
            const what = el('div', 'does');
            what.append(
                el('p', 'label', say('does')),
                note('state', say('doesXec', { x: formatXec(sum.sentSats, lang), to: sum.to, fee: formatXec(sum.feeSats, lang), n: String(sum.coins) })),
                note('state', sum.token ? say('doesToken', { id: short(sum.token.tokenId), atoms: sum.token.atoms.toString() }) : say('doesNoToken')),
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

const root = typeof document !== 'undefined' ? document.getElementById('recover') : null;
if (root) mountRecover(root);
