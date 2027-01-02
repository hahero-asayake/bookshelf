// 門のE2E (イシュー#588)。観測点 J6-4「衝突した時に選べて失われない」(G-3)。
// 2台 (端末Aと別の端末B) で同じハブを開き、Aが先に短文メモを書いてハブに届いたあと、Bが古い版のまま同じ本の短文メモを
// 書くと、Bに「保存先とこの端末の両方が変わっています」の選択が出て最初は「この端末の内容を書き出す」にフォーカスがあること、
// 「この端末の内容を書き出す」で書き出したファイルにBの短文メモが入っていること、「保存先の内容を読み込む」のあとAの短文メモが
// 見えることを、利用者の操作だけで確かめる (②判断 (d))。ダイアログの文言は読込時の選択と同じ定義から出る (イシュー#635)。
// 衝突はハブの模擬 (tests/e2e/helpers/gate-hub.js) の ETag 照合が 412 を返して起きる。内部からの注入はしない。
// GitHub (tests/e2e/helpers/gate-github.js の模擬) でも同じ4点を確かめ、加えてリポジトリからAの短文メモが消えないことを見る
// (まとめ保存が最新の head を土台にして古い版で上書きし、Aの短文メモが消えていた・イシュー#616)。
// 書き方の決まりは tests/e2e/gate/README.md。npm run lint:e2e-gate が確かめる。
import { readFileSync } from 'node:fs';
import { test, expect } from '../helpers/test-base.js';
import { bootAppForTest } from '../helpers/gate-setup.js';
import { createHubStateForTest, seedHubDataForTest, seedHubLoginForTest, mockHubForTest, waitForHubStartupForTest, waitForHubFileContainsForTest } from '../helpers/gate-hub.js';
import { createMockGitHubForTest, seedGitHubDataForTest, seedGitHubLoginForTest, mockGitHubForTest, waitForGitHubFileContainsForTest } from '../helpers/gate-github.js';
import { prepareOtherDeviceForTest, closeOtherDeviceForTest } from '../helpers/gate-device.js';

const BOOK = 'フィクスチャの本 1';
const MEMO_A = '門のE2E J6-4 端末Aが先に書いた短文メモ';
const MEMO_B = '門のE2E J6-4 端末Bが古い版のまま書いた短文メモ';

const bookButton = (page) => page.getByRole('button', { name: BOOK, exact: true }).first();
const memoBox = (page) => page.locator('.note-textarea[data-scope="all"]:visible').first();
const savedNote = (page) => page.locator('.save-note-status:visible').first();
const conflictDialog = (page) => page.locator('#sync-conflict-dialog');

