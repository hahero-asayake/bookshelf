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
        expect(FI.activeIds({ filterItems: { kindle: false } }, ctxOf(kindleBooks))).not.toContain('kindle');
        expect(FI.isShown('kindle', { filterItems: { kindle: false } }, ctxOf(kindleBooks))).toBe(false);
    });
    it('手動の本だけでも true なら出す', () => {
        expect(FI.activeIds({ filterItems: { kindle: true } }, ctxOf(manualBooks))).toContain('kindle');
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

describe('新しい5つ (読了・メモ・追加の仕方・本棚・購入年)', () => {
    const t = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
    const books = [
        { asin: 'A', source: 'kindle_import', acquiredTime: t(2024, 12, 31) },
        { asin: 'B', source: 'manual_add', acquiredTime: String(t(2025, 1, 1)) },
        { asin: 'C', source: 'unknown', acquiredTime: t(2025, 6, 1) },
        { asin: 'D' }, // source の欄も購入の日も無い古い本
    ];
    const notes = {
        A: { memo: '  ', hasDetailMemo: true, rating: 5 },
        B: { memo: '短いメモ' },
        C: { memo: '', readMark: 'none', rating: 4 },
    };
    const readCalls = [];
    let ctx;
    beforeAll(() => {
        ctx = {
            ...ctxOf(books),
            notes,
            // 読了の決まりは NoteFields.readState を通す (ここでは★1以上を読了とする偽物で、呼ばれた事も見る)
            readState: (book, note) => { readCalls.push(book.asin); return { read: !!(note && note.rating >= 1 && note.readMark !== 'none') }; },
            shelvedAsins: FI.shelvedAsins([
                { id: 'all', isSpecial: true, books: ['A', 'B', 'C', 'D'] },
                { id: 'hand', books: ['A'] },
                { id: 'smart', books: ['B'] },
            ], (sh) => sh.id === 'smart'),
            onManualShelf: false,
            years: FI.yearsOf(books),
        };
    });
    const pick = (sel, settings = {}) => {
        const active = FI.activeIds(settings, ctx);
        return books.filter(b => FI.matches(b, sel, active, ctx)).map(b => b.asin);
    };

    it('読了は readState を通して決める', () => {
        readCalls.length = 0;
        expect(pick({ read: new Set(['read']) })).toEqual(['A']);
        expect(pick({ read: new Set(['unread']) })).toEqual(['B', 'C', 'D']);
        expect(readCalls).toContain('C');
    });
    it('メモ: 長文だけでもあり・空白だけの短文はなし・項目の中は OR', () => {
        expect(FI.memoKinds(notes.A)).toEqual(new Set(['long']));
        expect(pick({ memo: new Set(['short']) })).toEqual(['B']);
        expect(pick({ memo: new Set(['long']) })).toEqual(['A']);
        expect(pick({ memo: new Set(['none']) })).toEqual(['C', 'D']);
        expect(pick({ memo: new Set(['short', 'long']) })).toEqual(['A', 'B']);
    });
    it("追加の仕方: 'unknown'・欄なしは Kindle から", () => {
        expect(pick({ source: new Set(['manual']) })).toEqual(['B']);
        expect(pick({ source: new Set(['kindle']) })).toEqual(['A', 'C', 'D']);
    });
    it('本棚: 手で作った本棚だけを数える (すべての本・自動の本棚は所属に数えない)', () => {
        expect(pick({ shelf: new Set(['none']) })).toEqual(['B', 'C', 'D']);
    });
    it('本棚: 手で作った本棚を開いている間は出さず、選びも効かない', () => {
        const saved = ctx.onManualShelf;
        ctx.onManualShelf = true;
        expect(FI.activeIds({}, ctx)).not.toContain('shelf');
        expect(pick({ shelf: new Set(['none']) })).toEqual(['A', 'B', 'C', 'D']);
        ctx.onManualShelf = saved;
    });
    it('購入年: 端末の暦で年を決める (12/31 と 1/1 の境目)・数字の文字列も読む・無い本は当たらない', () => {
        expect(ctx.years).toEqual([2025, 2024]);
        expect(FI.yearOf(books[0])).toBe(2024);
        expect(FI.yearOf(books[1])).toBe(2025);
        expect(FI.yearOf(books[3])).toBeNull();
        expect(pick({ year: new Set(['2025']) })).toEqual(['B', 'C']);
        expect(pick({ year: new Set(['2024']) })).toEqual(['A']);
    });
    it('項目どうしは AND', () => {
        expect(pick({ year: new Set(['2025']), source: new Set(['kindle']) })).toEqual(['C']);
        expect(pick({ year: new Set(['2025']), memo: new Set(['short']), read: new Set(['read']) })).toEqual([]);
    });
    it('設定で隠した項目の選びは効かない', () => {
        expect(pick({ year: new Set(['2024']) }, { filterItems: { year: false } })).toEqual(['A', 'B', 'C', 'D']);
    });
    it('既定: 読了・メモ・本棚・購入年は出す、追加の仕方は Kindle の本が在る時だけ', () => {
        expect(FI.activeIds({}, ctx)).toEqual(['kindle', 'read', 'memo', 'highlight', 'source', 'shelf', 'year']);
        const manualOnly = { ...ctxOf([{ asin: 'x', source: 'manual_add' }]), onManualShelf: false };
        expect(FI.activeIds({}, manualOnly)).toEqual(['read', 'memo', 'shelf', 'year']);
    });
});

describe('ハイライト (K5・コアのデータで判定)', () => {
    const data = { version: 1, importedAt: '2026-12-01T00:00:00Z', books: {
        AAAAAAAAAA: { items: [{ text: 'x' }] },
        BBBBBBBBBB: { items: [] },
    } };
    it('ハイライトが1件以上在る asin だけを集める (items が空の本は入れない)', () => {
        expect([...FI.highlightAsinsOf(data)]).toEqual(['AAAAAAAAAA']);
        expect(FI.highlightAsinsOf(null)).toBe(null);
    });
    it('あり／なしで当たる', () => {
        const it = FI.byId('highlight');
        const ctx = { highlight: { state: 'ok', asins: FI.highlightAsinsOf(data) } };
        expect(it.match({ asin: 'AAAAAAAAAA' }, new Set(['yes']), ctx)).toBe(true);
        expect(it.match({ asin: 'BBBBBBBBBB' }, new Set(['yes']), ctx)).toBe(false);
        expect(it.match({ asin: 'BBBBBBBBBB' }, new Set(['no']), ctx)).toBe(true);
        expect(it.disabledReason(ctx)).toBe('');
    });
    it('データが無い・読めない・読み込み中は選べない形で理由を出し、選びが残っても本を消さない', () => {
        const it = FI.byId('highlight');
        for (const state of ['none', 'error', 'unloaded', 'loading']) {
            const ctx = { highlight: { state, asins: null } };
            expect(it.disabledReason(ctx)).not.toBe('');
            expect(it.match({ asin: 'BBBBBBBBBB' }, new Set(['yes']), ctx)).toBe(true);
        }
    });
    it('既定は Kindle区分と同じ (手動で追加でない本が在れば出す)', () => {
        expect(FI.isShown('highlight', {}, { hasNonManual: true })).toBe(true);
        expect(FI.isShown('highlight', {}, { hasNonManual: false })).toBe(false);
        expect(FI.isShown('highlight', { filterItems: { highlight: true } }, { hasNonManual: false })).toBe(true);
    });
});

describe('値が変わった時の当て直しの条件 (K8)', () => {
    const sel = { read: new Set(['read']), memo: new Set(), shelf: new Set(['none']) };
    it('その項目が今効いていて選びが在る時だけ当て直す', () => {
        expect(FI.usingAny(['read'], sel, ['read', 'memo'])).toBe(true);
        expect(FI.usingAny(['memo'], sel, ['read', 'memo'])).toBe(false); // 選びが空
        expect(FI.usingAny(['shelf'], sel, ['read'])).toBe(false); // 隠した・出せない項目
        expect(FI.usingAny(['highlight'], sel, ['highlight'])).toBe(false); // 選びが無い
        expect(FI.usingAny([], sel, ['read'])).toBe(false);
    });
});
