// イシュー#1162: この端末のフォルダでも、別の端末 (または外のエディタ) が先に書いていた分を黙って上書きしない。
// フォルダには版の印 (ETag・sha) が無いので、この端末が最後に読んだ・書いた中身を控え、書く前に今の中身と比べる。
// 1つのフォルダを2つの LocalFSAdapter (この端末 A・相手 B) が読み書きする形で、止まる事・相手の中身が残る事と、
// 自分の続きの保存・読み直した後・読んだ事の無いファイルは今までどおり通る事を見る (ハブ・GitHub は remote-changed-stays-1157)。
import { describe, it, expect, beforeEach } from 'vitest';

await import('../../js/storage-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/storage.js');
const { LocalFSAdapter, StorageAdapter } = globalThis;
const BookshelfStorage = window.BookshelfStorage;

const MEMO = 'private/books/B1__本.md';
const NOTES = 'private/notes.json';
const SHELF = 'private/bookshelves/s1.json';
const CHANGED = 'LocalRemoteChangedError';
const str = (o) => JSON.stringify(o, null, 2);
const notes = (memo) => ({ notes: { b: { memo } } });
const tryIt = async (fn) => { try { await fn(); return 'ok'; } catch (e) { return e.name; } };

// フォルダの模擬。本物と同じく、getFileHandle({create:true}) は空のファイルを作り、中身は close で入れ替わる
function makeFolder() {
    const files = new Map(); const dirs = new Set();
    const F = { files, writes: [], failWrite: null, missing: false, beforeClose: null };
    const notFound = () => Object.assign(new Error('not found'), { name: 'NotFoundError' });
    const handle = (prefix) => ({
        async getDirectoryHandle(name, { create = false } = {}) {
            const p = `${prefix}${name}/`;
            if (F.missing || (!create && !dirs.has(p) && ![...files.keys()].some((k) => k.startsWith(p)))) throw notFound();
            dirs.add(p); return handle(p);
        },
        async getFileHandle(name, { create = false } = {}) {
            const p = `${prefix}${name}`;
            if (F.missing || (!files.has(p) && !create)) throw notFound();
            if (!files.has(p)) files.set(p, '');
            return {
                getFile: async () => ({ text: async () => files.get(p) }),
                createWritable: async () => {
                    if (F.failWrite === p) throw new Error(`書けない: ${p}`);
                    let buf = '';
                    return { write: async (t) => { buf += t; }, close: async () => { files.set(p, buf); F.writes.push(p); if (F.beforeClose) await F.beforeClose(p); } };
                }
            };
        },
        async removeEntry(name) { const p = `${prefix}${name}`; if (F.missing || !files.delete(p)) throw notFound(); }
    });
    F.handle = () => handle('');
    F.device = () => { const adapter = new LocalFSAdapter(); adapter.setDirHandle(F.handle()); return { adapter, storage: new BookshelfStorage(adapter) }; };
    return F;
}

let F; let A; let B;
beforeEach(() => { try { localStorage.clear(); } catch (_) { /* 無視 */ } F = makeFolder(); A = F.device(); B = F.device(); });
const writeMemo = (text, d = A) => d.storage.writeBookMemo('B1', '本', text);
const readMemo = (d = A) => d.storage.readBookMemo('B1', '本');
const put = (path, data) => ({ op: 'put', path, kind: 'json', data });
const batch = (...entries) => A.storage.syncBatch(entries);

