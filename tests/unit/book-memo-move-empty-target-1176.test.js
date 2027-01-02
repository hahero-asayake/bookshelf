// イシュー#1176: 題名 (か ASIN) を変えた後の長文メモの移動が、新しい名前のファイルを作った直後 (中身を書く前) に
// 切れると、空のファイルが残る。次の保存がそれを「移動先が既にある」と見て移動をやめ、移動待ちの記録も捨てると、
// 元の中身が新しい題名から読めなくなる。移動先が0文字の時だけ移動を続け、1文字でもあれば今までどおり残す。
// 3つの保存先は本物の adapter を使い、一番下の通信・フォルダだけを差し替える。
import { describe, it, expect, beforeEach } from 'vitest';

let idCounter = 0;
globalThis.generateInternalId = () => `gen${++idCounter}`;
await import('../../js/storage-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/storage.js');

const { BookshelfStorage, GitHubAdapter, HubStorageAdapter, LocalFSAdapter } = window;
const KEY = 'virtualBookshelf_pendingShelfDeletes';
const FROM = 'private/books/A1__旧.md';
const TO = 'private/books/A1__新.md';
const records = () => JSON.parse(localStorage.getItem(KEY) || '[]');

// 書ける・消せるフォルダ（本物の FS API と同じく、create で空のファイルができ、close で中身が入る）
function memLocal(files, { failWriteOnce = null } = {}) {
    const a = new LocalFSAdapter();
    const notFound = () => { const e = new Error('not found'); e.name = 'NotFoundError'; return e; };
    let fail = failWriteOnce;
    a.dirHandle = {};
    a._resolveDir = async (parts) => {
        const prefix = parts.length ? parts.join('/') + '/' : '';
        return {
            getFileHandle: async (name, { create = false } = {}) => {
                const p = prefix + name;
                if (!files.has(p)) { if (!create) throw notFound(); files.set(p, ''); }
                return {
                    getFile: async () => ({ text: async () => files.get(p) }),
                    createWritable: async () => {
                        if (fail === p) { fail = null; throw new Error('書き込みが切れた'); }
                        let buf = '';
                        return { write: async (t) => { buf = t; }, close: async () => { files.set(p, buf); } };
                    }
                };
            },
            removeEntry: async (name) => { const p = prefix + name; if (!files.has(p)) throw notFound(); files.delete(p); }
        };
    };
    return a;
}

function githubWith(files) {
    const a = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
    a._ensureRemoteShaMap = async () => ({});
    a._getContent = async (p) => (files[p] == null ? null
        : { type: 'file', sha: `sha-${p}`, content: Buffer.from(files[p], 'utf8').toString('base64'), encoding: 'base64' });
    return a;
}
function hubWith(files) {
    const a = new HubStorageAdapter({ apiBase: 'https://hub.test', getKey: () => 'hk_test' });
    a._ensureRemoteEtagMap = async () => ({});
    a._fetch = async (_method, url, init = {}) => {
        const p = decodeURIComponent(url.split('/data/')[1] || '');
        const has = files[p] != null;
        return { status: has ? 200 : 404, ok: has, headers: { get: (h) => (h.toLowerCase() === 'etag' && has ? '"e1"' : null) },
            body: init.method === 'HEAD' ? '' : (has ? files[p] : '') };
    };
    return a;
}
function localWith(files) { return memLocal(new Map(Object.entries(files))); }
const BACKENDS = [['GitHubAdapter', githubWith], ['HubStorageAdapter', hubWith], ['LocalFSAdapter', localWith]];

beforeEach(() => localStorage.removeItem(KEY));

describe.each(BACKENDS)('%s: 移動先の中身で分ける (#1176)', (_n, make) => {
    it('空（0文字）→ 移して元を消す・記録は保存の成功まで残る', async () => {
        const storage = new BookshelfStorage(make({ [FROM]: '旧の本文', [TO]: '' }));
        storage.queueBookMemoMove(FROM, TO);
        const ops = await storage.takeBookMemoOps([TO]);
        expect(ops.entries).toEqual([{ op: 'put', kind: 'text', path: TO, data: '旧の本文' }, { op: 'delete', path: FROM }]);
        expect(records().length).toBe(1);
    });
    it('字が在る → 何も載せず、記録は外す', async () => {
        const storage = new BookshelfStorage(make({ [FROM]: '旧の本文', [TO]: '他の端末の本文' }));
        storage.queueBookMemoMove(FROM, TO);
        const ops = await storage.takeBookMemoOps([TO]);
        expect(ops.entries).toEqual([]);
        expect(records()).toEqual([]);
    });
    it('無い → 移す', async () => {
        const storage = new BookshelfStorage(make({ [FROM]: '旧の本文' }));
        storage.queueBookMemoMove(FROM, TO);
        const ops = await storage.takeBookMemoOps([TO]);
        expect(ops.entries).toEqual([{ op: 'put', kind: 'text', path: TO, data: '旧の本文' }, { op: 'delete', path: FROM }]);
        expect(records().length).toBe(1);
    });
    it('空白だけでも字が在ると見て、何も載せず、記録は外す', async () => {
        const storage = new BookshelfStorage(make({ [FROM]: '旧の本文', [TO]: '\n' }));
        storage.queueBookMemoMove(FROM, TO);
        const ops = await storage.takeBookMemoOps([TO]);
        expect(ops.entries).toEqual([]);
        expect(records()).toEqual([]);
    });
});

