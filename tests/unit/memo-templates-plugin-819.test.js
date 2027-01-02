// イシュー#819 step3: memo-templates 0.4.0 (テンプレートを複数作って名前を付け、書く時に選んで入れる)。
// 経路で確かめる: 本物の BookshelfPluginAPI の forPlugin('memo-templates') に activate を通し、
// 管理の画面は registerSettings で登録された render を host に描いてボタンを押す。
// 見る物: setConfig (= userData.settings.pluginConfig['memo-templates'] と saveUserData) に渡る形と、
// コアの一覧 (getBookMemoTemplateList の forNew) と新しいメモの本文 (getBookMemoTemplateBody)。
// 古いコア (#818・bookMemoTemplateApi 無し) は模擬の api で、既定の1つだけを forNew 無しで登録することを見る。
import { describe, it, expect, beforeAll, vi } from 'vitest';

const ID = 'memo-templates';
const book = { asin: 'B000000819', title: '本', authors: '著者' };
const BUILTIN_BODY = '## 要点\n\n## 感想\n\n## 引用';

let API, mod;
beforeAll(async () => {
    await import('../../js/icons.js');
    await import('../../js/plugin-api.js');
    API = window.BookshelfPluginAPI;
    mod = await import('../../plugins-sample/memo-templates/index.js');
});

function boot(pluginConfig) {
    const settings = pluginConfig === undefined ? {} : { pluginConfig: { [ID]: pluginConfig } };
    const app = { books: [book], userData: { settings, notes: {} }, saveUserData: vi.fn(async () => {}) };
    const core = new API(app);
    const p = core.forPlugin(ID);
    mod.activate(p);
    const host = document.createElement('div');
    document.body.append(host);
    const render = core.getPluginSettingsRenderer(ID);
    const open = (ctx) => { render(host, p, ctx); return host; };
    const cfg = () => app.userData.settings.pluginConfig?.[ID];
    const list = () => core.getBookMemoTemplateList().filter(t => t.pluginId === ID);
    return { app, core, p, host, open, cfg, list };
}
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); };
const rows = (host) => [...host.querySelectorAll('.mt-list .mt-row')];
const rowNames = (host) => rows(host).map(r => r.querySelector('.mt-row-name').textContent);
const starred = (host) => [...host.querySelectorAll('.mt-row.is-default .mt-row-name')].map(n => n.textContent);
async function fillAndSave(host, { name, body, def } = {}) {
    if (name !== undefined) host.querySelector('.mt-name').value = name;
    if (body !== undefined) host.querySelector('.mt-body').value = body;
    if (def !== undefined) host.querySelector('.mt-default').checked = def;
    host.querySelector('.mt-save').click();
    await flush();
}
const tpl = (id, name, body = `## ${name}\n`) => ({ id, name, body });

describe('初めて (設定が無い)', () => {
    it('組み込みの1つが★既定で、新しいメモに入る。起動では setConfig しない', () => {
        const { app, core, list, cfg, open } = boot();
        expect(list()).toEqual([{ key: `${ID}/reading-memo`, label: '読書メモ（記事向け）', pluginId: ID, forNew: true }]);
        expect(core.getBookMemoTemplateBody(book)).toBe(BUILTIN_BODY);
        expect(app.saveUserData).not.toHaveBeenCalled();
        expect(cfg()).toBeUndefined();
        const host = open();
        expect(rowNames(host)).toEqual(['読書メモ（記事向け）']);
        expect(starred(host)).toEqual(['読書メモ（記事向け）']);
        expect(host.querySelector('.mt-row-first').textContent).toBe('## 要点');
        // 開いただけでも書かない
        expect(app.saveUserData).not.toHaveBeenCalled();
    });

    it('寄与のバッジに memo と settings が付く', () => {
        const { core } = boot();
        expect(core.getPluginContributions(ID)).toEqual(expect.arrayContaining(['memo', 'settings']));
    });
});

describe('コアの管理の面から開いた時 (ctx.setHeader・#819 step6)', () => {
    it('一覧は頭を既定に戻し、編集は題と「← 戻る」(一覧へ) をコアの頭に渡す。中に題 (.mt-title) は描かない', () => {
        const { host, open } = boot();
        const calls = [];
        open({ surface: 'page', setHeader: (h) => calls.push(h) });
        expect(calls.at(-1)).toBeNull();
        host.querySelector('.mt-new').click();
        expect(calls.at(-1).title).toBe('新しいテンプレート');
        expect(host.querySelector('.mt-title')).toBeNull();
        calls.at(-1).back();
        expect(calls.at(-1)).toBeNull();
        expect(host.querySelector('.mt-new')).not.toBeNull();
        host.querySelector('.mt-row').click();
        expect(calls.at(-1).title).toBe('テンプレートを直す');
    });
});

