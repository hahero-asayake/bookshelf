// イシュー#1157: 別の端末が先に保存していて止めた後、もう一度保存しても、相手の分を黙って上書きしない。
// 止める時に版の控え (ETag・sha) を捨てるので、2回目は「版の控えが無い」道を通る。前はそこで保存先の今の版を取り直し、
// 中身を比べずにその上へ書いていた。ここでは2台 (または別の端末の書き込み) が同じ保存先へ書き、2回目も止まる事と、
// 読み直した後・自分の書き込みの後・初めて書くファイルは今までどおり通る事を見る。
import { describe, it, expect, beforeEach, vi } from 'vitest';
import worker from './helpers/mock-hub.js';

await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/storage.js');
const { HubStorageAdapter, GitHubAdapter } = globalThis;
const BookshelfStorage = window.BookshelfStorage;

const KEY = 'hk_abc123'; const UID = 'u1';
const MEMO = 'private/books/B1__本.md';
const NOTES = 'private/notes.json';

beforeEach(() => {
    try { localStorage.clear(); } catch (_) { /* 無視 */ }
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});
const tryIt = async (fn) => { try { await fn(); return 'ok'; } catch (e) { return e.name; } };

// ===== ハブ (本物と同じ規約の模擬 + R2 の代わり) =====
function makeHub() {
    const kv = new Map([[`key:${KEY}`, JSON.stringify({ uid: UID, siteId: 'site1', created: 1 })], [`uid:${UID}`, JSON.stringify({ uid: UID, siteId: 'site1', createdAt: 0 })]]);
    const KV = {
        async get(k, t) { const v = kv.get(k); if (v == null) return null; return t === 'json' ? JSON.parse(v) : v; },
        async put(k, v) { kv.set(k, v); }, async delete(k) { kv.delete(k); },
        async list({ prefix = '' } = {}) { return { keys: [...kv.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }; }
    };
    const store = new Map(); let seq = 0;
    const meta = (o) => ({ etag: o.etag, httpEtag: `"${o.etag}"`, size: o.size, writeHttpMetadata() {} });
    const BUCKET = {
        async get(k) { const o = store.get(k); return o ? { ...meta(o), body: o.body, text: async () => o.body } : null; },
        async head(k) { const o = store.get(k); return o ? meta(o) : null; },
        async put(k, body, opts = {}) {
            const o = store.get(k);
            if (opts.onlyIf instanceof Headers) { if (opts.onlyIf.get('If-None-Match') === '*' && o) return null; }
            else if (opts.onlyIf && opts.onlyIf.etagMatches !== undefined) { if (!o || o.etag !== opts.onlyIf.etagMatches) return null; }
            const next = { body, etag: `e${++seq}`, size: new TextEncoder().encode(body).length };
            store.set(k, next); return meta(next);
        },
        async delete(k) { store.delete(k); },
        async list({ prefix = '' } = {}) { return { objects: [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([key, v]) => ({ key, ...meta(v) })), truncated: false, delimitedPrefixes: [] }; }
    };
    const env = { KV, BUCKET, GOOGLE_CLIENT_ID: 'c', HUB_DOMAIN: 'hub.test' };
    const hub = { log: [], failNextGet: false, stripEtagOnPut: false, host: 0 };
    globalThis.fetch = async (url, init = {}) => {
        const u = new URL(String(url)); const method = (init.method || 'GET').toUpperCase();
        if (method === 'GET' && hub.failNextGet && u.pathname.includes('/books/')) { hub.failNextGet = false; throw new TypeError('Failed to fetch'); }
        const res = await worker.fetch(new Request(`https://hub.test${u.pathname}${u.search}`, { method, headers: init.headers, body: init.body }), env, {});
        hub.log.push(`${method} ${res.status}`);
        if (method === 'PUT' && hub.stripEtagOnPut) { const h = new Headers(res.headers); h.delete('ETag'); return new Response(await res.text(), { status: res.status, headers: h }); }
        return res;
    };
    return Object.assign(hub, {
        seed: (p, text) => BUCKET.put(`data/${UID}/${p}`, text),
        remove: (p) => BUCKET.delete(`data/${UID}/${p}`),
        text: (p) => store.get(`data/${UID}/${p}`)?.body,
        device() { const adapter = new HubStorageAdapter({ apiBase: `https://hub-${++hub.host}.test`, getKey: () => KEY }); return { adapter, storage: new BookshelfStorage(adapter) }; }
    });
}

// ===== GitHub (contents API と、まとめ保存の Trees API) =====
function makeGitHub() {
    const b64 = (t) => Buffer.from(t, 'utf-8').toString('base64'); const un = (t) => Buffer.from(t, 'base64').toString('utf-8');
    const files = new Map(); const blobs = new Map(); const trees = new Map(); let seq = 0; let head = 'c0';
    const gh = { log: [], failGets: 0 };
    const put = (p, text) => { const sha = `s${++seq}`; blobs.set(sha, text); files.set(p, { text, sha }); return sha; };
    const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
    globalThis.fetch = async (url, init = {}) => {
        const u = new URL(String(url)); const method = (init.method || 'GET').toUpperCase(); const b = init.body ? JSON.parse(init.body) : {};
        const p = decodeURIComponent(u.pathname.replace('/repos/o/r/', ''));
        if (p.startsWith('contents/')) {
            const path = p.slice('contents/'.length); const cur = files.get(path);
            if (method === 'GET') {
                if (gh.failGets > 0) { gh.failGets--; throw new TypeError('Failed to fetch'); }
                gh.log.push('GET'); return cur ? json({ type: 'file', sha: cur.sha, content: b64(cur.text) }) : json({}, 404);
            }
            if ((cur ? cur.sha : undefined) !== b.sha) { gh.log.push(`${method} 409`); return json({ message: 'sha does not match' }, 409); }
            gh.log.push(`${method} 200`);
            if (method === 'DELETE') { files.delete(path); return json({}); }
            return json({ content: { sha: put(path, un(b.content)) } });
        }
        if (p.startsWith('git/refs/')) { if (method === 'PATCH') { head = b.sha; for (const t of trees.get(head)) { if (t.sha) files.set(t.path, { sha: t.sha, text: blobs.get(t.sha) }); else files.delete(t.path); } gh.log.push('PATCH'); } return json({ object: { sha: head } }); }
        if (p === 'git/blobs') { const sha = `s${++seq}`; blobs.set(sha, un(b.content)); return json({ sha }); }
        if (p === 'git/trees') { const sha = `t${++seq}`; trees.set(sha, b.tree); return json({ sha }); }
        if (p === 'git/commits') { trees.set(`c${++seq}`, trees.get(b.tree)); return json({ sha: `c${seq}` }); }
        if (p.startsWith('git/commits/')) return json({ tree: { sha: 'now' } });
        if (p.startsWith('git/trees/')) return json({ truncated: false, tree: [...files].map(([path, f]) => ({ path, type: 'blob', sha: f.sha })) });
        return json({}, 404);
    };
    return Object.assign(gh, {
        seed: async (p, text) => { put(p, text); }, remove: async (p) => { files.delete(p); }, text: (p) => files.get(p)?.text,
        device() { const adapter = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' }); adapter._shaCacheEnabled = true; return { adapter, storage: new BookshelfStorage(adapter) }; }
    });
}

const REMOTES = [['ハブ', makeHub, 'HubRemoteChangedError'], ['GitHub', makeGitHub, 'GitHubRemoteChangedError']];

describe.each(REMOTES)('#1157 %s: 止めた後にもう一度保存しても、相手の分を上書きしない', (_name, make, CHANGED) => {
    let R; let A;
    beforeEach(() => { R = make(); A = R.device(); });
    const writeMemo = (text) => A.storage.writeBookMemo('B1', '本', text);
    const readMemo = () => A.storage.readBookMemo('B1', '本');
    const putNotes = (memo) => A.storage.syncBatch([{ op: 'put', path: NOTES, kind: 'json', data: { notes: { b: { memo } } } }]);
    const notesText = (memo) => JSON.stringify({ notes: { b: { memo } } }, null, 2);

    it('1件ずつ書く道: 2回目も3回目も止まり、保存先は相手の中身のまま', async () => {
        await R.seed(MEMO, '前の本文'); await readMemo();
        await R.seed(MEMO, '前の本文\nBの行');
        for (let i = 0; i < 3; i++) expect(await tryIt(() => writeMemo('前の本文\nAの行'))).toBe(CHANGED);
        expect(await tryIt(() => writeMemo('前の本文\nAの行を直した'))).toBe(CHANGED);
        expect(R.text(MEMO)).toBe('前の本文\nBの行');
    });

    it('まとめて書く道: 2回目も止まり、保存先は相手の中身のまま', async () => {
        await R.seed(NOTES, notesText('元')); await A.storage.readJSON(NOTES);
        await R.seed(NOTES, notesText('Bが直した'));
        for (let i = 0; i < 3; i++) expect(await tryIt(() => putNotes('Aが直した'))).toBe(CHANGED);
        expect(R.text(NOTES)).toBe(notesText('Bが直した'));
    });

    it('1件ずつの道で止まった後に、まとめて書いても止まる', async () => {
        await R.seed(NOTES, notesText('元')); await A.storage.readJSON(NOTES);
        await R.seed(NOTES, notesText('Bが直した'));
        expect(await tryIt(() => A.storage.writeJSON(NOTES, { notes: { b: { memo: 'Aが直した' } } }))).toBe(CHANGED);
        expect(await tryIt(() => putNotes('Aが直した'))).toBe(CHANGED);
        expect(R.text(NOTES)).toBe(notesText('Bが直した'));
    });

    it('ぶつかった後の読み直しが通信で落ちても、次の保存で相手の分を上書きしない', async () => {
        await R.seed(MEMO, '前の本文'); await readMemo();
        await R.seed(MEMO, '前の本文\nBの行');
        R.failNextGet = true; R.failGets = 2; // GitHub は1回だけ自動で取り直すので2回落とす
        expect(await tryIt(() => writeMemo('前の本文\nAの行'))).not.toMatch(/^ok$|RemoteChanged/);
        expect(await tryIt(() => writeMemo('前の本文\nAの行'))).toBe(CHANGED);
        expect(R.text(MEMO)).toBe('前の本文\nBの行');
    }, 20000);

    it('相手が消したファイル: 2回目も止まり、勝手に作り直さない。読み直した後 (無いと分かった後) は書ける', async () => {
        await R.seed(MEMO, '前の本文'); await readMemo();
        await R.remove(MEMO);
        for (let i = 0; i < 2; i++) expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
        expect(R.text(MEMO)).toBeUndefined();
        expect(await readMemo()).toBeNull();
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
        expect(R.text(MEMO)).toBe('Aの本文');
    });

    it('相手が消した後、在るかを確かめて無いと分かった時も書ける (外のエディタで開く道の bookMemoExists)', async () => {
        await R.seed(MEMO, '前の本文'); await readMemo();
        await R.remove(MEMO);
        expect(await A.storage.bookMemoExists('B1', '本')).toBe(false);
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
    });

    it('相手が消したファイルをまとめて書く道: 止まり、読み直した後は書ける', async () => {
        await R.seed(NOTES, notesText('元')); await A.storage.readJSON(NOTES);
        await R.remove(NOTES);
        expect(await tryIt(() => putNotes('Aが直した'))).toBe(CHANGED);
        expect(R.text(NOTES)).toBeUndefined();
        A.adapter.forgetRemoteListing(); // 読み直し (loadAll) の入口と同じ
        expect(await A.storage.readJSON(NOTES)).toBeNull();
        expect(await tryIt(() => putNotes('Aが直した'))).toBe('ok');
        expect(R.text(NOTES)).toBe(notesText('Aが直した'));
    });

    it('読み直した後は、この端末の中身で上書きできる (#645)', async () => {
        await R.seed(MEMO, '前の本文'); await readMemo();
        await R.seed(MEMO, '前の本文\nBの行');
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
        expect(await readMemo()).toBe('前の本文\nBの行');
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
        expect(R.text(MEMO)).toBe('Aの本文');
    });

    it('止まった後に保存先がこの端末の書きたい中身・前に見た中身になっていたら、止めない', async () => {
        await R.seed(MEMO, '前の本文'); await readMemo();
        await R.seed(MEMO, 'Bの本文');
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe(CHANGED);
        await R.seed(MEMO, 'Aの本文');
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
        await R.seed(MEMO, 'Cの本文');
        expect(await tryIt(() => writeMemo('Aの本文2'))).toBe(CHANGED);
        await R.seed(MEMO, 'Aの本文'); // 相手が元に戻した
        expect(await tryIt(() => writeMemo('Aの本文2'))).toBe('ok');
        expect(R.text(MEMO)).toBe('Aの本文2');
    });

    it('初めて書く・消した後に作り直す・続けて書くのは、今までどおり通る (1件ずつ・まとめて)', async () => {
        for (const text of ['1回目', '2回目', '3回目']) expect(await tryIt(() => writeMemo(text))).toBe('ok');
        await A.adapter.deleteFile(MEMO);
        expect(await tryIt(() => writeMemo('作り直した'))).toBe('ok');
        expect(R.text(MEMO)).toBe('作り直した');
        for (const memo of ['1回目', '2回目']) expect(await tryIt(() => putNotes(memo))).toBe('ok');
        expect(await tryIt(() => A.storage.syncBatch([{ op: 'delete', path: NOTES }]))).toBe('ok');
        expect(await tryIt(() => putNotes('作り直した'))).toBe('ok');
        expect(R.text(NOTES)).toBe(notesText('作り直した'));
    });

    it('この端末が読んだ事の無いファイルは、在っても今までどおり書ける', async () => {
        await R.seed(MEMO, '前からある');
        expect(await tryIt(() => writeMemo('Aの本文'))).toBe('ok');
        expect(R.text(MEMO)).toBe('Aの本文');
    });
});

// まとめ保存の「この端末の内容で保存先を上書き」は loadAll で読み直してから同じまとめを送る (#645)。loadAll は、保存先の一覧に
// 無い本棚のファイルと読書ノートを読まない＝そこに控えが残っていても、選んだ後の保存が止まり続けない事を見る
describe.each(REMOTES)('#1157 %s: 上書きを選んだ後の保存が止まり続けない', (_name, make, CHANGED) => {
    const SHELF = 'private/bookshelves/s1.json'; const META = 'private/bookshelves.json';
    const meta = (...slugs) => ({ bookshelves: slugs.map((slug) => ({ internalId: `id-${slug}`, slug, name: slug, isSpecial: slug === 'all' })) });
    const str = (o) => JSON.stringify(o, null, 2);
    const seedAll = async (R) => { await R.seed(META, str(meta('all', 's1'))); await R.seed(SHELF, str({ books: ['B1'] })); await R.seed('private/bookshelves/all.json', str({ books: ['B1'] })); };

    // GitHub は、相手が消したファイルの sha の控えが残り、直す前から上書きの後も止まり続ける (別の原因・#1157 の記録)。ここはハブだけ
    if (_name === 'ハブ') it('相手が本棚ごと消していた時', async () => {
        const R = make(); const A = R.device(); await seedAll(R); await A.storage.loadAll();
        await R.seed(META, str(meta('all'))); await R.remove(SHELF);
        const save = () => A.storage.syncBatch([{ op: 'put', path: META, kind: 'json', data: meta('all', 's1', 's2') }, { op: 'put', path: SHELF, kind: 'json', data: { books: ['B1', 'B2'] } }]);
        expect(await tryIt(save)).toBe(CHANGED);
        const tries = []; for (let i = 0; i < 2 && tries.at(-1) !== 'ok'; i++) { await A.storage.loadAll(); tries.push(await tryIt(save)); }
        expect(tries.at(-1)).toBe('ok');
        expect(R.text(SHELF)).toBe(str({ books: ['B1', 'B2'] }));
    });

    it('相手が直した読書ノートを、この端末で本ごと消していた時', async () => {
        const R = make(); const A = R.device(); await seedAll(R); await R.seed(MEMO, '前の本文'); await A.storage.loadAll(); await A.storage.readBookMemo('B1', '本');
        await R.seed(MEMO, 'Bの本文');
        const save = () => A.storage.syncBatch([{ op: 'put', path: 'private/bookshelves/all.json', kind: 'json', data: { books: [] } }, { op: 'delete', path: MEMO }]);
        const first = await tryIt(save);
        const tries = [first]; for (let i = 0; i < 2 && tries.at(-1) !== 'ok'; i++) { await A.storage.loadAll(); tries.push(await tryIt(save)); }
        expect(tries.at(-1)).toBe('ok');
        expect(R.text(MEMO)).toBeUndefined();
    });
});

describe('#1157 ハブだけの道', () => {
    it('書いた応答に ETag が無い時も、自分の続きの保存は通る。間に相手が書いていたら止まる', async () => {
        const R = makeHub(); const A = R.device(); R.stripEtagOnPut = true;
        for (const text of ['1回目', '2回目', '3回目']) expect(await tryIt(() => A.storage.writeBookMemo('B1', '本', text))).toBe('ok');
        await R.seed(MEMO, 'Bの本文');
        expect(await tryIt(() => A.storage.writeBookMemo('B1', '本', '4回目'))).toBe('HubRemoteChangedError');
        expect(R.text(MEMO)).toBe('Bの本文');
    });

    it('まとめて書く道: 止まった後に、別の項目を変えた中身なら項目ごとに合わせて送る (#612)', async () => {
        const R = makeHub(); const A = R.device();
        const json = (b, c) => JSON.stringify({ notes: { b: { memo: b }, c: { memo: c } } }, null, 2);
        const put = (b, c) => A.storage.syncBatch([{ op: 'put', path: NOTES, kind: 'json', data: { notes: { b: { memo: b }, c: { memo: c } } } }]);
        await R.seed(NOTES, json('元', '元')); await A.storage.readJSON(NOTES);
        await R.seed(NOTES, json('Bが直した', '元'));
        expect(await tryIt(() => put('Aが直した', '元'))).toBe('HubRemoteChangedError');
        expect(await tryIt(() => put('元', 'Aが直した'))).toBe('ok');
        expect(R.text(NOTES)).toBe(json('Bが直した', 'Aが直した'));
        expect(Object.keys(A.adapter.lastBatchMerged || {})).toEqual([NOTES]);
    });
});
