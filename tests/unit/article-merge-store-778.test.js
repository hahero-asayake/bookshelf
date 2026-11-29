// イシュー#778 案C: 2台で同じ記事を書いてぶつかっても保存を止めず、両方の書いた分を残す（store への組み込み・入口①②⑤）。
// 記事の store の公開の口（load / update / create / retryPersist）から、木の一覧つきの GitHub の模擬・ハブの模擬まで通す。
// 模擬は save-queue-776.test.js と同じ形（写し）。切り替え bookshelf.flag.artMerge='0' で #776 の形（止めて知らせる）。
import { describe, it, expect, beforeEach, vi } from 'vitest';

await import('../../js/storage-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/storage.js');
await import('../../js/publish-article-merge.js');
await import('../../js/publish-article-store.js');
const { GitHubAdapter, GitHubRemoteChangedError, HubStorageAdapter, PublishArticleStore, StorageAdapter } = globalThis;

const ART = 'private/publish/articles.json';
const doc = (...titles) => ({ articles: titles.map((t, i) => ({ id: `a${i}`, title: t })) });
const text = (d) => JSON.stringify(d, null, 2);
const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
const b64 = (t) => Buffer.from(t, 'utf-8').toString('base64');
const unb64 = (t) => Buffer.from(t, 'base64').toString('utf-8');
// GitHub の blob の sha は中身で決まる（同じ中身＝同じ sha）
const shaOf = (t) => 's' + [...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16);

// 木の一覧（ref→commit→tree）と contents API を持つ GitHub の模擬。PUT は sha を照合して 409。
// dropNextPutResponse: 次の PUT は保存先に入れてから応答だけ消す（iPhone が裏で止まる相当）
function fakeGitHub(initial) {
    const files = new Map(Object.entries(initial));
    const log = [];
    const st = { dropNextPutResponse: false, treeFetches: 0, holdNextPut: null, putsStarted: 0 };
    globalThis.fetch = vi.fn(async (url, init = {}) => {
        const method = (init.method || 'GET').toUpperCase();
        // holdNextPut: 次の PUT を、放すまで保存先に入れずに止める（送っている途中を作る）
        if (method === 'PUT') { st.putsStarted++; if (st.holdNextPut) { const w = st.holdNextPut; st.holdNextPut = null; await w; } }
        if (url.includes('/git/refs/heads/')) return json({ object: { sha: 'c1' } });
        if (url.includes('/git/commits/')) return json({ tree: { sha: 't1' } });
        if (url.includes('/git/trees/')) {
            st.treeFetches++;
            return json({ tree: [...files].map(([p, t]) => ({ type: 'blob', path: p, sha: shaOf(t) })) });
        }
        const p = decodeURIComponent(url.split('/contents/')[1].split('?')[0]);
        const cur = files.get(p);
        if (method === 'GET') {
            log.push(`GET ${cur === undefined ? 404 : shaOf(cur)}`);
            return cur === undefined ? json({ message: 'Not Found' }, 404) : json({ type: 'file', sha: shaOf(cur), content: b64(cur) });
        }
        if (method === 'PUT') {
            const body = JSON.parse(init.body);
            if (cur !== undefined && body.sha !== shaOf(cur)) { log.push('PUT 409'); return json({ message: 'sha does not match' }, 409); }
            const next = unb64(body.content);
            files.set(p, next);
            log.push(`PUT 200 ${shaOf(next)}`);
            if (st.dropNextPutResponse) { st.dropNextPutResponse = false; throw new TypeError('Load failed'); }
            return json({ content: { sha: shaOf(next) } });
        }
        throw new Error(`no route ${method} ${url}`);
    });
    return { files, log, st };
}

