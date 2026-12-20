/*
 * What the receiver's page of a link that takes names ahead of its draw (`rule.early`) needs beside its screens
 * (`guardReceiver.ts`): whether this browser keeps the name, the app whose own browser the page is open in, and the
 * calendar entry for the time to come back.
 *
 * A name taken ahead is this browser's seat at the link (`guardSeat.ts`), and nothing else: the page that comes back
 * must be in the same browser. So the press is offered only where the seat is kept, and where the page is open inside
 * another app, the lines name that app.
 *
 * The calendar entry is made on the page, from the times on the screen: no link, no name of the link and no seat is
 * in it, and nothing is sent anywhere.
 */
const ua = (): string => (typeof navigator === 'undefined' ? '' : navigator.userAgent);

/**
 * The apps whose own browser the page may be open in, by the marks their browsers put in the user agent, and the name
 * the lines say. Messenger's browser carries Facebook's marks as well, so it is looked for first. Only sure marks: an
 * app that cannot be told (Telegram's browser is the phone's own) gets the plain lines.
 */
const APPS: readonly (readonly [string, string])[] = [
    ['MessengerForiOS', 'Messenger'],
    ['Orca-Android', 'Messenger'],
    ['FBAN', 'Facebook'],
    ['FB_IAB', 'Facebook'],
    ['Zalo', 'Zalo'],
    ['Instagram', 'Instagram'],
    [' Line/', 'LINE'],
];

/**
 * Apps whose own browser was seen to lose what a page keeps once the app is closed: there a name taken ahead would
 * not be there on return, and the page says so as it does where nothing is kept. None is known.
 */
const FORGETS: readonly string[] = [];

/** The app whose own browser this page is open in, by name; null in a browser of its own, or one that cannot be told. */
export function appOf(agent: string = ua()): string | null {
    return APPS.find(([mark]) => agent.includes(mark))?.[1] ?? null;
}

/**
 * Whether a name taken ahead here would still be here when the page comes back: the seat is kept (`kept`, as
 * `guardSeat.ts` reads it back), and the app the page is open in keeps it.
 */
export function keepsName(kept: boolean, agent: string = ua()): boolean {
    return kept && !FORGETS.some(mark => agent.includes(mark));
}

/** A moment in the calendar's own form, in UTC. */
const utc = (sec: number): string => new Date(sec * 1000).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** Text in a calendar line: its backslashes, commas, semicolons and line ends written out. */
const escaped = (s: string): string => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** A calendar line folded at 75 bytes, never inside a character. */
function folded(line: string): string {
    const enc = new TextEncoder();
    const out: string[] = [];
    let cur = '';
    let bytes = 0;
    for (const ch of line) {
        const n = enc.encode(ch).length;
        if (bytes + n > (out.length === 0 ? 75 : 74)) {
            out.push(cur);
            cur = '';
            bytes = 0;
        }
        cur += ch;
        bytes += n;
    }
    out.push(cur);
    return out.join('\r\n ');
}

/**
 * The calendar entry for the time to come back, `from` to `to` (unix seconds), with an alarm at its start. `what` names
 * it, in the page's language (`lang`, a locale). `uid`: made by chance for each entry.
 */
export function icsOf(o: { readonly from: number; readonly to: number; readonly what: string; readonly lang: string; readonly uid: string; readonly now: number }): string {
    const text = escaped(o.what);
    return (
        [
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'PRODID:-//eGift//EN',
            'CALSCALE:GREGORIAN',
            'BEGIN:VEVENT',
            `UID:${o.uid}`,
            `DTSTAMP:${utc(o.now)}`,
            `DTSTART:${utc(o.from)}`,
            `DTEND:${utc(o.to)}`,
            `SUMMARY;LANGUAGE=${o.lang}:${text}`,
            'BEGIN:VALARM',
            'ACTION:DISPLAY',
            'TRIGGER:PT0S',
            `DESCRIPTION;LANGUAGE=${o.lang}:${text}`,
            'END:VALARM',
            'END:VEVENT',
            'END:VCALENDAR',
        ]
            .map(folded)
            .join('\r\n') + '\r\n'
    );
}

/** Hand the entry to the browser as a file (`egift.ics`, one name in every language). Where it will not, nothing happens: the times are on the screen. */
export function saveIcs(text: string): void {
    try {
        const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar;charset=utf-8' }));
        const a = document.createElement('a');
        a.href = url;
        a.download = 'egift.ics';
        document.body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
        /* no file: the screen still says when */
    }
}
