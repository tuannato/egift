/*
 * The list of nodes, in a file that imports nothing: the page reads it through `chronik.ts`, and the guard's
 * server reads it from here, so that both ask the same nodes in the same order.
 */

/** The chronik hosts this app may talk to. The CSP's `connect-src` lists exactly these. */
export const CHRONIK_HOSTS: readonly string[] = [
    // Asked in this order. Gift never touches Agora, so a node without the Agora plugin serves it fully.
    'https://chronik1.ecashlive.net',
    'https://chronik.e.cash',
    'https://chronik-native1.fabien.cash',
    'https://chronik-native2.fabien.cash',
    'https://chronik-native3.fabien.cash',
    'https://chronik.pay2stay.com/xec',
];
