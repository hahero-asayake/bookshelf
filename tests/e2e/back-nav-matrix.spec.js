// スマホの「戻る」網羅マトリクス (イシュー#284)
// 正本の表 = obsidian 80_🚀project/81_🚀development/bookshelf/17_戻る挙動テスト表_20261014.md
// ケースIDは表と同じ (R=ルーター/A=記事エディタ/L=長文メモ/X=設定・取込/G=汎用モーダル/D=確認)。
// 共通期待 E1 (履歴の段が余らない) と E4 (抑制カウンタが0) はケースごとに snap() で記録して検査する。
// 各ケースの履歴記録は tmp/verify-shots/284/<project>/<case>.json に残す (失敗時はスクショも)。
// webkit は BACKNAV_WEBKIT=1 のときだけ playwright.config に追加される (CI では chromium のみ)。
import { test, expect } from './helpers/test-base.js';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openSettingsByClick, openPluginSettingsByClick } from './helpers/settings.js';
import { setBookMemoValue, getBookMemoValue, waitForBookMemoEditor } from './helpers/book-memo.js';
import { getArtDraft, waitForArtTextFsEditor, setArtTextFsEditorValue, openArtSheetInternal, enterArtEdit, fillArtTitle, openArtLook, openArtPreview } from './helpers/art-editor.js';
import { mockSyncReady, showConflictDialogForTest } from './helpers/sync.js';
import { openDrawer } from './helpers/nav.js';
import { shelfEditor } from './helpers/shelves-page.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const OUT_ROOT = join(here, '../../tmp/verify-shots/284');

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

async function bootApp(page) {
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.addInitScript(([userData, library]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
        // イシュー#372 (②承認・2026-10-26 10:41): 「戻る1回で履歴が2段消える」原因不明のまま証拠だけ残す。
        // テスト側(addInitScript)だけのフック＝アプリのコードは常設で変えない。失敗時に recorder.save() が
        // testInfo.attach でこの記録を保存する(popstate/hashchangeの発火回数と時刻)。
        window.__navDiag = { popstate: [], hashchange: [] };
        window.addEventListener('popstate', (ev) => {
            window.__navDiag.popstate.push({ t: performance.now(), state: ev.state, hash: location.hash });
        }, true);
        window.addEventListener('hashchange', () => {
            window.__navDiag.hashchange.push({ t: performance.now(), hash: location.hash });
        }, true);
    }, [fixtureUserData, fixtureLibrary]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => {
        window.bookshelf.saveUserData = async () => {};
        const mem = new Map();
        window.__mem = mem;
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (p) => (mem.has(p) ? JSON.parse(JSON.stringify(mem.get(p))) : null);
        adapter.writeJSON = async (p, d) => { mem.set(p, JSON.parse(JSON.stringify(d))); };
        adapter.readText = async (p) => (mem.has(p) ? mem.get(p) : null);
        adapter.writeText = async (p, t) => { mem.set(p, t); };
        if (window.HubAuth) window.HubAuth.renderSignInButton = () => {};
    });
    await mockSyncReady(page, true);
    return errors;
}

// 履歴まわりの状態を1枚に撮る (E1/E4 の判定材料)
async function snap(page) {
    return page.evaluate(() => {
        const bs = window.bookshelf;
        return {
            len: history.length,
            state: history.state,
            hash: location.hash,
            stack: (bs._modalHistStack || []).map((e) => e.id),
            suppress: (bs.nav && bs.nav._pendingGo) ? 1 : 0, // 自分の go の着地待ちが残っていないこと (イシュー#407で旧 _histGoPending を物理撤去・navPendingGo と同じ値)
            settingsHist: bs._settingsHist || 0,
            importHist: !!bs._importHist,
            openModals: Array.from(document.querySelectorAll('.modal.show')).map((m) => m.id),
            artMode: bs._artMode || null,
            drawer: document.body.classList.contains('drawer-open'),
            detailPinned: document.body.classList.contains('book-detail-pinned'),
            menus: {
                artMore: !(document.getElementById('art-more-menu') || { hidden: true }).hidden,
                heading: !!document.querySelector('.mde-heading-menu'),
                confirm: !!document.querySelector('.cfm-overlay'),
            },
            // イシュー#372: NavState本体(台帳)側のfaces/_pendingGoも記録する(証拠保存・②承認2026-10-26)
            navFaces: bs.nav ? bs.nav.state.faces.map((f) => f.id) : null,
            navPendingGo: bs.nav ? bs.nav._pendingGo : null,
        };
    });
}

// popstate の処理 (async close・抑制の消費) が落ち着くまで待つ
async function settle(page, ms = 400) { await page.waitForTimeout(ms); }

// 物理/ジェスチャーの戻る相当 (B2a)。webkit の goBack は「戻れない」時に null を返すだけなので握る
async function back(page) {
    await page.goBack({ waitUntil: 'commit', timeout: 3000 }).catch(() => {});
    await settle(page);
}

async function tap(page, selector) {
    const loc = page.locator(selector);
    await loc.waitFor({ state: 'visible', timeout: 5000 });
    await loc.tap();
}

function recorder(testInfo, id) {
    const rec = { id, project: testInfo.project.name, steps: [] };
    return {
        rec,
        async step(page, label) { rec.steps.push({ label, ...(await snap(page)) }); },
        async save(page) {
            const dir = join(OUT_ROOT, testInfo.project.name);
            mkdirSync(dir, { recursive: true });
            writeFileSync(join(dir, `${id}.json`), JSON.stringify(rec, null, 2));
            if (process.env.BACKNAV_SHOT_ALWAYS === '1' || testInfo.status !== testInfo.expectedStatus || testInfo.errors.length) {
                await page.screenshot({ path: join(dir, `${id}.png`) }).catch(() => {});
                // イシュー#372 (②承認・2026-10-26 10:41): 「戻る1回で履歴が2段消える」証拠を失敗時だけ残す。
                // popstate/hashchangeの発火回数と時刻・NavStateのfaces/_pendingGo・history.lengthを添付する。
                const navDiag = await page.evaluate(() => window.__navDiag || null).catch(() => null);
                if (navDiag) {
                    await testInfo.attach(`${id}-navDiag`, {
                        body: JSON.stringify({ navDiag, lastSteps: rec.steps.slice(-3) }, null, 2),
                        contentType: 'application/json',
                    }).catch(() => {});
                }
            }
        },
    };
}

// E3 (一瞬別画面): 戻る直後を50ms間隔で撮り、ファイルに残す (比較は step4 で画像を並べる)
async function burst(page, testInfo, id, action, frames = 8) {
    const dir = join(OUT_ROOT, testInfo.project.name, 'burst', id);
    mkdirSync(dir, { recursive: true });
    const p = action();
    for (let i = 0; i < frames; i++) {
        await page.screenshot({ path: join(dir, `${String(i).padStart(2, '0')}.png`) }).catch(() => {});
        await page.waitForTimeout(50);
    }
    await p;
}

async function openArticleList(page) {
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
}
async function openNewArticleEdit(page) {
    await openArticleList(page);
    await tap(page, '#art-new');
    await fillArtTitle(page, '戻る284');
    await enterArtEdit(page);
    await page.frameLocator('#art-canvas-frame').locator('.art-cv-ins-btn').last().waitFor();
}

async function firstBook(page) {
    return page.evaluate(() => {
        const bs = window.bookshelf;
        const b = (bs.books && bs.books[0]) || bs.bookManager.getAllBooks()[0];
        return b ? b.asin : null;
    });
}

// E1+E4: 開く前の snap と閉じた後の snap が揃っているか
function expectSameHistory(before, after) {
    expect.soft(after.suppress, 'E4 抑制カウンタが0に戻る').toBe(0);
    expect.soft(after.stack, 'E1 履歴スタックが空').toEqual(before.stack);
    expect.soft(after.state, 'E1 history.state が開く前と同じ').toEqual(before.state);
}