describe('作る・直す・消す・既定を変える (管理の画面から)', () => {
    it('作る: 組み込みも含めた形で保存し、既定にしなければ forNew:false で一覧に出る', async () => {
        const { app, core, cfg, list, open } = boot();
        const host = open();
        host.querySelector('.mt-new').click();
        expect(host.querySelector('.mt-title').textContent).toBe('新しいテンプレート');
        expect(host.querySelector('.mt-del')).toBeNull();
        await fillAndSave(host, { name: '  問いのメモ ', body: '## 問い\r\n\r\n## 答え\r\n' });
        expect(app.saveUserData).toHaveBeenCalledTimes(1);
        const c = cfg();
        expect(c.v).toBe(1);
        expect(c.defaultId).toBe('reading-memo');
        expect(c.templates).toHaveLength(2);
        expect(c.templates[0]).toEqual({ id: 'reading-memo', name: '読書メモ（記事向け）', body: '## 要点\n\n## 感想\n\n## 引用\n' });
        expect(c.templates[1].id).toMatch(/^t[0-9a-z]+[0-9a-z]{4}$/);
        expect(c.templates[1]).toMatchObject({ name: '問いのメモ', body: '## 問い\n\n## 答え\n' });
        const newKey = `${ID}/${c.templates[1].id}`;
        expect(list().find(t => t.key === newKey)).toMatchObject({ label: '問いのメモ', forNew: false });
        expect(list().find(t => t.key === `${ID}/reading-memo`).forNew).toBe(true);
        expect(core.buildBookMemoTemplateBodyByKey(newKey, book)).toBe('## 問い\n\n## 答え');
        // 一覧へ戻り、知らせが出る
        expect(rowNames(host)).toEqual(['読書メモ（記事向け）', '問いのメモ']);
        expect(host.querySelector('.mt-msg').textContent).toBe('保存しました。');
    });

    it('作って既定にする: 新しいメモの本文がそれになり、組み込みは forNew:false', async () => {
        const { core, cfg, list, open } = boot();
        const host = open();
        host.querySelector('.mt-new').click();
        await fillAndSave(host, { name: '短い', body: '## ひとこと\n', def: true });
        expect(cfg().defaultId).toBe(cfg().templates[1].id);
        expect(core.getBookMemoTemplateBody(book)).toBe('## ひとこと');
        expect(list().filter(t => t.forNew).map(t => t.label)).toEqual(['短い']);
        expect(starred(host)).toEqual(['短い']);
    });

    it('直す: 名前を変えても id は変わらず、本文も新しい物が入る', async () => {
        const { core, cfg, open } = boot();
        const host = open();
        rows(host)[0].click();
        expect(host.querySelector('.mt-title').textContent).toBe('テンプレートを直す');
        expect(host.querySelector('.mt-name').value).toBe('読書メモ（記事向け）');
        expect(host.querySelector('.mt-default').checked).toBe(true);
        await fillAndSave(host, { name: '読書メモ', body: '## 要点\n\n## 感想\n' });
        expect(cfg().templates).toEqual([{ id: 'reading-memo', name: '読書メモ', body: '## 要点\n\n## 感想\n' }]);
        expect(cfg().defaultId).toBe('reading-memo');
        expect(core.getBookMemoTemplateList().map(t => t.label)).toEqual(['読書メモ']);
        expect(core.getBookMemoTemplateBody(book)).toBe('## 要点\n\n## 感想');
    });

    it('直す時に既定を外すと既定なし (defaultId null) になる', async () => {
        const { core, cfg, open } = boot();
        const host = open();
        rows(host)[0].click();
        await fillAndSave(host, { def: false });
        expect(cfg().defaultId).toBeNull();
        expect(core.getBookMemoTemplateBody(book)).toBeNull(); // コアの雛形 (# 題名) になる
    });

    it('削除: 確かめの箱で［キャンセル］なら保存しない。［削除］で消え、既定だった時は既定なしになる', async () => {
        const { app, core, cfg, open } = boot({ v: 1, templates: [tpl('ta', 'A'), tpl('tb', 'B')], defaultId: 'ta' });
        const host = open();
        rows(host)[0].click();
        const del = host.querySelector('.mt-del');
        expect(del.textContent).toBe('削除');
        window.confirmDialog = vi.fn(async () => false);
        del.click();
        await flush();
        expect(window.confirmDialog).toHaveBeenCalledWith({ title: 'テンプレート「A」を削除しますか？', message: '取り消せません。書いた読書ノートは変わりません。', okLabel: '削除', danger: true });
        expect(app.saveUserData).not.toHaveBeenCalled();
        expect(host.querySelector('.mt-name').value).toBe('A');
        window.confirmDialog = vi.fn(async () => true);
        del.click();
        await flush();
        expect(app.saveUserData).toHaveBeenCalledTimes(1);
        expect(cfg()).toEqual({ v: 1, templates: [tpl('tb', 'B')], defaultId: null });
        expect(core.getBookMemoTemplateList().map(t => t.label)).toEqual(['B']);
        expect(core.getBookMemoTemplateBody(book)).toBeNull();
        expect(host.querySelector('.mt-msg').textContent).toBe('テンプレート「A」を削除しました。');
    });

    it('消す: 既定でない物を消しても既定は変わらない。キャンセルでは何も変わらない', async () => {
        const { app, cfg, open } = boot({ v: 1, templates: [tpl('ta', 'A'), tpl('tb', 'B')], defaultId: 'ta' });
        const host = open();
        rows(host)[1].click();
        host.querySelector('.mt-cancel').click();
        expect(app.saveUserData).not.toHaveBeenCalled();
        expect(rowNames(host)).toEqual(['A', 'B']);
        rows(host)[1].click();
        window.confirmDialog = vi.fn(async () => true);
        host.querySelector('.mt-del').click();
        await flush();
        expect(cfg()).toEqual({ v: 1, templates: [tpl('ta', 'A')], defaultId: 'ta' });
    });

    it('［キャンセル］は、本体の goBack が在ればそれに任せる (打ちかけの確かめは本体が出す)', () => {
        const { open } = boot({ v: 1, templates: [tpl('ta', 'A')], defaultId: 'ta' });
        const ctx = { surface: 'page', setHeader: vi.fn(), goBack: vi.fn() };
        const host = open(ctx);
        rows(host)[0].click();
        host.querySelector('.mt-cancel').click();
        expect(ctx.goBack).toHaveBeenCalledTimes(1);
        expect(host.querySelector('.mt-name')).not.toBeNull(); // 自分では一覧へ戻らない
        ctx.setHeader.mock.calls.at(-1)[0].back();
        expect(rowNames(host)).toEqual(['A']);
    });

    it('全部消した後は組み込みに戻らない (templates: [] は「設定済みで0個」)', async () => {
        const { core, open } = boot({ v: 1, templates: [], defaultId: null });
        const host = open();
        expect(rowNames(host)).toEqual([]);
        expect(core.getBookMemoTemplateList()).toEqual([]);
        expect(core.getBookMemoTemplateBody(book)).toBeNull();
    });

    it('既定なし（タイトルだけ）を押すと defaultId が null になり、どれも forNew:false', async () => {
        const { core, cfg, list, open } = boot();
        const host = open();
        const none = host.querySelector('.mt-none');
        expect(none.classList.contains('is-default')).toBe(false);
        none.click();
        await flush();
        expect(cfg()).toEqual({ v: 1, templates: [{ id: 'reading-memo', name: '読書メモ（記事向け）', body: BUILTIN_BODY + '\n' }], defaultId: null });
        expect(list().map(t => t.forNew)).toEqual([false]);
        expect(core.getBookMemoTemplateBody(book)).toBeNull();
        expect(host.querySelector('.mt-none').classList.contains('is-default')).toBe(true);
        expect(starred(host)).toEqual(['既定なし（タイトルだけ）']);
    });

    it('別の端末の変更 (読み直しの後の books:changed) で登録がそろう', () => {
        const { app, core, list } = boot();
        app.userData.settings.pluginConfig = { [ID]: { v: 1, templates: [tpl('tx', 'X', '## X\n')], defaultId: 'tx' } };
        core._emit('books:changed', {});
        expect(list().map(t => [t.label, t.forNew])).toEqual([['X', true]]);
        expect(core.getBookMemoTemplateBody(book)).toBe('## X');
    });

    it('壊れた行・無い defaultId は捨てる', () => {
        const { list } = boot({ v: 1, templates: [tpl('ta', 'A'), { id: 'tb' }, null, tpl('ta', 'A2')], defaultId: 'nope' });
        expect(list().map(t => [t.label, t.forNew])).toEqual([['A', false]]);
    });
});

