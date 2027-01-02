// 門のE2E (テスト名に `@gate` と観測点ID) の「前提」で使う、ハブ (Asayake ハブの Worker と公開ページの配信) の模擬
// (イシュー#589 が作り、#588 で保存のまとめ書き・一覧・公開・公開ページの配信・書き込み失敗を足した。#598 で、
// tests/e2e/helpers/storage-fakes.js にあったもう1本のハブの模擬をここへ寄せ、そちらにしか無かった一覧の entries・
// If-Match の正規化・回数を決めた書き込みの失敗・書き込みと削除要求の記録・読み口 (hubStoreForTest) を、#599 で記事の書き込みの宙づりを足した)。
// 書き方の決まりは tests/e2e/gate/README.md。外部 (ハブ・公開ページの配信) への通信だけを差し替え、アプリ自身の
// ファイル (index.html・js/・css/・sw.js) は差し替えない = 本物のコードを通す。
//
// 使う順番: createHubStateForTest → (seedHubDataForTest) → seedHubLoginForTest → mockHubForTest → (gate-setup.js の) bootAppForTest
//          (→ ハブから読む起動なら waitForHubStartupForTest)。
//   let hub = null;                                         // 区間の外には値を置くだけの宣言しか書けない
//   await test.step('前提: …', async () => {
//       hub = createHubStateForTest({ plan: 'free' });
//       await seedHubLoginForTest(page, hub);              // ログイン済みの接続情報と蔵書を、最初の1回だけ入れる
//       await mockHubForTest(page, hub);                   // ハブと公開ページへの通信を模擬に向ける
//       await bootAppForTest(page);
//   });
// 保存先3つ (ハブ・GitHub・ローカル) を同じ形で回す spec は、hubStoreForTest(hub) でハブの中身を読む
// (has・readJSON・list・writes・deleteRequests・failNextWrites・failuresLeft。storage-fakes.js の GitHub・ローカルの模擬と同じ名前)。
// 模擬はホストごとに route を1本だけ、ページではなくコンテキスト (= その端末) に掛ける (振り分け役)。公開URLを新しい
// タブで開いても同じ模擬が答える。2つ目のコンテキスト (= 別の端末) のページにも同じ hub を渡すと、同じハブの中身を
// 読み書きする。同じコンテキストに2回掛けない (同じホストに route が重なると取り合いになる)。
//
// chromium と webkit (gate-webkit project) で同じ応答になることは実測で確かめてある (2026-11-14・イシュー#589 step1):
//  - route.fulfill は、CORS のヘッダが無くても、本文なし (204・404・200) でも、GET・HEAD・PUT・POST・DELETE の
//    どれでも両方のブラウザで同じに届く。プリフライト (OPTIONS) は route のハンドラに来ない。
//  - ETag 等の応答ヘッダは、Access-Control-Expose-Headers を付けないとページの JS から読めない (両方のブラウザで同じ)。
//  - 304 は route.fulfill できない (Playwright の制約「Cannot fulfill with redirect status: 304」)。
//  - ただし webkit は、Service Worker が制御しているページからの通信を route に渡さない (実ネットワークへ出て
//    「Load failed」になる。chromium は SW が制御していても届く)。この模擬は、SW を止めた実行
//    (playwright.config.js の既定 serviceWorkers: 'block') の中で使う。SW を動かすテストで外部の模擬が要る時は、
//    別の掛け方が要る。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyAuthorPart, isArticlePage } from './mock-author-part.js';

const fixture = (name) => readFileSync(fileURLToPath(new URL(`../../fixtures/${name}`, import.meta.url)), 'utf-8');
const MB = 1024 * 1024;

/** 模擬のハブの置き場 (実在しないホスト)。アプリの接続情報 (bookshelf_sync.hub.apiBase) はここを向く。 */
export const HUB_BASE = 'https://mockhub.test';
/** 公開ページの配信の置き場。本番と同じ形 https://bookshelf.asayake.org/<username>/<publicId>/。 */
export const PUBLIC_SITE_BASE = 'https://bookshelf.asayake.org';
/** 本番で 200 を返す管理画面の URL (2026-12-28 に確かめた)。API のホスト HUB_BASE とは別のホスト。
 * アプリの js の定数から作らない (アプリの組み方が違っていても緑になるため・イシュー#1058)。 */
export const READS_ADMIN_URL = `${PUBLIC_SITE_BASE}/me?tab=posts`;

/** 決済 (Stripe の Checkout・Billing Portal) の模擬のページの置き場 (実在しないホスト)。mockBillingPagesForTest が配る。 */
export const BILLING_BASE = 'https://billing.mock.test';

function initialHubState(overrides) {
    return {
        email: 'taro@example.com', uid: 'u1', siteId: 's1', key: 'hk_test',
        plan: 'free', billingManaged: false, planSource: null, subStatus: null,
        interval: null, currentPeriodEnd: null, cancelAtPeriodEnd: false,
        usedBytes: 10 * MB,
        name: 'テスト太郎',     // 管理画面で決めた名前 (GET /me/settings の name)。pushGate に 'name' が在る間は、未設定として空を返す
        username: 'hahero',    // 公開の名義。公開URL は https://bookshelf.asayake.org/<username>/<publicId>/
        affiliateTag: '',      // 本人の Amazon のタグ (公開の時にアプリが送る。/go が Plus の時だけ使う)
        deleted: false,        // DELETE /account (退会) を受けたか
        files: new Map(),      // /data/<path> の中身 (path → { content, etag })
        site: new Map(),       // 公開サイト sites/<siteId>/ の中身 (path → { body, contentType })
        seq: 0,                // ETag の連番
        failWrites: false,     // true の間は書き込み (PUT・DELETE・まとめ書き・公開) を 500 で失敗させる
        failNextWrites: 0,     // 1以上の間は書き込みを 500 で失敗させ、1回ごとに1減らす (failWrites が true ならそちらが優先)
        failStatus: 500,       // 失敗させる時の状態コード (failHubWritesForTest の第3引数で選ぶ。413 なら本物と同じ {error:'quota exceeded'})
        holdArticleWrites: false, // true の間は記事のファイル (ARTICLES_PATH) への書き込みに応答を返さない (宙づり)
        failArticleStates: false, // true の間は GET /publish/articles を 500 で失敗させる (公開の状態を読めない時)
        moderatedIds: [],      // 運営が止めた記事の publicId (GET /publish/articles の moderated)
        requests: [],          // 届いた通信の記録 ({ method, path })。模擬に無い道を見つける時に読む
        writes: [],            // 中身が実際に変わった書き込み ({ op: 'put'|'delete', path, via: 'single'|'batch' })
        deleteRequests: [],    // 届いた削除の要求 ({ path, via, existed })。ハブに無いファイルへの要求も残す
        ...overrides
    };
}

