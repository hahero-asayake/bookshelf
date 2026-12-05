// イシュー#853: ★を付けた時刻 (ratedAt)・短文メモを書いた時刻 (memoAt) と、notes の「知らない欄はそのまま通す」読み書き。
// 日付は NoteFields.stamp の1か所で付く。保存の整形 (toStored) → JSON → 読み込みの整形 (fromStored) の往復、
// 短文メモの口 (BookshelfManager.setMemo)・プラグインの口 (updateNote)・ハブの合わせ (StorageAdapter.mergeRemoteChange) を通して見る。
import { describe, it, expect, beforeEach } from 'vitest';

await import('../../js/note-fields.js');
await import('../../js/book-manager.js'); // readDate の暦の日の検査は BookManager の変換を通す (イシュー#866)
await import('../../js/storage-adapter.js');
await import('../../js/bookshelf-manager.js');
await import('../../js/plugin-api.js');
const NF = window.NoteFields;
const SA = window.StorageAdapter;

const T1 = '2026-12-06T05:30:00.000Z';
const T2 = '2026-12-07T01:02:03.000Z';
const T3 = '2026-12-08T09:00:00.000Z';

// 保存先へ書いて読み直す往復 (bookshelf.js の notes.json を作る所・_applyLoadedState と同じ整形)
function roundTrip(notes, localNotes = {}) {
    const payload = {};
    Object.entries(notes).forEach(([asin, n]) => { const e = NF.toStored(n); if (e) payload[asin] = e; });
    const text = JSON.stringify({ notes: payload }, null, 2);
    const back = {};
    Object.entries(JSON.parse(text).notes).forEach(([asin, n]) => { back[asin] = NF.keepLocalDates(localNotes[asin], NF.fromStored(n)); });
    return { text, back };
}
function makeApp(notes = {}) {
    return { userData: { notes, bookshelves: [] }, saveUserData: async () => {}, updateDisplay() {} };
}

beforeEach(() => NF._resetSession());

describe('★の日付 (ratedAt)', () => {
    it('付けると時刻が入り、保存→読み直しで残る', () => {
        const n = { memo: '', rating: 0 };
        const prev = { ...n }; n.rating = 4; NF.stamp('A1', prev, n, { now: T1 });
        expect(n.ratedAt).toBe(T1);
        expect(roundTrip({ A1: n }).back.A1).toEqual({ memo: '', rating: 4, ratedAt: T1 });
    });
    it('付け直しでは動かない・日付不明の★は付け直しても不明のまま', () => {
        const n = { rating: 3, ratedAt: T1 };
        NF.stamp('A1', { ...n }, Object.assign(n, { rating: 5 }), { now: T2 });
        expect(n.ratedAt).toBe(T1);
        const old = { rating: 3 };
        NF.stamp('A2', { ...old }, Object.assign(old, { rating: 5 }), { now: T2 });
        expect(old.ratedAt).toBeUndefined();
    });
    it('外すと消え、同じ起動の間に付け直すと元の時刻へ戻る', () => {
        const n = { rating: 4, ratedAt: T1 };
        NF.stamp('A1', { ...n }, Object.assign(n, { rating: 0 }), { now: T2 });
        expect(n.ratedAt).toBeUndefined();
        expect(roundTrip({ A1: n }).text).not.toContain('ratedAt');
        NF.stamp('A1', { ...n }, Object.assign(n, { rating: 2 }), { now: T3 });
        expect(n.ratedAt).toBe(T1);
        // 起動し直した後 (覚えが無い) は新しい時刻
        NF._resetSession();
        NF.stamp('A1', { ...n }, Object.assign(n, { rating: 0 }), { now: T2 });
        NF._resetSession();
        NF.stamp('A1', { ...n }, Object.assign(n, { rating: 2 }), { now: T3 });
        expect(n.ratedAt).toBe(T3);
    });
});

