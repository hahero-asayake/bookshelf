// イシュー#986: ピン留めメモ (widget-pack) は置いた1枚ごとに別の本文。1枚を見分ける鍵 = 並びの行の config.memo。
// 決まり (名前・鍵の検め・鍵決め) は純粋な関数で表を押さえ、
// 動きは activate → registerWidget → 本体の registry の render (ホームと同じ形のカード・config 付き) →
// forPlugin の口 (setWidgetConfig・readPluginFile・writePluginFile・保存の予約) → dashboard の並び・BookshelfStorage → 保存先の模擬 を通して見る。
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import {
    activate, pinnedMemoNames, isPinnedMemoId, assignPinnedMemoIds, randomPinnedMemoId, buildPinnedMemoFile, parsePinnedMemoBase,
    PINNED_MEMO_MAIN, PINNED_MEMO_FILE, PINNED_MEMO_KEY, PINNED_MEMO_BASE_KEY, PINNED_MEMO_SEND_MS, PINNED_MEMO_STARTER_TEXT,
} from '../../plugins-sample/widget-pack/index.js';

const DIR = 'plugins/widget-pack/data/';
const FILE = `${DIR}pinned-memo.json`;
const FILE_M2 = `${DIR}pinned-memo-m2.json`;

beforeAll(async () => {
    window.viewport = { onChange: () => () => {}, isNarrow: () => false };
    await import('../../js/ui/pending-save.js');
    await import('../../js/storage.js');
    await import('../../js/ui/escape.js');
    await import('../../js/dashboard.js');
    await import('../../js/plugin-api.js');
});

describe('pinnedMemoNames: 鍵 → 置き場の名前', () => {
    it('main は前の名前のまま (保存先のファイル・端末の本文と印の鍵・予約の名前2つ)', () => {
        expect(PINNED_MEMO_MAIN).toBe('main');
        expect(pinnedMemoNames('main')).toEqual({
            file: 'pinned-memo.json',
            key: 'bookshelf_pinnedMemo_v1',
            baseKey: 'bookshelf_pinnedMemo_sync_v1',
            saveLocal: 'pinned-memo-local',
            saveRemote: 'pinned-memo-remote',
        });
        expect(PINNED_MEMO_FILE).toBe('pinned-memo.json');
        expect(PINNED_MEMO_KEY).toBe('bookshelf_pinnedMemo_v1');
        expect(PINNED_MEMO_BASE_KEY).toBe('bookshelf_pinnedMemo_sync_v1');
    });
    it('ほかの鍵は鍵を入れた別の名前 (主の名前と重ならない)', () => {
        expect(pinnedMemoNames('m2')).toEqual({
            file: 'pinned-memo-m2.json',
            key: 'bookshelf_pinnedMemo_v1:m2',
            baseKey: 'bookshelf_pinnedMemo_sync_v1:m2',
            saveLocal: 'pinned-memo-local.m2',
            saveRemote: 'pinned-memo-remote.m2',
        });
        const main = Object.values(pinnedMemoNames('main'));
        for (const k of ['m2', 'm10', 'xab12cd34', 'a', '0', 'local', 'remote', 'sync']) {
            const n = pinnedMemoNames(k);
            for (const v of Object.values(n)) expect(main, `${k}: ${v}`).not.toContain(v);
            expect(new Set(Object.values(n)).size).toBe(5);
        }
    });
    it('予約の名前は本体の検め (英数字と _ . - の 1〜64 字) を通る', () => {
        const re = window.BookshelfPluginAPI.PENDING_SAVE_NAME_RE;
        for (const k of ['main', 'm2', 'x'.repeat(16), 'xab12cd34']) {
            const n = pinnedMemoNames(k);
            expect(re.test(n.saveLocal), n.saveLocal).toBe(true);
            expect(re.test(n.saveRemote), n.saveRemote).toBe(true);
        }
    });
    it('鍵でない値は null (名前を作らない)', () => {
        for (const bad of [null, undefined, '', 'MAIN', 'a b', 'a/b', '../x', 'a.b', 'あ', 'x'.repeat(17), 3, {}, ['main']]) {
            expect(pinnedMemoNames(bad), String(bad)).toBeNull();
        }
    });
});

