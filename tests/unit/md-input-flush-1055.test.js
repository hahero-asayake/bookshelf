// イシュー#1055: スマホの入力 (CodeMirror の contenteditable) は、打った字を約80ms 後にまとめて値へ写す。
// 打ってすぐ閉じる・離れると最後の字が欠けるので、値を読む前に必ず写す (js/bookshelf.js の _mdeFlushInput・_mdeValue・_mdePeekValue)。
// 1) 記事エディタと本の詳細が、写さずに値を読んでいない  2) 頼っている vendor の名前が在る
// 3) 写す口・壊す口・離れる時の動き  4) 汎用の面 (#md-face) の閉じ方と知らせの順
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const read = (f) => fs.readFileSync(path.resolve(process.cwd(), f), 'utf8');
const MDE = ['_openMdEditor', '_mdeFlushInput', '_mdeValue', '_mdeFlushPending', '_mdePeekValue', '_mdeDestroyEditor'];

/** js/bookshelf.js の class は window に出ていないので、メソッドの本文だけを取り出す (1行の物は1行) */
function methodSource(src, name) {
    const lines = src.split(/\r?\n/);
    const start = lines.findIndex((l) => l.startsWith(`    ${name}(`));
    if (start < 0) throw new Error(`${name} が js/bookshelf.js に見つからない`);
    if (lines[start].endsWith('}')) return lines[start];
    const end = lines.findIndex((l, i) => i > start && l === '    }');
    return lines.slice(start, end + 1).join('\n');
}

const listeners = [];
beforeAll(async () => {
    for (const [name, target] of [['window', window], ['document', document]]) {
        const orig = target.addEventListener.bind(target);
        target.addEventListener = (type, ...rest) => { listeners.push(`${name}:${type}`); return orig(type, ...rest); };
    }
    const body = MDE.map((n) => methodSource(read('js/bookshelf.js'), n)).join('\n');
    globalThis.VirtualBookshelf = new Function(`return class VirtualBookshelf { ${body} }`)();
    await import('../../js/ui/pending-save.js');
    await import('../../js/ui/escape.js');
    await import('../../js/icons.js');
    await import('../../js/ui-feedback.js');
    await import('../../js/ui/vol-tail.js');
    await import('../../js/ui/book-list.js');
    await import('../../js/ui/save-status.js');
    await import('../../js/storage.js');
    await import('../../js/screens/book-detail.js');
});

/** 模擬のエディタ。type() は画面にだけ字を足して予約を置く (80ms 後に写す・vendor の readFromDOMSoon と同じ形) */
class FakeEditor {
    constructor({ element } = {}) {
        this.val = element ? element.value : '';
        this.dom = this.val;
        this.changes = [];
        this.destroyed = false;
        const input = {
            readDOMTimeout: null,
            composing: null,
            updateFromDOM: vi.fn(() => { if (this.val === this.dom) return; this.val = this.dom; this.changes.forEach((f) => f()); }),
        };
        this.wrapper = document.createElement('div');
        this.gui = { toolbar: document.createElement('div') };
        this.codemirror = { display: { input }, getWrapperElement: () => this.wrapper, on: (ev, f) => { if (ev === 'change') this.changes.push(f); }, setOption() {}, focus() {} };
        this.input = input;
    }
    value(v) { if (v === undefined) return this.val; this.val = v; this.dom = v; this.changes.forEach((f) => f()); return undefined; }
    cleanup() { this.cleaned = true; }
    toTextArea() { this.destroyed = true; }
    type(text) {
        this.dom += text;
        if (this.input.readDOMTimeout == null) this.input.readDOMTimeout = setTimeout(() => { this.input.readDOMTimeout = null; this.input.updateFromDOM(); }, 80);
    }
}

function makeApp() {
    const app = Object.create(globalThis.VirtualBookshelf.prototype);
    return Object.assign(app, {
        _mdeCloseHeadingMenu() {}, _mdeApplyToolbarLabels() {}, _mdeToolbarConfig: () => [],
        _ensureEasyMDELoaded: async () => {},
        _overlays: () => ({ open: (el) => el.classList.add('show'), close: (id) => document.getElementById(id).classList.remove('show') }),
        _surface: () => ({ open() {}, close() {} }),
        _watchFsKeyboard: () => () => {},
        _mountFsHeader: () => ({ cancelBtn: document.createElement('button'), doneBtn: document.createElement('button') }),
    });
}

beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    window.viewport = { isWide: () => false };
    window.Shortcuts = { easymdeShortcuts: () => ({}) };
    window.Surface = { onEsc() {} };
    globalThis.EasyMDE = FakeEditor;
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('値を写さずに読んでいない', () => {
    for (const f of ['js/screens/book-detail.js', 'js/screens/article-editor.js']) {
        const lines = read(f).split(/\r?\n/);
        it(`${f}: 引数なしの .value() が無い (_mdeValue か _mdePeekValue を通す)`, () => {
            expect(lines.map((l, i) => `${i + 1}: ${l.trim()}`).filter((l) => /\.value\(\s*\)/.test(l))).toEqual([]);
        });
        it(`${f}: .getValue() の前 (8行以内) に _mdeFlushInput が在る`, () => {
            const bad = lines.map((l, i) => ({ l, i })).filter(({ l, i }) => /\.getValue\(\s*\)/.test(l)
                && !lines.slice(Math.max(0, i - 8), i).some((p) => /_mdeFlushInput\(/.test(p)));
            expect(bad.map(({ l, i }) => `${i + 1}: ${l.trim()}`)).toEqual([]);
        });
    }
    it('検査の相手が居る (本の詳細は doc.getValue() を読んでいる)', () => {
        expect(read('js/screens/book-detail.js')).toMatch(/doc\.getValue\(\)/);
    });
});

describe('頼っている vendor の名前 (版を上げた時に気付く)', () => {
    const src = read('js/vendor/easymde.min.js');
    for (const name of ['updateFromDOM', 'readDOMTimeout', 'readFromDOMSoon', 'composing']) {
        it(name, () => { expect(src).toContain(name); });
    }
});

describe('_mdeFlushInput・_mdeFlushPending', () => {
    it('予約が在る: 止めて1回だけ写す (あとで時間が来ても2回目は無い)', () => {
        const app = makeApp();
        const ed = new FakeEditor();
        ed.type('字');
        expect(app._mdeValue(ed)).toBe('字');
        expect(ed.input.readDOMTimeout).toBeNull();
        vi.advanceTimersByTime(200);
        expect(ed.input.updateFromDOM).toHaveBeenCalledTimes(1);
    });
    it('変換中: composing を外して1回写す', () => {
        const app = makeApp();
        const ed = new FakeEditor();
        ed.dom = 'にほん';
        ed.input.composing = { data: 'にほん', done: false };
        app._mdeFlushInput(ed);
        expect(ed.input.composing).toBeNull();
        expect(ed.input.updateFromDOM).toHaveBeenCalledTimes(1);
        expect(ed.value()).toBe('にほん');
    });
    it('予約も変換も無い・textarea の入力 (updateFromDOM が無い)・エディタが無い時は何もしない', () => {
        const app = makeApp();
        const ed = new FakeEditor();
        app._mdeFlushInput(ed);
        expect(ed.input.updateFromDOM).not.toHaveBeenCalled();
        const input = { readDOMTimeout: 5, composing: { done: false } };
        app._mdeFlushInput({ codemirror: { display: { input } } });
        expect(input).toEqual({ readDOMTimeout: 5, composing: { done: false } });
        expect(() => { app._mdeFlushInput(null); app._mdeFlushInput({}); }).not.toThrow();
    });
    it('写すのに失敗しても投げない (閉じる道を止めない)', () => {
        const err = vi.spyOn(console, 'error').mockImplementation(() => {});
        const ed = new FakeEditor();
        ed.type('字');
        ed.input.updateFromDOM.mockImplementation(() => { throw new Error('x'); });
        expect(makeApp()._mdeValue(ed)).toBe('');
        expect(err).toHaveBeenCalledTimes(1);
    });
    it('閉じずに読む口 (_mdePeekValue) は、変換の途中なら触らない・確定した後の予約は写す', () => {
        const app = makeApp();
        const ed = new FakeEditor();
        ed.type('にほん');
        ed.input.composing = { done: false };
        expect(app._mdePeekValue(ed)).toBe('');
        expect(ed.input.updateFromDOM).not.toHaveBeenCalled();
        expect(ed.input.composing).not.toBeNull();
        expect(ed.input.readDOMTimeout).not.toBeNull();
        ed.input.composing.done = true;
        expect(app._mdePeekValue(ed)).toBe('にほん');
    });
});

describe('_mdeDestroyEditor', () => {
    it('キーの受け口を外してから壊す・途中の例外は隠さず出し、片付けは終わりまで進む (イシュー#1103)', () => {
        const app = makeApp();
        const ed = new FakeEditor();
        app._mdeDestroyEditor(ed);
        expect([ed.cleaned, ed.destroyed]).toEqual([true, true]);
        const bad = new FakeEditor();
        const err = new Error('部品の例外');
        bad.cleanup = () => { throw err; };
        const had = window.reportError;
        window.reportError = vi.fn();
        try {
            expect(() => app._mdeDestroyEditor(bad)).not.toThrow();
            expect(window.reportError).toHaveBeenCalledWith(err);
        } finally { window.reportError = had; }
        expect(bad.destroyed).toBe(true);
    });
    it('残った予約を止め、値へは写さない', () => {
        const app = makeApp();
        const ed = new FakeEditor();
        ed.type('字');
        app._mdeDestroyEditor(ed);
        vi.advanceTimersByTime(200);
        expect(ed.input.updateFromDOM).not.toHaveBeenCalled();
        expect(ed.input.readDOMTimeout).toBeNull();
        expect(ed.destroyed).toBe(true);
    });
});

describe('キーと書式のボタンの前 (イシュー#1157)', () => {
    const open = (app) => app._openMdEditor({ textareaEl: document.createElement('textarea') });
    const OPS = {
        'キー': [(ed) => ed.wrapper, 'keydown'],
        'ボタンに触れた時': [(ed) => ed.gui.toolbar, 'pointerdown'],
        'ボタンの click': [(ed) => ed.gui.toolbar, 'click'],
    };
    for (const [name, [host, type]] of Object.entries(OPS)) {
        it(`${name}: 中の部品が動くより先に、残った字を写す`, () => {
            const app = makeApp();
            const ed = open(app);
            const inner = host(ed).appendChild(document.createElement('button'));
            let seen = null;
            inner.addEventListener(type, () => { seen = ed.val; });
            ed.type('字');
            inner.dispatchEvent(new Event(type, { bubbles: true }));
            expect(seen).toBe('字');
            app._mdeDestroyEditor(ed);
        });
        it(`${name}: 変換の途中なら写さない`, () => {
            const app = makeApp();
            const ed = open(app);
            ed.type('にほん');
            ed.input.composing = { done: false };
            host(ed).dispatchEvent(new Event(type));
            expect(ed.input.updateFromDOM).not.toHaveBeenCalled();
            app._mdeDestroyEditor(ed);
        });
    }
});

describe('ページを離れる時', () => {
    const open = (app, onChange) => app._openMdEditor({ textareaEl: document.createElement('textarea'), onChange });
    const LEAVE = {
        pagehide: () => window.dispatchEvent(new Event('pagehide')),
        beforeunload: () => window.dispatchEvent(new Event('beforeunload')),
        '裏へ回る': () => {
            Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
            document.dispatchEvent(new Event('visibilitychange'));
            delete document.visibilityState;
        },
    };
    for (const [name, leave] of Object.entries(LEAVE)) {
        it(`${name}: 残った字を、保存の予約より先に写す`, () => {
            const app = makeApp();
            const saved = [];
            let text = '';
            const ed = open(app, (t) => { text = t; window.PendingSave.schedule('t1055', () => saved.push(text), 400); });
            ed.type('字');
            leave();
            expect(saved).toEqual(['字']);
            app._mdeDestroyEditor(ed);
        });
    }
    it('変換の途中なら写さない', () => {
        const app = makeApp();
        const ed = open(app);
        ed.type('にほん');
        ed.input.composing = { done: false };
        LEAVE.pagehide();
        expect(ed.input.updateFromDOM).not.toHaveBeenCalled();
        app._mdeDestroyEditor(ed);
    });
    it('1つが失敗しても、ほかのエディタの写しと保存の予約を止めない', () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const app = makeApp();
        const a = open(app);
        const b = open(app);
        const off = window.PendingSave.beforeLeave(() => { throw new Error('x'); });
        const c = open(app);
        const save = vi.fn();
        window.PendingSave.schedule('t1055', save, 400);
        [a, b, c].forEach((ed) => ed.type('字'));
        a.input.updateFromDOM.mockImplementation(() => { throw new Error('y'); });
        LEAVE.pagehide();
        expect([b.value(), c.value()]).toEqual(['字', '字']);
        expect(save).toHaveBeenCalledTimes(1);
        off();
        [a, b, c].forEach((ed) => app._mdeDestroyEditor(ed));
    });
    it('何回開き閉じしても聞き手は増えない・壊したエディタは覚えに残らない', () => {
        const app = makeApp();
        const spy = vi.spyOn(Set.prototype, 'add');
        const probe = open(app);
        const hooks = spy.mock.instances[0]; // PendingSave が覚えている一覧 (外には出していない)
        spy.mockRestore();
        expect(hooks.size).toBe(1);
        app._mdeDestroyEditor(probe);
        const before = listeners.length;
        for (let i = 0; i < 20; i++) app._mdeDestroyEditor(open(app));
        expect(listeners.length).toBe(before);
        expect(hooks.size).toBe(0);
        for (const t of ['window:pagehide', 'window:beforeunload', 'document:visibilitychange']) expect(listeners.filter((l) => l === t)).toHaveLength(1);
    });
});

