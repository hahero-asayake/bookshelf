// イシュー#776 A1: 照合の控えは前にしか進まない（1台だけで書いていても出る「他の場所で更新されています」の芯）。
// 2026-11-24 06:12 の流れ＝起動の読み → 記事を保存 → 入口を開き直す読み（起動した時の木の一覧と端末の写しから古い中身が返り、
// 控えまで巻き戻る）→ 次の保存が 409 → 誤った「他の場所で更新」。アダプタの公開の口（readJSON / writeJSON）だけを通す。
// 切り替え bookshelf.flag.saveQueue='0' で前の形（＝この誤検出が出る）。
import { describe, it, expect, beforeEach, vi } from 'vitest';

await import('../../js/storage-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/storage.js');
await import('../../js/publish-article-store.js');
const { GitHubAdapter, GitHubRemoteChangedError, HubStorageAdapter, HubRemoteChangedError, PublishArticleStore } = globalThis;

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

describe('#776 A1 GitHub 控えは前にしか進まない', () => {
    let adapter;
    beforeEach(() => {
        try { localStorage.clear(); } catch (_) { /* noop */ }
        adapter = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    // 06:12 の流れ（注入なし・1台）: 起動の読み → 保存 → 入口の読み直し → 保存
    const flow = async () => {
        const gh = fakeGitHub({ [ART]: text(doc('前日')) });
        adapter.forgetRemoteListing();                       // 起動の loadAll の入口
        expect(await adapter.readJSON(ART)).toEqual(doc('前日'));
        await adapter.writeJSON(ART, doc('前日', 'ドロヘドロ'));   // 本から書いた記事を保存
        const reread = await adapter.readJSON(ART);           // 本棚の入口を開く＝読み直し（loadAll は挟まない）
        return { gh, reread };
    };

    it('保存の後の読み直しが自分の版を返し、次の保存が 409 にならない', async () => {
        const { gh, reread } = await flow();
        expect(reread).toEqual(doc('前日', 'ドロヘドロ'));
        await adapter.writeJSON(ART, doc('前日', 'ドロヘドロ', '漫画'));
        expect(gh.log.filter((l) => l === 'PUT 409')).toEqual([]);
        expect(JSON.parse(gh.files.get(ART))).toEqual(doc('前日', 'ドロヘドロ', '漫画'));
        expect(gh.st.treeFetches).toBe(1);                    // 一覧を取り直さずに済んでいる（控えを進めただけ）
        expect(gh.log.filter((l) => l.startsWith('GET')).length).toBe(1); // 読み直しは端末の写し（自分の版）で返る＝余計な GET なし
    });

    it("切り替え bookshelf.flag.saveQueue='0' では前の形（古い中身が返り、次の保存が誤った「他の場所で更新」）", async () => {
        localStorage.setItem('bookshelf.flag.saveQueue', '0');
        const { reread } = await flow();
        expect(reread).toEqual(doc('前日'));                  // 起動した時の中身へ戻る
        await expect(adapter.writeJSON(ART, doc('前日', '漫画'))).rejects.toBeInstanceOf(GitHubRemoteChangedError);
    });

    it('応答が消えた保存の後の読み直しは保存先から取り直す（古い写しを返さない・次の保存は 409 なし）', async () => {
        const gh = fakeGitHub({ [ART]: text(doc('前日')) });
        adapter.forgetRemoteListing();
        await adapter.readJSON(ART);
        gh.st.dropNextPutResponse = true;
        await expect(adapter.writeJSON(ART, doc('前日', 'B'))).rejects.toThrow('Load failed');
        expect(await adapter.readJSON(ART)).toEqual(doc('前日', 'B')); // 保存先には入っていた＝自分の版
        await adapter.writeJSON(ART, doc('前日', 'B', 'C'));
        expect(gh.log.filter((l) => l === 'PUT 409')).toEqual([]);
        expect(JSON.parse(gh.files.get(ART))).toEqual(doc('前日', 'B', 'C'));
    });

    it('本当に他の端末が書いた時は今までどおり止まり、その後の読み直しは最新を返して次の保存が通る', async () => {
        const gh = fakeGitHub({ [ART]: text(doc('前日')) });
        adapter.forgetRemoteListing();
        await adapter.readJSON(ART);
        gh.files.set(ART, text(doc('前日', '他の端末')));        // 他の端末が書いた
        await expect(adapter.writeJSON(ART, doc('前日', 'この端末'))).rejects.toBeInstanceOf(GitHubRemoteChangedError);
        expect(await adapter.readJSON(ART)).toEqual(doc('前日', '他の端末')); // 古い一覧の写しではなく最新
        await adapter.writeJSON(ART, doc('前日', '他の端末', 'この端末'));
        expect(JSON.parse(gh.files.get(ART))).toEqual(doc('前日', '他の端末', 'この端末'));
        expect(gh.log.filter((l) => l === 'PUT 409').length).toBe(1);
    });
});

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

// ハブの一覧（ETag の表）が持つのは private/ 直下と private/bookshelves/ だけ＝記事のファイル（private/publish/）は
// いつも保存先から読む。同じ守りが効くのは一覧に載るファイルなので、private/ 直下のファイルで確かめる
describe('#776 A1 ハブ 控えは前にしか進まない（一覧の控えが3秒以内の古いもの）', () => {
    const ART = 'private/memo-776.json';
    let adapter;
    beforeEach(() => {
        try { localStorage.clear(); } catch (_) { /* noop */ }
        adapter = new HubStorageAdapter({ apiBase: 'https://api.asayake.test', getKey: () => 'hk_deadbeef' });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    // 読む（一覧を取る）→ 書く（writeText＝端末の写しは古いまま）→ 3秒以内に読み直す → 書く
    const flow = async () => {
        const hub = fakeHub({ [ART]: 'A0' });
        expect(await adapter.readText(ART)).toBe('A0');
        await adapter.writeText(ART, 'A1');
        const reread = await adapter.readText(ART);
        return { hub, reread };
    };

    it('保存の後すぐの読み直しが自分の版を返し、次の保存が 412 にならない', async () => {
        const { hub, reread } = await flow();
        expect(reread).toBe('A1');
        await adapter.writeText(ART, 'A2');
        expect(hub.log.filter((l) => l === 'PUT 412')).toEqual([]);
        expect(hub.files.get(ART).body).toBe('A2');
    });

    it("切り替え bookshelf.flag.saveQueue='0' では前の形（古い中身が返り、次の保存が誤った「他の場所で更新」）", async () => {
        localStorage.setItem('bookshelf.flag.saveQueue', '0');
        const { reread } = await flow();
        expect(reread).toBe('A0');
        await expect(adapter.writeText(ART, 'A2')).rejects.toBeInstanceOf(HubRemoteChangedError);
    });

    it('応答が消えた保存の後の読み直しは保存先から取り直す（次の保存は 412 なし）', async () => {
        const hub = fakeHub({ [ART]: 'A0' });
        await adapter.readText(ART);
        hub.st.dropNextPutResponse = true;
        await expect(adapter.writeText(ART, 'A1')).rejects.toThrow('Load failed');
        expect(await adapter.readText(ART)).toBe('A1');
        await adapter.writeText(ART, 'A2');
        expect(hub.log.filter((l) => l === 'PUT 412')).toEqual([]);
        expect(hub.files.get(ART).body).toBe('A2');
    });
});

// A2: 送信は同時に1本・同じ中身は送らない。記事の store の公開の口（load / create / update / retryPersist）から GitHub の模擬まで通す
describe('#776 A2 記事の送信の列（同じ中身の2度送りを畳む）', () => {
    let adapter, store;
    const puts = (gh) => gh.log.filter((l) => l.startsWith('PUT 200')).length;
    const titles = (gh) => JSON.parse(gh.files.get(ART)).articles.map((a) => a.title);
    beforeEach(() => {
        try { localStorage.clear(); } catch (_) { /* noop */ }
        adapter = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        store = new PublishArticleStore(adapter);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    it('送っている途中に重なった依頼（←・裏回し・もう一度保存）は1本にまとまり、同じ中身を2度送らない', async () => {
        const gh = fakeGitHub({ [ART]: text({ articles: [] }) });
        await store.load();
        await store.create({ title: '漫画' }, { persist: false });
        await Promise.all([store.retryPersist(), store.retryPersist(), store.retryPersist()]);
        expect(puts(gh)).toBe(1);
        expect(titles(gh)).toEqual(['漫画']);
        expect(store.hasUnsavedChanges()).toBe(false);
        await store.retryPersist();                            // 届いた中身と同じ＝送らない
        expect(puts(gh)).toBe(1);
    });

    it('送っている途中に手元が変わったら、終わった後に最新を1回だけ送る', async () => {
        const gh = fakeGitHub({ [ART]: text({ articles: [] }) });
        await store.load();
        const a = await store.create({ title: 'A' }, { persist: false });
        let release;
        gh.st.holdNextPut = new Promise((r) => { release = r; });
        const first = store.retryPersist();
        await vi.waitFor(() => expect(gh.st.putsStarted).toBe(1));
        await store.update(a.id, { title: 'B' }, { persist: false });
        const second = store.retryPersist();
        const third = store.retryPersist();
        release();
        await Promise.all([first, second, third]);
        expect(puts(gh)).toBe(2);
        expect(titles(gh)).toEqual(['B']);
        expect(gh.log.filter((l) => l === 'PUT 409')).toEqual([]);
        expect(store.hasUnsavedChanges()).toBe(false);
    });

    it('送っている途中に手元だけが変わった（依頼は来ていない）時は、未送信のまま残る', async () => {
        const gh = fakeGitHub({ [ART]: text({ articles: [] }) });
        await store.load();
        const a = await store.create({ title: 'A' }, { persist: false });
        let release;
        gh.st.holdNextPut = new Promise((r) => { release = r; });
        const first = store.retryPersist();
        await vi.waitFor(() => expect(gh.st.putsStarted).toBe(1));
        await store.update(a.id, { title: 'B' }, { persist: false });
        release();
        await first;
        expect(titles(gh)).toEqual(['A']);
        expect(store.hasUnsavedChanges()).toBe(true);          // 次の送信が B を送る
        await store.retryPersist();
        expect(titles(gh)).toEqual(['B']);
        expect(store.hasUnsavedChanges()).toBe(false);
    });

    it("切り替え bookshelf.flag.saveQueue='0' では前の形（重なった依頼の数だけ送る＝中身の同じ commit ができる）", async () => {
        localStorage.setItem('bookshelf.flag.saveQueue', '0');
        const gh = fakeGitHub({ [ART]: text({ articles: [] }) });
        await store.load();
        await store.create({ title: '漫画' }, { persist: false });
        await Promise.all([store.retryPersist(), store.retryPersist(), store.retryPersist()]);
        expect(puts(gh)).toBe(3);
    });
});

// A4: 読み直しが手元を置き換えるのは送信が空の時だけ。store の公開の口（load / create / retryPersist）を通す
describe('#776 A4 未送信の変更がある間の読み直しは手元を置き換えない', () => {
    let adapter, store;
    beforeEach(() => {
        try { localStorage.clear(); } catch (_) { /* noop */ }
        adapter = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        store = new PublishArticleStore(adapter);
    });

    it('まだ送っていない記事は、読み直しても手元に残り、次の送信で保存先へ届く', async () => {
        const gh = fakeGitHub({ [ART]: text({ articles: [] }) });
        await store.load();
        await store.create({ title: 'まだ送っていない' }, { persist: false });
        await store.load();                                    // 入口・一覧を開く読み直し
        expect(store.articles().map((a) => a.title)).toEqual(['まだ送っていない']);
        expect(store.hasUnsavedChanges()).toBe(true);
        await store.retryPersist();
        expect(JSON.parse(gh.files.get(ART)).articles.map((a) => a.title)).toEqual(['まだ送っていない']);
    });

    it('未送信の変更がある間は保存先を読まない（控えを動かさない）＝他の端末が書いていたら、次の送信は黙って上書きせず止まる', async () => {
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const gh = fakeGitHub({ [ART]: text({ articles: [] }) });
        await store.load();
        await store.create({ title: 'この端末' }, { persist: false });
        gh.files.set(ART, text(doc('他の端末')));               // 他の端末が書いた
        adapter.forgetRemoteListing();
        await store.load();                                    // 未送信がある＝読まない
        expect(gh.log.filter((l) => l.startsWith('GET')).length).toBe(1); // 最初の読みの1回だけ
        await expect(store.retryPersist()).rejects.toBeInstanceOf(GitHubRemoteChangedError);
        expect(JSON.parse(gh.files.get(ART))).toEqual(doc('他の端末')); // 上書きしていない
        expect(store.hasUnsavedChanges()).toBe(true);
        expect(store.articles().map((a) => a.title)).toEqual(['この端末']); // 手元も残っている
    });

    it('送信が空なら、読み直しは保存先の中身で置き換える（他の端末の変更を取り込む）', async () => {
        const gh = fakeGitHub({ [ART]: text({ articles: [] }) });
        await store.load();
        gh.files.set(ART, text(doc('他の端末')));
        adapter.forgetRemoteListing();                        // 読み直しの入口（loadAll）が一覧を取り直す
        await store.load();
        expect(store.articles().map((a) => a.title)).toEqual(['他の端末']);
    });

    it("切り替え bookshelf.flag.saveQueue='0' では前の形（読み直しで未送信の記事が手元から消える）", async () => {
        localStorage.setItem('bookshelf.flag.saveQueue', '0');
        fakeGitHub({ [ART]: text({ articles: [] }) });
        await store.load();
        await store.create({ title: 'まだ送っていない' }, { persist: false });
        await store.load();
        expect(store.articles()).toEqual([]);
    });
});

// 前の形 (合わせが off＝この単体は合わせの関数を読まない) で保存先とぶつかって止めた後は、次の送信を保存先へ出さない。
// 止めた時の取り直しで照合の控えが最新へ進んでいる＝そのまま送ると他の端末の変更を黙って上書きする。上書きを選んだ時だけ送る
describe('前の形でぶつかって止めた後の送信', () => {
    let adapter, store;
    const puts = (gh) => gh.log.filter((l) => l.startsWith('PUT')).length;
    beforeEach(() => {
        try { localStorage.clear(); } catch (_) { /* noop */ }
        adapter = new GitHubAdapter({ owner: 'o', repo: 'r', token: 't' });
        store = new PublishArticleStore(adapter);
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });
    const stopOnConflict = async () => {
        const gh = fakeGitHub({ [ART]: text(doc('前日')) });
        await store.load();
        gh.files.set(ART, text(doc('他の端末')));               // 他の端末が書いた
        const a = store.articles()[0];
        await expect(store.update(a.id, { title: 'この端末' })).rejects.toBeInstanceOf(GitHubRemoteChangedError);
        return gh;
    };

    for (const sq of ['1', '0']) {
        it(`止めた印が立ち、次の送信は保存先へ出さず同じエラーを返す (saveQueue='${sq}')`, async () => {
            localStorage.setItem('bookshelf.flag.saveQueue', sq);
            const gh = await stopOnConflict();
            expect(store.overwriteHeld()).toBe(true);
            const n = puts(gh);
            await store.update(store.articles()[0].id, { title: 'この端末・続けて' }, { persist: false });
            await expect(store.retryPersist()).rejects.toBeInstanceOf(GitHubRemoteChangedError);
            expect(puts(gh)).toBe(n);
            expect(JSON.parse(gh.files.get(ART))).toEqual(doc('他の端末'));
            expect(store.hasUnsavedChanges()).toBe(true);
        });

        it(`上書きを選んだ送り直しだけが送り、成功で印が下りる (saveQueue='${sq}')`, async () => {
            localStorage.setItem('bookshelf.flag.saveQueue', sq);
            const gh = await stopOnConflict();
            await store.retryPersist({ overwrite: true });
            expect(JSON.parse(gh.files.get(ART)).articles.map((a) => a.title)).toEqual(['この端末']);
            expect(store.overwriteHeld()).toBe(false);
            expect(store.hasUnsavedChanges()).toBe(false);
        });
    }

    it('読み直しで手元を保存先の中身に置き換えたら印が下りる (前の形の読み直し)', async () => {
        localStorage.setItem('bookshelf.flag.saveQueue', '0');
        await stopOnConflict();
        adapter.forgetRemoteListing();
        await store.load();
        expect(store.articles().map((a) => a.title)).toEqual(['他の端末']);
        expect(store.overwriteHeld()).toBe(false);
    });

    it('通信の失敗では印は立たない (電波が戻れば今までどおり送れる)', async () => {
        const gh = fakeGitHub({ [ART]: text(doc('前日')) });
        await store.load();
        gh.st.dropNextPutResponse = true;
        await expect(store.update(store.articles()[0].id, { title: '届いたが応答が消えた' })).rejects.toThrow('Load failed');
        expect(store.overwriteHeld()).toBe(false);
    });
});