// 中身と ETag を持つハブの模擬（一覧つき）。PUT は If-Match を照合して 412
function fakeHub(initial) {
    const files = new Map();
    let seq = 0;
    const log = [];
    const st = { dropNextPutResponse: false };
    const put = (p, body) => { files.set(p, { body, etag: `"v${++seq}"` }); };
    for (const [p, b] of Object.entries(initial)) put(p, b);
    const res = (body, status = 200, headers = {}) => new Response(body, { status, headers });
    globalThis.fetch = vi.fn(async (url, init = {}) => {
        const u = new URL(url);
        const method = (init.method || 'GET').toUpperCase();
        const p = decodeURIComponent(u.pathname.replace(/^\/data\//, ''));
        if (method === 'GET' && u.searchParams.get('list')) {
            const prefix = `${p}/`;
            const entries = [...files].filter(([k]) => k.startsWith(prefix) && !k.slice(prefix.length).includes('/'))
                .map(([k, f]) => ({ name: k.slice(prefix.length), etag: f.etag, size: f.body.length }));
            return res(JSON.stringify({ files: entries.map((e) => e.name), dirs: [], entries, truncated: false }));
        }
        const f = files.get(p);
        if (method === 'HEAD') return f ? res(null, 200, { ETag: f.etag }) : res(null, 404);
        if (method === 'GET') { log.push(`GET ${f ? f.etag : 404}`); return f ? res(f.body, 200, { ETag: f.etag }) : res('', 404); }
        if (method === 'PUT') {
            const im = init.headers && init.headers['If-Match'];
            if (f && im && im !== f.etag) { log.push('PUT 412'); return res('conflict', 412); }
            put(p, init.body);
            log.push(`PUT 200 ${files.get(p).etag}`);
            if (st.dropNextPutResponse) { st.dropNextPutResponse = false; throw new TypeError('Load failed'); }
            return res(null, 200, { ETag: files.get(p).etag });
        }
        throw new Error(`no route ${method} ${p}`);
    });
    return { files, log, st };
}

// 記事1本（文章ブロック1つに段落2つ）
const art = (p1, p2, extra = {}) => ({
    id: 'a1', slug: 'kiji', publicId: null, title: '記事', tags: [],
    blocks: [{ id: 'b1', type: 'text', markdown: `${p1}\n\n${p2}` }],
    theme: { layout: 'book-a-shelf-a', color: 'aqua-white' }, sourceShelfId: null, adTag: null,
    published: false, createdAt: 1, updatedAt: 1, lastBuiltAt: null, ...extra
});
const BASE = { articles: [art('一段落目', '二段落目')] };
const blocks = (p1, p2) => [{ id: 'b1', type: 'text', markdown: `${p1}\n\n${p2}` }];
const allText = (d) => JSON.stringify(d);

// 保存先の中身を他の端末が書いた形にする（GitHub の模擬は files の Map・ハブは {body, etag}）
const otherWrites = (gh, d) => gh.files.set(ART, text(d));

describe('#778 案C GitHub: 2台目が書いた後の保存が止まらず、両方の文が残る', () => {
    let adapter, store;
    beforeEach(() => {
        try { localStorage.clear(); } catch (_) { /* noop */ }
        adapter = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        store = new PublishArticleStore(adapter);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it('別の段落を直した: 保存は通り、保存先に両方の直しが1本の記事で在る。次の保存も 409 にならない', async () => {
        const gh = fakeGitHub({ [ART]: text(BASE) });
        await store.load();
        otherWrites(gh, { articles: [art('一段落目', '二段落目（B が直した）', { updatedAt: 5 })] });
        let told = null;
        store.onMerge = (info) => { told = info; };
        await store.update('a1', { blocks: blocks('一段落目（A が直した）', '二段落目') });
        const saved = JSON.parse(gh.files.get(ART)).articles;
        expect(saved).toHaveLength(1);
        expect(saved[0].blocks[0].markdown).toBe('一段落目（A が直した）\n\n二段落目（B が直した）');
        expect(store.hasUnsavedChanges()).toBe(false);
        expect(store.lastPersistError).toBe(null);
        expect(told && told.via).toBe('send');
        expect(told.copies).toEqual([]);
        expect(told.changedIds).toContain('a1');
        expect(gh.log.filter((l) => l === 'PUT 409')).toHaveLength(1);
        // 合わせた後の次の保存は 409 にならない
        await store.update('a1', { title: '題も直した' });
        expect(gh.log.filter((l) => l === 'PUT 409')).toHaveLength(1);
        const again = JSON.parse(gh.files.get(ART)).articles;
        expect(again[0].title).toBe('題も直した');
        expect(again[0].blocks[0].markdown).toContain('二段落目（B が直した）');
    });

    it('同じ段落を両方で直した: 元の記事は保存先の文、直後に「別の版」としてこの端末の文が残る（案ア）', async () => {
        const gh = fakeGitHub({ [ART]: text(BASE) });
        await store.load();
        otherWrites(gh, { articles: [art('一段落目（B の文）', '二段落目', { updatedAt: 5 })] });
        await store.update('a1', { blocks: blocks('一段落目（A の文）', '二段落目') });
        const saved = JSON.parse(gh.files.get(ART)).articles;
        expect(saved).toHaveLength(2);
        const [kept, copy] = saved;
        expect(kept.id).toBe('a1');
        expect(kept.blocks[0].markdown).toContain('一段落目（B の文）');
        expect(copy.blocks[0].markdown).toContain('一段落目（A の文）');
        expect(copy.title).toMatch(/^記事（別の版 \d+\/\d+ \d+:\d\d）$/);
        expect(copy.mergeNote).toMatchObject({ role: 'copy', pair: 'a1' });
        expect(kept.mergeNote).toMatchObject({ role: 'kept', pair: copy.id });
        expect(copy.published).toBe(false);
        expect(copy.publicId).toBe(null);
        expect(store.lastMerge.copies).toEqual([{ from: 'a1', to: copy.id }]);
        expect(store.hasUnsavedChanges()).toBe(false);
        // 合わせた後の次の保存で別の版は増えず、409 にもならない
        await store.update('a1', { title: '記事（直した）' });
        expect(JSON.parse(gh.files.get(ART)).articles).toHaveLength(2);
        expect(gh.log.filter((l) => l === 'PUT 409')).toHaveLength(1);
    });

    it('3回続けて割り込まれたら（4回目のぶつかり）、今までどおり止めて知らせる（手元は残る）', async () => {
        const gh = fakeGitHub({ [ART]: text(BASE) });
        await store.load();
        const inner = globalThis.fetch;
        let n = 0;
        // 送るたびに、その直前に他の端末が別の記事を足す
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            if ((init.method || 'GET').toUpperCase() === 'PUT') {
                n++;
                const cur = JSON.parse(gh.files.get(ART));
                cur.articles.push({ ...art('他', '他'), id: `o${n}`, slug: `o${n}` });
                gh.files.set(ART, text(cur));
            }
            return inner(url, init);
        });
        await expect(store.update('a1', { title: 'この端末' })).rejects.toBeInstanceOf(GitHubRemoteChangedError);
        expect(store.hasUnsavedChanges()).toBe(true);
        expect(store.lastPersistError).toBeInstanceOf(GitHubRemoteChangedError);
        expect(store.get('a1').title).toBe('この端末');
        // 合わせは3回（最初の送信＋送り直し3回＝4回送ってどれもぶつかった）
        expect(gh.log.filter((l) => l === 'PUT 200')).toHaveLength(0);
        expect(n).toBeGreaterThanOrEqual(4);
        // 割り込みが止めば「もう一度保存」で通り、どの端末の記事も残る
        globalThis.fetch = inner;
        await store.retryPersist();
        const ids = JSON.parse(gh.files.get(ART)).articles.map((a) => a.id);
        expect(ids).toContain('a1');
        expect(ids.filter((id) => id.startsWith('o')).length).toBe(n);
    });

    it("切り替え bookshelf.flag.artMerge='0' では #776 の形（止めて知らせる・保存先は相手の中身のまま）", async () => {
        localStorage.setItem('bookshelf.flag.artMerge', '0');
        expect(StorageAdapter.artMergeOn()).toBe(false);
        const gh = fakeGitHub({ [ART]: text(BASE) });
        await store.load();
        const theirs = { articles: [art('一段落目', '二段落目（B）', { updatedAt: 5 })] };
        otherWrites(gh, theirs);
        await expect(store.update('a1', { blocks: blocks('一段落目（A）', '二段落目') })).rejects.toBeInstanceOf(GitHubRemoteChangedError);
        expect(JSON.parse(gh.files.get(ART))).toEqual(theirs);
        expect(store.hasUnsavedChanges()).toBe(true);
    });

    it("saveQueue が '0' の時は合わせない（artMerge の読み口が false）", async () => {
        localStorage.setItem('bookshelf.flag.saveQueue', '0');
        expect(StorageAdapter.artMergeOn()).toBe(false);
        const gh = fakeGitHub({ [ART]: text(BASE) });
        await store.load();
        otherWrites(gh, { articles: [art('一段落目', '二段落目（B）', { updatedAt: 5 })] });
        await expect(store.update('a1', { title: 'A' })).rejects.toBeInstanceOf(GitHubRemoteChangedError);
    });

    it('通信の失敗は合わせない（保存先を読みに行かず、今までどおり止めて知らせる）', async () => {
        const gh = fakeGitHub({ [ART]: text(BASE) });
        await store.load();
        const gets = () => gh.log.filter((l) => l.startsWith('GET')).length;
        const before = gets();
        const inner = globalThis.fetch;
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            if ((init.method || 'GET').toUpperCase() === 'PUT') throw new TypeError('Load failed');
            return inner(url, init);
        });
        await expect(store.update('a1', { title: 'A' })).rejects.toThrow('Load failed');
        expect(store.lastMerge).toBeUndefined();
        expect(gets()).toBe(before);
        expect(store.hasUnsavedChanges()).toBe(true);
        globalThis.fetch = inner;
    });

    it('読み直し（入口②）: 読んでいる間に手元が変わり、保存先も他の端末で変わっていたら、置き換えずに合わせる', async () => {
        const gh = fakeGitHub({ [ART]: text(BASE) });
        await store.load();
        otherWrites(gh, { articles: [art('一段落目', '二段落目（B）', { updatedAt: 5 })] });
        adapter.forgetRemoteListing();
        const inner = globalThis.fetch;
        let typed = false;
        globalThis.fetch = vi.fn(async (url, init = {}) => {
            const res = await inner(url, init);
            // 保存先の中身を読んでいる間に、この端末で打った（送信はまだ）
            if (!typed && url.includes('/contents/') && (init.method || 'GET').toUpperCase() === 'GET') {
                typed = true;
                await store.update('a1', { blocks: blocks('一段落目（A）', '二段落目') }, { persist: false });
            }
            return res;
        });
        await store.load();
        globalThis.fetch = inner;
        expect(typed).toBe(true);
        expect(store.get('a1').blocks[0].markdown).toBe('一段落目（A）\n\n二段落目（B）');
        expect(store.lastMerge.via).toBe('load');
        expect(store.hasUnsavedChanges()).toBe(true);
        // 送るのは呼び手の予約済みの送信。送ると 409 にならずに通る
        await store.retryPersist();
        expect(JSON.parse(gh.files.get(ART)).articles[0].blocks[0].markdown).toBe('一段落目（A）\n\n二段落目（B）');
        expect(gh.log.filter((l) => l === 'PUT 409')).toHaveLength(0);
    });
});