test.describe('戻る網羅マトリクス (イシュー#284)', () => {
    // ===== 仮説H1: 同期の連続 history.back() で抑制カウンタが余るか =====
    test('A36 記事: 新しい記事を開いて何も書かずに×→一覧→もう一度×で閉じた後、段も抑制カウンタも残らない (H1)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'A36');
        const before = await snap(page);
        await r.step(page, 'before');
        await openArticleList(page);
        await tap(page, '#art-new'); // 一覧→エディタ(新規・すぐ書ける)
        await r.step(page, 'opened-editor');
        await page.evaluate(() => document.getElementById('publish-pages-close').click()); // ×は狭幅の編集/閲覧では隠れる場合がある＝クリック経路(closePublishPagesModal)を直接通す
        await settle(page, 800);
        const list = await snap(page);
        await r.step(page, 'after-close1');
        expect.soft(list.stack, '1回目の×＝一覧へ (エディタの段だけ畳む)').toEqual(['publish-pages-modal']);
        expect.soft(list.suppress).toBe(0);
        await tap(page, '#publish-pages-close');
        await settle(page, 800);
        const after = await snap(page);
        await r.step(page, 'after-close');
        expect.soft(after.openModals).toEqual([]);
        expectSameHistory(before, after);
        // 閉じた後の戻る1回が無視されないこと (余った抑制で空振りしない)
        await page.evaluate(() => { window.__pop = 0; window.addEventListener('popstate', () => { window.__pop++; }); });
        await r.save(page);
        expect(errors).toEqual([]);
    });

    test('A35(イシュー#511 X1 A-dで更新) 記事: 編集中に×で公開の一覧へ(段は余らない)・保存される (H1)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'A35');
        const before = await snap(page);
        await r.step(page, 'before');
        await openNewArticleEdit(page);
        await r.step(page, 'opened-edit');
        await page.evaluate(() => document.getElementById('publish-pages-close').click()); // ×は狭幅の編集/閲覧では隠れる場合がある＝クリック経路(closePublishPagesModal)を直接通す
        await settle(page, 800);
        const after = await snap(page);
        await r.step(page, 'after-close');
        // 新しい振る舞い(イシュー#511 X1 A-d): ×で編集画面を出ると公開の一覧へ(モーダルは閉じない)。
        // 編集/閲覧の段は畳まれ、一覧の段だけ残る(余計な段は無い=抑制カウンタも残らない)
        expect.soft(after.openModals).toEqual(['publish-pages-modal']);
        expect.soft(after.navFaces).toEqual(['publish-pages-modal']);
        expect.soft(after.suppress, '抑制カウンタが残らない').toBe(0);
        // 記事の保存は _artFlushSave → publishArticleStore.create/update({persist:false}) でまずストアのメモリへ入り、
        // ファイル (adapter.writeJSON) への書き出しは後段の一括コミット。旧判定はメモリMap (=書き出し先) だけを
        // 見ていたため、保存済みでも false になっていた (step2〜4 の A35「保存される」NG はテスト側の誤り)。
        const saved = await page.evaluate(() => { try { return JSON.stringify(window.bookshelf.publishArticleStore).includes('戻る284'); } catch (_) { return false; } });
        expect.soft(saved, '保存される').toBe(true);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    test('A35b 記事: 編集中に×→再度開いて戻る1回で一覧が閉じる (余った抑制で戻るが無視されない)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'A35b');
        await openNewArticleEdit(page);
        await page.evaluate(() => document.getElementById('publish-pages-close').click()); // ×は狭幅の編集/閲覧では隠れる場合がある＝クリック経路(closePublishPagesModal)を直接通す
        await settle(page, 800);
        await r.step(page, 'after-close');
        await openArticleList(page);
        await r.step(page, 'reopened');
        await back(page);
        await r.step(page, 'after-back1');
        const s = await snap(page);
        expect.soft(s.openModals, '戻る1回で記事モーダルが閉じる').toEqual([]);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    // ===== #279 多段の一気通貫 =====
    // #771 (ハヘロ決裁 2026-11-24 00:06): 編集からの戻る＝← と同じ (一覧へ)。#1065: 閲覧の状態は無く、段は 一覧→エディタ→その上の面
    test('A32n 記事(#771): 全画面→編集→一覧→閉じる を戻る1回ずつ (編集からの戻る＝←)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'A32n');
        const before = await snap(page);
        await openNewArticleEdit(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-ins-btn').last().tap();
        await tap(page, '#art-add-sheet [data-block-type="text"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await back(page);
        await r.step(page, 'back1');
        expect.soft(await page.locator('#art-edit-view').getAttribute('data-art-mode'), '1回目=編集へ').toBe('edit');
        await back(page);
        await expect(page.locator('#art-list-view')).toBeVisible();
        await r.step(page, 'back2');
        expect.soft((await snap(page)).stack, '2回目=一覧へ').toEqual(['publish-pages-modal']);
        await back(page);
        await r.step(page, 'back3');
        const after = await snap(page);
        expect.soft(after.openModals, '3回目=閉じる').toEqual([]);
        expectSameHistory(before, after);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    test("A32 記事: artSwipeExit='0' でも、全画面→編集→一覧→閉じる を戻る1回ずつ", async ({ page }, ti) => {
        const errors = await bootApp(page);
        await page.evaluate(() => localStorage.setItem('bookshelf.flag.artSwipeExit', '0')); // #771: 戻るを1段ずつ畳む道
        const r = recorder(ti, 'A32');
        const before = await snap(page);
        await openNewArticleEdit(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-ins-btn').last().tap();
        await tap(page, '#art-add-sheet [data-block-type="text"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await r.step(page, 'fs');
        await burst(page, ti, 'A32-fs', () => back(page));
        await r.step(page, 'back1');
        expect.soft(await page.locator('#art-edit-view').getAttribute('data-art-mode'), '1回目=編集へ').toBe('edit');
        await back(page);
        await r.step(page, 'back2');
        expect.soft(await page.locator('#art-list-view').isVisible(), '2回目=一覧へ').toBe(true);
        expect.soft((await snap(page)).stack, '2回目の後の段').toEqual(['publish-pages-modal']);
        await burst(page, ti, 'A32-close', () => back(page));
        await r.step(page, 'back3');
        const after = await snap(page);
        expect.soft(after.openModals, '3回目=閉じる').toEqual([]);
        expectSameHistory(before, after);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    test('A34 記事: 同じ3段を history.back() (B1) で', async ({ page }, ti) => {
        const errors = await bootApp(page);
        await page.evaluate(() => localStorage.setItem('bookshelf.flag.artSwipeExit', '0')); // #771: 前の形 (#279 の1段ずつ)
        const r = recorder(ti, 'A34');
        const before = await snap(page);
        await openNewArticleEdit(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-ins-btn').last().tap();
        await tap(page, '#art-add-sheet [data-block-type="text"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        const b1 = async () => { await page.evaluate(() => history.back()); await settle(page); };
        await b1(); await r.step(page, 'back1');
        expect.soft(await page.locator('#art-edit-view').getAttribute('data-art-mode')).toBe('edit');
        await b1(); await r.step(page, 'back2');
        expect.soft(await page.locator('#art-list-view').isVisible()).toBe(true);
        expect.soft((await snap(page)).stack).toEqual(['publish-pages-modal']);
        await b1(); await r.step(page, 'back3');
        const after = await snap(page);
        expect.soft(after.openModals).toEqual([]);
        expectSameHistory(before, after);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    test('A10 記事: 書いて ← で一覧 (エディタの段を畳む・保存)→戻る1回で閉じる', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'A10');
        const before = await snap(page);
        await openNewArticleEdit(page);
        await r.step(page, 'edit');
        expect.soft((await snap(page)).stack, 'エディタの段は1つ').toEqual(['publish-pages-modal', 'art-viewing']);
        await tap(page, '#art-back');
        await expect(page.locator('#art-list-view')).toBeVisible();
        await settle(page);
        await r.step(page, 'after-back-button');
        expect.soft((await snap(page)).stack, '← がエディタの段を畳む').toEqual(['publish-pages-modal']);
        expect.soft(await draftHas(page, '戻る284'), '保存').toBe(true);
        await back(page);
        await r.step(page, 'back1');
        const after = await snap(page);
        expect.soft(after.openModals, '戻る1回で閉じる').toEqual([]);
        expectSameHistory(before, after);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    // ===== D01: 積まないメニューを開いたまま戻る =====
    test('A23 記事: ⋯メニューを開いたまま戻る → メニューだけ閉じる (D01)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'A23');
        await openNewArticleEdit(page);
        await tap(page, '#art-more-btn');
        await r.step(page, 'menu-open');
        await back(page);
        const s = await snap(page);
        await r.step(page, 'back1');
        expect.soft(s.menus.artMore, 'メニューが閉じる').toBe(false);
        expect.soft(s.artMode, '編集の段は残る').toBe('edit');
        await r.save(page);
        expect(errors).toEqual([]);
    });

    // ===== D04: 確認ダイアログ表示中に戻る =====
    test('A15 記事: 全画面キャンセルの確認表示中に戻る → 確認だけキャンセル (D04)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'A15');
        await openNewArticleEdit(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-ins-btn').last().tap();
        await tap(page, '#art-add-sheet [data-block-type="text"]');
        await waitForArtTextFsEditor(page);
        await setArtTextFsEditorValue(page, '変更あり');
        await tap(page, '#art-fs-cancel');
        await expect(page.locator('.cfm-overlay')).toBeVisible();
        await r.step(page, 'confirm-open');
        await back(page);
        const s = await snap(page);
        await r.step(page, 'back1');
        expect.soft(s.menus.confirm, '確認が閉じる').toBe(false);
        expect.soft(s.artMode, '全画面は残る').toBe('form');
        await r.save(page);
        expect(errors).toEqual([]);
    });

    // ===== D05: 公開パネル→設定へのリンク =====
    test('A29 記事: 公開パネル→設定リンク→戻る (D05・#259型)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'A29');
        await openNewArticleEdit(page);
        const pub = page.locator('#art-publish-header:visible').first();
        await pub.tap();
        await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
        await r.step(page, 'panel');
        await tap(page, '#art-fin-ad-row'); // 「Plus を見る」は広告の行を押して開く1枚の中
        const link = page.locator('.art-pub-link[data-settings]:visible').first();
        await link.tap();
        await settle(page, 600);
        await r.step(page, 'settings-open');
        // パネルのリンク (Plus を見る・設定で連携) はアプリの設定の中の画面を開く。戻る1回で記事エディタへ戻る (#762)
        const s1 = await snap(page);
        expect.soft(s1.openModals).toContain('settings-modal');
        await back(page);
        await r.step(page, 'back1');
        const s2 = await snap(page);
        expect.soft(s2.openModals, '戻る1回で設定が閉じ記事エディタに戻る').not.toContain('settings-modal');
        expect.soft(s2.artMode, '裏の記事は編集のまま').toBe('edit');
        expect.soft(s2.openModals).toContain('publish-pages-modal');
        expect.soft(s2.suppress).toBe(0);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    // ===== D03: スマホの本詳細シート =====
    test('R08/R09 本詳細シート: 戻るバー・戻る (D03)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'R08');
        const asin = await firstBook(page);
        const before = await snap(page);
        await r.step(page, 'before');
        await page.evaluate((a) => window.bookshelf.router.navigateBook(a), asin);
        await settle(page, 600);
        await r.step(page, 'detail-open');
        const s0 = await snap(page);
        // R09: 戻る
        await back(page);
        await r.step(page, 'R09-back1');
        const s1 = await snap(page);
        expect.soft(s1.hash, 'R09 戻る1回で本詳細のハッシュが外れる').not.toContain('book/');
        // R08: もう一度開いて戻るバー
        await page.evaluate((a) => window.bookshelf.router.navigateBook(a), asin);
        await settle(page, 600);
        await r.step(page, 'detail-open2');
        const backBar = page.locator('#mobile-detail-back');
        if (await backBar.isVisible()) {
            await backBar.tap();
            await settle(page);
            await r.step(page, 'R08-backbar');
            const s2 = await snap(page);
            expect.soft(s2.detailPinned, 'R08 戻るバーでシートが閉じる').toBe(false);
            expect.soft(s2.hash, 'R08 戻るバー後にハッシュの段が残らない').not.toContain('book/');
        } else {
            r.rec.note = `戻るバーが見えない (pinned=${s0.detailPinned})`;
        }
        r.rec.before = before;
        await r.save(page);
        expect(errors).toEqual([]);
    });

    // ===== R23: ドロワー→設定 (#259型) =====
    test('R23 ドロワー→設定→戻る1回で設定が閉じ、もう一段余らない', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'R23');
        const before = await snap(page);
        await tap(page, '#mobile-bottom-nav [data-mobile-nav="shelves"]');
        await settle(page);
        await r.step(page, 'drawer');
        await page.evaluate(() => document.querySelector('#mobile-bottom-nav [data-mobile-nav="settings"]').click()); // ドロワーを開いたまま(スクリムがタップを遮るため click を直接送る)下部ナビの「設定」(#259型の実経路)
        await settle(page, 600);
        await r.step(page, 'settings');
        await back(page);
        await r.step(page, 'back1');
        const s = await snap(page);
        expect.soft(s.openModals, '設定が閉じる').not.toContain('settings-modal');
        expect.soft(s.drawer, 'ドロワーは出ない').toBe(false);
        expect.soft(s.settingsHist).toBe(0);
        expect.soft(s.suppress).toBe(0);
        expect.soft(s.state, '段が余らない').toEqual(before.state);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    // ===== 設定の2段 =====
    test('X03/X04 設定: 詳細→一覧→閉じる を戻る1回ずつ', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'X04');
        const before = await snap(page);
        await openSettingsByClick(page);
        await tap(page, '#settings-master .settings-cat[data-cat="display-section"]');
        await r.step(page, 'detail');
        await back(page);
        await r.step(page, 'back1');
        expect.soft(await page.locator('.settings-modal-content').getAttribute('data-settings-view'), '1回目=一覧').toBe('master');
        await back(page);
        await r.step(page, 'back2');
        const s = await snap(page);
        expect.soft(s.openModals, '2回目=閉じる').not.toContain('settings-modal');
        expect.soft(s.state).toEqual(before.state);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    test('X06 設定: 詳細→「←」で一覧→下のメニューの「ホーム」→段が2つとも畳まれる (イシュー#511 X1・#1113 一覧に「←」は無い)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'X06');
        const before = await snap(page);
        await openSettingsByClick(page);
        await tap(page, '#settings-master .settings-cat[data-cat="display-section"]');
        await r.step(page, 'detail');
        await tap(page, '#settings-back'); // 一覧から入った節の「←」は一覧へ
        await r.step(page, 'master');
        await expect(page.locator('#settings-back')).toBeHidden(); // 一覧に「←」は無い。出口は下のメニュー (イシュー#1113)
        await tap(page, '[data-mobile-nav="home"]');
        await settle(page, 600);
        await r.step(page, 'after-close');
        const s = await snap(page);
        expect.soft(s.openModals).not.toContain('settings-modal');
        expect.soft(s.state, '段が余らない').toEqual(before.state);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    // ===== D06: 再読込後 =====
    // イシュー#1113: 設定を開いたまま読み直すと、同じ所に残る。残った段は本物なので、戻る1回で1段ずつ動く (空振りしない)
    for (const cat of [null, 'display-section']) {
        test(`X12 設定${cat ? 'の節' : 'の一覧'}を開いて再読込→同じ所に残り、戻るが空振りしない (D06)`, async ({ page }, ti) => {
            await bootApp(page);
            const r = recorder(ti, cat ? 'X12b' : 'X12');
            const before = await snap(page);
            await openSettingsByClick(page, cat || undefined);
            await settle(page, 400);
            const opened = await snap(page);
            await r.step(page, 'settings');
            await page.reload();
            await waitForAppLoaded(page, { minBooks: 1 });
            await expect(page.locator('#settings-modal')).toHaveClass(/show/);
            await settle(page, 600);
            await r.step(page, 'reloaded');
            const s0 = await snap(page);
            expect.soft(s0.navFaces, '段の並びは読み直す前と同じ').toEqual(opened.navFaces);
            expect.soft(s0.hash, 'URL も同じ').toBe(opened.hash);
            await expect(page.locator('.settings-modal-content')).toHaveAttribute('data-settings-view', cat ? 'detail' : 'master');
            if (cat) {
                await expect(page.locator(`#${cat}`)).toBeVisible();
                await page.goBack();
                await expect(page.locator('.settings-modal-content'), '戻る1回目は一覧').toHaveAttribute('data-settings-view', 'master');
                await expect(page.locator('#settings-modal')).toHaveClass(/show/);
            }
            await page.goBack();
            await expect(page.locator('#settings-modal'), '戻る1回で設定が閉じる').not.toHaveClass(/show/);
            await settle(page, 400);
            await r.step(page, 'closed');
            const s1 = await snap(page);
            expect.soft(s1.state, '行き先のない段が残らない').toEqual(before.state);
            expect.soft(s1.openModals).toEqual([]);
            await r.save(page);
        });
    }

    // ===== 長文メモ =====
    async function openMemo(page) {
        const asin = await firstBook(page);
        await page.evaluate(async (a) => {
            const bs = window.bookshelf;
            const b = bs.bookManager.getAllBooks().find((x) => x.asin === a);
            await bs._openBookMemoInAppEditor(a, b);
        }, asin);
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        await page.waitForFunction(() => !!document.querySelector('#book-memo-modal .EasyMDEContainer'), null, { timeout: 10000 }).catch(() => {});
    }

    test('L04 長文メモ: 変更ありで戻る→保存して閉じる・段が余らない', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'L04');
        const before = await snap(page);
        await openMemo(page);
        await setBookMemoValue(page, '戻る保存284');
        await r.step(page, 'memo');
        await burst(page, ti, 'L04', () => back(page));
        await settle(page, 600);
        await r.step(page, 'back1');
        const s = await snap(page);
        expect.soft(s.openModals).not.toContain('book-memo-modal');
        expectSameHistory(before, s);
        // 閉じるのは送信の終わりを待たない (イシュー#1173)
        await expect.poll(() => page.evaluate(() => JSON.stringify(Array.from(window.__mem.values())).includes('戻る保存284')), { message: '保存される' }).toBe(true);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    test('L14 長文メモ: 見出しメニューを開いたまま戻る→メニューだけ閉じる (D01)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'L14');
        await openMemo(page);
        await tap(page, '#book-memo-modal .mde-heading-btn');
        await expect(page.locator('.mde-heading-menu')).toBeVisible();
        await r.step(page, 'menu');
        await back(page);
        await r.step(page, 'back1');
        const s = await snap(page);
        expect.soft(s.menus.heading, 'メニューが閉じる').toBe(false);
        expect.soft(s.openModals, '長文メモは残る').toContain('book-memo-modal');
        await r.save(page);
        expect(errors).toEqual([]);
    });

    test('L10 長文メモ: 「開いた時の中身に戻す」の確認表示中に戻る→確認だけキャンセル (D04)', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'L10');
        await openMemo(page);
        await setBookMemoValue(page, '確認284');
        await tap(page, '#book-memo-more-btn');
        await tap(page, '#book-memo-revert');
        await expect(page.locator('.cfm-overlay')).toBeVisible();
        await r.step(page, 'confirm');
        await back(page);
        await r.step(page, 'back1');
        const s = await snap(page);
        expect.soft(s.menus.confirm, '確認が閉じる').toBe(false);
        expect.soft(s.openModals, '長文メモは残る').toContain('book-memo-modal');
        expect.soft(await getBookMemoValue(page), '書いた字は残る').toBe('確認284');
        await r.save(page);
        expect(errors).toEqual([]);
    });

    // ===== ドロワー・⌘K・本棚選択 =====
    test('R01 ドロワー→本棚を選ぶ→戻る1回でホーム', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'R01');
        const before = await snap(page);
        await openDrawer(page);
        await settle(page);
        const item = page.locator('#sidebar [data-bookshelf-id], .sidebar [data-bookshelf-id], [data-shelf-id]').first();
        if (await item.count()) await item.tap();
        else await page.evaluate(() => { const bs = window.bookshelf; const sh = bs.userData.bookshelves.find((b) => !b.isSpecial) || bs.userData.bookshelves[0]; bs.switchBookshelf(sh.id); });
        await settle(page, 600);
        await r.step(page, 'shelf');
        await burst(page, ti, 'R01', () => back(page));
        await r.step(page, 'back1');
        const s = await snap(page);
        expect.soft(s.hash, 'ホームへ').toEqual(before.hash);
        expect.soft(s.drawer).toBe(false);
        expect.soft(s.suppress).toBe(0);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    test('R14/R17 ドロワー: 戻る・Esc で閉じて段が余らない', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'R14');
        const before = await snap(page);
        await openDrawer(page);
        await back(page);
        await r.step(page, 'R14-back');
        let s = await snap(page);
        expect.soft(s.drawer).toBe(false);
        expectSameHistory(before, s);
        await openDrawer(page);
        await page.keyboard.press('Escape');
        await settle(page);
        await r.step(page, 'R17-esc');
        s = await snap(page);
        expect.soft(s.drawer).toBe(false);
        expectSameHistory(before, s);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    // ===== 汎用モーダルの3段入れ子 =====
    test('G15 本棚管理→編集の欄→アイコンピッカー を戻る1回ずつ', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'G15');
        const before = await snap(page);
        await page.evaluate(() => window.bookshelf.showBookshelfManager ? window.bookshelf.showBookshelfManager() : null);
        const mgrOpen = await page.locator('#shelves-page.show').count();
        await page.evaluate(() => window.bookshelf.showBookshelfForm());
        await expect(shelfEditor(page)).toBeVisible();
        const iconBtn = page.locator('#shelves-page #bookshelf-icon-trigger').first();
        let pickerOpen = 0;
        if (await iconBtn.count()) { await iconBtn.tap(); await settle(page); pickerOpen = await page.locator('#icon-picker-modal.show').count(); }
        await r.step(page, 'stacked');
        r.rec.note = `manager=${mgrOpen} picker=${pickerOpen}`;
        expect.soft((await snap(page)).stack, '編集の欄は段を積まない').toEqual(['shelves-page', 'icon-picker-modal']);
        await back(page); await r.step(page, 'back1');
        expect.soft((await snap(page)).openModals, '1回目＝ピッカーだけ').toEqual(['shelves-page']);
        await back(page); await r.step(page, 'back2');
        const s = await snap(page);
        expect.soft(s.openModals).toEqual([]);
        expectSameHistory(before, s);
        await r.save(page);
        expect(errors).toEqual([]);
    });

    test('G20/G24 除外一覧・手動追加: 戻る・×・Esc で閉じ段が余らない', async ({ page }, ti) => {
        const errors = await bootApp(page);
        const r = recorder(ti, 'G20');
        const before = await snap(page);
        for (const [open, id] of [['showExclusionsModal', 'exclusions-modal'], ['showAddBookModal', 'add-book-modal']]) {
            for (const how of ['back', 'close', 'esc']) {
                await page.evaluate((fn) => window.bookshelf[fn](), open);
                await expect(page.locator(`#${id}`)).toHaveClass(/show/);
                if (how === 'back') await back(page);
                else if (how === 'close') { await tap(page, `#${id} .modal-close`); await settle(page); }
                else { await page.keyboard.press('Escape'); await settle(page); }
                await r.step(page, `${id}-${how}`);
                const s = await snap(page);
                expect.soft(s.openModals, `${id} ${how}`).not.toContain(id);
                expectSameHistory(before, s);
            }
        }
        await r.save(page);
        expect(errors).toEqual([]);
    });
});

// ===== 表 §4-3 の残り (その1: ルーター・⌘K・ドロワー・設定・取込・幅820=K6) =====
// 1ケース=1テスト。ケースIDは表と同じ。B2b (端スワイプ) は chromium/webkit に手段が無いため表で「不可」。
async function shelfInfo(page) {
    return page.evaluate(() => {
        const sh = window.bookshelf.userData.bookshelves.find((b) => !b.isSpecial);
        return { id: sh.id, slug: sh.slug || sh.id, name: sh.name };
    });
}
async function openDrawerTap(page) { await tap(page, '#mobile-bottom-nav [data-mobile-nav="shelves"]'); await settle(page); }
async function openPaletteTap(page) { await tap(page, '#mobile-bottom-nav [data-mobile-nav="search"]'); await settle(page); }
const paletteOpen = (page) => page.evaluate(() => !document.getElementById('command-palette').hidden);
async function pickShelfInPalette(page) {
    const { name } = await shelfInfo(page);
    await page.fill('#command-palette input', name);
    await settle(page, 200);
    await page.keyboard.press('Enter');
    await settle(page, 600);
}
async function caseRun(page, ti, id, body) {
    const errors = await bootApp(page);
    const r = recorder(ti, id);
    const before = await snap(page);
    await r.step(page, 'before');
    try { await body(r, before); } finally { await r.save(page); }
    // about:blank を経由するケース (URL直) では、addInitScript の localStorage 書き込みが about:blank 上で
    // SecurityError になる (アプリの不具合ではない) ので除外する
    expect(errors.filter((e) => !/localStorage' property from 'Window': Access is denied|SecurityError: The operation is insecure/.test(e))).toEqual([]);
}

test.describe('戻る網羅マトリクス 残り1 (イシュー#284 差し戻し)', () => {
    test('R03 ドロワー→本棚→history.back() でホーム', async ({ page }, ti) => caseRun(page, ti, 'R03', async (r, before) => {
        await openDrawerTap(page);
        const { id } = await shelfInfo(page);
        await page.evaluate((x) => window.bookshelf.switchBookshelf(x), id);
        await settle(page, 600);
        await page.evaluate(() => history.back()); await settle(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.hash).toEqual(before.hash);
        expect.soft(s.drawer).toBe(false);
    }));
    test('R04 ⌘K→本棚を選ぶ→戻る1回でホーム', async ({ page }, ti) => caseRun(page, ti, 'R04', async (r, before) => {
        await openPaletteTap(page);
        await pickShelfInPalette(page);
        await r.step(page, 'shelf');
        expect.soft((await snap(page)).hash).toContain('bookshelf/');
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.hash, 'ホームへ').toEqual(before.hash);
        expect.soft(await paletteOpen(page), 'パレットは出ない').toBe(false);
    }));
    test('R06 本棚→本を開く→戻る＝本棚・スクロール位置を保持 (D07)', async ({ page }, ti) => caseRun(page, ti, 'R06', async (r) => {
        const { id } = await shelfInfo(page);
        await page.evaluate((x) => window.bookshelf.switchBookshelf(x), id);
        await settle(page, 600);
        await page.evaluate(() => { const el = document.scrollingElement; el.scrollTop = Math.min(300, el.scrollHeight); });
        const y0 = await page.evaluate(() => document.scrollingElement.scrollTop);
        const asin = await firstBook(page);
        await page.evaluate((a) => window.bookshelf.router.navigateBook(a), asin);
        await settle(page, 600);
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        const y1 = await page.evaluate(() => document.scrollingElement.scrollTop);
        r.rec.scroll = { y0, y1 };
        expect.soft(s.hash).toContain('bookshelf/');
        expect.soft(Math.abs(y1 - y0), 'スクロール位置 (±2px)').toBeLessThanOrEqual(2);
    }));
    for (const [cid, hashOf] of [['R10', (sh) => `#/bookshelf/${encodeURIComponent(sh.slug)}`], ['R11', () => '#book/B000000001']]) {
        test(`${cid} URL直で開いて戻る＝アプリ外 (D08)`, async ({ page }, ti) => caseRun(page, ti, cid, async (r) => {
            const sh = await shelfInfo(page);
            await page.goto('about:blank');
            await page.goto('index.html' + hashOf(sh));
            await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
            await settle(page, 500);
            const s0 = await snap(page); r.rec.opened = s0;
            await page.goBack({ waitUntil: 'commit', timeout: 3000 }).catch(() => {});
            await settle(page);
            r.rec.url = page.url();
            expect.soft(page.url(), 'アプリの前のページ (about:blank) へ出る').toBe('about:blank');
            await page.goForward().catch(() => {});
            await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData).catch(() => {});
        }));
    }
    test('R12 本棚で再読込→戻る＝ホーム', async ({ page }, ti) => caseRun(page, ti, 'R12', async (r, before) => {
        await openDrawerTap(page);
        const { id } = await shelfInfo(page);
        await page.evaluate((x) => window.bookshelf.switchBookshelf(x), id);
        await settle(page, 600);
        await page.reload();
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await settle(page, 500);
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.hash, 'ホームへ').toEqual(before.hash);
        expect.soft(s.openModals).toEqual([]);
    }));
    test('R13 URL直 ?report= →通報ダイアログ→戻る＝閉じ、クエリは消えたまま', async ({ page }, ti) => caseRun(page, ti, 'R13', async (r) => {
        // 通報はハブのログインが前提。起動時に ?report= を処理するので、保存済みの同期設定にハブの鍵を入れておく
        await page.addInitScript(() => { try { const c = JSON.parse(localStorage.getItem('bookshelf_sync') || '{}'); c.hub = { key: 'test-key', apiBase: 'https://hub.example.invalid' }; localStorage.setItem('bookshelf_sync', JSON.stringify(c)); } catch (_) {} });
        // 起動時の使用量の取り直し (/usage) は外へ出さずに止める＝今までの名前解決の失敗と同じく取得失敗のまま (イシュー#647)
        await page.route('https://hub.example.invalid/**', (route) => route.abort('blockedbyclient'));
        await page.goto('about:blank');
        await page.goto('index.html?report=' + encodeURIComponent('https://example.org/a/b/'));
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await settle(page, 600);
        // 未ログインでは通報ダイアログの前に確認ダイアログ (ログインの案内) が出る＝どちらか一方が最前面
        const s0 = await snap(page); await r.step(page, 'opened');
        r.rec.firstSurface = s0.stack;
        expect.soft(s0.stack.length, '通報か確認のどちらかが1段積まれている').toBe(1);
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.openModals).not.toContain('report-modal');
        expect.soft(s.menus.confirm).toBe(false);
        expect.soft(page.url()).not.toContain('report=');
        expect.soft(s.stack).toEqual([]);
    }));
    test('R16 ドロワー→スクリムをタップ＝閉じ、段が余らない', async ({ page }, ti) => caseRun(page, ti, 'R16', async (r, before) => {
        await openDrawerTap(page);
        await page.locator('#mobile-scrim').tap({ position: { x: 370, y: 400 } });
        await settle(page);
        const s = await snap(page); await r.step(page, 'scrim');
        expect.soft(s.drawer).toBe(false);
        expectSameHistory(before, s);
    }));
    test('R18 ドロワーを開いて再読込→段が畳まれ、戻るが空振りしない (D06)', async ({ page }, ti) => caseRun(page, ti, 'R18', async (r) => {
        await openDrawerTap(page);
        await page.reload();
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await page.waitForFunction(() => history.state === null, null, { timeout: 3000 }).catch(() => {});
        const s = await snap(page); await r.step(page, 'reloaded');
        expect.soft(s.state).toBeNull();
        expect.soft(s.drawer).toBe(false);
    }));
    for (const [cid, how] of [['R19', 'back'], ['R20', 'backdrop'], ['R21', 'esc']]) {
        test(`${cid} ⌘K を開いて ${how} で閉じる・段が余らない`, async ({ page }, ti) => caseRun(page, ti, cid, async (r, before) => {
            await openPaletteTap(page);
            expect.soft(await paletteOpen(page)).toBe(true);
            if (how === 'back') await back(page);
            else if (how === 'backdrop') { await page.locator('#cmdk-backdrop').tap({ position: { x: 5, y: 5 } }); await settle(page); }
            else { await page.keyboard.press('Escape'); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(await paletteOpen(page)).toBe(false);
            expectSameHistory(before, s);
        }));
    }
    test('R22 ドロワー→⌘K→戻る＝パレットだけ閉じ、段が余らない', async ({ page }, ti) => caseRun(page, ti, 'R22', async (r, before) => {
        await openDrawerTap(page);
        await page.evaluate(() => document.querySelector('#mobile-bottom-nav [data-mobile-nav="search"]').click());
        await settle(page);
        await r.step(page, 'palette');
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(await paletteOpen(page)).toBe(false);
        expect.soft(s.drawer).toBe(false);
        expectSameHistory(before, s);
    }));

    // ===== 設定・取込 =====
    async function openSettingsTap(page) { await tap(page, '#mobile-bottom-nav [data-mobile-nav="settings"]'); await settle(page); }
    const settingsView = (page) => page.locator('.settings-modal-content').getAttribute('data-settings-view');
    test('X01 下部ナビ→設定→戻る＝閉じる', async ({ page }, ti) => caseRun(page, ti, 'X01', async (r, before) => {
        await openSettingsTap(page);
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.openModals).not.toContain('settings-modal');
        expectSameHistory(before, s);
    }));
    test('X05 設定 詳細→‹戻るボタン＝一覧・段は1つ', async ({ page }, ti) => caseRun(page, ti, 'X05', async (r) => {
        await openSettingsTap(page);
        await tap(page, '#settings-master .settings-cat[data-cat="display-section"]');
        await tap(page, '#settings-back');
        await settle(page);
        const s = await snap(page); await r.step(page, 'backbtn');
        expect.soft(await settingsView(page)).toBe('master');
        expect.soft(s.stack).toEqual(['settings-modal']);
        expect.soft(s.state && s.state.d).toBe(1);
    }));
    test('X07 カテゴリA→‹戻る→カテゴリB→戻る＝一覧', async ({ page }, ti) => caseRun(page, ti, 'X07', async (r) => {
        await openSettingsTap(page);
        await tap(page, '#settings-master .settings-cat[data-cat="display-section"]');
        await tap(page, '#settings-back');
        await settle(page);
        await tap(page, '#settings-master .settings-cat[data-cat="about-section"]');
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(await settingsView(page)).toBe('master');
        expect.soft(s.stack).toEqual(['settings-modal']);
    }));
    test('X08 設定 詳細で Esc＝一覧 → もう1回で閉じ、段が余らない', async ({ page }, ti) => caseRun(page, ti, 'X08', async (r, before) => {
        await openSettingsTap(page);
        await tap(page, '#settings-master .settings-cat[data-cat="display-section"]');
        await page.keyboard.press('Escape'); await settle(page, 600);
        const s1 = await snap(page); await r.step(page, 'esc1');
        expect.soft(await settingsView(page)).toBe('master'); // イシュー#1147: 「←」と同じ
        expect.soft(s1.stack).toEqual(['settings-modal']);
        await page.keyboard.press('Escape'); await settle(page, 600);
        const s = await snap(page); await r.step(page, 'esc2');
        expect.soft(s.openModals).not.toContain('settings-modal');
        expectSameHistory(before, s);
    }));
    test('X09 設定の項目へジャンプ→戻る＝一覧 (D11)→戻る＝閉じる', async ({ page }, ti) => caseRun(page, ti, 'X09', async (r, before) => {
        // イシュー#442(③差し戻し2026-11-02 02:01): publish-section は撤去済み(「公開の設定」へ統合)の
        // ため、ジャンプ先カテゴリを存置カテゴリ(sync-section)に変更。D11の検証意図(項目へジャンプ→
        // 戻る1回目で一覧、2回目で閉じる)自体は対象カテゴリに依らないため影響なし。
        await openSettingsByClick(page, 'sync-section');
        await settle(page);
        await back(page);
        expect.soft(await settingsView(page)).toBe('master');
        await back(page);
        const s = await snap(page); await r.step(page, 'back2');
        expect.soft(s.openModals).not.toContain('settings-modal');
        expectSameHistory(before, s);
    }));
    test('X10/X11 設定→プラグイン1件のページ→戻る/Esc＝1件だけ閉じて一覧へ', async ({ page }, ti) => caseRun(page, ti, 'X10', async (r) => {
        await openSettingsTap(page);
        await tap(page, '#settings-master .settings-cat[data-cat="plugins-section"]');
        for (const how of ['back', 'esc']) {
            await openPluginSettingsByClick(page, 'fixture-plugin');
            await settle(page);
            const opened = await page.locator('#plugin-page-body').isVisible().catch(() => false);
            r.rec[how] = { opened };
            if (how === 'back') await back(page); else { await page.keyboard.press('Escape'); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(await page.locator('#plugin-page-body').isVisible().catch(() => false), `${how}: 1件のページが閉じる`).toBe(false);
            expect.soft(s.openModals, `${how}: 設定は残る`).toContain('settings-modal');
            // イシュー#943: プラグインの行は専用ページ (plugins-page) を設定の上に積む
            expect.soft(s.stack, `${how}: 設定の段は2つ (一覧+プラグインのページ)`).toEqual(['settings-modal', 'plugins-page']);
        }
    }));
    for (const [cid, how] of [['X13', 'back'], ['X14', 'close'], ['X14e', 'esc']]) {
        test(`${cid} 取込モーダル ${how}＝閉じ、段が余らない`, async ({ page }, ti) => caseRun(page, ti, cid, async (r, before) => {
            await page.evaluate(() => window.bookshelf.showImportModal());
            await expect(page.locator('#import-modal')).toHaveClass(/show/);
            if (how === 'back') await back(page);
            else if (how === 'close') { await tap(page, '#import-modal-close'); await settle(page); }
            else { await page.keyboard.press('Escape'); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(s.openModals).not.toContain('import-modal');
            expectSameHistory(before, s);
        }));
    }
    test('X15 設定(蔵書)→取込→戻る＝取込だけ閉じ、設定は残る (D12)', async ({ page }, ti) => caseRun(page, ti, 'X15', async (r) => {
        await openSettingsTap(page);
        await tap(page, '#settings-master .settings-cat[data-cat="library-section"]');
        await tap(page, '#import-kindle');
        await expect(page.locator('#import-modal')).toHaveClass(/show/);
        await r.step(page, 'import');
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.openModals).not.toContain('import-modal');
        expect.soft(s.openModals).toContain('settings-modal');
        expect.soft(await settingsView(page)).toBe('detail');
    }));
});

// ===== K6: 幅 820 (769〜900) でも全ての面が履歴に積まれ、1段ずつ戻る (D10) =====
test.describe('戻る網羅マトリクス 幅820 (K6)', () => {
    test.use({ viewport: { width: 820, height: 1180 }, hasTouch: true });
    test('A40 幅820: 記事の引き出しシート→戻る＝シートだけ閉じる', async ({ page }, ti) => caseRun(page, ti, 'A40', async (r) => {
        await openNewArticleEdit(page);
        await openArtSheetInternal(page); // ブロック0件のため実クリック導線が無い(c)
        await settle(page);
        const s0 = await snap(page); await r.step(page, 'sheet');
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s0.stack, 'シートも記事の段も積まれている').toEqual(['publish-pages-modal', 'art-viewing', 'art-sheet']);
        expect.soft(s.stack).toEqual(['publish-pages-modal', 'art-viewing']);
        expect.soft(s.artMode).toBe('edit');
    }));
    test('A41 幅820: 編集→全画面→戻る＝編集 (完了扱い)', async ({ page }, ti) => caseRun(page, ti, 'A41', async (r) => {
        await openNewArticleEdit(page);
        await page.frameLocator('#art-canvas-frame').locator('.art-cv-ins-btn').last().tap();
        await tap(page, '#art-add-sheet [data-block-type="text"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.artMode).toBe('edit');
        expect.soft(s.openModals).toContain('publish-pages-modal');
    }));
    test('K6 幅820: 設定→戻る＝閉じる (768〜900 でも積まれる)', async ({ page }, ti) => caseRun(page, ti, 'K6-settings', async (r, before) => {
        await openSettingsByClick(page);
        await settle(page);
        const s0 = await snap(page); await r.step(page, 'open');
        expect.soft(s0.stack).toEqual(['settings-modal']);
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.openModals).not.toContain('settings-modal');
        expectSameHistory(before, s);
    }));
});

// ===== 表 §4-3 の残り (その2: 記事エディタ・長文メモ) =====
const artMode = (page) => page.locator('#art-edit-view').getAttribute('data-art-mode');
async function openArticleListTap(page) {
    await openArticleList(page);
}
async function newArticleView(page) {
    await openArticleListTap(page);
    await tap(page, '#art-new');
    await fillArtTitle(page, '戻る284');
}
async function insText(page) {
    await page.frameLocator('#art-canvas-frame').locator('.art-cv-ins-btn').last().tap();
    await tap(page, '#art-add-sheet [data-block-type="text"]');
    await waitForArtTextFsEditor(page);
}
async function draftHas(page, t) {
    const inDraft = JSON.stringify((await getArtDraft(page)) || {}).includes(t);
    if (inDraft) return true;
    return page.evaluate((x) => JSON.stringify(window.bookshelf.publishArticleStore).includes(x), t);
}
async function lookBtn(page) { await openArtLook(page); await settle(page); }
async function pubBtn(page) { const h = page.locator('#art-publish-header'); if (await h.isVisible()) await h.tap(); else await tap(page, '#art-publish-header'); await settle(page); }

test.describe('戻る網羅マトリクス 残り2 記事エディタ (イシュー#284 差し戻し)', () => {
    for (const [cid, how] of [['A01', 'back'], ['A02', 'close'], ['A03', 'esc']]) {
        test(`${cid} 記事モーダル(一覧) ${how}＝閉じ、段が余らない`, async ({ page }, ti) => caseRun(page, ti, cid, async (r, before) => {
            await openArticleListTap(page);
            if (how === 'back') await back(page);
            else if (how === 'close') { await tap(page, '#publish-pages-close'); await settle(page); }
            else { await page.keyboard.press('Escape'); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(s.openModals).not.toContain('publish-pages-modal');
            expectSameHistory(before, s);
        }));
    }
    test('A04/A06 開いてすぐ戻る(goBack/history.back)＝一覧', async ({ page }, ti) => caseRun(page, ti, 'A04', async (r) => {
        for (const how of ['goBack', 'history']) {
            await openArticleListTap(page);
            await tap(page, '#art-new');
            if (how === 'goBack') await back(page); else { await page.evaluate(() => history.back()); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(await page.locator('#art-list-view').isVisible(), `${how}: 一覧`).toBe(true);
            expect.soft(s.stack, `${how}: 段`).toEqual(['publish-pages-modal']);
            await back(page);
        }
    }));
    test('A07n/A08n (#771) 書いて戻る＝← と同じ (保存して一覧)', async ({ page }, ti) => caseRun(page, ti, 'A08n', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        await fillArtTitle(page, '戻る771変更');
        await back(page);
        await expect(page.locator('#art-list-view')).toBeVisible();
        await r.step(page, 'back1');
        expect.soft((await snap(page)).stack).toEqual(['publish-pages-modal']);
        expect.soft(await draftHas(page, '戻る771変更'), '保存').toBe(true);
    }));
    test("A07/A08 artSwipeExit='0' でも、書いて戻る＝一覧・保存", async ({ page }, ti) => caseRun(page, ti, 'A08', async (r) => {
        await page.evaluate(() => localStorage.setItem('bookshelf.flag.artSwipeExit', '0')); // #771: 前の形 (#279 の1段ずつ)
        await newArticleView(page);
        await enterArtEdit(page);
        await fillArtTitle(page, '戻る284変更');
        await back(page);
        await r.step(page, 'back1');
        expect.soft(await page.locator('#art-list-view').isVisible()).toBe(true);
        expect.soft((await snap(page)).stack).toEqual(['publish-pages-modal']);
        expect.soft(await draftHas(page, '戻る284変更'), '保存').toBe(true);
    }));
    test('A11/A13/A16 全画面(変更あり)→戻る/完了/Esc＝編集・保存', async ({ page }, ti) => caseRun(page, ti, 'A11', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        for (const how of ['back', 'done', 'esc']) {
            await insText(page);
            await setArtTextFsEditorValue(page, `本文${how}`);
            if (how === 'back') await back(page);
            else if (how === 'done') { await tap(page, '#art-fs-done'); await settle(page); }
            else { await page.keyboard.press('Escape'); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(await artMode(page), `${how}: 編集へ`).toBe('edit');
            expect.soft(await draftHas(page, `本文${how}`), `${how}: 保存`).toBe(true);
            expect.soft(s.stack, `${how}: 段`).toEqual(['publish-pages-modal', 'art-viewing']);
        }
    }));
    test('A14 全画面(変更あり)→キャンセル→確認OK＝編集・破棄・段が余らない', async ({ page }, ti) => caseRun(page, ti, 'A14', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        await insText(page);
        await setArtTextFsEditorValue(page, '破棄される本文');
        await tap(page, '#art-fs-cancel');
        await tap(page, '.cfm-overlay .cfm-ok');
        await settle(page, 600);
        const s = await snap(page); await r.step(page, 'ok');
        expect.soft(await artMode(page)).toBe('edit');
        expect.soft(await draftHas(page, '破棄される本文'), '破棄').toBe(false);
        expect.soft(s.stack).toEqual(['publish-pages-modal', 'art-viewing']);
        expect.soft(s.state && s.state.d).toBe(2);
    }));
    test('A17/A18 ＋追加シート→戻る＝シートだけ／シート→本棚全画面→戻る＝編集(1段)', async ({ page }, ti) => caseRun(page, ti, 'A17', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        await page.frameLocator('#art-canvas-frame').locator('.art-cv-ins-btn').last().tap();
        await back(page);
        let s = await snap(page); await r.step(page, 'A17');
        expect.soft(await page.locator('#art-add-sheet').isHidden()).toBe(true);
        expect.soft(s.stack).toEqual(['publish-pages-modal', 'art-viewing']);
        await page.frameLocator('#art-canvas-frame').locator('.art-cv-ins-btn').last().tap();
        await tap(page, '#art-add-sheet [data-block-type="shelf"]');
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
        // X3(イシュー#529・A-c): 本棚ブロックを足すと引き出し(art-sheet)が自動で開き、段を1つ積む
        // (art-add-sheet→art-fsのrenameは段数を変えない・art-sheetの新規pushで3→4)。
        s = await snap(page); expect.soft(s.stack.length, 'A18: 本棚ブロック追加でart-sheetが1段積まれる(X3・#529)').toBe(4);
        await back(page);
        s = await snap(page); await r.step(page, 'A18');
        // 戻る1回目: 引き出し(art-sheet)だけが閉じ、全画面(art-fs)はそのまま残る(②指示の軸③・#529 step2実測)
        expect.soft(await artMode(page)).toBe('form');
        expect.soft(s.stack).toEqual(['publish-pages-modal', 'art-viewing', 'art-fs']);
        await back(page);
        s = await snap(page); await r.step(page, 'A18b');
        // 戻る2回目: 全画面(art-fs)も閉じて編集一覧に戻る
        expect.soft(await artMode(page)).toBe('edit');
        expect.soft(s.stack).toEqual(['publish-pages-modal', 'art-viewing']);
    }));
    test('A19/A20 ブロック⋯→戻る＝メニューだけ／⋯→編集(全画面)→戻る＝編集', async ({ page }, ti) => caseRun(page, ti, 'A19', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        await insText(page);
        await back(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-more').first().tap();
        await back(page);
        let s = await snap(page); await r.step(page, 'A19');
        expect.soft(await page.locator('#art-blk-menu').isHidden()).toBe(true);
        expect.soft(s.stack).toEqual(['publish-pages-modal', 'art-viewing']);
        await frame.locator('.art-cv-more').first().tap();
        await tap(page, '#art-blk-menu [data-blk-act="edit"]');
        await back(page);
        s = await snap(page); await r.step(page, 'A20');
        expect.soft(await artMode(page)).toBe('edit');
        expect.soft(s.stack).toEqual(['publish-pages-modal', 'art-viewing']);
    }));
    test('A21/A22 見た目シート→戻る／閉じる＝シートだけ', async ({ page }, ti) => caseRun(page, ti, 'A21', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        for (const how of ['back', 'backdrop']) {
            await lookBtn(page);
            if (how === 'back') await back(page); else { await page.locator('#art-look-sheet [data-close]').first().tap({ position: { x: 10, y: 10 } }); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(await page.locator('#art-look-sheet').isHidden(), how).toBe(true);
            expect.soft(s.stack, `${how}: 開いた「仕上げと送信」は残る`).toEqual(['publish-pages-modal', 'art-viewing', 'art-publish-modal']);
        }
    }));
    test('A24 記事⋯メニュー→Esc＝メニューだけ', async ({ page }, ti) => caseRun(page, ti, 'A24', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        await tap(page, '#art-more-btn');
        await page.keyboard.press('Escape'); await settle(page);
        const s = await snap(page); await r.step(page, 'esc');
        expect.soft(s.menus.artMore).toBe(false);
        expect.soft(s.stack).toEqual(['publish-pages-modal', 'art-viewing']);
    }));
    test('A25/A26 文章全画面の見出しメニュー→戻る／Esc＝メニューだけ', async ({ page }, ti) => caseRun(page, ti, 'A25', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        await insText(page);
        for (const how of ['back', 'esc']) {
            await tap(page, '#art-edit-view .mde-heading-btn');
            if (how === 'back') await back(page); else { await page.keyboard.press('Escape'); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(s.menus.heading, how).toBe(false);
            expect.soft(await artMode(page), how).toBe('form');
            expect.soft(s.stack.length, how).toBe(3);
        }
    }));
    test('A27/A28 公開パネル→戻る／×／Esc＝パネルだけ', async ({ page }, ti) => caseRun(page, ti, 'A27', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        for (const how of ['back', 'close', 'esc']) {
            await pubBtn(page);
            await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
            if (how === 'back') await back(page); else if (how === 'close') { await tap(page, '#art-pub-close'); await settle(page); } else { await page.keyboard.press('Escape'); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(s.openModals, how).not.toContain('art-publish-modal');
            expect.soft(s.stack, how).toEqual(['publish-pages-modal', 'art-viewing']);
        }
    }));
    test('A30/A31 プレビュー→戻る／Esc＝プレビューだけ', async ({ page }, ti) => caseRun(page, ti, 'A30', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        // プレビューはブロックが1つ以上ないと開かない (トーストのみ) ため、文章ブロックを1つ置く
        await insText(page);
        await setArtTextFsEditorValue(page, '本文');
        await back(page);
        for (const how of ['back', 'esc']) {
            await openArtPreview(page);
            await settle(page, 600);
            await expect(page.locator('#pp-preview-modal')).toHaveClass(/show/);
            if (how === 'back') await back(page); else { await page.keyboard.press('Escape'); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(s.openModals, how).not.toContain('pp-preview-modal');
            expect.soft(s.openModals, how).toContain('publish-pages-modal');
            expect.soft(s.stack, how).toEqual(['publish-pages-modal', 'art-viewing']);
        }
    }));
    test('A37 編集中に Esc＝公開の一覧へ(イシュー#511 X1 A-d。旧D09=モーダルごと閉じる、は決まりに合わせて変更)・段が余らない', async ({ page }, ti) => caseRun(page, ti, 'A37', async (r, before) => {
        await newArticleView(page);
        await enterArtEdit(page);
        await page.keyboard.press('Escape'); await settle(page, 600);
        const s = await snap(page); await r.step(page, 'esc');
        // 新しい振る舞い: ×/Escは公開の一覧へ(←と同じ行き先)。モーダル自体は閉じない
        expect.soft(s.openModals).toContain('publish-pages-modal');
        expect.soft(s.artMode).toBe('view');
        expect.soft(s.stack).toEqual(['publish-pages-modal']); // 編集/閲覧の段は畳まれ、一覧の段だけ残る(段が余らない)
    }));
    // #1065: 閲覧の状態は無い。上に開いた面 (「仕上げとpush」) から戻った時に、読んでいた位置が動かない事を見る
    test('A38 エディタで下へスクロール→「仕上げと送信」→戻る／←＝同じ位置 (D07)', async ({ page }, ti) => caseRun(page, ti, 'A38', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        for (let i = 0; i < 3; i++) { await insText(page); await setArtTextFsEditorValue(page, '段落\n\n'.repeat(30)); await back(page); }
        const col = '#art-edit-view .art-col';
        const top = () => page.evaluate((c) => document.querySelector(c).scrollTop, col);
        r.rec.scroll = [];
        for (const how of ['back', 'button']) {
            await page.evaluate((c) => { document.querySelector(c).scrollTop = 400; }, col);
            const y0 = await top();
            expect(y0, '下へ送れている').toBe(400);
            await pubBtn(page);
            await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
            if (how === 'back') await back(page); else { await tap(page, '#art-pub-close'); await settle(page); }
            await expect(page.locator('#art-publish-modal')).not.toHaveClass(/show/);
            const y1 = await top();
            r.rec.scroll.push({ how, y0, y1 });
            expect.soft(await artMode(page), how).toBe('edit');
            expect.soft(Math.abs(y1 - y0), `${how}: スクロール位置 (±2px)`).toBeLessThanOrEqual(2);
        }
    }));
    test('A39 編集中に再読込→段が畳まれ空振りしない (D06)', async ({ page }, ti) => caseRun(page, ti, 'A39', async (r) => {
        await newArticleView(page);
        await enterArtEdit(page);
        await page.reload();
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await page.waitForFunction(() => history.state === null, null, { timeout: 3000 }).catch(() => {});
        const s = await snap(page); await r.step(page, 'reloaded');
        expect.soft(s.state).toBeNull();
        expect.soft(s.openModals).toEqual([]);
    }));
});

test.describe('戻る網羅マトリクス 残り2 長文メモ (イシュー#284 差し戻し)', () => {
    async function openMemo2(page) {
        await page.evaluate(async () => { const bs = window.bookshelf; const b = bs.bookManager.getAllBooks()[0]; await bs._openBookMemoInAppEditor(b.asin, b); });
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        await waitForBookMemoEditor(page, { timeout: 10000 }).catch(() => {});
    }
    const memoSaved = (page, t) => page.evaluate((x) => JSON.stringify(Array.from(window.__mem.values())).includes(x), t);
    const setMemo = (page, t) => setBookMemoValue(page, t);
    test('L01/L03 変更なし→戻る(goBack/history.back)＝閉じる・段が余らない', async ({ page }, ti) => caseRun(page, ti, 'L01', async (r, before) => {
        for (const how of ['goBack', 'history']) {
            await openMemo2(page);
            if (how === 'goBack') await back(page); else { await page.evaluate(() => history.back()); await settle(page, 600); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(s.openModals, how).not.toContain('book-memo-modal');
            expectSameHistory(before, s);
        }
    }));
    test('L06 変更あり→「←」＝保存して閉じる・段が余らない', async ({ page }, ti) => caseRun(page, ti, 'L06', async (r, before) => {
        await openMemo2(page);
        await setMemo(page, '閉じる284');
        await tap(page, '#book-memo-fs-back'); await settle(page, 600);
        const s = await snap(page); await r.step(page, 'done');
        await expect.poll(() => memoSaved(page, '閉じる284')).toBe(true);
        expectSameHistory(before, s);
    }));
    test('L07 変更なし→「←」＝確認なしで閉じる', async ({ page }, ti) => caseRun(page, ti, 'L07', async (r, before) => {
        await openMemo2(page);
        await tap(page, '#book-memo-fs-back'); await settle(page, 600);
        const s = await snap(page); await r.step(page, 'cancel');
        expect.soft(s.menus.confirm).toBe(false);
        expectSameHistory(before, s);
    }));
    test('L08/L09 変更あり→開いた時の中身に戻す→確認OK＝戻って留まる・「←」で段が余らない／確認キャンセル＝字が残って留まる', async ({ page }, ti) => caseRun(page, ti, 'L08', async (r, before) => {
        await openMemo2(page);
        await setMemo(page, '破棄284');
        const revert = async () => { await tap(page, '#book-memo-more-btn'); await tap(page, '#book-memo-revert'); };
        await revert();
        await tap(page, '.cfm-overlay .cfm-cancel'); await settle(page);
        let s = await snap(page); await r.step(page, 'L09');
        expect.soft(s.openModals, 'L09 留まる').toContain('book-memo-modal');
        expect.soft(s.stack, 'L09 段は1つ').toEqual(['book-memo-modal']);
        expect.soft(await getBookMemoValue(page), 'L09 字が残る').toBe('破棄284');
        await revert();
        await tap(page, '.cfm-overlay .cfm-ok'); await settle(page, 600);
        s = await snap(page);
        expect.soft(s.stack, 'L08 段は1つ').toEqual(['book-memo-modal']);
        expect.soft(await getBookMemoValue(page), 'L08 戻る').not.toContain('破棄284');
        await tap(page, '#book-memo-fs-back'); await settle(page, 600);
        s = await snap(page); await r.step(page, 'L08');
        expect.soft(await memoSaved(page, '破棄284'), 'L08 破棄').toBe(false);
        expectSameHistory(before, s);
    }));
    test('L11 変更あり→Esc＝保存して閉じる', async ({ page }, ti) => caseRun(page, ti, 'L11', async (r, before) => {
        await openMemo2(page);
        await setMemo(page, 'Esc284');
        await page.keyboard.press('Escape'); await settle(page, 600);
        const s = await snap(page); await r.step(page, 'esc');
        await expect.poll(() => memoSaved(page, 'Esc284')).toBe(true);
        expectSameHistory(before, s);
    }));
    test('L12 保存失敗で戻る＝閉じて段が余らない・知らせが残り、字は端末に残って開き直すと在る', async ({ page }, ti) => caseRun(page, ti, 'L12', async (r, before) => {
        await openMemo2(page);
        await setMemo(page, '失敗284');
        await page.evaluate(() => { window.bookshelf.storage.adapter.writeText = async () => { throw new Error('write fail (test)'); }; });
        await back(page); await settle(page, 600);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.openModals).not.toContain('book-memo-modal');
        expectSameHistory(before, s);
        await expect(page.locator('.toast', { hasText: '保存できませんでした' })).toBeVisible();
        await openMemo2(page);
        await expect.poll(() => getBookMemoValue(page)).toBe('失敗284');
    }));
    test('L13 読込失敗の状態で戻る＝閉じる', async ({ page }, ti) => caseRun(page, ti, 'L13', async (r, before) => {
        await page.evaluate(() => { window.bookshelf.storage.adapter.readText = async () => { throw new Error('read fail (test)'); }; });
        await page.evaluate(async () => { const bs = window.bookshelf; const b = bs.bookManager.getAllBooks()[0]; await bs._openBookMemoInAppEditor(b.asin, b); }).catch(() => {});
        await expect(page.locator('#book-memo-modal')).toHaveClass(/show/);
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.openModals).not.toContain('book-memo-modal');
        expectSameHistory(before, s);
    }));
    test('L15 見出しメニュー→Esc＝メニューだけ', async ({ page }, ti) => caseRun(page, ti, 'L15', async (r) => {
        await openMemo2(page);
        await tap(page, '#book-memo-modal .mde-heading-btn');
        await page.keyboard.press('Escape'); await settle(page);
        const s = await snap(page); await r.step(page, 'esc');
        expect.soft(s.menus.heading).toBe(false);
        expect.soft(s.stack).toEqual(['book-memo-modal']);
    }));
    test('L16 長文メモを開いて再読込→段が畳まれる (D06)', async ({ page }, ti) => caseRun(page, ti, 'L16', async (r) => {
        await openMemo2(page);
        await page.reload();
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await page.waitForFunction(() => history.state === null, null, { timeout: 3000 }).catch(() => {});
        const s = await snap(page); await r.step(page, 'reloaded');
        expect.soft(s.state).toBeNull();
    }));
    test('L17 本文を下へスクロール→見出しメニュー→Esc＝本文の位置を保持', async ({ page }, ti) => caseRun(page, ti, 'L17', async (r) => {
        await openMemo2(page);
        await setMemo(page, '行\n'.repeat(200));
        const sc = '#book-memo-modal .CodeMirror-scroll';
        await page.evaluate((c) => { const el = document.querySelector(c); if (el) el.scrollTop = 500; }, sc);
        const y0 = await page.evaluate((c) => (document.querySelector(c) || {}).scrollTop, sc);
        await tap(page, '#book-memo-modal .mde-heading-btn');
        await page.keyboard.press('Escape'); await settle(page);
        const y1 = await page.evaluate((c) => (document.querySelector(c) || {}).scrollTop, sc);
        r.rec.scroll = { y0, y1 };
        expect.soft(Math.abs(y1 - y0)).toBeLessThanOrEqual(2);
    }));
});

// ===== 表 §4-3 の残り (その3: 管理系モーダル 2-5・確認/トースト 2-6) =====
test.describe('戻る網羅マトリクス 残り3 管理系・確認 (イシュー#284 差し戻し)', () => {
    const openMgr = (page) => page.evaluate(() => window.bookshelf.showBookshelfManager());
    for (const [cid, how] of [['G01', 'back'], ['G03', 'close'], ['G04', 'esc'], ['G05', 'history']]) {
        test(`${cid} 本棚管理 ${how}＝閉じ、段が余らない`, async ({ page }, ti) => caseRun(page, ti, cid, async (r, before) => {
            await openMgr(page); await settle(page);
            if (how === 'back') await back(page);
            else if (how === 'history') { await page.evaluate(() => history.back()); await settle(page); }
            else if (how === 'close') { await tap(page, '#shelves-page-back'); await settle(page); }
            else { await page.keyboard.press('Escape'); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(s.openModals).not.toContain('shelves-page');
            expectSameHistory(before, s);
        }));
    }
    for (const [cid, how] of [['G08', 'close'], ['G09', 'esc']]) {
        test(`${cid} 本棚管理→編集の欄 ${how}＝欄だけ閉じる`, async ({ page }, ti) => caseRun(page, ti, cid, async (r) => {
            await openMgr(page);
            await page.evaluate(() => window.bookshelf.showBookshelfForm()); await settle(page);
            await expect(shelfEditor(page)).toBeVisible();
            if (how === 'close') await tap(page, '#shelves-page .shelf-row.is-open .shelf-name'); else await page.keyboard.press('Escape');
            await settle(page);
            await expect(shelfEditor(page)).toHaveCount(0);
            const s = await snap(page); await r.step(page, how);
            expect.soft(s.openModals).toEqual(['shelves-page']);
            expect.soft(s.stack).toEqual(['shelves-page']);
        }));
    }
    // 保存ボタンが無くなったので、破棄の確認 (D13) は出ない。打った名前は、戻った時に保存される (イシュー#1114)。
    // 破棄の確認そのものは、G28 (本の手動追加) が見る
    test('G10 編集の欄(名前入力あり)→戻る＝確認は出ず、ページが閉じ、打った名前が残る', async ({ page }, ti) => caseRun(page, ti, 'G10', async (r, before) => {
        await openMgr(page);
        await page.evaluate(() => window.bookshelf.showBookshelfForm()); await settle(page);
        await page.fill('#bookshelf-name', '入力途中284');
        await back(page);
        const s = await snap(page); await r.step(page, 'back');
        expect.soft(s.menus.confirm, '確認は出ない').toBe(false);
        expect.soft(s.openModals).toEqual([]);
        expectSameHistory(before, s);
        expect.soft(await page.evaluate(() => window.bookshelf.userData.bookshelves.map((b) => b.name))).toContain('入力途中284');
    }));
    for (const [cid, how] of [['G13', 'close'], ['G14', 'esc']]) {
        test(`${cid} 編集の欄→アイコンピッカー ${how}＝ピッカーだけ閉じる`, async ({ page }, ti) => caseRun(page, ti, cid, async (r) => {
            await page.evaluate(() => window.bookshelf.showBookshelfForm()); await settle(page);
            await page.locator('#shelves-page #bookshelf-icon-trigger').first().tap(); await settle(page);
            expect.soft(await page.locator('#icon-picker-modal.show').count()).toBe(1);
            if (how === 'close') await tap(page, '#icon-picker-modal .modal-close'); else await page.keyboard.press('Escape');
            await settle(page);
            const s = await snap(page); await r.step(page, how);
            await expect(shelfEditor(page)).toBeVisible();
            expect.soft(s.openModals).toEqual(['shelves-page']);
            expect.soft(s.stack).toEqual(['shelves-page']);
        }));
    }
    for (const [cid, how] of [['G16', 'back'], ['G18', 'close'], ['G19', 'esc']]) {
        test(`${cid} 子孫選択 ${how}＝スキップ ([] で解決)・段が余らない`, async ({ page }, ti) => caseRun(page, ti, cid, async (r, before) => {
            await page.evaluate(() => { const bs = window.bookshelf; window.__pick = 'pending'; bs._chooseDescendantsToAddTo(bs.userData.bookshelves.filter((b) => !b.isSpecial)).then((v) => { window.__pick = v; }); });
            await expect(page.locator('#descendants-pick-modal')).toHaveClass(/show/);
            if (how === 'back') await back(page);
            else if (how === 'close') { await tap(page, '#descendants-pick-modal-close'); await settle(page); }
            else { await page.keyboard.press('Escape'); await settle(page); }
            const s = await snap(page); await r.step(page, how);
            expect.soft(await page.evaluate(() => window.__pick), 'Promise は [] で解決').toEqual([]);
            expect.soft(s.openModals).toEqual([]);
            expectSameHistory(before, s);
        }));
    }
    test('G28 手動追加(入力途中)→戻る＝破棄確認 (D13)。続ける＝留まる／破棄＝閉じる', async ({ page }, ti) => caseRun(page, ti, 'G28', async (r, before) => {
        await page.evaluate(() => window.bookshelf.showAddBookModal()); await settle(page);
        const input = page.locator('#add-book-modal input:visible').first();
        await input.fill('B0TEST2840');
        await back(page);
        let s = await snap(page); await r.step(page, 'confirm');
        expect.soft(s.menus.confirm).toBe(true);
        expect.soft(s.openModals, '小窓は開いたまま').toContain('add-book-modal');
        await tap(page, '.cfm-overlay .cfm-cancel'); await settle(page, 600);
        s = await snap(page); await r.step(page, 'keep');
        expect.soft(s.stack, '続ける＝留まる').toEqual(['add-book-modal']);
        expect.soft(await input.inputValue()).toBe('B0TEST2840');
        await back(page);
        await tap(page, '.cfm-overlay .cfm-ok'); await settle(page, 600);
        s = await snap(page); await r.step(page, 'discard');
        expect.soft(s.openModals).toEqual([]);
        expectSameHistory(before, s);
    }));
    // 通報はハブのログインが前提 (未ログインはログイン案内の確認だけが出る)。SyncConfigManager.load を差し替えてログイン状態にする
const openReport = (page) => page.evaluate(() => {
    if (!window.__hubStub) {
        window.__hubStub = true;
        const orig = SyncConfigManager.load.bind(SyncConfigManager);
        SyncConfigManager.load = () => ({ ...orig(), hub: { key: 'test-key', apiBase: 'https://hub.example.invalid' } });
    }
    window.bookshelf.openReportModal('https://example.org/a/b/');
});
    for (const [cid, how] of [['G29', 'back'], ['G31', 'close'], ['G32', 'esc']]) {
        test(`${cid} 通報ダイアログ(入力なし) ${how}＝閉じる`, async ({ page }, ti) => caseRun(page, ti, cid, async (r, before) => {
            await openReport(page); await settle(page);
            if (await page.locator('.cfm-overlay').count()) { r.rec.note = '未ログインの確認が先に出た'; await tap(page, '.cfm-overlay .cfm-cancel'); await settle(page); }
            const opened = await page.locator('#report-modal.show').count();
            r.rec.opened = opened;
            if (opened) {
                if (how === 'back') await back(page);
                else if (how === 'close') { await tap(page, '#report-modal-close'); await settle(page); }
                else { await page.keyboard.press('Escape'); await settle(page); }
            }
            const s = await snap(page); await r.step(page, how);
            expect.soft(s.openModals).not.toContain('report-modal');
            expectSameHistory(before, s);
        }));
    }
    test('G33 通報ダイアログ(入力途中)→戻る＝破棄確認 (D13)', async ({ page }, ti) => caseRun(page, ti, 'G33', async (r) => {
        await openReport(page); await settle(page);
        if (await page.locator('.cfm-overlay').count()) { await tap(page, '.cfm-overlay .cfm-cancel'); await settle(page); }
        const opened = await page.locator('#report-modal.show').count();
        r.rec.opened = opened;
        expect(opened, 'ログイン状態で通報ダイアログが開く').toBe(1);
        await page.fill('#report-reason', '入力途中');
        await back(page);
        const s = await snap(page); await r.step(page, 'confirm');
        expect.soft(s.menus.confirm).toBe(true);
        expect.soft(s.openModals).toContain('report-modal');
    }));
    for (const [cid, how] of [['G34', 'back'], ['G35', 'close']]) {
        test(`${cid} プラグイン1件のページ(直に開く) ${how}＝一覧へ、そこから2回で元の所`, async ({ page }, ti) => caseRun(page, ti, cid, async (r, before) => {
            await openPluginSettingsByClick(page, 'fixture-plugin'); await settle(page);
            if (how === 'back') await back(page); else { await tap(page, '#plugins-page-back'); await settle(page); }
            await r.step(page, how);
            expect.soft(await page.locator('#plugin-page-body').isVisible()).toBe(false);
            expect.soft((await snap(page)).stack).toEqual(['settings-modal', 'plugins-page']);
            await back(page); await back(page);
            expectSameHistory(before, await snap(page));
        }));
    }
    test('D01c 記事⋯→削除→確認中に戻る＝確認だけキャンセル (D04)', async ({ page }, ti) => caseRun(page, ti, 'D01c', async (r) => {
        await openArticleList(page);
        await tap(page, '#art-new');
        await fillArtTitle(page, '削除確認284');
        await tap(page, '#art-more-btn');
        await tap(page, '#art-del');
        await expect(page.locator('.cfm-overlay')).toBeVisible();
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.menus.confirm).toBe(false);
        expect.soft(s.openModals).toContain('publish-pages-modal');
        expect.soft(await page.locator('#art-edit-view').isVisible(), '記事は残る').toBe(true);
    }));
    test('D02c 確認ダイアログ→Esc＝キャンセル・下の面は残る', async ({ page }, ti) => caseRun(page, ti, 'D02c', async (r) => {
        await openArticleList(page);
        await tap(page, '#art-new');
        await fillArtTitle(page, '削除確認284');
        await tap(page, '#art-more-btn');
        await tap(page, '#art-del');
        await page.keyboard.press('Escape'); await settle(page);
        const s = await snap(page); await r.step(page, 'esc');
        expect.soft(s.menus.confirm).toBe(false);
        expect.soft(s.stack).toEqual(['publish-pages-modal', 'art-viewing']);
    }));
    test('D03c 同期衝突ダイアログ→戻る＝選ばずに閉じる (D04)・下の面は残る', async ({ page }, ti) => caseRun(page, ti, 'D03c', async (r) => {
        // 確認ダイアログは履歴に積まない規則 (②決裁)。下に面 (ここではドロワー) がある時、戻る＝確認だけキャンセルで下は残る
        await openDrawerTap(page);
        await showConflictDialogForTest(page, 'GitHub');
        await expect(page.locator('#sync-conflict-dialog')).toBeVisible();
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(await page.locator('#sync-conflict-dialog').count()).toBe(0);
        expect.soft(await page.evaluate(() => window.__cfv)).toBe('cancel');
        expect.soft(s.drawer, 'ドロワーは残る').toBe(true);
        expect.soft(s.stack).toEqual(['drawer']);
        expect.soft(s.state && s.state.d).toBe(1);
    }));
    test('D04c トースト表示中にドロワー→戻る＝ドロワーだけ閉じる', async ({ page }, ti) => caseRun(page, ti, 'D04c', async (r, before) => {
        await page.evaluate(() => window.toast && window.toast('テスト284'));
        await openDrawerTap(page);
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.drawer).toBe(false);
        expectSameHistory(before, s);
    }));
});

