// 設定「同期」の「この端末のデータを消す」: 選ぶ鍵・印・順番・途中の失敗・端末の代・箱の字 (js/device-wipe.js・js/device-keys.js・イシュー#1228)
import { describe, it, expect, beforeEach, vi } from 'vitest';

const makeStorage = () => {
    const map = new Map();
    const s = {
        map, fail: null, removed: [],
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => { if (s.fail && s.fail(k, String(v))) throw new Error('QuotaExceededError'); map.set(k, String(v)); },
        removeItem: (k) => { if (s.stuck && s.stuck(k)) throw new Error('removeItem'); s.removed.push(k); map.delete(k); },
        key: (i) => [...map.keys()][i] ?? null,
        get length() { return map.size; }
    };
    return new Proxy(s, { ownKeys: () => [...map.keys()], getOwnPropertyDescriptor: (_, k) => (map.has(k) ? { enumerable: true, configurable: true, value: map.get(k) } : undefined) });
};
const local = makeStorage(), session = makeStorage();

// 中身の在る IndexedDB だけを真似る。無い物を開くと onupgradeneeded が来て、取り消すと onerror になる
const dbs = {}; let dbFail = null;
const later = (fn) => { Promise.resolve().then(fn); };
const indexedDBMock = {
    open(name) {
        const req = { error: null, result: null, transaction: { abort() { req.aborted = true; } } };
        later(() => {
            if (dbFail === name) { req.error = new Error('open'); req.onerror({ preventDefault() {} }); return; }
            if (!dbs[name]) {
                req.onupgradeneeded();
                if (req.aborted) req.onerror({ preventDefault() {} }); else { dbs[name] = {}; req.onsuccess(); }
                return;
            }
            req.result = {
                close() {}, objectStoreNames: { contains: (s) => s in dbs[name] },
                transaction: (s) => {
                    const tx = { objectStore: () => ({ clear: () => { dbs[name][s] = 0; return { result: undefined }; }, count: () => ({ result: dbs[name][s] }) }) };
                    later(() => tx.oncomplete());
                    return tx;
                }
            };
            req.onsuccess();
        });
        return req;
    }
};
const covers = { on: false, fail: false, stuck: false };
const cachesMock = {
    delete: async () => { if (covers.fail) throw new Error('caches'); const was = covers.on; if (!covers.stuck) covers.on = false; return was; },
    has: async () => covers.on
};
const put = (g, v) => { for (const o of [globalThis, window]) Object.defineProperty(o, g, { value: v, configurable: true, writable: true }); };
put('localStorage', local); put('sessionStorage', session); put('indexedDB', indexedDBMock); put('caches', cachesMock);
await import('../../js/device-keys.js');
await import('../../js/device-wipe.js');
await import('../../js/sync-config.js');
const { DeviceKeys, DeviceWipe, SyncConfigManager } = window;
const KEY = DeviceWipe.KEY;
const state = () => (JSON.parse(local.getItem(KEY) || 'null') || {}).state;
const fill = (o) => Object.entries(o).forEach(([k, v]) => local.map.set(k, v));
const mine = {
    bookshelf_sync: '{"method":"hub"}', virtualBookshelf_syncBase: '{}', virtualBookshelf_userData: '{"a":1}', virtualBookshelf_library: '{}', bookshelf_art_draft_x: '下書き',
    'bookshelf_memo_draft_B1@local': '{}', 'plugin-dark-theme:on': '1', 'my-plugin:note': 'x', bookshelf_pluginIds_v1: '["my-plugin"]', headerLayoutV8: '{}', navShadow: '1'
};
const others = { other_app_key: 'x', 'my-pluginx:a': '1', theme: 'dark' };
const resume = () => DeviceWipe.resume().catch(() => {}); // jsdom は読み直しを実装していない (最後の行で止まるだけ)

