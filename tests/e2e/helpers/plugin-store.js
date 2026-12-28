// 保存先 (ハブの私的データ API の模擬) にプラグインと蔵書を置き、アプリを「起動の読込」から通すための helper (イシュー#809)。
// 型は tests/e2e/plugin-seed.spec.js の installMockHub の写し (あちらは触らない)。状態は Node 側の Map にあるので、
// 再読込をまたいでも残る＝「起動→種→同じ起動で読込」と「2回目の起動」を同じ store で通せる。
//
// 口:
//   installPluginStore(page, { books, plugins, files })
//     books:   蔵書の見本 (private/library.json・bookshelves・all.json・notes.json をこの本で作る)。省略時は PLUGIN_STORE_BOOKS
//     plugins: { '<id>': { 'manifest.json': '...', 'index.js': '...', 'data/xxx': '...' } } → plugins/<id>/<rel> に置く
//     files:   { '<path>': '<本文>' } 任意の path をそのまま置く
//   samplePlugin(id) … plugins-sample/<id>/ の manifest.json と index.js (本物) を plugins の形で返す
//   bootWithPluginStore(page, opts) … 接続情報を入れて起動し、空の保存先の初期化の確認が出たら OK を押し、起動の終わりまで待つ (イシュー#1061)
//   isPluginBodyPath(p) … プラグインの本体の置き場 (plugins/<id>/ の data/ 以外) か。種が書いた物を数える時に絞る (イシュー#997)
//   PINNED_MEMO_MAIN_PATH … widget-pack のピン留めメモの主のファイル (初めの本文の書き先)
//   PINNED_MEMO_PRESENT … そのファイルが「もう在る」保存先の見本 (files に足すと初めの本文は書かれない)
//   pinnedMemoLanded(has) … 保存先にそのファイルが在るか (has は path → 在るか)。基準を取る前に expect.poll で待つ
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { waitForHubStartupForTest } from './gate-hub.js';

const here = dirname(fileURLToPath(import.meta.url));
export const PLUGIN_STORE_HUB = 'https://hub.example/api';

const CORS = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET,PUT,POST,DELETE,HEAD,OPTIONS',
    'access-control-expose-headers': 'ETag'
};

/** 見本の蔵書: 同じ著者3冊のシリーズ (1〜3巻)・別の著者1冊・ひとりの著者1冊 */
export const PLUGIN_STORE_BOOKS = [
    { asin: 'B0PS000001', title: 'テスト漫画 1', authors: '著者X', acquiredTime: 1700000005000, readStatus: 'READ', productImage: '', source: 'fixture', addedDate: 1700000005000 },
    { asin: 'B0PS000002', title: 'テスト漫画 2', authors: '著者X', acquiredTime: 1700000004000, readStatus: 'READ', productImage: '', source: 'fixture', addedDate: 1700000004000 },
    { asin: 'B0PS000003', title: 'テスト漫画 3', authors: '著者X', acquiredTime: 1700000003000, readStatus: 'UNREAD', productImage: '', source: 'fixture', addedDate: 1700000003000 },
    { asin: 'B0PS000004', title: '別の本', authors: '著者Y', acquiredTime: 1700000002000, readStatus: 'READ', productImage: '', source: 'fixture', addedDate: 1700000002000 },
    { asin: 'B0PS000005', title: 'ひとりの本', authors: '著者Z', acquiredTime: 1700000001000, readStatus: 'UNREAD', productImage: '', source: 'fixture', addedDate: 1700000001000 }
];

/** plugins-sample/<id>/ の本物のファイル */
export function samplePlugin(id) {
    const f = (name) => readFileSync(join(here, '../../../plugins-sample', id, name), 'utf8');
    return { 'manifest.json': f('manifest.json'), 'index.js': f('index.js') };
}

/** ハブの私的データ API の模擬を張り、store に蔵書・プラグインを置く。返り値 { store, writes } */
export async function installPluginStore(page, { books = PLUGIN_STORE_BOOKS, plugins = {}, files = {}, failGet = null } = {}) {
    const published = []; // POST /publish の本文 (公開の送信)
    const store = new Map();
    const etags = new Map();
    const writes = [];
    let seq = 0;
    const put = (path, text) => { store.set(path, text); etags.set(path, `"e${++seq}"`); writes.push({ op: 'put', path }); };
    const del = (path) => { store.delete(path); etags.delete(path); writes.push({ op: 'delete', path }); };

    if (books) {
        put('private/library.json', JSON.stringify({ books, exportDate: '2026-11-30T00:00:00.000Z' }));
        put('private/bookshelves.json', JSON.stringify({ bookshelves: [{ internalId: 'psall001', slug: 'all', name: 'すべて', isSpecial: true }] }));
        put('private/bookshelves/all.json', JSON.stringify({ books: books.map((b) => b.asin) }));
        put('private/notes.json', JSON.stringify({ notes: {} }));
    }
    for (const [id, map] of Object.entries(plugins)) {
        for (const [rel, text] of Object.entries(map)) put(`plugins/${id}/${rel}`, text);
    }
    for (const [path, text] of Object.entries(files)) put(path, text);
    writes.length = 0; // 置いた分は書き込みの記録に数えない

    await page.route(`${PLUGIN_STORE_HUB}/**`, async (route) => {
        const req = route.request();
        const method = req.method();
        const url = new URL(req.url());
        const rel = decodeURIComponent(url.pathname.replace(/^\/api\//, ''));
        const json = (status, body) => route.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });

        if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
        if (rel === 'usage') return json(200, { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576 });
        if (rel === 'publish' && method === 'POST') {
            published.push(JSON.parse(req.postData() || '{}'));
            return json(200, { ok: true, siteUrl: 'https://hub.example/public/sid/' });
        }
        if (rel === 'data/batch' && method === 'POST') {
            for (const e of JSON.parse(req.postData()).entries) {
                if (e.op === 'delete') del(e.path); else put(e.path, e.content);
            }
            return json(200, { ok: true });
        }
        if (rel.startsWith('data/')) {
            const path = rel.slice('data/'.length);
            if (url.searchParams.get('list') === '1') {
                const prefix = `${path.replace(/\/+$/, '')}/`;
                const fs = new Set();
                const dirs = new Set();
                for (const p of store.keys()) {
                    if (!p.startsWith(prefix)) continue;
                    const rest = p.slice(prefix.length);
                    const i = rest.indexOf('/');
                    if (i < 0) fs.add(rest); else dirs.add(rest.slice(0, i));
                }
                return json(200, { files: [...fs], dirs: [...dirs] });
            }
            if (method === 'PUT') {
                put(path, req.postData() || '');
                return route.fulfill({ status: 200, headers: { ...CORS, ETag: etags.get(path) }, body: '' });
            }
            if (method === 'DELETE') { del(path); return route.fulfill({ status: 204, headers: CORS }); }
            if (method === 'GET' || method === 'HEAD') {
                // failGet(path) が true の path は 500 (読めない) にする＝読めない時の試験用
                if (failGet && failGet(path, method)) return route.fulfill({ status: 500, headers: CORS, body: 'plugin-store: 読めない' });
                if (!store.has(path)) return route.fulfill({ status: 404, headers: CORS, body: '' });
                return route.fulfill({ status: 200, headers: { ...CORS, ETag: etags.get(path), 'content-type': 'text/plain; charset=utf-8' }, body: method === 'HEAD' ? '' : store.get(path) });
            }
        }
        return route.fulfill({ status: 404, headers: CORS, body: '' });
    });
    return { store, writes, published };
}