/** 模擬のハブの状態を作る。テストの中で1つ作り、seedHubLoginForTest と mockHubForTest に同じ物を渡す。
 * @param {object} [overrides] plan ('free'|'plus')・billingManaged・planSource・email・username (null で公開名義なし) 等を上書きする */
export function createHubStateForTest(overrides = {}) {
    return initialHubState(overrides);
}

/** 模擬のハブの状態を、作り直した時と同じ中身に戻す (同じ物を使い回す)。@gate の本文の区間の外では値を置く宣言しか
 * 書けないので、状態は spec の先頭 (モジュール) で1つ作り、前提の区間でこれを呼んでテストごとに戻す。
 * @param {ReturnType<typeof createHubStateForTest>} state
 * @param {object} [overrides] createHubStateForTest と同じ */
export function resetHubStateForTest(state, overrides = {}) {
    for (const k of Object.keys(state)) delete state[k];
    const { files, ...rest } = overrides;
    Object.assign(state, initialHubState(rest));
    // files は [path, 中身の文字列] の配列でも渡せる (spec の先頭に値として置ける形)。毎回新しい Map に入れ直す
    if (Array.isArray(files)) state.files = new Map(files.map(([p, content]) => [p, { content, etag: '"v1"' }]));
    else if (files instanceof Map) state.files = new Map(files);
}

/** 課金の Plus の状態 (本物では Stripe の Webhook が書く・subMeta と setPlan)。
 * @param {'monthly'|'yearly'} plan */
export function plusStateForTest(plan = 'monthly') {
    const days = plan === 'yearly' ? 365 : 30;
    return {
        plan: 'plus', billingManaged: true, planSource: 'stripe', subStatus: 'active',
        interval: plan === 'yearly' ? 'year' : 'month',
        currentPeriodEnd: Math.floor(Date.now() / 1000) + days * 24 * 3600,   // unix 秒 (Stripe の current_period_end)
        cancelAtPeriodEnd: false
    };
}

const quotaOf = (state) => (state.plan === 'plus' ? 3072 : 100) * MB;

/** 公開ページの URL のベース (末尾 /)。username が無ければ null (アプリは旧URL の publicBase を使う)。
 * @param {ReturnType<typeof createHubStateForTest>} state */
export function publicBaseOf(state) {
    return state.username ? `${PUBLIC_SITE_BASE}/${state.username}/` : null;
}

// GET /usage の応答。アプリが読む項目は js/hub-auth.js の refreshUsage
function usageOf(state) {
    return {
        plan: state.plan, usedBytes: state.usedBytes, quotaBytes: quotaOf(state),
        billingManaged: state.billingManaged, planSource: state.planSource, subStatus: state.subStatus,
        interval: state.interval, currentPeriodEnd: state.currentPeriodEnd, cancelAtPeriodEnd: state.cancelAtPeriodEnd,
        siteId: state.siteId
    };
}

/** ハブの中に蔵書の見本 (「フィクスチャの本 1」ほか) を、アプリがハブに保存する形で置く。
 * 形は tests/e2e/char/publish-hub.spec.js の保存先の見本と同じ (private/library.json・bookshelves.json・
 * bookshelves/all.json・notes.json)。保存先をハブにして蔵書をハブから読ませる時に、seedHubLoginForTest の前に呼ぶ。
 * @param {ReturnType<typeof createHubStateForTest>} state */
export function seedHubDataForTest(state, { exportDate } = {}) {
    const library = JSON.parse(fixture('fixture-library.json'));
    // exportDate: library.json の版の日付 (アプリが書く library.json には必ず入る・見本には無い)。再読込で控えと照らす spec で渡す (イシュー#622)
    if (exportDate) library.exportDate = exportDate;
    const userData = JSON.parse(fixture('fixture-userdata.json'));
    const put = (path, data) => { state.seq += 1; state.files.set(path, { content: JSON.stringify(data), etag: `"v${state.seq}"` }); };
    put('private/library.json', library);
    put('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }] });
    put('private/bookshelves/all.json', { books: library.books.map((b) => b.asin) });
    put('private/notes.json', { notes: userData.notes || {} });
    // 公開名義 (イシュー#904: 名前が空だと公開が止まる)。公開する spec が保存先から読む見本にも同じ名前を入れる
    put('private/settings.json', { publicDisplayName: userData.settings.publicDisplayName });
}

/** ログイン済みの接続情報 (公開先はハブ) と、既定では端末内の蔵書の見本を、アプリを開く前に localStorage へ入れる。
 * 入れるのはそのページ (タブ) で最初の1回だけ。再読込のたびに入れ直すと、退会・ログアウトで消えたはずの接続が
 * 戻ってしまい「消えた」「残った」を確かめられないため。gate-setup.js の seedLibraryForTest は毎回入れ直すので、
 * 再読込をまたいで確かめるテストでは、こちらだけを使う (併用しない)。
 * @param {import('@playwright/test').Page} page
 * @param {ReturnType<typeof createHubStateForTest>} state
 * @param {{ method?: 'local'|'hub', library?: boolean, target?: 'hub'|'github' }} [opts] method: データの保存先 (既定はローカル)。target: 記事の送り先 (既定はハブ)。library: 端末内の蔵書の見本も入れるか (既定 true) */
export async function seedHubLoginForTest(page, state, opts = {}) {
    const { method = 'local', library = true, target = 'hub' } = opts;
    // ログインした時にアプリが端末へ保存する項目と同じにする (js/hub-auth.js のログインの応答の保存・課金の周期と次回更新日と解約予約も入る)
    const hub = {
        apiBase: HUB_BASE, key: state.key, uid: state.uid, siteId: state.siteId, email: state.email,
        plan: state.plan, quotaBytes: quotaOf(state), usedBytes: state.usedBytes,
        interval: state.interval, currentPeriodEnd: state.currentPeriodEnd, cancelAtPeriodEnd: !!state.cancelAtPeriodEnd,
        billingManaged: state.billingManaged, planSource: state.planSource, subStatus: state.subStatus,
        publicBase: `${HUB_BASE}/public/${state.siteId}/`, username: state.username || null, bookshelfBase: publicBaseOf(state)
    };
    // 保存先がハブで端末にも蔵書が在る人は、前にこのアカウントと合わせた人 = 端末の印も入れる。印が無いと、どこにも合わせた事の無い端末として、
    // アカウントの中身との3択の窓が出る (イシュー#1166・設計書24 の N-3 の (d1))
    const base = library && method === 'hub' ? JSON.stringify({ target: ['hub', HUB_BASE, state.uid].join('|'), exportDate: null, stamp: null }) : null;
    await page.addInitScript(([hub, method, target, userData, libraryJson, base]) => {
        if (sessionStorage.getItem('gateHubSeeded')) return;
        sessionStorage.setItem('gateHubSeeded', '1');
        if (userData) localStorage.setItem('virtualBookshelf_userData', userData);
        if (libraryJson) localStorage.setItem('virtualBookshelf_library', libraryJson);
        if (base) localStorage.setItem('virtualBookshelf_syncBase', base);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method, hub, publish: { target } }));
    }, [hub, method, target, library ? fixture('fixture-userdata.json') : null, library ? fixture('fixture-library.json') : null, base]);
}

