// 前に開いた時の見た目の控え (js/ui/boot-look.js と index.html の頭の inline・イシュー#1213)。
// 当たっている人だけを控え、別の保存先・切った・壊れている時は使わない。先に当てた物は、渡す時・起動の終わり・30秒で必ず外れる。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const store = new Map();
let full = false, writes = 0;
const ls = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { if (full) throw new Error('QuotaExceededError'); if (k === KEY) writes += 1; store.set(k, String(v)); }, removeItem: (k) => store.delete(k) };
for (const g of [globalThis, window]) Object.defineProperty(g, 'localStorage', { value: ls, configurable: true, writable: true });
const KEY = 'bookshelf_bootLook_v1';
const ROOT = resolve(import.meta.dirname, '../..');
await import('../../js/sync-config.js');
const SCM = globalThis.SyncConfigManager;
const INLINE = readFileSync(resolve(ROOT, 'index.html'), 'utf8').match(/<script>((?:(?!<\/script>)[\s\S])*__bootLook[\s\S]*?)<\/script>/)[1];
const SRC = readFileSync(resolve(ROOT, 'js/ui/boot-look.js'), 'utf8');

const THEME = { categories: ['theme'] };
const CSS_A = 'body.plugin-night { --bg: #111; }';
const hub = (uid) => ({ method: 'hub', methodChosen: true, hub: { apiBase: 'https://hub.example', uid, key: 'k' } });
const person = (uid) => store.set('bookshelf_sync', JSON.stringify(hub(uid)));
const rec = (o = {}) => ({ v: 1, dest: SCM.destinationKey(hub('a')), looks: [{ id: 'night', cls: ['plugin-night'], css: CSS_A }], ...o });
const put = (r) => store.set(KEY, typeof r === 'string' ? r : JSON.stringify(r));
const saved = () => JSON.parse(store.get(KEY) || 'null');
const tick = () => new Promise((ok) => queueMicrotask(() => queueMicrotask(ok)));
const boots = () => document.querySelectorAll('style[data-boot-look]').length;
const has = (c) => document.body.classList.contains(c);
/** ページを開く: inline → js の順に動かす */
const inline = () => new Function(INLINE)();
const open = () => { inline(); new Function(SRC)(); return window.BootLook; };
/** プラグインが画面に当てる */
const css = (id, text) => { const e = document.createElement('style'); e.id = `plugin-style-${id}-x`; e.textContent = text; document.head.append(e); };
const wear = () => { css('night', CSS_A); document.body.classList.add('plugin-night'); };
const loader = (o = {}) => ({ lastListFailed: false, _isReady: () => true, _installed: [{ id: 'night' }], unreadableIds: new Set(), failReasons: new Map(), ...o });

// 1つの試験 = 1つのページ。前の試験の見張りが同じ body に残らないように、終わりに全部止める
const RealMO = globalThis.MutationObserver, live = [];
const PageMO = class extends RealMO { constructor(fn) { super(fn); live.push(this); } };
globalThis.MutationObserver = PageMO; window.MutationObserver = PageMO;

beforeEach(() => {
    store.clear(); full = false; writes = 0;
    document.head.innerHTML = ''; document.body.className = ''; document.body.removeAttribute('data-boot-hold');
    person('a'); SCM.rememberPage();
});
afterEach(() => { vi.useRealTimers(); live.splice(0).forEach((m) => m.disconnect()); });

describe('控える', () => {
    it('見た目のプラグインが当たっている時だけ控える。CSS・class・保存先の鍵が入る', () => {
        const B = open(); wear(); B.note('night', THEME);
        expect(saved()).toEqual(rec());
    });
    it('切り替えを切っている人・見た目でないプラグイン・CSS の無い物は控えない', () => {
        const B = open();
        css('night', CSS_A); B.note('night', THEME);
        css('memo', 'body { color: red }'); B.note('memo', { categories: ['home'] }); B.note('memo', {}); B.note('none', THEME);
        expect(store.has(KEY)).toBe(false);
        expect(writes).toBe(0);
    });
    it('body の条件が無い CSS は、class 無しで控える', () => {
        const B = open(); css('night', ':root { --bg: #111 }'); B.note('night', THEME);
        expect(saved().looks).toEqual([{ id: 'night', cls: [], css: ':root { --bg: #111 }' }]);
    });
    it('2万字を超える CSS は控えない。前の形が在れば消す', () => {
        put(rec()); const B = open();
        css('night', `${CSS_A}/*${'x'.repeat(20000)}*/`); document.body.classList.add('plugin-night'); B.note('night', THEME);
        expect(store.has(KEY)).toBe(false);
    });
    it('書けない端末では落ちず、古い形を残さない', () => {
        put(rec()); const B = open(); css('night', 'body.plugin-night { --bg: #222; }'); document.body.classList.add('plugin-night');
        full = true;
        expect(() => B.note('night', THEME)).not.toThrow();
        expect(store.has(KEY)).toBe(false);
    });
    it('切り替えると控えも変わる。形に関わらない class の変化では書かない', async () => {
        const B = open(); wear(); B.note('night', THEME);
        document.body.classList.add('app-view-home'); await tick();
        expect(writes).toBe(1);
        document.body.classList.remove('plugin-night'); await tick();
        expect(store.has(KEY)).toBe(false);
        document.body.classList.add('plugin-night'); await tick();
        expect(saved()).toEqual(rec());
    });
    it('別のタブで切って控えが消えた後、このタブの関わらない変化で古い形を書き戻さない', async () => {
        const B = open(); wear(); B.note('night', THEME);
        store.delete(KEY);
        document.body.classList.add('drawer-open'); await tick();
        expect(store.has(KEY)).toBe(false);
    });
    it('別のタブで保存先が替わったページは、書かない・消さない', async () => {
        const B = open(); wear(); B.note('night', THEME);
        person('b'); const other = rec({ dest: SCM.destinationKey(hub('b')) }); put(other);
        document.body.classList.remove('plugin-night'); await tick();
        B.forget('night');
        expect(saved()).toEqual(other);
    });
});