describe('#1162 フォルダ: 1件ずつ書く道', () => {
    it('相手が変えていた時: 1回目から止まり、2回目も3回目も止まって、フォルダは相手の中身のまま', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); await readMemo(B);
        await writeMemo('前の本文\nBの行', B);
        for (let i = 0; i < 3; i++) expect(await tryIt(() => writeMemo('前の本文\nAの行'))).toBe(CHANGED);
        expect(F.files.get(MEMO)).toBe('前の本文\nBの行');
    });

    it('writeJSON も同じく止まる', async () => {
        F.files.set(NOTES, str(notes('元'))); await A.storage.readJSON(NOTES);
        F.files.set(NOTES, str(notes('Bが直した')));
        for (let i = 0; i < 2; i++) expect(await tryIt(() => A.storage.writeJSON(NOTES, notes('Aが直した')))).toBe(CHANGED);
        expect(F.files.get(NOTES)).toBe(str(notes('Bが直した')));
    });

    it('止まったエラーは、食い違いの箱を出す判定 (isRemoteConflict・isRemoteChanged) に当たり、字はハブ・GitHub と同じ', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); F.files.set(MEMO, 'Bの本文');
        const err = await writeMemo('Aの本文').catch((e) => e);
        expect([StorageAdapter.isRemoteConflict(err), StorageAdapter.isRemoteChanged(err)]).toEqual([true, true]);
        expect(err && err.message).toBe(`${MEMO} は他の場所で更新されています。内容を確認して保存し直してください。`);
    });

    it('読み直した後は書ける', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); F.files.set(MEMO, 'Bの本文');
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
        expect(await readMemo()).toBe('Bの本文');
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
        expect(F.files.get(MEMO)).toBe('Aの本文');
    });

    it('自分が続けて書く・読まずにまた書く・同時に書くのは止まらない', async () => {
        for (const t of ['1回目', '2回目', '2回目', '3回目']) expect(await tryIt(() => writeMemo(t))).toBe('ok');
        expect(await Promise.all(['a', 'b', 'c'].map((t) => tryIt(() => A.adapter.writeText(MEMO, t))))).toEqual(['ok', 'ok', 'ok']);
        expect(F.files.get(MEMO)).toBe('c');
    });

    it('読みの途中に自分が書いた時、古い読みで控えが戻らない (次の保存が止まらない)', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo();
        const orig = A.adapter._readTextRaw.bind(A.adapter); let release; const gate = new Promise((r) => { release = r; });
        A.adapter._readTextRaw = async (p) => { const t = await orig(p); await gate; return t; };
        const slow = readMemo(); A.adapter._readTextRaw = orig;
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
        release(); await slow;
        expect(await tryIt(() => writeMemo('Aの本文2'))).toBe('ok');
    });

    it('初めて書くファイルと、在るが読んだ事の無いファイルは、今までどおり書ける', async () => {
        expect(await tryIt(() => writeMemo('新しい'))).toBe('ok');
        F.files.set(NOTES, str(notes('前からある')));
        expect(await tryIt(() => A.storage.writeJSON(NOTES, notes('A')))).toBe('ok');
        expect([F.files.get(MEMO), F.files.get(NOTES)]).toEqual(['新しい', str(notes('A'))]);
    });

    it('無いと読んだ後に相手が作っていたら止まる', async () => {
        expect(await readMemo()).toBeNull();
        await writeMemo('Bの本文', B);
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
        expect(F.files.get(MEMO)).toBe('Bの本文');
    });

    it('相手が消していた時: 止まって作り直さない。読み直した後は書ける', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); await B.adapter.deleteFile(MEMO);
        for (let i = 0; i < 2; i++) expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
        expect(F.files.has(MEMO)).toBe(false);
        expect(await readMemo()).toBeNull();
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
    });

    it('自分が消した後は作り直せる', async () => {
        await writeMemo('本文'); await A.adapter.deleteFile(MEMO);
        expect(await tryIt(() => writeMemo('作り直した'))).toBe('ok');
    });

    it('書き込みが途中で失敗した後のやり直しは、自分の書きかけを相手の変更と取り違えない', async () => {
        expect(await readMemo()).toBeNull();
        F.failWrite = MEMO; // 空のファイルだけができて、中身が入らない
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('Error');
        F.failWrite = null;
        expect(await tryIt(() => writeMemo('Aの本文2'))).toBe('ok');
        F.beforeClose = async () => { F.beforeClose = null; throw new Error('結果が分からない'); }; // 中身は入ったのに失敗で返る
        expect(await tryIt(() => writeMemo('Aの本文3'))).toBe('Error');
        expect(F.files.get(MEMO)).toBe('Aの本文3');
        expect(await tryIt(() => writeMemo('Aの本文4'))).toBe('ok');
    });

    it('フォルダごと無い時は、他の場所の変更でなく、フォルダが無い失敗 (NotFoundError) のまま', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); F.missing = true;
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('NotFoundError');
    });
});