/** ハブからの読み込み (起動の後半・js/bookshelf.js:462-479) が終わるまで待つ。bootAppForTest の後に呼ぶ。
 * 端末に蔵書が無い時は、ハブから読み終わるまで読み込み中の表示 (#loading) が画面を覆う。蔵書がある時は
 * 「最新のデータを確認中」の間に裏で読み直す。どちらも終わる前に押すと、押した画面が描き直しで閉じる。
 * @param {import('@playwright/test').Page} page */
export async function waitForHubStartupForTest(page) {
    // アプリの内部 (bookshelf._*) は読まない (lint:internal-refs の上限)。画面の2つの表示で判定する:
    // 読み込み中の覆い (#loading) と、上部の「最新のデータを確認中」の行 (js/bookshelf.js _updateStatusBar)
    await page.waitForFunction(() => {
        const loading = document.getElementById('loading');
        const checking = document.querySelector('.status-row.status-checking');
        return window.bookshelf && !checking && (!loading || loading.style.display === 'none');
    });
}

/** ハブの中のファイル (例: private/notes.json) に text が入るまで待つ (最大 timeoutMs)。端末の書き込みがハブに
 * 届いたことを、次の操作の前提にする時に使う (ハブの保存は「同期済」の文字が画面に出ないため)。
 * @param {ReturnType<typeof createHubStateForTest>} state @param {string} path @param {string} text @param {number} [timeoutMs] */
export async function waitForHubFileContainsForTest(state, path, text, timeoutMs = 20000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
        const entry = state.files.get(path);
        if (entry && String(entry.content).includes(text)) return;
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`gate-hub.js: ${path} に「${text}」が ${timeoutMs}ms 以内に届かなかった`);
}

/** ハブへの書き込み (PUT・DELETE・まとめ書き・公開) を 500 で失敗させる (読み込みは通す)。
 * status を渡すとその状態コードで失敗させる (例 413＝容量の上限・イシュー#813。既定は 500)。
 * n を渡さなければ、これ以降ずっと失敗させる (state.failWrites)。n を渡すと、次の n 回だけ失敗させる
 * (state.failNextWrites。残りの回数は hubStoreForTest の failuresLeft で読める)。
 * 両方が立っている時は、ずっと失敗させる方が優先する (残りの回数は減らない)。
 * @param {ReturnType<typeof createHubStateForTest>} state @param {number} [n] */
export function failHubWritesForTest(state, n, { status = 500 } = {}) {
    state.failStatus = status;
    if (n === undefined) state.failWrites = true;
    else state.failNextWrites = n;
}

// 書き込みを失敗させるか (failHubWritesForTest の決まり)。回数を決めた失敗は、失敗させた時に1減らす
function shouldFailWrite(state) {
    if (state.failWrites) return true;
    if (state.failNextWrites > 0) { state.failNextWrites -= 1; return true; }
    return false;
}

/** 記事のファイル (js/publish-article-store.js の PUBLISH_ARTICLES_PATH) */
const ARTICLES_PATH = 'private/publish/articles.json';

/** 次に (reloads 回目に) 再読込するまで、記事のファイルへの書き込み (PUT・DELETE・まとめ書き) に応答を返さない (宙づり)。読み込みは通す。
 * 保存先へ届く前にタブが落ちた (再読込した) 時を模擬する (イシュー#599)。宙づりの通信は、ページを読み込み直すと
 * ブラウザが捨てる (読み込み直さなければ、アプリの送信は10秒で時間切れになる・StorageAdapter.fetchJSON の既定)。
 * 解けるのは、読み込み直したページの DOMContentLoaded の時 = 再読込の前のページが閉じる途中に送った書き込み
 * (pagehide の送信) は届かず、読み込み直したページからの書き込みは届く。
 * 500 で失敗させる failHubWritesForTest とは別物 (こちらは応答そのものを返さない。失敗の回数も減らさない)。
 * @param {import('@playwright/test').Page} page
 * @param {ReturnType<typeof createHubStateForTest>} state
 * @param {number} [reloads] 何回目の再読込で解くか (既定 1。2 なら、1回目の再読込の後も届かないまま) */