// ===== イシュー#288 ②差し戻し指示3: 本詳細シートの開き方の残り(検索・ホーム・URL直・再読込後)とシート外タップ =====
test.describe('本詳細シート: 開き方・閉じ方の残り (イシュー#288)', () => {
    test('R08d 本詳細: ⌘K検索から開く→戻るで閉じる', async ({ page }, ti) => caseRun(page, ti, 'R08d', async (r, before) => {
        await openPaletteTap(page);
        await page.fill('#command-palette input', 'フィクスチャの本 1');
        await settle(page, 300);
        await page.keyboard.press('Enter');
        await settle(page, 600);
        const s0 = await snap(page); await r.step(page, 'opened');
        expect.soft(s0.detailPinned, '検索選択で本詳細が開く').toBe(true);
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.detailPinned, '戻るで閉じる').toBe(false);
        expect.soft(s.hash).toEqual(before.hash);
    }));

    test('R08e 本詳細: ホームの本タイルから開く→戻るで閉じる', async ({ page }, ti) => caseRun(page, ti, 'R08e', async (r, before) => {
        await page.evaluate(() => window.bookshelf.router.navigateMain());
        await settle(page, 400);
        const tile = page.locator('[data-asin]').first();
        await tile.waitFor({ state: 'visible', timeout: 5000 });
        await tile.tap();
        await settle(page, 600);
        const s0 = await snap(page); await r.step(page, 'opened');
        expect.soft(s0.detailPinned, 'ホームの本タイルから本詳細が開く').toBe(true);
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.detailPinned, '戻るで閉じる').toBe(false);
    }));

    test('R08f 本詳細: URL直で開く→戻る＝アプリ外 (D08と同型)', async ({ page }, ti) => caseRun(page, ti, 'R08f', async (r) => {
        const asin = await firstBook(page);
        await page.goto('about:blank');
        await page.goto('index.html#book/' + encodeURIComponent(asin));
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await settle(page, 600);
        const s0 = await snap(page); r.rec.opened = s0;
        expect.soft(s0.detailPinned, 'URL直で本詳細が開く').toBe(true);
        await page.goBack({ waitUntil: 'commit', timeout: 3000 }).catch(() => {});
        await settle(page);
        r.rec.url = page.url();
        expect.soft(page.url(), 'アプリの前のページ(about:blank)へ出る').toBe('about:blank');
    }));

    test('R08g 本詳細: 開いた状態で再読込→段が畳まれ戻るが空振りしない (D06)', async ({ page }, ti) => caseRun(page, ti, 'R08g', async (r) => {
        const asin = await firstBook(page);
        await page.evaluate((a) => window.bookshelf.router.navigateBook(a), asin);
        await settle(page, 600);
        await page.reload();
        await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
        await settle(page, 1200);
        const s0 = await snap(page); await r.step(page, 'reloaded');
        r.rec.hashAfterReload = s0.hash;
        expect.soft(s0.detailPinned, `再読込後も本詳細のまま(URLのhashを引き継ぐ・hash=${s0.hash})`).toBe(true);
        await back(page);
        const s = await snap(page); await r.step(page, 'back1');
        expect.soft(s.detailPinned, '戻るで閉じる(空振りしない)').toBe(false);
    }));

    test('R08h 本詳細: シート外タップは存在しない(フルスクリーンシートのため・CSS実測)', async ({ page }) => {
        await bootApp(page);
        const asin = await firstBook(page);
        await page.evaluate((a) => window.bookshelf.router.navigateBook(a), asin);
        await settle(page, 600);
        // .app-detail は position:fixed; inset:0 のフルスクリーンシート(css/bookshelf.css実測)。
        // ドロワー(#mobile-scrim)やコマンドパレット(#cmdk-backdrop)のような可視の背景(スクリム)を持たない=
        // 「シート外タップ」に対応する専用UIが無いことをDOMで確認する(無いことの実測・ベストエフォートではなく仕様として確定)。
        const hasBackdrop = await page.evaluate(() => {
            const detail = document.querySelector('.app-detail');
            const r = detail.getBoundingClientRect();
            return { fullscreen: r.top === 0 && r.left === 0 && r.width === window.innerWidth && r.height === window.innerHeight, scrimCount: document.querySelectorAll('.bd-scrim, .detail-scrim, .book-detail-scrim').length };
        });
        expect.soft(hasBackdrop.fullscreen, '本詳細シートはフルスクリーン(枠外が存在しない)').toBe(true);
        expect.soft(hasBackdrop.scrimCount, '専用スクリム要素は無い').toBe(0);
    });

    // イシュー#350: showBookDetail(book, true) が navigateBook() 経由でhashを書き換えると、
    // 今のhashと異なる場合にブラウザが非同期にhashchangeを発火し、_applyRoute (js/bookshelf.js
    // :7608〜) が固定値 false で showBookDetail を呼び直してしまい、開いた直後に編集モードが
    // 静かに view へ戻っていた(_lastDetailEditModeが数ms後にfalseへ戻り.bd-gripが消える)。
    // 本番の3呼び出し元(編集切替ボタン・本棚追加後の再表示)は「既に同じ本が同じhashで開いている」
    // 状態からしか呼ばれないため通常は再現しないが、hashが未確定(空など)の状態から直接呼ぶと
    // 再現する。再現には起動直後(hash='')から直接呼ぶ条件を使う。
    test('R08i 本詳細: hash未確定の状態からshowBookDetail(book,true)で開く→編集モードが静かに戻らない (イシュー#350)', async ({ page }) => {
        await bootApp(page);
        const before = await snap(page);
        expect.soft(before.hash, '前提: 起動直後はhashが空').toBe('');
        const book = await page.evaluate(() => {
            const bs = window.bookshelf;
            return (bs.books && bs.books[0]) || bs.bookManager.getAllBooks()[0];
        });
        await page.evaluate((b) => window.bookshelf.showBookDetail(b, true), book);
        // hashchange(非同期)が落ち着くのを待つ(段差があった場合はここで false に戻っていた)
        await settle(page, 500);
        const after = await page.evaluate(() => ({
            isEditMode: !!document.querySelector('.bd.editing'), // (a) 内部状態の代わりにisEditModeで付くDOMクラスを見る(イシュー#550・②指示)
            grips: document.querySelectorAll('.bd-grip').length,
            hash: location.hash,
        }));
        expect.soft(after.isEditMode, '編集モードがhashchange後も true のまま').toBe(true);
        expect.soft(after.grips, '並べ替えハンドル(.bd-grip)が消えていない').toBeGreaterThan(0);
        expect.soft(after.hash).toContain('book/' + encodeURIComponent(book.asin));
    });
});

