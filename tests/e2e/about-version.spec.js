// 設定「アプリ情報」のバージョンの行 (イシュー#875・ADR-013 案A)。
//  1. アプリ名の行の直後に「バージョン v1.0.0」が見え、字が index.html の data-app-release と同じ
//     (字の置き場は index.html の1か所だけ・tag との照合は npm run lint:app-release)。
//  2. エラー情報の説明は「アプリの更新の番号」と書き、「アプリの版」と書かない (送る中身は変えない)。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { openSettingsByClick } from './helpers/settings.js';
import { readAppRelease } from '../../scripts/release/lib.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtureUserData = readFileSync(join(here, '../fixtures/fixture-userdata.json'), 'utf-8');
const fixtureLibrary = readFileSync(join(here, '../fixtures/fixture-library.json'), 'utf-8');
const appRelease = readAppRelease(readFileSync(join(here, '../../index.html'), 'utf-8'));

async function bootApp(page) {
    await page.addInitScript(([userData, library]) => {
        localStorage.setItem('virtualBookshelf_userData', userData);
        localStorage.setItem('virtualBookshelf_library', library);
        localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local' }));
    }, [fixtureUserData, fixtureLibrary]);
    await page.goto('index.html');
    await page.waitForFunction(() => window.bookshelf && window.bookshelf.userData);
}

test('設定「アプリ情報」にバージョンの行が出て、字が index.html の data-app-release と同じ (イシュー#875)', async ({ page }) => {
    expect(appRelease).toMatch(/^v\d+\.\d+\.\d+$/);
    await bootApp(page);
    await openSettingsByClick(page, 'about-section');
    await expect(page.locator('#settings-modal')).toHaveClass(/show/);
    const row = page.locator('#about-section .about-version');
    await expect(row).toBeVisible();
    await expect(row.locator('.ui-row-name')).toHaveText('バージョン');
    await expect(row.locator('.ui-row-value')).toHaveText(appRelease);
    // アプリ名の見出しの箱の、最初の行
    const appBox = page.locator('#about-section .ui-group').filter({ has: page.locator('.ui-group-title', { hasText: /^AsayakeBookshelf$/ }) }).locator('.ui-box');
    await expect(appBox.locator('> .ui-row').first()).toHaveClass(/about-version/);
    // エラー情報の説明
    await expect(page.locator('#settings-modal')).toContainText('アプリの更新番号・画面の種類');
    await expect(page.locator('#settings-modal')).not.toContainText('アプリの版');
});
