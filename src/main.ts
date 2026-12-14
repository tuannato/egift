import './styles/fonts.css';
import './styles/frame.css';
import './styles/theatre.css';
import './styles/capsule.css';
import './styles/home.css';
import { fetchOnce } from './fetchOnce';
import { lazyChain } from './lazyChain';
import { initLang, loadLang } from './i18n';
import { startApp, type GiverScreens, type ReceiverScreens, type Screens } from './ui/app';
import { sparesData } from './ui/thrifty';
import type { DemoCtx } from './ui/ctx';
import { setTokenIconSource } from './ui/tokens';

const DEMO_ICON = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="#c9a24a"/><circle cx="32" cy="32" r="18" fill="none" stroke="#3a2a08" stroke-width="6"/></svg>');

/** The heavy piece (`src/heavy.ts`), fetched once. A fetch that failed is forgotten, so the next ask tries again. */
const loadHeavy = fetchOnce(() => import('./heavy'));
/**
 * The giver's screens (the create step and the screen after it), fetched through the heavy piece once it is here. A
 * fetch that failed is forgotten; one that arrived is kept for the life of the page, so a gift that was made (only
 * these screens make one) never waits for them again.
 */
const loadGiver = fetchOnce((): Promise<GiverScreens> => loadHeavy().then(m => m.giver()));

/** The screens a route asks for: a gift's recipient is given the heavy piece alone, never the giver's screens. */
function loadScreens(role: 'giver'): Promise<GiverScreens>;
function loadScreens(role: 'receiver'): Promise<ReceiverScreens>;
function loadScreens(role: 'giver' | 'receiver'): Promise<GiverScreens | ReceiverScreens> {
    return role === 'giver' ? loadGiver() : loadHeavy();
}

// A gift link, or a visit that was on the create step, needs the heavy piece at once: its fetch starts here, before
// the language is waited for, so the two travel together. The create step asks for its own screens too, which come
// after the heavy piece, through it.
const onCreate = location.hash.length <= 1 && (history.state as { gift?: string } | null)?.gift === 'create';
const needsHeavy = location.hash.length > 1 || onCreate;
if (onCreate) void loadGiver().catch(() => {});
else if (needsHeavy) void loadHeavy().catch(() => {});

// The page's language is fetched before anything is drawn (English is already here). If it cannot be fetched, English stands in.
await loadLang(initLang()).catch(() => {});

// The page does not zoom: not on a double tap (the stylesheet's `touch-action`), not on a pinch. Safari reports a
// pinch as a gesture of its own and ignores the viewport's word on it, so it is declined here.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    document.addEventListener(type, e => e.preventDefault(), { passive: false });
}

const root = document.getElementById('app');
if (root) {
    const params = new URLSearchParams(location.search);
    if (import.meta.env.DEV && params.has('demo')) {
        // Development only: pretend money, no network. None of this is in a production build.
        const [{ createDemoChain }, { prepareDemo }, receiver, given] = await Promise.all([import('./core/chain/demo'), import('./ui/demo'), loadHeavy(), loadGiver()]);
        const screens: Screens = { mountPackage: receiver.mountPackage, mountCreate: given.mountCreate, mountCreated: given.mountCreated };
        const d = createDemoChain();
        // No request leaves a demo page: token icons are a stand-in drawn here.
        setTokenIconSource(() => DEMO_ICON);
        const first = prepareDemo(d, params);
        const demo: DemoCtx = { chain: d, params, first: first === 'created' || first === 'create' ? first : null };
        // The listening room: the dev server only, and only when asked for.
        if (params.has('listen')) void import('./ui/listen').then(m => m.mountListen(root));
        else startApp(root, d, demo, screens);
    } else {
        // A visit to the shop does not fetch the heavy piece ahead of time: most visitors only look, and it is well
        // over a megabyte. It is fetched, and the giver's screens after it, at the first sign that a gift will be made (a wrapper tried on, a press on
        // the button that goes to the create step), unless the browser says its person saves data: then it waits
        // until it is needed.
        if (!needsHeavy && !sparesData()) {
            const intent = (e: Event): void => {
                const at = e.target instanceof Element ? e.target.closest('.door-btn, .home-go') : null;
                if (!at) return;
                document.removeEventListener('click', intent, true);
                void loadGiver().catch(() => {});
            };
            // A click, not a touch: a finger that lands on a wrapper to scroll the shelf is not a sign of anything.
            document.addEventListener('click', intent, true);
        }
        startApp(root, lazyChain(() => loadHeavy().then(m => m.createChronikChain())), undefined, loadScreens);
    }
}
