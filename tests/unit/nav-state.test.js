// イシュー#365: NavState の純関数 (段階②の reduce・段階③の reduce3/historyOp/screenDiff/snapshot)
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

let N;
beforeAll(() => {
    const ctx = { window: {}, navigator: {}, localStorage: { getItem: () => null }, performance: { now: () => 0 }, document: null, console };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(readFileSync('js/nav-state.js', 'utf-8'), ctx);
    N = ctx.NavState;
});

const st = (o = {}) => ({ view: 'main', route: { view: 'main' }, book: null, faces: [], source: 'ui', ...o });

describe('reduce (段階②)', () => {
    it('open は二重に積まない・close は最初の1件だけ外す', () => {
        let s = N.reduce(st(), { type: 'open', id: 'drawer' });
        s = N.reduce(s, { type: 'open', id: 'drawer' });
        expect(s.faces.map((f) => f.id)).toEqual(['drawer']);
        s = N.reduce(s, { type: 'close', id: 'drawer' });
        expect(s.faces).toEqual([]);
    });
    it('view main は本詳細のピン留めも外す (旧 _setBodyView と同じ)', () => {
        const s = N.reduce(st({ book: { asin: 'A', edit: false } }), { type: 'view', view: 'main' });
        expect(s.book).toBeNull();
    });
});