describe('上限 (超える時は保存を止めて理由を出す)', () => {
    const cases = [
        ['名前が空', { name: '   ', body: 'x' }, '名前が空です。'],
        ['名前が41字', { name: 'あ'.repeat(41), body: 'x' }, '名前は40字までです（いま41字）。'],
        ['同じ名前', { name: '読書メモ（記事向け）', body: 'x' }, '同じ名前のテンプレートがあります。'],
        ['本文が空', { name: 'N', body: ' \n ' }, '本文が空です。'],
        ['本文が10001字', { name: 'N', body: 'あ'.repeat(10001) }, '本文は10000字までです（いま10001字）。'],
    ];
    for (const [title, draft, msg] of cases) {
        it(`${title} → 保存しない`, async () => {
            const { app, open } = boot();
            const host = open();
            host.querySelector('.mt-new').click();
            await fillAndSave(host, draft);
            expect(host.querySelector('.mt-err').textContent).toBe(msg);
            expect(app.saveUserData).not.toHaveBeenCalled();
            expect(host.querySelector('.mt-name')).not.toBeNull(); // 編集のまま
        });
    }

    it('ちょうど40字の名前・10000字の本文・絵文字1字は通る', async () => {
        const { cfg, open } = boot();
        const host = open();
        host.querySelector('.mt-new').click();
        await fillAndSave(host, { name: '📚' + 'あ'.repeat(39), body: 'あ'.repeat(10000) });
        expect(cfg().templates).toHaveLength(2);
    });

    it('自分の名前のまま直すのは同じ名前に当たらない', async () => {
        const { app, open } = boot();
        const host = open();
        rows(host)[0].click();
        await fillAndSave(host, { body: '## 要点\n' });
        expect(app.saveUserData).toHaveBeenCalledTimes(1);
    });

    it('30個ある時は「新しいテンプレート」で編集に入らず理由を出す。直すのはできる', async () => {
        const thirty = Array.from({ length: 30 }, (_, i) => tpl(`t${String(i).padStart(2, '0')}`, `T${i}`));
        const { app, open } = boot({ v: 1, templates: thirty, defaultId: 't00' });
        const host = open();
        host.querySelector('.mt-new').click();
        expect(host.querySelector('.mt-name')).toBeNull();
        expect(host.querySelector('.mt-msg').textContent).toBe('テンプレートは30個までです。使わない物を削除すると作れます。');
        expect(mod.validateTemplate(thirty, { name: 'new', body: 'x' }, null)).toMatch(/30個まで/);
        rows(host)[0].click();
        await fillAndSave(host, { name: 'T0改' });
        expect(app.saveUserData).toHaveBeenCalledTimes(1);
    });
});