test('@gate J6-4 ハブ：2台で同じ本の短文メモを書いて衝突すると、選び方が出て、書き出しと読み込みで失われない', async ({ page }) => {
    let hub = null;
    let other = null;
    let exported = null;

    await test.step('前提: ハブに蔵書を置き、端末Aでハブにログインして保存先をハブにした状態でアプリを開く', async () => {
        hub = createHubStateForTest();
        seedHubDataForTest(hub);
        await seedHubLoginForTest(page, hub, { method: 'hub', library: false });
        await mockHubForTest(page, hub);
        await bootAppForTest(page);
        await waitForHubStartupForTest(page);
    });

    await test.step('前提: 別の端末Bを用意する (同じハブにログイン済み・端末内の蔵書は空)', async () => {
        other = await prepareOtherDeviceForTest(page, hub);
    });

    await test.step('操作: 端末Bでアプリを開いておく (この時点のハブの中身を読む)', async () => {
        await other.goto('index.html');
        await expect(other.locator('#loading')).toBeHidden({ timeout: 15000 });
        await expect(bookButton(other)).toBeVisible();
    });

    await test.step('操作: 端末Aで本を開き、短文メモを書いて「保存済み」を待つ', async () => {
        await bookButton(page).click();
        await memoBox(page).fill(MEMO_A);
        await expect(savedNote(page)).toContainText('保存済み');
    });

    await test.step('前提: 端末Aの短文メモがハブに届くのを待つ', async () => {
        await waitForHubFileContainsForTest(hub, 'private/notes.json', MEMO_A);
    });

    await test.step('操作: 端末Bで (古い版のまま) 同じ本を開き、別の短文メモを書く', async () => {
        await bookButton(other).click();
        await memoBox(other).fill(MEMO_B);
        await expect(savedNote(other)).toContainText('保存できませんでした。', { timeout: 20000 }); // 食い違いで止まる = 「保存済み」にならない;
    });

    await test.step('確認: 端末Bに「保存先とこの端末の両方が変わっています」が出て、3つの選び方が見え、最初は「この端末の内容を書き出す」にフォーカスがある', async () => {
        await expect(conflictDialog(other)).toBeVisible({ timeout: 20000 });
        await expect(conflictDialog(other)).toContainText('保存先とこの端末の両方が変わっています');
        await expect(conflictDialog(other).getByRole('button', { name: '保存先の内容を読み込む' })).toBeVisible();
        await expect(conflictDialog(other).getByRole('button', { name: 'この端末の内容で保存先を上書き' })).toBeVisible();
        await expect(conflictDialog(other).getByRole('button', { name: 'この端末の内容を書き出す' })).toBeFocused();
        await expect(conflictDialog(other).getByRole('button')).toHaveCount(3);
    });

    await test.step('操作: 「この端末の内容を書き出す」を押し、書き出されたファイルを受け取る', async () => {
        const download = other.waitForEvent('download');
        await conflictDialog(other).getByRole('button', { name: 'この端末の内容を書き出す' }).click();
        exported = await download;
    });

    await test.step('確認: 書き出したファイルに、端末Bの短文メモが入っている', async () => {
        expect(readFileSync(await exported.path(), 'utf-8')).toContain(MEMO_B);
    });

    await test.step('操作: もう一度出たダイアログで「保存先の内容を読み込む」を押し、読み込みが終わってから本を開く', async () => {
        await expect(conflictDialog(other)).toBeVisible();
        const reloaded = other.waitForEvent('load');
        await conflictDialog(other).getByRole('button', { name: '保存先の内容を読み込む' }).click();
        await reloaded;
        await expect(other.locator('#loading')).toBeHidden({ timeout: 15000 });
        await expect(other.getByText('最新のデータを確認中')).toHaveCount(0, { timeout: 15000 });
        // 再読込の前に開いていた本の詳細は、読み込み後もそのまま開いている (PC は右の欄・iPhone は全面で一覧を覆う)。
        // 開いていない時だけ一覧から本を開く (イシュー#616 で webkit を流して分かった)
        await expect(memoBox(other).or(bookButton(other)).first()).toBeVisible();
        if (!(await memoBox(other).isVisible())) await bookButton(other).click();
    });

    await test.step('確認: 端末Bに、端末Aの短文メモが見える', async () => {
        await expect(memoBox(other)).toHaveValue(MEMO_A);
    });

    await test.step('前提: 別の端末を閉じる', async () => {
        await closeOtherDeviceForTest(other);
    });
});

