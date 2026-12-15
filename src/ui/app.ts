import { rich } from './ecash';
import type { Chain } from '../core';
import { clear, h } from './dom';
import type { Dispose } from './dom';
import type { Ctx, DemoCtx } from './ctx';
import type { GuardSend } from './guardClient';
import { LANGS, LANG_INFO, getLang, hasLang, loadLang, onLangChange, setLang, t } from '../i18n';
import { isInAppBrowser } from './inapp';
import { ribbon } from './ribbon';
import { hasMade } from './session';
import { prefersReducedMotion } from './stageCard';
import { isBusy, onBusyChange } from './busy';
import { mountHome } from './screens/home';
import { guardedLinks, timedGifts } from '../core/gate';
import { readFragment } from '../core/link';
import { fromRescue } from '../core/rescue';
import { ambientLayer } from './ambient';
import { destroyCapsules } from './capsule';
import { startLight } from './light';
import { isOffByHand, isOn, onSoundChange, setOn } from './sound';
import { graphicsAnswered, keepFullGraphics, lowGraphics, onLowGraphicsChange, rereadGraphics, setLowGraphics } from './calm';
import { onSlowPace, paceSettle } from './pace';
import { applyTheme } from './theme';
import { svg } from './dom';
import { startWrapSize } from './wrapSize';
import { dropRulesKey, onRulesEntry, storyHash, storyHome, storyPop, storyStart } from './innerEntry';
import { kindOf, storyPill } from './storyEntry';
import { newerScreen, offerReload, takeReloadMark, type Carry } from './staleBuild';
import { chooseWrapper, chosenWrapper, draft } from './draft';
import { scenesOf } from '../pieces';
import { allHere, capped, need } from '../wrappers/scenes';
import type { PackageLink } from '../core';

/**
 * How long a gift's screen, or the create step, waits for the scenes it draws once its own piece is here. The heavy
 * piece takes far longer, so this almost never binds; past it the screen is drawn anyway, each wrapper whose scene is
 * not here in the shelf's look of it (`wrappers/scenes.ts`), and nothing is drawn again when the scene comes later.
 */
const SCENE_WAIT_MS = 3000;
let sceneWait = SCENE_WAIT_MS;
/** For tests only: how long a screen waits for its scenes (`null`: as the page does). */
export function setSceneWaitForTests(ms: number | null): void {
    sceneWait = ms ?? SCENE_WAIT_MS;
}

/** `newer`: a gift link that carries something only a later page knows (`readFragment`). */
type Route = { kind: 'home' } | { kind: 'create' } | { kind: 'created' } | { kind: 'package'; link: PackageLink | null | 'newer' };

function hasFragment(): boolean {
    return location.hash.length > 1;
}

/** With no gift link in the address bar the page is the shop; the create screen is one step in, and Back returns from it. */
function chooseRoute(): Route {
    if (hasFragment()) return { kind: 'package', link: linkFromHash(location.hash) };
    return (history.state as { gift?: string } | null)?.gift === 'create' ? { kind: 'create' } : { kind: 'home' };
}

async function copyText(text: string): Promise<boolean> {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        return false;
    }
}

/** The screens beyond the shop. Given whole (tests), or as a way to fetch them: then a screen is shown once they have arrived. */
export interface Screens {
    mountCreate(root: HTMLElement, ctx: Ctx): Dispose;
    mountCreated(root: HTMLElement, ctx: Ctx): Dispose;
    mountPackage(root: HTMLElement, ctx: Ctx, link: PackageLink | null | 'newer'): Dispose;
}
/** The giver's screens: the create step and the screen after it. */
export type GiverScreens = Pick<Screens, 'mountCreate' | 'mountCreated'>;
/** A gift's recipient's screen. */
export type ReceiverScreens = Pick<Screens, 'mountPackage'>;
/** A way to fetch the screens, asked for by who needs them: a gift's recipient is never made to fetch the giver's. */
export interface ScreenLoader {
    (role: 'giver'): Promise<GiverScreens>;
    (role: 'receiver'): Promise<ReceiverScreens>;
}
export type ScreenSource = Screens | ScreenLoader;