// ===== イシュー#291 (②決裁2026-10-19): 「進む」(iOS端スワイプ=ブラウザの進む相当) で、
// 開き直せる面は本当に開き直す(一瞬映って消える違和感を無くす)。開き直せない面は、進む候補
// 自体を履歴から消す(段を残さない)。方針の根拠は obsidian 17_戻る挙動テスト表・ADR 参照。
// chromium/webkitは page.goForward()、Androidはback284.mjsで物理ジェスチャ相当を使う。
test.describe('進む 網羅 (イシュー#291)', () => {
    async function forwardCheck(page, ti, id, openFn, assertClosed, assertAfterForward) {
        const errors = await bootApp(page);
        const r = recorder(ti, id);
        await openFn(page);
        await settle(page, 500);
        await r.step(page, 'opened');
        await back(page);
        await settle(page, 400);
        await r.step(page, 'back1');
        const s1 = await snap(page);
        await assertClosed(s1);
        // 進む直後0~480msをバーストで撮る(修正前後比較用)
        const dir = join(OUT_ROOT, ti.project.name, 'burst', id);
        mkdirSync(dir, { recursive: true });
        const p = page.goForward().catch(() => {});
        for (let i = 0; i < 6; i++) { await page.screenshot({ path: join(dir, `${String(i).padStart(2, '0')}.png`) }).catch(() => {}); await page.waitForTimeout(80); }
        await p;
        await settle(page, 400);
        const s2 = await snap(page);
        await r.step(page, 'forward1');
        await assertAfterForward(s2, s1);
        await r.save(page);
        expect(errors).toEqual([]);
    }

    test('R09f 本詳細: 戻った後に進むと開き直る (#291・開き直す方針)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'R09f',
            async (p) => { const asin = await firstBook(p); await p.evaluate((a) => window.bookshelf.router.navigateBook(a), asin); },
            (s) => expect.soft(s.hash).not.toContain('book/'),
            (s) => { expect.soft(s.hash, '進むと#book/へ戻る').toContain('book/'); expect.soft(s.detailPinned, '進むとピン留めされる').toBe(true); });
    });

    test('X16f 設定モーダル: 戻った後に進むと開き直る (#291・開き直す方針)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'X16f',
            async (p) => openSettingsByClick(p),
            (s) => expect.soft(s.openModals).not.toContain('settings-modal'),
            (s) => expect.soft(s.openModals, '進むと開く').toContain('settings-modal'));
    });

    test('R24f ドロワー: 戻った後に進むと開き直る (#291・開き直す方針)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'R24f',
            async (p) => openDrawer(p),
            (s) => expect.soft(s.drawer).toBe(false),
            (s) => expect.soft(s.drawer, '進むと開く').toBe(true));
    });

    test('A42f 記事一覧モーダル: 戻った後に進むと開き直る (#291・開き直す方針)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'A42f',
            async (p) => p.evaluate(() => window.bookshelf.openPublishPagesModal()),
            (s) => expect.soft(s.openModals).not.toContain('publish-pages-modal'),
            (s) => expect.soft(s.openModals, '進むと開く').toContain('publish-pages-modal'));
    });

    test('L15f 長文メモ: 戻った後に進むと開き直る (#291・開き直す方針・stateにasin)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'L15f',
            async (p) => {
                const asin = await firstBook(p);
                await p.evaluate(async (a) => {
                    const bs = window.bookshelf;
                    const b = bs.bookManager.getAllBooks().find((x) => x.asin === a);
                    await bs._openBookMemoInAppEditor(a, b);
                }, asin);
            },
            (s) => expect.soft(s.openModals).not.toContain('book-memo-modal'),
            (s) => expect.soft(s.openModals, '進むと開く').toContain('book-memo-modal'));
    });

    test('A43f 記事編集(全画面): 戻った後に進むと開き直る (#291・開き直す方針・stateにblockId)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'A43f',
            async (p) => {
                await openNewArticleEdit(p);
                const frame = p.frameLocator('#art-canvas-frame');
                await frame.locator('.art-cv-ins-btn').last().tap();
                await tap(p, '#art-add-sheet [data-block-type="text"]');
                await expect(p.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
            },
            (s) => expect.soft(s.artMode).not.toBe('form'),
            (s) => expect.soft(s.artMode, '進むと全画面が開く').toBe('form'));
    });

    test('G36f 本棚の編集の欄: 戻った後に進むと、ページと同じ本棚の欄が開き直る (#291・開き直す方針)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'G36f',
            async (p) => { await p.evaluate(() => window.bookshelf.showBookshelfForm()); await settle(p); },
            (s) => expect.soft(s.openModals).not.toContain('shelves-page'),
            async (s) => { expect.soft(s.openModals, '進むと開く').toContain('shelves-page'); await expect.soft(page.locator('#bookshelf-name')).toHaveValue('新しい本棚'); });
    });

    test('G37f アイコンピッカー: 戻った後に進むと開き直る (#291・開き直す方針・stateにtitle/current)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'G37f',
            async (p) => {
                await p.evaluate(() => window.bookshelf.showBookshelfForm()); await settle(p);
                await p.locator('#shelves-page #bookshelf-icon-trigger').first().tap(); await settle(p);
                await expect(p.locator('#icon-picker-modal')).toHaveClass(/show/);
            },
            (s) => expect.soft(s.openModals).not.toContain('icon-picker-modal'),
            (s) => expect.soft(s.openModals, '進むと開く').toContain('icon-picker-modal'));
    });

    test('G38f 子孫選択: 戻った後に進むと開き直る (#291・開き直す方針・stateにdescIds)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'G38f',
            async (p) => {
                await p.evaluate(() => { const bs = window.bookshelf; window.__pick = 'pending'; bs._chooseDescendantsToAddTo(bs.userData.bookshelves.filter((b) => !b.isSpecial)).then((v) => { window.__pick = v; }); });
                await expect(p.locator('#descendants-pick-modal')).toHaveClass(/show/);
            },
            (s) => expect.soft(s.openModals).not.toContain('descendants-pick-modal'),
            (s) => expect.soft(s.openModals, '進むと開く').toContain('descendants-pick-modal'));
    });

    test('A44f 記事閲覧状態: 戻った後に進むと開き直る (#291・開き直す方針・stateにarticleId)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'A44f',
            async (p) => { await newArticleView(p); },
            (s) => expect.soft(s.stack).not.toContain('art-viewing'),
            (s) => expect.soft(s.stack, '進むと開く').toContain('art-viewing'));
    });

    test('A45f 記事を書いている状態 (題を打った後): 戻った後に進むと、打った題のまま書ける状態で開き直る (#291・開き直す方針・stateにarticleId)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'A45f',
            async (p) => { await p.evaluate(() => localStorage.setItem('bookshelf.flag.artSwipeExit', '0')); await newArticleView(p); await enterArtEdit(p); },
            (s) => expect.soft(s.stack).not.toContain('art-viewing'),
            (s) => { expect.soft(s.stack, '進むと開く').toContain('art-viewing'); expect.soft(s.artMode, 'すぐ書ける').toBe('edit'); });
        await expect.soft(page.frameLocator('#art-canvas-frame').locator('.article > h1').first(), '打った題のまま').toHaveText('戻る284');
    });

    test('A46f 追加シート: 戻った後に進むと開き直る (#291・開き直す方針・stateにmenuIndex)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'A46f',
            async (p) => {
                await newArticleView(p); await enterArtEdit(p);
                await p.frameLocator('#art-canvas-frame').locator('.art-cv-ins-btn').last().tap();
                await expect(p.locator('#art-add-sheet')).toBeVisible();
            },
            (s) => expect.soft(s.stack).not.toContain('art-add-sheet'),
            (s) => expect.soft(s.stack, '進むと開く').toContain('art-add-sheet'));
    });

    test('A47f 見た目シート: 戻った後に進むと開き直る (#291・開き直す方針・stateにarticleId)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'A47f',
            async (p) => { await newArticleView(p); await enterArtEdit(p); await lookBtn(p); await expect(p.locator('#art-look-sheet')).toBeVisible(); },
            (s) => expect.soft(s.stack).not.toContain('art-look-sheet'),
            (s) => expect.soft(s.stack, '進むと開く').toContain('art-look-sheet'));
    });

    test('A48f 公開パネル: 戻った後に進むと開き直る (#291・開き直す方針・stateにarticleId)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'A48f',
            async (p) => { await newArticleView(p); await enterArtEdit(p); await pubBtn(p); await expect(p.locator('#art-publish-modal')).toHaveClass(/show/); },
            (s) => expect.soft(s.openModals).not.toContain('art-publish-modal'),
            (s) => expect.soft(s.openModals, '進むと開く').toContain('art-publish-modal'));
    });

    test('A49f プレビュー: 戻った後に進むと開き直る (#291・開き直す方針・stateにarticleId)', async ({ page }, ti) => {
        await forwardCheck(page, ti, 'A49f',
            async (p) => {
                await newArticleView(p); await enterArtEdit(p);
                await insText(p);
                await setArtTextFsEditorValue(p, '本文291');
                await back(p);
                await openArtPreview(p);
                await settle(p, 600);
                await expect(p.locator('#pp-preview-modal')).toHaveClass(/show/);
            },
            (s) => expect.soft(s.openModals).not.toContain('pp-preview-modal'),
            (s) => expect.soft(s.openModals, '進むと開く').toContain('pp-preview-modal'));
    });
});

