// 手で入れる読了の日 (notes[asin].readDate・暦の日 'YYYY-MM-DD')。書く所は NoteFields.applyReadDate の1か所
// (アプリの口 saveReadDate・手で足す本の「読み終えた日」はこれを呼ぶだけ)。
// ★の操作では readDate に触らない (NoteFields.stamp・イシュー#899)。口を通して見る: プラグインの updateNote・短文メモの setMemo・
// ハブの合わせ StorageAdapter.mergeRemoteChange・保存の整形 toStored → JSON → 読み込みの整形 fromStored・
// 旧形式の取り込み BookshelfStorage.migrateFromLegacy。年の境目は端末の時差 (process.env.TZ) を Intl で確かめて固定する。
// 手で選ぶ読了の印 (notes[asin].readMark・'none'＝なし／'unknown'＝不明・イシュー#903) も同じ口を通して見る。
// アプリの口 saveReadDate と書き出し buildExportData は js/bookshelf.js から本文を切り出して最小の stub に付けて呼ぶ。
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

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
        expect(NF.applyReadDate(notes, 'R', books.R, '2026-03-04', { now: NOW })).toEqual({ ok: true, readDate: '2026-03-04', readMark: null, changed: true });
        expect(notes.R).toEqual({ memo: '', rating: 0, readDate: '2026-03-04' });
        expect(roundTripText(notes)).toContain('"R": {\n      "readDate": "2026-03-04"\n    }');
        expect(NF.applyReadDate(notes, 'S', { asin: 'S', readStatus: 'UNKNOWN' }, '2026-03-04', { now: NOW }).ok).toBe(true);
        // ★無し・READ でない本にも書ける → 読了になる
        expect(NF.readState(books.U, notes.U).read).toBe(false);
        expect(NF.applyReadDate(notes, 'U', books.U, '2026-03-04', { now: NOW })).toEqual({ ok: true, readDate: '2026-03-04', readMark: null, changed: true });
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
        expect(NF.applyReadDate(notes, 'U', books.U, null)).toEqual({ ok: true, readDate: null, readMark: null, changed: true });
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
        expect(NF.applyReadDate(notes, 'S', book, null)).toEqual({ ok: true, readDate: null, readMark: null, changed: true });
        expect(notes.S.readDate).toBeUndefined();
        expect(NF.readState(book, notes.S)).toEqual({ read: true, readAt: T1, source: 'ratedAt' });
        const empty = {};
        expect(NF.applyReadDate(empty, 'R', books.R, '')).toEqual({ ok: true, readDate: null, readMark: null, changed: false });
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

/** class の中のメソッドの本文 (4字下げの「name(」の行から、次の4字下げの「}」の行まで・decide-loaded-state.test.js と同じ切り出し) */
function appMethods(names) {
    const lines = fs.readFileSync(path.resolve(process.cwd(), 'js/bookshelf.js'), 'utf8').split(/\r?\n/);
    const body = names.map((name) => {
        const start = lines.findIndex((l) => l.startsWith(`    ${name}(`));
        if (start < 0) throw new Error(`${name} が js/bookshelf.js に見つからない`);
        const end = lines.findIndex((l, i) => i > start && l === '    }');
        return lines.slice(start, end + 1).join('\n');
    }).join('\n');
    return new Function('NoteFields', `return class { ${body} }`)(NF);
}

