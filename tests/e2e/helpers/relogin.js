// ログインが切れた時・保存先の変更・容量不足 (イシュー#1208・設計書24 の M-4・M-8 の順3) の試験で使う、前提の作り方と操作。
// 切れた鍵の門は、模擬のハブの前に1枚はさむ。中身の比べ方は login-destination.js の contentsOf・filesOf を使う。
// expect を使わない (試験の外の台本からも呼べるように)。
import { HUB_BASE, createHubStateForTest, seedHubLoginForTest, mockHubForTest, mockHubSessionForTest, mockGoogleSignInForTest } from './gate-hub.js';
import { bootAppForTest } from './gate-setup.js';
import { shortenSyncRetryForTest } from './gate-sync-retry.js';
import { fillAccount, settle, openSection } from './login-destination.js';

export const A = { uid: 'uid-a', siteId: 's-a', key: 'hk_a', email: 'a@example.com' };
/** A がもう一度ログインした時に渡す鍵 (前の鍵は切れたまま) */
export const NEW_KEY = 'hk_a2';

/** 切れた鍵の門。dead の鍵は 401。armed の時は、A の次の書き込みが届いた所で切れる。sent は通した書き込み (「鍵 方式 道」) */
export async function gateKeys(page, ctl) {
    await page.route(`${HUB_BASE}/**`, async (route) => {
        const r = route.request();
        const key = (r.headers().authorization || '').replace('Bearer ', '');
        const write = !['GET', 'HEAD', 'OPTIONS'].includes(r.method());
        if (ctl.armed && write && key === A.key) { ctl.armed = false; ctl.dead.add(key); }
        if (ctl.dead.has(key)) return route.fulfill({ status: 401, json: { error: 'invalid key' } });
        if (ctl.fail && write && ctl.fail.test(`${new URL(r.url()).pathname} ${r.postData() || ''}`)) return route.fulfill({ status: 500, json: { error: 'failed' } });
        if (write) ctl.sent.push(`${key} ${r.method()} ${new URL(r.url()).pathname}`);
        return route.fallback();
    });
}
export const sentWith = (ctl, key) => ctl.sent.filter((s) => s.startsWith(`${key} `));

/** A の Asayake アカウント (本5冊・本棚・ひとこと・読書ノート) を保存先にして開く。arrange は、開く前にハブへ物を足す。github は、つないだだけ (保存先にはしていない) の GitHub の接続 */
export async function bootAccount(page, { own = 5, arrange, github = null } = {}) {
    await shortenSyncRetryForTest(page, [200, 200, 200]);
    await mockGoogleSignInForTest(page);
    const hub = createHubStateForTest({ ...A });
    const ctl = { dead: new Set(), armed: false, fail: null, sent: [] };
    await mockHubForTest(page, hub);
    await mockHubSessionForTest(page, hub);
    await gateKeys(page, ctl);
    fillAccount(hub, 'A', own, { extras: own > 0 });
    if (arrange) arrange(hub);
    await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
    if (github) await page.addInitScript((g) => { // 上の seed の後に足す (先に足すと、seed が書き直して消える)
        if (sessionStorage.getItem('gh1208')) return;
        sessionStorage.setItem('gh1208', '1');
        localStorage.setItem('bookshelf_sync', JSON.stringify({ ...JSON.parse(localStorage.getItem('bookshelf_sync') || '{}'), github: g }));
    }, github);
    await bootAppForTest(page);
    await settle(page);
    return { hub, ctl };
}
/** 同じ端末の2つ目のタブを開く。切れた鍵の門は、このタブにも掛ける (ハブの模擬は、端末に1本掛かっている) */
export async function openGatedTab(page, { hub, ctl }) {
    const tab = await page.context().newPage();
    await mockGoogleSignInForTest(tab);
    await mockHubSessionForTest(tab, hub);
    await gateKeys(tab, ctl);
    await bootAppForTest(tab);
    await settle(tab);
    return tab;
}
/** A のログインを切る。A が入り直すと、新しい鍵がもらえる */
export function expire({ hub, ctl }) { ctl.dead.add(A.key); hub.key = NEW_KEY; }

/** ハブに、送っていない記事を1本置く */
export const ARTICLE = { id: 'aaaaaaaa01', title: 'Aの記事' };
export function putArticle(hub) {
    const t = Date.now() - 9_000_000;
    hub.seq += 1;
    hub.files.set('private/publish/articles.json', { etag: `"v${hub.seq}"`, content: JSON.stringify({ articles: [{ ...ARTICLE, tags: [], blocks: [{ type: 'text', text: '本文' }], theme: 'asayake', sourceShelfId: null, adTag: null, createdAt: t, updatedAt: t }] }) });
}