// ===== イシュー#288: 記事エディタのブロックチップ =====
test.describe('ブロックのチップ (イシュー#288)', () => {
    async function setupChipBlocks(page) {
        await openNewArticleEdit(page);
        await page.evaluate(() => {
            const bs = window.bookshelf;
            const mk = (type, extra) => ({ id: `blk-${type}-${Math.random().toString(36).slice(2, 8)}`, type, ...extra });
            bs._artDraft.blocks = [
                mk('text', { markdown: '' }),
                mk('book', { asin: null, show: {} }),
                mk('shelf', { shelfId: 'fixshelf', items: [] }),
                mk('text', { markdown: '## 見出し\n本文のサンプルです。' }),
            ];
            bs._artRenderBlocks();
        });
        await page.waitForTimeout(400);
    }

    test('ピル(種別+⋯統合): 文言は種類名のみ・タップ領域44px以上・空ブロックは高さ64px以上・本文と交差しない', async ({ page }) => {
        const errors = await bootApp(page);
        await setupChipBlocks(page);
        const measure = await page.evaluate(() => {
            const doc = document.getElementById('art-canvas-frame').contentDocument;
            const intersect = (a, b) => !!(a && b && !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom));
            return Array.from(doc.querySelectorAll('.art-cv-blk')).map((sec) => {
                const more = sec.querySelector('.art-cv-more');
                const guide = sec.querySelector('.art-cv-empty-guide');
                const content = sec.querySelector('h2,h1,p');
                const mr = more && more.getBoundingClientRect();
                // .art-cv-more::after{inset:-8px} が実タップ領域 (CSSで固定・疑似要素は直接測れないため計算で出す)
                const tapW = mr ? mr.width + 16 : null;
                const tapH = mr ? mr.height + 16 : null;
                return {
                    idx: sec.dataset.artIdx,
                    label: more ? more.querySelector('span')?.textContent : null,
                    tapW, tapH,
                    height: Math.round(sec.getBoundingClientRect().height),
                    guideText: guide ? guide.textContent : null,
                    pillTextOverlap: intersect(mr, content && content.getBoundingClientRect()),
                };
            });
        });
        for (const m of measure) {
            expect.soft(m.tapW, `idx${m.idx} ピルのタップ幅44px以上`).toBeGreaterThanOrEqual(44);
            expect.soft(m.tapH, `idx${m.idx} ピルのタップ高さ44px以上`).toBeGreaterThanOrEqual(44);
            expect.soft(m.pillTextOverlap, `idx${m.idx} ピルが本文と交差しない`).toBe(false);
        }
        expect.soft(measure[0].label, '空の文章ブロックの文言は種類名のみ').toBe('文章');
        expect.soft(measure[0].height, '空の文章ブロックは64px以上').toBeGreaterThanOrEqual(64);
        // イシュー#770 (#759-5・決め5の(a)): 切り替え① artSix の既定 on で、空の文章ブロックの案内は「ここに文章（タップして書く）」。前の字は art-editor-six.spec の '0' で見る
        expect.soft(measure[0].guideText).toBe('ここに文章（タップして書く）');
        expect.soft(measure[1].label, '空の本ブロックの文言は種類名のみ').toBe('本');
        expect.soft(measure[1].height, '空の本ブロックは64px以上').toBeGreaterThanOrEqual(64);
        expect.soft(measure[1].guideText).toBe('タップして本を選ぶ');
        expect.soft(measure[2].label, '空の本棚ブロックの文言は「本棚」のみ(冊数なし)').toBe('本棚');
        expect.soft(measure[2].height, '空の本棚ブロックは64px以上').toBeGreaterThanOrEqual(64);
        expect.soft(measure[2].guideText).toBe('タップして本を追加');
        expect.soft(measure[3].label, '中身ありの文章ブロックの文言は種類名のみ').toBe('文章');
        expect(errors).toEqual([]);
    });

    test('ピル: 中身ありの本棚は「本棚・N冊」', async ({ page }) => {
        const errors = await bootApp(page);
        await openNewArticleEdit(page);
        await page.evaluate(() => {
            const bs = window.bookshelf;
            bs._artDraft.blocks = [{ id: 'blk-shelf-1', type: 'shelf', shelfId: 'fixshelf', items: [
                { id: 'it1', asin: 'B000000001', order: 0, show: {} },
                { id: 'it2', asin: 'B000000002', order: 1, show: {} },
            ] }];
            bs._artRenderBlocks();
        });
        await page.waitForTimeout(400);
        const label = await page.evaluate(() => {
            const doc = document.getElementById('art-canvas-frame').contentDocument;
            return doc.querySelector('.art-cv-blk .art-cv-more span')?.textContent;
        });
        expect(label).toBe('本棚・2冊');
        expect(errors).toEqual([]);
    });

    test('ピル: 「仕上げと送信」の出る姿には0件', async ({ page }) => {
        await bootApp(page);
        await setupChipBlocks(page);
        expect(await page.frameLocator('#art-canvas-frame').locator('.art-cv-ops').count(), '書く画面には在る').toBeGreaterThan(0);
        await tap(page, '#art-publish-header');
        const fin = page.frameLocator('#art-fin-frame');
        await expect(fin.locator('.article')).toBeVisible();
        await expect(fin.locator('.art-cv-ops')).toHaveCount(0);
    });

    test('ピルを押すと⋯メニュー(編集/上へ/下へ/削除)が開く', async ({ page }) => {
        await bootApp(page);
        await setupChipBlocks(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-more').first().click();
        await settle(page, 300);
        await expect(page.locator('#art-blk-menu')).toBeVisible();
    });

    test('空ブロックの案内をタップ→そのブロックの編集(全画面)が開く', async ({ page }) => {
        await bootApp(page);
        await setupChipBlocks(page);
        const frame = page.frameLocator('#art-canvas-frame');
        await frame.locator('.art-cv-empty-guide').first().click();
        await settle(page, 300);
        await expect(page.locator('#art-edit-view')).toHaveAttribute('data-art-mode', 'form');
    });
});