describe('reduce3 / historyOp (段階③)', () => {
    it('本を開く: スマホは book-detail を末尾へ・履歴は push 1回', () => {
        const prev = st({ view: 'bookshelf', route: { view: 'bookshelf', slug: 'all' } });
        const next = N.reduce3(prev, { type: 'openBook3', asin: 'A', edit: false, from: 'all' });
        expect(next.route).toEqual({ view: 'book', asin: 'A', from: 'all' });
        expect(next.faces.map((f) => f.id)).toEqual(['book-detail']);
        expect(N.historyOp(prev, next, { source: 'ui' })).toEqual({ op: 'push' });
    });
    it('別の本へ連続遷移: 段数は1冊分のまま・push', () => {
        const prev = st({ book: { asin: 'A', edit: false }, route: { view: 'book', asin: 'A' }, faces: [{ id: 'book-detail' }] });
        const next = N.reduce3(prev, { type: 'openBook3', asin: 'B' });
        expect(next.faces.map((f) => f.id)).toEqual(['book-detail']);
        expect(N.historyOp(prev, next, { source: 'ui' })).toEqual({ op: 'push' });
    });
    it('× で面を閉じる (route 不変) は go(-1)', () => {
        const prev = st({ faces: [{ id: 'settings-modal' }] });
        const next = N.reduce3(prev, { type: 'close', id: 'settings-modal' });
        expect(N.historyOp(prev, next, { source: 'ui' })).toEqual({ op: 'go', n: -1 });
    });
    it('ドロワーを開いたままホームへ: overlay を外し replace (深さ不変=戻る1回で元へ・①-0 と同じ)', () => {
        const prev = st({ view: 'bookshelf', route: { view: 'bookshelf', slug: 'all' }, faces: [{ id: 'drawer' }] });
        const next = N.reduce3(prev, { type: 'navigate', route: { view: 'main' } });
        expect(next.faces).toEqual([]);
        expect(N.historyOp(prev, next, { source: 'ui' })).toEqual({ op: 'replace' });
    });
    it('本棚切替 (C): route は本棚・book はそのまま・push', () => {
        const prev = st({ view: 'bookshelf', book: { asin: 'A', edit: true }, route: { view: 'book', asin: 'A', from: 's1' } });
        const next = N.reduce3(prev, { type: 'navigate', route: { view: 'bookshelf', slug: 'novel' }, shelfInternalId: 's2' });
        expect(next.route).toEqual({ view: 'bookshelf', slug: 'novel' });
        expect(next.book).toEqual({ asin: 'A', edit: true });
        expect(N.historyOp(prev, next, { source: 'ui' })).toEqual({ op: 'push' });
    });
    it('本棚切替 A/B は定数1つで切り替わる', () => {
        const prev = st({ view: 'bookshelf', book: { asin: 'A', edit: false }, route: { view: 'book', asin: 'A', from: 's1' }, faces: [{ id: 'book-detail' }] });
        N.SHELF_SWITCH_WITH_BOOK = 'A';
        let next = N.reduce3(prev, { type: 'navigate', route: { view: 'bookshelf', slug: 'novel' }, shelfInternalId: 's2' });
        expect(next.book).toBeNull(); expect(next.faces).toEqual([]);
        N.SHELF_SWITCH_WITH_BOOK = 'B';
        next = N.reduce3(prev, { type: 'navigate', route: { view: 'bookshelf', slug: 'novel' }, shelfInternalId: 's2' });
        expect(next.route).toEqual({ view: 'book', asin: 'A', from: 's2' }); expect(next.book).toEqual({ asin: 'A', edit: false });
        N.SHELF_SWITCH_WITH_BOOK = 'C';
    });
    it('× で本を閉じる: replace (旧 closeModal と同じ深さ)', () => {
        const prev = st({ view: 'bookshelf', book: { asin: 'A', edit: false }, route: { view: 'book', asin: 'A', from: 's1' }, faces: [{ id: 'book-detail' }] });
        const next = N.reduce3(prev, { type: 'closeBook3', route: { view: 'bookshelf', slug: 'all' } });
        expect(next.book).toBeNull(); expect(next.faces).toEqual([]);
        expect(N.historyOp(prev, next, { source: 'ui', replace: true })).toEqual({ op: 'replace' });
    });
    it('本を開いたままホームへ: 本詳細も閉じる (旧 _applyRoute main と同じ)・履歴は push (戻るで本詳細に戻れる)', () => {
        const prev = st({ view: 'bookshelf', book: { asin: 'A', edit: false }, route: { view: 'book', asin: 'A', from: 's1' }, faces: [{ id: 'book-detail' }] });
        const next = N.reduce3(prev, { type: 'navigate', route: { view: 'main' } });
        expect(next.book).toBeNull(); expect(next.faces).toEqual([]);
        expect(N.historyOp(prev, next, { source: 'ui' })).toEqual({ op: 'push' });
    });
    // イシュー#1125: 本を選択している状態の段 (bulk-bar) は、本棚が見えている間だけ一番上に在る
    const SHELF = { view: 'bookshelf', slug: 'all' };
    const selecting = (over = {}) => st({ view: 'bookshelf', route: SHELF, faces: [{ id: 'bulk-bar' }], ...over });
    it('選択の段: 別の本棚・ホーム・本の詳細へ移る時は畳み、移った先で置き換える (戻るの予約が在れば引き継ぐ印つき)', () => {
        for (const input of [
            { type: 'navigate', route: { view: 'bookshelf', slug: 'novel' } },
            { type: 'navigate', route: { view: 'main' } },
            { type: 'openBook3', asin: 'A', from: 'all' },
        ]) {
            const prev = selecting();
            const next = N.reduce3(prev, input);
            expect(next.faces.map((f) => f.id)).toEqual(input.type === 'openBook3' ? ['book-detail'] : []);
            expect(N.historyOp(prev, next, { source: 'ui' })).toEqual({ op: 'replace', takeover: true });
        }
    });
    it('選択の段: 「終了」は1段戻る・上に開いた面は段を残して積む', () => {
        const prev = selecting();
        expect(N.historyOp(prev, N.reduce3(prev, { type: 'close', id: 'bulk-bar' }), { source: 'ui' })).toEqual({ op: 'go', n: -1 });
        const over = N.reduce3(prev, { type: 'openRoute3', id: 'shelves-page', route: { view: 'shelves' } });
        expect(over.faces.map((f) => f.id)).toEqual(['bulk-bar', 'shelves-page']);
        expect(N.historyOp(prev, over, { source: 'ui' })).toEqual({ op: 'push' });
    });
    it('選択の段: 引き出しから別の本棚へ移る時は、引き出しの段を置き換える', () => {
        const prev = selecting({ faces: [{ id: 'bulk-bar' }, { id: 'drawer' }] });
        const next = N.reduce3(prev, { type: 'navigate', route: { view: 'bookshelf', slug: 'novel' } });
        expect(next.faces).toEqual([]);
        expect(N.historyOp(prev, next, { source: 'ui' })).toEqual({ op: 'replace' });
    });
    it('選択の段: 開いている同じ本の編集モードの切替では残す・別の本なら畳む', () => {
        const prev = selecting({ book: { asin: 'A', edit: false }, route: { view: 'book', asin: 'A', from: 'all' }, faces: [{ id: 'book-detail' }, { id: 'bulk-bar' }] });
        const same = N.reduce3(prev, { type: 'openBook3', asin: 'A', edit: true, from: 'all' });
        expect(same.faces.map((f) => f.id)).toEqual(['book-detail', 'bulk-bar']);
        expect(same.book).toEqual({ asin: 'A', edit: true });
        expect(N.historyOp(prev, same, { source: 'ui' })).toEqual({ op: 'none' });
        const other = N.reduce3(prev, { type: 'openBook3', asin: 'B', edit: false, from: 'all' });
        expect(other.faces.map((f) => f.id)).toEqual(['book-detail']);
        expect(N.historyOp(prev, other, { source: 'ui' })).toEqual({ op: 'replace', takeover: true });
    });
    it('履歴由来の入力は履歴を書かない', () => {
        const prev = st({ faces: [{ id: 'drawer' }] });
        const next = N.reduce3(prev, { type: 'close', id: 'drawer', source: 'history' });
        expect(N.historyOp(prev, next, { source: 'history' })).toEqual({ op: 'none' });
    });
});