describe('短文メモの日付 (memoAt)・BookshelfManager.setMemo を通す', () => {
    it('書くと付き、同じ本文の保存で動かず、変えると進み、空にすると消える', () => {
        const app = makeApp();
        const bm = new window.BookshelfManager(app);
        bm.setMemo('A1', 'よい本', { now: T1 });
        expect(app.userData.notes.A1.memoAt).toBe(T1);
        bm.setMemo('A1', 'よい本', { now: T2 });
        expect(app.userData.notes.A1.memoAt).toBe(T1);
        bm.setMemo('A1', 'とてもよい本', { now: T3 });
        expect(app.userData.notes.A1.memoAt).toBe(T3);
        app.userData.notes.A1.rating = 4;
        bm.setMemo('A1', '', { now: T3 });
        expect(app.userData.notes.A1.memoAt).toBeUndefined();
        expect(roundTrip(app.userData.notes).text).not.toContain('memoAt');
    });
    it('長文メモ (hasDetailMemo) を付けても日付は付かない (写しは持たない)', () => {
        const n = { memo: '', rating: 0 };
        NF.stamp('A1', { ...n }, Object.assign(n, { hasDetailMemo: true }), { now: T1 });
        expect(n).toEqual({ memo: '', rating: 0, hasDetailMemo: true });
    });
});

describe('プラグインの updateNote', () => {
    it('日付の欄は書けず、★を付けると本体が付ける', async () => {
        const app = makeApp({ A1: { memo: 'x', rating: 0 } });
        const api = new window.BookshelfPluginAPI(app);
        await api.updateNote('A1', { rating: 5, ratedAt: '1999-01-01T00:00:00.000Z', memoAt: '1999-01-01T00:00:00.000Z' });
        const n = app.userData.notes.A1;
        expect(n.rating).toBe(5);
        expect(n.ratedAt).not.toBe('1999-01-01T00:00:00.000Z');
        expect(typeof n.ratedAt).toBe('string');
        expect(n.memoAt).toBeUndefined(); // 本文は変わっていない・元は日付不明
    });
});

describe('知らない欄はそのまま通す・欄の無い note は変わらない', () => {
    it('既にある notes.json を読んで保存し直しても1字も変わらない', () => {
        const file = JSON.stringify({ notes: {
            A1: { memo: 'メモ', rating: 4, hasDetailMemo: true },
            A2: { rating: 3 },
            A3: { hasDetailMemo: true },
            A4: { memo: 'a', hideMemo: true, hideDetailMemo: true, futureField: { x: 1 } }
        } }, null, 2);
        const loaded = {};
        Object.entries(JSON.parse(file).notes).forEach(([a, n]) => { loaded[a] = NF.fromStored(n); });
        expect(loaded.A2).toEqual({ rating: 3, memo: '' });
        expect(roundTrip(loaded).text).toBe(file);
    });
    it('hideMemo・hideDetailMemo が保存→読み直しで残る', () => {
        const { back } = roundTrip({ A1: { memo: 'a', rating: 0, hideMemo: true, hideDetailMemo: true } });
        expect(back.A1.hideMemo).toBe(true);
        expect(back.A1.hideDetailMemo).toBe(true);
    });
});