export const band = (page) => page.locator('#app-status-bar button', { hasText: 'ログインし直す' });
export const consent = (page) => page.locator('#account-consent-check');
export const googleButton = (page) => page.locator('#account-gsi-button .gis-mock-button');

/** 帯からログインまで。押した数を返す (帯・同意・Google) */
export async function relogin(page) {
    let presses = 0;
    const press = async (loc) => { await loc.click({ timeout: 6000 }); presses += 1; };
    await press(band(page).first());
    await consent(page).waitFor({ state: 'visible', timeout: 6000 });
    if (!(await consent(page).isChecked())) await press(consent(page));
    await press(googleButton(page));
    return presses;
}

/** 画面に出た字を、読み直しをまたいで残す (知らせ・確認の箱)。アプリを開く前に呼ぶ。読むのは login-destination.js の toastsOf・boxesOf */
export async function recordNotices(page) {
    await page.addInitScript(() => {
        const KEY = 'ui1166', seen = new WeakSet();
        const add = (kind, el) => { const a = JSON.parse(sessionStorage.getItem(KEY) || '[]'); a.push([kind, (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()]); sessionStorage.setItem(KEY, JSON.stringify(a)); };
        new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
            if (n.nodeType !== 1) return;
            for (const [sel, kind] of [['.toast', 'toast'], ['.cfm-box', 'box']]) {
                const el = n.matches(sel) ? n : n.querySelector(sel);
                if (el && !seen.has(el)) { seen.add(el); queueMicrotask(() => add(kind, el)); }
            }
        }))).observe(document, { subtree: true, childList: true });
    });
}

// ===== 端末のフォルダ (ブラウザの中の本物のフォルダ) =====

/** フォルダを選ぶ窓を、pickFolder で決めた名前のフォルダを返す物にする。アプリを開く前に呼ぶ */
export async function stubPicker(page) {
    await page.addInitScript(() => {
        window.showDirectoryPicker = async () => {
            const name = sessionStorage.getItem('pick1208');
            if (!name) throw new DOMException('The user aborted a request.', 'AbortError');
            return (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
        };
    });
}
/** 設定「同期」でフォルダを選ぶ。name が null なら、窓を閉じる */
export async function pickFolder(page, name) {
    await openSection(page, 'sync-section');
    await page.locator('#sync-method-select').selectOption('local');
    await page.waitForTimeout(300);
    if (await page.locator('.cfm-overlay .cfm-box').count()) throw new Error('保存先の欄で「この端末のフォルダ」を選んだだけで、確認の箱が出た');
    await page.evaluate((n) => (n ? sessionStorage.setItem('pick1208', n) : sessionStorage.removeItem('pick1208')), name);
    await page.locator('#obsidian-sync-btn').click();
    await page.waitForTimeout(1500); // 選んだだけで書く物が在れば、ここで流れ切る
}
export const applyFolder = (page) => page.locator('#local-use-btn');

/** フォルダ name の全部のファイル (道 → 字)。無ければ {} */
export const folderFiles = (page, name) => page.evaluate(async (n) => {
    const out = {};
    const walk = async (dir, p) => {
        for await (const [k, h] of dir.entries()) {
            if (h.kind === 'directory') await walk(h, `${p}${k}/`);
            else out[p + k] = await (await h.getFile()).text();
        }
    };
    try { await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(n), ''); } catch (e) { if (e.name !== 'NotFoundError') throw e; }
    return out;
}, name);
/** who の本が入ったフォルダを作る (アカウントの模擬と同じ中身)。アプリを開いた後に呼ぶ */
export async function fillFolder(page, name, who, n = 3) {
    const account = { files: new Map(), seq: 0 };
    fillAccount(account, who, n, { extras: true });
    await page.evaluate(async ([name, files]) => {
        const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
        for (const [path, text] of files) {
            const parts = path.split('/');
            let dir = root;
            for (const d of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(d, { create: true });
            const w = await (await dir.getFileHandle(parts.at(-1), { create: true })).createWritable();
            await w.write(text);
            await w.close();
        }
    }, [name, [...account.files].map(([p, v]) => [p, v.content])]);
}
export const booksIn = (files) => (JSON.parse(files['private/library.json'] || '{"books":[]}').books || []).map((b) => b.asin).sort();
/** IndexedDB に残っている、フォルダの口の控えの名前 */
export const keptHandles = (page) => page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('bookshelf-sync', 1);
    req.onerror = () => resolve([]);
    req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('config')) { db.close(); resolve([]); return; }
        const keys = db.transaction('config').objectStore('config').getAllKeys();
        keys.onsuccess = () => { db.close(); resolve(keys.result.map(String).sort()); };
        keys.onerror = () => { db.close(); resolve([]); };
    };
}));
