// イシュー#978 step2: 本体の口2つ。
// ① registerWidget の defaultLayout (既定の並びへの申告) → dashboard.defaultLayout() → getLayout() の空の枝・_resetLayout の保存。
// ② api.renderMarkdown (markdownToHtml を breaks:true で呼ぶだけ) と、markdownToHtml の opts.breaks。
// 経路: forPlugin(id).registerWidget / renderMarkdown を通す (dashboard や markdownToHtml の直呼びで「通った」ことにしない)。
import { describe, it, expect, vi, beforeAll } from 'vitest';

beforeAll(async () => {
    window.viewport = { onChange: () => () => {}, isNarrow: () => false };
    await import('../../js/ui/escape.js');
    await import('../../js/publish-article-store.js');
    await import('../../js/vendor/marked.umd.js');
    await import('../../js/publish-article-generator.js');
    await import('../../js/dashboard.js');
    await import('../../js/plugin-api.js');
});

function makeApp(widgets) {
    const app = {
        books: [], userData: { settings: {}, notes: {}, _storage: { main: { home: widgets ? { widgets } : {} } } },
        saveUserData: vi.fn(async () => {}),
    };
    app.dashboard = new window.BookshelfDashboard(app);
    app.dashboard.render = () => {};
    const api = new window.BookshelfPluginAPI(app);
    return { app, dash: app.dashboard, api };
}
const noop = () => {};
const BASE = () => window.BookshelfDashboard.DEFAULT_LAYOUT.map(w => w.id);
const layoutIds = (dash) => dash.getLayout().map(w => w.id);
const storedIds = (app) => (app.userData._storage.main.home.widgets || []).map(w => w.id);

describe('既定の並びへの申告 (registerWidget の defaultLayout)', () => {
    it('申告の在る部品は after の直後に入る (span は defaultSpan・spanMobile と config も載る)', () => {
        const { dash, api } = makeApp();
        api.forPlugin('p1').registerWidget({ id: 'memo', render: noop, defaultSpan: 6, defaultLayout: { after: 'today-pick', spanMobile: 'full', config: { a: 1 } } });
        const base = BASE();
        const at = base.indexOf('today-pick');
        expect(layoutIds(dash)).toEqual([...base.slice(0, at + 1), 'memo', ...base.slice(at + 1)]);
        const row = dash.getLayout().find(w => w.id === 'memo');
        expect(row).toMatchObject({ span: 6, spanMobile: 'full', config: { a: 1 } });
    });
    it('after が無い・並びに無い id なら末尾', () => {
        const { dash, api } = makeApp();
        api.forPlugin('p1').registerWidget({ id: 'a', render: noop, defaultLayout: {} });
        api.forPlugin('p1').registerWidget({ id: 'b', render: noop, defaultLayout: { after: 'no-such' } });
        expect(layoutIds(dash)).toEqual([...BASE(), 'a', 'b']);
    });
    it('申告が無い部品・形の違う申告は既定に入らない (形の違いは warn・登録は通る)', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        const { dash, api } = makeApp();
        api.forPlugin('p1').registerWidget({ id: 'plain', render: noop });
        expect(api.forPlugin('p1').registerWidget({ id: 'bad1', render: noop, defaultLayout: 'today-pick' })).toBe('bad1');
        api.forPlugin('p1').registerWidget({ id: 'bad2', render: noop, defaultLayout: { after: 3 } });
        api.forPlugin('p1').registerWidget({ id: 'bad3', render: noop, defaultLayout: { spanMobile: 'wide' } });
        expect(layoutIds(dash)).toEqual(BASE());
        expect(warn).toHaveBeenCalledTimes(3);
        warn.mockRestore();
    });
    // イシュー#986: 申告の span
    it('申告の span (その部品の allowedSizes の列数) が既定の並びの幅になる', () => {
        const { dash, api } = makeApp();
        api.forPlugin('p1').registerWidget({ id: 'wide', render: noop, defaultSpan: 6, allowedSizes: ['md', 'lg', 'xl'], defaultLayout: { after: 'today-pick', span: 12, spanMobile: 'full' } });
        expect(dash.getLayout().find(w => w.id === 'wide')).toMatchObject({ span: 12, spanMobile: 'full' });
        expect(dash._registry.wide.defaultSpan).toBe(6); // 足す時の幅は変えない
    });
    it('申告の span が選べる幅に無い (4・allowedSizes の外・数でない) 時は warn して defaultSpan・登録と既定の並びへの申告は通す', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
        const { dash, api } = makeApp();
        const p = api.forPlugin('p1');
        expect(p.registerWidget({ id: 's4', render: noop, defaultSpan: 6, defaultLayout: { span: 4 } })).toBe('s4');
        p.registerWidget({ id: 'sOut', render: noop, defaultSpan: 6, allowedSizes: ['sm', 'md'], defaultLayout: { span: 12 } });
        p.registerWidget({ id: 'sStr', render: noop, defaultSpan: 3, defaultLayout: { span: '12' } });
        const rows = dash.getLayout();
        expect(rows.find(w => w.id === 's4').span).toBe(6);
        expect(rows.find(w => w.id === 'sOut').span).toBe(6);
        expect(rows.find(w => w.id === 'sStr').span).toBe(3);
        expect(warn).toHaveBeenCalledTimes(3);
        warn.mockRestore();
    });
    it('span の無い古い申告は今のまま defaultSpan', () => {
        const { dash, api } = makeApp();
        api.forPlugin('p1').registerWidget({ id: 'old', render: noop, defaultSpan: 6, allowedSizes: ['md', 'lg', 'xl'], defaultLayout: { after: 'today-pick', config: { starter: true } } });
        expect(dash.getLayout().find(w => w.id === 'old')).toMatchObject({ span: 6, config: { starter: true } });
    });
    it('本体の既定の並び: recent-books 9 と today-pick 3 が同じ行 (スマホは縦に積む・#990)', () => {
        const { dash } = makeApp();
        const rows = dash.getLayout();
        const i = rows.findIndex(w => w.id === 'recent-books');
        expect(rows[i]).toMatchObject({ span: 9, spanMobile: 'full' });
        expect(rows[i + 1]).toMatchObject({ id: 'today-pick', span: 3, spanMobile: 'full' });
        expect(dash._registry['today-pick'].defaultSpan).toBe(6);
    });
    it('home.widgets が空でない (並びを持つ) 人には足さない', () => {
        const { dash, api } = makeApp([{ id: 'counter-total', span: 3 }, { id: 'today-pick', span: 6 }]);
        api.forPlugin('p1').registerWidget({ id: 'memo', render: noop, defaultLayout: { after: 'today-pick' } });
        expect(layoutIds(dash)).toEqual(['counter-total', 'today-pick']);
    });
    it('registry から消える (プラグインを切る) と既定から消える', () => {
        const { dash, api } = makeApp();
        const p = api.forPlugin('p1');
        p.registerWidget({ id: 'memo', render: noop, defaultLayout: { after: 'today-pick' } });
        expect(layoutIds(dash)).toContain('memo');
        p.removeWidget('memo');
        expect(layoutIds(dash)).toEqual(BASE());
    });
    it('同じ id を2回足さない (登録し直し)', () => {
        const { dash, api } = makeApp();
        const p = api.forPlugin('p1');
        p.registerWidget({ id: 'memo', render: noop, defaultLayout: { after: 'today-pick' } });
        p.registerWidget({ id: 'memo', render: noop, defaultLayout: { after: 'today-pick' } });
        expect(layoutIds(dash).filter(id => id === 'memo')).toHaveLength(1);
    });
    it('DEFAULT_LAYOUT そのものは書き換えない', () => {
        const before = JSON.stringify(window.BookshelfDashboard.DEFAULT_LAYOUT);
        const { dash, api } = makeApp();
        api.forPlugin('p1').registerWidget({ id: 'memo', render: noop, defaultLayout: { after: 'today-pick', config: { a: 1 } } });
        dash.getLayout()[0].span = 99;
        dash.defaultLayout().find(w => w.id === 'memo').config.a = 2;
        expect(JSON.stringify(window.BookshelfDashboard.DEFAULT_LAYOUT)).toBe(before);
        expect(dash.defaultLayout().find(w => w.id === 'memo').config).toEqual({ a: 1 });
    });
    it('「最初の並びに戻す」は申告の入った既定の並びを保存する', async () => {
        const { app, dash, api } = makeApp([{ id: 'counter-total', span: 3 }]);
        api.forPlugin('p1').registerWidget({ id: 'memo', render: noop, defaultLayout: { after: 'today-pick' } });
        window.confirmDialog = vi.fn(async () => true);
        dash._announce = noop;
        await dash._resetLayout();
        const base = BASE();
        const at = base.indexOf('today-pick');
        expect(storedIds(app)).toEqual([...base.slice(0, at + 1), 'memo', ...base.slice(at + 1)]);
        delete window.confirmDialog;
    });
});

