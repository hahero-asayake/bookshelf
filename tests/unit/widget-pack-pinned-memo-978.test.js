// イシュー#978: ピン留めメモ (widget-pack) の読む表示 (Markdown) と編集の切り替え・初めの本文・既定の並びへの申告。
// 動きは activate → registerWidget → 本体の registry の render (config 付き) → forPlugin の口 → BookshelfStorage → 保存先の模擬 を通して見る。
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
    activate, shouldPutPinnedMemoStarter, buildPinnedMemoFile, parsePinnedMemoBase,
    PINNED_MEMO_KEY, PINNED_MEMO_BASE_KEY, PINNED_MEMO_SEPARATOR, PINNED_MEMO_STARTER_URL, PINNED_MEMO_STARTER_TEXT,
} from '../../plugins-sample/widget-pack/index.js';

const FILE = 'plugins/widget-pack/data/pinned-memo.json';

beforeAll(async () => {
    window.viewport = { onChange: () => () => {}, isNarrow: () => false };
    await import('../../js/ui/pending-save.js');
    await import('../../js/storage.js');
    await import('../../js/ui/escape.js');
    await import('../../js/publish-article-store.js');
    await import('../../js/vendor/marked.umd.js');
    await import('../../js/publish-article-generator.js');
    await import('../../js/dashboard.js');
    await import('../../js/plugin-api.js');
});

describe('初めの本文: 入れる条件は4つ全部 (1つでも欠けたら入らない)', () => {
    const ok = { starter: true, fileKind: 'none', local: '', base: null };
    it('4つそろう → 入れる', () => expect(shouldPutPinnedMemoStarter(ok)).toBe(true));
    const cases = [
        ['既定の並びの行でない (starter が無い)', { starter: undefined }],
        ['starter が true でない (文字の "true")', { starter: 'true' }],
        ['保存先にファイルが在る', { fileKind: 'ok' }],
        ['保存先のファイルが読めない形', { fileKind: 'unknown' }],
        ['端末に本文が在る', { local: '前の本文' }],
        ['端末に印が在る (空の本文で突き合わせ済み)', { base: '' }],
        ['端末に印が在る (本文あり)', { base: 'x' }],
    ];
    for (const [name, diff] of cases) {
        it(`${name} → 入れない`, () => expect(shouldPutPinnedMemoStarter({ ...ok, ...diff })).toBe(false));
    }
});

describe('初めの本文の字と URL', () => {
    it('URL は公開ハブのホスト (wrangler.bookshelf.toml の routes) で道が /top', () => {
        const toml = readFileSync(resolve(process.cwd(), 'cf-worker/wrangler.bookshelf.toml'), 'utf8');
        const m = /\[\[routes\]\][^[]*?pattern\s*=\s*"([^"]+)"/.exec(toml);
        expect(m).not.toBeNull();
        const u = new URL(PINNED_MEMO_STARTER_URL);
        expect(u.protocol).toBe('https:');
        expect(u.host).toBe(m[1].replace(/\/\*$/, ''));
        expect(u.pathname).toBe('/top');
    });
    it('本文はリンクの行を持ち、描くと a の href が URL', () => {
        expect(PINNED_MEMO_STARTER_TEXT).toContain(`](${PINNED_MEMO_STARTER_URL})`);
        const div = document.createElement('div');
        div.innerHTML = window.PublishArticleGenerator.markdownToHtml(PINNED_MEMO_STARTER_TEXT, { breaks: true });
        const a = div.querySelector('a');
        expect(a.getAttribute('href')).toBe(PINNED_MEMO_STARTER_URL);
        expect(a.textContent).toBe('ほかの人が公開した記事を見る');
    });
});

