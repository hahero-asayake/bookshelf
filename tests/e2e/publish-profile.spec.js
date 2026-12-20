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

// イシュー#896: この spec は今の道 (切り替え pubPerArticle '0'＝公開中の全記事を出し直す) の期待を守る。
// 記事ごとの道 ('1'・既定) の期待は tests/e2e/publish-independent-896.spec.js 側で見る。
test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pubPerArticle', '0'); } catch (_) { /* noop */ } });
});

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const HUB = 'https://mockhub.test';

async function boot(page, { flag, avatarFlag, look, reflect, publish } = {}) {
    const errors = [];
    page.on('pageerror', (err) => errors.push(String(err)));
    const hub = { publishes: [] };
    await page.route(`${HUB}/**`, async (route) => {
        const url = route.request().url();
        if (url.includes('/publish') && route.request().method() === 'POST') {
            const body = route.request().postDataJSON();
            hub.publishes.push(body);
            return route.fulfill({ json: { ok: true, siteUrl: `${HUB}/public/sid/`, profile: 'saved' } });
        }
        if (url.includes('/usage')) return route.fulfill({ json: { plan: 'free', usedBytes: 0, quotaBytes: 100 * 1048576 } });
        return route.fulfill({ status: 404, json: {} });
    });
    // 再読込でも残るかを見るため、初めの1回だけ種を置く (2回目以降は端末に残った値をそのまま読む)
    await page.addInitScript(([userData, library, hubBase, flagV, avFlagV, lookV, reflectV, publishV]) => {
        if (sessionStorage.getItem('__seed808')) return;
        sessionStorage.setItem('__seed808', '1');
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        if (flagV != null) localStorage.setItem('bookshelf.flag.pubProfile', flagV);
        if (avFlagV != null) localStorage.setItem('bookshelf.flag.pubAvatar', avFlagV);
        // イシュー#816: 箱の見た目 (pubSettingsLook) と自分のページだけの反映 (pubPageReflect) の切り替え
        if (lookV != null) localStorage.setItem('bookshelf.flag.pubSettingsLook', lookV);
        if (reflectV != null) localStorage.setItem('bookshelf.flag.pubPageReflect', reflectV);
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'local',
            hub: {
                key: 'hk_test', apiBase: hubBase, email: 'test@example.com', plan: 'free',
                publicBase: `${hubBase}/public/sid/`, siteId: 'sid',
                username: 'hahero', bookshelfBase: 'https://bookshelf.asayake.org/hahero/'
            },
            publish: publishV || { target: 'hub' },
            ...(publishV && publishV.target === 'github' ? { github: { token: 'ghu_test816', login: 'hahero' } } : {})
        }));
    }, [fixtureUserData, fixtureLibrary, HUB, flag == null ? null : flag, avatarFlag == null ? null : avatarFlag, look == null ? null : look, reflect == null ? null : reflect, publish || null]);
    await page.goto('index.html');
    await prepare(page);
    return { errors, hub };
}