describe('renderMarkdown (プラグイン API) と markdownToHtml の breaks', () => {
    const md = (t) => makeApp().api.forPlugin('p1').renderMarkdown(t);
    it('見出し・リスト・リンクを描く。a に target と rel', () => {
        const html = md('## 見出し\n\n- 1つ目\n- 2つ目\n\n[ハブ](https://bookshelf.asayake.org/top)');
        expect(html).toContain('<h2');
        expect(html).toMatch(/<ul>\s*<li>1つ目<\/li>/);
        expect(html).toContain('<a href="https://bookshelf.asayake.org/top" rel="nofollow noopener" target="_blank">ハブ</a>');
    });
    it('単独の改行は <br> (renderMarkdown は breaks:true)', () => {
        expect(md('1行目\n2行目')).toMatch(/1行目<br>\s*2行目/);
    });
    it('生 HTML はエスケープ・javascript: のリンクは字だけ', () => {
        const html = md('<script>alert(1)</script>\n\n[x](javascript:alert(1))');
        expect(html).not.toContain('<script>');
        expect(html).toContain('&lt;script&gt;');
        expect(html).not.toMatch(/<a /);
        expect(html).toContain('x');
    });
    it('空・null は空の文字列', () => {
        expect(md('')).toBe('');
        expect(md(null)).toBe('');
        expect(md(undefined)).toBe('');
    });
    it('markdownToHtml の既定 (公開の記事) は breaks:false のまま', () => {
        const html = window.PublishArticleGenerator.markdownToHtml('1行目\n2行目');
        expect(html).not.toContain('<br>');
        expect(window.PublishArticleGenerator.markdownToHtml('1行目\n2行目', { breaks: true })).toContain('<br>');
    });
});
