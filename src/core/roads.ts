import type { FundLinks } from './types';

/*
 * The two small pieces every payment request is built from, in a file that imports nothing at run time: the gift
 * screens read them through `bip21.ts`, and the support page (`ui/support.ts`) reads them here, so that it never
 * pulls the signing library in with them.
 */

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