// 保存先を端末のメモリに置き換える (export() は storage.loadAll() を読む)
async function prepare(page) {
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
    await page.evaluate(() => { window.HubAuth.renderSignInButton = () => {}; });
    await page.evaluate(([library, notes]) => {
        // private/publish/ の書き込みは sessionStorage にも写す＝再読込の後も残る (#814 E1)
        const KEEP = '__mem814';
        const kept = JSON.parse(sessionStorage.getItem(KEEP) || '{}');
        const keep = (path, data) => {
            if (!path.startsWith('private/publish/')) return;
            const all = JSON.parse(sessionStorage.getItem(KEEP) || '{}');
            if (data === undefined) delete all[path]; else all[path] = data;
            sessionStorage.setItem(KEEP, JSON.stringify(all));
        };
        const mem = new Map(Object.entries(kept));
        mem.set('private/library.json', library);
        mem.set('private/bookshelves.json', { bookshelves: [{ internalId: 'fixall001', slug: 'all', name: 'すべて', isSpecial: true }] });
        mem.set('private/bookshelves/all.json', { books: library.books.map(b => b.asin) });
        mem.set('private/notes.json', { notes });
        const adapter = window.bookshelf.storage.adapter;
        // イシュー#862: window.__failRead に入れた道は「読めない」(例外) にする＝保存先の読みの失敗を経路のまま起こす
        adapter.readJSON = async (path) => {
            if (window.__failRead && window.__failRead.has(path)) throw new Error(`読めない (模擬): ${path}`);
            return mem.has(path) ? JSON.parse(JSON.stringify(mem.get(path))) : null;
        };
        adapter.writeJSON = async (path, data) => { mem.set(path, JSON.parse(JSON.stringify(data))); keep(path, data); };
        adapter.deleteFile = async (path) => { mem.delete(path); keep(path, undefined); };
        window.__mem814 = mem;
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
    // #817 案C (既定) は頭の「← 公開の一覧」が閉じる道 (閉じるボタンと同じ Surface の exit)。'0' の今の形は ×
    const back = page.locator('#pub-look-back');
    if (await back.isVisible()) await back.click();
    else await page.click('#publish-settings-close');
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
    // 今の形 (#816 の切り替え2つを切る) で #808 の流れを確かめる。新しい形は下の #816 の test
    const { errors, hub } = await boot(page, { look: '0', reflect: '0' });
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
    // #814: アイコンの切り替えが入っている時は、アイコンが無ければ avatar:null を送る (ハブが avatar_v を空にする)
    // #959: 自己紹介・リンクもハブへ送る (PublicProfile.normalize の後の値・リンクは kind と url だけ)
    expect(body.profile).toEqual({ displayName: 'ハヘロ808', avatar: null, bio: '読んだ本の記録<script>x</script>', links: [{ kind: 'x', url: 'https://x.com/hahero_x' }, { kind: 'web', url: 'https://example.com/me' }] });
    expect(indexHtml).toContain('class="pp-band"');
    expect(indexHtml).toContain('href="https://x.com/hahero_x"');
    expect(indexHtml).toContain('href="https://example.com/me"');
    expect(indexHtml).toContain('読んだ本の記録&lt;script&gt;x&lt;/script&gt;');
    expect(indexHtml).not.toContain('<script>x</script>');

    // 公開した後は「公開に未反映」が消える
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
        await boot(page, { look: '0' });   // 今の形 (縦に並ぶ種類・URL)。新しい形の揃いは #816 の test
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

// ===== イシュー#814: アイコンの画像 (index.html #pub-avatar・js/screens/public-profile.js の _pubAvatar*) =====

// 端末の canvas で w×h の PNG を作る (左半分と右半分で色を変える＝中央を切ったかが分かる)
async function makePng(page, w, h) {
    const b64 = await page.evaluate(([w, h]) => {
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const x = c.getContext('2d');
        x.fillStyle = '#ff0000'; x.fillRect(0, 0, w / 2, h);
        x.fillStyle = '#0000ff'; x.fillRect(w / 2, 0, w / 2, h);
        return c.toDataURL('image/png').split(',')[1];
    }, [w, h]);
    return Buffer.from(b64, 'base64');
}

async function pickAvatar(page, file) {
    // #817 案C (既定) は円 (カメラの印) を押して選ぶ。'0' の今の形は［画像を選ぶ］
    const circle = page.locator('#pub-look-circle');
    const chooser = page.waitForEvent('filechooser');
    if (await circle.isVisible()) await circle.click();
    else await page.click('#pub-avatar-pick');
    await (await chooser).setFiles(file);
}

const readAvatarJson = (page) => page.evaluate(() => {
    const a = window.__mem814.get('private/publish/avatar.json');
    if (!a) return null;
    const bin = atob(a.png);
    const u32 = (o) => ((bin.charCodeAt(o) << 24) >>> 0) + (bin.charCodeAt(o + 1) << 16) + (bin.charCodeAt(o + 2) << 8) + bin.charCodeAt(o + 3);
    return { v: a.v, size: a.size, w: u32(16), h: u32(20), sig: bin.slice(1, 4), bytes: bin.length };
});

test('アイコン: 400×200 を選ぶと1操作で見本と保存の文が出て avatar.json が 256×256 の PNG・再読込で残る・公開で送る・外すと次の公開で消える (#814 E1・E3・E4)', async ({ page }) => {
    test.setTimeout(150_000);
    const { errors, hub } = await boot(page, { look: '0', reflect: '0' });   // 今の形 (#816 の切り替えを切る)
    await openSettings(page);
    await expect(page.locator('#pub-avatar')).toBeVisible();
    await expect(page.locator('#pub-avatar-preview')).toHaveAttribute('data-state', 'initial');
    await expect(page.locator('#pub-avatar-del')).toBeHidden();
    // 自分のページを開く (ハブにログイン済み・公開先の URL が分かる)
    const open = page.locator('#pub-profile-open');
    await expect(open).toBeVisible();
    await expect(open).toHaveAttribute('href', 'https://bookshelf.asayake.org/hahero/');
    await expect(open).toHaveAttribute('target', '_blank');

    // ① ② 選ぶ1操作で見本 (img) と保存の文
    await pickAvatar(page, { name: 'wide.png', mimeType: 'image/png', buffer: await makePng(page, 400, 200) });
    await expect(page.locator('#pub-avatar-preview img')).toBeVisible();
    await expect(page.locator('#pub-avatar-msg')).toHaveText('保存しました。次に公開すると反映されます。');
    await expect(page.locator('#pub-avatar-del')).toBeVisible();
    await expect(page.locator('#pub-profile-pending')).toBeVisible();
    // E3: 256×256 の PNG・版は16進8桁
    await expect.poll(() => readAvatarJson(page)).toMatchObject({ size: 256, w: 256, h: 256, sig: 'PNG' });
    const saved = await readAvatarJson(page);
    expect(saved.v).toMatch(/^[0-9a-f]{8}$/);
    // 中央を正方形に切った: 左端は赤・右端は青 (400×200 の中央 200×200 も左右に分かれる)
    const px = await page.evaluate(async () => {
        const img = document.querySelector('#pub-avatar-preview img');
        await img.decode();
        const c = document.createElement('canvas'); c.width = 256; c.height = 256;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0);
        return [Array.from(x.getImageData(10, 128, 1, 1).data), Array.from(x.getImageData(245, 128, 1, 1).data)];
    });
    expect(px[0][0]).toBeGreaterThan(200); expect(px[0][2]).toBeLessThan(50);
    expect(px[1][2]).toBeGreaterThan(200); expect(px[1][0]).toBeLessThan(50);

    // E1: 再読込で見本が残る
    await page.reload();
    await prepare(page);
    await openSettings(page);
    await expect(page.locator('#pub-avatar-preview img')).toBeVisible();
    await closeSettings(page);

    // E4: 公開で profile.avatar と avatar-<v>.png・index.html に img・記事の頁に書き手の行
    const first = await publishOne(page, hub);
    expect(first.body.profile.avatar).toBe(saved.v);
    const file = (first.body.files || []).find(f => f.path === `avatar-${saved.v}.png`);
    expect(file && file.encoding).toBe('base64');
    expect(first.indexHtml).toContain(`<img class="pp-avatar" src="avatar-${saved.v}.png"`);
    expect((first.body.files || []).some(f => typeof f.content === 'string' && f.content.includes('class="pp-byline"'))).toBe(true);

    // ③ 外すは1操作 (確認の箱なし) → 見本は頭文字・avatar.json なし
    await page.keyboard.press('Escape');
    await openSettings(page);
    await page.click('#pub-avatar-del');
    await expect(page.locator('#pub-avatar-msg')).toHaveText('外しました。次に公開すると反映されます。');
    await expect(page.locator('#pub-avatar-preview')).toHaveAttribute('data-state', 'initial');
    await expect(page.locator('.cfm-box')).toBeHidden();
    expect(await readAvatarJson(page)).toBeNull();
    await expect(page.locator('#pub-profile-pending')).toBeVisible();
    await closeSettings(page);

    const second = await publishOne(page, hub);
    expect(second.body.profile.avatar).toBeNull();
    expect((second.body.files || []).some(f => /^avatar-/.test(f.path))).toBe(false);
    expect(second.indexHtml).not.toContain('<img class="pp-avatar"');
    expect(errors).toEqual([]);
});

test('アイコン: 文字のファイルを .png にした物は理由が出て何も保存されない (#814 ④)', async ({ page }) => {
    const { errors } = await boot(page);
    await openSettings(page);
    await pickAvatar(page, { name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('<html>not a png</html>') });
    await expect(page.locator('#pub-avatar-msg')).toHaveText('この画像は読めません。PNG・JPEG・WebP・GIF が使えます。');
    await expect(page.locator('#pub-avatar-msg')).toHaveClass(/is-bad/);
    expect(await readAvatarJson(page)).toBeNull();
    await expect(page.locator('#pub-avatar-preview')).toHaveAttribute('data-state', 'initial');
    expect(errors).toEqual([]);
});

test('アイコン: 切り替え bookshelf.flag.pubAvatar=0 なら行が出ない (#814)', async ({ page }) => {
    await boot(page, { avatarFlag: '0' });
    await openSettings(page);
    await expect(page.locator('#pub-profile')).toBeVisible();
    await expect(page.locator('#pub-avatar')).toBeHidden();
});

test('390px: アイコンの行は見本とボタンの縦の中心が揃い (±1px)・ボタンは 44px・はみ出さない (#814 ⑤)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // ［画像を選ぶ］のある #814 の形 (見た目 0)。案C の円と［外す］の揃いは #817 ④
    await boot(page, { look: '0' });
    await openSettings(page);
    await pickAvatar(page, { name: 'sq.png', mimeType: 'image/png', buffer: await makePng(page, 300, 300) });
    await expect(page.locator('#pub-avatar-del')).toBeVisible();
    await page.locator('#pub-avatar').scrollIntoViewIfNeeded();
    const box = async (sel) => page.locator(sel).boundingBox();
    const pv = await box('#pub-avatar-preview');
    const mid = (b) => b.y + b.height / 2;
    for (const sel of ['#pub-avatar-pick', '#pub-avatar-del']) {
        const b = await box(sel);
        expect(Math.abs(mid(b) - mid(pv)), `${sel} の縦の中心`).toBeLessThanOrEqual(1);
        expect(b.height, `${sel} の高さ`).toBeGreaterThanOrEqual(44);
    }
    const name = await box('#setting-public-name');
    expect(Math.abs(pv.x - name.x), '見本の左端').toBeLessThanOrEqual(1);
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(sw).toBeLessThanOrEqual(390);
});

// ===== イシュー#816: 自分のページだけの反映 (帯 #pub-reflect-bar)・箱の見た目 (.pub-look)。切り替え pubPageReflect・pubSettingsLook =====

async function reflect(page, hub) {
    const before = hub ? hub.publishes.length : 0;
    await expect(page.locator('#pub-reflect-btn')).toBeVisible();
    await page.click('#pub-reflect-btn');
    await expect(page.locator('#pub-reflect-state')).toHaveText('反映しました');
    if (!hub) return null;
    expect(hub.publishes.length).toBe(before + 1);
    return hub.publishes[hub.publishes.length - 1];
}

const articleBuiltAt = (page) => page.evaluate(async () => (await window.bookshelf.publishArticleStore.load()).map(a => [a.id, a.lastBuiltAt]));

test('[今の道] 名前・自己紹介・リンク・色を入れて「自分のページに反映」→送るのは index.html だけ・deleteMissing=false・索引なし・記事の lastBuiltAt は変わらない。後の記事の公開は今どおり全部を送る (#816 ①)', async ({ page }) => {
    test.setTimeout(150_000);
    const { errors, hub } = await boot(page);
    // 先に記事を1本公開しておく (記事の頁が既にある状態)
    const first = await publishOne(page, hub);
    expect(first.body.deleteMissing).toBe(true);
    const builtBefore = await articleBuiltAt(page);
    expect(builtBefore.every(([, t]) => t)).toBe(true);
    await page.keyboard.press('Escape');
    await openSettings(page);
    // 既定は #817 の案C (pubSettingsLook)＝PC (1280) は頭の右に「自分のページに反映」・未反映の知らせは題の下の行
    await expect(page.locator('#publish-settings-modal')).toHaveClass(/pub-look/);
    await expect(page.locator('#pub-look-hd-r #pub-reflect-btn')).toBeVisible();
    await expect(page.locator('#pub-look-top #pub-reflect-state')).toHaveText('自分のページは最新です');
    await expect(page.locator('#pub-profile-pending')).toBeHidden();

    await page.fill('#setting-public-name', 'ハヘロ816');
    await page.locator('#setting-public-name').blur();
    await page.fill('#pub-profile-bio', '反映だけの確かめ816');
    await page.locator('#pub-profile-bio').blur();
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    // 案C: ID だけを入れた時だけ種類を選ぶ行が出る
    await page.fill('#pub-profile-link-url', '@hahero816');
    await expect(page.locator('#pub-look-kindrow')).toBeVisible();
    await page.selectOption('#pub-profile-link-kind', 'x');
    await page.click('#pub-profile-link-add');
    await expect(page.locator('.pub-profile-link-row')).toHaveCount(1);
    // 色 (本棚トップの配色) を今と違う物に
    await page.click('#art-site-theme-toggle');
    const other = page.locator('#art-site-theme-list [data-site-theme-color]:not([aria-checked="true"]):not([disabled])').first();
    const picked = await other.getAttribute('data-site-theme-color');
    await other.click();
    // 案C は保存の知らせを題の下の1行へまとめる (#820)＝色の箱の中には出ない
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    await expect(page.locator('#art-site-theme-hint')).toBeHidden();
    await expect(page.locator('#pub-reflect-bar')).toHaveClass(/is-pending/);
    await expect(page.locator('#pub-reflect-state')).toContainText('まだ出ていない変更があります');

    const body = await reflect(page, hub);
    expect(body.files.map(f => f.path)).toEqual(['index.html']);
    expect(body.deleteMissing).toBe(false);
    expect('index' in body).toBe(false);
    expect(body.profile).toEqual({ displayName: 'ハヘロ816', avatar: null, bio: '反映だけの確かめ816', links: [{ kind: 'x', url: 'https://x.com/hahero816' }] });
    const html = body.files[0].content;
    expect(html).toContain('反映だけの確かめ816');
    expect(html).toContain('href="https://x.com/hahero816"');
    // 名義は profile で送る (index.html の題は保存先の settings から作る＝この模擬では scheduleSync を止めているので確かめない)
    expect(html).toContain(`data-color="${picked}"`);
    await expect(page.locator('#pub-reflect-bar')).not.toHaveClass(/is-pending/);
    await expect(page.locator('#pub-reflect-open')).toHaveAttribute('href', /^https:\/\//);
    expect(await articleBuiltAt(page)).toEqual(builtBefore);

    // 名義だけを変えても未反映になる (名義も数える)
    await page.fill('#setting-public-name', 'ハヘロ816b');
    await page.locator('#setting-public-name').blur();
    await expect(page.locator('#pub-reflect-bar')).toHaveClass(/is-pending/);

    // その後の記事の公開は今どおり deleteMissing=true で記事の頁も送る
    await closeSettings(page);
    const second = await publishOne(page, hub);
    expect(second.body.deleteMissing).toBe(true);
    expect(second.body.files.some(f => f.path !== 'index.html' && f.path.endsWith('/index.html'))).toBe(true);
    expect(Array.isArray(second.body.index)).toBe(true);
    expect(errors).toEqual([]);
});

test('[今の道] アイコンを新しくして反映すると、送るのは index.html と avatar-<版>.png だけ (#816 ②)', async ({ page }) => {
    test.setTimeout(120_000);
    const { errors, hub } = await boot(page);
    await openSettings(page);
    await pickAvatar(page, { name: 'a.png', mimeType: 'image/png', buffer: await makePng(page, 300, 300) });
    // 案C は保存の知らせを題の下の1行へまとめる (#820)＝アイコンの下は空
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    await expect(page.locator('#pub-avatar-msg')).toHaveText('');
    await expect(page.locator('#pub-reflect-bar')).toHaveClass(/is-pending/);
    const body = await reflect(page, hub);
    const v = body.profile.avatar;
    expect(v).toMatch(/^[0-9a-f]{8}$/);
    expect(body.files.map(f => f.path).sort()).toEqual([`avatar-${v}.png`, 'index.html']);
    expect(body.deleteMissing).toBe(false);
    expect('index' in body).toBe(false);
    expect(errors).toEqual([]);
});

// ===== イシュー#862: アイコン (avatar.json) を読めずにアイコンなしで出した時の知らせ =====
const AVATAR_FAILED_PUBLISH = 'アイコンを読めず、なしで公開しました。もう一度公開すると戻ります。';
const AVATAR_FAILED_REFLECT = '反映しました。アイコンは読めず、なしで出しています。';

async function saveAvatarThenFailRead(page) {
    await openSettings(page);
    await pickAvatar(page, { name: 'a.png', mimeType: 'image/png', buffer: await makePng(page, 300, 300) });
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    expect(await readAvatarJson(page)).not.toBeNull();
    // 保存は済んだ。ここから先の avatar.json の読みだけを失敗させる
    await page.evaluate(() => { window.__failRead = new Set(['private/publish/avatar.json']); });
}

test('記事の公開でアイコンを読めなかった時は warn の知らせが1本出て、アイコンなし (avatar:null) で公開は成功する (#862 ①)', async ({ page }) => {
    test.setTimeout(150_000);
    const { errors, hub } = await boot(page);
    await saveAvatarThenFailRead(page);
    await closeSettings(page);
    const { body, indexHtml } = await publishOne(page, hub);
    await expect(page.locator('.toast-warn', { hasText: AVATAR_FAILED_PUBLISH })).toBeVisible();
    await expect(page.locator('.toast-warn', { hasText: AVATAR_FAILED_PUBLISH })).toHaveCount(1);
    expect(body.profile.avatar).toBeNull();
    expect((body.files || []).some(f => /^avatar-/.test(f.path))).toBe(false);
    expect(indexHtml).not.toContain('<img class="pp-avatar"');
    // 読めるに戻すと、次の公開でアイコンが戻り、知らせは出ない (前の知らせが消えるのを待ってから公開する)
    await expect(page.locator('.toast-warn', { hasText: AVATAR_FAILED_PUBLISH })).toHaveCount(0, { timeout: 15_000 });
    await page.evaluate(() => { window.__failRead = new Set(); });
    await page.keyboard.press('Escape');
    const again = await publishOne(page, hub);
    expect(again.body.profile.avatar).toMatch(/^[0-9a-f]{8}$/);
    await expect(page.locator('.toast-warn', { hasText: AVATAR_FAILED_PUBLISH })).toHaveCount(0);
    expect(errors).toEqual([]);
});

test('[今の道] ［自分のページに反映］でアイコンを読めなかった時は題の下の1行で知らせ、toast は出さない (#862 ②)', async ({ page }) => {
    test.setTimeout(120_000);
    const { errors, hub } = await boot(page);
    await saveAvatarThenFailRead(page);
    const before = hub.publishes.length;
    await expect(page.locator('#pub-reflect-btn')).toBeVisible();
    await page.click('#pub-reflect-btn');
    await expect(page.locator('#pub-look-top #pub-reflect-state', { hasText: AVATAR_FAILED_REFLECT })).toBeVisible();
    expect(hub.publishes.length).toBe(before + 1);
    const body = hub.publishes[hub.publishes.length - 1];
    expect(body.profile.avatar).toBeNull();
    expect(body.files.map(f => f.path)).toEqual(['index.html']);
    await expect(page.locator('.toast-warn', { hasText: 'アイコン' })).toHaveCount(0);
    await expect(page.locator('.toast', { hasText: AVATAR_FAILED_PUBLISH })).toHaveCount(0);
    // 読めるに戻してもう一度押すと、いつもの「反映しました」に戻る
    await page.evaluate(() => { window.__failRead = new Set(); });
    await page.click('#pub-reflect-btn');
    await expect(page.locator('#pub-reflect-state')).toHaveText('反映しました');
    expect(hub.publishes[hub.publishes.length - 1].profile.avatar).toMatch(/^[0-9a-f]{8}$/);
    expect(errors).toEqual([]);
});

// ===== イシュー#862: 記事の頁の末尾の「この記事を書いた人」の箱 =====
test('公開で送った記事の頁の末尾に「この記事を書いた人」の箱 (名前・自己紹介・件数)。390 と 1280 で本文の列の端に揃い・はみ出さず・行は 44px 以上 (#862 ③)', async ({ page }) => {
    test.setTimeout(150_000);
    const { errors, hub } = await boot(page);
    await openSettings(page);
    await page.fill('#pub-profile-bio', '本と記事の確かめ862。長めの自己紹介を書いて、3行で切れるかも見る。'.repeat(3));
    await page.locator('#pub-profile-bio').blur();
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    await pickAvatar(page, { name: 'a.png', mimeType: 'image/png', buffer: await makePng(page, 300, 300) });
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    await closeSettings(page);
    const { body } = await publishOne(page, hub);
    const art = (body.files || []).find(f => f.path !== 'index.html' && f.path.endsWith('/index.html'));
    expect(art).toBeTruthy();
    expect(art.content).toContain('class="pp-author"');
    // 記事の頁の名義は保存先の settings から作る (この模擬では題の下の書き手の行と同じ名前になるかを見る)
    const name = (art.content.match(/<span class="pp-byline-name">([^<]*)<\/span>/) || [])[1];
    expect(name).toBeTruthy();
    expect(art.content).toContain(`<span class="pp-author-name">${name}</span>`);
    expect(art.content).toContain('本と記事の確かめ862');
    expect(art.content).toContain(`${name} の本棚（記事 1件）を見る ›`);
    expect(art.content).not.toContain('<!--pp-author-count-->');
    const idx = (body.files || []).find(f => f.path === 'index.html');
    expect(idx.content).not.toContain('pp-author');
    expect(errors).toEqual([]);

    // 送った HTML を別の頁で描いて座標を見る (アイコンの ../avatar-*.png はここでは読めない＝枠の大きさで見る)
    const view = await page.context().newPage();
    for (const w of [390, 1280]) {
        await view.setViewportSize({ width: w, height: 900 });
        await view.setContent(art.content);
        const box = view.locator('aside.pp-author');
        await box.scrollIntoViewIfNeeded();
        await expect(box).toBeVisible();
        const m = await view.evaluate(() => {
            const r = (el) => el.getBoundingClientRect();
            const a = document.querySelector('aside.pp-author');
            const h1 = document.querySelector('article h1');
            const av = a.querySelector('.pp-author-av');
            const txt = a.querySelector('.pp-author-txt');
            const bio = a.querySelector('.pp-author-bio');
            const lh = parseFloat(getComputedStyle(bio).lineHeight) || 12 * 1.6;
            return {
                box: [r(a).left, r(a).right], col: [r(h1).left, r(h1).right],
                av: r(av), txt: r(txt), bioH: r(bio).height, lh,
                rows: [...a.querySelectorAll('a.pp-author-row')].map(e => r(e).height),
                scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth,
                last: a.parentElement.lastElementChild === a && a.parentElement.tagName === 'ARTICLE'
            };
        });
        expect(m.last).toBe(true);
        expect(Math.abs(m.box[0] - m.col[0])).toBeLessThanOrEqual(1);
        expect(Math.abs(m.box[1] - m.col[1])).toBeLessThanOrEqual(1);
        expect(Math.round(m.av.width)).toBe(56);
        expect(Math.abs((m.av.top + m.av.height / 2) - (m.txt.top + m.txt.height / 2))).toBeLessThanOrEqual(1);
        expect(m.bioH).toBeLessThanOrEqual(m.lh * 3 + 1);
        expect(m.rows).toHaveLength(2);
        for (const h of m.rows) expect(h).toBeGreaterThanOrEqual(44);
        expect(m.scrollW).toBeLessThanOrEqual(m.clientW);
        if (process.env.PP862_SHOT_DIR) await box.screenshot({ path: `${process.env.PP862_SHOT_DIR}/author-box-${w}.png` });
    }
    await view.close();
});

test('[今の道] 記事が0本の人も、自分のページだけを出せる (#816 ③)', async ({ page }) => {
    test.setTimeout(120_000);
    const { errors, hub } = await boot(page);
    expect(await page.evaluate(async () => (await window.bookshelf.publishArticleStore.load()).length)).toBe(0);
    await openSettings(page);
    await page.fill('#pub-profile-bio', 'まだ記事はありません816');
    await page.locator('#pub-profile-bio').blur();
    const body = await reflect(page, hub);
    expect(body.files.map(f => f.path)).toEqual(['index.html']);
    expect(body.files[0].content).toContain('まだ記事はありません816');
    expect(body.deleteMissing).toBe(false);
    expect(errors).toEqual([]);
});

test('公開先が GitHub の時は、一覧を取らず削除なしで index.html だけを1 commit にする (#816 ④)', async ({ page }) => {
    test.setTimeout(120_000);
    await page.addInitScript(() => localStorage.setItem('bookshelf.flag.pushGithub', '0')); // 今の道を見る (#973 で GitHub の既定が push の道になった)
    const { errors } = await boot(page, { publish: { target: 'github', owner: 'hahero', repo: 'pub816', branch: 'main' } });
    // 公開先の adapter (GitHubAdapter の別インスタンス) の書き口を控える。exporter から先は本物の経路
    await page.evaluate(() => {
        const P = window.GitHubAdapter.prototype;
        const gh = window.__gh816 = { entries: [], deletes: [], commits: 0, lists: 0 };
        P.listFiles = async function () { gh.lists++; return ['index.html', 'p1/index.html']; };
        P.listDirs = async function () { gh.lists++; return []; };
        P.beginBatch = function () {};
        P.addBatchEntry = function (path) { gh.entries.push(path); };
        P.addBatchDelete = function (path) { gh.deletes.push(path); };
        P.commitBatch = async function () { gh.commits++; };
    });
    await openSettings(page);
    await page.fill('#pub-profile-bio', 'GitHub の反映816');
    await page.locator('#pub-profile-bio').blur();
    await reflect(page, null);
    const gh = await page.evaluate(() => window.__gh816);
    expect(gh).toEqual({ entries: ['index.html'], deletes: [], commits: 1, lists: 0 });
    await expect(page.locator('#pub-reflect-open')).toHaveAttribute('href', 'https://hahero.github.io/pub816/');
    expect(errors).toEqual([]);
});

test('[今の道] 切り替え2つを 0 にすると今の形 (帯が無く・リンクの欄は縦・文言も今のまま) (#816 ⑤)', async ({ page }) => {
    const { errors } = await boot(page, { look: '0', reflect: '0' });
    await openSettings(page);
    await expect(page.locator('#publish-settings-modal')).not.toHaveClass(/pub-look/);
    await expect(page.locator('#pub-reflect-bar')).toBeHidden();
    await expect(page.locator('#pub-profile-link-addrow')).toHaveCount(0);
    await expect(page.locator('#pub-profile-link-add')).toHaveText('リンクを足す');
    await expect(page.locator('label[for="setting-public-name"]')).toContainText('公開名義（発行者名）');
    await page.fill('#pub-profile-bio', '今の形816');
    await page.locator('#pub-profile-bio').blur();
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。次に公開すると反映されます。');
    await expect(page.locator('#pub-profile-pending')).toBeVisible();
    expect(errors).toEqual([]);
});

test('[今の道] 見た目が入でも、反映だけ 0 ならボタン (帯) は出ない (#816 ⑤)', async ({ page }) => {
    await boot(page, { look: '1', reflect: '0' });
    await openSettings(page);
    await expect(page.locator('#publish-settings-modal')).toHaveClass(/pub-look/);
    await expect(page.locator('#pub-reflect-bar')).toBeHidden();
});

test('[今の道] 見た目を 0 (#816 の既定の形) にすると今の箱の並びのまま、プロフィールの節の末尾に「自分のページに反映」が出る (#816 ⑦・#817 で既定が案C になり 0 で戻る形)', async ({ page }) => {
    const { errors } = await boot(page, { look: '0' });
    await openSettings(page);
    await expect(page.locator('#publish-settings-modal')).not.toHaveClass(/pub-look/);
    // 今の形: リンクの欄は縦・ボタンの名前も今のまま
    await expect(page.locator('#pub-profile-link-addrow')).toHaveCount(0);
    await expect(page.locator('#pub-profile-link-add')).toHaveText('リンクを足す');
    // ボタンはプロフィールの節の末尾 (sticky ではない)・旧い「自分のページを開く（今公開されている形）」はボタンの横の物に寄せる
    const bar = page.locator('#pub-profile > #pub-reflect-bar');
    await expect(bar).toBeVisible();
    expect(await bar.evaluate(el => getComputedStyle(el).position)).toBe('static');
    expect(await page.evaluate(() => document.getElementById('pub-profile').lastElementChild.id)).toBe('pub-reflect-bar');
    await expect(page.locator('#pub-profile-open')).toBeHidden();
    await page.fill('#pub-profile-bio', '既定の形816');
    await page.locator('#pub-profile-bio').blur();
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    await expect(page.locator('#pub-reflect-state')).toContainText('まだ出ていない変更があります');
    await expect(page.locator('#pub-profile-pending')).toBeHidden();
    expect(errors).toEqual([]);
});

test('[今の道] 既定の見た目のまま、反映を 0 にするとボタンは出ず今の印と文言に戻る (#816 ⑦)', async ({ page }) => {
    const { errors } = await boot(page, { reflect: '0' });
    await openSettings(page);
    await expect(page.locator('#pub-reflect-bar')).toBeHidden();
    await expect(page.locator('#pub-reflect-btn')).toBeHidden();
    await page.fill('#pub-profile-bio', '反映なし816');
    await page.locator('#pub-profile-bio').blur();
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。次に公開すると反映されます。');
    await expect(page.locator('#pub-profile-pending')).toBeVisible();
    expect(errors).toEqual([]);
});

// ===== イシュー#817: 案C (既定・全画面・頭の右に反映・円にカメラの印・URL を貼るリンク)。切り替え pubSettingsLook ('0' で #816 の既定の形) =====

test('[今の道] 案C: 部品が出て、名前・アイコン (選ぶ・外す)・自己紹介・リンク (貼る・外す)・配色が今どおり保存され、反映は index.html と avatar-<版>.png だけを送る (#817 ①②)', async ({ page }) => {
    test.setTimeout(150_000);
    const { errors, hub } = await boot(page);
    await openSettings(page);
    await expect(page.locator('#publish-settings-modal')).toHaveClass(/pub-look/);
    for (const sel of ['#pub-look-hd', '#pub-look-back', '#pub-look-top', '#pub-look-circle', '#pub-look-addrow']) await expect(page.locator(sel)).toBeVisible();
    await expect(page.locator('#pub-avatar-pick')).toBeHidden();
    await expect(page.locator('#pub-avatar-del')).toBeHidden();   // 画像が無い時は［外す］を出さない
    // 名前・自己紹介
    await page.fill('#setting-public-name', 'ハヘロ817');
    await page.locator('#setting-public-name').blur();
    await page.fill('#pub-profile-bio', '案C の確かめ817');
    await page.locator('#pub-profile-bio').blur();
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    await expect(page.locator('#pub-reflect-state')).toContainText('まだ出ていない変更があります');
    // リンク: URL を貼ると種類はホストから (種類の行は出ない)・ID だけの時だけ種類の行
    await page.fill('#pub-profile-link-url', 'https://bsky.app/profile/hahero.bsky.social');
    await expect(page.locator('#pub-look-kindrow')).toBeHidden();
    await page.click('#pub-profile-link-add');
    await page.fill('#pub-profile-link-url', 'https://example.com/me');
    await page.click('#pub-profile-link-add');
    await expect(page.locator('.pub-profile-link-row')).toHaveCount(2);
    await expect.poll(() => page.evaluate(() => JSON.stringify(window.bookshelf.userData.settings.publicProfile.links)))
        .toBe(JSON.stringify([{ kind: 'bluesky', url: 'https://bsky.app/profile/hahero.bsky.social' }, { kind: 'web', url: 'https://example.com/me' }]));
    // 各行の頭に種類の絵が1つ (Lucide の svg・専用の絵が無い種類は globe)
    await page.fill('#pub-profile-link-url', 'https://github.com/hahero817');
    await page.click('#pub-profile-link-add');
    await expect(page.locator('.pub-profile-link-row')).toHaveCount(3);
    const icons = await page.locator('.pub-profile-link-row').evaluateAll(rows => rows.map(r => ({
        n: r.querySelectorAll(':scope > .pub-profile-link-ic').length, svg: r.querySelectorAll(':scope > .pub-profile-link-ic svg').length,
        first: r.firstElementChild.className, name: (r.querySelector('[data-icon]') || {}).dataset?.icon || null })));
    expect(icons.map(i => [i.n, i.svg, i.first])).toEqual([[1, 1, 'pub-profile-link-ic'], [1, 1, 'pub-profile-link-ic'], [1, 1, 'pub-profile-link-ic']]);
    await page.locator('.pub-profile-link-del').last().click();
    await expect(page.locator('.pub-profile-link-row')).toHaveCount(2);
    await page.locator('.pub-profile-link-del').last().click();
    await expect(page.locator('.pub-profile-link-row')).toHaveCount(1);
    await expect.poll(() => page.evaluate(() => window.bookshelf.userData.settings.publicProfile.links.length)).toBe(1);
    // アイコン: 円を押して選ぶ→［外す］が円の横に出る→外す→もう一度選ぶ
    await pickAvatar(page, { name: 'a.png', mimeType: 'image/png', buffer: await makePng(page, 300, 300) });
    // 案C は保存の知らせを題の下の1行へまとめる (#820)＝アイコンの下は空
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    await expect(page.locator('#pub-avatar-msg')).toHaveText('');
    await expect(page.locator('#pub-avatar-del')).toBeVisible();
    await expect.poll(async () => (await readAvatarJson(page)) && (await readAvatarJson(page)).w).toBe(256);
    await page.click('#pub-avatar-del');
    await expect(page.locator('#pub-avatar-del')).toBeHidden();
    await expect.poll(() => readAvatarJson(page)).toBe(null);
    await pickAvatar(page, { name: 'b.png', mimeType: 'image/png', buffer: await makePng(page, 200, 200) });
    await expect(page.locator('#pub-avatar-del')).toBeVisible();
    // 配色
    await page.click('#art-site-theme-toggle');
    const other = page.locator('#art-site-theme-list [data-site-theme-color]:not([aria-checked="true"]):not([disabled])').first();
    const picked = await other.getAttribute('data-site-theme-color');
    await other.click();
    // 案C は保存の知らせを題の下の1行へまとめる (#820)＝色の箱の中には出ない
    await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
    await expect(page.locator('#art-site-theme-hint')).toBeHidden();
    // 反映 (#816 の決まり): index.html と avatar-<版>.png だけ・deleteMissing=false・索引なし
    await expect(page.locator('#pub-reflect-bar')).toHaveClass(/is-pending/);
    const body = await reflect(page, hub);
    const v = body.profile.avatar;
    expect(v).toMatch(/^[0-9a-f]{8}$/);
    expect(body.files.map(f => f.path).sort()).toEqual([`avatar-${v}.png`, 'index.html']);
    expect(body.deleteMissing).toBe(false);
    expect('index' in body).toBe(false);
    expect(body.profile.displayName).toBe('ハヘロ817');
    const html = body.files.find(f => f.path === 'index.html').content;
    expect(html).toContain('案C の確かめ817');
    expect(html).toContain('href="https://bsky.app/profile/hahero.bsky.social"');
    expect(html).not.toContain('href="https://example.com/me"');
    expect(html).toContain(`data-color="${picked}"`);
    await expect(page.locator('#pub-reflect-state')).toHaveText('反映しました');
    // 閉じる道は「← 公開の一覧」
    await closeSettings(page);
    expect(errors).toEqual([]);
});

for (const look of [null, '0']) for (const refl of [null, '0']) {
    const name = `見た目=${look == null ? '入(既定)' : '0'}・反映=${refl == null ? '入(既定)' : '0'}`;
    test(`[今の道] 切り替え4組 ${name}: 箱が開き、自己紹介とリンクが保存される・反映が 0 なら帯もボタンも出ない (#817 ③)`, async ({ page }) => {
        const { errors } = await boot(page, { look, reflect: refl });
        await openSettings(page);
        if (look == null) await expect(page.locator('#publish-settings-modal')).toHaveClass(/pub-look/);
        else await expect(page.locator('#publish-settings-modal')).not.toHaveClass(/pub-look/);
        await page.fill('#pub-profile-bio', `4組817 ${name}`);
        await page.locator('#pub-profile-bio').blur();
        await expect.poll(() => page.evaluate(() => window.bookshelf.userData.settings.publicProfile.bio)).toBe(`4組817 ${name}`);
        if (look == null) {
            await page.fill('#pub-profile-link-url', 'https://x.com/hahero817');
        } else {
            await page.selectOption('#pub-profile-link-kind', 'x');
            await page.fill('#pub-profile-link-url', '@hahero817');
        }
        await page.click('#pub-profile-link-add');
        await expect.poll(() => page.evaluate(() => JSON.stringify(window.bookshelf.userData.settings.publicProfile.links)))
            .toBe(JSON.stringify([{ kind: 'x', url: 'https://x.com/hahero817' }]));
        // 種類の絵は案C の時だけ (各行に1つ)。'0' の形には付けない
        await expect(page.locator('.pub-profile-link-row .pub-profile-link-ic')).toHaveCount(look == null ? 1 : 0);
        if (refl == null) {
            await expect(page.locator('#pub-reflect-btn')).toBeVisible();
            await expect(page.locator('#pub-reflect-state')).toContainText('まだ出ていない変更があります');
            await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。');
        } else {
            await expect(page.locator('#pub-reflect-bar')).toBeHidden();
            await expect(page.locator('#pub-reflect-btn')).toBeHidden();
            if (look == null) await expect(page.locator('#pub-look-hd-r')).toBeHidden();
            await expect(page.locator('#pub-profile-saved')).toHaveText('保存しました。次に公開すると反映されます。');
            await expect(page.locator('#pub-profile-pending')).toBeVisible();
        }
        expect(errors).toEqual([]);
    });
}

for (const vp of [{ width: 390, height: 844, name: '390px' }, { width: 1280, height: 800, name: 'PC' }]) {
    test(`[今の道] 案C ${vp.name}: リンクの行の頭は名前の欄と、行の［外す］は［追加］と端が揃い (0px)・欄の左端が揃い・はみ出さない (#817 ④)`, async ({ page }) => {
        test.setTimeout(90_000);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await boot(page);
        await openSettings(page);
        for (const u of ['https://x.com/hahero817', 'https://example.com/me']) {
            await page.fill('#pub-profile-link-url', u);
            await page.click('#pub-profile-link-add');
        }
        await expect(page.locator('.pub-profile-link-row')).toHaveCount(2);
        await pickAvatar(page, { name: 'a.png', mimeType: 'image/png', buffer: await makePng(page, 300, 300) });
        await expect(page.locator('#pub-avatar-del')).toBeVisible();
        const m = await page.evaluate(() => {
            const R = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, r: b.right, cy: b.top + b.height / 2, h: b.height }; };
            const q = (s) => document.querySelector(s);
            const content = q('#publish-settings-modal .modal-content');
            return {
                name: R(q('#setting-public-name')), bio: R(q('#pub-profile-bio')), url: R(q('#pub-profile-link-url')), addrow: R(q('#pub-look-addrow')),
                add: R(q('#pub-profile-link-add')),
                rows: [...document.querySelectorAll('.pub-profile-link-row')].map(row => ({ head: R(row.children[0]), op: R(row.querySelector('.pub-profile-link-del')) })),
                circle: R(q('#pub-look-circle')), del: R(q('#pub-avatar-del')),
                reflect: R(q('#pub-reflect-btn')), open: R(q('#pub-reflect-open')),
                docOver: document.documentElement.scrollWidth - innerWidth, boxOver: content.scrollWidth - content.clientWidth,
                boxR: content.getBoundingClientRect().right, vw: innerWidth,
            };
        });
        const d0 = (a, b) => Math.round(Math.abs(a - b));
        // 一覧の行: 頭は名前の欄の左端・［外す］の右端は［追加］の右端
        for (const [i, row] of m.rows.entries()) {
            expect(d0(row.head.l, m.name.l), `行${i} の頭の左端`).toBe(0);
            expect(d0(row.op.r, m.add.r), `行${i} の操作の右端`).toBe(0);
        }
        // 欄の左端 (名前・自己紹介・URL の行)
        for (const k of ['bio', 'addrow', 'url']) expect(d0(m[k].l, m.name.l), `${k} の左端`).toBe(0);
        expect(d0(m.addrow.r, m.name.r), '足す行の右端').toBe(0);
        // 円と［外す］の縦の中心・PC は頭の右のボタン2つの縦の中心
        expect(d0(m.circle.cy, m.del.cy), '円と［外す］の縦の中心').toBe(0);
        if (vp.width > 900) expect(d0(m.reflect.cy, m.open.cy), '頭の右のボタン2つの縦の中心').toBe(0);
        // はみ出し0
        expect(m.docOver).toBeLessThanOrEqual(0);
        expect(m.boxOver).toBeLessThanOrEqual(0);
        expect(m.boxR).toBeLessThanOrEqual(m.vw);
    });
}

