/*
 * What the screens that fund a gift add for a timed one, and the one quiet note about the recovery file.
 *
 * A timed gift is funded as one only while its lock time is still at least ten minutes away by a clock the giver
 * did not set. Later than that (or past it) the money would not be held as the giver meant, so nothing is asked to
 * be paid: the giver makes the gift again, with a new time and a new link.
 */
import { t } from '../i18n';
import { h } from './dom';
import { fold } from './layout';
import { FUND_MARGIN_SECONDS, aroundLine, fmtWhen, trustedClock } from './timed';
import type { Now } from './timed';

export interface TimedFunding {
    /** What the time is, in the two lines every screen says, and until when to fund. */
    readonly note: HTMLElement;
    /** Why nothing can be funded now: too late, or the time could not be checked. Hidden while all is well. */
    readonly warn: HTMLElement;
    /** May a request to pay go out at this very moment? Asked inside the press itself, so it does not wait for anything. */
    ok(): boolean;
    /** What `funded` answers may have changed: the warning is drawn again. */
    refresh(): void;
    stop(): void;
}

/** `funded`: the gift already holds ALL that was meant, a token that is still due included (then there is nothing left to hold back). `onChange`: the answer of `ok` may have changed. */
export function timedFunding(opensAt: number, o: { funded: () => boolean; onChange: () => void }): TimedFunding {
    let now: Now | null = null;
    let asked = false;
    let stopped = false;
    const note = h(
        'div',
        { class: 'stack timed-note' },
        h('p', { class: 'label' }, t('created.timed.label')),
        h('p', { class: 'strong' }, t('timed.certain.you', { time: fmtWhen(opensAt) })),
        h('p', { class: 'note' }, aroundLine(opensAt)),
        h('p', null, t('created.timed.fundby', { time: fmtWhen(opensAt - FUND_MARGIN_SECONDS) })),
    );
    const text = h('p', { class: 'warning' });
    const retry = h('button', { type: 'button', class: 'btn btn-secondary btn-small', onclick: () => void ask() }, t('common.retry'));
    const warn = h('div', { class: 'stack timed-warn', role: 'status', 'aria-live': 'polite', hidden: true }, text, h('div', null, retry));
    const ok = (): boolean => now !== null && opensAt - now() >= FUND_MARGIN_SECONDS;
    function paint(): void {
        if (stopped) return;
        const late = now !== null && !ok();
        warn.hidden = o.funded() || ok() || !asked;
        text.textContent = t(late ? 'created.timed.late' : 'created.timed.noclock');
        retry.hidden = late;
        o.onChange();
    }
    async function ask(): Promise<void> {
        const c = await trustedClock();
        if (stopped) return;
        now = c;
        asked = true;
        paint();
    }
    void ask();
    // The margin runs out while the screen stands: looked at again twice a minute.
    const beat = setInterval(() => (now === null ? void ask() : paint()), 30_000);
    return {
        note,
        warn,
        ok,
        refresh: paint,
        stop() {
            stopped = true;
            clearInterval(beat);
        },
    };
}

/** Where the recovery file is served from. Named here and nowhere else in the app: no page ever fetches it, the press below hands it to the browser as a download. */
const RECOVER_FILE = '/egift-recover.html';

/**
 * The button that hands the recovery file to the browser as a download, and the line that says it was. The one way
 * any screen offers the file: the funding step's fold below, and the card of a guarded batch sent (home screen),
 * which fetches it with this piece when its fold is opened.
 */
export function recoveryGet(): { readonly button: HTMLButtonElement; readonly said: HTMLElement } {
    const said = h('p', { class: 'status', role: 'status', 'aria-live': 'polite' });
    const button = h(
        'button',
        {
            type: 'button',
            class: 'btn btn-secondary btn-small',
            onclick: () => {
                // The same steps as the link's own download (`linkBox.ts`), for a file of this site instead of a text.
                const a = document.createElement('a');
                a.href = RECOVER_FILE;
                a.download = RECOVER_FILE.slice(1);
                document.body.append(a);
                a.click();
                a.remove();
                said.textContent = t('recover.done');
            },
        },
        t('recover.get'),
    );
    return { button, said };
}

/**
 * One quiet fold on the funding step: a file that opens a gift from its link if this site cannot be reached. For
 * later; nothing here is a warning, and nothing on a receiver's screen speaks of it. `guarded`: the batch behind a
 * guarded link, whose way in is the rescue line (its link is not kept anywhere by the giver), and is said so.
 */
export function recoveryFold(o?: { guarded?: boolean }): HTMLElement {
    const { button, said } = recoveryGet();
    return h('div', { class: 'fold-box recover-box' }, fold(t('recover.sum'), { id: 'created.recover' }, h('p', { class: 'note' }, t(o?.guarded === true ? 'guard.recover' : 'recover.body')), button, said));
}
