import { mountStage } from '../stage';
import type { StageHandle, WrapperDef } from '../stage';
import { artBase, artQuery } from '../wrappers/artUrl';
import { isBare } from '../wrappers/shelf';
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