// 在ると出たのに読めない形は本物の adapter では作りにくいので、この1本だけ readText・fileExists だけを持つ素の模擬を渡す
describe('移動先が在るのに読めない時 (#1176)', () => {
    it('空とは見なさず、何も載せず、記録は外す（読めなかっただけの字を上書きしない）', async () => {
        const storage = new BookshelfStorage({
            readText: async (p) => (p === FROM ? '旧の本文' : null),
            fileExists: async () => true
        });
        storage.queueBookMemoMove(FROM, TO);
        const ops = await storage.takeBookMemoOps([TO]);
        expect(ops.entries).toEqual([]);
        expect(records()).toEqual([]);
    });
});

describe('フォルダ：まとめ保存まで通す（読んだ中身との照合 (#1162) で止まらない）', () => {
    it('読み込み直しの後（控え無し）：空の移動先 → 移って、元が消える', async () => {
        const files = new Map([[FROM, '旧の本文'], [TO, '']]);
        const storage = new BookshelfStorage(memLocal(files));
        storage.queueBookMemoMove(FROM, TO);
        const ops = await storage.takeBookMemoOps([TO]);
        await storage.syncBatch(ops.entries, { message: 'x' });
        storage.clearBookMemoOps(ops.records);
        expect(files.get(TO)).toBe('旧の本文');
        expect(files.has(FROM)).toBe(false);
        expect(records()).toEqual([]);
    });
    it('同じ起動の中：1回目が作った直後に切れる → 2回目で移る', async () => {
        const files = new Map([[FROM, '旧の本文']]);
        const storage = new BookshelfStorage(memLocal(files, { failWriteOnce: TO }));
        storage.queueBookMemoMove(FROM, TO);
        const ops1 = await storage.takeBookMemoOps([TO]);
        await expect(storage.syncBatch(ops1.entries, { message: 'x' })).rejects.toThrow('書き込みが切れた');
        expect(files.get(TO)).toBe('');
        expect(files.get(FROM)).toBe('旧の本文');
        const ops2 = await storage.takeBookMemoOps([TO]);
        await storage.syncBatch(ops2.entries, { message: 'x' });
        expect(files.get(TO)).toBe('旧の本文');
        expect(files.has(FROM)).toBe(false);
        storage.clearBookMemoOps(ops2.records);
        expect(records()).toEqual([]);
    });
    it('字の在る移動先：両方残り、まとめ保存に何も載らない', async () => {
        const files = new Map([[FROM, '旧の本文'], [TO, '他の端末の本文']]);
        const storage = new BookshelfStorage(memLocal(files));
        storage.queueBookMemoMove(FROM, TO);
        const ops = await storage.takeBookMemoOps([TO]);
        expect(ops.entries).toEqual([]);
        expect(files.get(TO)).toBe('他の端末の本文');
        expect(files.get(FROM)).toBe('旧の本文');
    });
});

describe('移動で増える読みの回数 (#1176)', () => {
    const counted = (files) => {
        const a = localWith(files);
        const n = { readText: 0, fileExists: 0 };
        const rt = a.readText.bind(a), fe = a.fileExists.bind(a);
        a.readText = async (...x) => { n.readText++; return rt(...x); };
        a.fileExists = async (...x) => { n.fileExists++; return fe(...x); };
        return { a, n };
    };
    it('記録が無い保存は読まない／移動先が無い＝今と同じ（読み1・在るか1）／在る＝読みが1つ増える', async () => {
        let { a, n } = counted({ [FROM]: '旧の本文' });
        let storage = new BookshelfStorage(a);
        await storage.takeBookMemoOps([TO]);
        expect(n).toEqual({ readText: 0, fileExists: 0 });
        storage.queueBookMemoMove(FROM, TO);
        await storage.takeBookMemoOps([TO]);
        expect(n).toEqual({ readText: 1, fileExists: 1 });
        localStorage.removeItem(KEY);
        ({ a, n } = counted({ [FROM]: '旧の本文', [TO]: '' }));
        storage = new BookshelfStorage(a);
        storage.queueBookMemoMove(FROM, TO);
        await storage.takeBookMemoOps([TO]);
        expect(n).toEqual({ readText: 2, fileExists: 1 });
    });
});