test('@gate J6-4 GitHub：2台で同じ本の短文メモを書いて衝突すると、選び方が出て、書き出しと読み込みで失われず、リポジトリからAの短文メモも消えない', async ({ page }) => {
    let gh = null;
    let other = null;
    let exported = null;

    await test.step('前提: リポジトリに蔵書を置き、端末Aを GitHub に接続した (保存先 = そのリポジトリ) 状態でアプリを開く', async () => {
        gh = createMockGitHubForTest();
        seedGitHubDataForTest(gh);
        await seedGitHubLoginForTest(page, gh);
        await mockGitHubForTest(page, gh);
        await bootAppForTest(page);
        await waitForHubStartupForTest(page);
    });

    await test.step('前提: 別の端末Bを用意する (同じリポジトリに接続済み・端末内の蔵書は空)', async () => {
        other = await prepareOtherDeviceForTest(page, gh);
    });

    await test.step('操作: 端末Bでアプリを開いておく (この時点のリポジトリの中身を読む)', async () => {
        await other.goto('index.html');
        await expect(other.locator('#loading')).toBeHidden({ timeout: 15000 });
        await expect(bookButton(other)).toBeVisible();
    });

    await test.step('操作: 端末Aで本を開き、短文メモを書いて「保存済み」を待つ', async () => {
        await bookButton(page).click();
        await memoBox(page).fill(MEMO_A);
        await expect(savedNote(page)).toContainText('保存済み');
    });

    await test.step('前提: 端末Aの短文メモがリポジトリに届くのを待つ', async () => {
        await waitForGitHubFileContainsForTest(gh, 'private/notes.json', MEMO_A);
    });

    await test.step('操作: 端末Bで (古い版のまま) 同じ本を開き、別の短文メモを書く', async () => {
        await bookButton(other).click();
        await memoBox(other).fill(MEMO_B);
        await expect(savedNote(other)).toContainText('保存できませんでした。', { timeout: 20000 }); // 食い違いで止まる = 「保存済み」にならない;
    });

    await test.step('確認: 端末Bに「保存先とこの端末の両方が変わっています」が出て、3つの選び方が見え、最初は「この端末の内容を書き出す」にフォーカスがある', async () => {
        await expect(conflictDialog(other)).toBeVisible({ timeout: 20000 });
        await expect(conflictDialog(other)).toContainText('保存先とこの端末の両方が変わっています');
        await expect(conflictDialog(other).getByRole('button', { name: '保存先の内容を読み込む' })).toBeVisible();
        await expect(conflictDialog(other).getByRole('button', { name: 'この端末の内容で保存先を上書き' })).toBeVisible();
        await expect(conflictDialog(other).getByRole('button', { name: 'この端末の内容を書き出す' })).toBeFocused();
        await expect(conflictDialog(other).getByRole('button')).toHaveCount(3);
    });

    await test.step('確認: リポジトリの短文メモは端末Aのまま (端末Bの古い版で上書きされていない)', async () => {
        await expect(waitForGitHubFileContainsForTest(gh, 'private/notes.json', MEMO_A)).resolves.toBeUndefined();
    });

    await test.step('操作: 「この端末の内容を書き出す」を押し、書き出されたファイルを受け取る', async () => {
        const download = other.waitForEvent('download');
        await conflictDialog(other).getByRole('button', { name: 'この端末の内容を書き出す' }).click();
        exported = await download;
    });

    await test.step('確認: 書き出したファイルに、端末Bの短文メモが入っている', async () => {
        expect(readFileSync(await exported.path(), 'utf-8')).toContain(MEMO_B);
    });

    await test.step('操作: もう一度出たダイアログで「保存先の内容を読み込む」を押し、読み込みが終わってから本を開く', async () => {
        await expect(conflictDialog(other)).toBeVisible();
        const reloaded = other.waitForEvent('load');
        await conflictDialog(other).getByRole('button', { name: '保存先の内容を読み込む' }).click();
        await reloaded;
        await expect(other.locator('#loading')).toBeHidden({ timeout: 15000 });
        await expect(other.getByText('最新のデータを確認中')).toHaveCount(0, { timeout: 15000 });
        // 再読込の前に開いていた本の詳細は、読み込み後もそのまま開いている。開いていない時だけ一覧から本を開く
        await expect(memoBox(other).or(bookButton(other)).first()).toBeVisible();
        if (!(await memoBox(other).isVisible())) await bookButton(other).click();
    });

    await test.step('確認: 端末Bに、端末Aの短文メモが見える', async () => {
        await expect(memoBox(other)).toHaveValue(MEMO_A);
    });

    await test.step('前提: 別の端末を閉じる', async () => {
        await closeOtherDeviceForTest(other);
    });
});