describe('snapshot / historyState / screenDiff', () => {
    it('スナップショットは close 関数を含まず、旧キー (bsModal/d/extra) も書く', () => {
        const s = st({ book: { asin: 'A', edit: true }, route: { view: 'book', asin: 'A' }, faces: [{ id: 'book-detail', close: () => {} }, { id: 'book-memo-modal', extra: { asin: 'A' }, close: () => {} }] });
        const snap = N.snapshot(s, 7);
        expect(snap.faces).toEqual([{ id: 'book-detail', extra: null }, { id: 'book-memo-modal', extra: { asin: 'A' } }]);
        expect(snap.book).toEqual({ asin: 'A', edit: true });
        const hs = N.historyState(snap);
        expect(hs.bsModal).toBe('book-memo-modal'); expect(hs.d).toBe(2); expect(hs.asin).toBe('A'); expect(hs.nav.seq).toBe(7);
    });
    it('着地の差分: 閉じる面は末尾から・開き直す面・アニメ無し', () => {
        const cur = st({ faces: [{ id: 'settings-modal' }, { id: 'settings-cat' }, { id: 'icon-picker-modal' }] });
        const snap = N.snapshot(st({ faces: [{ id: 'settings-modal' }, { id: 'drawer' }] }), 1);
        const d = N.screenDiff(cur, snap);
        expect(d.close.map((f) => f.id)).toEqual(['icon-picker-modal', 'settings-cat']);
        expect(d.open.map((f) => f.id)).toEqual(['drawer']);
        expect(d.animate).toBe(false);
        expect(d.routeChanged).toBe(false);
    });
    it('fromSnapshot は closers から close を引く', () => {
        const snap = N.snapshot(st({ faces: [{ id: 'drawer' }] }), 2);
        const closeDrawer = () => true;
        const s = N.fromSnapshot(snap, { drawer: closeDrawer });
        expect(s.faces[0].close).toBe(closeDrawer); expect(s.source).toBe('history');
    });
});