describe('#1162 フォルダ: 在るかを確かめた時の控え (外のエディタで開く道の bookMemoExists)', () => {
    it('相手が消した後、在るかを確かめて無いと分かった時は作れる (ハブ・GitHub と同じ)', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); F.files.delete(MEMO);
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
        expect(await A.storage.bookMemoExists('B1', '本')).toBe(false);
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
        expect(F.files.get(MEMO)).toBe('Aの本文');
    });

    it('無いと分かった後に相手が作り直していたら止まる', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); F.files.delete(MEMO);
        expect(await A.storage.bookMemoExists('B1', '本')).toBe(false);
        F.files.set(MEMO, 'Bが作り直した');
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
        expect(F.files.get(MEMO)).toBe('Bが作り直した');
    });

    it('在る時は控えを動かさない＝相手が変えていれば、確かめた後も止まる', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); F.files.set(MEMO, 'Bの本文');
        expect(await A.storage.bookMemoExists('B1', '本')).toBe(true);
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
    });

    it('確かめている間に自分が作り終えた時は、その書き込みの控えを消さない (続きの保存が止まらない)', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); F.files.delete(MEMO); await readMemo();
        const dir = A.adapter._resolveDir.bind(A.adapter);
        let hold; const wait = new Promise((r) => { hold = r; });
        // 確かめの方だけを、無いと分かった所で待たせる
        A.adapter._resolveDir = async (...a) => { A.adapter._resolveDir = dir; const d = await dir(...a); return { getFileHandle: async (n) => { try { return await d.getFileHandle(n); } catch (e) { await wait; throw e; } } }; };
        const check = A.storage.bookMemoExists('B1', '本');
        expect(await tryIt(() => writeMemo('1回目'))).toBe('ok');
        hold(); await check;
        expect(await tryIt(() => writeMemo('2回目'))).toBe('ok');
    });
});

