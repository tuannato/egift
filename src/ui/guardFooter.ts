/*
 * The first line of the page's footer, for a guarded link. The footer is drawn by the frame with the line every
 * page carries; a guarded link's gifts are handed out by a small server on this site, so while the giver has the guarded
 * link chosen that line is swapped for one that says so, and put
 * back when it leaves. Only the giver's guarded piece loads this file, so the frame itself carries nothing for it.
 */

import { t } from '../i18n';

/** Shows the guarded footer line when `on`, the page's usual line when not. Does nothing when there is no footer. */
export function guardFooter(on: boolean): void {
    const line = document.querySelector('.footer p');
    if (!line) return;
    const text = t(on ? 'app.footer.1.guard' : 'app.footer.1');
    if (line.textContent !== text) line.textContent = text;
}
