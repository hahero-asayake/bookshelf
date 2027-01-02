// イシュー#1041: 日本語の変換中に押したキー (確定の Enter・候補を選ぶ ↑↓・取り消しの Esc) で、入力欄の操作が動かない事を守る。
// 変換中は CDP の IME (Input.imeSetComposition) で作る = chromium だけで流す。変換を確定するのは Input.insertText。
//
// 見方: 「動かない」は待ち時間で見ない。変換中の字 (half) と最後に打つ字 (full) を変えておき、変換を確定した後に素の Enter を
//   1回押して、残った結果が full の1回分だけである事を見る (変換中の Enter が遅れて効いても half の分が残って落ちる)。
// Safari は変換を確定した Enter を isComposing:false・keyCode 229 で届ける。CDP では作れないので、その形は合成イベントで見る。
import { test, expect } from './helpers/test-base.js';
import { pressAddShelf } from './helpers/add-shelf.js';
import { seedLibraryForTest, bootAppForTest } from './helpers/gate-setup.js';
import { openSettingsByClick } from './helpers/settings.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { enterArtEdit, openArtPublishFace } from './helpers/art-editor.js';
import { shelfEditor, leaveShelves } from './helpers/shelves-page.js';

const PC = { width: 1280, height: 800 };

// ===== 起動 =====

async function boot(page) {
    await page.setViewportSize(PC);
    await seedLibraryForTest(page);
    await bootAppForTest(page);
    await expect(page.locator('#loading')).toBeHidden();
    await expect(page.locator('#app-status-bar .status-checking')).toHaveCount(0);
}

async function openPalette(page) {
    await page.keyboard.press('Control+k');
    await expect(page.locator('#cmdk-input')).toBeFocused();
}

// ⌘K でコマンドを1つ動かす (変換していない素の入力)
async function runCommand(page, title) {
    await openPalette(page);
    await page.locator('#cmdk-input').fill(title);
    await expect(page.locator('#cmdk-results .cmdk-item.is-active')).toContainText(title);
    await page.keyboard.press('Enter');
}

// ===== 変換 =====

// 欄で変換を始める (下線の付いた、まだ確定していない字が入る)。返す commit は、その字のまま変換を確定する
async function compose(page, sel, text) {
    const cdp = await page.context().newCDPSession(page);
    const field = page.locator(sel);
    await field.focus();
    await cdp.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
    await expect(field).toHaveValue(text);
    return { commit: () => cdp.send('Input.insertText', { text }) };
}

// Safari の形の Enter (変換を確定した後に届く keydown) を、フォーカスの在る欄へ送る
async function pressSafariEnter(page, sel) {
    await page.locator(sel).focus();
    await page.locator(sel).evaluate((el) => {
        const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
        Object.defineProperty(e, 'keyCode', { value: 229 });
        el.dispatchEvent(e);
    });
}

// ===== 7か所 =====
// open: 欄が出る所まで画面の操作で進める / half: 変換中の字 / full: 最後に打つ字 / ready: Enter を押せる所まで待つ
// untouched: 何も動いていない / done: full で1回だけ動いた。ctx は open が返す控え (通信・表示の記録)

const shelfNames = (page) => page.evaluate(() => window.bookshelf.userData.bookshelves.map((b) => b.name));
const SHELVES = ['すべての本', 'テスト本棚'];   // 見本 (fixture-userdata.json) の本棚
const NEW = '新しい本棚';   // 「本棚を追加」はこの名前でその場で作り、名前の欄を選んだ状態で開く (#1114)
const shelfIcon = (page) => page.evaluate(() => window.bookshelf.userData.bookshelves.at(-1).iconName);

async function openIconPicker(page, tab) {
    await boot(page);
    await pressAddShelf(page);
    await page.locator('#bookshelf-icon-trigger').click();
    await expect(page.locator('#icon-picker-modal')).toHaveClass(/show/);
    await page.locator(`#icon-picker-modal .icon-picker-tab[data-tab="${tab}"]`).click();
    expect(await shelfIcon(page)).toBe('library');
}
const iconUntouched = async (page) => {
    await expect(page.locator('#icon-picker-modal')).toHaveClass(/show/);
    expect(await shelfIcon(page)).toBe('library');
};
const iconDone = (value) => async (page) => {
    await expect(page.locator('#icon-picker-modal')).not.toHaveClass(/show/);
    await expect.poll(() => shelfIcon(page)).toBe(value);
    await expect(shelfEditor(page)).toBeVisible();   // 下の編集の欄は開いたまま
};