describe('汎用の面 (#md-face) の閉じ方と知らせの順', () => {
    async function openFace(app, extra = {}) {
        const log = [];
        const handle = await app._openMdFace({
            owner: 'p', title: '題', value: '前',
            onChange: (t) => { log.push(`change:${t}`); extra.onChange?.(); },
            onDone: (t) => { log.push(`done:${t}`); },
            onClose: () => { log.push('close'); },
        });
        return { log, handle, ed: app._mdFace.editor };
    }
    it('完了: onChange → onDone → onClose、どれも足した字つき', async () => {
        const app = makeApp();
        const { log, ed } = await openFace(app);
        ed.type('字');
        await app._mdFaceDone();
        vi.advanceTimersByTime(200);
        expect(log).toEqual(['change:前字', 'done:前字', 'close']);
    });
    it('handle.close(): onChange (足した字つき) が onClose より前に届く', async () => {
        const { log, handle, ed } = await openFace(makeApp());
        ed.type('字');
        handle.close();
        vi.advanceTimersByTime(200);
        expect(log).toEqual(['change:前字', 'close']);
    });
    it('持ち主を止めた時も同じ順・持ち主が違う面は閉じず、写しもしない', async () => {
        const app = makeApp();
        const { log, ed } = await openFace(app);
        ed.type('字');
        app._mdFaceClose(undefined, { owner: 'other' });
        expect(log).toEqual([]);
        app._mdFaceClose(undefined, { owner: 'p' });
        expect(log).toEqual(['change:前字', 'close']);
    });
    it('破棄を選んだ道 (discard) では写さない', async () => {
        const app = makeApp();
        const { log, ed } = await openFace(app);
        ed.type('字');
        app._mdFaceClose(app._mdFace, { discard: true });
        vi.advanceTimersByTime(200);
        expect(log).toEqual(['close']);
    });
    it('onChange の中で持ち主が閉じても、onClose は1回だけ・onDone は呼ばない', async () => {
        for (const act of ['_mdFaceDone', '_mdFaceClose', '_mdFaceCancel']) {
            const app = makeApp();
            const box = {};
            const { log, handle, ed } = await openFace(app, { onChange: () => box.handle.close() });
            box.handle = handle;
            ed.type('字');
            await app[act]();
            expect(log, act).toEqual(['change:前字', 'close']);
        }
    });
    it('handle.getValue(): 予約だけなら足した字つき・変換の途中なら触らない', async () => {
        const { handle, ed } = await openFace(makeApp());
        ed.type('字');
        expect(handle.getValue()).toBe('前字');
        ed.dom += 'にほん';
        ed.input.composing = { done: false };
        expect(handle.getValue()).toBe('前字');
        expect(ed.input.composing).not.toBeNull();
    });
});