// ===== 経路を通す =====
// face = 本体の Markdown の面 (イシュー#990)。既定は「面の口が無い本体」＝カードの中の欄で書く (#978 の姿を見る)。
// 関数を渡すとそれを openMarkdownEditor として使う。
function makeDevice(store, { md = true, face = null } = {}) {
    const dev = { failRead: false, writes: [] };
    const adapter = {
        async readText(path) { if (dev.failRead) throw new Error('HTTP 500'); return Object.prototype.hasOwnProperty.call(store, path) ? store[path] : null; },
        async writeText(path, content) { dev.writes.push({ path, content }); store[path] = content; },
        async writeJSON(path, data) { store[path] = JSON.stringify(data); },
        async deleteFile(path) { delete store[path]; },
    };
    const app = {
        books: [], userData: { settings: {}, notes: {}, _storage: { main: { home: {} } } },
        saveUserData: vi.fn(async () => {}), storage: new window.BookshelfStorage(adapter), _isSyncReady: () => true,
    };
    app.dashboard = new window.BookshelfDashboard(app);
    app.dashboard.render = () => {};
    dev.app = app;
    dev.core = new window.BookshelfPluginAPI(app);
    dev.start = () => {
        const papi = dev.core.forPlugin('widget-pack');
        dev.instance = activate({ ...papi, renderMarkdown: md ? papi.renderMarkdown : undefined, openMarkdownEditor: typeof face === 'function' ? face : undefined });
        return dev;
    };
    dev.stop = () => { if (dev.instance) dev.instance.deactivate(); dev.core.unregisterPlugin('widget-pack'); };
    /** 本体の既定の並びの行のとおりに描く (ホームがカードを描くのと同じ入口・config 付き) */
    dev.render = (config) => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        app.dashboard._registry['pinned-memo'].render(host, app, config || {});
        return {
            host,
            ta: host.querySelector('textarea.widget-pinned-memo'),
            view: host.querySelector('.wp-pm-view'),
            btn: host.querySelector('.wp-pm-toggle'),
            write: host.querySelector('.wp-pm-write'),
        };
    };
    dev.starterRow = () => app.dashboard.defaultLayout().find(w => w.id === 'pinned-memo');
    return dev;
}
const settle = async () => { for (let i = 0; i < 30; i++) await vi.advanceTimersByTimeAsync(0); };
const type = (ta, text) => { ta.value = text; ta.dispatchEvent(new Event('input', { bubbles: true })); };
const remoteText = (store) => (store[FILE] == null ? null : JSON.parse(store[FILE]).text);

