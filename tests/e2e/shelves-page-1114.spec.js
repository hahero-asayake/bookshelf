// イシュー#1114 (ADR-268・269): 本棚管理のページ (#/shelves)。操作の表の行の番号 (S01〜S14・N01・N02・F01〜F08) ごとに、
// 幅1280と390で確かめる。試験の名前に、その試験が見ている行の番号を書く。画面の操作だけで書き、アプリの内部は呼ばない
// (結果は画面と、端末の控え・模擬の保存先に書かれた中身で見る)。
import { test, expect } from './helpers/test-base.js';
import { readFileSync } from 'node:fs';
import { waitForAppLoaded } from './helpers/app-misc.js';
import { createHubStateForTest, resetHubStateForTest, seedHubLoginForTest, mockHubForTest, seedHubDataForTest, waitForHubStartupForTest } from './helpers/gate-hub.js';
import { shortenSyncRetryForTest } from './helpers/gate-sync-retry.js';

const read = (f) => readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const ALL = 'fixall001';
const B = [1, 2, 3, 4, 5].map((i) => `B00000000${i}`);
// すべての本 > 小説 > 日本の小説 > 短編集・長編 ／ 小説 > 海外の小説 ／ SF ／ 散歩の本
const SHELVES = [
    ['nov', '小説', ALL, [0, 1, 2, 3]], ['jp', '日本の小説', 'nov', [0, 1, 2]], ['jp1', '短編集', 'jp', [0]], ['jp2', '長編', 'jp', [1]],
    ['ov', '海外の小説', 'nov', [3]], ['sf', 'SF', ALL, [1]], ['walk', '散歩の本', ALL, [4]],
].map(([id, name, parent, books]) => ({ id, internalId: `${id}iid`, name, iconName: 'library', description: '', parent: parent === ALL ? ALL : `${parent}iid`, books: books.map((i) => B[i]), notes: {}, isSpecial: false }));
const ORDER = ['すべての本', '小説', '日本の小説', '短編集', '長編', '海外の小説', 'SF', '散歩の本'];
const hub = createHubStateForTest();