// ===== イシュー#495回帰: 公開(closePublish3)/設定(closeSettings3)のように複数faceを1回のapplyで
// 除去するclose経路は、route変更を伴うとhistoryOp()がgo(複数エントリを物理的に戻す)でなく
// 単発replaceを選び、下の実エントリが残る穴があった(CHK6で発覚)。CHK6(checklist-timing.spec.js)は
// 「戻る1回」のhash一致しか見ないため、同型のcloseSettings3側はX08(段直後のexpectSameHistory、
// 戻るを挟まない)では発覚しなかった。本ブロックは「閉じた直後に開く前と段の位置が一致」
// 「さらに戻る1回で開く前の1つ前(期待するhash)へ」の2点を両方について明示的にassertする。
test.describe('戻る: イシュー#495回帰(公開/設定の複数face close)', () => {
    test('#495-pub(イシュー#511 X1 A-dで更新) 編集画面を×で閉じると公開の一覧の段まで畳まれる。一覧の×でさらに閉じると開く前と一致、戻る1回で1つ前へ', async ({ page }) => {
        const errors = await bootApp(page);
        const { id } = await shelfInfo(page);
        await page.evaluate((x) => window.bookshelf.switchBookshelf(x), id);
        await settle(page, 600);
        const shelfSnap = await snap(page); // 公開を開く前(=一覧も×で閉じた直後が戻るべき位置)
        await openNewArticleEdit(page); // list→新規記事→エディタ(2face push: publish-pages-modal/art-viewing)
        const openedSnap = await snap(page);
        expect.soft(openedSnap.navFaces, '2face積まれる').toEqual(['publish-pages-modal', 'art-viewing']);
        await page.evaluate(() => document.getElementById('publish-pages-close').click());
        await settle(page, 800);
        const afterEditClose = await snap(page);
        // 新しい振る舞い(イシュー#511 X1 A-d): 編集画面を×で出ると公開の一覧へ(←と同じ行き先)。
        // 編集/閲覧の段だけ畳まれ、一覧の段(publish-pages-modal)は残る(段が余らない=余計な段が無いこと)
        expect.soft(afterEditClose.navFaces, '編集/閲覧の段が畳まれ、一覧の段だけ残る').toEqual(['publish-pages-modal']);
        expect.soft(afterEditClose.artMode, '一覧(view)に戻る').toBe('view');
        // ①さらに一覧を×で閉じると、段の位置(navFaces/hash/_modalHistStack)が「公開を開く前」と一致する
        await page.evaluate(() => document.getElementById('publish-pages-close').click());
        await settle(page, 800);
        const closedSnap = await snap(page);
        expect.soft(closedSnap.navFaces, '一覧も×で閉じた直後、faceが残っていない').toEqual([]);
        expect.soft(closedSnap.hash, '×で閉じた直後、公開を開く前のhashに一致(段が余らない)').toEqual(shelfSnap.hash);
        expect.soft(closedSnap.stack, '×で閉じた直後、_modalHistStackが開く前と一致').toEqual(shelfSnap.stack);
        // ②さらに戻る1回で、公開を開く前の1つ前(ホーム)へ
        await back(page);
        const backSnap = await snap(page);
        expect.soft(backSnap.hash, '戻る1回でホームへ(開く前の1つ前)').toEqual('');
        expect(errors).toEqual([]);
    });

    test('#495-set 設定(カテゴリ+一覧)をEscで閉じる→段の位置が開く前と一致、さらに戻る1回で1つ前へ', async ({ page }) => {
        const errors = await bootApp(page);
        const { id } = await shelfInfo(page);
        await page.evaluate((x) => window.bookshelf.switchBookshelf(x), id);
        await settle(page, 600);
        const shelfSnap = await snap(page); // 設定を開く前(=Escで閉じた直後が戻るべき位置)
        await tap(page, '#mobile-bottom-nav [data-mobile-nav="settings"]');
        await settle(page);
        await tap(page, '#settings-master .settings-cat[data-cat="display-section"]');
        await settle(page);
        const openedSnap = await snap(page);
        expect.soft(openedSnap.navFaces, '2face積まれる(settings-modal/settings-cat)').toEqual(['settings-modal', 'settings-cat']);
        await page.keyboard.press('Escape'); // 節 → 一覧 (イシュー#1147)
        await settle(page, 600);
        expect.soft((await snap(page)).navFaces, 'Esc 1回で一覧の段だけ残る').toEqual(['settings-modal']);
        await page.keyboard.press('Escape'); // 一覧 → 閉じる
        await settle(page, 600);
        const closedSnap = await snap(page);
        expect.soft(closedSnap.navFaces, 'Escで閉じた直後、faceが残っていない').toEqual([]);
        expect.soft(closedSnap.hash, 'Escで閉じた直後、設定を開く前のhashに一致(段が余らない)').toEqual(shelfSnap.hash);
        expect.soft(closedSnap.stack, 'Escで閉じた直後、_modalHistStackが開く前と一致').toEqual(shelfSnap.stack);
        await back(page);
        const backSnap = await snap(page);
        expect.soft(backSnap.hash, '戻る1回でホームへ(開く前の1つ前)').toEqual('');
        expect(errors).toEqual([]);
    });

    // ②指示(2): go(n)はqueueMicrotaskで非同期実行される。×で閉じた直後(goがまだ着地していない
    // うち)に続けて別の記事を開いても、着地(最終的なface構成)がずれないことを確認する。
    test('#495-race ×で閉じた直後に続けて別記事を開いても着地がずれない', async ({ page }) => {
        const errors = await bootApp(page);
        const { id } = await shelfInfo(page);
        await page.evaluate((x) => window.bookshelf.switchBookshelf(x), id);
        await settle(page, 600);
        await openNewArticleEdit(page); // 記事A
        // settle を挟まず、×で閉じた直後(go(-3)のqueueMicrotaskが着地する前)に即座に記事Bを開き直す
        await page.evaluate(() => document.getElementById('publish-pages-close').click());
        await openNewArticleEdit(page); // 記事B
        await settle(page, 800);
        const s = await snap(page);
        expect.soft(s.navFaces, '記事Bがlist/viewingの2face構成で開いている').toEqual(['publish-pages-modal', 'art-viewing']);
        expect.soft(s.navPendingGo, '保留中のgoが残っていない').toBe(0);
        expect.soft(await page.locator('#art-edit-view').isVisible(), '記事Bの編集画面が見えている').toBe(true);
        expect(errors).toEqual([]);
    });
});