describe('読み直し・合わせの反映で手元の日付を残す (keepLocalDates)', () => {
    it('古い版が書いた相手 (日付なし・★同じ) → 手元の日付を残す', () => {
        const local = { A1: { memo: 'm', rating: 4, ratedAt: T1, memoAt: T2 } };
        const { back } = roundTrip({ A1: { memo: 'm', rating: 4 } }, local);
        expect(back.A1).toEqual({ memo: 'm', rating: 4, ratedAt: T1, memoAt: T2 });
    });
    it('古い版の相手が★を付け直した (★あり同士) → ★は相手の値・初めて付けた時刻は手元の物を残す', () => {
        const { back } = roundTrip({ A1: { memo: '', rating: 2 } }, { A1: { rating: 4, ratedAt: T1 } });
        expect(back.A1).toEqual({ memo: '', rating: 2, ratedAt: T1 });
    });
    it('古い版の相手が短文メモを書き換えた → 本文は相手の物・日付は不明', () => {
        const { back } = roundTrip({ A1: { memo: '新しい', rating: 0 } }, { A1: { memo: '古い', memoAt: T1 } });
        expect(back.A1.memoAt).toBeUndefined();
    });
    it('相手が★を外した → 日付も残らない', () => {
        const { back } = roundTrip({ A1: { memo: 'm' } }, { A1: { memo: 'm', rating: 4, ratedAt: T1, memoAt: T2 } });
        expect(back.A1.ratedAt).toBeUndefined();
        expect(back.A1.memoAt).toBe(T2);
    });
    it('両方で付けた (★同じ・日付違い) → ratedAt は早い方・memoAt は遅い方', () => {
        const { back } = roundTrip({ A1: { memo: 'm', rating: 4, ratedAt: T2, memoAt: T1 } }, { A1: { memo: 'm', rating: 4, ratedAt: T1, memoAt: T3 } });
        expect(back.A1.ratedAt).toBe(T1);
        expect(back.A1.memoAt).toBe(T3);
    });
});

describe('ハブの3方向の合わせ (StorageAdapter.mergeRemoteChange)', () => {
    const P = 'private/notes.json';
    const J = (notes) => JSON.stringify({ notes }, null, 2);
    it('2台が同じ本に同じ★を別の時刻に付けた → ぶつからず、早い方の時刻', () => {
        const out = SA.mergeRemoteChange(P, J({}), J({ A1: { rating: 4, ratedAt: T2 } }), J({ A1: { rating: 4, ratedAt: T1 } }));
        expect(out).not.toBeNull();
        expect(JSON.parse(out).notes.A1).toEqual({ rating: 4, ratedAt: T1 });
    });
    it('古い版が日付を落として別の本を変えた → 手元の日付が戻る', () => {
        const base = J({ A1: { rating: 4, ratedAt: T1 } });
        const local = J({ A1: { rating: 4, ratedAt: T1 }, A3: { rating: 2, ratedAt: T3 } });
        const remote = J({ A1: { rating: 4 }, A2: { rating: 5 } });
        const m = JSON.parse(SA.mergeRemoteChange(P, base, local, remote)).notes;
        expect(m.A1.ratedAt).toBe(T1);
        expect(m.A3.ratedAt).toBe(T3);
        expect(m.A2).toEqual({ rating: 5 });
    });
    it('古い版の相手が★を付け直した (日付なし) → ★は相手の値・手元の初めの時刻を残す', () => {
        const base = J({ A1: { rating: 4, ratedAt: T1 } });
        const m = JSON.parse(SA.mergeRemoteChange(P, base, base, J({ A1: { rating: 2 } }))).notes;
        expect(m.A1).toEqual({ rating: 2, ratedAt: T1 });
    });
    it('相手が★を外した (手元は変えていない) → エントリも日付も無い', () => {
        const base = J({ A1: { rating: 4, ratedAt: T1 } });
        const m = JSON.parse(SA.mergeRemoteChange(P, base, base, J({}))).notes;
        expect(m.A1).toBeUndefined();
    });
    it('2台が同じ本のメモを別々に書いた → 今までどおり衝突', () => {
        const out = SA.mergeRemoteChange(P, J({}), J({ A1: { memo: 'a', memoAt: T1 } }), J({ A1: { memo: 'b', memoAt: T2 } }));
        expect(out).toBeNull();
    });
});

describe('年の境目 (TZ は Asia/Tokyo に固定して読む)', () => {
    it('UTC で前の年でも、日本の暦では新しい年に入る時刻を UTC のまま持つ', () => {
        const n = { rating: 0 };
        // 2027-01-01 00:30 JST = 2026-12-31T15:30:00Z
        NF.stamp('A1', { ...n }, Object.assign(n, { rating: 5 }), { now: Date.UTC(2026, 11, 31, 15, 30) });
        expect(n.ratedAt).toBe('2026-12-31T15:30:00.000Z');
        const y = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Tokyo', year: 'numeric' }).format(new Date(n.ratedAt));
        expect(y).toBe('2027');
        expect(roundTrip({ A1: n }).back.A1.ratedAt).toBe('2026-12-31T15:30:00.000Z');
    });
});

