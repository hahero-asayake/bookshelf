// イシュー#667: 保存先への書き込みは BookshelfStorage の待ち行列 (serialWrite) で1本ずつ流す。
// GitHub は書き込みのたびに ref を楽観ロック (force:false) で進めるため、同じページから2本のまとめ保存が重なると
// 後の方が 422 になり、1台なのに書き込み時の3択が出た (同期と標準機能の補充の重なり・#622 R3)。
// 経路を通す形: BookshelfStorage.syncBatch / writeJSON → GitHubAdapter (js/github-adapter.js) → fetch → 下の模擬の GitHub。
import { describe, it, expect, beforeEach } from 'vitest';

await import('../../js/storage-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/storage.js');
const { GitHubAdapter, GitHubConflictError } = globalThis;
const BookshelfStorage = window.BookshelfStorage;

// ref・commit・tree・blob と Contents API を持つ模擬の GitHub。どの応答も少し遅らせ、並んだ書き込みが交互に進むようにする
function fakeGitHub() {
    const st = { head: 'c0', commits: new Map([['c0', { tree: 't0', parents: [] }]]), trees: new Map([['t0', new Map()]]), blobs: new Map(), n: 0, log: [], fail: null };
    const treeOfHead = () => st.trees.get(st.commits.get(st.head).tree);
    const commitWith = (changes, message) => {
        const t = new Map(treeOfHead());
        for (const [path, sha] of changes) { if (sha === null) t.delete(path); else t.set(path, sha); }
        const treeSha = 't' + (++st.n); st.trees.set(treeSha, t);
        const sha = 'c' + (++st.n); st.commits.set(sha, { tree: treeSha, parents: [st.head], message });
        st.head = sha;
        return sha;
    };
    globalThis.fetch = async (url, init = {}) => {
        await new Promise((r) => setTimeout(r, 2));
        const method = (init.method || 'GET').toUpperCase();
        const body = init.body ? JSON.parse(init.body) : null;
        // 受け取った中身の確認 (イシュー#701・テスト監査 #690 の8番): 本物の GitHub と同じく、認証と版のヘッダーが無い要求は断る。
        // 本文のある要求 (POST・PATCH・PUT) は JSON として送ること
        const h = init.headers || {};
        if (h.Authorization !== 'Bearer t' || h.Accept !== 'application/vnd.github+json' || h['X-GitHub-Api-Version'] !== '2022-11-28') {
            st.log.push(`${method} 401`);
            return new Response(JSON.stringify({ message: 'Requires authentication' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
        }
        if (init.body && h['Content-Type'] !== 'application/json') {
            st.log.push(`${method} 415`);
            return new Response(JSON.stringify({ message: 'Unsupported Media Type' }), { status: 415, headers: { 'Content-Type': 'application/json' } });
        }
        const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
        const p = new URL(url).pathname.replace(/^\/repos\/o\/r/, '');
        if (st.fail && st.fail(method, p, body)) { st.log.push(`${method} ${p} 500`); return json({ message: 'boom' }, 500); }
        if (p.startsWith('/git/refs/heads/') && method === 'GET') return json({ object: { sha: st.head } });
        if (p.startsWith('/git/refs/heads/') && method === 'PATCH') {
            const c = st.commits.get(body.sha);
            if (!c || (!body.force && c.parents[0] !== st.head)) { st.log.push('PATCH 422'); return json({ message: 'Update is not a fast forward' }, 422); }
            st.head = body.sha;
            st.log.push(`PATCH 200 ${c.message}`);
            return json({ object: { sha: st.head } });
        }
        if (p.startsWith('/git/commits/') && method === 'GET') { const sha = p.split('/').pop(); return json({ sha, tree: { sha: st.commits.get(sha).tree } }); }
        if (p === '/git/commits' && method === 'POST') { const sha = 'c' + (++st.n); st.commits.set(sha, { tree: body.tree, parents: body.parents, message: body.message }); return json({ sha }, 201); }
        if (p.startsWith('/git/trees/') && method === 'GET') { const t = st.trees.get(p.split('/').pop()) || new Map(); return json({ truncated: false, tree: [...t].map(([path, sha]) => ({ path, type: 'blob', sha })) }); }
        if (p === '/git/trees' && method === 'POST') {
            const t = new Map(st.trees.get(body.base_tree) || []);
            for (const e of body.tree) { if (e.sha === null) t.delete(e.path); else t.set(e.path, e.sha); }
            const sha = 't' + (++st.n); st.trees.set(sha, t); return json({ sha }, 201);
        }
        if (p === '/git/blobs' && method === 'POST') { const sha = 'b' + (++st.n); st.blobs.set(sha, Buffer.from(body.content, 'base64').toString('utf-8')); return json({ sha }, 201); }
        if (p.startsWith('/contents/')) {
            const path = decodeURIComponent(p.slice('/contents/'.length));
            const cur = treeOfHead().get(path) || null;
            if (method === 'GET') {
                if (!cur) return json({ message: 'Not Found' }, 404);
                return json({ type: 'file', path, sha: cur, encoding: 'base64', content: Buffer.from(st.blobs.get(cur)).toString('base64') });
            }
            if (method === 'PUT') {
                if ((cur && body.sha !== cur) || (!cur && body.sha)) return json({ message: 'sha does not match' }, 409);
                const blob = 'b' + (++st.n); st.blobs.set(blob, Buffer.from(body.content, 'base64').toString('utf-8'));
                commitWith([[path, blob]], body.message);
                st.log.push(`PUT ${path}`);
                return json({ content: { path, sha: blob }, commit: { sha: st.head } });
            }
        }
        throw new Error(`unrouted ${method} ${p}`);
    };
    const read = (path) => { const sha = treeOfHead().get(path); return sha ? JSON.parse(st.blobs.get(sha)) : null; };
    return { st, read };
}

const put = (path, data) => ({ op: 'put', path, data, kind: 'json' });
const A = 'private/library.json';
const B = 'plugins/sample/data/state.json';

describe('保存先への書き込みの待ち行列 (イシュー#667・GitHub)', () => {
    let gh; let storage;
    beforeEach(() => {
        gh = fakeGitHub();
        storage = new BookshelfStorage(new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' }));
    });

    it('前提: 行列を通さずに2本のまとめ保存を同時に流すと、後の方が 422 (GitHubConflictError) になる', async () => {
        const results = await Promise.allSettled([
            storage._syncBatchNow([put(A, { books: ['x'] })], { message: 'sync' }),
            storage._syncBatchNow([put(B, { v: 1 })], { message: 'seed' })
        ]);
        expect(results.filter((r) => r.status === 'rejected').map((r) => r.reason)).toEqual([expect.any(GitHubConflictError)]);
        expect(gh.st.log).toContain('PATCH 422');
    });

    it('同時に呼んだ2本の syncBatch は1本ずつ流れ、どちらも 422 にならず、保存先に両方の中身が入る', async () => {
        const [r1, r2] = await Promise.all([
            storage.syncBatch([put(A, { books: ['x'] })], { message: 'sync' }),
            storage.syncBatch([put(B, { v: 1 })], { message: 'seed' })
        ]);
        expect(r1).toEqual(expect.any(String));
        expect(r2).toEqual(expect.any(String));
        expect(gh.st.log).not.toContain('PATCH 422');
        expect(gh.st.log.filter((l) => l.startsWith('PATCH 200'))).toEqual(['PATCH 200 sync', 'PATCH 200 seed']);
        expect(gh.read(A)).toEqual({ books: ['x'] });
        expect(gh.read(B)).toEqual({ v: 1 });
    });

    it('withMerged の時は呼び出しごとに { result, merged } を返す (GitHub は合わせないので merged は null)', async () => {
        const out = await storage.syncBatch([put(A, { books: ['y'] })], { message: 'sync', withMerged: true });
        expect(out).toEqual({ result: expect.any(String), merged: null });
    });

    it('1件ずつの書き込み (writeJSON・Contents API) も同じ行列に並び、まとめ保存の ref を追い越さない', async () => {
        const batch = storage.syncBatch([put(A, { books: ['x'] })], { message: 'sync' });
        const single = storage.writeJSON('private/settings.json', { theme: 'a' });
        await Promise.all([batch, single]);
        expect(gh.st.log).not.toContain('PATCH 422');
        // まとめ保存の PATCH の後に、1件の PUT が来る
        expect(gh.st.log.indexOf('PATCH 200 sync')).toBeLessThan(gh.st.log.indexOf('PUT private/settings.json'));
        expect(gh.read(A)).toEqual({ books: ['x'] });
        expect(gh.read('private/settings.json')).toEqual({ theme: 'a' });
    });

    it('1つの書き込みが失敗しても行列は止まらない (失敗は呼び出し元へ返り、後ろの書き込みは流れる)', async () => {
        gh.st.fail = (method, p) => method === 'POST' && p === '/git/commits' && !gh.st.failedOnce && (gh.st.failedOnce = true);
        const first = storage.syncBatch([put(A, { books: ['x'] })], { message: 'sync' });
        const second = storage.syncBatch([put(B, { v: 2 })], { message: 'seed' });
        const third = storage.writeJSON('private/settings.json', { theme: 'b' });
        await expect(first).rejects.toThrow();
        await expect(second).resolves.toEqual(expect.any(String));
        await expect(third).resolves.toBeUndefined();
        expect(gh.read(A)).toBeNull();
        expect(gh.read(B)).toEqual({ v: 2 });
        expect(gh.read('private/settings.json')).toEqual({ theme: 'b' });
    });

    it('行列の中で同じ行列の書き込みを待たない (syncBatch・writeJSON・initEmpty を重ねても止まらない)', async () => {
        const all = Promise.all([
            storage.initEmpty(),
            storage.syncBatch([put(B, { v: 3 })], { message: 'seed' }),
            storage.writeJSON('private/main.json', { a: 1 }),
            storage.syncBatch([put(A, { books: ['z'] })], { message: 'sync' })
        ]);
        const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('行列が止まった')), 5000));
        await Promise.race([all, timeout]);
        expect(gh.st.log).not.toContain('PATCH 422');
        expect(gh.read(A)).toEqual({ books: ['z'] });
        expect(gh.read(B)).toEqual({ v: 3 });
        expect(gh.read('private/main.json')).toEqual({ a: 1 });
    });
});

// イシュー#701 (テスト監査 #690 の4番): まとめ保存の土台の版の確認 (GitHubAdapter._assertBatchNotStale)。
// 決まり (js/github-adapter.js の注): 対象は、put するパスのうち sha を覚えているもの (読んだ・書いたことのあるもの)。
// 読んだ後に他の端末が中身を変えていれば、上書きせず止める。読んだことの無いパスは見分けられないので見ない。
describe('まとめ保存の土台の版の確認 (_assertBatchNotStale・イシュー#701)', () => {
    let gh;
    beforeEach(() => { localStorage.clear(); gh = fakeGitHub(); });
    const device = () => new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });

    it('読んだ後に他の端末が中身を変えたファイルは、上書きせず止め、保存先は他の端末の中身のまま', async () => {
        await new BookshelfStorage(device()).syncBatch([put(A, { books: ['v0'] })], { message: 'seed' });
        const mine = device();
        expect(await mine.readJSON(A)).toEqual({ books: ['v0'] });
        await new BookshelfStorage(device()).syncBatch([put(A, { books: ['other'] })], { message: 'other device' });
        await expect(new BookshelfStorage(mine).syncBatch([put(A, { books: ['mine'] })], { message: 'mine' }))
            .rejects.toThrow('他の場所で更新されています');
        expect(gh.read(A)).toEqual({ books: ['other'] });
    });

    it('読んだ後に変わっていなければ、そのまま書く', async () => {
        await new BookshelfStorage(device()).syncBatch([put(A, { books: ['v0'] })], { message: 'seed' });
        const mine = device();
        await mine.readJSON(A);
        await new BookshelfStorage(mine).syncBatch([put(A, { books: ['mine'] })], { message: 'mine' });
        expect(gh.read(A)).toEqual({ books: ['mine'] });
    });

    it('読んだことの無いファイルへの put は確かめずに書く (見分けられない)', async () => {
        await new BookshelfStorage(device()).syncBatch([put(A, { books: ['other'] })], { message: 'other device' });
        localStorage.clear(); // 別の端末＝他の端末が覚えた sha の控えは無い
        await new BookshelfStorage(device()).syncBatch([put(A, { books: ['mine'] })], { message: 'mine' });
        expect(gh.read(A)).toEqual({ books: ['mine'] });
    });

    it('版の印 (sync-stamp.json) は確かめない: 他の端末が印を書き換えていても、他のファイルが変わっていなければ止めずに書く', async () => {
        const STAMP = BookshelfStorage.SYNC_STAMP_PATH;
        await new BookshelfStorage(device()).syncBatch([put(A, { books: ['v0'] })], { message: 'seed', stamp: 'S0' });
        const mine = device();
        await mine.readJSON(A);
        await mine.readJSON(STAMP);
        await new BookshelfStorage(device()).syncBatch([put(B, { v: 1 })], { message: 'other device', stamp: 'S1' });
        await new BookshelfStorage(mine).syncBatch([put(A, { books: ['mine'] })], { message: 'mine', stamp: 'S2' });
        expect(gh.read(A)).toEqual({ books: ['mine'] });
        expect(gh.read(STAMP)).toEqual({ stamp: 'S2' });
    });

    it('他の端末が、こちらの書こうとした中身と同じ中身を先に書いていれば、止めずに書く', async () => {
        await new BookshelfStorage(device()).syncBatch([put(A, { books: ['v0'] })], { message: 'seed' });
        const mine = device();
        await mine.readJSON(A);
        await new BookshelfStorage(device()).syncBatch([put(A, { books: ['same'] })], { message: 'other device' });
        await new BookshelfStorage(mine).syncBatch([put(A, { books: ['same'] })], { message: 'mine' });
        expect(gh.read(A)).toEqual({ books: ['same'] });
    });
});

