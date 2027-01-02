// 監査の巡回でアプリを起動する (docs/audit/machine-checks.md §2・§4)。
// 固定データを localStorage に入れ、時刻を固定し、外部への通信を止める (型は tests/visual/screens.spec.js と同じ)。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { pinEnvironment, assertAuditFont, FIXED_TIME } from './boot.js';
import { mockSyncReady } from '../e2e/helpers/sync.js';
import { genScale } from '../perf/fixtures/gen-scale.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(here, '../fixtures', name), 'utf-8');

// 長い名前のデータ: 標準のデータの ID はそのままに、題・著者・本棚名・短文メモを長くし、本棚を3つ (2段の入れ子) にする
function longNames() {
    const library = JSON.parse(read('fixture-library.json'));
    const userData = JSON.parse(read('fixture-userdata.json'));
    library.books.forEach((book, k) => {
        // 題は全角120字。1冊目は空白の無い英数40字を含む
        book.title = k === 0
            ? `ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789ABCD${'長い題名の見本'.repeat(12)}`
            : `${'とても長い題名の本の見本です'.repeat(9).slice(0, 119)}${k}`;
        book.authors = Array.from({ length: 10 }, (_, n) => `名前の長い著者その${n + 1}`).join(', ');
    });
    const longShelfName = '名前がとても長い本棚の見本です'.repeat(3).slice(0, 40);
    for (const shelf of userData.bookshelves) {
        if (shelf.isSpecial) continue;
        shelf.name = longShelfName;
        shelf.description = '説明も長い本棚の見本です。'.repeat(8);
    }
    userData.bookshelves.push(
        { id: 'longchild', internalId: 'longchild01', name: `子の${longShelfName}`.slice(0, 40), iconName: 'library', description: '', parent: 'fixshelf01', isPublic: false, books: ['B000000001', 'B000000002'], notes: {}, createdAt: '2026-06-12T00:00:00.000Z' },
        { id: 'longother', internalId: 'longother01', name: `別の${longShelfName}`.slice(0, 40), iconName: 'library', description: '', parent: 'fixall001', isPublic: false, books: ['B000000004'], notes: {}, createdAt: '2026-06-12T00:00:00.000Z' },
    );
    for (const note of Object.values(userData.notes || {})) {
        if (typeof note.memo === 'string') note.memo = '短文メモが長い場合の見本です。'.repeat(20);   // 全角300字
    }
    return { userData: JSON.stringify(userData), library: JSON.stringify(library) };
}

// 本が0冊のデータ (初回の案内・空の本棚)
function emptyData() {
    const library = JSON.parse(read('fixture-library.json'));
    const userData = JSON.parse(read('fixture-userdata.json'));
    library.books = [];
    userData.bookshelves = userData.bookshelves.filter((shelf) => shelf.id === 'all');
    userData.bookshelves[0].books = [];
    userData.notes = {};
    return { userData: JSON.stringify(userData), library: JSON.stringify(library) };
}

// データ (docs/audit/machine-checks.md §2)。anchors は、開き方が使う本棚と本の ID
const DATA = {
    standard: () => ({ userData: read('fixture-userdata.json'), library: read('fixture-library.json'), anchors: { shelfId: 'fixshelf', asin: 'B000000002' } }),
    many: () => {
        const scale = genScale({ shelves: 12, perShelf: 130 });   // 本780冊・本棚12
        return { userData: JSON.stringify(scale.userData), library: JSON.stringify(scale.library), anchors: { shelfId: 'shelf1', asin: 'B000000002' } };
    },
    long: () => ({ ...longNames(), anchors: { shelfId: 'fixshelf', asin: 'B000000002' } }),
    empty: () => ({ ...emptyData(), anchors: {}, empty: true }),
};
const BLANK_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

/** ダーク = 標準プラグイン dark-theme を有効にした状態 (tests/e2e/ux-u4-contrast.spec.js と同じ入れ方) */
async function enableDarkTheme(page) {
    await page.evaluate(async () => {
        const mod = await import('/plugins-sample/dark-theme/index.js');
        const api = window.bookshelf.pluginAPI.forPlugin('dark-theme');
        mod.activate(api, { id: 'dark-theme' });
        localStorage.setItem('plugin-dark-theme:on', '1');
        document.body.classList.add('plugin-dark');
    });
}

const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';

/**
 * アプリを起動し、開き方に渡す文脈 { data, theme, anchors } を返す。
 * ua: 'ios' は、起動の時に iPhone と判定された時だけ出る画面 (蔵書0のホームの iPhone の形) のための指定。
 * UA を iPhone にし、showDirectoryPicker を無くす (tests/e2e/ux-h-series.spec.js の asMobile と同じ型)
 */