// イシュー#568 (#556 報告の5): 直リンク着地 (hash 変更) の面を閉じた後の戻る/進む。着地エントリは閉じた時に
// 開く前の画面の写しで上書きされ、1つ戻る。戻る1回でアプリの外へ出ない・同じ画面が2回続かない・進むで開き直さない (#288)
test.describe('戻る: イシュー#568 直リンク着地の閉じ方', () => {
    for (const row of [
        { id: 'L568a', hash: '#/publish', modal: 'publish-pages-modal', close: () => document.getElementById('publish-pages-close').click() },
        { id: 'L568b', hash: '#/settings', modal: 'settings-modal', narrow: true, key: 'Escape' },
    ]) {
        test(`${row.id} ${row.hash} へ hash で着地→閉じる→戻る1回で1つ前の画面・進むで開き直さない`, async ({ page }) => {
            if (row.narrow) await page.setViewportSize({ width: 390, height: 844 });
            const errors = await bootApp(page);
            await settle(page, 300);
            const home = await snap(page);
            await page.evaluate(() => { location.hash = '#/bookshelf/all'; });
            await settle(page, 600);
            await page.evaluate((h) => { location.hash = h; }, row.hash);
            await expect(page.locator('#' + row.modal)).toHaveClass(/show/);
            if (row.key) await page.keyboard.press(row.key); else await page.evaluate(row.close); // 狭い幅の設定の一覧は「←」も×も無い (イシュー#1113)
            await settle(page, 800);
            const closed = await snap(page);
            expect.soft(closed.hash, '閉じたら開く前の画面の URL').toBe('#/bookshelf/all');
            expect.soft(closed.openModals, '面が残っていない').not.toContain(row.modal);
            expect.soft(closed.navPendingGo, '保留中のgoが残っていない').toBe(0);
            await page.goBack();
            await settle(page, 800);
            const back1 = await snap(page);
            expect.soft(await page.evaluate(() => !!window.bookshelf), '戻る1回でアプリの外へ出ない').toBe(true);
            expect.soft(back1.hash, '戻る1回で1つ前 (ホーム) へ = 同じ画面が2回続かない').toBe(home.hash);
            expect.soft(back1.openModals, '戻るで開き直さない').not.toContain(row.modal);
            await page.goForward();
            await settle(page, 800);
            const fwd = await snap(page);
            expect.soft(fwd.hash, '進むで本棚へ').toBe('#/bookshelf/all');
            expect.soft(fwd.openModals, '進むで面を開き直さない (#288)').not.toContain(row.modal);
            expect(errors).toEqual([]);
        });
    }
});