describe('isPinnedMemoId: 鍵の検め (英小文字と数字の 1〜16 字)', () => {
    it('通る', () => {
        for (const ok of ['main', 'm2', 'a', '0', 'x'.repeat(16), 'xab12cd34']) expect(isPinnedMemoId(ok), ok).toBe(true);
    });
    it('通らない (鍵なしとして扱う)', () => {
        for (const bad of [null, undefined, '', 'Main', 'm 2', 'm-2', 'm_2', 'm.2', 'm/2', 'メモ', 'x'.repeat(17), 2, true, {}, []]) {
            expect(isPinnedMemoId(bad), String(bad)).toBe(false);
        }
    });
    it('randomPinnedMemoId は x＋8字で、検めを通る', () => {
        const seen = new Set();
        for (let i = 0; i < 50; i++) {
            const r = randomPinnedMemoId();
            expect(r).toMatch(/^x[a-z0-9]{8}$/);
            expect(isPinnedMemoId(r)).toBe(true);
            seen.add(r);
        }
        expect(seen.size).toBeGreaterThan(45);
    });
});

describe('assignPinnedMemoIds: 鍵決めの表 (入力 = 並びの順の各行の鍵か null)', () => {
    const rnd = (...list) => { let i = 0; return () => list[Math.min(i++, list.length - 1)]; };
    const cases = [
        // [名前, 入力, 期待]
        ['行が無い', [], []],
        ['前の版からの移り 2枚 → 先頭が main・2枚目は m2', [null, null], [{ memo: 'main', write: true }, { memo: 'm2', write: true }]],
        ['前の版からの移り 3枚 → main・m2・m3', [null, null, null], [{ memo: 'main', write: true }, { memo: 'm2', write: true }, { memo: 'm3', write: true }]],
        ['1枚だけ・鍵なし (前の版からの移り・外して足し直した) → main', [null], [{ memo: 'main', write: true }]],
        ['鍵を持つ行はそのまま (書かない)', ['main', 'm2'], [{ memo: 'main', write: false }, { memo: 'm2', write: false }]],
        ['足した行 (main が在り、鍵なしが1枚) → x＋8字', ['main', null], [{ memo: 'main', write: false }, { memo: 'xaaaaaaaa', write: true }]],
        ['足した行が main より前に在る → その行は x＋8字 (main は動かない)', [null, 'main'], [{ memo: 'xaaaaaaaa', write: true }, { memo: 'main', write: false }]],
        ['main が無い (主を外した後に足した) → 足した行が main', ['m2', null], [{ memo: 'm2', write: false }, { memo: 'main', write: true }]],
        ['main が無く鍵なしが2枚 → 先頭の鍵なしが main・次は何枚目かの番号', ['m2', null, null], [{ memo: 'm2', write: false }, { memo: 'main', write: true }, { memo: 'm3', write: true }]],
        ['main が在り鍵なしが2枚 (前の版の端末で2枚足した) → 何枚目かの番号', ['main', null, null], [{ memo: 'main', write: false }, { memo: 'm2', write: true }, { memo: 'm3', write: true }]],
        ['main が2枚 (乱れ) → 直さない', ['main', 'main'], [{ memo: 'main', write: false }, { memo: 'main', write: false }]],
        ['main が2枚＋鍵なし1枚 → main は直さず、鍵なしは x＋8字', ['main', 'main', null], [{ memo: 'main', write: false }, { memo: 'main', write: false }, { memo: 'xaaaaaaaa', write: true }]],
        ['変な値の鍵は鍵なしとして扱う (大文字・空・数・長すぎ)', ['MAIN', '', 3, 'x'.repeat(17)], [{ memo: 'main', write: true }, { memo: 'm2', write: true }, { memo: 'm3', write: true }, { memo: 'm4', write: true }]],
        ['番号がもう使われている → 後ろに a を付ける (同じ鍵を2枚に振らない)', ['main', 'm3', null, null], [{ memo: 'main', write: false }, { memo: 'm3', write: false }, { memo: 'm3a', write: true }, { memo: 'm4', write: true }]],
    ];
    for (const [name, input, expected] of cases) {
        it(name, () => expect(assignPinnedMemoIds(input, rnd('xaaaaaaaa'))).toEqual(expected));
    }
    it('x＋8字がもう使われていたら引き直す', () => {
        expect(assignPinnedMemoIds(['main', 'xaaaaaaaa', null], rnd('xaaaaaaaa', 'xbbbbbbbb'))[2]).toEqual({ memo: 'xbbbbbbbb', write: true });
    });
    it('引いた値が鍵の形でない時も、鍵の形の値を返す', () => {
        const r = assignPinnedMemoIds(['main', null], () => 'BAD ID')[1];
        expect(r.write).toBe(true);
        expect(isPinnedMemoId(r.memo)).toBe(true);
        expect(r.memo).not.toBe('main');
    });
    it('同じ並びなら何度決めても同じ鍵 (番号で振る分)', () => {
        const a = assignPinnedMemoIds([null, null, null]);
        const b = assignPinnedMemoIds([null, null, null]);
        expect(a).toEqual(b);
    });
    it('振った鍵は並びの中で重ならない', () => {
        const out = assignPinnedMemoIds([null, 'm2', null, 'm4', null, null]).map(r => r.memo);
        expect(new Set(out).size).toBe(out.length);
    });
});

