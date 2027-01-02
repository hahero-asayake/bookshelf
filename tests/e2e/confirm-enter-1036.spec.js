// イシュー#1036: 確認の箱 (window.confirmDialog・js/ui-feedback.js) のキーの受け方を守る。
// ①〜③は実際の入口 (GitHub 同期の起動時に出る「GitHub に保存しますか？」) を通し、結果を保存先への書き込みで見る
//   (起動の形は boot-confirm-dialog.spec.js と同じ)。
// ④⑤は「押した元のボタンが画面に残る形」を、その場で足したボタンから箱を開いて見る (キーの入力と箱は本物)。
// ⑥⑦は消す確かめ (danger)。［キャンセル］から始まり、赤いボタンへ自分で移った Enter だけが「はい」(イシュー#1103)。
import { test, expect } from './helpers/test-base.js';
import { seedOneBookForTest } from './helpers/gate-setup.js';
import { openSettingsByClick } from './helpers/settings.js';

const OWNER = 'o1036', REPO = 'r1036', BRANCH = 'main';

// 空のリポジトリで起動し、起動時の確認の箱が出た所まで進める。store＝保存先に書かれたファイル
async function bootToConfirm(page) {
    const store = new Map();
    await page.route('https://api.github.com/**', async (route) => {
        const url = new URL(route.request().url());
        const method = route.request().method();
        const m = url.pathname.match(new RegExp(`^/repos/${OWNER}/${REPO}/contents/(.+)$`));
        if (m) {
            const path = decodeURIComponent(m[1]);
            if (method === 'GET') return route.fulfill({ status: 404, json: { message: 'Not Found' } });
            if (method === 'PUT') {
                const body = JSON.parse(route.request().postData());
                store.set(path, body.content);
                return route.fulfill({ status: 201, json: { content: { sha: `sha${store.size}` } } });
            }
        }
        return route.fulfill({ status: 200, json: { installations: [], repositories: [] } });
    });
    await page.addInitScript(([owner, repo, branch]) => {
        // 最初の1回だけ (読み直しのたびに入れ直すと、「キャンセル」で戻した保存先を上書きする・イシュー#1150)
        if (sessionStorage.getItem('confirmEnterSeeded')) return;
        sessionStorage.setItem('confirmEnterSeeded', '1');
        localStorage.setItem('bookshelf_sync', JSON.stringify({
            method: 'github',
            github: { owner, repo, branch, basePath: '', token: 'ghu_test_token' }
        }));
    }, [OWNER, REPO, BRANCH]);
    await seedOneBookForTest(page);
    await page.goto('index.html');
    const box = page.locator('.cfm-overlay');
    await box.waitFor({ state: 'visible' });
    await expect(box.locator('.cfm-message')).toContainText('に保存します。');
    await expect(box.locator('.cfm-ok')).toBeFocused();   // 開いた時のフォーカスは [OK] (変えない)
    return { store, box };
}

// 「いいえ」の返事をする。アプリは保存先を未設定に戻して読み直す (イシュー#1150)。読み直した後は箱が出ず、
// 保存先は GitHub のままではなく (未設定の時の選択肢)、何も書かれていない (「はい」になっていれば初期のファイルが書かれる)
async function answerNo(page, key, { store, box }) {
    const reloaded = page.waitForEvent('load');
    await page.keyboard.press(key);
    await reloaded;
    await expect(page.locator('#loading')).toBeHidden();
    await openSettingsByClick(page, 'sync-section');
    await expect(page.locator('#sync-method-select')).toHaveValue('hub');
    await expect(box).toHaveCount(0);
    expect(store.size).toBe(0);
}