describe('先に当てる', () => {
    it('控えが在れば CSS と class を当てる。無ければ何もしない', () => {
        inline(); expect([boots(), has('plugin-night')]).toEqual([0, false]);
        put(rec()); inline(); expect([boots(), has('plugin-night')]).toEqual([1, true]);
    });
    it('別の保存先の控え・壊れた控えは、js を読んだ所で外して消す', () => {
        const bad = [rec({ dest: 'hub|https://hub.example|b' }), rec({ v: 2 }), rec({ looks: 'x' }), rec({ looks: [{ id: 'night' }] }), rec({ looks: [rec().looks[0], null] }), '{"v":1,', '5'];
        for (const r of bad) {
            put(r); open();
            expect([boots(), has('plugin-night'), store.has(KEY)], JSON.stringify(r)).toEqual([0, false, false]);
        }
    });
    it('js が読めなくても、30秒たったら外す', () => {
        vi.useFakeTimers(); put(rec()); inline();
        vi.advanceTimersByTime(29_000); expect(boots()).toBe(1);
        vi.advanceTimersByTime(1_000); expect([boots(), has('plugin-night')]).toEqual([0, false]);
        expect(store.has(KEY), '控えは残す').toBe(true);
    });
});

describe('渡す (handOver)', () => {
    it('動かす時には外れていて、返り値はそのまま返る。先に当てていない物は動かすだけ', () => {
        put(rec()); const B = open(); let seen;
        expect(B.handOver('night', () => { seen = [boots(), has('plugin-night')]; wear(); return 7; })).toBe(7);
        expect([seen, boots(), has('plugin-night')]).toEqual([[0, false], 0, true]);
        expect(B.handOver('memo', () => 8)).toBe(8);
    });
    it('先に待つ物は、本物が付くまで形を持たせ、付いたら外す', async () => {
        put(rec()); const B = open(); let go; const gate = new Promise((ok) => { go = ok; }); let end;
        const p = B.handOver('night', async () => { await gate; wear(); await new Promise((ok) => { end = ok; }); });
        expect([boots(), has('plugin-night'), document.body.getAttribute('data-boot-hold')]).toEqual([1, false, 'plugin-night']);
        expect(document.querySelector('style[data-boot-look]').textContent).toContain('body[data-boot-hold~="plugin-night"] {');
        go(); await tick(); await tick();
        expect([boots(), has('plugin-night'), document.body.hasAttribute('data-boot-hold')], '終わる前でも、本物が付いたら外す').toEqual([0, true, false]);
        end(); await p;
    });
    it('待った後に何も付けずに終わった・失敗した時も外す', async () => {
        for (const run of [async () => { await null; }, async () => { await null; throw new Error('x'); }]) {
            put(rec()); const B = open();
            const p = B.handOver('night', run); expect(boots()).toBe(1);
            await p.catch(() => {}); await tick();
            expect([boots(), has('plugin-night'), document.body.hasAttribute('data-boot-hold')]).toEqual([0, false, false]);
        }
    });
});

describe('止めた時と起動の終わり', () => {
    it('forget は画面と控えから、その1つだけを外す', () => {
        put(rec({ looks: [...rec().looks, { id: 'sea', cls: ['plugin-sea'], css: 'body.plugin-sea { --bg: #013; }' }] })); const B = open();
        B.forget('night');
        expect([has('plugin-night'), has('plugin-sea'), saved().looks.map((l) => l.id)]).toEqual([false, true, ['sea']]);
    });
    it('settle は残りを外す。切った・入っていない・壊れている物の控えは消し、読めなかっただけの物は残す', () => {
        const kind = (k) => loader({ failReasons: new Map([['night', { kind: k }]]) });
        const cases = [
            ['引数なし (読込の失敗)', [], true], ['一覧が読めない', [loader({ lastListFailed: true, _installed: [] })], true], ['未接続', [loader({ _isReady: () => false, _installed: [] })], true],
            ['通信', [kind('network')], true], ['manifest が読めない', [loader({ _installed: [], unreadableIds: new Set(['night']) })], true], ['ふつう', [loader(), []], true],
            ['切った', [loader(), ['night']], false], ['入っていない', [loader({ _installed: [] })], false], ['壊れている', [kind('broken')], false], ['本体が無い', [kind('missing')], false], ['足りない物が在る', [kind('deps')], false],
        ];
        for (const [name, args, keeps] of cases) {
            put(rec()); const B = open(); B.settle(...args);
            expect([boots(), has('plugin-night'), store.has(KEY)], name).toEqual([0, false, keeps]);
        }
    });
});

describe('保存先が替わった時 (SyncConfigManager)', () => {
    it('別の保存先を書く・消すと控えが消える。トークンの書き直しでは消えない', () => {
        put(rec()); SCM.save({ ...hub('a'), hub: { ...hub('a').hub, key: 'new' } }); expect(store.has(KEY)).toBe(true);
        SCM.save(hub('b')); expect(store.has(KEY)).toBe(false);
        put(rec()); SCM.clear(); expect(store.has(KEY)).toBe(false);
    });
});