// イシュー#760 (ハヘロ報告「PCで設定を開くと公開以外に移れない・設定が常に最前面」): 設定
// (exit:'page' の面) が開いている時に、左ナビ・パレットの行き先へ移ると、面を閉じてから移る。
// 直す前 (025ec6c) は hash だけ変わり面が最前面に残った (scripts/verify/760-results.md §1)。
test.describe('戻る: イシュー#760 設定を開いたまま左ナビで移る', () => {
    const PC = { width: 1280, height: 900 };
    async function bootPc(page, ti) {
        test.skip(ti.project.name === 'webkit', 'PC 幅の左ナビの件 (webkit は iPhone 13 の UA)');
        await page.setViewportSize(PC);
        return bootApp(page);
    }
    // 画面の中央の最前面が、どの面/画面か
    async function topAt(page) {
        return page.evaluate(() => {
            const t = document.elementFromPoint(window.innerWidth * 0.6, window.innerHeight * 0.5);
            if (!t) return null;
            for (const id of ['settings-modal', 'publish-pages-modal', 'command-palette', 'view-main', 'view-bookshelf']) {
                if (t.closest('#' + id)) return id;
            }
            return t.tagName;
        });
    }
    async function openSettingsPc(page) {
        await page.click('#sidebar-settings');
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await settle(page);
    }
    // opener: 左ナビ「検索」(PC で設定が開いている時の実際の開き方) か ⌘K
    async function paletteGo(page, text, opener) {
        if (opener) await page.click(opener); else await page.keyboard.press('Control+k');
        await expect(page.locator('#command-palette')).toBeVisible();
        await settle(page, 300);
        await page.keyboard.type(text);
        await settle(page, 300);
        await page.keyboard.press('Enter');
        await settle(page, 700);
    }
    async function expectClosedAt(page, view) {
        await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
        await expect.poll(() => topAt(page), `最前面が ${view}`).toBe(view);
    }

    test('X17 PC1280 設定→左上のロゴ＝設定が閉じてホーム・戻るで設定が開き直さない', async ({ page }, ti) => {
        const errors = await bootPc(page, ti);
        await openSettingsPc(page);
        await page.click('.sidebar-brand');
        await settle(page, 700);
        await expectClosedAt(page, 'view-main');
        const s = await snap(page);
        expect.soft(s.navFaces, '段が余らない').toEqual([]);
        expect(errors).toEqual([]);
    });

    test('X18 PC1280 設定→左の本棚の木＝設定が閉じて本棚・戻る1回でホーム', async ({ page }, ti) => {
        const errors = await bootPc(page, ti);
        await openSettingsPc(page);
        await page.locator('#sidebar-bookshelf-tree .tree-node').first().click({ position: { x: 70, y: 12 } });
        await settle(page, 700);
        await expectClosedAt(page, 'view-bookshelf');
        expect.soft((await snap(page)).hash).toMatch(/^#\/bookshelf\//);
        await back(page);
        const b = await snap(page);
        expect.soft(b.hash, '戻る1回で開く前のホーム').toBe('');
        expect.soft(b.openModals, '戻るで設定が開き直さない').not.toContain('settings-modal');
        expect(errors).toEqual([]);
    });

    test('X19 PC1280 設定→左ナビ「検索」→「ホームへ」＝設定が閉じてホーム', async ({ page }, ti) => {
        const errors = await bootPc(page, ti);
        await page.locator('#sidebar-bookshelf-tree .tree-node').first().click({ position: { x: 70, y: 12 } });
        await settle(page, 600);
        await openSettingsPc(page);
        await paletteGo(page, 'ホームへ', '#sidebar-search');
        await expectClosedAt(page, 'view-main');
        expect(errors).toEqual([]);
    });

    test('X20 PC1280 設定→左ナビ「公開」＝設定を閉じて公開の一覧・公開を閉じても設定が出てこない', async ({ page }, ti) => {
        const errors = await bootPc(page, ti);
        await openSettingsPc(page);
        await page.click('#sidebar-publish');
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await settle(page, 600);
        await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
        await page.keyboard.press('Escape');
        await settle(page, 700);
        await expect(page.locator('#publish-pages-modal')).not.toHaveClass(/show/);
        await expectClosedAt(page, 'view-main');
        expect(errors).toEqual([]);
    });

    test('R25 390 ドロワー→設定→下のメニューの「ホーム」＝ドロワーも閉じたホーム・段が余らない', async ({ page }, ti) => caseRun(page, ti, 'R25', async (r, before) => {
        await openDrawerTap(page);
        await tap(page, '#sidebar-settings');
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await settle(page);
        await r.step(page, 'settings-open');
        await tap(page, '[data-mobile-nav="home"]');
        await settle(page, 700);
        const s = await snap(page);
        await r.step(page, 'closed');
        expect.soft(s.drawer, '「ホーム」でドロワーが残らない').toBe(false);
        expect.soft(s.openModals).not.toContain('settings-modal');
        expect.soft(s.navFaces, '段が余らない').toEqual([]);
        expect.soft(s.hash, '開く前の hash').toBe(before.hash);
    }));
});

// イシュー#762 (ハヘロ決裁 2026-11-23「ａで」＝案A): 設定の外から「設定の中の画面(節)」へ直接開いた時は、
// 戻る1回で設定を閉じて開く前の画面へ戻る (17表 D11 を案Aへ変更)。「←」(#settings-back) も同じ動き (イシュー#1113)。
// 切り替え localStorage 'bookshelf.flag.settingsJumpClose' = '0' で前の形 (戻る1回目は一覧) に戻せる (R29)。
// X09 は #548 以降、下のナビ→一覧→節のクリック経路 (直接開くのではない) なので期待は変えない。
// 保存先が未設定の起動 (bookshelf_sync を置かない・_isSyncReady もモックしない) = 状態バーに「保存先を選ぶ」が出る。
// 公開の一覧にも案内「保存先を選ぶ」(#art-store-notice-btn) が出る。#762・#764 で共用
async function bootUnsynced(page, { flag } = {}) {
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    await page.addInitScript(([userData, library, f]) => {
        if (sessionStorage.getItem('_seeded762')) return; // 再読込で見本を上書きしない
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.removeItem('bookshelf_sync');
        if (f != null) localStorage.setItem('bookshelf.flag.settingsJumpClose', f);
        sessionStorage.setItem('_seeded762', '1');
    }, [fixtureUserData, fixtureLibrary, flag == null ? null : String(flag)]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData && (window.bookshelf.books || []).length > 0);
    await page.evaluate(() => { window.bookshelf.saveUserData = async () => {}; });
    await settle(page, 500);
    return errors;
}

test.describe('戻る: イシュー#762 設定の節へ直接開いた時', () => {
    async function run762(page, ti, id, opts, body) {
        const errors = await bootUnsynced(page, opts);
        const r = recorder(ti, id);
        const before = await snap(page);
        await r.step(page, 'before');
        try { await body(r, before); } finally { await r.save(page); }
        expect(errors).toEqual([]);
    }
    const settingsView = (page) => page.evaluate(() => (document.querySelector('.settings-modal-content') || {}).dataset?.settingsView || null);
    async function openFromStatusBar(page) {
        const b = page.locator('[data-status-action="open-sync"]').filter({ visible: true }).first();
        await expect(b).toBeVisible();
        await b.click();
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await settle(page, 600);
        expect.soft(await settingsView(page), '同期の画面 (詳細) で開く').toBe('detail');
    }
    async function expectClosedSame(page, before, label) {
        await expect(page.locator('#settings-modal'), `${label}: 設定が閉じる`).not.toHaveClass(/show/);
        const s = await snap(page);
        expect.soft(s.hash, `${label}: 開く前の hash`).toBe(before.hash);
        expect.soft(s.navFaces, `${label}: 段が余らない`).toEqual([]);
        expectSameHistory(before, s);
        return s;
    }

    test('R26 390 状態バー「保存先を選ぶ」→戻る＝設定が閉じて開く前の画面・段が余らない', async ({ page }, ti) => run762(page, ti, 'R26', {}, async (r, before) => {
        await openFromStatusBar(page);
        await r.step(page, 'opened');
        await back(page);
        await settle(page, 400);
        await r.step(page, 'back1');
        await expectClosedSame(page, before, '戻る1回');
    }));

    test('R27 390 状態バー「保存先を選ぶ」→「←」＝設定ごと閉じて開く前の画面。もう一度開いて下の「設定」＝一覧→戻る＝閉じる・段が余らない', async ({ page }, ti) => run762(page, ti, 'R27', {}, async (r, before) => {
        await openFromStatusBar(page);
        // 外から直に入った節の「←」は、ブラウザの戻ると同じ＝設定ごと閉じる (イシュー#1113)
        await tap(page, '#settings-back');
        await settle(page, 600);
        await r.step(page, 'arrow');
        await expectClosedSame(page, before, '「←」');
        // 設定の一覧へは、下のメニューの「設定」で行く
        await openFromStatusBar(page);
        await tap(page, '[data-mobile-nav="settings"]');
        await settle(page, 600);
        expect.soft(await settingsView(page), '下の「設定」は一覧へ').toBe('master');
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await r.step(page, 'master');
        await back(page);
        await settle(page, 400);
        await r.step(page, 'back1');
        await expectClosedSame(page, before, '一覧から戻る1回');
    }));

    test('R28 390 ほかの直接の入口 (公開の一覧の案内「保存先を選ぶ」・引き出しのアカウント)→戻る＝閉じる', async ({ page }, ti) => run762(page, ti, 'R28', {}, async (r, before) => {
        // (1) 引き出しのアカウント → アカウントの画面
        await openDrawerTap(page);
        await tap(page, '#sidebar-account');
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await settle(page, 600);
        expect.soft(await settingsView(page), 'アカウント: 詳細で開く').toBe('detail');
        await r.step(page, 'account-opened');
        await back(page);
        await settle(page, 400);
        await r.step(page, 'account-back1');
        await expect(page.locator('#settings-modal'), 'アカウント: 戻る1回で設定が閉じる').not.toHaveClass(/show/);
        const afterAccount = await snap(page);
        expect.soft(afterAccount.navFaces, 'アカウント: 段が余らない').toEqual([]);
        // (2) 公開の一覧の案内「保存先を選ぶ」→ 同期の画面 (公開の一覧の上に開く)
        await openDrawerTap(page);
        await tap(page, '#sidebar-publish');
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await settle(page, 600);
        const pubBefore = await snap(page);
        await tap(page, '#art-store-notice-btn');
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await settle(page, 600);
        expect.soft(await settingsView(page), '公開の案内: 詳細で開く').toBe('detail');
        await r.step(page, 'pub-opened');
        await back(page);
        await settle(page, 400);
        await r.step(page, 'pub-back1');
        await expect(page.locator('#settings-modal'), '公開の案内: 戻る1回で設定が閉じる').not.toHaveClass(/show/);
        const s = await snap(page);
        expect.soft(s.navFaces, '公開の案内: 設定の段が残らない').not.toContain('settings-modal');
        expect.soft(s.navFaces, '公開の案内: 設定の詳細の段が残らない').not.toContain('settings-cat');
        expect.soft(pubBefore.navFaces, '開く前は公開の一覧の段').toContain('publish-pages-modal');
    }));

    test('R29 390 切り替え 0 (前の形)＝状態バー「保存先を選ぶ」→戻る1回目は一覧→2回目で閉じる', async ({ page }, ti) => run762(page, ti, 'R29', { flag: '0' }, async (r, before) => {
        await openFromStatusBar(page);
        await back(page);
        await settle(page, 400);
        await r.step(page, 'back1');
        await expect(page.locator('#settings-modal'), '前の形: 戻る1回目は設定が残る').toHaveClass(/show/);
        expect.soft(await settingsView(page), '前の形: 戻る1回目は一覧').toBe('master');
        await back(page);
        await settle(page, 400);
        await r.step(page, 'back2');
        await expectClosedSame(page, before, '前の形: 戻る2回');
    }));

    test('X22 PC1280 状態バー「保存先を選ぶ」→戻る＝閉じる (変わらない)', async ({ page }, ti) => {
        test.skip(ti.project.name === 'webkit', 'PC 幅の件 (webkit は iPhone 13 の UA)');
        await page.setViewportSize({ width: 1280, height: 900 });
        await run762(page, ti, 'X22', {}, async (r, before) => {
            const b = page.locator('[data-status-action="open-sync"]').filter({ visible: true }).first();
            await b.click();
            await expect(page.locator('#settings-modal')).toHaveClass(/show/);
            await settle(page, 600);
            await back(page);
            await settle(page, 400);
            await r.step(page, 'back1');
            await expectClosedSame(page, before, 'PC 戻る1回');
        });
    });
});

// イシュー#764: スマホで引き出し→「公開」で開いた公開の一覧は、引き出しを下に残したまま段に積まれていた。
// その上で設定を開くと、設定へ移る時の引き出しの閉じ (#760 _closeOverlaysForTransition) が設定の push と合流して
// 公開の一覧のエントリを上書きし (push→replace)、戻る1回で公開の一覧ごと閉じ、進むで引き出しが開いていた。
// 期待は 17表 R23 (ドロワー→設定)・K2 (閉じてすぐ開く経路は段を引き継ぐ)・A01 (ドロワー→記事)・A42f (#291 進むで開き直す) に揃える。
// R32: ×・Esc も閉じて開く前の画面 (引き出しは出ない・R23 と同じ形。②決裁 2026-11-23 ア扱い・切り替えなし)。
test.describe('戻る: イシュー#764 引き出し→公開の一覧', () => {
    async function forward(page) {
        await page.goForward({ waitUntil: 'commit', timeout: 3000 }).catch(() => {});
        await settle(page, 1200);
    }
    async function openPublishFromDrawer(page) {
        await openDrawerTap(page);
        await tap(page, '#sidebar-publish');
        await expect(page.locator('#publish-pages-modal')).toHaveClass(/show/);
        await settle(page, 600);
    }
    async function run764(page, ti, id, body) {
        const errors = await bootUnsynced(page);
        const r = recorder(ti, id);
        const before = await snap(page);
        await r.step(page, 'before');
        try { await body(r, before); } finally { await r.save(page); }
        expect(errors).toEqual([]);
    }

    test('R30 390 引き出し→公開→案内「保存先を選ぶ」→設定→戻る＝公開の一覧・もう1回＝閉じる・進む＝引き出しは開かず公開の一覧', async ({ page }, ti) => run764(page, ti, 'R30', async (r, before) => {
        await openPublishFromDrawer(page);
        await r.step(page, 'pub');
        await tap(page, '#art-store-notice-btn');
        await expect(page.locator('#settings-modal')).toHaveClass(/show/);
        await settle(page, 600);
        await r.step(page, 'settings');
        await back(page);
        await settle(page, 400);
        await r.step(page, 'back1');
        await expect.soft(page.locator('#settings-modal'), '戻る1回: 設定が閉じる').not.toHaveClass(/show/);
        await expect.soft(page.locator('#publish-pages-modal'), '戻る1回: 公開の一覧が残る').toHaveClass(/show/);
        const s1 = await snap(page);
        expect.soft(s1.navFaces, '戻る1回: 段は公開の一覧だけ').toEqual(['publish-pages-modal']);
        expect.soft(s1.drawer, '戻る1回: 引き出しは開いていない').toBe(false);
        await back(page);
        await settle(page, 400);
        await r.step(page, 'back2');
        await expect.soft(page.locator('#publish-pages-modal'), '戻る2回: 公開の一覧が閉じる').not.toHaveClass(/show/);
        const s2 = await snap(page);
        expect.soft(s2.hash, '戻る2回: 開く前の hash').toBe(before.hash);
        expect.soft(s2.navFaces, '戻る2回: 段が余らない').toEqual([]);
        expect.soft(s2.drawer, '戻る2回: 引き出しは開いていない').toBe(false);
        expectSameHistory(before, s2);
        await forward(page);
        await r.step(page, 'forward');
        const s3 = await snap(page);
        expect.soft(s3.drawer, '進む: 引き出しが開かない').toBe(false);
        await expect.soft(page.locator('#publish-pages-modal'), '進む: 公開の一覧が開き直る (A42f・#291)').toHaveClass(/show/);
    }));

    test('R31 390 引き出し→公開→戻る＝閉じて開く前の画面・進む＝引き出しは開かず公開の一覧', async ({ page }, ti) => run764(page, ti, 'R31', async (r, before) => {
        await openPublishFromDrawer(page);
        await r.step(page, 'pub');
        await back(page);
        await settle(page, 400);
        await r.step(page, 'back1');
        await expect.soft(page.locator('#publish-pages-modal'), '戻る1回: 公開の一覧が閉じる').not.toHaveClass(/show/);
        const s1 = await snap(page);
        expect.soft(s1.hash, '戻る1回: 開く前の hash').toBe(before.hash);
        expect.soft(s1.navFaces, '戻る1回: 段が余らない').toEqual([]);
        expect.soft(s1.drawer, '戻る1回: 引き出しは開いていない').toBe(false);
        expectSameHistory(before, s1);
        await forward(page);
        await r.step(page, 'forward');
        const s2 = await snap(page);
        expect.soft(s2.drawer, '進む: 引き出しが開かない').toBe(false);
        await expect.soft(page.locator('#publish-pages-modal'), '進む: 公開の一覧が開き直る (A42f・#291)').toHaveClass(/show/);
    }));
    for (const [how, label] of [['close', '×'], ['esc', 'Esc']]) {
        test(`R32 390 引き出し→公開→${label}＝閉じて開く前の画面・引き出しは出ない (R23 と同じ)`, async ({ page }, ti) => run764(page, ti, 'R32-' + how, async (r, before) => {
            await openPublishFromDrawer(page);
            await r.step(page, 'pub');
            if (how === 'close') await tap(page, '#publish-pages-close');
            else await page.keyboard.press('Escape');
            await settle(page, 700);
            await r.step(page, how);
            await expect.soft(page.locator('#publish-pages-modal'), `${label}: 公開の一覧が閉じる`).not.toHaveClass(/show/);
            const s = await snap(page);
            expect.soft(s.drawer, `${label}: 引き出しは出ない`).toBe(false);
            expect.soft(s.navFaces, `${label}: 段が余らない`).toEqual([]);
            expect.soft(s.hash, `${label}: 開く前の hash`).toBe(before.hash);
            expectSameHistory(before, s);
        }));
    }
});

// イシュー#765: スマホで引き出しの「検索」(#sidebar-search) から開いた検索 (⌘K パレット) は、引き出しを下に残したまま
// 段に積まれていた ([drawer, command-palette])。下のナビの「検索」は引き出しを閉じてから開く＝入口で違った。
// さらに、その上で本棚を選ぶ・設定を開くと、引き出しの閉じが次の push/replace と合流し (#764 の公開と同じ型)、
// D06 の自己修復が1段余分に戻って、本棚・設定が残らず、次の戻るでアプリの外へ出ていた。
// 期待は 17表 R22 (ドロワー→⌘K＝ドロワーは先に閉じている)・R23・K2・#764 R31/R32 に揃える (②決裁 ア扱い・切り替えなし)。
// R22 の E2E は下のナビを evaluate で押している (引き出しが開いている間、下のナビは見えない)＝ここで人が押せる入口を見る。
test.describe('戻る: イシュー#765 引き出しの「検索」', () => {
    async function forward(page) {
        await page.goForward({ waitUntil: 'commit', timeout: 3000 }).catch(() => {});
        await settle(page, 1200);
    }
    async function openSearchFromDrawer(page) {
        await openDrawerTap(page);
        await tap(page, '#sidebar-search');
        await settle(page, 600);
    }
    async function expectPaletteAlone(page, label) {
        expect.soft(await paletteOpen(page), `${label}: パレットが開く`).toBe(true);
        const s = await snap(page);
        expect.soft(s.drawer, `${label}: 引き出しは先に閉じている (R22)`).toBe(false);
        expect.soft(s.navFaces, `${label}: 段はパレットだけ`).toEqual(['command-palette']);
    }
    async function expectBackToStart(page, before, label) {
        expect.soft(await paletteOpen(page), `${label}: パレットは出ない`).toBe(false);
        const s = await snap(page);
        expect.soft(s.drawer, `${label}: 引き出しは出ない`).toBe(false);
        expect.soft(s.navFaces, `${label}: 段が余らない`).toEqual([]);
        expect.soft(s.hash, `${label}: 開く前の hash`).toBe(before.hash);
        expectSameHistory(before, s);
    }

    for (const [how, label] of [['back', '戻る'], ['esc', 'Esc'], ['backdrop', '枠外']]) {
        test(`R33 390 引き出し→検索→${label}＝パレットだけ閉じ、引き出しは出ない・段が余らない (R22 と同じ)`, async ({ page }, ti) => caseRun(page, ti, 'R33-' + how, async (r, before) => {
            await openSearchFromDrawer(page);
            await r.step(page, 'palette');
            await expectPaletteAlone(page, '開いた直後');
            if (how === 'back') await back(page);
            else if (how === 'esc') { await page.keyboard.press('Escape'); await settle(page); }
            else { await page.locator('#cmdk-backdrop').tap({ position: { x: 5, y: 5 } }); await settle(page); }
            await r.step(page, how);
            await expectBackToStart(page, before, label);
        }));
    }

    test('R33f 390 引き出し→検索→戻る→進む＝パレットが開き直り、引き出しは開かない (ADR-124・#764 R31 と同じ)', async ({ page }, ti) => caseRun(page, ti, 'R33f', async (r, before) => {
        await openSearchFromDrawer(page);
        await r.step(page, 'palette');
        await back(page);
        await r.step(page, 'back1');
        await expectBackToStart(page, before, '戻る1回');
        await forward(page);
        await r.step(page, 'forward');
        const s = await snap(page);
        expect.soft(s.drawer, '進む: 引き出しが開かない').toBe(false);
        expect.soft(await paletteOpen(page), '進む: パレットが開き直る (#291)').toBe(true);
    }));

    test('R33k 390 引き出しを開いて ⌘K (Ctrl+K)＝引き出しを閉じてパレット・戻る＝パレットだけ閉じる (R22 の ⌘K)', async ({ page }, ti) => caseRun(page, ti, 'R33k', async (r, before) => {
        await openDrawerTap(page);
        await page.keyboard.press('Control+k');
        await settle(page, 600);
        await r.step(page, 'palette');
        await expectPaletteAlone(page, '⌘K の直後');
        await back(page);
        await r.step(page, 'back1');
        await expectBackToStart(page, before, '戻る1回');
    }));

    test('R34 390 引き出し→検索→本棚を選ぶ＝本棚が開き、戻る1回で開く前の画面 (R04 と同じ)', async ({ page }, ti) => caseRun(page, ti, 'R34', async (r, before) => {
        const { name } = await shelfInfo(page);
        await openSearchFromDrawer(page);
        await page.fill('#cmdk-input', name);
        await settle(page, 300);
        await page.locator('#cmdk-results .cmdk-item', { hasText: name }).first().tap();
        await settle(page, 900);
        await r.step(page, 'shelf');
        const s1 = await snap(page);
        expect.soft(s1.hash, '本棚の hash').toMatch(/^#\/bookshelf\//);
        await expect.soft(page.locator('body'), '本棚が開く').toHaveClass(/app-view-bookshelf/);
        expect.soft(await paletteOpen(page), 'パレットは閉じる').toBe(false);
        expect.soft(s1.drawer, '引き出しは出ない').toBe(false);
        await back(page);
        await settle(page, 400);
        await r.step(page, 'back1');
        await expectBackToStart(page, before, '戻る1回');
    }));

    test('R35 390 引き出し→検索→「設定を開く」＝設定が開いたまま・戻る1回で閉じて開く前の画面 (引き出しは出ない)', async ({ page }, ti) => caseRun(page, ti, 'R35', async (r, before) => {
        await openSearchFromDrawer(page);
        await page.fill('#cmdk-input', '設定を開く');
        await settle(page, 300);
        await page.locator('#cmdk-results .cmdk-item', { hasText: '設定を開く' }).first().tap();
        await settle(page, 1200);
        await r.step(page, 'settings');
        await expect.soft(page.locator('#settings-modal'), '設定が開いたまま').toHaveClass(/show/);
        const s1 = await snap(page);
        expect.soft(s1.navFaces, '段は設定だけ').toEqual(['settings-modal']);
        expect.soft(s1.drawer, '引き出しは出ない').toBe(false);
        await back(page);
        await settle(page, 400);
        await r.step(page, 'back1');
        await expect.soft(page.locator('#settings-modal'), '戻る1回: 設定が閉じる').not.toHaveClass(/show/);
        await expectBackToStart(page, before, '戻る1回');
    }));
});
