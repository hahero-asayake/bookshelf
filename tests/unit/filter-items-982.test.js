// イシュー#982: 絞り込みの項目の表 (js/filter-items.js)。既定の決め方・今効く項目・隠した項目の選びが効かないこと。
import { describe, it, expect, beforeAll, afterEach } from 'vitest';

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

describe('新しい5つ (読了・メモ・追加の仕方・本棚・購入日の期間)', () => {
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
            months: FI.monthsOf(books, new Date(2026, 11, 20)),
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
    const R = (from, to) => new Set([...(from ? ['from:' + from] : []), ...(to ? ['to:' + to] : [])]);
    it('購入日: 端末の暦で月と日を決める (12/31 と 1/1 の境目)・数字の文字列も読む・無い本は null', () => {
        expect(FI.monthOf(books[0])).toBe('2024-12');
        expect(FI.monthOf(books[1])).toBe('2025-01');
        expect(FI.dayOf(books[0])).toBe('2024-12-31');
        expect(FI.dayOf(books[1])).toBe('2025-01-01');
        expect(FI.dayOf(books[3])).toBeNull();
        expect(FI.dayOf({ acquiredTime: 'abc' })).toBeNull();
    });
    it('購入日の期間 (日単位): 始めの日の 0:00 と終わりの日の 23:59:59.999 は入る・その外は入らない', () => {
        const at = (ms) => ({ acquiredTime: ms });
        const sel = R('2025-01-01', '2025-06-30');
        expect(FI.inRange(at(new Date(2025, 0, 1, 0, 0, 0, 0).getTime()), sel)).toBe(true);
        expect(FI.inRange(at(new Date(2024, 11, 31, 23, 59, 59, 999).getTime()), sel)).toBe(false);
        expect(FI.inRange(at(new Date(2025, 5, 30, 23, 59, 59, 999).getTime()), sel)).toBe(true);
        expect(FI.inRange(at(new Date(2025, 6, 1, 0, 0, 0, 0).getTime()), sel)).toBe(false);
        expect(pick({ acquired: sel })).toEqual(['B', 'C']);
        expect(pick({ acquired: R('2024-12-31', '2024-12-31') })).toEqual(['A']);
        expect(pick({ acquired: R('2025-06-02', '2025-06-30') })).toEqual([]);
    });
    it('購入日の期間: 片方だけでも効く・逆に選んでも入れ替えて読む', () => {
        expect(pick({ acquired: R('2025-01-02', '') })).toEqual(['C']);
        expect(pick({ acquired: R('', '2025-01-01') })).toEqual(['A', 'B']);
        expect(FI.rangeOf(R('2025-06-30', '2025-01-01'))).toEqual({ from: '2025-01-01', to: '2025-06-30' });
        expect(pick({ acquired: R('2025-06-30', '2025-01-01') })).toEqual(['B', 'C']);
    });
    it('購入日の期間: 購入日が無い本は期間を選んだ時は当たらない・何も選ばなければ絞らない', () => {
        expect(pick({ acquired: R('2000-01-01', '') })).toEqual(['A', 'B', 'C']);
        expect(pick({ acquired: new Set() })).toEqual(['A', 'B', 'C', 'D']);
    });
    it('購入日の候補: 今年 (1/1〜今日)・去年 (1/1〜12/31)・過去1年 (去年の同じ日の次の日〜今日・設計書24 K-5 目1)・合う候補を返す', () => {
        const now = new Date(2026, 11, 20);
        expect(FI.presetRange('this-year', now)).toEqual({ from: '2026-01-01', to: '2026-12-20' });
        expect(FI.presetRange('last-year', now)).toEqual({ from: '2025-01-01', to: '2025-12-31' });
        expect(FI.presetRange('past-year', now)).toEqual({ from: '2025-12-21', to: '2026-12-20' });
        const may = new Date(2026, 4, 3);
        expect(FI.presetRange('this-year', may)).toEqual({ from: '2026-01-01', to: '2026-05-03' });
        expect(FI.presetRange('past-year', may)).toEqual({ from: '2025-05-04', to: '2026-05-03' });
        expect(FI.presetOf(R('2025-01-01', '2025-12-31'), now)).toBe('last-year');
        expect(FI.presetOf(R('2025-01-01', '2025-12-30'), now)).toBe('');
        expect(FI.presetOf(R('2025-01-01', ''), now)).toBe('');
        expect(pick({ acquired: R(FI.presetRange('last-year', now).from, FI.presetRange('last-year', now).to) })).toEqual(['B', 'C']);
    });
    it('過去1年: 2/29 は去年の 2/28 とみなす・月と年をまたぐ日・うるう年の 2/28', () => {
        const from = (y, m, d) => FI.presetRange('past-year', new Date(y, m - 1, d)).from;
        expect(from(2028, 2, 29)).toBe('2027-03-01');
        expect(from(2029, 2, 28)).toBe('2028-02-29');
        expect(from(2026, 12, 31)).toBe('2026-01-01');
        expect(from(2026, 1, 31)).toBe('2025-02-01');
    });
    it('12月31日は今年と過去1年が同じ期間になる: 押した方を返す。押していない・期間が違う時は先に在る方', () => {
        const now = new Date(2026, 11, 31);
        const sel = R('2026-01-01', '2026-12-31');
        expect(FI.presetOf(sel, now)).toBe('this-year');
        expect(FI.presetOf(sel, now, 'past-year')).toBe('past-year');
        expect(FI.presetOf(sel, now, 'this-year')).toBe('this-year');
        expect(FI.presetOf(sel, now, 'last-year')).toBe('this-year');
        expect(FI.presetOf(R('2026-02-01', '2026-12-31'), now, 'past-year')).toBe('');
    });
    it('購入日の期間の字: 「2023/11/1〜2023/12/31」・片方だけ・無い時は空', () => {
        expect(FI.rangeLabel(R('2023-11-01', '2023-12-31'))).toBe('2023/11/1〜2023/12/31');
        expect(FI.rangeLabel(R('2023-11-01', ''))).toBe('2023/11/1〜');
        expect(FI.rangeLabel(R('', '2023-12-31'))).toBe('〜2023/12/31');
        expect(FI.rangeLabel(new Set())).toBe('');
        expect(FI.dayKey(new Date(2026, 0, 5))).toBe('2026-01-05');
        expect(FI.shiftMonth('2026-01', -1)).toBe('2025-12');
    });
    it('項目どうしは AND', () => {
        expect(pick({ acquired: R('2025-01-01', '2025-12-31'), source: new Set(['kindle']) })).toEqual(['C']);
        expect(pick({ acquired: R('2025-01-01', ''), memo: new Set(['short']), read: new Set(['read']) })).toEqual([]);
    });
    it('設定で隠した項目の選びは効かない', () => {
        expect(pick({ acquired: R('2024-12-31', '2024-12-31') }, { filterItems: { acquired: false } })).toEqual(['A', 'B', 'C', 'D']);
    });
    it('既定: 読了・メモ・本棚・購入日は出す、追加の仕方は Kindle の本が在る時だけ', () => {
        expect(FI.activeIds({}, ctx)).toEqual(['kindle', 'read', 'memo', 'source', 'shelf', 'acquired']); // ハイライトはプラグインが足す
        const manualOnly = { ...ctxOf([{ asin: 'x', source: 'manual_add' }]), onManualShelf: false };
        expect(FI.activeIds({}, manualOnly)).toEqual(['read', 'memo', 'shelf', 'acquired']);
    });
});

