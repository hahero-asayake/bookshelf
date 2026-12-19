// イシュー#982: 絞り込みの項目の表 (js/filter-items.js)。既定の決め方・今効く項目・隠した項目の選びが効かないこと。
import { describe, it, expect, beforeAll } from 'vitest';

let FI;
beforeAll(async () => {
    await import('../../js/filter-items.js');
    FI = globalThis.FilterItems;
});

const cats = (b) => new Set(b.cats || ['purchase']);
const ctxOf = (books) => ({ books, hasNonManual: FI.hasNonManual(books), kindleCategoriesOf: cats });

describe('既定 (利用者がまだ選んでいない)', () => {
    it('手動で追加でない本が1冊でも在れば Kindle区分を出す', () => {
        const books = [{ asin: 'a', source: 'manual_add' }, { asin: 'b', source: 'kindle_import' }];
        expect(FI.activeIds({}, ctxOf(books))).toContain('kindle');
    });
    it('source の欄が無い古い本・unknown も Kindle 側に数える', () => {
        expect(FI.hasNonManual([{ asin: 'a' }])).toBe(true);
        expect(FI.hasNonManual([{ asin: 'a', source: 'unknown' }])).toBe(true);
    });
    it('全部手動で追加・蔵書が空なら Kindle区分を出さない', () => {
        expect(FI.activeIds({}, ctxOf([{ asin: 'a', source: 'manual_add' }]))).not.toContain('kindle');
        expect(FI.activeIds(undefined, ctxOf([]))).not.toContain('kindle');
    });
});

describe('利用者の選びが既定より先', () => {
    const kindleBooks = [{ asin: 'b', source: 'kindle_import' }];
    const manualBooks = [{ asin: 'a', source: 'manual_add' }];
    it('Kindle の本が在っても false なら出さない', () => {
        expect(FI.activeIds({ filterItems: { kindle: false } }, ctxOf(kindleBooks))).toEqual([]);
        expect(FI.isShown('kindle', { filterItems: { kindle: false } }, ctxOf(kindleBooks))).toBe(false);
    });
    it('手動の本だけでも true なら出す', () => {
        expect(FI.activeIds({ filterItems: { kindle: true } }, ctxOf(manualBooks))).toEqual(['kindle']);
    });
    it('知らない id・真偽でない値は既定に落ちる', () => {
        expect(FI.isShown('nope', {}, ctxOf(kindleBooks))).toBe(false);
        expect(FI.isShown('kindle', { filterItems: { kindle: 'x' } }, ctxOf(kindleBooks))).toBe(true);
    });
});

describe('判定と、隠した項目の選び', () => {
    const books = [
        { asin: 'p', source: 'kindle_import', cats: ['purchase'] },
        { asin: 'k', source: 'kindle_import', cats: ['kuprime', 'revoked'] },
    ];
    let ctx;
    beforeAll(() => { ctx = ctxOf(books); });
    const sel = { kindle: new Set(['revoked']) };
    it('効いている項目の選びで絞る (項目の中は OR)', () => {
        const active = FI.activeIds({}, ctx);
        expect(books.filter(b => FI.matches(b, sel, active, ctx)).map(b => b.asin)).toEqual(['k']);
        const or = { kindle: new Set(['purchase', 'revoked']) };
        expect(books.filter(b => FI.matches(b, or, active, ctx)).map(b => b.asin)).toEqual(['p', 'k']);
        expect(FI.anySelected(sel, active)).toBe(true);
    });
    it('設定で隠した項目の選びは効かない (本が消えない・印も付かない)', () => {
        const active = FI.activeIds({ filterItems: { kindle: false } }, ctx);
        expect(books.filter(b => FI.matches(b, sel, active, ctx)).map(b => b.asin)).toEqual(['p', 'k']);
        expect(FI.anySelected(sel, active)).toBe(false);
    });
    it('選びが空なら絞らない', () => {
        const active = FI.activeIds({}, ctx);
        expect(books.filter(b => FI.matches(b, { kindle: new Set() }, active, ctx))).toHaveLength(2);
        expect(FI.anySelected({ kindle: new Set() }, active)).toBe(false);
    });
});
