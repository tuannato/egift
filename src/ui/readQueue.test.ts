import { describe, expect, it } from 'vitest';
import { readQueue } from './readQueue';

/** An ask that answers when the test says so; `order` records when each began. */
function asks() {
    const order: string[] = [];
    const open = new Map<string, () => void>();
    const ask = (name: string) => (): Promise<string> =>
        new Promise<string>(resolve => {
            order.push(name);
            open.set(name, () => resolve(name));
        });
    const answer = async (name: string): Promise<void> => {
        open.get(name)!();
        open.delete(name);
        for (let i = 0; i < 5; i++) await Promise.resolve();
    };
    return { order, ask, answer, running: () => [...open.keys()] };
}

describe('the read queue of "Gifts sent"', () => {
    it('a few at once, first come first served', async () => {
        const q = readQueue(3);
        const a = asks();
        for (const n of ['a', 'b', 'c', 'd', 'e']) void q.inTurn(a.ask(n));
        expect(a.order).toEqual(['a', 'b', 'c']);
        await a.answer('b');
        expect(a.order).toEqual(['a', 'b', 'c', 'd']);
    });

    it('a later ask begins only once the first lane is empty', async () => {
        const q = readQueue(2);
        const a = asks();
        void q.inTurn(a.ask('card1'));
        void q.inTurn(a.ask('card2'));
        void q.inTurn(a.ask('sum1'), 'later');
        void q.inTurn(a.ask('card3'));
        expect(a.order).toEqual(['card1', 'card2']);
        await a.answer('card1');
        expect(a.order).toEqual(['card1', 'card2', 'card3']);
        await a.answer('card2');
        expect(a.order).toEqual(['card1', 'card2', 'card3', 'sum1']);
    });

    it('a card in the middle of its rows keeps the later lane waiting, even between two rows', async () => {
        const q = readQueue(3);
        const a = asks();
        const done = q.asking();
        void q.inTurn(a.ask('sum1'), 'later');
        void q.inTurn(a.ask('sum2'), 'later');
        const row1 = q.inTurn(a.ask('row1'));
        expect(a.order).toEqual(['row1']);
        await a.answer('row1');
        await row1;
        // The gap between one row and the next: nothing later has begun.
        expect(a.order).toEqual(['row1']);
        void q.inTurn(a.ask('row2'));
        await a.answer('row2');
        done();
        expect(a.order).toEqual(['row1', 'row2', 'sum1', 'sum2']);
        // Said twice, it counts once.
        done();
        expect(q.waitingLater).toBe(0);
    });

    it('a card that needs what a later ask waits for hurries it, and the same key\'s later asks after it', async () => {
        const q = readQueue(1);
        const a = asks();
        void q.inTurn(a.ask('card'));
        void q.inTurn(a.ask('sum-x'), 'later', { key: 'x' });
        void q.inTurn(a.ask('sum-y'), 'later', { key: 'y' });
        void q.inTurn(a.ask('card2'));
        q.hurry('y');
        await a.answer('card');
        await a.answer('card2');
        // A later ask that follows on from it goes first too (a timed gift's second place).
        void q.inTurn(a.ask('sum-y2'), 'later', { key: 'y', then: true });
        await a.answer('sum-y');
        await a.answer('sum-y2');
        expect(a.order).toEqual(['card', 'card2', 'sum-y', 'sum-y2', 'sum-x']);
    });

    it('an ask under a hurried key made afresh ("Read again") waits behind the cards again', async () => {
        const q = readQueue(1);
        const a = asks();
        void q.inTurn(a.ask('card'));
        void q.inTurn(a.ask('sum-y'), 'later', { key: 'y' });
        q.hurry('y');
        await a.answer('card');
        await a.answer('sum-y');
        // A card hurries what it already had, as it does when it asks for a read the page holds.
        q.hurry('y');
        void q.inTurn(a.ask('card2'));
        void q.inTurn(a.ask('again-y'), 'later', { key: 'y' });
        void q.inTurn(a.ask('card3'));
        await a.answer('card2');
        await a.answer('card3');
        expect(a.order).toEqual(['card', 'sum-y', 'card2', 'card3', 'again-y']);
    });

    it('calling off drops each later ask not begun from where it was kept, then refuses it; what began goes on', async () => {
        const q = readQueue(1);
        const a = asks();
        const kept = new Map<string, Promise<string>>();
        const seen: string[] = [];
        const begun = q.inTurn(a.ask('begun'), 'later', { key: 'b', drop: () => kept.delete('b') });
        kept.set('b', begun);
        const off = q.inTurn(a.ask('off'), 'later', { key: 'o', drop: () => kept.delete('o') });
        kept.set('o', off);
        off.catch((e: Error) => seen.push(`${e.name}:${kept.has('o') ? 'still kept' : 'dropped'}`));
        q.callOff(() => Object.assign(new Error('gone'), { name: 'CardGone' }));
        await Promise.resolve();
        await Promise.resolve();
        expect(seen).toEqual(['CardGone:dropped']);
        expect(kept.has('b')).toBe(true);
        await a.answer('begun');
        await expect(begun).resolves.toBe('begun');
        expect(a.order).toEqual(['begun']);
        expect(q.waitingLater).toBe(0);
    });
});