// ===== イシュー#820: 案C で「保存しました」「外しました」の知らせは箱の中に1つだけ・題の下の行 (#pub-look-top)。=====
// 数え方: 箱の下の文字をたどり、知らせの文を含み、親の要素が見えている物を {id, 題の下か} で返す。
const savedNotices = (page) => page.evaluate(() => {
    const box = document.getElementById('publish-settings-modal');
    const out = [];
    const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!/保存しました|外しました/.test(n.textContent)) continue;
        const el = n.parentElement;
        if (!el || el.getClientRects().length === 0 || getComputedStyle(el).visibility === 'hidden') continue;
        out.push({ id: el.id || el.className, top: !!el.closest('#pub-look-top') });
    }
    return out;
});
// 配色の一覧は開いたまま残ることがある＝閉じている時だけ開いてから、選ばれていない色を押す
async function pickOtherTheme(page) {
    if (await page.locator('#art-site-theme-toggle').getAttribute('aria-expanded') !== 'true') await page.click('#art-site-theme-toggle');
    await page.locator('#art-site-theme-list [data-site-theme-color]:not([aria-checked="true"]):not([disabled])').first().click();
}
const ONE_AT_TOP = [{ id: 'pub-profile-saved', top: true }];
// soft＝1つ落ちても最後まで流し、どの変更で幾つ出たかを全部見せる
const softExpect = expect.configure({ soft: true });
const expectOneAtTop = (page, message) => softExpect.poll(() => savedNotices(page), { message, timeout: 5000 }).toEqual(ONE_AT_TOP);