for (const width of [1280, 390]) {
    const phone = width < 901;
    test.describe(`本棚管理 幅${width}`, () => {
        test.use({ viewport: { width, height: 844 }, hasTouch: phone });

        // store: 'device' = 保存先なし (この端末の控えだけ) ／ 'hub' = 模擬のハブ。mixed: 一番上の本棚を1つおきに「親なし」にする
        async function start(page, { store = 'device', hash = '#/home', mixed = false } = {}) {
            const list = SHELVES.map((s) => ({ ...s }));
            if (mixed) list.filter((s) => s.parent === ALL).forEach((s, i) => { if (i % 2) s.parent = null; });
            const ud = JSON.parse(read('fixture-userdata.json'));
            ud.bookshelves = [ud.bookshelves[0], ...list];
            ud.bookOrder = { all: B };
            if (store === 'hub') {
                resetHubStateForTest(hub);
                seedHubDataForTest(hub);
                const put = (path, data) => hub.files.set(path, { content: JSON.stringify(data), etag: `"s-${path}"` });
                put('private/bookshelves.json', { bookshelves: [{ internalId: ALL, slug: 'all', name: 'すべての本', isSpecial: true }, ...list.map(({ id, books, notes, ...m }) => ({ ...m, slug: id }))] });
                for (const s of list) put(`private/bookshelves/${s.id}.json`, { books: s.books });
                await seedHubLoginForTest(page, hub, { method: 'hub' });
                await mockHubForTest(page, hub);
            }
            await page.addInitScript(([u, l, local]) => {
                if (sessionStorage.getItem('s1114')) return;
                sessionStorage.setItem('s1114', '1');
                localStorage.setItem('virtualBookshelf_userData', u);
                localStorage.setItem('virtualBookshelf_library', l);
                localStorage.setItem('bookshelf_treeExpanded_v1', JSON.stringify(JSON.parse(u).bookshelves.map((s) => s.internalId))); // 左の列の木は全部開いておく
                if (local) localStorage.setItem('bookshelf_sync', JSON.stringify({ method: 'local', methodChosen: true }));
            }, [JSON.stringify(ud), read('fixture-library.json'), store === 'device']);
            await page.goto(`index.html${hash}`);
            await waitForAppLoaded(page);
            if (store === 'hub') await waitForHubStartupForTest(page);
        }
        const face = (page) => page.locator('#shelves-page');
        const row = (page, name) => page.locator('#shelves-page .shelf-row').filter({ has: page.locator(`.shelf-name b:text-is("${name}")`) });
        const names = (page) => page.locator('#shelves-page .shelf-row .shelf-name b').allTextContents();
        const editor = (page) => page.locator('#shelves-page .shelf-editor');
        const nameField = (page) => page.locator('#bookshelf-name');
        const act = (page, a) => editor(page).locator(`[data-act="${a}"]`);
        const toast = (page, text) => page.locator('.toast', { hasText: text });
        const saveState = (page) => page.locator('#shelves-save-state');
        const saved = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('virtualBookshelf_userData')).bookshelves);
        const savedShelf = async (page, id) => (await saved(page)).find((s) => s.id === id);
        const hubShelf = (id) => JSON.parse(hub.files.get('private/bookshelves.json').content).bookshelves.find((s) => s.slug === id);
        const hubWrites = () => hub.requests.filter((r) => ['PUT', 'POST', 'DELETE'].includes(r.method) && r.path.startsWith('/data/')).length;
        const metaWrites = () => hub.writes.filter((w) => w.path === 'private/bookshelves.json').length;
        const pick = (page, label) => page.locator('#tree-node-menu [role="menuitem"]', { hasText: label }).click();

        // 左の列の「管理」(スマホは下のメニューの「本棚」で引き出しを出してから)
        async function openPage(page) {
            if (phone && !(await page.evaluate(() => document.body.classList.contains('drawer-open')))) await page.locator('[data-mobile-nav="shelves"]').click();
            await page.locator('#sidebar-manage-bookshelves').click();
            await expect(face(page)).toBeVisible();
            await expect(row(page, 'すべての本')).toBeVisible();
        }
        async function boot(page, opts) { await start(page, opts); await openPage(page); }
        async function openEdit(page, name) {
            await row(page, name).locator('.shelf-name').click();
            await expect(editor(page)).toBeVisible();
        }
        // つまみを掴んで、相手の行の高さの at (0=上端・1=下端) の所に落とす
        async function drag(page, from, to, at) {
            if (await editor(page).count()) await page.keyboard.press('Escape'); // 編集の欄が開いていると、狭い幅では行が画面の外に出る
            const g = await row(page, from).locator('.shelf-grip').boundingBox(), t = await row(page, to).boundingBox();
            const a = { x: g.x + g.width / 2, y: g.y + g.height / 2 }, z = { x: t.x + t.width / 2, y: t.y + t.height * at };
            if (!phone) {
                await page.mouse.move(a.x, a.y); await page.mouse.down();
                await page.mouse.move(a.x, a.y + 8, { steps: 3 }); await page.mouse.move(z.x, z.y, { steps: 6 }); await page.mouse.move(z.x, z.y);
                await page.mouse.up();
                return;
            }
            // 指の模擬 (tests/e2e/touch-reorder.spec.js と同じ道)。実機の指は見ていない
            await page.evaluate(async ([a, z]) => {
                const wait = (ms) => new Promise((r) => setTimeout(r, ms));
                const ev = (type, p) => new PointerEvent(type, { bubbles: true, cancelable: true, pointerType: 'touch', pointerId: 77, clientX: p.x, clientY: p.y });
                document.elementFromPoint(a.x, a.y).dispatchEvent(ev('pointerdown', a)); await wait(550);
                document.dispatchEvent(ev('pointermove', { x: a.x, y: a.y + 8 })); document.dispatchEvent(ev('pointermove', z)); await wait(60);
                document.dispatchEvent(ev('pointerup', z));
            }, [a, z]);
        }

        test('S01 閉じる: スマホは左上の「←」、パソコンは Esc。ブラウザの戻るでも前の画面へ戻る', async ({ page }) => {
            await boot(page);
            await expect(page).toHaveURL(/#\/shelves$/);
            const back = page.locator('#shelves-page-back');
            if (phone) { await expect(back).toHaveAccessibleName('前の画面へ戻る'); await back.click(); } else { await expect(back).toBeHidden(); await page.keyboard.press('Escape'); }
            await expect(face(page)).toBeHidden();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
            await openPage(page);
            await page.goBack();
            await expect(face(page)).toBeHidden();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
        });

        test('S02 本棚を追加: 一番下に行ができ、名前の欄が選ばれた状態で開く', async ({ page }) => {
            await boot(page);
            await page.locator('#add-bookshelf').click();
            expect((await names(page)).at(-1)).toBe('新しい本棚');
            await expect(nameField(page)).toBeFocused();
            await page.keyboard.type('旅の本');
            await page.keyboard.press('Enter');
            await expect(row(page, '旅の本')).toBeVisible();
            expect((await saved(page)).at(-1)).toMatchObject({ name: '旅の本', parent: ALL, books: [] });
            await page.locator('#add-bookshelf').click();
            await page.locator('#add-bookshelf').click();
            expect((await names(page)).slice(-2)).toEqual(['新しい本棚', '新しい本棚 2']);
        });

        test('S03 S05 S06 S07 行: 木の順に、アイコン・名前・冊数・錠・字下げが出る', async ({ page }) => {
            await boot(page);
            expect(await names(page)).toEqual(ORDER);
            expect(await page.locator('#shelves-page .shelf-count').allTextContents()).toEqual(['5冊', '4冊', '3冊', '1冊', '1冊', '1冊', '1冊', '1冊']);
            await expect(row(page, '小説').locator('.shelf-icon svg')).toBeVisible();
            await expect(row(page, 'すべての本').locator('.shelf-grip')).toHaveAttribute('title', '移動不可');
            const x = async (n) => (await row(page, n).locator('.shelf-name b').boundingBox()).x;
            const step = phone ? 20 : 28;
            expect(Math.round(await x('小説') - await x('すべての本'))).toBe(step);
            expect(Math.round(await x('短編集') - await x('小説'))).toBe(step * 2);
            // つまみ・冊数・「…」は、どの段でも縦にそろう
            for (const c of ['.shelf-grip', '.shelf-more']) {
                const xs = await page.locator(`#shelves-page ${c}`).evaluateAll((l) => [...new Set(l.map((e) => Math.round(e.getBoundingClientRect().left)))]);
                expect(xs, c).toHaveLength(1);
            }
            expect(await page.evaluate(() => { const b = document.querySelector('#shelves-page-body'); return b.scrollWidth - b.clientWidth; })).toBe(0);
        });

        test('S04 F06 説明: 開くと今の説明が出て、書くと保存される', async ({ page }) => {
            await boot(page);
            await openEdit(page, '小説');
            await page.locator('#bookshelf-description').fill('国内と海外の小説。');
            await expect.poll(async () => (await savedShelf(page, 'nov')).description).toBe('国内と海外の小説。');
            await openEdit(page, 'SF');
            await openEdit(page, '小説');
            await expect(page.locator('#bookshelf-description')).toHaveValue('国内と海外の小説。');
        });

        test('S08 つまみで、同じ親の中と別の親の中へ動かす。［元に戻す］で戻る', async ({ page }) => {
            await boot(page);
            await drag(page, '散歩の本', 'SF', 0.1);
            await expect(toast(page, '「散歩の本」を「小説」の下へ移動しました')).toBeVisible();
            expect(await names(page)).toEqual(['すべての本', '小説', '日本の小説', '短編集', '長編', '海外の小説', '散歩の本', 'SF']);
            await toast(page, '散歩の本').getByRole('button', { name: '元に戻す' }).click();
            await expect.poll(() => names(page)).toEqual(ORDER);
            // 別の親の中の、「短編集」の後ろへ
            await drag(page, 'SF', '短編集', 0.9);
            await page.locator('.cfm-ok').click();
            await expect.poll(() => names(page)).toEqual(['すべての本', '小説', '日本の小説', '短編集', 'SF', '長編', '海外の小説', '散歩の本']);
            expect((await savedShelf(page, 'sf')).parent).toBe('jpiid');
        });

        // イシュー#1205: 送っている間に指を止めたまま離すと、送る前に指の下に在った行へ落ちていた
        test('S08 上の端で止めて送った後、止めたまま離すと、見えている行の所に落ちる', async ({ page }) => {
            await boot(page);
            await page.setViewportSize({ width, height: 420 });
            const box = page.locator('#shelves-page-body');
            const top = () => box.evaluate((e) => Math.round(e.scrollTop));
            await row(page, '散歩の本').locator('.shelf-grip').scrollIntoViewIfNeeded();
            await box.evaluate((e) => { e.scrollTop = e.scrollHeight; });
            expect(await top()).toBeGreaterThan(40);
            const g = await row(page, '散歩の本').locator('.shelf-grip').boundingBox();
            const x = g.x + g.width / 2, y = (await box.boundingBox()).y + 30;
            await page.mouse.move(x, g.y + g.height / 2); await page.mouse.down();
            await page.mouse.move(x, y, { steps: 6 });
            await expect.poll(top).toBe(0);
            const under = await page.evaluate(([px, py]) => { const r = document.elementsFromPoint(px, py).map((e) => e.closest('.shelf-row:not(.drag-ghost)')).find(Boolean); return r && r.querySelector('.shelf-name b').textContent; }, [x, y]);
            const mark = page.locator('#shelves-page .shelf-row[data-drop-zone]');
            expect(under).toBeTruthy();
            await expect(mark.locator('.shelf-name b')).toHaveText(under);
            await page.mouse.up();
        });

        test('S09 つまみで別の本棚の中へ入れる: 確かめの箱でやめると動かず、進むと入る', async ({ page }) => {
            await boot(page);
            await drag(page, '散歩の本', 'SF', 0.5);
            await expect(page.locator('.cfm-box')).toContainText('「散歩の本」を「SF」の下へ移動します。');
            await page.locator('.cfm-cancel').click();
            expect(await names(page)).toEqual(ORDER);
            await drag(page, '散歩の本', 'SF', 0.5);
            await page.locator('.cfm-ok').click();
            await expect(toast(page, '「散歩の本」を「SF」の子の本棚に移動しました')).toBeVisible();
            const s = await saved(page);
            expect(s.find((b) => b.id === 'walk').parent).toBe('sfiid');
            expect(s.find((b) => b.id === 'sf').books).toEqual([B[1], B[4]]); // 子の本が親にも入る
            await toast(page, '散歩の本').getByRole('button', { name: '元に戻す' }).click();
            await expect.poll(async () => (await savedShelf(page, 'walk')).parent).toBe(ALL);
            expect((await savedShelf(page, 'sf')).books).toEqual([B[1]]);
        });

        test('S10 編集: 行を押しても、「…」の「編集」でも開く。開くのは1つだけ', async ({ page }) => {
            await boot(page);
            await openEdit(page, '小説');
            await expect(row(page, '小説').locator('.shelf-name')).toHaveAttribute('aria-expanded', 'true');
            await row(page, 'SF').locator('.shelf-more').click();
            await pick(page, '編集');
            await expect(editor(page)).toHaveCount(1);
            await expect(nameField(page)).toHaveValue('SF');
        });

        test('S11 削除: 編集の欄と「…」のどちらからも、確かめの箱を通る', async ({ page }) => {
            await boot(page);
            await openEdit(page, '長編');
            await act(page, 'delete').click();
            await page.locator('.cfm-cancel').click();
            await expect(row(page, '長編')).toBeVisible();
            await act(page, 'delete').click();
            await page.locator('.cfm-ok').click();
            await expect(row(page, '長編')).toHaveCount(0);
            await expect(row(page, '日本の小説').locator('.shelf-name')).toBeFocused();
            await row(page, '日本の小説').locator('.shelf-more').click();
            await pick(page, '削除');
            await expect(page.locator('.cfm-box')).toContainText('下の子の本棚もまとめて削除されます');
            await page.locator('.cfm-ok').click();
            await expect.poll(() => names(page)).toEqual(['すべての本', '小説', '海外の小説', 'SF', '散歩の本']);
            expect((await saved(page)).map((s) => s.id)).toEqual(['all', 'nov', 'ov', 'sf', 'walk']);
        });

        test('S12 S13 上へ移動・下へ移動: 編集の欄と「…」。端の向きは押せない', async ({ page }) => {
            await boot(page);
            await openEdit(page, 'SF');
            await act(page, 'down').click();
            await expect(toast(page, '「SF」を末尾へ移動しました')).toBeVisible();
            await expect(act(page, 'down')).toHaveAttribute('aria-disabled', 'true');
            await act(page, 'down').dispatchEvent('click'); // aria-disabled = 押しても何も起きない
            expect((await names(page)).slice(-2)).toEqual(['散歩の本', 'SF']);
            await row(page, 'SF').locator('.shelf-more').click();
            await expect(page.locator('#tree-node-menu [data-act="down"]')).toHaveAttribute('aria-disabled', 'true');
            await pick(page, '上へ移動');
            await expect.poll(() => names(page)).toEqual(ORDER);
            await act(page, 'up').click();
            await expect(toast(page, '「SF」を先頭へ移動しました')).toBeVisible();
            await expect(act(page, 'up')).toHaveAttribute('aria-disabled', 'true');
            expect((await saved(page)).filter((s) => s.parent === ALL).map((s) => s.id)).toEqual(['sf', 'nov', 'walk']);
        });

        test('S14 子の本棚を追加: 編集の欄と「…」から、その本棚の中に作る', async ({ page }) => {
            await boot(page);
            await openEdit(page, 'SF');
            await act(page, 'add-child').click();
            await page.keyboard.type('宇宙');
            await page.keyboard.press('Enter');
            await expect(page.locator('#bookshelf-parent option:checked')).toHaveText('SF');
            await row(page, 'SF').locator('.shelf-more').click();
            await pick(page, '子の本棚を追加');
            expect((await names(page)).slice(-4)).toEqual(['SF', '宇宙', '新しい本棚', '散歩の本']);
            expect((await saved(page)).find((s) => s.name === '宇宙')).toMatchObject({ parent: 'sfiid', books: [] }); // 0冊で始まる (イシュー#1167)
            expect((await savedShelf(page, 'sf')).books).toEqual([B[1]]);
        });

        test('N01 折りたたみと展開。折りたたんだ行に子の数が出る', async ({ page }) => {
            await boot(page);
            const fold = row(page, '小説').locator('.shelf-fold');
            await expect(fold).toHaveAccessibleName('「小説」の子の本棚を折りたたむ');
            await fold.click();
            expect(await names(page)).toEqual(['すべての本', '小説', 'SF', '散歩の本']);
            await expect(row(page, '小説').locator('.shelf-name small')).toHaveText('子の本棚 2');
            await expect(fold).toBeFocused();
            await fold.click();
            expect(await names(page)).toEqual(ORDER);
            await expect(row(page, 'SF').locator('.shelf-fold')).toHaveCount(0);
        });

        test('N02 この本棚を開く。戻ると、本棚管理の前の画面が出る', async ({ page }) => {
            await boot(page);
            await row(page, 'SF').locator('.shelf-more').click();
            await expect(page.locator('#tree-node-menu [role="menuitem"]').first()).toHaveText('この本棚を開く');
            await pick(page, 'この本棚を開く');
            await expect(face(page)).toBeHidden();
            await expect(page).toHaveURL(/#\/bookshelf\/sf$/);
            await page.goBack();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
            await expect(face(page)).toBeHidden();
        });

        test('F01 もう一度行を押すと閉じ、打った名前は残る。続けてほかの行を押しても、その押しが効く', async ({ page }) => {
            await boot(page);
            await openEdit(page, 'SF');
            await nameField(page).fill('空想科学');
            await row(page, 'SF').locator('.shelf-name').click(); // 0.8秒を待たない
            await expect(editor(page)).toHaveCount(0);
            await expect(row(page, '空想科学')).toBeVisible();
            await openEdit(page, '空想科学');
            await nameField(page).fill('SF');
            await row(page, '小説').locator('.shelf-name').click();
            await expect(nameField(page)).toHaveValue('小説');
            expect((await savedShelf(page, 'sf')).name).toBe('SF');
        });

        test('F02 名前: 変えると、行・左の列・題に出る。空と同じ名前は保存せず、赤い字を出す', async ({ page }) => {
            await boot(page);
            await openEdit(page, '日本の小説');
            await nameField(page).fill('日本の物語');
            await expect(row(page, '日本の物語')).toBeVisible();
            await expect(page.locator('#sidebar-bookshelf-tree')).toContainText('日本の物語');
            await nameField(page).fill('');
            await expect(page.locator('#bookshelf-name-error')).toContainText('名前が空のため保存していません。');
            await expect(nameField(page)).toHaveAttribute('aria-invalid', 'true');
            expect(await nameField(page).evaluate((f) => getComputedStyle(f).borderTopColor === getComputedStyle(document.querySelector('#bookshelf-name-error')).color)).toBe(true); // 欄の線も赤い
            await nameField(page).fill('海外の小説');
            await expect(page.locator('#bookshelf-name-error')).toHaveText('「小説」の下に「海外の小説」という本棚がすでにあります。別の名前にしてください。');
            expect((await savedShelf(page, 'jp')).name).toBe('日本の物語');
            await nameField(page).fill('日本');
            await expect(page.locator('#bookshelf-name-error')).toHaveText('');
            await expect.poll(async () => (await savedShelf(page, 'jp')).name).toBe('日本');
        });

        test('F02 長い名前は、幅が変わっても欄の中で全部見える', async ({ page }) => {
            await boot(page);
            await openEdit(page, '短編集');
            await nameField(page).fill('とても長い名前の本棚をここに書いて、欄の中で折り返しても全部の字が見えるかを確かめます');
            const over = () => nameField(page).evaluate((f) => f.scrollHeight - f.clientHeight);
            expect(await over()).toBeLessThanOrEqual(0);
            await page.setViewportSize({ width: phone ? 320 : 940, height: 844 });
            await expect.poll(over).toBeLessThanOrEqual(0);
            expect(await page.evaluate(() => { const b = document.querySelector('#shelves-page-body'); return b.scrollWidth - b.clientWidth; })).toBe(0);
        });

        test('F03 親の本棚の欄: 親の名前が先で、道筋が後ろ。4段目でも親の名前が見える', async ({ page }) => {
            await boot(page);
            await openEdit(page, '長編');
            await act(page, 'add-child').click(); // 4段目
            const sel = page.locator('#bookshelf-parent');
            await expect(sel.locator('option:checked')).toHaveText('長編（小説 / 日本の小説）');
            expect(await sel.locator('option').allTextContents()).toEqual(['すべての本（最上位）', '小説', '日本の小説（小説）', '短編集（小説 / 日本の小説）', '長編（小説 / 日本の小説）', '海外の小説（小説）', 'SF', '散歩の本']);
            // 欄の中の幅に、親の名前と「（」までが入る (後ろは「…」で切れてよい)
            const w = await sel.evaluate((el) => {
                const cs = getComputedStyle(el), c = document.createElement('canvas').getContext('2d');
                c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
                return { room: el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), need: c.measureText('長編（…').width };
            });
            expect(w.need).toBeLessThanOrEqual(w.room);
        });

        test('本棚を追加した直後: 編集の欄の全体が見える所まで送る。欄が画面より高い時は、名前の欄が見える', async ({ page }) => {
            const inView = (sel) => page.locator(sel).evaluate((el) => {
                const r = el.getBoundingClientRect(), v = document.querySelector('#shelves-page-body').getBoundingClientRect();
                return r.top >= v.top - 1 && r.bottom <= Math.min(v.bottom, innerHeight) + 1;
            });
            await page.setViewportSize({ width, height: 800 });
            await boot(page);
            for (let i = 0; i < 4; i++) await page.locator('#add-bookshelf').click(); // 一覧が画面より長くなるまで足す
            await expect(nameField(page)).toBeFocused();
            expect(await inView('#shelves-page .shelf-editor')).toBe(true);
            expect(await page.locator('#shelves-page-body').evaluate((b) => b.scrollTop)).toBeGreaterThan(0);
            await page.setViewportSize({ width, height: phone ? 330 : 260 });
            await page.locator('#add-bookshelf').click();
            await expect(nameField(page)).toBeFocused();
            expect(await page.evaluate(() => document.querySelector('#shelves-page .shelf-editor').offsetHeight > document.querySelector('#shelves-page-body').clientHeight)).toBe(true);
            expect(await inView('#bookshelf-name')).toBe(true);
        });

        test('F03 F04 親の本棚: 直下は「すべての本（最上位）」。替えると確かめの箱を通って移る', async ({ page }) => {
            await boot(page);
            await openEdit(page, 'SF');
            const sel = page.locator('#bookshelf-parent');
            await expect(sel.locator('option:checked')).toHaveText('すべての本（最上位）');
            const hint = editor(page).getByText('この本棚に追加した本は、親の本棚にも入ります。');
            await expect(hint).toBeHidden(); // 親が「すべての本」の時は出さない (イシュー#1167)
            await sel.selectOption({ label: '小説' });
            await page.locator('.cfm-cancel').click();
            await expect(sel.locator('option:checked')).toHaveText('すべての本（最上位）');
            await sel.selectOption({ label: '小説' });
            await page.locator('.cfm-ok').click();
            await expect.poll(async () => (await savedShelf(page, 'sf')).parent).toBe('noviid');
            await expect(hint).toBeVisible();
            await sel.selectOption({ index: 0 });
            await expect(page.locator('.cfm-box')).toContainText('「すべての本」の下へ移動します。');
            await page.locator('.cfm-ok').click();
            await expect.poll(async () => (await savedShelf(page, 'sf')).parent).toBe(ALL);
            await expect(hint).toBeHidden();
            await openEdit(page, 'すべての本');
            await expect(sel).toBeDisabled();
            await expect(editor(page)).toContainText('「すべての本」は移動・削除の対象外です。');
            await expect(act(page, 'delete')).toHaveCount(0);
        });

        test('F03 作っている途中で親を替えると、確かめ無しで替わり、0冊のまま。新しい親の本は変わらない', async ({ page }) => {
            await boot(page);
            await page.locator('#add-bookshelf').click();
            await page.locator('#bookshelf-parent').selectOption({ label: '小説' });
            await expect(page.locator('.cfm-box')).toHaveCount(0);
            await expect.poll(async () => (await saved(page)).at(-1)).toMatchObject({ parent: 'noviid', books: [] });
            expect((await savedShelf(page, 'nov')).books).toEqual([B[0], B[1], B[2], B[3]]);
        });

        test('F05 アイコン: 選ぶとその場で替わる', async ({ page }) => {
            await boot(page);
            await openEdit(page, 'SF');
            await page.locator('#bookshelf-icon-trigger').click();
            const cell = page.locator('#icon-picker-grid .icon-picker-cell:not([data-icon-value="library"])').first();
            const v = await cell.getAttribute('data-icon-value');
            await cell.click();
            await expect.poll(async () => (await savedShelf(page, 'sf')).iconName).toBe(v);
            await expect(editor(page)).toBeVisible();
        });

        test('F07 元に戻す: 移動の後に別の本棚の名前を変えても、名前の変更は残る', async ({ page }) => {
            await boot(page);
            await openEdit(page, 'SF');
            await act(page, 'up').click();
            await page.keyboard.press('Escape'); // 欄を閉じて、次に押す行を画面の上の方に出す (下の方の行は知らせに重なる)
            await openEdit(page, '小説');
            await nameField(page).fill('物語');
            await page.keyboard.press('Enter');
            await expect(row(page, '物語')).toBeVisible();
            await toast(page, '「SF」を').getByRole('button', { name: '元に戻す' }).click();
            await expect.poll(() => names(page)).toEqual(ORDER.map((n) => (n === '小説' ? '物語' : n)));
            expect((await savedShelf(page, 'nov')).name).toBe('物語');
        });

        test('F08 すぐ保存: 打っている間は保存先へ書かず、止めると1回にまとまる。頭に時刻が出る', async ({ page }) => {
            await boot(page, { store: 'hub' });
            await openEdit(page, 'SF');
            await expect(saveState(page)).toHaveText(/保存済み \d{1,2}:\d{2}/);
            const before = hubWrites(), meta = metaWrites();
            await nameField(page).fill('');
            await nameField(page).pressSequentially('空想の科学', { delay: 120 });
            expect(hubWrites()).toBe(before);
            await expect(saveState(page)).toHaveText('保存中…');
            await expect.poll(() => hubShelf('sf').name, { timeout: 15_000 }).toBe('空想の科学');
            await expect(saveState(page)).toHaveText(/保存済み \d{1,2}:\d{2}/, { timeout: 15_000 });
            expect(metaWrites() - meta).toBe(1); // 本棚の一覧のファイルは1回だけ
        });

        test('F08 保存に失敗した時: 「保存できませんでした」と［再試行］が出て、打った名前は消えない', async ({ page }) => {
            await shortenSyncRetryForTest(page, [100, 100, 100]);
            await boot(page, { store: 'hub' });
            await openEdit(page, 'SF');
            hub.failWrites = true;
            await nameField(page).fill('空想');
            await expect(saveState(page)).toContainText('保存できませんでした', { timeout: 15_000 });
            await expect(nameField(page)).toHaveValue('空想');
            hub.failWrites = false;
            await saveState(page).getByRole('button', { name: '再試行' }).click();
            await expect(saveState(page)).toHaveText(/保存済み \d{1,2}:\d{2}/, { timeout: 15_000 });
            expect(hubShelf('sf').name).toBe('空想');
        });

        for (const leave of ['読み直す', 'タブを閉じる', '画面を移る']) {
            test(`F08 名前を打って0.8秒たたないうちに${leave}と、打った名前が残る`, async ({ page, context }) => {
                await boot(page);
                await openEdit(page, 'SF');
                await nameField(page).fill('空想');
                let p = page;
                if (leave === '読み直す') await page.reload();
                else if (leave === 'タブを閉じる') { await page.close({ runBeforeUnload: true }); p = await context.newPage(); await p.goto('index.html#/shelves'); } else if (phone) { await page.locator('[data-mobile-nav="home"]').click(); await expect(face(page)).toBeHidden(); } else { await page.locator('#sidebar-settings').click(); await expect(page.locator('#settings-modal')).toBeVisible(); }
                await expect.poll(async () => (await savedShelf(p, 'sf'))?.name).toBe('空想');
            });
        }

        test('変換中は保存せず、Enter で確定しても欄は閉じない', async ({ page }) => {
            await boot(page);
            await openEdit(page, 'SF');
            await nameField(page).focus();
            // 変換の始まりと途中 (打った字は欄に入っているが、確定していない)
            await nameField(page).evaluate((f) => {
                f.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
                f.value = 'くうそう';
                f.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, data: 'くうそう', inputType: 'insertCompositionText' }));
                f.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', isComposing: true }));
            });
            await page.waitForTimeout(1200); // 保存しない事を見るので、保存までの0.8秒より長く待つ
            expect((await savedShelf(page, 'sf')).name).toBe('SF');
            await nameField(page).evaluate((f) => { f.value = '空想'; f.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '空想' })); });
            await expect.poll(async () => (await savedShelf(page, 'sf')).name).toBe('空想');
            await expect(editor(page)).toBeVisible();
        });

        test('キーボードだけで、開く・名前を変える・下へ移動・閉じる・削除ができる', async ({ page }) => {
            await boot(page);
            const until = async (loc) => { for (let i = 0; i < 60; i++) { if (await loc.evaluate((e) => e === document.activeElement).catch(() => false)) return; await page.keyboard.press('Tab'); } throw new Error('Tab で着かない'); };
            await page.locator('#add-bookshelf').focus();
            await until(row(page, 'SF').locator('.shelf-name'));
            await page.keyboard.press('Enter');
            await until(nameField(page));
            await page.keyboard.press('ControlOrMeta+a');
            await page.keyboard.type('空想');
            await page.keyboard.press('Enter');
            await expect(row(page, '空想')).toBeVisible();
            await expect(nameField(page)).toBeFocused();
            await until(act(page, 'down'));
            await page.keyboard.press('Enter');
            await expect.poll(async () => (await names(page)).at(-1)).toBe('空想');
            await expect(act(page, 'down')).toBeFocused(); // 端に着いてもフォーカスが落ちない
            await page.keyboard.press('Escape'); // 欄だけを閉じる
            await expect(editor(page)).toHaveCount(0);
            await expect(face(page)).toBeVisible();
            await expect(row(page, '空想').locator('.shelf-name')).toBeFocused();
            await until(row(page, '空想').locator('.shelf-more'));
            await page.keyboard.press('Enter');
            await expect(page.locator('#tree-node-menu')).toBeVisible();
            await expect(page.locator('#tree-node-menu [role="menuitem"]').first()).toBeFocused();
            await page.keyboard.press('End');
            await expect(page.locator('#tree-node-menu [data-act="delete"]')).toBeFocused();
            await page.keyboard.press('Enter');
            await expect(page.locator('.cfm-box')).toBeVisible();
            await page.locator('.cfm-ok').focus();
            await page.keyboard.press('Enter');
            await expect(row(page, '空想')).toHaveCount(0);
            await page.keyboard.press('Escape');
            await expect(face(page)).toBeHidden();
        });

        test('親が無い本棚と、親がすべての本の本棚が混ざっても、並びと上下の移動が正しい', async ({ page }) => {
            await boot(page, { mixed: true });
            expect(await names(page)).toEqual(ORDER);
            expect((await savedShelf(page, 'sf')).parent).toBeNull();
            await openEdit(page, 'SF');
            await expect(page.locator('#bookshelf-parent option:checked')).toHaveText('すべての本（最上位）');
            await act(page, 'down').click();
            expect((await names(page)).slice(-2)).toEqual(['散歩の本', 'SF']);
            await act(page, 'up').click();
            expect(await names(page)).toEqual(ORDER);
            await drag(page, '散歩の本', 'SF', 0.1);
            await expect.poll(async () => (await names(page)).slice(-2)).toEqual(['散歩の本', 'SF']);
            await expect(page.locator('.cfm-box')).toHaveCount(0);
        });

        test('読み直しても同じページと編集の欄が出て、戻ると前の画面。小さい面が上に在った時も残る', async ({ page }) => {
            await boot(page);
            await openEdit(page, 'SF');
            await page.reload();
            await waitForAppLoaded(page);
            await expect(face(page)).toBeVisible();
            await expect(nameField(page)).toHaveValue('SF');
            await page.locator('#bookshelf-icon-trigger').click();
            await expect(page.locator('#icon-picker-modal')).toBeVisible();
            await page.reload();
            await waitForAppLoaded(page);
            await expect(face(page)).toBeVisible();
            await expect(page.locator('#icon-picker-modal')).toBeHidden();
            await expect(page).toHaveURL(/#\/shelves$/);
            await act(page, 'delete').click();
            await expect(page.locator('.cfm-box')).toBeVisible();
            await page.reload();
            await waitForAppLoaded(page);
            await expect(face(page)).toBeVisible();
            await expect(row(page, 'SF')).toBeVisible();
            await page.goBack();
            await expect(face(page)).toBeHidden();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
        });

        test('URL を直に開いて閉じると、すべての本に着く', async ({ page }) => {
            await start(page, { hash: '#/shelves' });
            await expect(row(page, '小説')).toBeVisible();
            if (phone) await page.locator('#shelves-page-back').click(); else await page.keyboard.press('Escape');
            await expect(face(page)).toBeHidden();
            await expect(page).toHaveURL(/#\/bookshelf\/all$/);
        });

        test('左の列・⌘K の入口: 編集・子の本棚を追加・本棚を追加が、このページで開く', async ({ page }) => {
            await start(page);
            const drawer = async () => { if (phone) await page.locator('[data-mobile-nav="shelves"]').click(); };
            await drawer();
            await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: 'SF' }).locator('.tree-more').click();
            await pick(page, '編集');
            await expect(nameField(page)).toHaveValue('SF');
            await page.goBack();
            await expect(face(page)).toBeHidden();
            await drawer();
            await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: '散歩の本' }).locator('.tree-more').click();
            await pick(page, '子の本棚を追加');
            await expect(page.locator('#bookshelf-parent option:checked')).toHaveText('散歩の本');
            await drawer();
            await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: 'SF' }).locator('.tree-more').click();
            await pick(page, '上へ移動');
            await expect(toast(page, '「SF」を先頭へ移動しました')).toBeVisible();
        });

        test('左の列の「＋→本棚を追加」と ⌘K の「本棚を追加」が、このページで編集の欄を開く', async ({ page }) => {
            await start(page);
            if (phone) await page.locator('[data-mobile-nav="shelves"]').click();
            await page.getByRole('button', { name: '本棚または本を追加' }).click();
            await page.locator('#sidebar-add-menu [data-act="shelf"]').click();
            await expect(face(page)).toBeVisible();
            await expect(nameField(page)).toHaveValue('新しい本棚');
            await expect(nameField(page)).toBeFocused();
            await page.goBack();
            await expect(face(page)).toBeHidden();
            await expect(page.locator('body')).toHaveClass(/app-view-main/);
            await page.keyboard.press('Control+k');
            await page.locator('#cmdk-input').fill('本棚を追加');
            await page.keyboard.press('Enter');
            await expect(nameField(page)).toHaveValue('新しい本棚 2');
            await page.goBack();
            await expect(face(page)).toBeHidden();
        });

        test('開いている本棚を消しても、ページは残り、戻るとすべての本が出る', async ({ page }) => {
            await start(page, { hash: '#/bookshelf/sf' });
            await openPage(page);
            await row(page, 'SF').locator('.shelf-more').click();
            await pick(page, '削除');
            await page.locator('.cfm-ok').click();
            await expect(row(page, 'SF')).toHaveCount(0);
            await expect(face(page)).toBeVisible();
            await expect(page).toHaveURL(/#\/shelves$/);
            if (phone) await page.locator('#shelves-page-back').click(); else await page.keyboard.press('Escape');
            await expect(face(page)).toBeHidden();
            await expect(page).toHaveURL(/#\/bookshelf\/all$/);
        });

        if (!phone) {
            test('設定との行き来: 上に重なり、戻ると前のページ。もう下に在るページを押すと、そこへ戻る', async ({ page }) => {
                await start(page);
                const M = page.locator('#sidebar-manage-bookshelves'), S = page.locator('#sidebar-settings'), set = page.locator('#settings-modal');
                await S.click();
                await expect(S).toHaveClass(/is-active/);
                await M.click();
                await expect(face(page)).toBeVisible();
                await expect(M).toHaveClass(/is-active/);
                await expect(S).not.toHaveClass(/is-active/);
                await page.goBack();
                await expect(face(page)).toBeHidden();
                await expect(set).toBeVisible();
                await page.goBack();
                await expect(set).toBeHidden();
                await M.click();
                await S.click();
                await expect(set).toBeVisible();
                await M.click();
                await expect(set).toBeHidden();
                await expect(face(page)).toBeVisible();
                await page.goBack(); // 段が余らない
                await expect(face(page)).toBeHidden();
                await expect(page.locator('body')).toHaveClass(/app-view-main/);
            });
        } else {
            test('本棚管理の上の引き出しから: 「管理」と「…→編集」を押すと引き出しが閉じ、戻ると前の画面が出る', async ({ page }) => {
                await start(page);
                await openPage(page);
                const drawer = page.locator('[data-mobile-nav="shelves"]');
                await drawer.click();
                await expect(page.locator('body')).toHaveClass(/drawer-open/);
                await page.locator('#sidebar-manage-bookshelves').click();
                await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
                await expect(face(page)).toBeVisible();
                await drawer.click();
                await page.locator('#sidebar-bookshelf-tree .tree-node', { hasText: 'SF' }).locator('.tree-more').click();
                await pick(page, '編集');
                await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
                await expect(nameField(page)).toHaveValue('SF');
                await expect.poll(() => page.evaluate(() => JSON.stringify(history.state) || '')).not.toContain('drawer');
                await page.waitForTimeout(200);
                await page.reload();
                await expect(nameField(page)).toHaveValue('SF'); // 読み直しても同じ欄が開く
                await page.goBack(); // 段が余らない
                await expect(face(page)).toBeHidden();
                await expect(page.locator('body')).toHaveClass(/app-view-main/);
            });

            test('下のメニューの4つ: 本棚管理の上で全部押せる', async ({ page }) => {
                await boot(page);
                const nav = (k) => page.locator(`[data-mobile-nav="${k}"]`);
                await expect(nav('shelves')).toHaveClass(/is-active/);
                const m = await face(page).boundingBox(), n = await page.locator('#mobile-bottom-nav').boundingBox();
                expect(m.y + m.height).toBeLessThanOrEqual(n.y + 1);
                await nav('shelves').click();
                await expect(page.locator('body')).toHaveClass(/drawer-open/);
                await page.goBack();
                await expect(page.locator('body')).not.toHaveClass(/drawer-open/);
                await expect(face(page)).toBeVisible();
                await nav('search').click();
                await expect(page.locator('#command-palette')).toBeVisible();
                await page.goBack();
                await expect(face(page)).toBeVisible();
                await nav('settings').click();
                await expect(page.locator('#settings-modal')).toBeVisible();
                await page.goBack();
                await expect(face(page)).toBeVisible();
                await nav('home').click();
                await expect(face(page)).toBeHidden();
                await expect(page.locator('body')).toHaveClass(/app-view-main/);
            });
        }
    });
}