describe('読了の決まり (NoteFields.readState) とプラグインの口 (getReadState)', () => {
    const RD = '2026-03-04';
    it('読了＝★が1以上 または readStatus が READ。どちらも無ければ読了でなく日付も不明', () => {
        expect(NF.readState({ readStatus: 'UNKNOWN' }, null)).toEqual({ read: false, readAt: null, source: null });
        expect(NF.readState({ readStatus: 'UNKNOWN' }, { rating: 0, memo: 'x', memoAt: T1 })).toEqual({ read: false, readAt: null, source: null });
        expect(NF.readState(null, { rating: 3, ratedAt: T1 })).toEqual({ read: true, readAt: T1, source: 'ratedAt' });
        expect(NF.readState({ readStatus: 'READ' }, null)).toEqual({ read: true, readAt: null, source: null });
    });
    it('読了の日は readDate → ratedAt → 不明。acquiredTime は使わず、★の無い READ の本の ratedAt (残骸) も使わない', () => {
        expect(NF.readState({ readStatus: 'READ', acquiredTime: 1700000000000 }, null).readAt).toBe(null);
        // readDate は見る端末のその日の正午の時刻で返る・book の側の readDate は読まない (イシュー#866)
        expect(NF.readState({}, { rating: 2, ratedAt: T1, readDate: RD })).toEqual({ read: true, readAt: new Date(2026, 2, 4, 12).toISOString(), source: 'readDate' });
        expect(NF.readState({ readStatus: 'READ', readDate: RD }, null)).toEqual({ read: true, readAt: null, source: null });
        expect(NF.readState({ readStatus: 'READ' }, { rating: 0, ratedAt: T1 }).readAt).toBe(null);
        expect(NF.readState({}, { rating: 4 })).toEqual({ read: true, readAt: null, source: null }); // 日付の無い既にある★
        expect(NF.readState({}, { rating: 4, ratedAt: 'not-a-date' }).readAt).toBe(null);
        expect(NF.readState({ readStatus: 'UNKNOWN', readDate: RD }, null).read).toBe(false); // readDate だけでは読了にしない
    });
    it('★を外すと読了でなくなり、同じ起動の間に付け直すと読了の日は元の時刻に戻る (stamp を通す)', () => {
        const n1 = NF.stamp('A', null, { rating: 3, memo: '' }, { now: T1 });
        expect(NF.readState({}, n1).readAt).toBe(T1);
        const n2 = NF.stamp('A', n1, { ...n1, rating: 0 }, { now: T2 });
        expect(NF.readState({}, n2)).toEqual({ read: false, readAt: null, source: null });
        const n3 = NF.stamp('A', n2, { ...n2, rating: 5 }, { now: T3 });
        expect(NF.readState({}, n3)).toEqual({ read: true, readAt: T1, source: 'ratedAt' });
    });
    it('プラグインの getReadState は ASIN でも Book でも引け、蔵書にもメモにも無い本は null。写しを返す', () => {
        const app = makeApp({ A: { rating: 2, memo: '', ratedAt: T1 } });
        app.books = [{ asin: 'A', readStatus: 'UNKNOWN' }, { asin: 'B', readStatus: 'READ' }, { asin: 'C', readStatus: 'UNKNOWN' }];
        const api = new window.BookshelfPluginAPI(app).forPlugin('p');
        expect(api.getReadState('A')).toEqual({ read: true, readAt: T1, source: 'ratedAt' });
        expect(api.getReadState(app.books[1])).toEqual({ read: true, readAt: null, source: null });
        expect(api.getReadState('C')).toEqual({ read: false, readAt: null, source: null });
        expect(api.getReadState('Z')).toBe(null);
        expect(api.getReadState(null)).toBe(null);
        api.getReadState('A').readAt = 'x';
        expect(app.userData.notes.A.ratedAt).toBe(T1);
    });
});
