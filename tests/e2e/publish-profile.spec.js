// イシュー#808: 「公開の設定」のプロフィールの欄 (自己紹介・SNSリンク) → 保存 → 公開 → ハブの模擬が受けた
// index.html に帯が入り、body に profile が載るかを、画面の操作で確かめる。
// 欄: index.html #pub-profile・動き js/screens/public-profile.js・規則 js/public-profile.js。切り替え bookshelf.flag.pubProfile。
// 公開の結線は tests/e2e/exclude-article-publish.spec.js の boot と同じ形 (ハブの /publish を route で受ける)。
import { test, expect } from './helpers/test-base.js';
import { openArtEditor } from './helpers/art-editor.js';
import { mockSyncReady, stubScheduleSync } from './helpers/sync.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const HUB = 'https://mockhub.test';

async function boot(page, { flag } = {}) {
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    const hub = { publishes: [] };
    await page.route(`${HUB}/**`, async (route) => {
        const url = route.request().url();
        if (url.includes('/publish')) {
            const body = route.request().postDataJSON();
            hub.publishes.push(body);
            return route.fulfill({ json: { ok: true, siteUrl: `${HUB}/public/sid/`, profile: 'saved' } });
        }
        if (url.includes('/usage')) return route.fulfill({ json: { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576 } });
        return route.fulfill({ status: 404, json: {} });
    });
    // 再読込でも残るかを見るため、初めの1回だけ種を置く (2回目以降は端末に残った値をそのまま読む)
    await page.addInitScript(([userData, library, hubBase, flagV]) => {
        if (sessionStorage.getItem('__seed808')) return;
        sessionStorage.setItem('__seed808', '1');
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        if (flagV != null) localStorage.setItem('bookshelf.flag.pubProfile', flagV);
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'local',
            hub: {
                key: 'hk_test', apiBase: hubBase, email: 'test@example.com', plan: 'free',
                publicBase: `${hubBase}/public/sid/`, siteId: 'sid',
                username: 'hahero', bookshelfBase: 'https://bookshelf.asayake.org/hahero/'
            },
            publish: { target: 'hub' }
        }));
    }, [fixtureUserData, fixtureLibrary, HUB, flag == null ? null : flag]);
    await page.goto('index.html');
    await prepare(page);
    return { errors, hub };
}

// 保存先を端末のメモリに置き換える (export() は storage.loadAll() を読む)
async function prepare(page) {
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
    await page.evaluate(([library, notes]) => {
        const mem = new Map();
        mem.set('private/library.json', library);
        mem.set('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }] });
        mem.set('private/bookshelves/all.json', { books: library.books.map(b => b.asin) });
        mem.set('private/notes.json', { notes });
        const adapter = window.bookshelf.storage.adapter;
        adapter.readJSON = async (path) => (mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null);
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); };
        window.bookshelf.flushSync = async () => {};
    }, [JSON.parse(fixtureLibrary), JSON.parse(fixtureUserData).notes]);
    await mockSyncReady(page, true);
    await stubScheduleSync(page);
}

async function openSettings(page) {
    await page.evaluate(() => window.bookshelf.openPublishSettingsModal());
    await expect(page.locator('#publish-settings-modal')).toHaveClass(/show/);
}

async function closeSettings(page) {
    await page.click('#publish-settings-close');
    await expect(page.locator('#publish-settings-modal')).not.toHaveClass(/show/);
}

async function publishOne(page, hub) {
    const id = await page.evaluate(async () => {
        const a = await window.bookshelf.publishArticleStore.create({
            title: 'プロフィールの実測808', sourceShelfId: 'fixall001', blocks: [{ type: 'text', markdown: '本文808' }, { type: 'book', asin: 'B000000001', show: { shortMemo: true, rating: false, longMemo: false } }]
        });
        return a.id;
    });
    await page.evaluate(() => window.bookshelf.openPublishPagesModal());
    await openArtEditor(page, id);
    const before = hub.publishes.length;
    if (await page.locator('#art-mode-edit').isVisible()) await page.locator('#art-mode-edit').click();
    const headerBtn = page.locator('#art-publish-header');
    if (await headerBtn.isVisible()) await headerBtn.click();
    else await page.click('#art-bar-publish');
    await expect(page.locator('#art-publish-modal')).toHaveClass(/show/);
    const go = page.locator('#art-pub-go');
    await expect(go).toBeEnabled();
    await go.click();
    await expect.poll(async () => {
        if (await page.locator('.cfm-box').isVisible()) await page.click('.cfm-ok');
        return hub.publishes.length;
    }).toBeGreaterThan(before);
    await expect(page.locator('.toast-success', { hasText: '公開しました' }).last()).toBeVisible();
    const body = hub.publishes[hub.publishes.length - 1];
    const index = (body.files || []).find(f => f.path === 'index.html');
    return { body, indexHtml: index ? index.content : '' };
}

test.use({ viewport: { width: 1280, height: 800 } });