const FIELDS = [
    {
        name: '⌘K の欄', sel: '#cmdk-input', half: 'せってい', full: '本棚を管理',
        open: async (page) => { await boot(page); await openPalette(page); },
        ready: (page, text) => expect(page.locator('#cmdk-results .cmdk-item.is-active')).toContainText(text === 'せってい' ? '設定を開く' : text),
        untouched: async (page) => {
            await expect(page.locator('#command-palette')).toBeVisible();
            await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
        },
        done: async (page) => {
            await expect(page.locator('#command-palette')).toBeHidden();
            await expect(page.locator('#shelves-page')).toHaveClass(/show/);
            await expect(page.locator('#settings-modal')).not.toHaveClass(/show/);
        }
    },
    {
        name: '本棚の名前', sel: '#bookshelf-name', half: 'ほん', full: 'ほんだな1041',
        open: async (page) => {
            await boot(page);
            await pressAddShelf(page);
            await expect(shelfEditor(page)).toBeVisible();
        },
        untouched: async (page) => {
            await expect(shelfEditor(page)).toBeVisible();
            expect(await shelfNames(page)).toEqual([...SHELVES, NEW]);
        },
        done: async (page) => {
            await expect.poll(() => shelfNames(page)).toEqual([...SHELVES, 'ほんだな1041']);
            await expect(shelfEditor(page)).toBeVisible();   // Enter は保存だけ。欄は閉じない
            await expect(page.locator('#bookshelf-name')).toHaveValue('ほんだな1041');   // 改行も入らない
        }
    },
    {
        // 桁の足りない ASIN を入れる = 押した回数だけ画面に知らせが出て、外へは通信しない
        name: 'ASIN', sel: '#manual-asin', half: 'B01', full: 'B0123',
        open: async (page) => {
            await boot(page);
            await runCommand(page, '本を手動で追加');
            await expect(page.locator('#add-book-modal')).toHaveClass(/show/);
            await page.evaluate(() => {
                window.__asinNotes = [];
                new MutationObserver((rs) => rs.forEach((r) => r.addedNodes.forEach((n) => window.__asinNotes.push(n.textContent))))
                    .observe(document.getElementById('asin-status'), { childList: true });
            });
        },
        untouched: async (page) => {
            expect(await page.evaluate(() => window.__asinNotes)).toEqual([]);
            await expect(page.locator('#asin-status')).toBeHidden();
        },
        done: async (page) => {
            await expect(page.locator('#asin-status')).toContainText('10桁か、978 で始まる13桁の番号を入力してください。');
            expect(await page.evaluate(() => window.__asinNotes.length)).toBe(1);
        }
    },
    {
        name: 'アイコンの名前の欄', sel: '#icon-picker-lucide-input', half: 'rocket', full: 'star',
        open: (page) => openIconPicker(page, 'lucide'),
        ready: async (page, text) => {
            await expect(page.locator('#icon-picker-lucide-preview')).toHaveText(text);
            await expect(page.locator('#icon-picker-lucide-use')).toBeEnabled();
        },
        untouched: iconUntouched, done: iconDone('star')
    },
    {
        name: 'アイコンの字の欄', sel: '#icon-picker-text-input', half: 'ほ', full: '本',
        open: (page) => openIconPicker(page, 'text'),
        ready: (page) => expect(page.locator('#icon-picker-text-use')).toBeEnabled(),
        untouched: iconUntouched, done: iconDone('本')
    },
    {
        // 切り替え artTagRow が '0' の時だけ、公開パネルに出る欄 (#1065 の新しい形の面には無い＝前の形 artFinish '0' で見る)
        name: '旧いタグの欄', sel: '#art-tag-input', half: 'にほん', full: 'にほんご',
        open: async (page) => {
            await page.setViewportSize({ width: 390, height: 844 });
            const hub = createHubStateForTest();
            seedHubDataForTest(hub);
            await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
            await mockHubForTest(page, hub);
            await page.addInitScript(() => { localStorage.setItem('bookshelf.flag.artTagRow', '0'); localStorage.setItem('bookshelf.flag.artFinish', '0'); });
            await bootAppForTest(page);
            await waitForHubStartupForTest(page);
            await page.evaluate(() => window.bookshelf.openPublishPagesModal());
            await page.click('#art-new');
            await expect(page.locator('#art-edit-view')).toBeVisible();
            await enterArtEdit(page);
            await openArtPublishFace(page);
            await expect(page.locator('#art-tag-input')).toBeVisible();
        },
        untouched: (page) => expect(page.locator('#art-tags .art-tag')).toHaveCount(0),
        done: async (page) => {
            await expect(page.locator('#art-tags .art-tag')).toHaveText([/^にほんご/]);
            await expect(page.locator('#art-tag-input')).toHaveValue('');
            await expect(page.locator('#art-tag-input')).toBeFocused();   // フォーカスは欄に残る = 別のボタンを押さない
        }
    },
    {
        name: 'ユーザー名', sel: '#account-username-input', half: 'taro', full: 'taro-books',
        open: async (page) => {
            const posts = [];
            await page.setViewportSize(PC);
            await page.route('https://hub.example.test/usage', (route) => route.fulfill({ json: { plan: 'free', quotaBytes: 100000000, usedBytes: 0 } }));
            await page.route('**/username', async (route) => {
                const { username } = route.request().postDataJSON();
                posts.push(username);
                await route.fulfill({ json: { username, bookshelfBase: `https://bookshelf.asayake.org/${username}/` } });
            });
            await seedLibraryForTest(page);
            await page.addInitScript((hub) => localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', hub })), {
                apiBase: 'https://hub.example.test', key: 'hk_test', uid: 'u1', siteId: 's1', email: 'taro@example.com',
                plan: 'free', quotaBytes: 100000000, usedBytes: 0, username: null, bookshelfBase: null
            });
            await bootAppForTest(page);
            await expect(page.locator('#loading')).toBeHidden();
            await openSettingsByClick(page, 'account-section');
            await page.locator('#account-username-edit').click();   // 欄は「変更」を押すと開く (イシュー#1113)
            await expect(page.locator('#account-username-input')).toBeVisible();
            return { posts };
        },
        untouched: async (page, { posts }) => {
            expect(posts).toEqual([]);
            await expect(page.locator('#account-username-current')).toContainText('未設定');
        },
        done: async (page, { posts }) => {
            await expect(page.locator('#account-username-current')).toContainText('taro-books');
            // 設定できると欄が閉じ、フォーカスは「変更」へ戻る。同じ Enter でまた開いたり、もう一度送ったりしない
            await expect(page.locator('#account-username-edit')).toBeFocused();
            await expect(page.locator('#account-username-input')).toBeHidden();
            expect(posts).toEqual(['taro-books']);
        }
    }
];