export function holdHubArticleWritesUntilReloadForTest(page, state, reloads = 1) {
    state.holdArticleWrites = true;
    let left = reloads;
    const onLoaded = () => {
        left -= 1;
        if (left > 0) return;
        state.holdArticleWrites = false;
        page.off('domcontentloaded', onLoaded);
    };
    page.on('domcontentloaded', onLoaded);
}

/** ハブの中身を、保存先の模擬の共通の読み口で読む。名前は tests/e2e/helpers/storage-fakes.js の installFakeGitHub・
 * installFakeLocalFolder と同じ (保存先3つを同じ形で回す spec 用)。route は掛けない = mockHubForTest と一緒に使う。
 * writes・deleteRequests は state の今の配列を返す (resetHubStateForTest で作り直した後も追う)。
 * @param {ReturnType<typeof createHubStateForTest>} state */
export function hubStoreForTest(state) {
    return {
        has: (path) => state.files.has(path),
        readJSON: (path) => (state.files.has(path) ? JSON.parse(state.files.get(path).content) : null),
        // dir 直下のファイル名 (並びは名前順)
        list: (dir) => [...listDir(state, dir).files].sort(),
        get writes() { return state.writes; },
        get deleteRequests() { return state.deleteRequests; },
        failNextWrites: (n = 1, opts = {}) => failHubWritesForTest(state, n, opts),
        // 回数を決めた失敗のうち、まだ起きていない回数 (0 になったら失敗が起きた)
        failuresLeft: () => state.failNextWrites
    };
}

const etagHeaders = (etag) => ({ ETag: etag, 'Access-Control-Expose-Headers': 'ETag' });
const writeFailure = (route, state) => (state.failStatus === 413
    ? route.fulfill({ status: 413, json: { error: 'quota exceeded' } }) // 本物の容量の上限 (putObject・handleBatch・公開) と同じ本文
    : route.fulfill({ status: state.failStatus || 500, json: { error: 'gate-hub.js の模擬: 書き込みの失敗' } }));

