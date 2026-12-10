/*
 * The payment request of a big link, in a file of its own: only the giver's piece of the page asks for it, so a
 * receiver's page carries none of it.
 */
import { toHex } from 'ecash-lib';
import { BIG_GIFTS_MAX, PAY_MAX } from './limits';
import { bip21Amount, feeParts, makerOf, payableGifts, roads } from './bip21';
import { STAMP_BIG_ACTION, STAMP_BIG_MAX_OUTPUTS, stampAllScript } from './stamp';
import type { WrapperOffer } from './stamp';
import type { FundLinks, Place } from './types';

/** The 0x13 stamp of a big link as a BIP21 `op_return_raw` value (see `stampOpReturnRaw`). */
export function stampBigOpReturnRaw(wrapper: string): string {
    return toHex(stampAllScript(wrapper, STAMP_BIG_ACTION).bytecode).slice(2);
}

/**
 * The roads for funding the gifts of a big link (more than `PAY_MAX`, at most `BIG_GIFTS_MAX`) with ONE request, and
 * (with `paid`) stamping all of them with one payment of the wrapper's price, the 0x13 stamp:
 * `ecash:<gift 1>?amount=<gift 1>[&op_return_raw=<0x13 marker>&addr=<maker>&amount=<price>]&addr=<gift 2>&amount=<gift 2>…`.
 * The price comes right after the first gift, before the others: a wallet that splits so long a payment into several
 * transactions by itself keeps the marker, the first gift and the price in its first one, so the price is paid once
 * and stamps the gifts of that transaction. Gifts a wallet puts in a later transaction carry no stamp and open in the
 * default wrapper. A top-up for gifts a wallet left out is a request of its own with no marker and no price; a big
 * link's payment is never split by hand.
 *
 * Each gift at least the floor, no address twice, the whole within the cap; with `paid`, the marker, the gifts, the
 * price and the change within `STAMP_BIG_MAX_OUTPUTS`. Without `paid`, no marker and no price.
 *
 * `fee`: the server's fee of the link, in sats (`feeParts`): with the price in its one output, or, with a free wrapper,
 * one output right after the first gift, where the price would stand.
 */
export function bigFundLinks(p: { gifts: readonly { readonly place: Place; readonly sats: bigint }[]; paid?: { readonly wrapper: string; readonly offer: WrapperOffer }; fee?: bigint }): FundLinks {
    if (!Array.isArray(p.gifts) || p.gifts.length <= PAY_MAX || p.gifts.length > BIG_GIFTS_MAX) throw new Error('A big link is more than PAY_MAX gifts, and at most BIG_GIFTS_MAX');
    const gifts = payableGifts(p.gifts);
    const pair = (address: string, sats: bigint): string => `&addr=${address}&amount=${bip21Amount(sats)}`;
    let paid = '';
    const maker = p.paid !== undefined ? makerOf(p.paid.offer, gifts) : null;
    const fee = feeParts(p.fee, p.paid, maker);
    if (p.paid !== undefined) {
        if (gifts.length + 3 + (fee.afterFirst !== '' ? 1 : 0) > STAMP_BIG_MAX_OUTPUTS) throw new Error('Too many gifts for one stamp');
        paid = `&op_return_raw=${stampBigOpReturnRaw(p.paid.wrapper)}${pair(maker!.address, fee.price!)}`;
    }
    paid += fee.afterFirst;
    const [first, ...rest] = gifts;
    return roads(`${first!.address}?amount=${bip21Amount(first!.sats)}${paid}${rest.map(g => pair(g.address, g.sats)).join('')}`);
}