describe('#1162 フォルダ: まとめて書く道', () => {
    it('1件でも止まれば1つも書かない。2回目も止まる', async () => {
        F.files.set(NOTES, str(notes('元'))); F.files.set(SHELF, str({ books: ['B1'] }));
        await A.storage.readJSON(NOTES); await A.storage.readJSON(SHELF);
        F.files.set(NOTES, str(notes('Bが直した'))); F.writes.length = 0;
        for (let i = 0; i < 2; i++) expect(await tryIt(() => batch(put(SHELF, { books: ['B1', 'B2'] }), put(NOTES, notes('Aが直した'))))).toBe(CHANGED);
        expect(F.writes).toEqual([]);
        expect([F.files.get(SHELF), F.files.get(NOTES)]).toEqual([str({ books: ['B1'] }), str(notes('Bが直した'))]);
    });

    it('1件ずつの道で止まった後に、まとめて書いても止まる。読み直した後は書ける', async () => {
        F.files.set(NOTES, str(notes('元'))); await A.storage.readJSON(NOTES); F.files.set(NOTES, str(notes('Bが直した')));
        expect(await tryIt(() => A.storage.writeJSON(NOTES, notes('Aが直した')))).toBe(CHANGED);
        expect(await tryIt(() => batch(put(NOTES, notes('Aが直した'))))).toBe(CHANGED);
        await A.storage.readJSON(NOTES);
        expect(await tryIt(() => batch(put(NOTES, notes('Aが直した'))))).toBe('ok');
        expect(F.files.get(NOTES)).toBe(str(notes('Aが直した')));
    });

    it('相手が消したファイルは作り直す', async () => {
        F.files.set(NOTES, str(notes('元'))); await A.storage.readJSON(NOTES); F.files.delete(NOTES);
        expect(await tryIt(() => batch(put(NOTES, notes('Aが直した'))))).toBe('ok');
        expect(F.files.get(NOTES)).toBe(str(notes('Aが直した')));
    });

    it('消す指示: 相手が変えていたら1回目は止まり、2回目は消す', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); F.files.set(MEMO, 'Bの本文');
        expect(await tryIt(() => batch({ op: 'delete', path: MEMO }))).toBe(CHANGED);
        expect(F.files.get(MEMO)).toBe('Bの本文');
        expect(await tryIt(() => batch({ op: 'delete', path: MEMO }))).toBe('ok');
        expect(F.files.has(MEMO)).toBe(false);
    });

    it('消す指示: 1回目の後に読み直したら、数え直す', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo(); F.files.set(MEMO, 'Bの本文');
        expect(await tryIt(() => batch({ op: 'delete', path: MEMO }))).toBe(CHANGED);
        await readMemo(); F.files.set(MEMO, 'Bの本文2');
        expect(await tryIt(() => batch({ op: 'delete', path: MEMO }))).toBe(CHANGED);
    });

    it('消す指示: 読んだ事の無いファイル・もう無いファイル・変わっていないファイルは止まらない', async () => {
        F.files.set(MEMO, '読んでいない'); F.files.set(NOTES, str(notes('元'))); await A.storage.readJSON(NOTES);
        expect(await tryIt(() => batch({ op: 'delete', path: MEMO }, { op: 'delete', path: NOTES }, { op: 'delete', path: SHELF }))).toBe('ok');
        expect(F.files.size).toBe(0);
    });

    it('続けて書く・消した後に作り直すのは通る。版の印は相手が書いていても止まらず、最後に書く', async () => {
        const stampPath = BookshelfStorage.SYNC_STAMP_PATH;
        for (const [i, m] of ['1回目', '2回目'].entries()) {
            F.files.set(stampPath, str({ stamp: `B${i}` })); F.writes.length = 0;
            expect(await tryIt(() => A.storage.syncBatch([put(NOTES, notes(m))], { stamp: `A${i}` }))).toBe('ok');
            expect(F.writes).toEqual([NOTES, stampPath]);
            expect(A.storage.syncStamp).toBe(`A${i}`);
        }
        expect(await tryIt(() => batch({ op: 'delete', path: NOTES }))).toBe('ok');
        expect(await tryIt(() => batch(put(NOTES, notes('作り直した'))))).toBe('ok');
    });

    // 食い違いの箱で「上書き」を選ぶと、loadAll で読み直してから同じまとめを送る (#645)。loadAll が読まないファイル
    // (一覧から消えた本棚・読書ノート) の控えが残っていても、止まり続けない
    it('上書きを選んだ後の保存が止まり続けない', async () => {
        const meta = (...s) => ({ bookshelves: s.map((slug) => ({ internalId: `id-${slug}`, slug, name: slug, isSpecial: slug === 'all' })) });
        const META = 'private/bookshelves.json';
        F.files.set(META, str(meta('all', 's1'))); F.files.set(SHELF, str({ books: ['B1'] })); F.files.set('private/bookshelves/all.json', str({ books: ['B1'] }));
        F.files.set(MEMO, '前の本文'); await A.storage.loadAll(); await readMemo();
        F.files.set(META, str(meta('all'))); F.files.delete(SHELF); F.files.set(MEMO, 'Bの本文');
        const save = () => batch(put(META, meta('all', 's1', 's2')), put(SHELF, { books: ['B1', 'B2'] }), { op: 'delete', path: MEMO });
        expect(await tryIt(save)).toBe(CHANGED);
        await A.storage.loadAll();
        expect(await tryIt(save)).toBe('ok');
        expect([F.files.get(SHELF), F.files.has(MEMO)]).toEqual([str({ books: ['B1', 'B2'] }), false]);
    });
});

describe('#1162 フォルダ: つなぎ替え', () => {
    it('別のフォルダに替えた後は、前のフォルダの控えで止めない', async () => {
        F.files.set(MEMO, '前の本文'); await readMemo();
        const G = makeFolder(); G.files.set(MEMO, '別のフォルダの本文');
        A.storage.setDirHandle(G.handle());
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
        expect(G.files.get(MEMO)).toBe('Aの本文');
    });

    it('書いている途中で別のフォルダに替えても、前のフォルダに書いた中身が新しい控えに混ざらない', async () => {
        const G = makeFolder(); G.files.set(MEMO, '別のフォルダの本文');
        F.beforeClose = async () => { F.beforeClose = null; A.storage.setDirHandle(G.handle()); };
        expect(await tryIt(() => writeMemo('前のフォルダへ'))).toBe('ok');
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
        expect([F.files.get(MEMO), G.files.get(MEMO)]).toEqual(['前のフォルダへ', 'Aの本文']);
    });

    it('同じフォルダを渡し直しても、一度外してつなぎ直しても、控えは残る (保存のたびに渡し直しているため)', async () => {
        const h = F.handle(); A.storage.setDirHandle(h);
        F.files.set(MEMO, '前の本文'); await readMemo(); F.files.set(MEMO, 'Bの本文');
        A.storage.setDirHandle(h);
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
        A.storage.setDirHandle(null); A.storage.setDirHandle(h);
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
    });
});