describe('古いコア (#818・bookMemoTemplateApi が無い)', () => {
    function oldApi(config) {
        const calls = [];
        const api = {
            getConfig: () => ({ ...(config || {}) }),
            setConfig: vi.fn(async () => {}),
            registerBookMemoTemplate: vi.fn((o) => { calls.push(o); return { ...o }; }),
            removeBookMemoTemplate: vi.fn(),
            registerSettings: vi.fn(),
            injectCSS: vi.fn(),
            on: vi.fn()
        };
        mod.activate(api);
        return { api, calls };
    }

    it('既定の1つだけを forNew 無しで登録する', () => {
        const { calls } = oldApi({ v: 1, templates: [tpl('ta', 'A'), tpl('tb', 'B'), tpl('tc', 'C')], defaultId: 'tb' });
        expect(calls).toHaveLength(1);
        expect(calls[0].id).toBe('tb');
        expect(calls[0].label).toBe('B');
        expect('forNew' in calls[0]).toBe(false);
        expect(calls[0].build()).toBe('## B\n');
    });

    it('初めてなら組み込みの1つ・既定なしなら何も登録しない (= コアの # 題名)', () => {
        expect(oldApi().calls.map(c => c.id)).toEqual(['reading-memo']);
        expect(oldApi({ v: 1, templates: [tpl('ta', 'A')], defaultId: null }).calls).toEqual([]);
    });

    it('起動では setConfig を呼ばない', () => {
        expect(oldApi().api.setConfig).not.toHaveBeenCalled();
    });
});
