// 端末で変わる字の出し分け (イシュー#1154)。
// - 最初の描画の前に印を付ける index.html の inline script と、起動の時に使う bookshelf.js の _envFlags が、どの端末でも同じ印を返す
// - index.html の静的な手順の箱と、dashboard.js の _welcomeHtml が、同じ字・同じ data-env・同じ data-dw の並びになる
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (f) => fs.readFileSync(path.resolve(process.cwd(), f), 'utf8');
const html = read('index.html');
const ENVS = ['sp', 'pc', 'folder', 'no-folder', 'a2hs'];

/** クラスの中のメソッド1つ分のソース (4字下げの「名前(」から、4字下げの「}」まで) */
function methodSource(src, name) {
    const m = src.match(new RegExp(`\\n {4}${name}\\([\\s\\S]*?\\n {4}\\}\\n`));
    if (!m) throw new Error(`${name} が見つからない`);
    return m[0];
}

const inlineScript = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('bs-env-'));

let App;
beforeAll(async () => {
    const src = read('js/bookshelf.js');
    const body = ['_envFlags', '_applyEnvVariants'].map((n) => methodSource(src, n)).join('\n')
        + methodSource(read('js/screens/import.js'), '_detectImportDevice');
    App = new Function(`return class { ${body} }`)();
    await import('../../js/ui/escape.js');
    await import('../../js/icons.js');
    await import('../../js/dashboard.js');
});

const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
const IPAD = 'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1.2 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';
const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:130.0) Gecko/20100101 Firefox/130.0';

const saved = {};
function device({ ua, touch = 0, folder = false, navStandalone, mediaStandalone = false }) {
    const def = (k, value) => Object.defineProperty(navigator, k, { value, configurable: true });
    def('userAgent', ua); def('maxTouchPoints', touch); def('standalone', navStandalone);
    if (folder) window.showDirectoryPicker = () => {}; else delete window.showDirectoryPicker;
    window.matchMedia = (q) => ({ matches: q.includes('standalone') && mediaStandalone });
}
const inlineMarks = () => {
    document.documentElement.className = '';
    new Function(inlineScript)();
    return ENVS.filter((e) => document.documentElement.classList.contains(`bs-env-${e}`));
};
const appMarks = () => { const f = new App()._envFlags(); return ENVS.filter((e) => f[e]); };

beforeEach(() => { saved.matchMedia = window.matchMedia; });
afterEach(() => {
    window.matchMedia = saved.matchMedia;
    for (const k of ['userAgent', 'maxTouchPoints', 'standalone']) delete navigator[k];
    delete window.showDirectoryPicker;
    document.documentElement.className = '';
    document.body.innerHTML = '';
});

describe('端末の印', () => {
    it.each([
        ['iPhone の Safari', { ua: IOS, touch: 5 }, ['sp', 'no-folder', 'a2hs']],
        ['iPhone のホーム画面から (navigator.standalone)', { ua: IOS, touch: 5, navStandalone: true }, ['sp', 'no-folder']],
        ['iPhone のホーム画面から (display-mode)', { ua: IOS, touch: 5, mediaStandalone: true }, ['sp', 'no-folder']],
        ['iPad', { ua: IPAD, touch: 5 }, ['sp', 'no-folder', 'a2hs']],
        ['Mac を名乗る iPad', { ua: MAC, touch: 5 }, ['sp', 'no-folder', 'a2hs']],
        ['Mac の Safari', { ua: MAC }, ['pc', 'no-folder']],
        ['Android の Chrome', { ua: ANDROID, touch: 5 }, ['sp', 'no-folder']],
        ['フォルダを選べる Android の Chrome', { ua: ANDROID, touch: 5, folder: true }, ['sp', 'folder']],
        ['Windows の Chrome', { ua: WIN, folder: true }, ['pc', 'folder']],
        ['タッチ付きの Windows の Chrome', { ua: WIN, touch: 10, folder: true }, ['pc', 'folder']],
        ['パソコンのアプリとして開いた Chrome', { ua: WIN, folder: true, mediaStandalone: true }, ['pc', 'folder']],
        ['Firefox', { ua: FIREFOX }, ['pc', 'no-folder']],
    ])('%s', (_name, dev, want) => {
        device(dev);
        expect(inlineMarks()).toEqual(want);
        expect(appMarks()).toEqual(want);
    });

    it('css は、印ごとに当たらない形を隠す', () => {
        const css = read('css/bookshelf.css');
        for (const e of ENVS) expect(css).toContain(`html:not(.bs-env-${e}) [data-env="${e}"] { display: none !important; }`);
    });

    it('index.html の data-env は、印の在る物だけ', () => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const used = new Set([...doc.querySelectorAll('[data-env]')].map((e) => e.dataset.env));
        expect([...used].filter((e) => !ENVS.includes(e))).toEqual([]);
    });
});

describe('手順の箱', () => {
    const shape = (root) => ({
        text: [...root.querySelectorAll('.dw-title, .dw-sub, .dw-num, .dw-body > *, button, .dw-a2hs')].map((e) => e.textContent.trim()),
        env: [...root.querySelectorAll('[data-env]')].map((e) => [e.tagName, e.dataset.env, e.textContent.trim()]),
        act: [...root.querySelectorAll('[data-dw]')].map((e) => [e.dataset.dw, e.className, e.closest('[data-env]')?.dataset.env || '']),
    });
    const dashboard = () => {
        const d = Object.create(window.BookshelfDashboard.prototype);
        d._computeSyncDone = () => false;
        return d;
    };
    const mount = () => { document.body.innerHTML = dashboard()._welcomeHtml(); return document.getElementById('dashboard-welcome'); };

    it('index.html の箱と _welcomeHtml が同じ', () => {
        const stat = new DOMParser().parseFromString(html, 'text/html').getElementById('dashboard-welcome');
        expect(shape(mount())).toEqual(shape(stat));
    });

    it.each([
        ['iPhone', { ua: IOS, touch: 5 }, ['sync', 'manual'], '本を追加する', true],
        ['Windows の Chrome', { ua: WIN, folder: true }, ['sync', 'import', 'manual'], '本を取り込む', false],
    ])('%s: 当たらない形は DOM に残らない', (_name, dev, acts, title2, a2hs) => {
        device(dev);
        const box = mount();
        new App()._applyEnvVariants(box);
        expect([...box.querySelectorAll('[data-dw]')].map((b) => b.dataset.dw)).toEqual(acts);
        expect([...box.querySelectorAll('.dw-body')].map((b) => b.children.length)).toEqual([2, 2, 2]);
        expect([...box.querySelectorAll('.dw-body strong')].map((b) => b.textContent)).toEqual(['保存先を選ぶ', title2, '記事を書く']);
        expect(!!box.querySelector('.dw-a2hs')).toBe(a2hs);
    });
});
