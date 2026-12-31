// イシュー#1127: 検索の字のそろえ方 (js/search-text.js)。空白・全角と半角・大文字と小文字を区別しない。
import { describe, it, expect, beforeAll } from 'vitest';

let ST;
beforeAll(async () => { await import('../../js/search-text.js'); ST = globalThis.SearchText; });
const hit = (q, title, authors) => ST.query(q).hitBook({ title, authors });

describe('検索の字のそろえ方', () => {
    it('著者名は、空白なし・全角の空白・半角の空白のどれでも当たる', () => {
        for (const q of ['霧島透', '霧島　透', '霧島 透', ' 霧島透 ']) {
            expect(hit(q, '夜の喫茶店', '霧島 透'), q).toBe(true);
            expect(hit(q, '夜の喫茶店', '霧島透'), q).toBe(true);
            expect(hit(q, '夜の喫茶店', '青木 朔'), q).toBe(false);
        }
    });
    it('全角と半角の英数・大文字と小文字・半角のカナを区別しない', () => {
        for (const q of ['python', 'ＰＹＴＨＯＮ', 'Python']) expect(hit(q, 'はじめての Python', '')).toBe(true);
        expect(hit('ロボット', 'ﾛﾎﾞｯﾄ工作', '')).toBe(true);
        expect(hit('vol.2', 'ロボット工作 Ｖｏｌ．２', '')).toBe(true);
    });
    it('題と著者にまたがる打ち方は、間に空白が在る時だけ当たる', () => {
        expect(hit('喫茶店 霧島', '夜の喫茶店', '霧島 透')).toBe(true);
        expect(hit('喫茶店霧島', '夜の喫茶店', '霧島 透')).toBe(false);
    });
    it('空・空白だけは「打っていない」と同じ', () => {
        for (const q of ['', ' ', '　', null, undefined]) expect(ST.query(q).empty).toBe(true);
        expect(ST.query('の').empty).toBe(false);
    });
    it('題や著者が無い本で落ちず、「undefined」という字にも当たらない', () => {
        expect(hit('undefined', undefined, undefined)).toBe(false);
        expect(hit('著者', undefined, ['見本の著者', '別の人'])).toBe(true);
    });
    it('題を書き換えた本は、次の検索から新しい題で当たる', () => {
        const b = { title: '前の題', authors: '' };
        expect(ST.query('前の').hitBook(b)).toBe(true);
        b.title = '後の題';
        expect(ST.query('前の').hitBook(b)).toBe(false);
        expect(ST.query('後の').hitBook(b)).toBe(true);
    });
});