describe('手で選ぶ読了の印 (notes[asin].readMark・イシュー#903)', () => {
    const at = '2026-03-04T01:00:00.000Z';
    const read = { asin: 'R', readStatus: 'READ' };
    const unread = { asin: 'U', readStatus: 'UNKNOWN' };

    it('readState の優先: 暦の日の readDate → なし → 不明 → ★・READ', () => {
        // 日付＋なし → 日付で読了 (日付が先)
        expect(NF.readState(unread, { readDate: '2026-03-04', readMark: 'none' })).toMatchObject({ read: true, source: 'readDate' });
        expect(NF.readState(read, { rating: 4, ratedAt: at, readDate: '2026-03-04', readMark: 'unknown' })).toMatchObject({ read: true, source: 'readDate' });
        // なし＋★＋READ → 読了でない
        expect(NF.readState(read, { rating: 5, ratedAt: at, readMark: 'none' })).toEqual({ read: false, readAt: null, source: null });
        // 不明＋★ (★を付けた日) → 読了で日付不明 (年に数えない)
        expect(NF.readState(unread, { rating: 3, ratedAt: at, readMark: 'unknown' })).toEqual({ read: true, readAt: null, source: null });
        // 不明だけ (★も READ も無い) → 読了
        expect(NF.readState(unread, { readMark: 'unknown' })).toEqual({ read: true, readAt: null, source: null });
        expect(NF.readState(null, { readMark: 'unknown' }).read).toBe(true);
        // ほかの値は無い物 (★・READ から決める)
        ['foo', 'NONE', '', 1, true, null].forEach((v) => {
            expect(NF.readState(unread, { rating: 3, ratedAt: at, readMark: v })).toEqual({ read: true, readAt: at, source: 'ratedAt' });
            expect(NF.readState(unread, { readMark: v })).toEqual({ read: false, readAt: null, source: null });
            expect(NF.readState(read, { readMark: v })).toEqual({ read: true, readAt: null, source: null });
        });
        // 形の合わない readDate は無い物＝印へ進む。book 側の readMark は読まない
        expect(NF.readState(read, { readDate: '2026-02-30', readMark: 'none' })).toEqual({ read: false, readAt: null, source: null });
        expect(NF.readState({ ...read, readMark: 'none' }, {})).toEqual({ read: true, readAt: null, source: null });
    });

    it('readMarkValue は none・unknown だけを通す', () => {
        expect(NF.readMarkValue('none')).toBe('none');
        expect(NF.readMarkValue('unknown')).toBe('unknown');
        ['foo', 'None', '', null, undefined, 0, {}].forEach((v) => expect(NF.readMarkValue(v)).toBeNull());
    });

    it('applyReadDate: 日付と印は片方だけ・null で両方消す・changed は組で決める・蔵書に無い本は noBook', () => {
        const book = { asin: 'A', readStatus: 'READ' };
        const notes = {};
        expect(NF.applyReadDate(notes, 'A', book, 'none', { now: NOW })).toEqual({ ok: true, readDate: null, readMark: 'none', changed: true });
        expect(notes.A).toEqual({ memo: '', rating: 0, readMark: 'none' });
        expect(NF.readState(book, notes.A).read).toBe(false);
        // 同じ印をもう一度 → 変わらない
        expect(NF.applyReadDate(notes, 'A', book, 'none', { now: NOW })).toEqual({ ok: true, readDate: null, readMark: 'none', changed: false });
        // 日付を書く → 印が消える
        expect(NF.applyReadDate(notes, 'A', book, '2026-03-04', { now: NOW })).toEqual({ ok: true, readDate: '2026-03-04', readMark: null, changed: true });
        expect(notes.A).toEqual({ memo: '', rating: 0, readDate: '2026-03-04' });
        // 印を書く → 日付が消える
        expect(NF.applyReadDate(notes, 'A', book, 'unknown', { now: NOW })).toEqual({ ok: true, readDate: null, readMark: 'unknown', changed: true });
        expect(notes.A).toEqual({ memo: '', rating: 0, readMark: 'unknown' });
        // 印から別の印
        expect(NF.applyReadDate(notes, 'A', book, 'none').changed).toBe(true);
        expect(notes.A.readMark).toBe('none');
        // null・'' で両方消える (2台の合わせで両方残った形も)
        notes.A.readDate = '2020-01-01';
        expect(NF.applyReadDate(notes, 'A', book, null)).toEqual({ ok: true, readDate: null, readMark: null, changed: true });
        expect(notes.A).toEqual({ memo: '', rating: 0 });
        expect(NF.readState(book, notes.A)).toEqual({ read: true, readAt: null, source: null });
        expect(NF.applyReadDate(notes, 'A', book, '')).toEqual({ ok: true, readDate: null, readMark: null, changed: false });
        // note の無い本に印を書くと note を作る
        expect(NF.applyReadDate(notes, 'B', unread, 'unknown').ok).toBe(true);
        expect(notes.B).toEqual({ memo: '', rating: 0, readMark: 'unknown' });
        // 蔵書に無い本には書かない
        expect(NF.applyReadDate(notes, 'Z', null, 'none')).toEqual({ ok: false, reason: 'noBook' });
        expect(NF.applyReadDate(notes, 'Z', null, 'unknown')).toEqual({ ok: false, reason: 'noBook' });
        expect(notes.Z).toBeUndefined();
        // 印でも日付でもない値・範囲の外の日は書かない (今の印を変えない)
        notes.A.readMark = 'unknown';
        expect(NF.applyReadDate(notes, 'A', book, 'foo')).toEqual({ ok: false, reason: 'format' });
        expect(NF.applyReadDate(notes, 'A', book, 'NONE')).toEqual({ ok: false, reason: 'format' });
        expect(NF.applyReadDate(notes, 'A', book, '2026-12-07', { now: NOW })).toEqual({ ok: false, reason: 'range' });
        expect(notes.A).toEqual({ memo: '', rating: 0, readMark: 'unknown' });
    });

    it('アプリの口 saveReadDate: 印を書いて保存し note:updated を出す。変わらなければ保存しない', async () => {
        const App = appMethods(['saveReadDate']);
        const app = new App();
        const saved = [];
        const emitted = [];
        app.userData = { notes: { R: { memo: '', rating: 3, ratedAt: at, readDate: '2025-01-02' } } };
        app.books = [read];
        app.saveUserData = async () => { saved.push(JSON.stringify(app.userData.notes)); };
        app.pluginAPI = { _emit: (ev, p) => emitted.push([ev, p.asin, { ...p.note }]) };
        expect(await app.saveReadDate('R', 'none')).toEqual({ ok: true, readDate: null, readMark: 'none' });
        expect(app.userData.notes.R).toEqual({ memo: '', rating: 3, ratedAt: at, readMark: 'none' });
        expect(saved).toHaveLength(1);
        expect(emitted).toEqual([['note:updated', 'R', { memo: '', rating: 3, ratedAt: at, readMark: 'none' }]]);
        expect(await app.saveReadDate('R', 'none')).toEqual({ ok: true, readDate: null, readMark: 'none' });
        expect(saved).toHaveLength(1);
        expect(await app.saveReadDate('R', null)).toEqual({ ok: true, readDate: null, readMark: null });
        expect(app.userData.notes.R).toEqual({ memo: '', rating: 3, ratedAt: at });
        expect(await app.saveReadDate('X', 'unknown')).toEqual({ ok: false, reason: 'noBook' });
        expect(saved).toHaveLength(2);
    });

    it('★の操作 (stamp)・プラグインの updateNote は readMark に触らない。プラグインは readMark を書けない', async () => {
        const n = { rating: 3, ratedAt: at, readMark: 'none' };
        NF.stamp('X', { ...n }, Object.assign(n, { rating: 0 }));
        expect(n.readMark).toBe('none');
        NF.stamp('X', { ...n }, Object.assign(n, { rating: 4 }));
        expect(n.readMark).toBe('none');
        const app = makeApp({ A: { rating: 3, memo: '', ratedAt: at, readMark: 'unknown' } }, [{ asin: 'A', readStatus: 'UNKNOWN' }]);
        const api = plugin(app);
        await api.updateNote('A', { rating: 0 });
        expect(app.userData.notes.A.readMark).toBe('unknown');
        expect(api.getReadState('A')).toEqual({ read: true, readAt: null, source: null });
        await api.updateNote('A', { readMark: 'none', memo: 'x' });
        expect(app.userData.notes.A).toMatchObject({ readMark: 'unknown', memo: 'x' });
        await api.updateNote('B', { readMark: 'none' });
        expect(app.userData.notes.B?.readMark).toBeUndefined();
    });

    it('stripDates が readMark を外す', () => {
        expect(NF.stripDates({ readMark: 'none', readDate: '2026-01-01', ratedAt: at, memoAt: at, memo: 'm', rating: 2 })).toEqual({ memo: 'm', rating: 2 });
    });

    it('★を変えた時の知らせ: 手で選んだ印のある本は出さない (stamp を通した後の note で)', () => {
        const run = (book, prev, rating) => { const next = NF.stamp(book.asin, { ...prev }, { ...prev, rating }); return NF.ratingChangeNotice(book, prev, next); };
        [read, unread].forEach((book) => ['none', 'unknown'].forEach((mark) => {
            expect(run(book, { rating: 3, ratedAt: at, readMark: mark }, 0)).toBeNull();
            expect(run(book, { rating: 0, readMark: mark }, 4)).toBeNull();
        }));
    });

    it('保存の整形 → JSON → 読み込みの整形で readMark が1字も変わらない (知らない値も通す)', () => {
        const text = JSON.stringify({ notes: {
            A: { readMark: 'none' },
            B: { rating: 3, ratedAt: at, readMark: 'unknown' },
            C: { readMark: 'someday' }
        } }, null, 2);
        const loaded = {};
        Object.entries(JSON.parse(text).notes).forEach(([a, n]) => { loaded[a] = NF.fromStored(n); });
        expect(roundTripText(loaded)).toBe(text);
        expect(NF.readState(read, loaded.C)).toEqual({ read: true, readAt: null, source: null });
    });

    it('短文メモを空にしても readMark の note は消えない (BookshelfManager.setMemo)', () => {
        const app = { userData: { notes: { R: { memo: 'a', rating: 0, readMark: 'none' } }, bookshelves: [] } };
        new window.BookshelfManager(app).setMemo('R', '');
        expect(app.userData.notes.R).toMatchObject({ readMark: 'none' });
    });

    describe('ハブの合わせ (StorageAdapter.mergeRemoteChange)', () => {
        const P = 'private/notes.json';
        const J = (notes) => JSON.stringify({ notes }, null, 2);
        it('片方だけが印を入れた・変えた・消した → その値になる', () => {
            const base = J({ A: { rating: 3, ratedAt: T1 }, B: { readMark: 'none' }, C: { readMark: 'unknown' } });
            const local = J({ A: { rating: 3, ratedAt: T1, readMark: 'none' }, B: { readMark: 'none' }, C: {} });
            const remote = J({ A: { rating: 3, ratedAt: T1 }, B: { readMark: 'unknown' }, C: { readMark: 'unknown' } });
            const m = JSON.parse(SA.mergeRemoteChange(P, base, local, remote)).notes;
            expect(m.A.readMark).toBe('none');
            expect(m.B.readMark).toBe('unknown');
            expect(m.C?.readMark).toBeUndefined();
        });
        it('2台が同じ本に別の印を入れた・片方が変えて片方が消した → 合わせられない (3択へ)', () => {
            expect(SA.mergeRemoteChange(P, J({ A: { rating: 3 } }), J({ A: { rating: 3, readMark: 'none' } }), J({ A: { rating: 3, readMark: 'unknown' } }))).toBeNull();
            expect(SA.mergeRemoteChange(P, J({ A: { readMark: 'none' } }), J({ A: { readMark: 'unknown' } }), J({ A: {} }))).toBeNull();
        });
        it('片方が日付・片方が印を入れた → 両方残り、読了の決まりは日付が先', () => {
            const out = SA.mergeRemoteChange(P, J({ A: { rating: 3 } }), J({ A: { rating: 3, readDate: '2026-03-04' } }), J({ A: { rating: 3, readMark: 'none' } }));
            const m = JSON.parse(out).notes;
            expect(m.A).toMatchObject({ readDate: '2026-03-04', readMark: 'none' });
            expect(NF.readState(read, m.A)).toMatchObject({ read: true, source: 'readDate' });
        });
    });

    it('往復: 書き出し (buildExportData) → 旧形式の取り込み (migrateFromLegacy) で readMark が戻る。ほかの値は戻さない', async () => {
        const App = appMethods(['buildExportData']);
        const app = new App();
        app.userData = { settings: {}, bookshelves: [], bookOrder: {}, notes: {
            N: { memo: '', rating: 4, ratedAt: at, readMark: 'none' },
            K: { memo: '', rating: 0, readMark: 'unknown' },
            D: { memo: '', rating: 0, readDate: '2025-05-05', readMark: 'none' },
            F: { memo: '', rating: 0, readMark: 'foo' },
            P: { memo: '', rating: 2 }
        } };
        app.books = ['N', 'K', 'D', 'F', 'P'].map((asin) => ({ asin, title: asin, readStatus: asin === 'N' ? 'READ' : 'UNKNOWN' }));
        const exported = app.buildExportData();
        expect(exported.books.N.readMark).toBe('none');
        expect(exported.books.K.readMark).toBe('unknown');
        expect(exported.books.P.readMark).toBeUndefined();
        const written = {};
        const adapter = new Proxy({
            readJSON: async (p) => (p === 'library.json' ? JSON.parse(JSON.stringify(exported)) : null),
            writeJSON: async (p, d) => { written[p] = JSON.parse(JSON.stringify(d)); }
        }, { get: (t, k) => (k in t ? t[k] : async () => null) });
        await new window.BookshelfStorage(adapter).migrateFromLegacy();
        const notes = written['private/notes.json'].notes;
        expect(notes.N).toEqual({ memo: '', rating: 4, hasDetailMemo: false, ratedAt: at, readMark: 'none' });
        expect(notes.K).toEqual({ memo: '', rating: 0, hasDetailMemo: false, readMark: 'unknown' });
        expect(notes.D).toEqual({ memo: '', rating: 0, hasDetailMemo: false, readDate: '2025-05-05', readMark: 'none' });
        expect(notes.F).toBeUndefined();
        expect(NF.readState({ readStatus: 'READ' }, notes.N).read).toBe(false);
        expect(NF.readState({ readStatus: 'UNKNOWN' }, notes.K).read).toBe(true);
    });
});

