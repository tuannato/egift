/**
 * The recovery tool's words (`text.ts`): every language says every sentence, with the same blanks to fill, and the
 * language is picked from the browser as the site picks it.
 */
import { describe, expect, it } from 'vitest';
import { loadLang, tables_forTest } from '../i18n';
import { LANGS, LANG_INFO, TEXT, langOf, pickLang } from './text';

const blanks = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]!).sort();

describe('the recovery tool speaks the site\'s thirteen languages', () => {
    it('every language has every key, none empty, each with the same blanks as English', () => {
        expect(LANGS).toEqual(['en', 'de', 'es', 'fr', 'id', 'ja', 'ko', 'pt', 'ru', 'th', 'vi', 'zh-Hans', 'zh-Hant']);
        const keys = Object.keys(TEXT.en).sort();
        expect(keys.length).toBeGreaterThan(70);
        for (const l of LANGS) {
            expect(Object.keys(TEXT[l]).sort(), l).toEqual(keys);
            expect(LANG_INFO[l].name.trim(), l).not.toBe('');
            for (const k of keys) {
                const s = TEXT[l][k as keyof (typeof TEXT)['en']];
                expect(s.trim(), `${l}.${k}`).not.toBe('');
                expect(blanks(s), `${l}.${k}`).toEqual(blanks(TEXT.en[k as keyof (typeof TEXT)['en']]));
            }
        }
    });

    it('no language but English is English (a key left untranslated shows here)', () => {
        for (const l of LANGS) {
            if (l === 'en') continue;
            const same = (Object.keys(TEXT.en) as (keyof (typeof TEXT)['en'])[]).filter(k => TEXT[l][k] === TEXT.en[k]);
            // Only words that are the same in both: "final" in Indonesian.
            expect(same.filter(k => !(l === 'id' && k === 'sFinal')), l).toEqual([]);
        }
    });

    it('the sentences on bringing the tokens home are there in every language, each its own', () => {
        const keys = (Object.keys(TEXT.en) as (keyof (typeof TEXT)['en'])[]).filter(k => k.startsWith('gTok') && !['gTokens', 'gTokenStuck', 'gTokenStuckFold'].includes(k));
        expect(keys.length).toBe(16);
        for (const k of keys) expect(new Set(LANGS.map(l => TEXT[l][k])).size, k).toBe(13);
    });

    it('a token short of XEC: that no coin is large enough is said, by the tool and by the site, in every language', async () => {
        const enough: Record<string, string> = { en: 'large enough', de: 'groß genug', es: 'que alcance', fr: 'suffisante', id: 'yang cukup', ja: '足りる', ko: '충분한', pt: 'suficiente', ru: 'хватило бы', th: 'พอจ่าย', vi: 'nào đủ', 'zh-Hans': '足够', 'zh-Hant': '足夠' };
        await Promise.all(LANGS.map(l => loadLang(l)));
        const site = tables_forTest();
        for (const l of LANGS) {
            expect(TEXT[l].gTokShort, l).toContain(enough[l]);
            expect(site[l]['sent.all.tok.short'], l).toContain(enough[l]);
        }
    });

    it('the language is the browser\'s first one the tool speaks, else English', () => {
        expect(pickLang(['vi-VN', 'en'])).toBe('vi');
        expect(pickLang(['xx', 'pt-BR'])).toBe('pt');
        expect(pickLang(['zh-TW'])).toBe('zh-Hant');
        expect(pickLang(['zh-Hant-HK'])).toBe('zh-Hant');
        expect(pickLang(['zh-CN'])).toBe('zh-Hans');
        expect(pickLang(['zh'])).toBe('zh-Hans');
        expect(pickLang(['nl-NL', ''])).toBe('en');
        expect(pickLang([])).toBe('en');
        expect(langOf('JA')).toBe('ja');
        expect(langOf('it')).toBeNull();
    });
});
