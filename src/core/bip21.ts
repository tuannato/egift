import type { FundLinks, Place } from './types';
import { CAP_SATS, DUST_SATS, FLOOR_SATS, PAY_MAX, TOKEN_REQUEST_MAX } from './limits';
import { BATCH_MAX, STAMP_ALL_MAX_OUTPUTS, batchOpReturnRaw, isValidOffer, stampAllOpReturnRaw, stampOpReturnRaw } from './stamp';
import type { WrapperOffer } from './stamp';
import { parseEcashAddress } from './tx';
import { isSoundPlace } from './lock';
import { PROJECT_ADDRESS } from './project';

/**
 * The address a request names for a gift, in its one spelling: `ecash:q…` for a plain gift, `ecash:p…` for a timed
 * one. A request is the one thing here that cannot be taken back: a wallet pays what it is shown. So a place that
 * does not hold together in every part (`isSoundPlace`) is refused, and nothing is drawn.
 */
function payable(place: Place): { address: string; hash: Uint8Array } {
    const parsed = isSoundPlace(place) ? parseEcashAddress(place.address) : null;
    if (parsed === null || parsed.type !== (place.opensAt === undefined ? 'p2pkh' : 'p2sh')) throw new Error('Not a place a gift can be funded at');
    return { address: parsed.address, hash: place.hash };
}

/**
 * `sats` as a BIP21 amount: XEC, exactly two decimals, no grouping, no
 * exponent. `1000n` -> `"10.00"`. Cashtab reads BIP21 `amount` in XEC with a
 * `.` decimal mark; a wrong unit here is a factor of 10^6.
 */
export function bip21Amount(sats: bigint): string {
    if (typeof sats !== 'bigint' || sats <= 0n) throw new Error('The amount must be positive');
    const whole = sats / 100n;
    const cents = sats % 100n;
    return `${whole.toString()}.${cents.toString().padStart(2, '0')}`;
}

/** The roads into Cashtab for one BIP21 URI. `b=1` (go back to the browser afterwards) is a separate road: see `FundLinks`. */
export function roads(bip21: string): FundLinks {
    const app = `https://pay.e.cash/?bip21=${bip21}`;
    return { bip21, web: `https://cashtab.com/#/send?bip21=${bip21}`, app, appBack: `${app}&b=1` };
}

/**
 * The Cashtab roads for paying `sats` to the gift at `place`.
 *
 * Both roads carry the BIP21 URI raw (not percent-encoded): Cashtab Web takes
 * everything after `bip21=` in its hash as-is, and the Cashtab app splits the
 * pay.e.cash URL on `bip21=` and parses the rest with `new URL()`, which fails
 * on an encoded `ecash%3A…`. The URI only holds `[a-z0-9:?=.]`, so it is
 * safe raw in both a hash and a query string.
 */
export function fundLinks(place: Place, sats: bigint): FundLinks {
    const parsed = payable(place);
    if (typeof sats !== 'bigint' || sats < FLOOR_SATS) throw new Error('The amount is under the floor');
    if (sats > CAP_SATS) throw new Error('The amount is over the cap');
    const bip21 = `${parsed.address}?amount=${bip21Amount(sats)}`;
    return roads(bip21);
}

/**
 * The roads for funding a package AND stamping its wrapper in the same
 * transaction: `ecash:<package>?amount=<gift>&op_return_raw=<marker>&addr=<maker>&amount=<price>`,
 * the shape Cashtab's own BIP21 parser reads (the first `amount` is the
 * package's; each further output is `addr` followed at once by its `amount`).
 *
 * `sats` may be as little as the dust limit: that is "pay for the wrapper
 * later", a stamp on a gift that is already funded.
 */
export function stampedFundLinks(p: { place: Place; sats: bigint; wrapper: string; offer: WrapperOffer }): FundLinks {
    const parsed = payable(p.place);
    if (typeof p.sats !== 'bigint' || p.sats < DUST_SATS) throw new Error('The amount is under the dust limit');
    if (p.sats > CAP_SATS) throw new Error('The amount is over the cap');
    const maker = parseEcashAddress(p.offer.payTo);
    if (maker === null || !isValidOffer(p.offer)) throw new Error('Not a valid offer');
    const bip21 = `${parsed.address}?amount=${bip21Amount(p.sats)}&op_return_raw=${stampOpReturnRaw(p.wrapper, parsed.hash)}&addr=${maker.address}&amount=${bip21Amount(p.offer.sats)}`;
    return roads(bip21);
}