for (const vp of [{ name: '1280', width: 1280, height: 800 }, { name: '390', width: 390, height: 844 }]) {
    test(`[今の道] 案C ${vp.name}: 名前・自己紹介・アイコン (選ぶ・外す)・リンク (足す・外す)・色のどれを変えても、保存の知らせは1つだけ・題の下 (#820 ①)`, async ({ page }) => {
        test.setTimeout(180_000);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const { errors } = await boot(page);
        const changes = [
            ['名前', async () => { await page.fill('#setting-public-name', 'ハヘロ820'); await page.locator('#setting-public-name').blur(); }],
            ['自己紹介', async () => { await page.fill('#pub-profile-bio', '知らせは1つ820'); await page.locator('#pub-profile-bio').blur(); }],
            ['アイコンを選ぶ', async () => {
                await pickAvatar(page, { name: 'a.png', mimeType: 'image/png', buffer: await makePng(page, 300, 300) });
                await expect(page.locator('#pub-avatar-del')).toBeVisible();
            }],
            ['アイコンを外す', async () => { await page.click('#pub-avatar-del'); await expect(page.locator('#pub-avatar-del')).toBeHidden(); }],
            ['リンクを足す', async () => {
                await page.fill('#pub-profile-link-url', 'https://bsky.app/profile/hahero820.bsky.social');
                await page.click('#pub-profile-link-add');
                await expect(page.locator('.pub-profile-link-row')).toHaveCount(1);
            }],
            ['リンクを外す', async () => { await page.locator('.pub-profile-link-del').first().click(); await expect(page.locator('.pub-profile-link-row')).toHaveCount(0); }],
            ['色', () => pickOtherTheme(page)],
        ];
        for (const [label, run] of changes) {
            await openSettings(page);
            softExpect(await savedNotices(page), `${label}: 開いた時は知らせが無い`).toEqual([]);
            await run();
            await expectOneAtTop(page, `${label}: 知らせは1つだけ・題の下`);
            await closeSettings(page);
        }
        // 開き直さずに続けて変えても1つのまま (開いた時は前の回の知らせが残っていない)
        await openSettings(page);
        softExpect(await savedNotices(page), '続けて変える前: 開いた時は知らせが無い').toEqual([]);
        await page.fill('#pub-profile-bio', '続けて変える820');
        await page.locator('#pub-profile-bio').blur();
        await expectOneAtTop(page, '自己紹介の後');
        await pickAvatar(page, { name: 'b.png', mimeType: 'image/png', buffer: await makePng(page, 200, 200) });
        await expect(page.locator('#pub-avatar-del')).toBeVisible();
        await expectOneAtTop(page, 'アイコンの後');
        await pickOtherTheme(page);
        await expectOneAtTop(page, '色の後');
        await closeSettings(page);
        expect(errors).toEqual([]);
    });
}

