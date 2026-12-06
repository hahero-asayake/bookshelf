// 手で入れる読了の日 (notes[asin].readDate・暦の日 'YYYY-MM-DD')。書く所は NoteFields.applyReadDate の1か所
// (アプリの口 saveReadDate・手で足す本の「読み終えた日」はこれを呼ぶだけ)。
// ★の操作では readDate に触らない (NoteFields.stamp・イシュー#899)。口を通して見る: プラグインの updateNote・短文メモの setMemo・
// ハブの合わせ StorageAdapter.mergeRemoteChange・保存の整形 toStored → JSON → 読み込みの整形 fromStored・
// 旧形式の取り込み BookshelfStorage.migrateFromLegacy。年の境目は端末の時差 (process.env.TZ) を Intl で確かめて固定する。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

await import('../../js/note-fields.js');
await import('../../js/book-manager.js');
await import('../../js/storage-adapter.js');
await import('../../js/bookshelf-manager.js');
await import('../../js/plugin-api.js');
await import('../../js/storage.js');
const NF = window.NoteFields;
const SA = window.StorageAdapter;

const T1 = '2026-03-01T05:30:00.000Z';
const NOW = new Date(2026, 11, 6, 9, 0, 0); // 端末の暦で 2026-12-06

function roundTripText(notes) {
    const payload = {};
    Object.entries(notes).forEach(([asin, n]) => { const e = NF.toStored(n); if (e) payload[asin] = e; });
    return JSON.stringify({ notes: payload }, null, 2);
}
function makeApp(notes, books) {
    const saved = [];
    return { saved, userData: { notes, bookshelves: [] }, books, saveUserData: async () => { saved.push(JSON.stringify(notes)); }, updateDisplay() {} };
}
const plugin = (app) => new window.BookshelfPluginAPI(app).forPlugin('p');

beforeEach(() => NF._resetSession());

describe('既にある notes.json の往復', () => {
    it('readDate・知らない欄の在る notes.json を読み込み→保存しても1字も変わらない', () => {
        const text = JSON.stringify({ notes: {
            A1: { memo: 'm', rating: 4, ratedAt: T1, readDate: '2025-12-31' },
            A2: { readDate: '2019-08-15' },
            A3: { rating: 2, hideMemo: true, futureField: { x: 1 } }
        } }, null, 2);
        const loaded = {};
        Object.entries(JSON.parse(text).notes).forEach(([a, n]) => { loaded[a] = NF.fromStored(n); });
        expect(roundTripText(loaded)).toBe(text);
    });
});