/** The gifts of one request as they are paid: each a sound place, at least the floor, no address twice, all within the cap. */
export function payableGifts(list: readonly { readonly place: Place; readonly sats: bigint }[]): { address: string; hash: Uint8Array; sats: bigint }[] {
    const gifts = list.map(g => {
        const parsed = payable(g.place);
        if (typeof g.sats !== 'bigint' || g.sats < FLOOR_SATS) throw new Error('The amount is under the floor');
        if (g.sats > CAP_SATS) throw new Error('The amount is over the cap');
        return { address: parsed.address, hash: parsed.hash, sats: g.sats };
    });
    if (new Set(gifts.map(g => g.address)).size !== gifts.length) throw new Error('A package is listed twice');
    // Gifts at the cap would be more than there is: the whole batch is held to the cap of one gift.
    if (gifts.reduce((sum, g) => sum + g.sats, 0n) > CAP_SATS) throw new Error('The batch is over the cap');
    return gifts;
}

/** The maker's address of a paid wrapper, which must be none of the gifts. */
export function makerOf(offer: WrapperOffer, gifts: readonly { readonly address: string }[]): { address: string } {
    const maker = parseEcashAddress(offer.payTo);
    if (maker === null || !isValidOffer(offer)) throw new Error('Not a valid offer');
    if (gifts.some(g => g.address === maker.address)) throw new Error('The price cannot be paid to a package');
    return maker;
}

/**
 * The server's fee of a guarded link, where one is due, in the payment that funds its gifts: the parts of the request
 * that pay the project (`core/project.ts`). With a paid wrapper whose price goes to the project, ONE output of the price
 * and the fee together, where the price stands (`price`; the stamp asks only that the output pays at least the price,
 * so it still stamps, and no output is added). Otherwise the fee is an output of its own, put right after the first
 * gift (`afterFirst`), where a wallet that splits a long payment keeps it in its first transaction. No fee: nothing.
 */
export function feeParts(fee: bigint | undefined, paid: { readonly offer: WrapperOffer } | undefined, maker: { readonly address: string } | null): { price: bigint | null; afterFirst: string } {
    if (fee !== undefined && (typeof fee !== 'bigint' || fee < 0n)) throw new Error('A fee is never below nought');
    const due = fee !== undefined && fee > 0n ? fee : 0n;
    const project = parseEcashAddress(PROJECT_ADDRESS)!;
    if (paid !== undefined && maker !== null && maker.address === project.address) return { price: paid.offer.sats + due, afterFirst: '' };
    if (due > 0n && due < DUST_SATS) throw new Error('A fee is at least the dust limit');
    return { price: paid !== undefined ? paid.offer.sats : null, afterFirst: due > 0n ? `&addr=${project.address}&amount=${bip21Amount(due)}` : '' };
}

/**
 * The roads for funding several packages with ONE transaction, and (with `paid`) stamping all of them with one
 * payment of the wrapper's price:
 * `ecash:<package 1>?amount=<gift 1>[&op_return_raw=<batch marker>]&addr=<package 2>&amount=<gift 2>…[&addr=<maker>&amount=<price>]`.
 * The order is the one a real Cashtab wallet was seen to keep: the marker, the gifts as listed, the price, its change.
 *
 * Two to `PAY_MAX` gifts, no address twice, each at least the floor of a gift. Without `paid` there is no marker and
 * no price: a free wrapper, or one the giver's wallet owns. The marker: up to nine gifts, the 0x11 batch stamp that
 * names each (byte for byte what it always was); ten or more, the 0x12 stamp that names none and counts for every
 * gift the transaction funds first, in a transaction of at most `STAMP_ALL_MAX_OUTPUTS` outputs (the marker, the
 * gifts, the price and the change: never more here, or the stamp would be written where no page reads it).
 *
 * `fee`: the server's fee of a guarded link, in sats (`feeParts`): with the price in its one output, or, with a free
 * wrapper, one output after the first gift. Left out or nought: the request is what it always was.
 */