/** What may trail a pasted link: anything outside a link's own letters, written plainly or percent-encoded. */
const TAIL = /(?:%[0-9A-Fa-f]{2}|[^A-Za-z0-9_\-%])+$/;
/** A percent-escape of a letter, a digit, `-` or `_`. */
const OWN = /%(?:3[0-9]|4[1-9A-F]|5[0-9AF]|6[1-9A-F]|7[0-9A]|2D)/i;
/** Longer than any link a person pastes into a sentence: beyond it the fragment is read once, as it is. */
const TAIL_MOST = 1100;

function linkFromHash(hash: string): PackageLink | null | 'newer' {
    try {
        // A giver's rescue line in the address bar is the root link it holds: a plain shared link.
        let r = readFragment(fromRescue(hash));
        // A link pasted into a sentence often arrives with what stood after it (a full stop, a bracket, a space).
        // None of these can end a link, so a fragment that reads as nothing is read once more without them.
        if (r.kind === 'none' && hash.length <= TAIL_MOST) {
            const bare = hash.replace(TAIL, '');
            // An escape that stands for one of a link's own letters is part of the link, not of the sentence.
            if (bare !== hash && !OWN.test(hash.slice(bare.length))) {
                r = readFragment(fromRescue(bare));
                // It opened without them: the address bar is given the link that opened, so that what is copied or
                // shared from it is that link. In place: no new entry, no reload, no `hashchange`.
                if (r.kind === 'link' && location.hash === hash) {
                    try {
                        // A fragment alone keeps the path and the query as they are.
                        history.replaceState(history.state, '', bare);
                    } catch {
                        // The link opens all the same.
                    }
                }
            }
        }
        // Made by a newer page: said as that, and never read as far as this page can.
        if (r.kind !== 'link') return r.kind === 'newer' ? 'newer' : null;
        // A guarded link (`core/guard`): its secret opens sealed keys kept by the guard and is the root of no gift.
        // With guarded links switched off (`core/gate.ts`) it is said as "newer", never looked under for gifts; on,
        // the gift's screens hand it to the piece that asks the guard (`screens/package.ts`).
        if (r.link.guarded !== undefined) return guardedLinks() ? r.link : 'newer';
        // The root of a big link (`rootCount`) has no screen on this page yet: said as "newer", never opened as a
        // link of nine gifts.
        if (r.link.rootCount !== undefined) return 'newer';
        // A timed gift while timed gifts are switched off (`core/gate.ts`): refused here, before any screen is
        // fetched, like a link that cannot be read.
        return r.link.opensAt !== undefined && !timedGifts() ? null : r.link;
    } catch {
        return null;
    }
}

/**
 * `guard`: the road to the guard of guarded links. Left out, it is the page's own (`guardClient.ts`), fetched the
 * first time something is asked of the guard: a visitor who never meets a guarded link never carries it.
 */