// イシュー#929: 読了日の3択の値と字は NoteFields.READ_CHOICES の1か所。手で足す本の入口 (index.html の静的な radio) が同じか突き合わせる
describe('READ_CHOICES と手で足す本の「読み終えた日」の radio', () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'index.html'), 'utf8');
    const start = html.indexOf('<div class="manual-readdate">');
    const block = html.slice(start, html.indexOf('</fieldset>', start));
    it('値と字と順が同じ・初めの選びは「なし」・日付の欄は「日付」と同じ行', () => {
        expect(start).toBeGreaterThan(0);
        const opts = [...block.matchAll(/<input type="radio"[^>]*name="manual-read-kind" value="([a-z]+)"( checked)?><span>([^<]+)<\/span>/g)]
            .map((m) => ({ value: m[1], label: m[3], checked: !!m[2] }));
        expect(opts.map(({ value, label }) => ({ value, label }))).toEqual(NF.READ_CHOICES.map(({ value, label }) => ({ value, label })));
        expect(opts.filter((o) => o.checked).map((o) => o.value)).toEqual(['none']);
        const line = block.slice(block.indexOf('<div class="bd-readdate-line">'), block.indexOf('</div>', block.indexOf('<div class="bd-readdate-line">')));
        expect(line).toContain('value="date"');
        expect(line).toContain('id="manual-acquired-date"');
        expect(block).toMatch(/<legend>読み終えた日（任意）<\/legend>/);
    });
    it('値は readMark の印と日付の3つ (unknown・none は readMarkValue が読める)', () => {
        expect(NF.READ_CHOICES.map((c) => c.value)).toEqual(['date', 'unknown', 'none']);
        expect(NF.readMarkValue('unknown')).toBe('unknown');
        expect(NF.readMarkValue('none')).toBe('none');
        expect(Object.isFrozen(NF.READ_CHOICES)).toBe(true);
    });
});