test('[今の道] 見た目を 0 (#816 の形) にすると今のまま: アイコンの「保存しました」はアイコンの下・色の「保存しました」は色の箱の中に出る (#820 ②)', async ({ page }) => {
    test.setTimeout(120_000);
    const { errors } = await boot(page, { look: '0' });
    await openSettings(page);
    await expect(page.locator('#pub-look-top')).toHaveCount(0);
    await pickAvatar(page, { name: 'a.png', mimeType: 'image/png', buffer: await makePng(page, 300, 300) });
    await expect(page.locator('#pub-avatar-msg')).toHaveText('保存しました。');
    await expect(page.locator('#pub-profile-saved')).toBeHidden();
    await pickOtherTheme(page);
    await expect(page.locator('#art-site-theme-hint')).toBeVisible();
    await expect(page.locator('#art-site-theme-hint')).toHaveText('保存しました。');
    await expect(page.locator('#pub-profile-saved')).toBeHidden();
    await closeSettings(page);
    expect(errors).toEqual([]);
});

// ===== イシュー#820 ③: 題の下の行 (#pub-look-top) は頭の下に付いて来る＝下の方の欄を変えても「保存しました。」が画面の中に見える =====
const savedInView = (page) => page.evaluate(() => {
    const el = document.getElementById('pub-profile-saved');
    if (!el || el.getClientRects().length === 0) return { shown: false };
    const r = el.getBoundingClientRect();
    return { shown: true, inView: r.top >= 0 && r.bottom <= innerHeight, text: el.textContent.trim() };
});
for (const vp of [{ name: '1280', width: 1280, height: 800 }, { name: '390', width: 390, height: 844 }]) {
    test(`[今の道] 案C ${vp.name}: 色を変えた後・リンクを外した後も「保存しました。」が画面の中に見え、欄へ移っても入力が題の下の行に潜らない (#820 ③)`, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const { errors } = await boot(page);
        await openSettings(page);
        // 色 (箱の下の方): 下の端までスクロールしてから一覧を開いて選ぶ (1280 でも題の下の行が上へ流れる位置)
        const toBottom = () => page.evaluate(() => { const c = document.querySelector('#publish-settings-modal .modal-content'); c.scrollTop = c.scrollHeight; });
        await toBottom();
        await pickOtherTheme(page);
        await toBottom();
        await expect.poll(() => savedInView(page), { message: '色の後' }).toEqual({ shown: true, inView: true, text: '保存しました。' });
        // リンクを足して、外す (外した後の知らせを見る)
        await page.fill('#pub-profile-link-url', 'https://bsky.app/profile/hahero820c.bsky.social');
        await page.click('#pub-profile-link-add');
        await expect(page.locator('.pub-profile-link-row')).toHaveCount(1);
        await toBottom();
        await page.locator('.pub-profile-link-del').first().click();
        await expect(page.locator('.pub-profile-link-row')).toHaveCount(0);
        // リンクを外した時の文は「外しました。」(#pub-profile-saved の今の文・変えていない)
        await expect.poll(() => savedInView(page), { message: 'リンクを外した後' }).toEqual({ shown: true, inView: true, text: '外しました。' });
        // 下の端までスクロールしてから上の欄 (名前) へ移る＝入力の上端が題の下の行の下端より下にある
        await toBottom();
        await page.locator('#setting-public-name').focus();
        await expect.poll(() => page.evaluate(() => {
            const top = document.getElementById('pub-look-top').getBoundingClientRect();
            const input = document.getElementById('setting-public-name').getBoundingClientRect();
            return input.top >= top.bottom - 0.5 && input.bottom <= innerHeight;
        }), { message: '名前の欄が題の下の行の下に見える' }).toBe(true);
        await closeSettings(page);
        expect(errors).toEqual([]);
    });
}