for (const f of FIELDS) {
    const ready = async (page, text) => { if (f.ready) await f.ready(page, text); };
    // 素の Enter を1回押し、full で1回だけ動いた事を見る
    const plainEnter = async (page, ctx) => {
        await page.locator(f.sel).fill(f.full);
        await ready(page, f.full);
        await page.keyboard.press('Enter');
        await f.done(page, ctx);
    };

    test.describe(f.name, () => {
        test('変換中の Enter では動かず、確定した後の Enter で1回だけ動く', async ({ page }) => {
            const ctx = await f.open(page);
            const ime = await compose(page, f.sel, f.half);
            await ready(page, f.half);
            await page.keyboard.press('Enter');
            await f.untouched(page, ctx);
            await ime.commit();
            await plainEnter(page, ctx);
        });

        test('Safari の形の Enter (keyCode 229) では動かず、次の Enter で1回だけ動く', async ({ page }) => {
            const ctx = await f.open(page);
            await page.locator(f.sel).fill(f.half);
            await ready(page, f.half);
            await pressSafariEnter(page, f.sel);
            await f.untouched(page, ctx);
            await plainEnter(page, ctx);
        });

        test('変換していない Enter は今までどおり動く', async ({ page }) => {
            const ctx = await f.open(page);
            await plainEnter(page, ctx);
        });
    });
}

// ===== ⌘K の欄の ↑↓・Esc =====

test.describe('⌘K の欄の ↑↓ と Esc', () => {
    const active = (page) => page.locator('#cmdk-results .cmdk-item.is-active');

    test('変換中の ↓ で選んでいる行が動かず、確定した後の ↓ で1つ動く', async ({ page }) => {
        await boot(page);
        await openPalette(page);
        const ime = await compose(page, '#cmdk-input', 'を');
        await expect(active(page)).toHaveAttribute('data-idx', '0');
        await page.keyboard.press('ArrowDown');
        await expect(active(page)).toHaveAttribute('data-idx', '0');
        await ime.commit();
        await expect(active(page)).toHaveAttribute('data-idx', '0');
        await page.keyboard.press('ArrowDown');
        await expect(active(page)).toHaveAttribute('data-idx', '1');
    });

    test('変換中の ↑ で選んでいる行が動かず、確定した後の ↑ で1つ動く', async ({ page }) => {
        await boot(page);
        await openPalette(page);
        const ime = await compose(page, '#cmdk-input', 'を');
        const third = page.locator('#cmdk-results .cmdk-item[data-idx="2"]');
        await third.hover();   // 変換を残したまま3行目を選ぶ
        await expect(active(page)).toHaveAttribute('data-idx', '2');
        await page.keyboard.press('ArrowUp');
        await expect(active(page)).toHaveAttribute('data-idx', '2');
        await ime.commit();
        await page.keyboard.press('ArrowDown');
        const from = Number(await active(page).getAttribute('data-idx'));
        expect(from).toBeGreaterThan(0);
        await page.keyboard.press('ArrowUp');
        await expect(active(page)).toHaveAttribute('data-idx', String(from - 1));
    });

    test('変換中の Esc で欄が閉じず、確定した後の Esc で閉じる', async ({ page }) => {
        await boot(page);
        await openPalette(page);
        const ime = await compose(page, '#cmdk-input', 'せってい');
        await page.keyboard.press('Escape');
        await expect(page.locator('#command-palette')).toBeVisible();
        await expect(page.locator('#cmdk-input')).toBeFocused();
        await ime.commit();
        await page.keyboard.press('Escape');
        await expect(page.locator('#command-palette')).toBeHidden();
    });
});