/** 接続済み (保存先＝ハブ) で起動する。空の保存先の初期化の確認が出たら OK を押す。起動の終わり (プラグインの読込の後に
 * ルーターが始まり、読み込み中の覆い #loading が消える) まで待ってから返る。端末に蔵書が無い起動では、ルーターの開始で
 * ホームの格子が作り直される＝その前に要素を測る・押すと、外れた要素に当たって時々赤になる (イシュー#1061)。
 * 待たせない時は waitStartup: false (起動の時間を測る・起動の途中を見る spec)。failGet を渡した時 (起動の失敗の注入) は既定で待たない。
 * page.reload() の後には効かない (要る時は waitForHubStartupForTest を呼ぶ) */
export async function bootWithPluginStore(page, { waitStartup, ...opts } = {}) {
    const mock = await installPluginStore(page, opts);
    await page.addInitScript((hub) => {
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'hub',
            hub: { apiBase: hub, key: 'hk_test', uid: 'u1', email: 'plugin@example.com', plan: 'free', siteId: 'sid', publicBase: 'https://hub.example/public/sid/', username: 'probe809', bookshelfBase: 'https://bookshelf.asayake.org/probe809/' },
            publish: { target: 'hub' }
        }));
    }, PLUGIN_STORE_HUB);
    await page.goto('index.html');
    if (!opts.books && opts.books !== undefined) {
        const cfm = page.locator('.cfm-overlay');
        await cfm.waitFor({ state: 'visible' });
        await cfm.locator('.cfm-ok').click();
        await cfm.waitFor({ state: 'hidden' });
    }
    if (waitStartup ?? !opts.failGet) await waitForHubStartupForTest(page);
    return mock;
}

/** 読み込まれたプラグインの id (名前順) */
export const loadedPluginIds = (page) => page.evaluate(() => {
    const l = window.bookshelf && window.bookshelf.pluginLoader;
    return l ? [...l.loaded.keys()].sort() : [];
});

/** プラグインの本体の置き場の path か (種・導入・更新が書く manifest.json・index.js・.seed)。
 * plugins/<id>/data/ はプラグインが自分で書くデータ (api.writePluginFile・js/plugin-api.js) なので入らない。
 * 「種が書いた物」を数える時はこれで絞る (標準機能が自分の data に書く分を種の書き込みに数えない・イシュー#997) */
export const isPluginBodyPath = (p) => /^plugins\/[^/]+\/(?!data\/)/.test(p);
/** widget-pack のピン留めメモの主のファイル (初めの本文の書き先・イシュー#978) */
export const PINNED_MEMO_MAIN_PATH = 'plugins/widget-pack/data/pinned-memo.json';
/** ピン留めメモの主のファイルが「もう在る」保存先の見本 (本文は空)。これを置いた保存先では、widget-pack は初めの本文を書かない
 * (入れる条件は「保存先にファイルが無い」・plugins-sample/widget-pack/index.js shouldPutPinnedMemoStarter)。
 * 「操作の前後で保存先が1バイトも変わらない」を確かめる spec の見本に足す */
export const PINNED_MEMO_PRESENT = Object.freeze({ [PINNED_MEMO_MAIN_PATH]: JSON.stringify({ v: 1, text: '', at: '2026-01-01T00:00:00.000Z' }, null, 2) });
/** 保存先に、ピン留めメモの初めの本文がもう届いたか (has は「path が保存先に在るか」・ハブの模擬の store.has・GitHub の模擬の remote.has 等)。
 * 既定の並びのホームが出た起動は、保存先を読めた後に1回、widget-pack が初めの本文を自分の data へ書く (ADR-239 決定5)。
 * 送った数・失敗の注入の回数を基準にする spec は、基準を取る前に expect.poll でこれを待つ (遅れて届いた1回が数えに入る・注入を食う・イシュー#997) */
export const pinnedMemoLanded = async (has) => Boolean(await has(PINNED_MEMO_MAIN_PATH));
