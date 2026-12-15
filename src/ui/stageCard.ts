import { mountStage } from '../stage';
import type { StageHandle, WrapperDef } from '../stage';
import { artBase, artQuery, thumbUrl } from '../wrappers/artUrl';
import { isBare, shelfById } from '../wrappers/shelf';
import { lowGraphics } from './calm';
import { paceFrame } from './pace';
import { h } from './dom';
import { ribbon } from './ribbon';

export interface StageCard {
    /** The card: the stage host plus an optional overlay slot. */
    readonly el: HTMLElement;
    /** Null when there is no wrapper or the stage could not start: the frame carries on without it. */
    readonly handle: StageHandle | null;
    /** Where a transparent full-size button may go. Nothing else is ever painted over the stage. */
    readonly overlay: HTMLElement;
    destroy(): void;
}

/**
 * What stands in for a wrapper whose scene is not here: its own still picture, laid over the bare ribbon in its sized
 * frame (`'still'`), or the bare ribbon alone (`'ribbon'`). The ribbon shows until the picture arrives, and stays if
 * the picture cannot be had either.
 */
const STAND_IN = 'still' as 'still' | 'ribbon';

export function prefersReducedMotion(): boolean {
    try {
        return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
        return false;
    }
}

export function stageCard(def: WrapperDef | undefined, opts: { onReveal?: () => void; still?: boolean } = {}): StageCard {
    const host = h('div', { class: 'stage', 'aria-hidden': 'true' });
    const overlay = h('div', { class: 'stage-overlay' });
    const el = h('div', { class: 'stage-card' }, host, overlay);
    let handle: StageHandle | null = null;
    const [w, hh] = def ? def.size : [4, 5];
    host.style.setProperty('aspect-ratio', `${w} / ${hh}`);
    // A wrapper whose scene is not here (the shelf's look of it) has nothing to draw: the bare ribbon stands in, in its frame.
    if (def && !isBare(def)) {
        try {
            handle = mountStage(host, def, {
                assetBase: artBase(def.id),
                assetQuery: artQuery(def.id),
                // Light graphics is the visitor's own ask for the same stillness.
                reducedMotion: opts.still === true || prefersReducedMotion() || lowGraphics(),
                onReveal: opts.onReveal,
                // The time between the frames of its sway: how the page learns that it draws slowly.
                onFrame: paceFrame,
            });
        } catch {
            handle = null;
        }
    }
    if (!handle) {
        host.classList.add('stage--bare');
        host.append(ribbon('bow'));
        // The wrapper's still picture (the one the shop and the picker show), over the ribbon. The lock has none.
        if (def && isBare(def) && STAND_IN === 'still' && shelfById(def.id)) {
            const still = h('img', { class: 'stage-still', src: thumbUrl(def.id), alt: '', decoding: 'async', draggable: 'false' });
            still.addEventListener('error', () => still.remove(), { once: true });
            host.append(still);
        }
    }
    return {
        el,
        handle,
        overlay,
        destroy() {
            try {
                handle?.destroy();
            } catch {
                /* already gone */
            }
        },
    };
}