describe('プラグインが足す項目 (registerFilterItem の加算スロット・ハイライトはコアに無い)', () => {
    const has = new Set(['AAAAAAAAAA']);
    let state = 'ok';
    const def = () => ({
        id: 'highlight', label: 'ハイライト',
        options: [{ value: 'yes', label: 'あり' }, { value: 'no', label: 'なし' }],
        defaultShown: (c) => !!c.hasNonManual,
        disabledReason: () => (state === 'ok' ? '' : '読み込み中'),
        match: (book, sel) => sel.has(has.has(book.asin) ? 'yes' : 'no'),
    });
    afterEach(() => { FI.unregister('highlight'); state = 'ok'; });
    it('コアの表にハイライトは無い', () => {
        expect(FI.byId('highlight')).toBe(null);
    });
    it('足すとコアの項目の後ろに並び、あり／なしで当たる。外すと消える', () => {
        const seen = [];
        const off = FI.onChange(() => seen.push(FI.ITEMS.map(i => i.id).join(',')));
        expect(FI.register(def(), 'p1')).not.toBe(null);
        expect(FI.activeIds({}, { hasNonManual: true, onManualShelf: false })).toEqual(['kindle', 'read', 'memo', 'source', 'shelf', 'acquired', 'highlight']);
        const it = FI.byId('highlight');
        expect(it.match({ asin: 'AAAAAAAAAA' }, new Set(['yes']))).toBe(true);
        expect(it.match({ asin: 'BBBBBBBBBB' }, new Set(['yes']))).toBe(false);
        expect(it.match({ asin: 'BBBBBBBBBB' }, new Set(['no']))).toBe(true);
        expect(FI.unregister('highlight')).toBe(true);
        expect(FI.byId('highlight')).toBe(null);
        expect(seen).toHaveLength(2);
        off();
    });
    it('選べない時 (理由が在る) は効かせない＝本を消さない', () => {
        FI.register(def(), 'p1');
        state = 'loading';
        const it = FI.byId('highlight');
        expect(it.disabledReason()).toBe('読み込み中');
        expect(it.match({ asin: 'BBBBBBBBBB' }, new Set(['yes']))).toBe(true);
    });
    it('既定はプラグインが決める (hasNonManual だけ渡る)・設定の値が先', () => {
        FI.register(def(), 'p1');
        expect(FI.isShown('highlight', {}, { hasNonManual: true })).toBe(true);
        expect(FI.isShown('highlight', {}, { hasNonManual: false })).toBe(false);
        expect(FI.isShown('highlight', { filterItems: { highlight: true } }, { hasNonManual: false })).toBe(true);
    });
    it('コアの id と被る・形が足りない・二重の登録は拒む。コアの項目は外せない', () => {
        expect(FI.register({ ...def(), id: 'read' })).toBe(null);
        expect(FI.register({ ...def(), match: null })).toBe(null);
        expect(FI.register({ ...def(), options: [] })).toBe(null);
        expect(FI.register(def())).not.toBe(null);
        expect(FI.register(def())).toBe(null);
        expect(FI.unregister('read')).toBe(false);
    });
    it('プラグインの match が投げても本を消さない', () => {
        FI.register({ ...def(), match: () => { throw new Error('x'); } });
        expect(FI.byId('highlight').match({ asin: 'A' }, new Set(['yes']))).toBe(true);
    });
});

describe('値が変わった時の当て直しの条件 (K8)', () => {
    const sel = { read: new Set(['read']), memo: new Set(), shelf: new Set(['none']) };
    it('その項目が今効いていて選びが在る時だけ当て直す', () => {
        expect(FI.usingAny(['read'], sel, ['read', 'memo'])).toBe(true);
        expect(FI.usingAny(['memo'], sel, ['read', 'memo'])).toBe(false); // 選びが空
        expect(FI.usingAny(['shelf'], sel, ['read'])).toBe(false); // 隠した・出せない項目
        expect(FI.usingAny(['source'], sel, ['source'])).toBe(false); // 選びが無い
        expect(FI.usingAny([], sel, ['read'])).toBe(false);
    });
});