// ===== 本棚の名前の画面 =====

test.describe('本棚の名前の画面', () => {
    test('変換中の Esc で欄が閉じず、確定した後の Esc で欄だけ閉じて、打った名前が残る', async ({ page }) => {
        await boot(page);
        await pressAddShelf(page);
        await expect(shelfEditor(page)).toBeVisible();
        const ime = await compose(page, '#bookshelf-name', 'ほん');
        await page.keyboard.press('Escape');
        await expect(shelfEditor(page)).toBeVisible();
        await expect(page.locator('#bookshelf-name')).toBeFocused();
        await ime.commit();
        await page.keyboard.press('Escape');
        await expect(shelfEditor(page)).toHaveCount(0);
        await expect(page.locator('#shelves-page')).toHaveClass(/show/);
        expect(await shelfNames(page)).toEqual([...SHELVES, 'ほん']);
    });

    // ページが閉じるとフォーカスは開いたボタンへ戻る
    test('キーで開いて Enter で保存 → 1つだけ増える。Esc で閉じると「＋」へ戻る', async ({ page }) => {
        await boot(page);
        const opener = page.locator('#sidebar-add-bookshelf');
        await opener.focus();
        await page.keyboard.press('Enter');   // 「＋」のメニュー (#1111)。1つ目の「本棚を追加」にフォーカスが在る
        await expect(page.locator('#sidebar-add-menu [data-act="shelf"]')).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(shelfEditor(page)).toBeVisible();
        await expect(page.locator('#bookshelf-name')).toBeFocused();
        await page.keyboard.type('キーの本棚');
        await page.keyboard.press('Enter');
        await expect.poll(() => shelfNames(page)).toEqual([...SHELVES, 'キーの本棚']);
        await leaveShelves(page);
        await expect(opener).toBeFocused();
        expect(await shelfNames(page)).toEqual([...SHELVES, 'キーの本棚']);
    });

    // 確認の箱を出した Enter の続きが箱の [削除] を押すと、聞かずに消える
    test('「削除」で Enter を押したままにしても、確認の箱が残り、同じ Enter で返事が決まらない', async ({ page }) => {
        await boot(page);
        await runCommand(page, '本棚を管理');
        await page.locator('#shelves-page .shelf-row[data-internal-id="fixshelf01"] .shelf-name').click();
        await shelfEditor(page).locator('[data-act="delete"]').focus();
        await page.keyboard.down('Enter');
        await page.keyboard.down('Enter');   // 押したままの続き (repeat)
        await page.keyboard.up('Enter');
        const box = page.locator('.cfm-overlay');
        await expect(box).toHaveCount(1);
        expect(await shelfNames(page)).toEqual(SHELVES);
        await box.locator('.cfm-cancel').click();
        await expect(box).toHaveCount(0);
        await expect(shelfEditor(page)).toBeVisible();
        expect(await shelfNames(page)).toEqual(SHELVES);
    });

    // 親の本棚は、選ぶとその場で確認の箱が出る。名前の欄の Enter が、その返事にならない
    test('親を選ぶと移す確認の箱が残り、やめると元の親のまま・欄も元の親へ戻る', async ({ page }) => {
        await boot(page);
        await pressAddShelf(page);   // 移す先の本棚を足す
        await page.locator('#bookshelf-name').fill('移す先');
        await leaveShelves(page);

        await runCommand(page, '本棚を管理');
        await page.locator('#shelves-page .shelf-row[data-internal-id="fixshelf01"] .shelf-name').click();
        await page.locator('#bookshelf-parent').selectOption({ label: '移す先' });
        const box = page.locator('.cfm-overlay');
        await expect(box.locator('.cfm-message')).toContainText('「移す先」の下へ移動します');
        await expect(box).toHaveCount(1);
        const parent = () => page.evaluate(() => window.bookshelf.userData.bookshelves.find((b) => b.id === 'fixshelf').parent);
        expect(await parent()).toBe('fixall001');

        await box.locator('.cfm-cancel').click();
        await expect(box).toHaveCount(0);
        await expect(shelfEditor(page)).toBeVisible();
        await expect(page.locator('#bookshelf-parent option:checked')).toHaveText('すべての本（最上位）');
        expect(await parent()).toBe('fixall001');
    });
});
