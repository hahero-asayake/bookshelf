// 端末に置く鍵の台帳と、前の人の控えをよける・戻す仕組み (js/device-keys.js・イシュー#1166)
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const store = new Map();
let full = null; // この頭の鍵には書けない (容量がいっぱい)
const ls = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { if (full && k.startsWith(full)) throw new Error('QuotaExceededError'); store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => { store.clear(); },
    key: (i) => [...store.keys()][i] ?? null,
    get length() { return store.size; }
};
for (const g of [globalThis, window]) Object.defineProperty(g, 'localStorage', { value: ls, configurable: true, writable: true });
await import('../../js/device-keys.js');
const { DeviceKeys } = window;

const A = 'hub|https://hub.example|a', B = 'hub|https://hub.example|b', GH = 'github|o|r|main|';
const SHELF = DeviceKeys.SHELF_PREFIX;
const DRAFT = 'bookshelf_art_draft_x', MEMO = 'bookshelf_someMemo_v1', DELETES = 'virtualBookshelf_pendingShelfDeletes';
const put = (o) => Object.entries(o).forEach(([k, v]) => store.set(k, v));
const all = () => Object.fromEntries(store);
const shelf = (t) => JSON.parse(store.get(SHELF + t) || 'null');
const claim = (o) => DeviceKeys.claim({ to: B, mark: A, shelve: true, ...o });
const mine = { [DRAFT]: 'draft', [MEMO]: 'memo', [DELETES]: '["s"]' };
const likes = { 'plugin-dark-theme:on': '1', 'plugin-x:on': 'false', bookshelf_art_list_sort: 'title', 'bookshelf.flag.syncRetryDelaysMs': '[1]', virtualBookshelf_userData: '{}', other_app_key: 'x' };

beforeEach(() => { store.clear(); full = null; });