describe('書く口の検査 (NoteFields.applyReadDate)', () => {
    const books = { R: { asin: 'R', readStatus: 'READ' }, U: { asin: 'U', readStatus: 'UNKNOWN' } };
    it('蔵書に在る本なら★・READ に依らず書ける。蔵書に無い本は noBook で書かない (イシュー#899)', () => {
        const notes = { S: { rating: 3, memo: '' } };
        expect(NF.applyReadDate(notes, 'R', books.R, '2026-03-04', { now: NOW })).toEqual({ ok: true, readDate: '2026-03-04', changed: true });
        expect(notes.R).toEqual({ memo: '', rating: 0, readDate: '2026-03-04' });
        expect(roundTripText(notes)).toContain('"R": {\n      "readDate": "2026-03-04"\n    }');
        expect(NF.applyReadDate(notes, 'S', { asin: 'S', readStatus: 'UNKNOWN' }, '2026-03-04', { now: NOW }).ok).toBe(true);
        // ★無し・READ でない本にも書ける → 読了になる
        expect(NF.readState(books.U, notes.U).read).toBe(false);
        expect(NF.applyReadDate(notes, 'U', books.U, '2026-03-04', { now: NOW })).toEqual({ ok: true, readDate: '2026-03-04', changed: true });
        expect(notes.U).toEqual({ memo: '', rating: 0, readDate: '2026-03-04' });
        expect(NF.readState(books.U, notes.U)).toMatchObject({ read: true, source: 'readDate' });
        expect(NF.applyReadDate(notes, 'Z', null, '2026-03-04', { now: NOW })).toEqual({ ok: false, reason: 'noBook' });
        expect(NF.applyReadDate(notes, 'Z', null, null, { now: NOW })).toEqual({ ok: false, reason: 'noBook' });
        expect(notes.Z).toBeUndefined();
    });
    it('★無し・READ でない本: 読了日を消すと読了でなくなる', () => {
        const notes = {};
        expect(NF.applyReadDate(notes, 'U', books.U, '2025-06-15', { now: NOW }).ok).toBe(true);
        expect(NF.readState(books.U, notes.U).read).toBe(true);
        expect(NF.applyReadDate(notes, 'U', books.U, null)).toEqual({ ok: true, readDate: null, changed: true });
        expect(NF.readState(books.U, notes.U)).toEqual({ read: false, readAt: null, source: null });
    });
    it.each(['2026-02-30', 'March 4', '2026', '2026-3-4', '2026-03-04T00:00:00Z', 'ばなな', 20260304, '26-03-04'])(
        '形の合わない値 %s は format で書かない', (v) => {
            const notes = {};
            expect(NF.applyReadDate(notes, 'R', books.R, v, { now: NOW })).toEqual({ ok: false, reason: 'format' });
            expect(notes).toEqual({});
        });
    it('1900-01-01 から端末の今日までだけ。前後は range', () => {
        const notes = {};
        expect(NF.applyReadDate(notes, 'R', books.R, '1899-12-31', { now: NOW })).toEqual({ ok: false, reason: 'range' });
        // 2桁の年は JavaScript の日付で 1900年代に化けるので暦の検査で止まる (打ち間違いの 0026 年)
        expect(NF.applyReadDate(notes, 'R', books.R, '0026-03-04', { now: NOW })).toEqual({ ok: false, reason: 'format' });
        expect(NF.applyReadDate(notes, 'R', books.R, '2026-12-07', { now: NOW })).toEqual({ ok: false, reason: 'range' });
        expect(NF.applyReadDate(notes, 'R', books.R, '1900-01-01', { now: NOW }).ok).toBe(true);
        expect(NF.applyReadDate(notes, 'R', books.R, '2026-12-06', { now: NOW }).ok).toBe(true);
    });
    it('null・空で欄ごと消す＝読了の日は★を付けた日 → 不明へ戻る。消す物が無ければ note を作らない', () => {
        const notes = { S: { rating: 3, memo: '', ratedAt: T1, readDate: '2020-01-02' } };
        const book = { asin: 'S', readStatus: 'UNKNOWN' };
        expect(NF.readState(book, notes.S).source).toBe('readDate');
        expect(NF.applyReadDate(notes, 'S', book, null)).toEqual({ ok: true, readDate: null, changed: true });
        expect(notes.S.readDate).toBeUndefined();
        expect(NF.readState(book, notes.S)).toEqual({ read: true, readAt: T1, source: 'ratedAt' });
        const empty = {};
        expect(NF.applyReadDate(empty, 'R', books.R, '')).toEqual({ ok: true, readDate: null, changed: false });
        expect(empty).toEqual({});
    });
});

describe('読む時 (readState)', () => {
    it('形の合わない readDate は無い物として ratedAt → 不明へ進む', () => {
        ['2026-02-30', 'March 4', '2026', 'ばなな', 12345].forEach((v) => {
            expect(NF.readState({}, { rating: 2, ratedAt: T1, readDate: v })).toEqual({ read: true, readAt: T1, source: 'ratedAt' });
            expect(NF.readState({ readStatus: 'READ' }, { readDate: v })).toEqual({ read: true, readAt: null, source: null });
        });
    });
    it('★・READ が無くても notes の readDate が読めれば読了。形の合わない readDate・book 側の readDate では読了にしない', () => {
        expect(NF.readState({ readStatus: 'UNKNOWN' }, { readDate: '2026-03-04' })).toMatchObject({ read: true, source: 'readDate' });
        expect(NF.readState({ readStatus: 'UNKNOWN' }, { readDate: '2026-02-30' })).toEqual({ read: false, readAt: null, source: null });
        expect(NF.readState({ readStatus: 'UNKNOWN', readDate: '2026-03-04' }, {})).toEqual({ read: false, readAt: null, source: null });
        expect(NF.readState(null, { readDate: '2026-03-04' }).read).toBe(true);
    });
    it('今日より後の日も読む (時差の違う端末で入れた今日)', () => {
        expect(NF.readState({ readStatus: 'READ' }, { readDate: '2999-01-01' }).source).toBe('readDate');
        expect(NF.readState({ readStatus: 'UNKNOWN' }, { readDate: '2999-01-01' }).source).toBe('readDate');
    });
});

