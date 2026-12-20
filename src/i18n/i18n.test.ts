import { describe, expect, it } from 'vitest';
import './all';
import { vi } from './vi';
import { en } from './en';
import { LANGS, LANG_INFO, SAFETY_KEYS, enabledLangs, getLang, initLang, langForBrowser, setLang, t, tables_forTest } from './index';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

describe('i18n', () => {
    it('every-enabled-language-has-every-string', () => {
        const a = Object.keys(vi).sort();
        const b = Object.keys(en).sort();
        expect(b).toEqual(a);
        for (const k of a) {
            const v = (vi as Record<string, string>)[k];
            const e = (en as Record<string, string>)[k];
            expect(v.trim(), `vi ${k}`).not.toBe('');
            expect(e.trim(), `en ${k}`).not.toBe('');
            expect(placeholders(e), `placeholders ${k}`).toEqual(placeholders(v));
        }
    });

    it('substitutes placeholders and keeps unknown ones', () => {
        setLang('en');
        expect(t('create.wish.count', { n: 3, max: 180 })).toBe('3/180 bytes');
        expect(t('take.confirm', { amount: '1' })).toContain('{fee}');
    });

    it('a value that ends with a full stop where the sentence ends is followed by no second one', () => {
        setLang('de');
        expect(t('gd.end.until', { time: '23:30 Mittwoch, 23.12.' })).toBe('Ausgabe bis 23:30 Mittwoch, 23.12.');
        expect(t('gd.end.until', { time: '23:30' })).toBe('Ausgabe bis 23:30.');
        setLang('vi');
        expect(t('gd.end.until', { time: '23:30 Thứ Tư, 23/12' })).toMatch(/23\/12\.$/);
        setLang('en');
        expect(t('take.confirm', { amount: '1.' })).toContain('{fee}');
    });

    it('keeps <html lang> in sync and stores only the language', () => {
        localStorage.clear();
        setLang('vi');
        expect(document.documentElement.lang).toBe('vi');
        expect(getLang()).toBe('vi');
        expect(localStorage.length).toBe(1);
        expect(localStorage.getItem('gift.lang')).toBe('vi');
        history.replaceState(null, '', '/?lang=en');
        expect(initLang()).toBe('en');
        history.replaceState(null, '', '/');
        expect(initLang()).toBe('vi');
        localStorage.clear();
    });

    it('a-language-missing-a-warning-is-not-enabled', () => {
        expect([...LANGS]).toEqual(['en', 'de', 'es', 'fr', 'id', 'ja', 'ko', 'pt', 'ru', 'th', 'vi', 'zh-Hans', 'zh-Hant']);
        expect(SAFETY_KEYS).toContain('pkg.empty.scam');
        expect(SAFETY_KEYS).toContain('pkg.recovery');
        // A synthetic table with one warning empty, another with one missing: neither is offered.
        const blank = { ...en, 'pkg.empty.scam': '  ' };
        const missing: Partial<typeof en> = { ...en };
        delete missing['take.s2'];
        expect(enabledLangs({ vi, en: blank })).toEqual(['vi']);
        expect(enabledLangs({ vi: missing as typeof vi, en })).toEqual(['en']);
        expect(enabledLangs({ vi, en })).toEqual(['en', 'vi']);
    });

    it('every language says every thing: the same keys, the same blanks to fill, nothing empty, the fixed names untouched', () => {
        const all = tables_forTest();
        const keys = Object.keys(en).sort();
        const blanks = (v: string): string[] => (v.match(/\{\w+\}/g) ?? []).sort();
        for (const [lang, table] of Object.entries(all)) {
            expect(Object.keys(table).sort(), lang).toEqual(keys);
            for (const k of keys as (keyof typeof en)[]) {
                const v = table[k];
                expect(typeof v === 'string' && v.trim() !== '', `${lang} ${k} is empty`).toBe(true);
                expect(blanks(v), `${lang} ${k} placeholders`).toEqual(blanks(en[k]));
                // The names of things are never translated.
                for (const name of ['eCash', 'XEC', 'Cashtab', 'eGift']) if (en[k].includes(name)) expect(v.includes(name), `${lang} ${k} keeps ${name}`).toBe(true);
            }
            expect(table['app.name'], lang).toBe('eGift');
        }
    });

    it('the hints about one shared link name the riddle option by its own title, never by where it stands on the page', () => {
        // The option panels stand in the order they were opened: "below" may be above.
        for (const [lang, table] of Object.entries(tables_forTest())) {
            const option = table['create.riddle.toggle'];
            expect(table['people.one.status'].includes(option), `${lang} status names the panel`).toBe(true);
            expect(table['people.one.status'].includes(table['create.riddle.hide']), `${lang} status names the switch`).toBe(true);
        }
        for (const key of ['people.one.status'] as const) {
            expect(/\b(below|above)\b/i.test(en[key]), key).toBe(false);
            expect(/ở dưới|bên dưới|ở trên|bên trên/.test(vi[key]), key).toBe(false);
        }
    });

    it('a draw\'s winner reads its line where the invitation stood, and in no language is it longer, at a thousand names', () => {
        // How wide a line is set: a character of East Asian width counts two, a mark that sits on another none.
        const wide = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/u;
        const width = (s: string): number => [...s].reduce((n, ch) => n + (/\p{M}/u.test(ch) ? 0 : wide.test(ch) ? 2 : 1), 0);
        for (const [lang, table] of Object.entries(tables_forTest())) {
            const won = table['gd.drawn.won'].replace('{n}', '1000');
            expect(width(won), `${lang}: ${won}`).toBeLessThanOrEqual(width(table['pkg.invite']));
        }
    });

    it('the picker lists English first, then by tag; a browser language maps to the page language', () => {
        expect(LANGS[0]).toBe('en');
        const tags = LANGS.slice(1).map(l => LANG_INFO[l].tag);
        expect(tags).toEqual([...tags].sort());
        expect(langForBrowser('vi-VN')).toBe('vi');
        expect(langForBrowser('en-US')).toBe('en');
        expect(langForBrowser('pt-BR')).toBe('pt');
        expect(langForBrowser('zh-TW')).toBe('zh-Hant');
        expect(langForBrowser('zh-HK')).toBe('zh-Hant');
        expect(langForBrowser('zh-CN')).toBe('zh-Hans');
        expect(langForBrowser('zh')).toBe('zh-Hans');
        expect(langForBrowser('ja-JP')).toBe('ja');
        expect(langForBrowser('xx')).toBeNull();
    });
});

