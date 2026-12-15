import { describe, expect, it } from 'vitest';
import { lockLook, shelfLook } from '../wrappers/shelf';
import { stageCard } from './stageCard';

describe('a wrapper whose scene is not here, on the stage', () => {
    it("stands as its still picture over the bare ribbon, in a frame of its scene's size", () => {
        const look = shelfLook('lixi')!;
        const card = stageCard(look);
        const host = card.el.querySelector('.stage') as HTMLElement;
        expect(card.handle).toBeNull();
        expect(host.classList.contains('stage--bare')).toBe(true);
        expect(host.style.getPropertyValue('aspect-ratio')).toBe(`${look.size[0]} / ${look.size[1]}`);
        expect(host.querySelector('.ribbon')).not.toBeNull();
        expect(host.querySelector('img.stage-still')?.getAttribute('src')).toMatch(/^\/thumbs\/lixi\.webp/);
    });

    it('keeps the ribbon alone when the picture cannot be had', () => {
        const card = stageCard(shelfLook('snowbox')!);
        const img = card.el.querySelector('img.stage-still') as HTMLImageElement;
        img.dispatchEvent(new Event('error'));
        expect(card.el.querySelector('img.stage-still')).toBeNull();
        expect(card.el.querySelector('.stage--bare .ribbon')).not.toBeNull();
    });

    it('the lock, which has no still picture, stands as its ribbon alone; no wrapper at all, the same', () => {
        for (const card of [stageCard(lockLook()), stageCard(undefined)]) {
            expect(card.el.querySelector('.stage--bare .ribbon')).not.toBeNull();
            expect(card.el.querySelector('img')).toBeNull();
        }
    });
});