// イシュー#1150: 空の保存先を使うかの返事が出るまで、保存先へ何も書かない
describe('書き込みの止め (holdWrites・イシュー#1150)', () => {
    const fakeAdapter = () => {
        const calls = [];
        const rec = (name, out) => async (...a) => { calls.push([name, a[0]]); return out; };
        return { calls, isConnected: () => true, readJSON: rec('readJSON', { a: 1 }), fileExists: rec('fileExists', false), writeJSON: rec('writeJSON'), writeText: rec('writeText'), deleteFile: rec('deleteFile') };
    };
    const HELD = { name: 'SyncHoldError', reason: 'empty-unconfirmed' };

    it('止めている間は adapter を呼ばずに SyncHoldError で断り、読みは通す。下ろすと書ける', async () => {
        const adapter = fakeAdapter();
        const storage = new BookshelfStorage(adapter);
        storage.holdWrites('empty-unconfirmed');
        await expect(storage.writeJSON('private/main.json', { a: 1 })).rejects.toMatchObject(HELD);
        await expect(storage.initEmpty()).rejects.toMatchObject(HELD);
        await expect(storage.syncBatch([put(A, { books: [] })], { message: 'sync' })).rejects.toMatchObject(HELD);
        expect(adapter.calls).toEqual([]);
        await expect(storage.detectFormat()).resolves.toBe('empty');
        expect(adapter.calls.some(([name]) => /write|delete/.test(name))).toBe(false);

        storage.releaseWrites();
        await storage.writeJSON('private/main.json', { a: 1 });
        expect(adapter.calls.at(-1)).toEqual(['writeJSON', 'private/main.json']);
    });

    it('止める前に並んで、まだ始まっていない書き込みも止める', async () => {
        const storage = new BookshelfStorage(fakeAdapter());
        let open;
        const first = storage.serialWrite(() => new Promise((r) => { open = r; }));
        let ran = false;
        const queued = storage.serialWrite(() => { ran = true; });
        await new Promise((r) => setTimeout(r, 0)); // 1本目が始まる
        storage.holdWrites('empty-unconfirmed');
        open();
        await first;
        await expect(queued).rejects.toMatchObject(HELD);
        expect(ran).toBe(false);
    });
});