describe('台帳', () => {
    it('js/ が localStorage に置く鍵は、全部台帳に在る', () => {
        const root = join(process.cwd(), 'js');
        const files = readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.js') && !f.startsWith('vendor')).map((f) => join(root, f));
        const src = files.map((f) => ({ f: relative(root, f).replaceAll('\\', '/'), s: readFileSync(f, 'utf8') }));
        const whole = src.map((x) => x.s).join('\n');
        // 鍵を変数で渡す所のうち、定数の名前から値を引けない物。足す時は、その鍵が台帳に在る事を確かめてから書く
        const known = {
            'storage-adapter.js this.ns': 'virtualBookshelf_hubEtagCache_x',
            'screens/article-editor.js this._artLocalDraftKey(': 'bookshelf_art_draft_x',
            'screens/article-editor.js key': 'bookshelf_art_draft_x',
            'screens/book-detail.js this._bookMemoDraftKey(': 'bookshelf_memo_draft_x',
            'screens/book-detail.js key': 'bookshelf_memo_draft_x',
            'device-keys.js key': null // 台帳そのものを読み書きする所
        };
        const missing = [];
        let seen = 0;
        for (const { f, s } of src) {
            for (const m of s.matchAll(/localStorage\.(?:getItem|setItem|removeItem)\(\s*(?:(['"`])(.*?)\1|([\w.$]+\(?))/g)) {
                seen += 1;
                let key = m[2];
                if (key === undefined) {
                    const expr = m[3];
                    const id = `${f} ${expr}`;
                    if (id in known) { if (known[id] === null) continue; key = known[id]; } else {
                        const name = expr.split('.').pop().replace(/[$]/g, '\\$&');
                        const own = s.match(new RegExp(`\\b${name}\\s*=\\s*(['"\`])(.*?)\\1`)) || whole.match(new RegExp(`\\b${name}\\s*=\\s*(['"\`])(.*?)\\1`));
                        if (!own) { missing.push(`${id} (鍵の値が引けない)`); continue; }
                        key = own[2];
                    }
                }
                const inLedger = DeviceKeys.LEDGER.some((e) => e.key === key || (e.prefix && key.startsWith(e.prefix)));
                if (!inLedger) missing.push(`${f}: ${key}`);
            }
        }
        expect(seen).toBeGreaterThan(50);
        expect(missing, '台帳 (js/device-keys.js の LEDGER) に無い鍵').toEqual([]);
    });
    it('拡張の鍵は、名前の頭と値の形だけで分ける。切り替えの値・ほかのアプリの鍵は触らない', () => {
        expect(DeviceKeys.kindOf('bookshelf_someMemo_v1', '本文')).toBe('content');
        expect(DeviceKeys.kindOf('plugin-x:memo', '{"a":1}')).toBe('content');
        for (const v of ['0', '1', 'true', 'false', '']) expect(DeviceKeys.kindOf('plugin-x:on', v)).toBe(null);
        expect(DeviceKeys.kindOf('other_app_key', '本文')).toBe(null);
        expect(DeviceKeys.kindOf('bookshelf_sync', '{}')).toBe('sync');
        expect(DeviceKeys.kindOf(SHELF + A, '{}'), 'よけた控えを二重によけない').toBe('sync');
    });
    it('この端末で動かした拡張の id で始まる鍵 (手引きの見本の形) も、前の人の控えと見る。切り替えの値・id の続きが違う名前は触らない', () => {
        expect(DeviceKeys.kindOf('my-plugin:count', '3'), '動かす前').toBe(null);
        DeviceKeys.rememberPlugin('my-plugin');
        DeviceKeys.rememberPlugin('my-plugin');
        DeviceKeys.rememberPlugin('');
        expect(JSON.parse(store.get('bookshelf_pluginIds_v1'))).toEqual(['my-plugin']);
        for (const k of ['my-plugin:count', 'my-plugin.count', 'my-plugin_count', 'my-plugin-count']) expect(DeviceKeys.kindOf(k, '3')).toBe('content');
        for (const v of ['0', '1', 'true', 'false', '']) expect(DeviceKeys.kindOf('my-plugin:on', v)).toBe(null);
        expect(DeviceKeys.kindOf('my-plugins:count', '3'), '別の名前').toBe(null);
        expect(DeviceKeys.kindOf('my-plugin', '3'), '区切りが無い').toBe(null);
        expect(DeviceKeys.kindOf('bookshelf_pluginIds_v1', '["my-plugin"]'), '覚えた id はよけない').toBe('device');
        put({ 'my-plugin:count': '7' });
        expect(claim()).toBe(true);
        expect(store.has('my-plugin:count')).toBe(false);
        expect(shelf(A).items).toEqual({ 'my-plugin:count': '7' });
        expect(claim({ to: A, mark: B })).toBe(true);
        expect(store.get('my-plugin:count'), '戻った').toBe('7');
    });
    it('覚えた id が壊れていても落ちず、決まった頭だけで見分ける', () => {
        for (const raw of ['{壊れた', '{"a":1}', '[1,null,""]']) {
            store.set('bookshelf_pluginIds_v1', raw);
            expect(DeviceKeys.kindOf('my-plugin:count', '3')).toBe(null);
            expect(DeviceKeys.kindOf('plugin-x:memo', '本文')).toBe('content');
        }
    });
    it('特定の拡張の名前を書かない', () => {
        expect(readFileSync(join(process.cwd(), 'js/device-keys.js'), 'utf8')).not.toMatch(/widget-pack|pinnedMemo|dark-theme|series-grouping/);
    });
});

describe('よける・戻す', () => {
    it('保存先の印が鍵に入っている読書ノートの書きかけは、別の人に決まっても動かさない', () => {
        const note = { [`bookshelf_memo_draft_B01@${A}`]: '{"body":"a"}', [`bookshelf_memo_draft_B01@${GH}`]: '{"body":"g"}' };
        put({ ...mine, ...note });
        expect(claim()).toBe(true);
        expect(all()).toMatchObject(note);
        expect(shelf(A).items).toEqual(mine);
        expect(DeviceKeys.unclaimed({ to: B, mark: A, shelve: true }), 'よける物は残っていない').toBe(false);
    });
    it('別の人に決まる: content だけを前の保存先の控えへ移す', () => {
        put({ ...mine, ...likes });
        expect(claim()).toBe(true);
        expect(shelf(A).items).toEqual(mine);
        expect(all()).toMatchObject(likes);
        for (const k of Object.keys(mine)) expect(store.has(k)).toBe(false);
    });
    it('同じ人・印の無い人・よけない保存先: 1つも動かさない', () => {
        put({ ...mine, ...likes });
        const before = all();
        claim({ mark: B });
        claim({ mark: null });
        claim({ to: GH, shelve: false });
        expect(all()).toEqual(before);
    });
    it('A → B → A: 戻る。届いていない削除は捨てる。B の物は B の控えに入る', () => {
        put(mine);
        claim();
        store.set(DRAFT, 'B draft');
        claim({ to: A, mark: B });
        expect(store.get(DRAFT)).toBe('draft');
        expect(store.get(MEMO)).toBe('memo');
        expect(store.has(DELETES)).toBe(false);
        expect(shelf(A)).toBe(null);
        expect(shelf(B).items).toEqual({ [DRAFT]: 'B draft' });
    });
    it('決まった後、端末の印が替わる前に書いた物は、新しい人の物として残る', () => {
        put(mine);
        claim();
        store.set(DRAFT, 'B draft'); // 印はまだ A
        claim();
        expect(store.get(DRAFT)).toBe('B draft');
        expect(shelf(A).items[DRAFT]).toBe('draft');
        claim({ mark: B }); // 印が追いついた
        expect(store.has(DeviceKeys.OWNER_KEY)).toBe(false);
        expect(store.get(DRAFT)).toBe('B draft');
    });
    it('印が替わる前に前の人が戻っても、B の物は B の控えへ入る', () => {
        put(mine);
        claim();
        store.set(DRAFT, 'B draft');
        claim({ to: A, mark: A });
        expect(store.get(DRAFT)).toBe('draft');
        expect(shelf(B).items).toEqual({ [DRAFT]: 'B draft' });
        expect(store.has(DeviceKeys.OWNER_KEY)).toBe(false);
    });
    it('このページで書いた下書きは、今の人の物なのでよけない', () => {
        put({ ...mine, bookshelf_art_draft_now: 'B draft' });
        claim({ keep: ['bookshelf_art_draft_now'] });
        expect(store.get('bookshelf_art_draft_now')).toBe('B draft');
        expect(shelf(A).items).toEqual(mine);
        claim(); // 読み直した後 (印はまだ A) も、よけない
        expect(store.get('bookshelf_art_draft_now')).toBe('B draft');
    });
    it('GitHub から本人が引っ越す: 届いていない削除だけをよける。前が別のアカウントなら、答えても渡さない', () => {
        put(mine);
        claim({ mark: GH, accepted: true });
        expect(shelf(GH).items).toEqual({ [DELETES]: '["s"]' });
        expect(store.get(DRAFT)).toBe('draft');
        claim({ mark: GH }); // 最初の保存が届く前に開き直しても、よけない
        expect(store.get(DRAFT)).toBe('draft');
        store.clear();
        put(mine);
        claim({ mark: A, accepted: true });
        expect(shelf(A).items).toEqual(mine);
    });
    it('前の保存先が GitHub・フォルダでも、そこへ戻れば戻る', () => {
        put(mine);
        claim({ mark: GH });
        claim({ to: GH, mark: B, shelve: false });
        expect(store.get(DRAFT)).toBe('draft');
        expect(shelf(GH)).toBe(null);
    });
    it('元の鍵に違う中身が在る: 上書きせず、控えに残す', () => {
        put({ [SHELF + A]: JSON.stringify({ v: 1, at: 1, items: { [DRAFT]: 'old', [MEMO]: 'memo' } }), [DRAFT]: 'new' });
        claim({ to: A, mark: A });
        expect(store.get(DRAFT)).toBe('new');
        expect(store.get(MEMO)).toBe('memo');
        expect(shelf(A).items).toEqual({ [DRAFT]: 'old' });
    });
});

describe('失敗の形', () => {
    it('容量がいっぱい: false を返し、1つも動かさない', () => {
        put({ ...mine, ...likes });
        const before = all();
        full = SHELF;
        expect(claim()).toBe(false);
        expect(all()).toEqual(before);
        expect(DeviceKeys.unclaimed({ to: B, mark: A, shelve: true })).toBe(true);
    });
    it('よけた後・元を消す前に閉じた: 次の回で元だけが消え、控えは1つのまま。前の人に戻った時も二重にならない', () => {
        put({ ...mine, [SHELF + A]: JSON.stringify({ v: 1, at: 1, items: mine, more: [] }) });
        const cut = all();
        claim();
        expect(shelf(A)).toMatchObject({ items: mine, more: [] });
        expect(store.has(DRAFT)).toBe(false);
        store.clear();
        put(cut);
        claim({ to: A, mark: A });
        expect(shelf(A)).toBe(null);
        expect(store.get(DRAFT)).toBe('draft');
    });
    it('同じ鍵の違う控えが既に在る: 両方残す。戻した後も、前の中身は控えに残る', () => {
        put({ [DRAFT]: 'new', [SHELF + A]: JSON.stringify({ v: 1, at: 7, items: { [DRAFT]: 'old' } }) });
        claim();
        expect(shelf(A)).toMatchObject({ items: { [DRAFT]: 'new' }, more: [{ key: DRAFT, value: 'old', at: 7 }] });
        claim({ to: A, mark: B });
        expect(store.get(DRAFT)).toBe('new');
        expect(shelf(A).more).toEqual([{ key: DRAFT, value: 'old', at: 7 }]);
    });
    it('控えが読めない形: 捨てずに残してよける', () => {
        put({ [DRAFT]: 'draft', [SHELF + A]: '{壊れた' });
        expect(claim()).toBe(true);
        expect(shelf(A)).toMatchObject({ items: { [DRAFT]: 'draft' }, more: [{ value: '{壊れた' }] });
    });
    it('戻す途中で容量がいっぱい: 戻せない物は控えに残る', () => {
        put({ [SHELF + A]: JSON.stringify({ v: 1, at: 1, items: { [DRAFT]: 'draft', [MEMO]: 'memo' } }) });
        full = DRAFT;
        claim({ to: A, mark: B });
        expect(store.get(MEMO)).toBe('memo');
        expect(shelf(A).items).toEqual({ [DRAFT]: 'draft' });
    });
    it('アカウントを削除: その人の控えだけを消す', () => {
        put({ [SHELF + A]: '{}', [SHELF + B]: '{}' });
        DeviceKeys.discard(A);
        expect([...store.keys()]).toEqual([SHELF + B]);
    });
});