describe('年の境目 (端末の時差を固定)', () => {
    const saved = process.env.TZ;
    afterEach(() => { process.env.TZ = saved; });
    // widget-pack の年間読書目標と手引きの見本の読み方 (Date.parse → new Date(t) の年・月・日)
    const ymd = (readAt) => { const d = new Date(Date.parse(readAt)); return [d.getFullYear(), d.getMonth() + 1, d.getDate()]; };
    it.each(['America/Los_Angeles', 'Pacific/Pago_Pago', 'Asia/Tokyo', 'Pacific/Kiritimati', 'UTC'])('%s で入れた日の年・月・日のまま読める', (tz) => {
        process.env.TZ = tz;
        expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(tz);
        const st = (d) => NF.readState({ readStatus: 'READ' }, { readDate: d });
        expect(ymd(st('2026-01-01').readAt)).toEqual([2026, 1, 1]);
        expect(ymd(st('2025-12-31').readAt)).toEqual([2025, 12, 31]);
        // 夏時間の切り替えの日 (ロサンゼルスの 2026-03-08・2026-11-01)
        expect(ymd(st('2026-03-08').readAt)).toEqual([2026, 3, 8]);
        expect(ymd(st('2026-11-01').readAt)).toEqual([2026, 11, 1]);
        // 「今日」も端末の暦: その端末の 2026-01-01 の0時5分は、まだ 2025年の UTC の地域でも今日＝2026-01-01
        const justAfter = new Date(2026, 0, 1, 0, 5);
        expect(NF.today({ now: justAfter })).toBe('2026-01-01');
        expect(NF.checkReadDate('2026-01-01', { read: true, now: justAfter })).toEqual({ ok: true, value: '2026-01-01' });
    });
});