// ===== 経路を通す =====
function makeDevice(store, { widgets, setConfig = true } = {}) {
    const dev = { writes: [] };
    const adapter = {
        async readText(path) { return Object.prototype.hasOwnProperty.call(store, path) ? store[path] : null; },
        async writeText(path, content) { dev.writes.push(path); store[path] = content; },
        async writeJSON(path, data) { store[path] = JSON.stringify(data); },
        async deleteFile(path) { delete store[path]; },
    };
    const app = {
        books: [], userData: { settings: {}, notes: {}, _storage: { main: { home: widgets ? { widgets: JSON.parse(JSON.stringify(widgets)) } : {} } } },
        saveUserData: vi.fn(async () => {}), storage: new window.BookshelfStorage(adapter), _isSyncReady: () => true,
    };
    app.dashboard = new window.BookshelfDashboard(app);
    app.dashboard.render = () => {};
    dev.app = app;
    dev.core = new window.BookshelfPluginAPI(app);
    dev.start = () => {
        const papi = dev.core.forPlugin('widget-pack');
        dev.instance = activate(setConfig ? papi : { ...papi, setWidgetConfig: undefined });
        return dev;
    };
    dev.stop = () => { if (dev.instance) dev.instance.deactivate(); dev.core.unregisterPlugin('widget-pack'); };
    /** ホームと同じ形で並びを描く (#dashboard-grid の中のカード・dataset.widgetId = uid・.widget-body に行の config で描く)。ピン留めメモの host を並びの順で返す */
    dev.renderHome = () => {
        let grid = document.getElementById('dashboard-grid');
        if (!grid) { grid = document.createElement('div'); grid.id = 'dashboard-grid'; document.body.appendChild(grid); }
        grid.innerHTML = '';
        const hosts = [];
        for (const w of app.dashboard.getLayout()) {
            const card = document.createElement('div');
            card.className = 'dashboard-widget';
            card.dataset.widgetId = w.uid;
            card.innerHTML = '<div class="widget-body"></div>';
            grid.appendChild(card);
            if (w.id !== 'pinned-memo') continue;
            const body = card.querySelector('.widget-body');
            app.dashboard._registry['pinned-memo'].render(body, app, w.config || {});
            hosts.push(body);
        }
        return hosts;
    };
    dev.rows = () => app.userData._storage.main.home.widgets;
    return dev;
}
const settle = async () => { for (let i = 0; i < 30; i++) await vi.advanceTimersByTimeAsync(0); };
const ta = (host) => host.querySelector('textarea.widget-pinned-memo');
const type = (area, text) => { area.value = text; area.dispatchEvent(new Event('input', { bubbles: true })); };
const text = (store, path) => (store[path] == null ? null : JSON.parse(store[path]).text);
const PM = (config) => ({ id: 'pinned-memo', span: 6, ...(config ? { config } : {}) });