describe('#778 案C ハブ: 2台目が書いた後の保存が止まらず、両方の文が残る', () => {
    let adapter, store;
    beforeEach(() => {
        try { localStorage.clear(); } catch (_) { /* noop */ }
        adapter = new HubStorageAdapter({ apiBase: 'https://api.asayake.test', getKey: () => 'hk_deadbeef' });
        store = new PublishArticleStore(adapter);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    const hubSet = (hub, d) => hub.files.set(ART, { body: text(d), etag: `"other${Math.random()}"` });

    it('別の段落: 412 の後に合わせて送り直し、保存先に両方の直しが在る。次の保存も 412 にならない', async () => {
        const hub = fakeHub({ [ART]: text(BASE) });
        await store.load();
        hubSet(hub, { articles: [art('一段落目', '二段落目（B）', { updatedAt: 5 })] });
        await store.update('a1', { blocks: blocks('一段落目（A）', '二段落目') });
        const saved = JSON.parse(hub.files.get(ART).body).articles;
        expect(saved).toHaveLength(1);
        expect(saved[0].blocks[0].markdown).toBe('一段落目（A）\n\n二段落目（B）');
        expect(hub.log.filter((l) => l === 'PUT 412')).toHaveLength(1);
        await store.update('a1', { title: '次' });
        expect(hub.log.filter((l) => l === 'PUT 412')).toHaveLength(1);
        expect(JSON.parse(hub.files.get(ART).body).articles[0].title).toBe('次');
    });

    it('同じ段落: 別の版が残り、どちらの文も保存先に在る', async () => {
        const hub = fakeHub({ [ART]: text(BASE) });
        await store.load();
        hubSet(hub, { articles: [art('一段落目（B の文）', '二段落目', { updatedAt: 5 })] });
        await store.update('a1', { blocks: blocks('一段落目（A の文）', '二段落目') });
        const body = hub.files.get(ART).body;
        expect(allText(body)).toContain('一段落目（A の文）');
        expect(allText(body)).toContain('一段落目（B の文）');
        expect(JSON.parse(body).articles).toHaveLength(2);
        expect(store.hasUnsavedChanges()).toBe(false);
    });
});

describe('#778 入口⑥ エディタの保存の口 applyEdit（合わせた後にもう1文字打って保存しても相手の文が残る）', () => {
    let adapter, store;
    beforeEach(() => {
        try { localStorage.clear(); } catch (_) { /* noop */ }
        adapter = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        store = new PublishArticleStore(adapter);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    const fields = (a) => JSON.parse(JSON.stringify({ title: a.title, tags: a.tags, blocks: a.blocks, theme: a.theme, sourceShelfId: a.sourceShelfId, adTag: a.adTag }));

    it('送信の合わせで入った相手の段落を、古い下書き（base のまま）の保存で消さない', async () => {
        const gh = fakeGitHub({ [ART]: text(BASE) });
        await store.load();
        const base = fields(store.get('a1'));                  // エディタを開いた時の写し
        const draft = fields(store.get('a1'));
        draft.blocks = blocks('一段落目（A）', '二段落目');
        store.applyEdit('a1', base, draft);
        otherWrites(gh, { articles: [art('一段落目', '二段落目（B）', { updatedAt: 5 })] });
        await store.retryPersist();                            // 409 → 合わせ → 送り直し
        expect(store.get('a1').blocks[0].markdown).toBe('一段落目（A）\n\n二段落目（B）');
        // エディタは入力中で揃え直していない＝下書きも base も古いまま、もう1文字打って保存
        draft.blocks = blocks('一段落目（A）。', '二段落目');
        store.applyEdit('a1', base, draft);
        await store.retryPersist();
        expect(JSON.parse(gh.files.get(ART)).articles[0].blocks[0].markdown).toBe('一段落目（A）。\n\n二段落目（B）');
    });

    it("切り替え artMerge='0' では今までどおり下書きを丸ごと置く", async () => {
        localStorage.setItem('bookshelf.flag.artMerge', '0');
        fakeGitHub({ [ART]: text({ articles: [art('一段落目', '二段落目（B）')] }) });
        await store.load();
        const base = fields(art('一段落目', '二段落目'));
        store.applyEdit('a1', base, { ...base, blocks: blocks('一段落目（A）', '二段落目') });
        expect(store.get('a1').blocks[0].markdown).toBe('一段落目（A）\n\n二段落目');
    });

    it('片方の記事を消したら、残った方の印（mergeNote）も消える', async () => {
        const gh = fakeGitHub({ [ART]: text(BASE) });
        await store.load();
        otherWrites(gh, { articles: [art('一段落目（B）', '二段落目', { updatedAt: 5 })] });
        await store.update('a1', { blocks: blocks('一段落目（A）', '二段落目') });
        const copyId = store.lastMerge.copies[0].to;
        await store.remove(copyId);
        expect(store.get('a1').mergeNote).toBeUndefined();
    });
});