describe('★を外す・付け直す (プラグインの updateNote の口)', () => {
    it('READ でない本: ★を外しても readDate は残り読了のまま。付け直しても動かない (イシュー#899)', async () => {
        const app = makeApp({ A: { rating: 3, memo: '', ratedAt: T1, readDate: '2026-03-04' } }, [{ asin: 'A', readStatus: 'UNKNOWN' }]);
        const api = plugin(app);
        await api.updateNote('A', { rating: 0 });
        expect(app.userData.notes.A.readDate).toBe('2026-03-04');
        expect(app.saved.at(-1)).toContain('"readDate":"2026-03-04"');
        expect(api.getReadState('A')).toMatchObject({ read: true, source: 'readDate' });
        await api.updateNote('A', { rating: 5 });
        expect(app.userData.notes.A).toMatchObject({ rating: 5, ratedAt: T1, readDate: '2026-03-04' });
    });
    it('★無し・READ でない本に入れた日: ★を付けても外しても readDate は動かない', async () => {
        const app = makeApp({ A: { rating: 0, memo: '', readDate: '2025-06-15' } }, [{ asin: 'A', readStatus: 'UNKNOWN' }]);
        const api = plugin(app);
        await api.updateNote('A', { rating: 4 });
        expect(app.userData.notes.A).toMatchObject({ rating: 4, readDate: '2025-06-15' });
        await api.updateNote('A', { rating: 0 });
        expect(app.userData.notes.A.readDate).toBe('2025-06-15');
        expect(api.getReadState('A')).toMatchObject({ read: true, source: 'readDate' });
    });
    it('READ でない本: 起動し直した後 (覚えが無い) に★を付けても、前に入れた readDate は残る', async () => {
        const app = makeApp({ A: { rating: 0, memo: '', readDate: '2001-01-01' } }, [{ asin: 'A', readStatus: 'UNKNOWN' }]);
        NF._resetSession();
        await plugin(app).updateNote('A', { rating: 2 });
        expect(app.userData.notes.A.readDate).toBe('2001-01-01');
        expect(NF.readState({ readStatus: 'UNKNOWN' }, app.userData.notes.A).source).toBe('readDate');
    });
    it('READ の本: ★を外しても読了のまま＝readDate は残る。★の付け直し (3→5) でも動かない', async () => {
        const app = makeApp({ R: { rating: 3, memo: '', ratedAt: T1, readDate: '2026-03-04' } }, [{ asin: 'R', readStatus: 'READ' }]);
        const api = plugin(app);
        await api.updateNote('R', { rating: 5 });
        expect(app.userData.notes.R.readDate).toBe('2026-03-04');
        await api.updateNote('R', { rating: 0 });
        expect(app.userData.notes.R.readDate).toBe('2026-03-04');
        expect(api.getReadState('R').source).toBe('readDate');
    });
    it('stamp は readDate に触らない (★を外す・付ける・蔵書に無い本でも)', () => {
        const n = { rating: 3, readDate: '2026-03-04' };
        NF.stamp('X', { ...n }, Object.assign(n, { rating: 0 }));
        expect(n.readDate).toBe('2026-03-04');
        const m = { rating: 0, readDate: '2026-03-04' };
        NF.stamp('Y', { ...m }, Object.assign(m, { rating: 5 }));
        expect(m.readDate).toBe('2026-03-04');
    });
    it('プラグインは readDate を書けない (形の合う日も合わない値も無視される)', async () => {
        const app = makeApp({ A: { rating: 3, memo: '', readDate: '2026-03-04' } }, [{ asin: 'A', readStatus: 'UNKNOWN' }]);
        const api = plugin(app);
        await api.updateNote('A', { readDate: '1999-12-31' });
        await api.updateNote('A', { readDate: 'ばなな', memo: 'x' });
        expect(app.userData.notes.A.readDate).toBe('2026-03-04');
        expect(app.userData.notes.A.memo).toBe('x');
        await api.updateNote('B', { readDate: '2026-01-01' });
        expect(app.userData.notes.B?.readDate).toBeUndefined();
    });
});

describe('短文メモを空にしても readDate の note は消えない (BookshelfManager.setMemo)', () => {
    it('★の無い READ の本: メモを書いて空にしても readDate が残る。何も残らなければ note ごと消える', () => {
        const app = { userData: { notes: { R: { memo: '', rating: 0, readDate: '2019-08-15' }, Q: { memo: 'a', rating: 0 } }, bookshelves: [] } };
        const bm = new window.BookshelfManager(app);
        bm.setMemo('R', 'よかった');
        bm.setMemo('R', '');
        expect(app.userData.notes.R).toMatchObject({ readDate: '2019-08-15' });
        bm.setMemo('Q', '');
        expect(app.userData.notes.Q).toBeUndefined();
    });
});

describe('ハブの合わせ (StorageAdapter.mergeRemoteChange)', () => {
    const P = 'private/notes.json';
    const J = (notes) => JSON.stringify({ notes }, null, 2);
    it('片方だけが readDate を入れた・直した・消した → その値になる', () => {
        const base = J({ A: { rating: 3, ratedAt: T1 }, B: { readDate: '2020-01-01' } });
        const local = J({ A: { rating: 3, ratedAt: T1, readDate: '2026-03-04' }, B: { readDate: '2020-01-01' } });
        const remote = J({ A: { rating: 3, ratedAt: T1 }, B: {} });
        const m = JSON.parse(SA.mergeRemoteChange(P, base, local, remote)).notes;
        expect(m.A.readDate).toBe('2026-03-04');
        expect(m.B.readDate).toBeUndefined();
    });
    it('2台が同じ本に別の日を入れた → 合わせられない (3択へ・日付の欄の早い方の決まりに乗らない)', () => {
        const base = J({ A: { rating: 3 } });
        const out = SA.mergeRemoteChange(P, base, J({ A: { rating: 3, readDate: '2026-03-04' } }), J({ A: { rating: 3, readDate: '2026-02-01' } }));
        expect(out).toBeNull();
    });
});