// ===== イシュー#896: 記事ごとの道 (切り替え pubPerArticle '1'・既定) でも #862 のアイコンを読めない時の知らせが出る =====
// (この spec の他のテストは冒頭の beforeEach で '0' に固定。ここは後から '1' を入れ直す＝後に足した addInitScript が勝つ)
test.describe('記事ごとの道 (#896)', () => {
    test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => { try { localStorage.setItem('bookshelf.flag.pubPerArticle', '1'); } catch (_) { /* noop */ } });
    });

    test('記事の公開でアイコンを読めなかった時は warn の知らせが1本出て、アイコンなしで公開は成功する (#862 ① の新しい道)', async ({ page }) => {
        test.setTimeout(150_000);
        const { errors, hub } = await boot(page);
        await saveAvatarThenFailRead(page);
        await closeSettings(page);
        const { body } = await publishOne(page, hub);
        await expect(page.locator('.toast-warn', { hasText: AVATAR_FAILED_PUBLISH })).toBeVisible();
        await expect(page.locator('.toast-warn', { hasText: AVATAR_FAILED_PUBLISH })).toHaveCount(1);
        expect(body.profile.avatar).toBeNull();
        expect(body.deleteMissing).toBe(false);
        expect((body.files || []).some(f => /^avatar-/.test(f.path))).toBe(false);
        const part = JSON.parse((body.files.find(f => f.path === 'profile.json') || {}).content || '{}');
        expect(JSON.stringify(part.parts || {})).not.toContain('pp-avatar');
        expect(errors).toEqual([]);
    });

    test('[今の道] ［自分のページに反映］でアイコンを読めなかった時は題の下の1行で知らせ、toast は出さない・送るのは一覧と部品だけ (#862 ② の新しい道)', async ({ page }) => {
        test.setTimeout(120_000);
        const { errors, hub } = await boot(page);
        await saveAvatarThenFailRead(page);
        const before = hub.publishes.length;
        await expect(page.locator('#pub-reflect-btn')).toBeVisible();
        await page.click('#pub-reflect-btn');
        await expect(page.locator('#pub-look-top #pub-reflect-state', { hasText: AVATAR_FAILED_REFLECT })).toBeVisible();
        expect(hub.publishes.length).toBe(before + 1);
        const body = hub.publishes[hub.publishes.length - 1];
        expect(body.profile.avatar).toBeNull();
        expect(body.files.map(f => f.path).sort()).toEqual(['index.html', 'profile.json']);
        await expect(page.locator('.toast-warn', { hasText: 'アイコン' })).toHaveCount(0);
        await page.evaluate(() => { window.__failRead = new Set(); });
        await page.click('#pub-reflect-btn');
        await expect(page.locator('#pub-reflect-state')).toHaveText('反映しました');
        const again = hub.publishes[hub.publishes.length - 1];
        expect(again.profile.avatar).toMatch(/^[0-9a-f]{8}$/);
        expect(again.files.map(f => f.path)).toContain(`avatar-${again.profile.avatar}.png`);
        expect(errors).toEqual([]);
    });

    test('[今の道] 記事が0本の人も、自分のページだけを出せる・送るのは一覧と部品だけ (#816 ③ の新しい道)', async ({ page }) => {
        test.setTimeout(120_000);
        const { errors, hub } = await boot(page);
        expect(await page.evaluate(async () => (await window.bookshelf.publishArticleStore.load()).length)).toBe(0);
        await openSettings(page);
        await page.fill('#pub-profile-bio', 'まだ記事はありません896');
        await page.locator('#pub-profile-bio').blur();
        const body = await reflect(page, hub);
        expect(body.files.map(f => f.path).sort()).toEqual(['index.html', 'profile.json']);
        expect(body.files.find(f => f.path === 'index.html').content).toContain('まだ記事はありません896');
        expect(body.deleteMissing).toBe(false);
        expect(errors).toEqual([]);
    });
});