test('自己紹介とリンクを入れて保存→公開すると、送った index.html に帯が入り profile が送られる・許さない URL は足せない・長すぎる字は打てない・再読込で残る (#808)', async ({ page }) => {
    test.setTimeout(120_000);
    const { errors, hub } = await boot(page);
    await openSettings(page);
    await expect(page.locator('#pub-profile')).toBeVisible();

    // 名義は30字まで (31字目は打てない)
    await page.fill('#setting-public-name', 'あ'.repeat(31));
    await expect(page.locator('#setting-public-name')).toHaveValue('あ'.repeat(30));
    await page.fill('#setting-public-name', 'ハヘロ808');
    await page.locator('#setting-public-name').blur();
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。次に公開すると反映されます。');

    // 自己紹介: 残りの字数・160字を超えて打てない
    await page.fill('#pub-profile-bio', 'い'.repeat(161));
    await expect(page.locator('#pub-profile-bio')).toHaveValue('い'.repeat(160));
    await expect(page.locator('#pub-profile-bio-count')).toHaveText('残り 0 字');
    await page.fill('#pub-profile-bio', '読んだ本の記録<script>x</script>');
    await expect(page.locator('#pub-profile-bio-count')).toHaveText(`残り ${160 - Array.from('読んだ本の記録<script>x</script>').length} 字`);
    await page.locator('#pub-profile-bio').blur();
    await expect(page.locator('#pub-profile-pending')).toBeVisible();

    // 許さない URL は足せない (その場で理由が出る・行は増えない)
    await page.selectOption('#pub-profile-link-kind', 'x');
    for (const bad of ['javascript:alert(1)', 'http://x.com/hahero', 'https://x.com.evil.example/hahero', 'https://x.com@evil.example/hahero']) {
        await page.fill('#pub-profile-link-url', bad);
        await expect(page.locator('#pub-profile-link-msg')).toHaveClass(/is-bad/);
        await page.click('#pub-profile-link-add');
        await expect(page.locator('.pub-profile-link-row')).toHaveCount(0);
    }
    // ID だけでも足せる (URL に組み直す)
    await page.fill('#pub-profile-link-url', '@hahero_x');
    await expect(page.locator('#pub-profile-link-msg')).toHaveText('使えます: https://x.com/hahero_x');
    await page.click('#pub-profile-link-add');
    await expect(page.locator('.pub-profile-link-row')).toHaveCount(1);
    await page.selectOption('#pub-profile-link-kind', 'web');
    await page.fill('#pub-profile-link-url', 'https://example.com/me?utm=1');
    await page.click('#pub-profile-link-add');
    await expect(page.locator('.pub-profile-link-row')).toHaveCount(2);
    await expect(page.locator('#pub-profile-link-count')).toHaveText('2 / 5 件');

    // 保存は saveUserData を通って settings.publicProfile に載る
    await expect.poll(() => page.evaluate(() => JSON.stringify(window.bookshelf.userData.settings.publicProfile.links)))
        .toBe(JSON.stringify([{ kind: 'x', url: 'https://x.com/hahero_x' }, { kind: 'web', url: 'https://example.com/me' }]));

    // 再読込で残る
    await page.reload();
    await prepare(page);
    await openSettings(page);
    await expect(page.locator('#pub-profile-bio')).toHaveValue('読んだ本の記録<script>x</script>');
    await expect(page.locator('.pub-profile-link-row')).toHaveCount(2);
    await expect(page.locator('#setting-public-name')).toHaveValue('ハヘロ808');
    await closeSettings(page);

    // 公開: index.html に帯が入る (生のタグは出ない)・profile が送られる
    const { body, indexHtml } = await publishOne(page, hub);
    expect(body.profile).toEqual({ displayName: 'ハヘロ808' });
    expect(indexHtml).toContain('class="pp-band"');
    expect(indexHtml).toContain('href="https://x.com/hahero_x"');
    expect(indexHtml).toContain('href="https://example.com/me"');
    expect(indexHtml).toContain('読んだ本の記録&lt;script&gt;x&lt;/script&gt;');
    expect(indexHtml).not.toContain('<script>x</script>');

    // 公開した後は「まだ公開に反映していません」が消える
    await page.keyboard.press('Escape');
    await openSettings(page);
    await expect(page.locator('#pub-profile-pending')).toBeHidden();
    expect(errors).toEqual([]);
});

test('切り替え bookshelf.flag.pubProfile=0 なら欄が出ず、公開に帯も profile も載らない (#808)', async ({ page }) => {
    test.setTimeout(120_000);
    const { errors, hub } = await boot(page, { flag: '0' });
    await page.evaluate(() => {
        window.bookshelf.userData.settings.publicProfile = { bio: '出ない自己紹介', links: [{ kind: 'x', url: 'https://x.com/hidden808' }] };
    });
    await openSettings(page);
    await expect(page.locator('#pub-profile')).toBeHidden();
    await closeSettings(page);
    const { body, indexHtml } = await publishOne(page, hub);
    expect(body.profile).toBeUndefined();
    expect(indexHtml).not.toContain('pp-band');
    expect(indexHtml).not.toContain('出ない自己紹介');
    expect(errors).toEqual([]);
});

for (const vp of [{ width: 390, height: 844, name: '390px' }, { width: 1280, height: 800, name: 'PC' }]) {
    test(`${vp.name}: プロフィールの欄は公開名義と左右の端が揃い、はみ出さない (#808)`, async ({ page }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await boot(page);
        await openSettings(page);
        await page.locator('#pub-profile').scrollIntoViewIfNeeded();
        const box = async (sel) => page.locator(sel).boundingBox();
        const name = await box('#setting-public-name');
        for (const sel of ['#pub-profile-bio', '#pub-profile-link-kind', '#pub-profile-link-url']) {
            const b = await box(sel);
            expect(Math.abs(b.x - name.x), `${sel} の左端`).toBeLessThanOrEqual(1);
            expect(Math.abs((b.x + b.width) - (name.x + name.width)), `${sel} の右端`).toBeLessThanOrEqual(1);
        }
        const sw = await page.evaluate(() => document.documentElement.scrollWidth);
        expect(sw).toBeLessThanOrEqual(vp.width);
        const add = await box('#pub-profile-link-add');
        expect(add.height).toBeGreaterThanOrEqual(44);
    });
}