beforeEach(() => {
    for (const s of [local, session]) { s.map.clear(); s.fail = null; s.stuck = null; s.removed.length = 0; }
    Object.keys(dbs).forEach((k) => delete dbs[k]); dbFail = null;
    Object.assign(covers, { on: false, fail: false, stuck: false });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('選ぶ鍵', () => {
    it('台帳の全部と、切り替えだけの値も含む拡張の鍵を選ぶ。ほかのアプリの鍵は選ばない', () => {
        const ledger = Object.fromEntries(DeviceKeys.LEDGER.map((e) => [e.key || `${e.prefix}x`, '1']));
        fill({ ...ledger, ...mine, ...others });
        expect(DeviceKeys.ownKeys().sort()).toEqual(Object.keys({ ...ledger, ...mine }).sort());
    });
    it('接続の設定を最初に、拡張の id の控えを最後に外す。ほかのアプリの鍵と印は残す', () => {
        fill({ ...others, ...mine, [KEY]: '{}' });
        DeviceKeys.wipe(KEY);
        expect(local.removed[0]).toBe('bookshelf_sync');
        expect(local.removed.at(-1)).toBe('bookshelf_pluginIds_v1');
        expect(Object.fromEntries(local.map)).toEqual({ ...others, [KEY]: '{}' });
    });
});

describe('印', () => {
    it('書けない時は、取り直せる写しだけを外してもう1回書く。それでもだめなら false で、ほかは1つも消さない', () => {
        fill({ ...mine, virtualBookshelf_hubEtagCache_a: 'x', virtualBookshelf_ghShaCache_a: 'x' });
        local.fail = () => local.map.has('virtualBookshelf_hubEtagCache_a');
        expect(DeviceWipe.request()).toBe(true);
        expect(DeviceWipe.pending()).toBe(true);
        local.map.clear(); fill(mine); local.fail = () => true;
        expect(DeviceWipe.request()).toBe(false);
        expect(Object.fromEntries(local.map)).toEqual(mine);
        expect(DeviceWipe.pending()).toBe(false);
    });
    it('端末の代が替わると、保存先の設定が同じでも pageMoved が真になる', () => {
        SyncConfigManager.rememberPage();
        expect(SyncConfigManager.pageMoved({ quiet: true })).toBe(false);
        DeviceWipe.request();
        expect(SyncConfigManager.pageMoved({ quiet: true })).toBe(true);
        SyncConfigManager.rememberPage();
        expect(SyncConfigManager.pageMoved({ quiet: true })).toBe(false);
    });
});

describe('消す', () => {
    const full = () => { fill({ ...mine, ...others }); session.map.set('bookshelf.x', '1'); session.map.set('other', '1'); dbs['bookshelf-sync'] = { config: 1 }; dbs['bookshelf-art-ogp'] = { art: 3 }; covers.on = true; };
    it('4つの置き場の全部が空になり、印は done・知らせは1回だけ。無いデータベースは作らない', async () => {
        full(); delete dbs['bookshelf-art-ogp'];
        DeviceWipe.request(); const turn = DeviceWipe.turn();
        await resume();
        expect([...local.map.keys()].sort()).toEqual([...Object.keys(others), KEY].sort());
        expect([...session.map.keys()].sort()).toEqual(['bookshelf_deviceWiped', 'other']);
        expect(dbs).toEqual({ 'bookshelf-sync': { config: 0 } });
        expect(covers.on).toBe(false);
        expect(state()).toBe('done');
        expect(DeviceWipe.turn(), '代は残る').toBe(turn);
        expect([DeviceWipe.takeNotice(), DeviceWipe.takeNotice()]).toEqual(['done', null]);
    });
    for (const [name, set] of [['表紙の控え', () => { covers.fail = true; }], ['フォルダの口', () => { dbFail = 'bookshelf-sync'; }], ['共有画像の絵', () => { dbFail = 'bookshelf-art-ogp'; }]]) {
        it(`${name}で失敗したら、localStorage の本と下書きには触らず failed`, async () => {
            full(); set(); DeviceWipe.request();
            await resume();
            for (const [k, v] of Object.entries(mine)) expect(local.getItem(k), k).toBe(v);
            expect(state()).toBe('failed');
            expect(DeviceWipe.takeNotice()).toBe('failed');
        });
    }
    it('消したのに表紙の控えが残っている時も failed (数え直して見つける)', async () => {
        full(); covers.stuck = true; DeviceWipe.request();
        await resume();
        expect(state()).toBe('failed');
    });
    it('localStorage の途中で外せなくなったら failed。接続は先に外れている', async () => {
        full(); local.stuck = (k) => k === 'virtualBookshelf_library'; DeviceWipe.request();
        await resume();
        expect(state()).toBe('failed');
        expect(local.getItem('bookshelf_sync')).toBe(null);
        expect(local.getItem('virtualBookshelf_library')).toBe('{}');
    });
    it('途中で止まった時は、消す前の保存先の種類が残り (箱の字に使う)、消し終わると残らない', async () => {
        for (const [mark, kind] of [['hub', 'hub|'], ['github|o|r|main|', 'github|'], ['local:本', 'local|'], [null, null]]) {
            full(); local.stuck = (k) => k === 'virtualBookshelf_library'; DeviceWipe.request(mark);
            await resume();
            expect(DeviceWipe.stoppedFrom()).toBe(kind);
            local.stuck = null; DeviceWipe.request(DeviceWipe.stoppedFrom());
            await resume();
            expect([state(), DeviceWipe.stoppedFrom(), Object.keys(JSON.parse(local.getItem(KEY))).length]).toEqual(['done', null, 3]);
        }
    });
    for (const end of ['done', 'failed']) {
        it(`${end} の後に開き直しても、もう1回消す動きは始まらない (入り直した後の新しい本が残る)`, async () => {
            full(); covers.fail = end === 'failed'; DeviceWipe.request();
            await resume();
            expect(state()).toBe(end);
            covers.fail = false;
            fill({ virtualBookshelf_library: '{"new":1}', bookshelf_sync: '{"method":"hub"}' });
            expect(DeviceWipe.pending()).toBe(false);
            await resume();
            expect(local.getItem('virtualBookshelf_library')).toBe('{"new":1}');
            expect(local.getItem('bookshelf_sync')).toBe('{"method":"hub"}');
        });
    }
    it('終わりの印が書けない時も、run を残さない (開くたびに消し続けない)', async () => {
        full(); DeviceWipe.request();
        local.fail = (k) => k === KEY;
        await resume();
        expect(DeviceWipe.pending()).toBe(false);
    });
});

describe('届いていない物の数', () => {
    it('読書ノートは保存先の印で分け、よけた控えの中の下書きと合わせて「別の人の物」に数える', () => {
        const A = 'hub|https://h|a', B = 'hub|https://h|b';
        fill({
            [`bookshelf_memo_draft_1@${A}`]: '{}', 'bookshelf_memo_draft_2@local': '{}', [`bookshelf_memo_draft_3@${B}`]: '{}', bookshelf_art_draft_a: 'x', bookshelf_art_draft_b: 'x',
            [DeviceKeys.SHELF_PREFIX + B]: JSON.stringify({ v: 1, items: { bookshelf_art_draft_z: 'x', 'plugin-x:memo': 'x' }, more: [{ key: 'bookshelf_art_draft_z', value: 'y' }] })
        });
        expect(DeviceKeys.unsent(['local', A])).toEqual({ changed: false, memos: 2, articles: 2, others: 3 });
        fill({ virtualBookshelf_pendingSync: '1' });
        expect(DeviceKeys.unsent(['local', A]).changed).toBe(true);
    });
});

describe('箱の字', () => {
    const lines = (a) => DeviceWipe.prompt(a).message.split('\n');
    const counts = { books: 5, shelves: 1, notes: 1 };
    const EXPORT = '残す時は、先に「全データを書き出す」を使います。\n書き出しに入るのは、本・本棚・ひとこと・評価です。';
    it('A つないでいる時: 残る物と、接続が外れる事', () => {
        expect(DeviceWipe.prompt({ method: 'hub', login: true, counts })).toEqual({
            title: 'この端末のデータを消しますか？', okLabel: '消す', danger: true, boxClass: 'cfm-destination',
            message: 'Asayake アカウントのデータは残ります。\nログアウトし、初めて開いた時の状態に戻します。'
        });
        expect(lines({ method: 'github', github: true, counts })).toEqual(['GitHub のデータは残ります。', 'GitHub との接続を外し、初めて開いた時の状態に戻します。']);
        expect(lines({ method: 'local', folder: '本', counts })).toEqual(['フォルダ「本」のファイルは残ります。', 'フォルダとの接続を外し、初めて開いた時の状態に戻します。']);
        expect(lines({ method: 'hub', login: true, github: true })[1]).toBe('ログアウトして GitHub との接続も外し、初めて開いた時の状態に戻します。');
        expect(lines({ method: 'local', login: true })[1]).toBe('ログアウトしてフォルダとの接続も外し、初めて開いた時の状態に戻します。');
    });
    it('B 前の保存先の印が在る時: 「元に戻せません」と言い切らない', () => {
        expect(lines({ mark: 'hub|h|a', counts })).toEqual(['本 5冊、本棚 1個、ひとこと・評価 1件などを消します。', 'ログアウトした Asayake アカウントのデータは残ります。', 'アカウントを削除した時は、元に戻せません。', ...EXPORT.split('\n')]);
        expect(lines({ mark: 'github|o|r', counts })[1]).toBe('GitHub のデータは残ります。');
        expect(lines({ mark: 'local', counts })[1]).toBe('フォルダのファイルは残ります。');
        expect(lines({ mark: 'unknown', counts })[1]).toBe('前の保存先のデータは残ります。');
    });
    it('C 1回もつないでいない時: 元に戻せない。読書ノートと記事は1行目の数に足す', () => {
        expect(lines({ counts, unsent: { changed: true, memos: 1, articles: 2 } })).toEqual(['本 5冊、本棚 1個、ひとこと・評価 1件、読書ノート 1件、記事 2件などを消します。', '保存先が未設定のため、元に戻せません。', ...EXPORT.split('\n')]);
        expect(lines({ login: true, counts: { books: 1 } }).at(-1)).toBe('ログアウトもします。');
        expect(lines({})).toEqual(['初めて開いた時の状態に戻します。', '保存先が未設定のため、元に戻せません。']);
    });
    it('届いていない物・別の人の控えは、在る時だけ足す', () => {
        expect(lines({ method: 'hub', login: true, unsent: { changed: true, memos: 1, articles: 2, others: 3 } }).slice(2)).toEqual([
            'まだ保存先に届いていない物は、元に戻せません：本や本棚の変更、読書ノート 1件、記事 2件', '別のアカウントの、届いていない下書き 3件も消えます。']);
        expect(lines({ mark: 'hub|h|a', counts, unsent: { memos: 1 } })[3]).toBe('まだ保存先に届いていない物は、元に戻せません：読書ノート 1件');
    });
});