// If-Match・ifMatch の比べ方は本物 (normalizeEtag) と同じ: 弱い ETag の W/ と引用符を外して比べる
const normEtag = (v) => (v ? String(v).replace(/^W\//, '').replace(/^"(.*)"$/, '$1') : null);

// 削除を1件適用する (無いファイルへの要求も deleteRequests に残す・本物と同じく無くても成功)
function deleteFile(state, path, via) {
    const existed = state.files.has(path);
    state.deleteRequests.push({ path, via, existed });
    if (!existed) return;
    state.files.delete(path);
    state.writes.push({ op: 'delete', path, via });
}

// 書き込みを1件適用する (ETag は連番の "v<n>")
function putFile(state, path, content, via) {
    state.seq += 1;
    const etag = `"v${state.seq}"`;
    state.files.set(path, { content, etag });
    state.writes.push({ op: 'put', path, via });
    return etag;
}

function readJson(req) {
    try { return JSON.parse(req.postData() || '{}') || {}; } catch (_) { return {}; }
}

// 本物の safeReturnUrl と同じく、戻り先はクエリとハッシュを落とした origin+pathname
function returnUrlOf(url, page) {
    try { const u = new URL(url); return `${u.origin}${u.pathname}`; } catch (_) { return `${new URL(page.url()).origin}/index.html`; }
}

// スマホ表示 (viewport) とタップしやすいリンクの形にしておく。viewport が無いと webkit (iPhone 13) でリンクのタップが
// html に吸われて届かない (2026-11-14・イシュー#589 step3 で実測)。本物の Stripe のページもスマホ表示に対応している
const htmlPage = (title, body) => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>a{display:block;padding:14px 16px;margin:8px 0;font-size:18px;border:1px solid #888}</style></head><body><h1>${title}</h1>${body}</body></html>`;

/** 決済 (Stripe の代わり) の模擬のページを配る。mockHubForTest の /billing/checkout・/billing/portal が返す URL の先。
 * 実際の決済は人の実機の手順 H4 で確かめる。ここでは外部の応答だけを模擬する。
 *  - /checkout: 「支払う」と「戻る」。「支払う」で Plus にして (Webhook の代わり) success_url へ戻す
 *  - /portal:   「解約する」と「戻る」。「解約する」で解約予約 (cancel_at_period_end) にし、確認の画面から return_url へ戻す
 * @param {import('@playwright/test').Page} page
 * @param {ReturnType<typeof createHubStateForTest>} state */
export async function mockBillingPagesForTest(page, state) {
    await page.route(`${BILLING_BASE}/**`, async (route) => {
        const url = new URL(route.request().url());
        const q = url.searchParams;
        const link = (id, href, text) => `<p><a id="${id}" href="${href.replace(/"/g, '&quot;')}">${text}</a></p>`;
        state.requests.push({ method: route.request().method(), path: `billing:${url.pathname}` });
        if (url.pathname === '/checkout') {
            const pay = `${BILLING_BASE}/pay?${new URLSearchParams({ plan: q.get('plan') || 'monthly', success: q.get('success') || '' })}`;
            return route.fulfill({ contentType: 'text/html', body: htmlPage('お支払い（模擬）', link('pay', pay, '支払う') + link('back', q.get('cancel') || '', '戻る')) });
        }
        if (url.pathname === '/pay') {
            // 本物では checkout.session.completed / customer.subscription.created の Webhook が Plus にする
            Object.assign(state, plusStateForTest(q.get('plan') === 'yearly' ? 'yearly' : 'monthly'));
            const success = q.get('success') || '';
            return route.fulfill({ contentType: 'text/html', body: htmlPage('お支払いが完了しました（模擬）', `<meta http-equiv="refresh" content="0;url=${success.replace(/"/g, '&quot;')}">` + link('back', success, 'アプリへ戻る')) });
        }
        if (url.pathname === '/portal') {
            const cancel = `${BILLING_BASE}/portal/cancel?${new URLSearchParams({ return: q.get('return') || '' })}`;
            return route.fulfill({ contentType: 'text/html', body: htmlPage('プランの管理（模擬）', link('cancel', cancel, '解約する') + link('back', q.get('return') || '', '戻る')) });
        }
        if (url.pathname === '/portal/cancel') {
            // 本物では customer.subscription.updated (cancel_at_period_end: true) の Webhook が解約予約にする (Plus は期間末まで続く)
            state.cancelAtPeriodEnd = true;
            return route.fulfill({ contentType: 'text/html', body: htmlPage('解約を予約しました（模擬）', link('back', q.get('return') || '', 'アプリへ戻る')) });
        }
        return route.fulfill({ status: 404, contentType: 'text/html', body: htmlPage('模擬に無いページ', '') });
    });
}

/** アプリがログインで送る先 (js/hub-auth.js の HUB_API_BASE)。本物のハブ。ログインの通信だけここへ来る。 */
export const HUB_LOGIN_BASE = 'https://hub.asayake.org';

/** Google のログインボタンの模擬 (外部の Google Identity Services の代わり)。押すと、ログインの資格情報をアプリへ返す。
 * tests/e2e/helpers/test-base.js も GIS を模擬しているが、そちらは押しても何も起きない。こちらで上書きする
 * (どちらの初期化が先に走っても、こちらが残るようにしてある)。アプリを開く前に呼ぶ。
 * @param {import('@playwright/test').Page} page */
export async function mockGoogleSignInForTest(page) {
    await page.addInitScript(() => {
        let callback = null;
        const id = {
            initialize(opts) { callback = opts && opts.callback; },
            prompt() {},
            renderButton(container) {
                if (!container) return;
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'gis-mock-button';
                btn.textContent = 'Google でログイン（模擬）';
                btn.addEventListener('click', () => { if (callback) callback({ credential: 'gate-mock-google-credential' }); });
                container.appendChild(btn);
            },
            disableAutoSelect() {}, cancel() {}, revoke(_hint, cb) { if (cb) cb({}); }
        };
        window.google = window.google || {};
        const accounts = window.google.accounts || {};
        Object.defineProperty(accounts, 'id', { configurable: true, get: () => id, set: () => {} });
        window.google.accounts = accounts;
    });
}

/** ログイン (POST /session) の模擬。本物 (handleSession) と同じく、uid は Google の
 * sub で決まり、uid の記録が無ければ (退会した後を含む) 新しい siteId・無料プラン・使用量0の利用者として作る。
 * 応答の apiBase は模擬のハブ (HUB_BASE) を返す = 以後の通信は mockHubForTest に来る。アプリを開く前に呼ぶ。
 * @param {import('@playwright/test').Page} page
 * @param {ReturnType<typeof createHubStateForTest>} state */
export async function mockHubSessionForTest(page, state) {
    await page.route(`${HUB_LOGIN_BASE}/session`, async (route) => {
        state.requests.push({ method: route.request().method(), path: 'login:/session' });
        if (route.request().method() !== 'POST') return route.fulfill({ status: 405 });
        if (state.deleted) {
            // 退会した利用者が同じ Google アカウントで登録し直した = 空の利用者として作り直す
            Object.assign(state, {
                deleted: false, siteId: `s-${Date.now()}`, key: `hk_new${Date.now()}`,
                plan: 'free', billingManaged: false, planSource: null, subStatus: null,
                interval: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, usedBytes: 0
            });
        }
        return route.fulfill({
            json: {
                key: state.key, uid: state.uid, siteId: state.siteId, email: state.email,
                plan: state.plan, quotaBytes: quotaOf(state), usedBytes: state.usedBytes,
                interval: state.interval, currentPeriodEnd: state.currentPeriodEnd, cancelAtPeriodEnd: state.cancelAtPeriodEnd,
                subStatus: state.subStatus, billingManaged: state.billingManaged, planSource: state.planSource,
                isAdmin: false, apiBase: HUB_BASE, publicBase: `${HUB_BASE}/public/${state.siteId}/`,
                username: null, bookshelfBase: null
            }
        });
    });
}

// /data/<path> の読み書き。応答の形は tests/e2e/publish-conflict-hub.spec.js の模擬と同じ
// (ETag は Access-Control-Expose-Headers を付けて返す = 付けないとアプリから読めない)
function fulfillData(route, state, method, path) {
    const req = route.request();
    if (method === 'GET' || method === 'HEAD') {
        const entry = state.files.get(path);
        if (!entry) return route.fulfill({ status: 404 });
        return route.fulfill({ status: 200, headers: etagHeaders(entry.etag), body: method === 'HEAD' ? '' : entry.content, contentType: 'text/plain' });
    }
    if (state.holdArticleWrites && path === ARTICLES_PATH) return undefined; // 宙づり: 応答を返さない (holdHubArticleWritesUntilReloadForTest)
    if (shouldFailWrite(state)) return writeFailure(route, state);
    if (method === 'PUT') {
        // 本物 (putObject) と同じく、If-Match が今の ETag と合わなければ 412 {error:'etag mismatch'} で書かない
        const want = normEtag(req.headers()['if-match']);
        const entry = state.files.get(path);
        if (want && (!entry || normEtag(entry.etag) !== want)) return route.fulfill({ status: 412, json: { error: 'etag mismatch' } });
        const etag = putFile(state, path, req.postData() || '', 'single');
        return route.fulfill({ status: 200, headers: etagHeaders(etag) });
    }
    if (method === 'DELETE') { deleteFile(state, path, 'single'); return route.fulfill({ status: 204 }); }
    return route.fulfill({ status: 405 });
}

// POST /data/batch (本物の handleBatch の段階1検証を近似。tests/e2e/publish-conflict-hub.spec.js と同じ):
// 条件付きの entry を先に全部調べ、1件でも違えば全体を 412 {conflicts} にして何も書かない。
// conflicts の etag は本物と同じく引用符なし (R2 の etag)
function runBatch(state, entries) {
    if (!Array.isArray(entries)) return { status: 400 };
    const conflicts = [];
    for (const e of entries) {
        const entry = state.files.get(e.path);
        const cur = entry ? normEtag(entry.etag) : null;
        const want = normEtag(e.ifMatch);
        if (e.ifNoneMatch === '*') { if (entry) conflicts.push({ path: e.path, etag: cur }); }
        else if (want) { if (!entry || cur !== want) conflicts.push({ path: e.path, etag: cur }); }
    }
    if (conflicts.length) return { status: 412, body: { error: 'etag mismatch', conflicts } };
    const etags = {}; // 書いた後の ETag を返す (本物のハブと同じ・イシュー#612)
    for (const e of entries) {
        if (e.op === 'delete') deleteFile(state, e.path, 'batch');
        else etags[e.path] = putFile(state, e.path, e.content || '', 'batch');
    }
    return { status: 200, body: { etags } };
}

// GET /data/<dir>?list=1 (dir の直下のファイルとフォルダ)。本物 (listDir) と同じく
// entries (名前・ETag・バイト数) と truncated も返す = アプリ (js/hub-adapter.js の _fetchRemoteEtagMap) が一覧の
// ETag 表を使う経路を通る (entries が無いと、1件ずつ読む経路に回る)
function listDir(state, dir) {
    const prefix = dir ? `${dir.replace(/\/+$/, '')}/` : '';
    const files = [];
    const dirs = new Set();
    const entries = [];
    for (const [path, entry] of state.files) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        const i = rest.indexOf('/');
        if (i < 0) {
            files.push(rest);
            entries.push({ name: rest, etag: entry.etag, size: Buffer.byteLength(String(entry.content), 'utf-8') });
        } else {
            dirs.add(rest.slice(0, i));
        }
    }
    return { files, dirs: [...dirs], entries, truncated: false };
}

function contentTypeOf(path) {
    if (path.endsWith('.html')) return 'text/html; charset=utf-8';
    if (path.endsWith('.css')) return 'text/css; charset=utf-8';
    if (path.endsWith('.json')) return 'application/json';
    if (path.endsWith('.png')) return 'image/png';
    if (path.endsWith('.js')) return 'application/javascript';
    return 'application/octet-stream';
}

// POST /publish (本物と同じ約束: 全部置いてから、deleteMissing なら今回無い物を消す。
// siteUrl は username があれば https://bookshelf.asayake.org/<username>/、無ければ旧URL)
function runPublish(state, body) {
    const files = Array.isArray(body.files) ? body.files : [];
    const keep = new Set();
    for (const f of files) {
        const path = String(f.path || '').replace(/^\/+/, '');
        keep.add(path);
        const buf = f.encoding === 'base64' ? Buffer.from(f.content || '', 'base64') : Buffer.from(String(f.content || ''), 'utf-8');
        state.site.set(path, { body: buf, contentType: contentTypeOf(path) });
    }
    if (body.deleteMissing) for (const path of [...state.site.keys()]) if (!keep.has(path)) state.site.delete(path);
    // 記事ごとの取り消し (イシュー#896・本物の handlePublish の deletes と同じ約束): <publicId>/ の下を消す
    const deletes = Array.isArray(body.deletes) ? body.deletes.map(String).filter((d) => /^[A-Za-z0-9_-]+$/.test(d)) : [];
    for (const pid of deletes) for (const path of [...state.site.keys()]) if (path.startsWith(`${pid}/`)) state.site.delete(path);
    state.publishes = (state.publishes || []).concat([{ files: files.map((f) => String(f.path || '')), deletes, deleteMissing: !!body.deleteMissing, hasProfile: !!body.profile }]);
    // 本人のタグは uid のレコードに残す (本物と同じ: 前後の空白を落とし32字まで・英数字と _ - だけ)
    if (typeof body.affiliateTag === 'string') {
        const t = body.affiliateTag.trim().slice(0, 32);
        if (/^[A-Za-z0-9_-]*$/.test(t)) state.affiliateTag = t;
    }
    const siteUrl = publicBaseOf(state) || `${HUB_BASE}/public/${state.siteId}/`;
    // push の受け口 (イシュー#958/#973・本物は handlePublishSplit): 記事ごとの公開の状態 states と門の欠け gate を返す。
    // 模擬は state.pushGate (欠けている物・例 ['name']・既定は []) が空でなければ送った記事を pending、空なら published にする
    const gate = Array.isArray(state.pushGate) ? state.pushGate.slice() : [];
    // 記事ごとの状態の行 state.articleStates ({ publicId: 'private' }＝管理画面の「非公開にする」に当たる) が在れば、本物の受け口と同じ決め方で
    // その行を返す (pending だけは門が開いていれば published)。state.autoPublish === false (「push 時に自動で公開」が切) なら、
    // 初めて push する記事を private にして行に残す。どちらも置かなければ、門だけで決まる (イシュー#1086)
    const rows = state.articleStates || (state.articleStates = {});
    const pushed = state.pushedIds || (state.pushedIds = new Set());
    const states = {};
    for (const f of files) {
        const id = (/^([A-Za-z0-9_-]+)\//.exec(String(f.path || '')) || [])[1];
        if (!id || states[id]) continue;
        if (!rows[id] && state.autoPublish === false && !pushed.has(id)) rows[id] = 'private';
        if (rows[id] === 'pending' && !gate.length) rows[id] = 'published';
        states[id] = rows[id] || (gate.length ? 'pending' : 'published');
        pushed.add(id);
    }
    return { ok: true, siteId: state.siteId, siteUrl, published: files.length, indexed: 0, states, gate };
}

// 公開の門 (足りない物)。state.pushGate から作る (runPublish の gate と同じ物を見る)
function gateOf(state) {
    const missing = Array.isArray(state.pushGate) ? state.pushGate.slice() : [];
    return { username: !missing.includes('username'), name: !missing.includes('name'), missing };
}

// GET /publish/articles の応答 (本物の形)。push した記事ごとの状態。pushGate を空にすると (名前を入力した)、公開待ちは公開中になる。
// 閲覧・スキ・ブックマークの数も本物と同じく入っている (アプリの一覧はこの数を出さない・イシュー#1137)
function articleStatesOf(state) {
    const gate = gateOf(state);
    const rows = state.articleStates || {};
    const stateOf = (id) => (rows[id] && !(rows[id] === 'pending' && !gate.missing.length) ? rows[id] : (gate.missing.length ? 'pending' : 'published'));
    const articles = [...(state.pushedIds || [])].sort().map((publicId) => ({
        publicId, state: stateOf(publicId), moderated: state.moderatedIds.includes(publicId), title: '', views: 7531, likes: 642, bookmarks: 8642
    }));
    return { autoPublish: state.autoPublish !== false, gate, articles };
}

/** 模擬のハブが /go で付ける運営のタグ (本物はサーバの設定の OPERATOR_AFFILIATE_TAG)。 */
export const OPERATOR_TAG_FOR_TEST = 'gate-operator-22';
// 本物の配信 Worker が /go を送る先 (サーバの設定の HUB_API_ORIGIN)
const HUB_GO_ORIGIN = 'https://hub.asayake.org';

// 本物の /go は 302 を返すが、Playwright の route は 3xx を返せない (WebKit は "Cannot fulfill with redirect status" で
// 落ちる・イシュー#699 で実測)。同じ行き先へすぐ移るページで代える = 新しいタブの最後の URL は本物と同じになる。
// 移った先の要求は新しい読み込みなので、行き先のホストの模擬 (route) がそのまま答える。
function redirectForTest(route, location) {
    return route.fulfill({
        status: 200, contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${location}"><title>移動中 (模擬)</title>`
    });
}

// /go/<siteId>/<asin> の形の検査 (本物の handleGo と同じ: siteId が空でない・asin は英数字8〜14桁)
function parseGoPath(pathname) {
    const rest = decodeURIComponent(pathname.slice('/go/'.length));
    const slash = rest.indexOf('/');
    const siteId = slash < 0 ? '' : rest.slice(0, slash);
    const asin = slash < 0 ? rest : rest.slice(slash + 1);
    return (siteId && /^[A-Za-z0-9]{8,14}$/.test(asin)) ? { siteId, asin } : null;
}

// ハブの GET /go/<siteId>/<asin> (本物の handleGo と同じ約束): 形が違えば 400。
// Free と、知らない siteId は運営のタグ、Plus は本人のタグ (空なら付けない) で Amazon の商品ページへ送る
function fulfillGo(route, state, pathname) {
    const go = parseGoPath(pathname);
    if (!go) return route.fulfill({ status: 400, contentType: 'text/plain', body: 'bad path' });
    const tag = (go.siteId === state.siteId && state.plan === 'plus') ? state.affiliateTag : OPERATOR_TAG_FOR_TEST;
    return redirectForTest(route, `https://www.amazon.co.jp/dp/${go.asin}` + (tag ? `?tag=${encodeURIComponent(tag)}` : ''));
}

// 公開サイトの中身を返す (本物と同じ: 末尾 / なら index.html。無ければ 404)
function fulfillSite(route, state, sub) {
    let path = sub;
    if (path === '' || path.endsWith('/')) path += 'index.html';
    const entry = state.site.get(path);
    if (!entry) return route.fulfill({ status: 404, contentType: 'text/html; charset=utf-8', body: '<!doctype html><title>404</title><h1>404 Not Found</h1>' });
    // 記事のページは配る時に書いた人の部品 profile.json を差し込む (イシュー#896・模擬は mock-author-part.js)
    const prof = state.site.get('profile.json');
    if (prof && isArticlePage(path)) {
        let part = null;
        try { part = JSON.parse(prof.body.toString('utf-8')); } catch (_) { part = null; }
        if (part) return route.fulfill({ status: 200, contentType: entry.contentType, body: applyAuthorPart(entry.body.toString('utf-8'), part) });
    }
    return route.fulfill({ status: 200, contentType: entry.contentType, body: entry.body });
}

/** ハブへの通信 (HUB_BASE 以下) と公開ページの配信 (PUBLIC_SITE_BASE 以下) を模擬に向ける。アプリを開く前に呼ぶ。
 * route はそのページのコンテキストに1本ずつ掛ける (新しいタブにも効く)。
 * 今ある道: GET /usage・POST /billing/checkout・POST /billing/portal・DELETE /account・/data/<path> の GET/HEAD/PUT/DELETE・
 * POST /data/batch・GET /data/<dir>?list=1 (entries・truncated つき)・POST /publish・GET /public/<siteId>/<path> (旧URL)・
 * GET https://bookshelf.asayake.org/<username>/<path>・GET /go/<siteId>/<asin> (公開ページの本のリンクの中継。公開ページの
 * 配信元 → 本物のハブのホスト https://hub.asayake.org → Amazon と送る。旧URL のページからは HUB_BASE の /go に届く)。
 * If-Match (単発の PUT・まとめ書き) は本物と同じく W/ と引用符を外して比べる。書き込みの失敗は failHubWritesForTest で注入し、
 * 中身が変わった書き込みと届いた削除の要求は state.writes・state.deleteRequests に残る (読むのは hubStoreForTest)。
 * /billing/checkout・/billing/portal は決済の模擬のページ (BILLING_BASE) の URL を返す = 押した後まで通すなら
 * mockBillingPagesForTest も一緒に呼ぶ。
 * まだ無い道 (ログイン等) は 501 を返す = 使うテストを書く時に、本物の約束を確かめてここへ足す。
 * @param {import('@playwright/test').Page} page
 * @param {ReturnType<typeof createHubStateForTest>} state */
export async function mockHubForTest(page, state) {
    const context = page.context();
    await context.route('https://mockhub.test/**', async (route) => {
        const req = route.request();
        const method = req.method();
        const url = new URL(req.url());
        const path = url.pathname;
        state.requests.push({ method, path: path + url.search });
        // /go は接続キーが要らない (本物は API の認証より前で振り分ける)
        if (path.startsWith('/go/') && method === 'GET') return fulfillGo(route, state, path);
        if (path === '/usage' && method === 'GET') return route.fulfill({ json: usageOf(state) });
        if (path === '/billing/checkout' && method === 'POST') {
            // 本物 (handleCheckout) は Stripe Checkout のページの URL を返し、支払いが済むと
            // Stripe が success_url = `${戻り先}?billing=success` へ戻す (戻らない時は cancel_url = `?billing=cancel`)。
            // プランは Webhook が後から Plus にする = ここでは変えない (変えるのは決済の模擬のページで「支払う」を押した時)。
            const body = readJson(req);
            const ret = returnUrlOf(body.returnUrl, page);
            const q = new URLSearchParams({ plan: body.plan === 'yearly' ? 'yearly' : 'monthly', success: `${ret}?billing=success`, cancel: `${ret}?billing=cancel` });
            return route.fulfill({ json: { url: `${BILLING_BASE}/checkout?${q}` } });
        }
        if (path === '/billing/portal' && method === 'POST') {
            // 本物 (handleBillingPortal) は Stripe 顧客が無ければ 400 'no subscription'。あれば Billing Portal の URL を返し、
            // 戻り先 (return_url) にはクエリを付けない
            if (!state.billingManaged) return route.fulfill({ status: 400, json: { error: 'no subscription' } });
            const ret = returnUrlOf(readJson(req).returnUrl, page);
            return route.fulfill({ json: { url: `${BILLING_BASE}/portal?${new URLSearchParams({ return: ret })}` } });
        }
        // 退会した後は、古い接続キーは使えない (本物は uid:<uid> を先に消すので、キーの解決が失敗する・handleAccountDelete 947-950 行)
        if (state.deleted) return route.fulfill({ status: 401, json: { error: 'invalid key' } });
        if (path === '/account' && method === 'DELETE') {
            // 本物 (handleAccountDelete) は、保存データ (data/<uid>/)・公開サイト
            // (sites/<siteId>/)・プラン (plan:<uid>)・使用量 (usage:<uid>)・キーを消す
            state.deleted = true;
            state.files.clear();
            return route.fulfill({ json: { ok: true, deleted: true } });
        }
        // 本人のタグだけを替える口 (イシュー#1210・決まりは公開の時と同じ)
        if (path === '/publish/settings' && method === 'POST') {
            const t = String((route.request().postDataJSON() || {}).affiliateTag || '').trim().slice(0, 32);
            if (/^[A-Za-z0-9_-]*$/.test(t)) state.affiliateTag = t;
            return route.fulfill({ json: { ok: true, affiliateTag: state.affiliateTag } });
        }
        // 公開の状態と、管理画面の設定 (どちらも本物の形・イシュー#1137)
        if (path === '/publish/articles' && method === 'GET') {
            return state.failArticleStates ? route.fulfill({ status: 500, json: { error: 'gate-hub.js の模擬: 読み取りの失敗' } }) : route.fulfill({ json: articleStatesOf(state) });
        }
        if (path === '/me/settings' && method === 'GET') {
            const gate = gateOf(state);
            return route.fulfill({ json: { autoPublish: state.autoPublish !== false, affiliateTag: state.affiliateTag, username: state.username, unlisted: false, gate, name: gate.name ? state.name : '', bio: '', links: [], hidden: false, avatarUrl: null } });
        }
        // 公開したファイルを読む口 (イシュー#896・GET /publish/file?path=…・本物は文字のファイルだけ・no-store)
        if (path === '/publish/file' && method === 'GET') {
            const fp = String(url.searchParams.get('path') || '').replace(/^\/+/, '');
            const entry = state.site.get(fp);
            if (!entry) return route.fulfill({ status: 404, json: { error: 'not found' } });
            return route.fulfill({ status: 200, contentType: entry.contentType, body: entry.body });
        }
        if (path === '/publish' && method === 'POST') {
            if (shouldFailWrite(state)) return writeFailure(route, state);
            return route.fulfill({ json: runPublish(state, JSON.parse(req.postData() || '{}')) });
        }
        if (path === '/data/batch' && method === 'POST') {
            const entries = JSON.parse(req.postData() || '{}').entries;
            if (state.holdArticleWrites && Array.isArray(entries) && entries.some((e) => e.path === ARTICLES_PATH)) return undefined; // 宙づり
            if (shouldFailWrite(state)) return writeFailure(route, state);
            const r = runBatch(state, entries);
            return r.body ? route.fulfill({ status: r.status, json: r.body }) : route.fulfill({ status: r.status });
        }
        if (path.startsWith('/data/')) {
            const p = decodeURIComponent(path.slice('/data/'.length));
            if (url.searchParams.get('list') === '1') return route.fulfill({ json: listDir(state, p) });
            return fulfillData(route, state, method, p);
        }
        const old = `/public/${state.siteId}/`;
        if (path.startsWith(old) && method === 'GET') return fulfillSite(route, state, decodeURIComponent(path.slice(old.length)));
        return route.fulfill({ status: 501, json: { error: `gate-hub.js の模擬に無い道: ${method} ${path}${url.search}` } });
    });
    // 本物のハブのホストの /go (公開ページの配信 Worker が送ってくる先)。ログインの模擬 (mockHubSessionForTest の /session) とは別の道
    await context.route(`${HUB_GO_ORIGIN}/go/**`, async (route) => {
        const url = new URL(route.request().url());
        state.requests.push({ method: route.request().method(), path: url.href });
        return fulfillGo(route, state, url.pathname);
    });
    await context.route('https://bookshelf.asayake.org/**', async (route) => {
        const url = new URL(route.request().url());
        state.requests.push({ method: route.request().method(), path: url.href });
        // 記事の中の本のリンク /go/<siteId>/<asin> は、ハブの同じ道へ送る (本物の /go の分岐と同じ約束・
        // イシュー#699)。形が違えば、他の予約語と同じく下の 404 に落ちる
        if (url.pathname.startsWith('/go/') && parseGoPath(url.pathname)) return redirectForTest(route, `${HUB_GO_ORIGIN}${url.pathname}`);
        const own = state.username ? `/${state.username}/` : null;
        if (!own || !url.pathname.startsWith(own)) return route.fulfill({ status: 404, contentType: 'text/html; charset=utf-8', body: '<!doctype html><h1>404 Not Found</h1>' });
        return fulfillSite(route, state, decodeURIComponent(url.pathname.slice(own.length)));
    });
}