export function batchFundLinks(p: { gifts: readonly { readonly place: Place; readonly sats: bigint }[]; paid?: { readonly wrapper: string; readonly offer: WrapperOffer }; fee?: bigint }): FundLinks {
    if (!Array.isArray(p.gifts) || p.gifts.length < 2 || p.gifts.length > PAY_MAX) throw new Error('A batch is two to PAY_MAX gifts');
    const gifts = payableGifts(p.gifts);
    const pair = (address: string, sats: bigint): string => `&addr=${address}&amount=${bip21Amount(sats)}`;
    let tail = '';
    let marker = '';
    const maker = p.paid !== undefined ? makerOf(p.paid.offer, gifts) : null;
    const fee = feeParts(p.fee, p.paid, maker);
    if (p.paid !== undefined) {
        // A fee of its own (a price paid elsewhere than the project) is one output more.
        if (gifts.length + 3 + (fee.afterFirst !== '' ? 1 : 0) > STAMP_ALL_MAX_OUTPUTS) throw new Error('Too many gifts for one stamp');
        marker = `&op_return_raw=${gifts.length <= BATCH_MAX ? batchOpReturnRaw(p.paid.wrapper, gifts.map(g => g.hash)) : stampAllOpReturnRaw(p.paid.wrapper)}`;
        tail = pair(maker!.address, fee.price!);
    }
    const [first, ...rest] = gifts;
    return roads(`${first!.address}?amount=${bip21Amount(first!.sats)}${marker}${fee.afterFirst}${rest.map(g => pair(g.address, g.sats)).join('')}${tail}`);
}

/**
 * The request that pays the server's fee of a guarded link alone, when it was asked for after the gifts were funded:
 * `ecash:<project>?amount=<fee>&addr=<first gift>&amount=<dust>`. The small output to the link's first gift ties the
 * payment to this link: the server takes only payments that pay one of the link's own gifts. What it adds to that gift
 * goes to whoever takes the gift.
 */
export function feeFundLinks(p: { readonly fee: bigint; readonly place: Place }): FundLinks {
    if (typeof p.fee !== 'bigint' || p.fee < DUST_SATS || p.fee > CAP_SATS) throw new Error('Not a fee');
    const gift = payable(p.place);
    const project = parseEcashAddress(PROJECT_ADDRESS)!;
    return roads(`${project.address}?amount=${bip21Amount(p.fee)}&addr=${gift.address}&amount=${bip21Amount(DUST_SATS)}`);
}

/**
 * The Cashtab roads for sending a token to a package:
 * `ecash:<package>?token_id=<id>&token_decimalized_qty=<qty>`.
 *
 * Both values are typed or pasted by a person, so nothing but a token id and
 * a plain decimal number may reach the link: one stray `&addr=` would add an
 * output to someone else. Throws on anything else.
 */
export function tokenFundLinks(p: { place: Place; tokenId: string; qty: string }): FundLinks {
    const parsed = payable(p.place);
    if (typeof p.tokenId !== 'string' || !/^[0-9a-f]{64}$/.test(p.tokenId)) throw new Error('Not a token id');
    if (typeof p.qty !== 'string' || p.qty.length > 30 || !/^\d+(\.\d+)?$/.test(p.qty) || /^[0.]+$/.test(p.qty)) throw new Error('Not a quantity');
    const bip21 = `${parsed.address}?token_id=${p.tokenId}&token_decimalized_qty=${p.qty}`;
    return roads(bip21);
}

/**
 * The roads for sending ONE token to several packages with one transaction:
 * `ecash:<package 1>?token_id=<id>&token_decimalized_qty=<qty 1>&addr=<package 2>&token_decimalized_qty=<qty 2>…`,
 * the shape Cashtab's own BIP21 parser reads and a real Cashtab wallet was seen to send as written (each package
 * its own amount, in order). Such a request carries no XEC amount and no data of ours: the XEC of the gifts, and
 * a wrapper's price, go by their own request (`batchFundLinks`).
 *
 * Two to `TOKEN_REQUEST_MAX` packages, none twice. As with `tokenFundLinks`, nothing but a token id and plain decimal numbers
 * may reach the link. Throws on anything else.
 */
export function batchTokenFundLinks(p: { gifts: readonly { readonly place: Place; readonly qty: string }[]; tokenId: string }): FundLinks {
    if (!Array.isArray(p.gifts) || p.gifts.length < 2 || p.gifts.length > TOKEN_REQUEST_MAX) throw new Error('A token batch is two to TOKEN_REQUEST_MAX gifts');
    if (typeof p.tokenId !== 'string' || !/^[0-9a-f]{64}$/.test(p.tokenId)) throw new Error('Not a token id');
    const gifts = p.gifts.map(g => {
        const parsed = payable(g.place);
        if (typeof g.qty !== 'string' || g.qty.length > 30 || !/^\d+(\.\d+)?$/.test(g.qty) || /^[0.]+$/.test(g.qty)) throw new Error('Not a quantity');
        return { address: parsed.address, qty: g.qty };
    });
    if (new Set(gifts.map(g => g.address)).size !== gifts.length) throw new Error('A package is listed twice');
    const [first, ...rest] = gifts;
    return roads(`${first!.address}?token_id=${p.tokenId}&token_decimalized_qty=${first!.qty}${rest.map(g => `&addr=${g.address}&token_decimalized_qty=${g.qty}`).join('')}`);
}