export async function bootApp(page, { data = 'standard', theme = 'light', ua = null } = {}) {
    const { userData, library, anchors, empty } = DATA[data]();
    await page.clock.install({ time: FIXED_TIME });
    if (ua === 'ios') {
        await page.addInitScript((value) => {
            Object.defineProperty(navigator, 'userAgent', { configurable: true, get: () => value });
            try { delete window.showDirectoryPicker; } catch (_) { /* 無ければそのまま */ }
            try { delete Object.getPrototypeOf(window).showDirectoryPicker; } catch (_) { /* 無ければそのまま */ }
        }, IOS_UA);
    }
    // test-base.js が差し替える表紙のホストは images-na だけなので、もう1つのホストもここで固定の画像にする
    await page.route('https://m.media-amazon.com/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: BLANK_PNG }));
    // GIS の外部読込を避けるためサインインボタン描画をスタブ化 (visual と同じ)
    await page.addInitScript(() => {
        window.addEventListener('DOMContentLoaded', () => {
            if (window.HubAuth) window.HubAuth.renderSignInButton = (el) => { if (el) el.dataset.stub = '1'; };
        });
    });
    await page.addInitScript(([u, l]) => {
        localStorage.setItem('virtualBookshelf_userData', u);
        localStorage.setItem('virtualBookshelf_library', l);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [userData, library]);
    await page.goto('index.html');
    await page.waitForFunction((wantBooks) => window.bookshelf && window.bookshelf.userData
        && (!wantBooks || (window.bookshelf.books || []).length > 0), !empty);
    await page.evaluate(() => { window.bookshelf.saveUserData = async () => {}; });
    if (theme === 'dark') await enableDarkTheme(page);
    await pinEnvironment(page);
    await assertAuditFont(page);
    return { data, theme, anchors };
}

// 記事の見本 (イシュー#791)。記事のある一覧 (publish-list-filled) と、その上に開く画面で使う。
// 1件の形は tests/e2e/art-list-tools-779.spec.js と同じ。日時は固定値 (FIXED_TIME より前)
const ART_BASE = Date.UTC(2026, 10, 1, 0, 0, 0);
const pad2 = (i) => String(i).padStart(2, '0');
function article(i, extra = {}) {
    return {
        id: 'a' + pad2(i), slug: 'a' + pad2(i), publicId: null, title: '記事' + pad2(i), tags: [],
        blocks: [{ id: 'b' + pad2(i), type: 'text', markdown: '本文' }],
        theme: { layout: 'book-a-shelf-a', color: 'gold-white' }, sourceShelfId: null,
        published: false, createdAt: ART_BASE + i * 60000, updatedAt: ART_BASE + 10000000 + i * 60000, lastBuiltAt: null,
        ...extra,
    };
}
// 標準: カードの状態を1つずつ (未公開・公開中・公開後に変更あり・題も文章も無い・2台で変更の組・本ブロック・タグ2個)
function standardArticles() {
    const out = [
        article(1, { title: '未公開の記事' }),
        article(2, { title: '公開中の記事', published: true, publicId: 'pub02xxxxx' }),
        article(3, { title: '公開後に変えた記事', published: true, publicId: 'pub03xxxxx' }),
        article(4, { title: '無題の記事', blocks: [] }),
        article(5, { title: '元の版', mergeNote: { role: 'original', pair: 'a06', at: ART_BASE } }),
        article(6, { title: '別の版', mergeNote: { role: 'variant', pair: 'a05', at: ART_BASE } }),
        article(7, { title: '本の記事', blocks: [{ id: 'bk07', type: 'book', asin: 'B000000001', show: { memo: true } }] }),
        article(8, { title: 'タグつきの記事', tags: ['読書', '雨の日'] }),
    ];
    out[1].lastBuiltAt = out[1].updatedAt + 1;          // 公開中 (公開の後に変えていない)
    out[2].lastBuiltAt = out[2].updatedAt - 60000;      // 公開の後に変えた (変更あり)
    return out;
}
// 多数: 60件 (art-list-tools-779.spec.js の sampleArticles と同じ作り＝5件に1件が公開中)
function manyArticles() {
    return Array.from({ length: 60 }, (_, k) => {
        const i = k + 1;
        const a = article(i, { updatedAt: ART_BASE + 10000000 + ((i * 37) % 60) * 60000 });
        if (i % 5 === 0) { a.published = true; a.publicId = 'pub' + pad2(i) + 'xxxxx'; a.lastBuiltAt = a.updatedAt + 1; }
        return a;
    });
}
// 長い名前: 標準と同じ並びで、題を全角80字・タグを全角20字×3個にする
function longArticles() {
    return standardArticles().map((a, k) => ({
        ...a,
        title: `${'とても長い題の記事の見本です'.repeat(6)}`.slice(0, 79) + String.fromCharCode(0xFF10 + (k % 10)),
        tags: [1, 2, 3].map((n) => `${'名前の長いタグの見本'.repeat(2)}`.slice(0, 19) + String.fromCharCode(0xFF10 + n)),
    }));
}
/** データ (standard / many / long) に合わせた記事の見本。それ以外のデータは標準と同じ */
export function sampleArticles(data) {
    if (data === 'many') return manyArticles();
    if (data === 'long') return longArticles();
    return standardArticles();
}

/**
 * 公開(記事)系の画面で使う: 保存先の実 I/O をメモリへ差し替え、未接続ガードを外す (visual と同じ型)。
 * articles を渡すと、その記事が保存先にある状態にする (渡さなければ記事0件)
 */
export async function mockPublishAdapter(page, { articles } = {}) {
    await page.evaluate((arts) => {
        const mem = new Map();
        if (arts) mem.set('private/publish/articles.json', { articles: arts });
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
    }, articles || null);
    await mockSyncReady(page, true);
}
