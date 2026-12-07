/*
 * The rescue line of a guarded link (`guard/seal.ts`).
 *
 * A guarded link's gifts are the gifts of a plain shared link, the root link, which is never posted: what is posted
 * carries another secret. The giver keeps the root as a line of text, `egift-rescue:` and then the root link's
 * fragment. It is written that way so that nothing takes it for a link to tap, share or post: whoever has it can
 * take every gift, past the guard. Pasted where a link is read (the address bar after `#`, the recovery tool), it
 * is the root link again.
 */

export const RESCUE_PREFIX = 'egift-rescue:';

/** The rescue line of a root link: the prefix, then everything after the link's `#`. */
export function rescueLine(rootLink: string): string {
    return RESCUE_PREFIX + rootLink.slice(rootLink.indexOf('#') + 1);
}

/**
 * What was pasted or stands in the address bar, with a rescue line turned back into the fragment it holds. Anything
 * else is given back as it came. The line may stand alone, after a `#`, or after a whole address and its `#`.
 */
export function fromRescue(text: string): string {
    const s = text.trim();
    const at = s.indexOf('#');
    const tail = at < 0 ? s : s.slice(at + 1);
    return tail.startsWith(RESCUE_PREFIX) ? '#' + tail.slice(RESCUE_PREFIX.length) : text;
}