// 起動を済ませ (初期化する)、押すと確認の箱を開くボタンを1つ足す。押した回数と返事を数える
async function bootWithOpener(page, { danger = false } = {}) {
    const { store, box } = await bootToConfirm(page);
    await box.locator('.cfm-ok').click();
    await box.waitFor({ state: 'hidden' });
    await expect.poll(() => store.has('private/library.json')).toBe(true);
    await expect(page.locator('#loading')).toBeHidden();
    await page.evaluate((dangerBox) => {
        const b = document.createElement('button');
        b.id = 'opener-1036'; b.type = 'button'; b.textContent = '開く';
        b.style.cssText = 'position:fixed;left:8px;top:8px;z-index:2147483000';
        window.__c1036 = { opened: 0, answers: [] };
        b.addEventListener('click', async () => {
            window.__c1036.opened++;
            window.__c1036.answers.push(await window.confirmDialog({ message: '進めますか？', okLabel: '進める', danger: dangerBox }));
        });
        document.body.appendChild(b);
    }, danger);
    return { box, opener: page.locator('#opener-1036'), counts: () => page.evaluate(() => window.__c1036) };
}

test('① [キャンセル] にフォーカスを移して Enter → いいえ (初期化しない)', async ({ page }) => {
    const { store, box } = await bootToConfirm(page);
    await page.keyboard.press('Shift+Tab');
    await expect(box.locator('.cfm-cancel')).toBeFocused();
    await answerNo(page, 'Enter', { store, box });
});

test('② [OK] のまま Enter → はい (初期化する)', async ({ page }) => {
    const { store, box } = await bootToConfirm(page);
    await page.keyboard.press('Enter');
    await box.waitFor({ state: 'hidden' });
    await expect.poll(() => store.has('private/library.json')).toBe(true);
    await expect(page.locator('#loading')).toBeHidden();
    await expect(page.locator('#view-main')).toBeVisible();
});

test('③ Esc → いいえ (初期化しない)', async ({ page }) => {
    const { store, box } = await bootToConfirm(page);
    await answerNo(page, 'Escape', { store, box });
});

test('④ 箱を開いた Enter を押したままでは返事にならない・離して押し直した Enter が「はい」', async ({ page }) => {
    const { box, opener, counts } = await bootWithOpener(page);
    await opener.focus();
    await page.keyboard.down('Enter');           // ボタンを Enter で押す → 箱が開く
    await expect(box).toBeVisible();
    await page.keyboard.down('Enter');           // 押したままの続き (repeat)
    await page.keyboard.down('Enter');
    expect(await counts()).toEqual({ opened: 1, answers: [] });
    await expect(box).toBeVisible();
    await page.keyboard.up('Enter');
    await page.keyboard.press('Enter');
    await expect(box).toBeHidden();
    expect(await counts()).toEqual({ opened: 1, answers: [true] });
    await expect(opener).toBeFocused();
});

test('⑤ Enter で「はい」にした後、押した元のボタンがもう一度押されない', async ({ page }) => {
    const { box, opener, counts } = await bootWithOpener(page);
    await opener.click();
    await expect(box).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(box).toBeHidden();
    expect(await counts()).toEqual({ opened: 1, answers: [true] });
    await expect(opener).toBeFocused();
});

test('⑥ 消す確かめ: 開いた Enter の押したままも、続けて押した Enter も「はい」にならない', async ({ page }) => {
    const { box, opener, counts } = await bootWithOpener(page, { danger: true });
    await opener.focus();
    await page.keyboard.down('Enter');
    await expect(box.locator('.cfm-cancel')).toBeFocused();
    await page.keyboard.down('Enter');           // 押したままの続き (repeat)
    expect(await counts()).toEqual({ opened: 1, answers: [] });
    await page.keyboard.up('Enter');
    await page.keyboard.press('Enter');
    await expect(box).toBeHidden();
    expect(await counts()).toEqual({ opened: 1, answers: [false] });
    await expect(opener).toBeFocused();
});

test('⑦ 消す確かめ: Tab で赤いボタンへ移った Enter は「はい」・箱の中のボタンの外での Enter は「いいえ」', async ({ page }) => {
    const { box, opener, counts } = await bootWithOpener(page, { danger: true });
    await opener.click();
    await expect(box.locator('.cfm-cancel')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(box.locator('.cfm-ok')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(box).toBeHidden();
    await opener.click();
    await box.locator('.cfm-message').click();   // 文を押すとフォーカスがボタンから外れる
    await expect(box.locator('.cfm-cancel')).not.toBeFocused();
    await page.keyboard.press('Enter');
    await expect(box).toBeHidden();
    expect(await counts()).toEqual({ opened: 2, answers: [true, false] });
});