describe('ピン留めメモ (#986): 置いた1枚ごとの本文 — activate から並び・保存先の模擬まで', () => {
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

    it('既定の並びへの申告: 「今日の一冊」・年間読書目標の後ろ・半分 (6・スマホは全幅)・config は初めの本文の印と主の鍵', () => {
        const d = device({});
        const rows = d.app.dashboard.defaultLayout();
        const i = rows.findIndex(w => w.id === 'pinned-memo');
        expect(rows[i - 2].id).toBe('today-pick');
        expect(rows[i - 1]).toEqual({ id: 'year-goal', span: 6, spanMobile: 'full' });
        expect(rows[i]).toEqual({ id: 'pinned-memo', span: 6, spanMobile: 'full', config: { starter: true, memo: 'main' } });
        expect(d.app.dashboard._registry['pinned-memo'].defaultSpan).toBe(6); // 足す時の幅は変えない
    });

    it('並びを持たない人 (既定の並び): 行は主の鍵を持って始まる＝行に書かない (並びを保存しない)・初めの本文は主に入る', async () => {
        const store = {};
        const d = device(store);
        const [a] = d.renderHome();
        expect(ta(a)).not.toBeNull(); // 鍵が在る行はその場で描く
        await settle();
        expect(ta(a).value).toBe(PINNED_MEMO_STARTER_TEXT);
        expect(text(store, FILE)).toBe(PINNED_MEMO_STARTER_TEXT);
        expect(d.app.saveUserData).not.toHaveBeenCalled();
        expect(d.rows()).toBeUndefined();
    });

    it('前の版からの移り (鍵の無い行が2枚・前の本文が保存先と端末に在る): 1枚目が主で前の本文・2枚目は空。行に鍵を書くだけで、本文のファイルと端末の値は動かさない', async () => {
        const store = { [FILE]: buildPinnedMemoFile('前の本文', new Date('2026-12-01T00:00:00.000Z')) };
        const before = store[FILE];
        localStorage.setItem(PINNED_MEMO_KEY, '前の本文');
        localStorage.setItem(PINNED_MEMO_BASE_KEY, JSON.stringify({ v: 1, base: '前の本文' }));
        const d = device(store, { widgets: [PM(), { id: 'counter-total', span: 3 }, PM({ limit: 80 })] });
        const [a, b] = d.renderHome();
        // 鍵が決まるまで、鍵の無い行に主の本文を出さない
        expect(ta(a)).toBeNull();
        expect(ta(b)).toBeNull();
        await settle();
        expect(ta(a).value).toBe('前の本文');
        expect(ta(b).value).toBe('');
        expect(d.rows()).toEqual([PM({ memo: 'main' }), { id: 'counter-total', span: 3 }, PM({ limit: 80, memo: 'm2' })]); // 行のほかの鍵は残る
        expect(store[FILE]).toBe(before);           // 主のファイルは書き換えない
        expect(d.writes).toEqual([]);               // 保存先のどのファイルも書いていない (2枚目は空で始まる＝ファイルを作らない)
        expect(Object.keys(store)).toEqual([FILE]);
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('前の本文');
        expect(parsePinnedMemoBase(localStorage.getItem(PINNED_MEMO_BASE_KEY))).toBe('前の本文');
        expect(localStorage.getItem(`${PINNED_MEMO_KEY}:m2`)).toBeNull();
    });

    it('前の版からの移り 3枚 → main・m2・m3。描き直しても (行に鍵が在る) 同じ鍵・同じ本文で、もう行に書かない', async () => {
        const store = { [FILE]: buildPinnedMemoFile('前の本文') };
        const d = device(store, { widgets: [PM(), PM(), PM()] });
        d.renderHome();
        await settle();
        expect(d.rows().map(w => w.config.memo)).toEqual(['main', 'm2', 'm3']);
        const saves = d.app.saveUserData.mock.calls.length;
        expect(saves).toBe(3);
        const [a, b, c] = d.renderHome();
        expect(ta(a).value).toBe('前の本文'); // 鍵が在る行はその場で描く
        expect(ta(b).value).toBe('');
        expect(ta(c).value).toBe('');
        await settle();
        expect(d.app.saveUserData.mock.calls.length).toBe(saves);
    });

    it('2枚に別の本文を打つ → 保存先は別のファイル・端末は別の鍵と印。相手の欄・本文・印に触れない', async () => {
        const store = {};
        const d = device(store, { widgets: [PM({ memo: 'main' }), PM({ memo: 'm2' })] });
        const [a, b] = d.renderHome();
        await settle();
        type(ta(a), '主の本文');
        await vi.advanceTimersByTimeAsync(400);
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('主の本文');
        expect(localStorage.getItem(`${PINNED_MEMO_KEY}:m2`)).toBeNull();
        expect(ta(b).value).toBe('');
        await vi.advanceTimersByTimeAsync(PINNED_MEMO_SEND_MS);
        await settle();
        expect(text(store, FILE)).toBe('主の本文');
        expect(store[FILE_M2]).toBeUndefined(); // 打っていないメモのファイルは作らない
        expect(ta(b).value).toBe('');

        type(ta(b), '2枚目の本文');
        await vi.advanceTimersByTimeAsync(400);
        await vi.advanceTimersByTimeAsync(PINNED_MEMO_SEND_MS);
        await settle();
        expect(text(store, FILE)).toBe('主の本文');
        expect(text(store, FILE_M2)).toBe('2枚目の本文');
        expect(ta(a).value).toBe('主の本文');
        expect(ta(b).value).toBe('2枚目の本文');
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('主の本文');
        expect(localStorage.getItem(`${PINNED_MEMO_KEY}:m2`)).toBe('2枚目の本文');
        expect(parsePinnedMemoBase(localStorage.getItem(PINNED_MEMO_BASE_KEY))).toBe('主の本文');
        expect(parsePinnedMemoBase(localStorage.getItem(`${PINNED_MEMO_BASE_KEY}:m2`))).toBe('2枚目の本文');
        expect(d.writes.filter(p => p === FILE).length).toBe(1);
        expect(d.writes.filter(p => p === FILE_M2).length).toBe(1);
    });

    it('片方を打っている間 (端末へ書く予約が残っている間) も、もう片方は保存先の本文を取る＝予約と「打っている」の印がメモごと', async () => {
        const store = { [FILE]: buildPinnedMemoFile('主の保存先'), [FILE_M2]: buildPinnedMemoFile('別の端末で書いた2枚目') };
        const d = device(store, { widgets: [PM({ memo: 'main' }), PM({ memo: 'm2' })] });
        const [a, b] = d.renderHome();
        type(ta(a), '打ちかけ'); // 主は打っている最中 (400ms の予約が残る)
        await settle();
        expect(ta(b).value).toBe('別の端末で書いた2枚目'); // 2枚目は取る
        expect(localStorage.getItem(`${PINNED_MEMO_KEY}:m2`)).toBe('別の端末で書いた2枚目');
        expect(ta(a).value).toBe('打ちかけ');               // 主の欄は差し替えない
        expect(text(store, FILE)).toBe('主の保存先');
        expect(d.writes).toEqual([]);
    });

    it('別の端末 (端末の値が空・同じ並び) で開く → 1枚ごとに保存先の本文を取る', async () => {
        const store = { [FILE]: buildPinnedMemoFile('主の本文'), [FILE_M2]: buildPinnedMemoFile('2枚目の本文') };
        const d = device(store, { widgets: [PM({ memo: 'm2' }), PM({ memo: 'main' })] }); // 並びの順が逆でも鍵で引く
        const [first, second] = d.renderHome();
        await settle();
        expect(ta(first).value).toBe('2枚目の本文');
        expect(ta(second).value).toBe('主の本文');
        expect(d.writes).toEqual([]);
        expect(d.app.saveUserData).not.toHaveBeenCalled();
    });

    it('足した行 (main が在り、鍵の無い行が1枚) → x＋8字の鍵を行に書き、空で始まる。主は変わらない', async () => {
        const store = { [FILE]: buildPinnedMemoFile('主の本文') };
        const d = device(store, { widgets: [PM({ memo: 'main' }), PM()] });
        const [a, b] = d.renderHome();
        expect(ta(a).value).toBe('');   // 主はその場で描く (本文は読んだ後に入る)
        expect(ta(b)).toBeNull();
        await settle();
        const key = d.rows()[1].config.memo;
        expect(key).toMatch(/^x[a-z0-9]{8}$/);
        expect(d.rows()[0]).toEqual(PM({ memo: 'main' }));
        expect(ta(a).value).toBe('主の本文');
        expect(ta(b).value).toBe('');
        type(ta(b), '足したメモ');
        await vi.advanceTimersByTimeAsync(400);
        await vi.advanceTimersByTimeAsync(PINNED_MEMO_SEND_MS);
        await settle();
        expect(text(store, `${DIR}pinned-memo-${key}.json`)).toBe('足したメモ');
        expect(text(store, FILE)).toBe('主の本文');
    });

    it('1枚だけの人が外して足し直す (鍵の無い行が1枚・main が無い) → main＝同じ本文が出る', async () => {
        const store = { [FILE]: buildPinnedMemoFile('前の本文') };
        const d = device(store, { widgets: [{ id: 'counter-total', span: 3 }, PM()] });
        const [a] = d.renderHome();
        await settle();
        expect(d.rows()[1]).toEqual(PM({ memo: 'main' }));
        expect(ta(a).value).toBe('前の本文');
    });

    it('main の行が2枚 (乱れ) → 直さない。両方が主の本文を出す', async () => {
        const store = { [FILE]: buildPinnedMemoFile('主の本文') };
        const d = device(store, { widgets: [PM({ memo: 'main' }), PM({ memo: 'main' })] });
        const [a, b] = d.renderHome();
        await settle();
        expect(ta(a).value).toBe('主の本文');
        expect(ta(b).value).toBe('主の本文');
        expect(d.app.saveUserData).not.toHaveBeenCalled();
    });

    it('変な値の鍵 (ファイル名に入れられない) は鍵なしとして扱い、鍵を振り直す', async () => {
        const store = { [FILE]: buildPinnedMemoFile('主の本文') };
        const d = device(store, { widgets: [PM({ memo: '../x' }), PM({ memo: 'M2' })] });
        d.renderHome();
        await settle();
        expect(d.rows().map(w => w.config.memo)).toEqual(['main', 'm2']);
        expect(Object.keys(store)).toEqual([FILE]);
    });

    it('初めの本文は主だけ: starter の印が主でない鍵の行に在っても入れない', async () => {
        const store = {};
        const d = device(store, { widgets: [PM({ starter: true, memo: 'm2' })] });
        const [a] = d.renderHome();
        await settle();
        expect(ta(a).value).toBe('');
        expect(store).toEqual({});
        expect(localStorage.getItem(`${PINNED_MEMO_KEY}:m2`)).toBeNull();
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBeNull();
    });

    it('行の config を書く口が無い本体 (古い版): 鍵の無い行は全部 主として描く (前と同じ姿)・行に書かない', async () => {
        const store = { [FILE]: buildPinnedMemoFile('前の本文') };
        const d = device(store, { widgets: [PM(), PM()], setConfig: false });
        const [a, b] = d.renderHome();
        expect(ta(a)).not.toBeNull(); // その場で描く
        expect(ta(b)).not.toBeNull();
        await settle();
        expect(ta(a).value).toBe('前の本文');
        expect(ta(b).value).toBe('前の本文');
        expect(d.rows()).toEqual([PM(), PM()]);
        expect(d.app.saveUserData).not.toHaveBeenCalled();
        expect(Object.keys(store)).toEqual([FILE]);
    });

    it('知らない形のファイルは、そのメモだけ保存先と合わせない (ほかのメモは合わせる)', async () => {
        const store = { [FILE]: '{"v":2,"memos":{}}', [FILE_M2]: buildPinnedMemoFile('2枚目の本文') };
        const d = device(store, { widgets: [PM({ memo: 'main' }), PM({ memo: 'm2' })] });
        const [a, b] = d.renderHome();
        await settle();
        expect(ta(a).value).toBe('');
        expect(ta(b).value).toBe('2枚目の本文');
        type(ta(a), '主に打った');
        await vi.advanceTimersByTimeAsync(400);
        await vi.advanceTimersByTimeAsync(PINNED_MEMO_SEND_MS);
        await settle();
        expect(store[FILE]).toBe('{"v":2,"memos":{}}'); // 読めない物を上書きしない
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('主に打った');
    });
});
