// アフィリエイト開示文言の整理・各ポリシーの施行日明記 (イシュー#410)
//  1. 設定「このアプリについて」のアフィリエイト開示文から、不要な「（公開ページにもその旨が
//     控えめに表示されます）」を削除した (ハヘロ指示 2026-11-01)。この一文が再混入していないか
//     表示で確認する。
//  2. legal/*.html (terms/privacy/tokushoho) の冒頭に「施行日: {{RELEASE_DATE}}」と
//     「施行日より前の版は効力を持たない」旨の1行を追加した。両方が実際に表示されることを確認する。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openSettingsByClick } from './helpers/settings.js';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');

async function bootApp(page) {
    await page.addInitScript(([userData, library]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [fixtureUserData, fixtureLibrary]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
}

test('設定「このアプリについて」のアフィリエイト開示文に「控えめ」が無い (イシュー#410)', async ({ page }) => {
    await bootApp(page);
    await openSettingsByClick(page, 'about-section');
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    const affiliateText = await page.locator('.about-affiliate').innerText();
    expect(affiliateText).toContain('アフィリエイト開示');
    expect(affiliateText).toContain('Amazon.co.jp アソシエイト');
    expect(affiliateText).not.toContain('控えめ');
});

for (const [file, title] of [
    ['legal/terms.html', '利用規約'],
    ['legal/privacy.html', 'プライバシーポリシー'],
    ['legal/tokushoho.html', '特定商取引法に基づく表記'],
]) {
    test(`${title} (${file}) に施行日と旧版無効化の1行がある (イシュー#410)`, async ({ page }) => {
        await page.goto(file);
        await expect(page.locator('h1')).toHaveText(title);
        const updated = await page.locator('p.updated').first().innerText();
        expect(updated).toMatch(/施行日/);
        const effectiveNote = await page.locator('p.effective-note').first().innerText();
        expect(effectiveNote).toContain('施行日から効力を生じます');
        expect(effectiveNote).toContain('施行日以降は効力を持ちません');
        // 改定履歴の節が新設されていること
        await expect(page.locator('h2:text("改定履歴")')).toHaveCount(1);
    });
}

// イシュー#915: エラー情報で送る中身の語は、設定の説明 (index.html #err-report-row) と
// プライバシーポリシー (legal/privacy.html「エラー情報」の行) で同じにする。?v= の番号は
// 「アプリの更新の番号」と書き、「アプリの版」(=バージョン v1.0.0 の方・docs/ui-terms.json app-release) とは書かない。
const ERR_REPORT_WORDS = ['アプリの更新の番号', '画面の種類', 'エラーの1行目'];
test('エラー情報で送る中身の語が、設定の説明とプライバシーポリシーで同じ (イシュー#915)', async ({ page }) => {
    await bootApp(page);
    await openSettingsByClick(page, 'about-section');
    const hint = page.locator('#err-report-row .memo-config-hint');
    for (const w of ERR_REPORT_WORDS) await expect(hint).toContainText(w);
    await expect(hint).not.toContainText('アプリの版');
    await page.goto('legal/privacy.html');
    const cell = page.locator('tr', { has: page.locator('th', { hasText: /^エラー情報$/ }) }).locator('td');
    await expect(cell).toHaveCount(1);
    for (const w of ERR_REPORT_WORDS) await expect(cell).toContainText(w);
    await expect(cell).not.toContainText('アプリの版');
});

// イシュー#1084: 広告の呼び名は「アソシエイト ID」。「タグ」は記事のタグだけに使う (docs/ui-terms.json)。
// 用語の検査 (lint:terms) は legal/ を合否に入れず、空白なしの「アソシエイトタグ」も拾わないので、ここで戻りを止める。
const OLD_AD_WORDS = /(アソシエイト|アフィリエイト)\s*タグ|(自分|運営者?)のタグ/;
for (const [file, title] of [
    ['legal/terms.html', '利用規約'],
    ['legal/privacy.html', 'プライバシーポリシー'],
]) {
    test(`広告の呼び名が、${title}とアプリで同じ (イシュー#1084)`, async ({ page }) => {
        await bootApp(page);
        await openSettingsByClick(page, 'about-section');
        await expect(page.locator('.about-affiliate')).toContainText('アソシエイト ID');
        await page.goto(file);
        const main = page.locator('main');
        await expect(main).not.toContainText(OLD_AD_WORDS);
        await expect(main).toContainText('アソシエイト ID');
    });
}