describe('旧形式の取り込み (BookshelfStorage.migrateFromLegacy)', () => {
    it('★・READ に依らず、形の合う readDate だけを notes へ戻す (イシュー#899)', async () => {
        const written = {};
        const adapter = new Proxy({
            readJSON: async (p) => (p === 'library.json' ? { books: {
                A: { title: 'a', readStatus: 'READ', readDate: '2019-08-15' },
                B: { title: 'b', readStatus: 'UNKNOWN', rating: 2, readDate: '2020-02-02' },
                C: { title: 'c', readStatus: 'UNKNOWN', readDate: '2021-01-01' },
                D: { title: 'd', readStatus: 'READ', readDate: '2026-02-30' }
            } } : null),
            writeJSON: async (p, d) => { written[p] = JSON.parse(JSON.stringify(d)); }
        }, { get: (t, k) => (k in t ? t[k] : async () => null) });
        const storage = new window.BookshelfStorage(adapter);
        await storage.migrateFromLegacy();
        const notes = written['private/notes.json'].notes;
        expect(notes.A).toEqual({ memo: '', rating: 0, hasDetailMemo: false, readDate: '2019-08-15' });
        expect(notes.B.readDate).toBe('2020-02-02');
        expect(notes.C).toEqual({ memo: '', rating: 0, hasDetailMemo: false, readDate: '2021-01-01' });
        expect(notes.D).toBeUndefined();
    });
});

describe('★を変えた時の知らせ (NoteFields.ratingChangeNotice・出すのは読了日が無くなる時だけ)', () => {
    const unread = { asin: 'U', readStatus: 'UNREAD' };
    const read = { asin: 'R', readStatus: 'READ' };
    const at = '2026-03-04T01:00:00.000Z';
    it('(a) READ でない本の★を外す (★を付けた日) → removed', () => {
        const n = NF.ratingChangeNotice(unread, { rating: 3, ratedAt: at }, { rating: 0 });
        expect(n && n.kind).toBe('removed');
        const d = new Date(at);
        expect(n.label).toBe(`${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`);
    });
    it('手で入れた日が在る READ でない本の★を外す → 出さない (読了のまま・イシュー#899)', () => {
        expect(NF.ratingChangeNotice(unread, { rating: 3, ratedAt: at, readDate: '2025-12-31' }, { rating: 0, readDate: '2025-12-31' })).toBeNull();
    });
    it('3場面を stamp を通した後の note で固定する (イシュー#899)', () => {
        const run = (book, prev) => { const next = NF.stamp(book.asin, { ...prev }, { ...prev, rating: 0 }); return NF.ratingChangeNotice(book, prev, next); };
        expect(run(unread, { rating: 3, ratedAt: at, readDate: '2025-12-31' })).toBeNull();
        expect(run(unread, { rating: 3, ratedAt: at })?.kind).toBe('removed');
        expect(run(read, { rating: 3, ratedAt: at })?.kind).toBe('unknown');
    });
    it('(b) READ の本で★を付けた日しか無い★を外す → unknown', () => {
        expect(NF.ratingChangeNotice(read, { rating: 2, ratedAt: at }, { rating: 0 })?.kind).toBe('unknown');
    });
    it('付け直し (★3→★5) は出さない', () => {
        expect(NF.ratingChangeNotice(unread, { rating: 3, ratedAt: at }, { rating: 5, ratedAt: at })).toBeNull();
    });
    it('READ で手で入れた日が在る本の★を外す は出さない', () => {
        expect(NF.ratingChangeNotice(read, { rating: 3, ratedAt: at, readDate: '2025-01-02' }, { rating: 0, readDate: '2025-01-02' })).toBeNull();
    });
    it('日付不明の★を外す は出さない (READ でも READ でなくても)', () => {
        expect(NF.ratingChangeNotice(unread, { rating: 3 }, { rating: 0 })).toBeNull();
        expect(NF.ratingChangeNotice(read, { rating: 3 }, { rating: 0 })).toBeNull();
    });
    it('★を付ける (0→3) は出さない', () => {
        expect(NF.ratingChangeNotice(unread, { rating: 0 }, { rating: 3, ratedAt: at })).toBeNull();
        expect(NF.ratingChangeNotice(unread, null, { rating: 3, ratedAt: at })).toBeNull();
    });
});