export function startApp(root: HTMLElement, chain: Chain, demo: DemoCtx | undefined, screens: ScreenSource, guard?: GuardSend): () => void {
    let route: Route = chooseRoute();
    // A page that opens fresh (a reload, a tab the system put away and brought back) has no rules page open: an entry
    // left from one is the create step's own again, so that one Back is one step.
    dropRulesKey();
    // Nor a story's sheet: its entry, if one is in front, is stepped back out.
    storyStart();
    // A page opened by the reload offered when a newer page is out (`staleBuild.ts`): on the create step, the wrapper
    // and look chosen before it are put back.
    const carried = takeReloadMark();
    if (carried !== null && route.kind === 'create') {
        chooseWrapper(carried.wrapper);
        if (draft.wrapper === carried.wrapper) draft.recipe = carried.recipe;
    }
    if (import.meta.env.DEV && demo) {
        const first = demo.first ?? null;
        route = first === 'created' ? { kind: 'created' } : first === 'create' ? { kind: 'create' } : chooseRoute();
        // Opened straight on the create step: its history entry says so, as a press in the shop would have, so that Back
        // from a page inside it (its rules) comes back to it.
        if (first === 'create' && !hasFragment()) history.replaceState({ ...((history.state as Record<string, unknown> | null) ?? {}), gift: 'create' }, '');
    }
    let dispose: Dispose = () => {};

    const ctx: Ctx = {
        chain,
        guard: guard ?? ((op, body, wait) => import('./guardClient').then(m => m.fetchSend(op, body, wait))),
        demo,
        nav: {
            toHome() {
                // A page inside the create step (its rules) has an entry of its own in front: Back takes it out first, then
                // the way home goes on from the create step's own entry.
                if (onRulesEntry()) {
                    window.addEventListener('popstate', () => ctx.nav.toHome(), { once: true });
                    return history.back();
                }
                // A story's entry, or a step back out of one still on its way, comes first: the way home goes on once it
                // has come, so that the late step cannot bring a gift back over the home page.
                if (storyHome(() => ctx.nav.toHome())) return;
                const st = history.state as { gift?: string; from?: string } | null;
                // The create screen was one step into the shop: go back out of it, so no dead entry is left behind.
                if (!hasFragment() && st?.gift === 'create' && st.from === 'shop') history.back();
                // A gift's address carries its wrapper as the path; the shop's own address is the root.
                else if (hasFragment() || st?.gift) history.replaceState(null, '', '/' + location.search);
                route = { kind: 'home' };
                render();
            },
            toCreate() {
                // One step into the shop: Back comes out again. The address itself does not change.
                if (hasFragment()) history.replaceState({ gift: 'create' }, '', '/' + location.search);
                else if ((history.state as { gift?: string } | null)?.gift !== 'create') history.pushState({ gift: 'create', from: 'shop' }, '', location.pathname + location.search);
                route = { kind: 'create' };
                render();
            },
            toCreated() {
                route = hasMade() ? { kind: 'created' } : { kind: 'create' };
                render();
            },
        },
    };

    /**
     * The mark is the way home. From the shop it goes there at once; from a
     * gift being made, a gift just made or a gift being opened it asks first,
     * in a small panel under itself, and says what leaving means there.
     */
    function brand(): HTMLElement {
        const ask = h('div', { class: 'leave', role: 'group', hidden: true });
        const close = (): void => {
            ask.hidden = true;
            ask.replaceChildren();
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('keydown', onKey, true);
        };
        const outside = (e: Event): void => {
            if (!wrap.contains(e.target as Node)) close();
        };
        const onKey = (e: KeyboardEvent): void => {
            if (e.key !== 'Escape') return;
            close();
            mark.focus();
        };
        const mark = h(
            'button',
            {
                type: 'button',
                class: 'wordmark',
                'aria-label': t('app.home'),
                onclick: () => {
                    // Not while a take or a move is in flight.
                    if (isBusy()) return;
                    if (!ask.hidden) return close();
                    if (route.kind === 'home') return ctx.nav.toHome();
                    const why = route.kind === 'create' ? t('app.leave.create') : route.kind === 'created' ? t('app.leave.created') : t('app.leave.package');
                    const stay = h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => (close(), mark.focus()) }, t('app.leave.stay'));
                    const go = h('button', { type: 'button', class: 'btn btn-primary btn-small', onclick: () => (close(), ctx.nav.toHome()) }, t('app.home'));
                    ask.replaceChildren(h('p', { class: 'leave-why' }, why), h('div', { class: 'leave-row' }, stay, go));
                    ask.hidden = false;
                    document.addEventListener('pointerdown', outside, true);
                    document.addEventListener('keydown', onKey, true);
                    stay.focus();
                },
            },
            ribbon('bow'),
            h('span', { class: 'wordmark-name', 'aria-hidden': 'true' }, t('app.name')),
        );
        const wrap = h('div', { class: 'brand' }, mark, ask);
        return wrap;
    }

    /**
     * The gear: what a visitor may set. Light graphics first (not offered to a person whose system already asks
     * for less motion: the page is still for them whatever it says), then every language the page speaks, English
     * first, then by the two-letter tag each is listed under. Each name is written in its own language.
     */
    let backToGear = false;
    function settings(): HTMLElement {
        const cur = getLang();
        const list = h('div', { class: 'lang-list', role: 'listbox', 'aria-label': t('app.lang.label') });
        const menu = h('div', { class: 'lang-menu', id: 'settings-menu', role: 'group', 'aria-label': t('app.settings.label'), hidden: true });
        const pick = h(
            'button',
            {
                type: 'button',
                class: 'lang lang-pick',
                // A plain disclosure: what opens is a group (a switch, then a list), not a menu of commands.
                'aria-controls': 'settings-menu',
                'aria-expanded': 'false',
                'aria-label': t('app.settings.label'),
                // A change remounts the page: not while a take or a move is in flight.
                disabled: isBusy(),
            },
            svg('svg', { viewBox: '0 0 24 24', width: '22', height: '22', 'aria-hidden': 'true' }, svg('path', { d: 'M10.1 4.9L10.4 2.5L13.6 2.5L13.9 4.9L15.7 5.7L17.5 4.2L19.8 6.5L18.3 8.3L19.1 10.1L21.5 10.4L21.5 13.6L19.1 13.9L18.3 15.7L19.8 17.5L17.5 19.8L15.7 18.3L13.9 19.1L13.6 21.5L10.4 21.5L10.1 19.1L8.3 18.3L6.5 19.8L4.2 17.5L5.7 15.7L4.9 13.9L2.5 13.6L2.5 10.4L4.9 10.1L5.7 8.3L4.2 6.5L6.5 4.2L8.3 5.7z' }), svg('circle', { cx: '12', cy: '12', r: '2.9' })),
        );
        if (!prefersReducedMotion()) {
            const low = lowGraphics();
            menu.append(
                h(
                    'button',
                    {
                        type: 'button',
                        class: 'lang-item gfx',
                        role: 'switch',
                        'aria-checked': String(low),
                        onclick: () => {
                            close();
                            if (isBusy()) return;
                            // The page is painted again, as for a change of language: every scene in view is mounted the new way.
                            backToGear = true;
                            setLowGraphics(!low);
                        },
                    },
                    h('span', { class: 'gfx-text' }, h('span', { class: 'lang-name' }, t('gfx.name')), h('span', { class: 'gfx-hint' }, t('gfx.hint'))),
                    h('span', { class: 'gfx-knob', 'aria-hidden': 'true' }),
                ),
            );
        }
        menu.append(h('div', { class: 'lang-head', 'aria-hidden': 'true' }, t('app.lang.label')), list);
        const close = (): void => {
            if (menu.hidden) return;
            menu.hidden = true;
            pick.setAttribute('aria-expanded', 'false');
            document.removeEventListener('pointerdown', outside, true);
            document.removeEventListener('keydown', onKey, true);
        };
        const outside = (e: Event): void => {
            if (!(e.target instanceof Node) || (!menu.contains(e.target) && !pick.contains(e.target))) close();
        };
        const onKey = (e: KeyboardEvent): void => {
            if (e.key !== 'Escape') return;
            close();
            pick.focus();
        };
        pick.addEventListener('click', () => {
            if (isBusy()) return;
            if (!menu.hidden) return close();
            menu.hidden = false;
            pick.setAttribute('aria-expanded', 'true');
            document.addEventListener('pointerdown', outside, true);
            document.addEventListener('keydown', onKey, true);
            // The first thing in the menu takes the hand: the switch, or the language in use where there is no switch.
            (menu.querySelector('.gfx, [aria-selected="true"]') as HTMLElement | null)?.focus();
        });
        for (const l of LANGS) {
            list.append(
                h(
                    'button',
                    {
                        type: 'button',
                        class: 'lang-item',
                        role: 'option',
                        lang: l,
                        'data-lang': l,
                        'aria-selected': String(l === cur),
                        onclick: () => {
                            close();
                            if (isBusy()) return;
                            // A language that is here changes the page at once; one that is not is fetched first.
                            if (hasLang(l)) setLang(l);
                            else void loadLang(l).then(() => (isBusy() ? undefined : setLang(l)), () => {});
                        },
                    },
                    h('span', { class: 'lang-tag' }, LANG_INFO[l].tag),
                    h('span', { class: 'lang-name' }, LANG_INFO[l].name),
                ),
            );
        }
        return h('div', { class: 'langs' }, pick, menu);
    }

    /** The in-app browser notice was closed by hand (the one shown after a gift is created cannot be). */
    let inAppClosed = false;
    /**
     * Inside another app's browser. On a package: copy the full link and leave
     * (intended). Before creating: leave first; the copy is the page address,
     * which carries no secret. After creating: the key exists only in this
     * tab, so never suggest leaving before the link is saved.
     */
    function inAppBanner(r: Route): HTMLElement | null {
        if (!isInAppBrowser()) return null;
        if (r.kind === 'created') return h('div', { class: 'banner warning', role: 'note' }, h('p', null, t('app.inapp.created')));
        // Closed by hand: it stays closed for as long as this page is open. Nothing is kept, so a reload shows it again.
        if (inAppClosed) return null;
        const note = h('span', { class: 'small', role: 'status' });
        const onCreate = r.kind === 'create' || r.kind === 'home';
        const banner: HTMLElement = h(
            'div',
            { class: 'banner banner--closable warning', role: 'note' },
            h(
                'button',
                {
                    type: 'button',
                    class: 'banner-close',
                    'aria-label': t('app.inapp.close'),
                    onclick: () => {
                        inAppClosed = true;
                        (banner.closest('.banner-wrap') ?? banner).remove();
                    },
                },
                svg('svg', { viewBox: '0 0 24 24', width: '18', height: '18', 'aria-hidden': 'true', focusable: 'false' }, svg('path', { d: 'M6 6l12 12M18 6L6 18' })),
            ),
            h('p', null, onCreate ? t('app.inapp.create') : t('app.inapp')),
            h(
                'button',
                {
                    type: 'button',
                    class: 'btn btn-secondary btn-small',
                    onclick: () => {
                        void copyText(onCreate ? location.origin + '/' : location.href).then(ok => {
                            note.textContent = ok ? t('link.copied') : t('link.copyfail');
                        });
                    },
                },
                onCreate ? t('app.inapp.create.copy') : t('app.inapp.copy'),
            ),
            note,
        );
        return banner;
    }

    /**
     * The page found that it draws slowly (pace.ts) and offers light graphics: once, in words, with both answers
     * as plain buttons, because either is kept (calm.ts) and the question is not put again. It stands where the
     * notices stand, under the bar, over nothing that is pressed: only in the shop and where a gift is made, never
     * on a gift's own screens (its place there belongs to what the gift has to say) and never while a gift is being
     * taken home. A notice about another app's browser comes first; the offer waits for a later paint.
     */
    let offer: 'none' | 'showing' | 'answered' = 'none';
    function offerBanner(r: Route): HTMLElement | null {
        // Answered meanwhile in the gear: the question is settled.
        if (offer === 'showing' && graphicsAnswered()) offer = 'answered';
        if (offer !== 'showing' || (r.kind !== 'home' && r.kind !== 'create') || isBusy()) return null;
        const leave = (): void => {
            offer = 'answered';
            (banner.closest('.banner-wrap') ?? banner).remove();
            // The button pressed is gone: the hand goes to the gear, where the choice lives.
            root.querySelector<HTMLElement>('.lang-pick')?.focus({ preventScroll: true });
        };
        // The sentence is put in once the note is on the page, so that it is read out.
        const words = h('p', { role: 'status' });
        const banner: HTMLElement = h(
            'div',
            { class: 'banner gfx-offer', role: 'region', 'aria-label': t('gfx.name') },
            words,
            h(
                'div',
                { class: 'gfx-offer-btns' },
                h(
                    'button',
                    {
                        type: 'button',
                        class: 'btn btn-secondary btn-small gfx-offer-yes',
                        disabled: isBusy(),
                        onclick: () => {
                            if (isBusy()) return;
                            // Chosen already (the gear, a moment ago): nothing is left to paint.
                            if (lowGraphics()) return leave();
                            offer = 'answered';
                            // The page is painted again; the hand is put on the gear, where this is undone.
                            backToGear = true;
                            setLowGraphics(true);
                        },
                    },
                    t('gfx.offer.yes'),
                ),
                h(
                    'button',
                    {
                        type: 'button',
                        class: 'btn btn-secondary btn-small',
                        onclick: () => {
                            keepFullGraphics();
                            leave();
                        },
                    },
                    t('gfx.offer.no'),
                ),
            ),
        );
        queueMicrotask(() => {
            words.textContent = t('gfx.offer');
        });
        return banner;
    }
    /** The page draws slowly. The offer is put in place without painting the page again: nothing under way is lost. */
    function onSlow(): void {
        if (offer !== 'none') return;
        // Another tab may have answered since this one read the choice.
        rereadGraphics();
        if (graphicsAnswered() || prefersReducedMotion()) {
            offer = 'answered';
            return;
        }
        offer = 'showing';
        if (root.querySelector('.banner-wrap')) return;
        const banner = offerBanner(route);
        if (banner) root.querySelector('.topbar')?.after(h('div', { class: 'banner-wrap' }, banner));
    }

    /**
     * The speaker in the bar. It shows whether sound is on — off when the page
     * arrives, on once the capsule has been touched — and switches it by hand.
     */
    let offSound: () => void = () => {};
    function soundToggle(): HTMLElement {
        const wave = svg('path', { class: 'sound-wave', d: 'M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12' });
        const cross = svg('path', { class: 'sound-cross', d: 'M16.5 9.5l5 5M21.5 9.5l-5 5' });
        const icon = svg('svg', { viewBox: '0 0 24 24', width: '22', height: '22', 'aria-hidden': 'true' }, svg('path', { d: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4z' }), wave, cross);
        const btn = h('button', { type: 'button', class: 'sound' }, icon);
        const show = (): void => {
            btn.setAttribute('aria-pressed', String(isOn()));
            btn.setAttribute('aria-label', isOn() ? t('sound.on') : isOffByHand() ? t('sound.muted') : t('sound.off'));
        };
        show();
        btn.addEventListener('click', () => setOn(!isOn()));
        offSound();
        offSound = onSoundChange(show);
        return btn;
    }

    const wrapSize = startWrapSize();

    let first = true;
    function render(): void {
        // A screen change cross-fades where the browser can, never with reduced motion and never on the first paint.
        const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
        // Not on a phone either: the fade takes a picture of the whole page, twice, and a phone has little room for it.
        const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
        if (!first && !touch && typeof doc.startViewTransition === 'function' && !prefersReducedMotion() && !lowGraphics() && document.visibilityState === 'visible') {
            // The page must change even if the browser never runs the transition's callback: paint at most once, whichever comes first.
            let painted = false;
            const once = () => {
                if (painted) return;
                painted = true;
                paint();
            };
            try {
                // A transition the browser skips (another one started) rejects its promises: that is no error here.
                const vt = doc.startViewTransition(once) as { ready?: Promise<unknown>; finished?: Promise<unknown>; updateCallbackDone?: Promise<unknown> } | undefined;
                for (const p of [vt?.ready, vt?.finished, vt?.updateCallbackDone]) p?.catch(() => {});
                setTimeout(once, 300);
                return;
            } catch {
                /* fall through */
            }
        }
        first = false;
        paint();
    }

    function paint(): void {
        // The styles rest the page's own endless motion under this word.
        if (lowGraphics()) document.documentElement.setAttribute('data-gfx', 'low');
        else document.documentElement.removeAttribute('data-gfx');
        wrapSize.apply();
        dispose();
        dispose = () => {};
        destroyCapsules();
        clear(root);
        root.append(ambientLayer());
        const banner = inAppBanner(route) ?? offerBanner(route);
        // What the frames said while the page was being put together says nothing of the machine.
        paceSettle(2000);
        const main = h('main', { class: 'main', id: 'main' });
        if (import.meta.env.DEV && demo) root.append(h('div', { class: 'demo-strip', role: 'note' }, h('span', null, t('app.demo'))));
        root.append(
            h(
                'div',
                { class: 'shell' },
                h(
                    'header',
                    { class: 'topbar' },
                    brand(),
                    h('div', { class: 'topbar-tools' }, soundToggle(), settings()),
                ),
                wrapSize.button(),
                banner ? h('div', { class: 'banner-wrap' }, banner) : null,
                main,
                // On a gift's screen, "What is eCash?" stands in the frame beside it, hidden until the screen shows it.
                ...(route.kind === 'package' && typeof route.link === 'object' && route.link !== null ? storyPill(kindOf(route.link)) : []),
                h(
                    'footer',
                    { class: 'footer' },
                    h('p', null, t('app.footer.1')),
                    h('p', null, t('app.footer.2')),
                    // A link only where the page speaks for itself (the shop, the form). The screens that show a gift — where a
                    // stranger's words stand, and where a scam would be staged — carry no link, with one exception allowed
                    // by the owner: the line under an opened gift's XEC amount (`aboutXec` in `ecash.ts`), whose word eCash
                    // goes to e.cash. That address is fixed in code; nothing from a gift link, its wish or the chain can
                    // change it, and it is never built from anyone's text.
                    h('p', { class: 'footer-tag' }, ...(route.kind === 'home' || route.kind === 'create' ? rich('app.footer.3') : [t('app.footer.3')])),
                ),
            ),
        );
        window.scrollTo?.(0, 0);
        const r = route;
        root.dataset.screen = r.kind;
        // A screen with a wrapper on stage dresses the page itself (`plate`); the others start from the neutral glass.
        applyTheme(undefined);
        // There is no page to end with a footer: its three lines close the capsule instead.
        const tuck = (): void => {
            const foot = root.querySelector('.footer');
            const inner = main.querySelector('.cap-inner');
            if (foot && inner) inner.append(foot);
        };
        const show = (s: Screens): Dispose => (r.kind === 'created' ? s.mountCreated(main, ctx) : r.kind === 'package' ? s.mountPackage(main, ctx, r.link) : s.mountCreate(main, ctx));
        // The scenes this screen draws (`pieces.ts`), fetched beside its piece. The screen after Create asks for none and
        // never waits: the gift it holds is only in this page.
        const scenes = r.kind === 'home' ? [] : scenesOf(r.kind === 'create' ? { kind: 'create', wrapper: chosenWrapper() } : r);
        void need(scenes);
        /** The scenes, waited for at most `SCENE_WAIT_MS`; never a failure. */
        const scenesIn = (): Promise<unknown> => (allHere(scenes) ? Promise.resolve() : capped(need(scenes), sceneWait));
        if (r.kind === 'home') dispose = mountHome(main, ctx);
        else if (typeof screens !== 'function' && allHere(scenes)) dispose = show(screens);
        else {
            // The screens are on their way: a line says so, and a failed fetch can be tried again.
            let gone = false;
            let inner: Dispose = () => {};
            const fetchThem = (): void => {
                clear(main);
                // In the middle of the screen: the bow of the page's name, the words, and a thin bar that moves (it stands
                // still where motion is not wanted, and with light graphics). A gift is being opened only where the
                // address holds one: the create step says that it is loading.
                main.append(h('section', { class: 'screen screen-wait' }, ribbon('bow'), h('p', { class: 'loading', role: 'status' }, t(r.kind === 'package' ? 'app.opening' : 'app.loading')), h('div', { class: 'wait-bar', 'aria-hidden': 'true' })));
                const piece = <T>(role: 'receiver' | 'giver'): Promise<T> => (typeof screens === 'function' ? (role === 'receiver' ? screens('receiver') : screens('giver')) : Promise.resolve(screens)) as Promise<T>;
                const ready: Promise<() => Dispose> =
                    r.kind === 'package'
                        ? Promise.all([piece<ReceiverScreens>('receiver'), scenesIn()]).then(([s]) => () => s.mountPackage(main, ctx, r.link))
                        : Promise.all([piece<GiverScreens>('giver'), scenesIn()]).then(([s]) => () => (r.kind === 'created' ? s.mountCreated(main, ctx) : s.mountCreate(main, ctx)));
                ready.then(
                    mount => {
                        if (gone) return;
                        clear(main);
                        inner = mount();
                        tuck();
                    },
                    err => {
                        if (gone) return;
                        // A newer page may be out (`staleBuild.ts`): the wait stands while the site is asked. Never on the
                        // screen after Create, whose made gift is only in this page; on the create step the form never
                        // drew, so nothing typed is lost, and the wrapper chosen in the shop is carried across.
                        const carry: Carry | undefined = r.kind === 'create' ? { wrapper: draft.wrapper, recipe: draft.recipe } : undefined;
                        void (r.kind === 'created' ? Promise.resolve(false) : offerReload(err)).then(newer => {
                            if (gone) return;
                            clear(main);
                            main.append(
                                newer
                                    ? newerScreen({ gift: r.kind === 'package' && typeof r.link === 'object' && r.link !== null, ...(carry && carry.wrapper !== '' ? { carry } : {}) })
                                    : h(
                                          'section',
                                          { class: 'screen screen-wait' },
                                          h('p', { class: 'warning' }, t('pkg.neterr')),
                                          h('button', { type: 'button', class: 'btn btn-secondary', onclick: fetchThem }, t('common.retry')),
                                      ),
                            );
                        });
                    },
                );
            };
            fetchThem();
            dispose = () => {
                gone = true;
                inner();
            };
        }
        tuck();
        // The switch in the gear painted the page again: the hand is put back on the gear, not left on nothing.
        if (backToGear) {
            backToGear = false;
            root.querySelector<HTMLElement>('.lang-pick')?.focus({ preventScroll: true });
        }
    }

    const onHash = () => {
        // A story's sheet and its history entry: what is its own is not the page's (`innerEntry.ts`).
        if (storyHash()) return;
        // The created screen holds the only copy of a key: Back and a cleared fragment never take it away.
        route = hasFragment() ? { kind: 'package', link: linkFromHash(location.hash) } : hasMade() ? { kind: 'created' } : chooseRoute();
        render();
    };
    /** Back or Forward between the shop and the create screen: the address is the same, only the history entry differs. */
    const onPop = () => {
        if (storyPop()) return;
        if (hasFragment()) return; // a gift link: `hashchange` handles it
        // Forward onto the rules page's entry where there is no such page now (the link was made plain in between):
        // the step is taken back, so that the next Back is not a press that changes nothing.
        if (onRulesEntry())
            queueMicrotask(() => {
                if (onRulesEntry() && document.querySelector('.guard-rules-on') === null) history.back();
            });
        // A gift made in this tab and not yet left behind: its screen is the only way back to its key.
        const next: Route = hasMade() && (route.kind === 'created' || route.kind === 'package') ? { kind: 'created' } : chooseRoute();
        if (next.kind === route.kind) return;
        route = next;
        render();
    };
    startLight();
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onPop);
    const offLang = onLangChange(render);
    const offGfx = onLowGraphicsChange(render);
    const offBusy = onBusyChange(() => {
        for (const b of root.querySelectorAll<HTMLButtonElement>('.lang, .gfx-offer-yes')) b.disabled = isBusy();
        paceSettle(1000);
    });
    // A scroll, or the tab coming back: frames come unevenly for a moment, whatever the machine.
    const settle = (): void => paceSettle(1000);
    document.addEventListener('scroll', settle, { passive: true, capture: true });
    document.addEventListener('visibilitychange', settle);
    const offSlow = onSlowPace(onSlow);
    render();
    // Development stills: `?demo&slow` shows the offer at once.
    if (import.meta.env.DEV && demo?.params.has('slow')) onSlow();
    return () => {
        window.removeEventListener('hashchange', onHash);
        window.removeEventListener('popstate', onPop);
        offSound();
        offLang();
        offGfx();
        document.documentElement.removeAttribute('data-gfx');
        wrapSize.stop();
        offBusy();
        offSlow();
        document.removeEventListener('scroll', settle, { capture: true });
        document.removeEventListener('visibilitychange', settle);
        dispose();
        destroyCapsules();
    };
}
