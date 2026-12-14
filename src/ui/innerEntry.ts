/**
 * The history entry of a page inside the create step (a guarded link's rules): one key of its own on the entry's state,
 * beside whatever else the state holds. Taken off with `replaceState`, the address left as it is.
 */
export const RULES_KEY = 'rulesPage';

/** The entry in front is the rules page's own. */
export const onRulesEntry = (): boolean => (history.state as Record<string, unknown> | null)?.[RULES_KEY] === true;

/** The entry in front is the rules page's no more: its key is taken off, every other key kept, the address untouched. */
export function dropRulesKey(): void {
    if (!onRulesEntry()) return;
    const rest: Record<string, unknown> = { ...(history.state as Record<string, unknown>) };
    delete rest[RULES_KEY];
    try {
        history.replaceState(rest, '');
    } catch {
        /* no history to write to: nothing stands in the way of Back */
    }
}