describe('ピン留めメモ (#978): activate から保存先の模擬まで', () => {
    let devices;
    let warn;
    const device = (store, opts) => { const d = makeDevice(store, opts).start(); devices.push(d); return d; };
    beforeEach(() => {
        vi.useFakeTimers();
        localStorage.clear();
        document.body.innerHTML = '';
        devices = [];
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(async () => {
        for (const d of devices) d.stop();
        window.PendingSave.flushAll('unload');
        await settle();
        warn.mockRestore();
        vi.useRealTimers();
    });

    it('既定の並びに「今日の一冊」の後ろで申告され、行の config は starter', () => {
        const d = device({});
        const rows = d.app.dashboard.defaultLayout();
        const i = rows.findIndex(w => w.id === 'pinned-memo');
        expect(i).toBeGreaterThan(0);
        expect(rows[i - 1].id).toBe('today-pick');
        expect(rows[i].config).toEqual({ starter: true, memo: 'main' });
    });

    it('新しい保存先 (ファイル無し・端末も空) で既定の行を描く → 初めの本文を欄・端末・保存先に置き、読む表示にリンク', async () => {
        const store = {};
        const d = device(store);
        const { ta, view, btn } = d.render(d.starterRow().config);
        await settle();
        expect(ta.value).toBe(PINNED_MEMO_STARTER_TEXT);
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe(PINNED_MEMO_STARTER_TEXT);
        expect(remoteText(store)).toBe(PINNED_MEMO_STARTER_TEXT);
        expect(parsePinnedMemoBase(localStorage.getItem(PINNED_MEMO_BASE_KEY))).toBe(PINNED_MEMO_STARTER_TEXT);
        expect(view.hidden).toBe(false);
        expect(ta.hidden).toBe(true);
        expect(view.querySelector('a').getAttribute('href')).toBe(PINNED_MEMO_STARTER_URL);
        expect(btn.hidden).toBe(false);
        expect(btn.textContent).toBe('編集');
    });

    it('入れた後に消すと空を送り、次に開いても二度と入らない', async () => {
        const store = {};
        const d = device(store);
        const { ta, btn } = d.render({ starter: true });
        await settle();
        btn.click();
        type(ta, '');
        await vi.advanceTimersByTimeAsync(400); await settle();
        await vi.advanceTimersByTimeAsync(5100); await settle();
        expect(remoteText(store)).toBe('');
        d.stop(); devices.length = 0;
        document.body.innerHTML = '';
        const d2 = device(store);
        const r2 = d2.render({ starter: true });
        await settle();
        expect(r2.ta.value).toBe('');
        expect(remoteText(store)).toBe('');
    });

    it('自分で足した行 (config に starter が無い) では入れない', async () => {
        const store = {};
        const d = device(store);
        const { ta } = d.render({});
        await settle();
        expect(ta.value).toBe('');
        expect(store[FILE]).toBeUndefined();
    });

    it('保存先を読めない時は入れない', async () => {
        const store = {};
        const d = makeDevice(store);
        d.failRead = true;
        d.start(); devices.push(d);
        const { ta } = d.render({ starter: true });
        await settle();
        expect(ta.value).toBe('');
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBeNull();
    });

    it('保存先に本文が在る (別の端末で書いた) → 入れずに取る', async () => {
        const store = { [FILE]: buildPinnedMemoFile('別の端末の本文') };
        const d = device(store);
        const { ta } = d.render({ starter: true });
        await settle();
        expect(ta.value).toBe('別の端末の本文');
    });

    it('本文が空 → 欄だけ (今と同じ姿)・切り替えのボタンは出さない', async () => {
        const d = device({});
        const { ta, view, btn } = d.render({});
        await settle();
        expect(ta.hidden).toBe(false);
        expect(view.hidden).toBe(true);
        expect(btn.hidden).toBe(true);
        expect(ta.getAttribute('placeholder')).toBe('自由メモ（ほかの端末にも同じ内容が出ます）');
    });

    it('「編集」で欄を出して focus・「完了」と focus が外へ出た時に読む表示へ戻る・打った字は読む表示に出る', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, '# 見出し');
        const outside = document.createElement('button');
        document.body.appendChild(outside);
        const d = device({});
        const { ta, view, btn } = d.render({});
        await settle();
        expect(view.querySelector('h1').textContent).toBe('見出し');
        btn.click();
        expect(ta.hidden).toBe(false);
        expect(view.hidden).toBe(true);
        expect(document.activeElement).toBe(ta);
        expect(btn.textContent).toBe('完了');
        type(ta, '- 一つ目\n- 二つ目');
        btn.click();
        expect(view.hidden).toBe(false);
        expect(ta.hidden).toBe(true);
        expect(view.querySelectorAll('ul li')).toHaveLength(2);
        btn.click();
        outside.focus();
        expect(view.hidden).toBe(false);
        expect(btn.textContent).toBe('編集');
    });

    describe('面で書く (イシュー#990)', () => {
        const fakeFace = () => {
            const calls = [];
            const fn = vi.fn(async (opts) => { calls.push(opts); return { close() {}, getValue: () => '', setValue() {} }; });
            fn.calls = calls;
            return fn;
        };
        it('空の時は「メモを書く」の1行だけ (欄は出さない)・押すと面が題と本文を持って開く', async () => {
            const face = fakeFace();
            const d = device({}, { face });
            const { ta, write, btn } = d.render({});
            await settle();
            expect(write.hidden).toBe(false);
            expect(ta.hidden).toBe(true);
            expect(btn.hidden).toBe(true);
            write.click();
            await settle();
            expect(face).toHaveBeenCalledTimes(1);
            expect(face.calls[0].title).toBe('ピン留めメモ');
            expect(face.calls[0].value).toBe('');
        });
        it('面の onChange は 400ms で端末へ・面が開いている間は保存先の本文で差し替えない・閉じた後に突き合わせて両方残る', async () => {
            localStorage.setItem(PINNED_MEMO_KEY, 'a');
            const store = {};
            const face = fakeFace();
            const d = device(store, { face });
            const { ta, btn } = d.render({});
            await settle();
            await vi.advanceTimersByTimeAsync(6000); await settle();
            expect(remoteText(store)).toBe('a');
            btn.click();
            await settle();
            const opts = face.calls[0];
            expect(opts.value).toBe('a');
            opts.onChange('a\nこの端末');
            expect(ta.value).toBe('a\nこの端末');
            await vi.advanceTimersByTimeAsync(400); await settle();
            expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('a\nこの端末');
            // 別の端末が書いた。開いている間は送らず・差し替えない
            store[FILE] = JSON.stringify({ v: 1, text: '別の端末\na', at: '2026-12-19T00:00:00.000Z' });
            await vi.advanceTimersByTimeAsync(6000); await settle();
            expect(ta.value).toBe('a\nこの端末');
            expect(remoteText(store)).toBe('別の端末\na');
            // 完了 → 閉じる
            expect(opts.onDone('a\nこの端末')).toBe(true);
            opts.onClose();
            await vi.advanceTimersByTimeAsync(400); await settle();
            await vi.advanceTimersByTimeAsync(6000); await settle();
            expect(remoteText(store)).toContain('この端末');
            expect(remoteText(store)).toContain('別の端末');
            expect(ta.value).toContain('別の端末');
        });
        it('面を開けなかった (null) → 前と同じカードの中の欄で書く', async () => {
            localStorage.setItem(PINNED_MEMO_KEY, '# 見出し');
            const face = vi.fn(async () => null);
            const d = device({}, { face });
            const { ta, btn } = d.render({});
            await settle();
            btn.click();
            await settle();
            expect(face).toHaveBeenCalledTimes(1);
            expect(ta.hidden).toBe(false);
            expect(document.activeElement).toBe(ta);
            expect(btn.textContent).toBe('完了');
        });

        // イシュー#1000 (0.8.0): 「…」に「編集」が出る本体 (widgetMenuAvailable が true＝カードの中に描かれた) の姿
        const renderInCard = (d, config) => {
            const card = document.createElement('div');
            card.className = 'dashboard-widget';
            card.dataset.widgetId = 'pinned-memo';
            const host = document.createElement('div');
            host.className = 'widget-body';
            card.appendChild(host);
            document.body.appendChild(card);
            d.app.dashboard._registry['pinned-memo'].render(host, d.app, config || { memo: 'main' });
            return { host, wrap: host.querySelector('.wp-pm'), ta: host.querySelector('textarea.widget-pinned-memo'), view: host.querySelector('.wp-pm-view'), btn: host.querySelector('.wp-pm-toggle'), write: host.querySelector('.wp-pm-write') };
        };
        const menuEdit = (d, host) => d.app.dashboard._registry['pinned-memo'].menuItems.find(i => i.id === 'edit').onSelect({ host, config: {} });
        it('「…」が出る本体: 読む表示に「編集」のボタンを出さず中身の高さ (wp-pm--menu)・メニューの「編集」で面が開く', async () => {
            localStorage.setItem(PINNED_MEMO_KEY, '一行');
            const face = fakeFace();
            const d = device({}, { face });
            expect(d.app.dashboard._registry['pinned-memo'].menuItems.map(i => [i.id, i.label, i.icon])).toEqual([['edit', '編集', 'pencil']]);
            const { host, wrap, view, btn } = renderInCard(d);
            await settle();
            expect(view.hidden).toBe(false);
            expect(btn.hidden).toBe(true);
            expect(wrap.classList.contains('wp-pm--menu')).toBe(true);
            // 本文を押しても開かない
            view.click();
            await settle();
            expect(face).not.toHaveBeenCalled();
            menuEdit(d, host);
            await settle();
            expect(face).toHaveBeenCalledTimes(1);
            expect(face.calls[0].value).toBe('一行');
        });
        it('「…」が出る本体でも空の時は「メモを書く」の1行のまま・メニューの「編集」でも面が開く', async () => {
            const face = fakeFace();
            const d = device({}, { face });
            const { host, write, btn, ta } = renderInCard(d);
            await settle();
            expect(write.hidden).toBe(false);
            expect(ta.hidden).toBe(true);
            expect(btn.hidden).toBe(true);
            menuEdit(d, host);
            await settle();
            expect(face).toHaveBeenCalledTimes(1);
            expect(face.calls[0].value).toBe('');
        });
        it('「…」が出る本体で面を開けなかった (null) → メニューの「編集」でカードの中の欄と「完了」', async () => {
            localStorage.setItem(PINNED_MEMO_KEY, '# 見出し');
            const face = vi.fn(async () => null);
            const d = device({}, { face });
            const { host, ta, btn } = renderInCard(d);
            await settle();
            expect(btn.hidden).toBe(true);
            menuEdit(d, host);
            await settle();
            expect(ta.hidden).toBe(false);
            expect(document.activeElement).toBe(ta);
            expect(btn.hidden).toBe(false);
            expect(btn.textContent).toBe('完了');
        });
        it('「…」が出ない形 (切り替え 0) のカードは前と同じ「編集」のボタン・wp-pm--menu なし', async () => {
            localStorage.setItem(PINNED_MEMO_KEY, '一行');
            localStorage.setItem('bookshelf.flag.homeLayoutOps', '0');
            const d = device({}, { face: fakeFace() });
            const { wrap, btn } = renderInCard(d);
            await settle();
            expect(btn.hidden).toBe(false);
            expect(btn.textContent).toBe('編集');
            expect(wrap.classList.contains('wp-pm--menu')).toBe(false);
        });
    });

    it('打っている間に保存先の本文を取っても、読む表示へ切り替えない (欄のまま)', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, 'a');
        localStorage.setItem(PINNED_MEMO_BASE_KEY, JSON.stringify({ v: 1, base: 'a' }));
        const store = { [FILE]: buildPinnedMemoFile('a') };
        const d = device(store);
        const { ta, view, btn } = d.render({});
        await settle();
        btn.click();
        store[FILE] = buildPinnedMemoFile('**別の端末**');
        document.dispatchEvent(new Event('visibilitychange'));
        await vi.advanceTimersByTimeAsync(61000); await settle();
        document.dispatchEvent(new Event('visibilitychange'));
        await settle();
        expect(ta.value).toBe('**別の端末**');
        expect(ta.hidden).toBe(false);
        expect(view.hidden).toBe(true);
        btn.click();
        expect(view.querySelector('strong').textContent).toBe('別の端末');
    });

    it('Markdown を描く口が無い本体 → 今の欄だけの形', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, '# 本文');
        const d = device({}, { md: false });
        const { host, ta } = d.render({});
        await settle();
        expect(host.children).toHaveLength(1);
        expect(host.firstElementChild).toBe(ta);
        expect(ta.value).toBe('# 本文');
    });

    describe('平文の見本: 描いても script は要素にならず、欄の値は元の字のまま', () => {
        const samples = [
            ['改行だけ', '1行目\n2行目\n3行目'],
            ['行頭の「- 」', '- 牛乳\n- 卵'],
            ['行頭の「1. 」', '1. 一つ目\n2. 二つ目'],
            ['行頭の「> 」', '> 引用した文'],
            ['「#あとで読む」', '#あとで読む'],
            ['区切りの行', `この端末\n\n${PINNED_MEMO_SEPARATOR}\n別の端末`],
            ['「2*3*4」', '2*3*4'],
            ['script のタグ', '<script>window.__pwned = 1</script>'],
            ['ハイフンだけの行', '上の行\n---\n下の行'],
            ['行頭の空白4つ', '    字下げした行'],
        ];
        for (const [name, text] of samples) {
            it(name, async () => {
                localStorage.setItem(PINNED_MEMO_KEY, text);
                const d = device({});
                const { ta, view } = d.render({});
                await settle();
                expect(view.hidden).toBe(false);
                expect(view.querySelector('script')).toBeNull();
                expect(window.__pwned).toBeUndefined();
                expect(ta.value).toBe(text);
                expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe(text);
            });
        }
        it('見え方: 改行は br・区切りの行は字のまま・「2*3*4」は強調・ハイフンだけの行は前の行が見出し・空白4つはコードの枠', () => {
            const h = (t) => { const el = document.createElement('div'); el.innerHTML = window.PublishArticleGenerator.markdownToHtml(t, { breaks: true }); return el; };
            expect(h('1行目\n2行目').querySelector('br')).not.toBeNull();
            expect(h(PINNED_MEMO_SEPARATOR).textContent).toContain(PINNED_MEMO_SEPARATOR);
            expect(h('2*3*4').querySelector('em')).not.toBeNull();
            expect(h('上の行\n---\n下の行').querySelector('h2')).not.toBeNull();
            expect(h('    字下げした行').querySelector('pre code')).not.toBeNull();
        });
    });
});
