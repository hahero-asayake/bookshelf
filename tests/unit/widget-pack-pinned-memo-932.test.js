// イシュー#932: ピン留めメモ (widget-pack) の本文の置き場と、端末・保存先の突き合わせ。
// 規則は純粋な関数 (reconcilePinnedMemo) で全部の組を押さえ、
// 動きは activate → registerWidget → 本体の registry の render → forPlugin の口 → BookshelfStorage → 保存先の模擬 を通して見る。
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import {
    activate, reconcilePinnedMemo, parsePinnedMemoFile, buildPinnedMemoFile, parsePinnedMemoBase,
    PINNED_MEMO_KEY, PINNED_MEMO_BASE_KEY, PINNED_MEMO_SEPARATOR, PINNED_MEMO_SEND_MS,
} from '../../plugins-sample/widget-pack/index.js';

const FILE = 'plugins/widget-pack/data/pinned-memo.json';
const SEP = `\n\n${PINNED_MEMO_SEPARATOR}\n`;

beforeAll(async () => {
    window.viewport = { onChange: () => () => {}, isNarrow: () => false };
    await import('../../js/ui/pending-save.js');
    await import('../../js/storage.js');
    await import('../../js/dashboard.js');
    await import('../../js/plugin-api.js');
});

describe('reconcilePinnedMemo: 端末 (local)・印 (base)・保存先 (remote) の全部の組', () => {
    const cases = [
        // [名前, { local, base, remote }, { action, local, base, send }]
        ['保存先に無い・端末も空 → 何もしない', { local: '', base: null, remote: null }, { action: 'none', local: '', base: null, send: false }],
        ['保存先に無い・端末に前からの本文 (印なし) → 送る', { local: '前の本文', base: null, remote: null }, { action: 'push', local: '前の本文', base: null, send: true }],
        ['保存先に無い (消えた)・端末に本文と印 → 送る', { local: 'x', base: 'old', remote: null }, { action: 'push', local: 'x', base: 'old', send: true }],
        ['端末 = 保存先 (印なし) → 何もしない・印をそろえる', { local: 'a', base: null, remote: 'a' }, { action: 'none', local: 'a', base: 'a', send: false }],
        ['端末 = 保存先 (印が古い) → 何もしない・印をそろえる', { local: 'a', base: 'b', remote: 'a' }, { action: 'none', local: 'a', base: 'a', send: false }],
        ['端末が base のまま → 保存先の本文を取る', { local: 'b', base: 'b', remote: 'r' }, { action: 'pull', local: 'r', base: 'r', send: false }],
        ['端末が base のまま (空) → 保存先の本文を取る', { local: '', base: '', remote: 'r' }, { action: 'pull', local: 'r', base: 'r', send: false }],
        ['端末が base のまま・保存先は空にされた → 空を取る', { local: 'b', base: 'b', remote: '' }, { action: 'pull', local: '', base: '', send: false }],
        ['保存先が base のまま → 端末の本文を送る', { local: 'l', base: 'b', remote: 'b' }, { action: 'push', local: 'l', base: 'b', send: true }],
        ['保存先が base のまま・端末で空にした → 空を送る', { local: '', base: 'b', remote: 'b' }, { action: 'push', local: '', base: 'b', send: true }],
        ['両方変わった → 両方残す (端末・区切り・保存先)', { local: 'l', base: 'b', remote: 'r' }, { action: 'merge', local: `l${SEP}r`, base: 'r', send: true }],
        ['印の無い端末で本文が違う → 両方残す', { local: 'l', base: null, remote: 'r' }, { action: 'merge', local: `l${SEP}r`, base: 'r', send: true }],
        ['印の無い端末が空 → 保存先の本文を取る', { local: '', base: null, remote: 'r' }, { action: 'pull', local: 'r', base: 'r', send: false }],
        ['両方変わった・端末は空にした → 保存先の本文だけ', { local: '', base: 'b', remote: 'r' }, { action: 'pull', local: 'r', base: 'r', send: false }],
        ['両方変わった・保存先は空にされた → 端末の本文だけ', { local: 'l', base: 'b', remote: '' }, { action: 'push', local: 'l', base: '', send: true }],
        ['もう足してある (印を書けなかった時) → 同じ本文を2回足さない', { local: `l${SEP}r`, base: 'b', remote: 'r' }, { action: 'push', local: `l${SEP}r`, base: 'r', send: true }],
    ];
    for (const [name, input, expected] of cases) {
        it(name, () => expect(reconcilePinnedMemo(input)).toEqual(expected));
    }

    it('両方残した後、送る前に落ちても次は「保存先が base のまま」＝もう1回足さない', () => {
        const first = reconcilePinnedMemo({ local: 'l', base: 'b', remote: 'r' });
        expect(first.action).toBe('merge');
        const second = reconcilePinnedMemo({ local: first.local, base: first.base, remote: 'r' });
        expect(second).toEqual({ action: 'push', local: `l${SEP}r`, base: 'r', send: true });
    });
    it('両方残した本文は、もう片方の端末 (送った本文のまま) では取るだけ', () => {
        expect(reconcilePinnedMemo({ local: 'r', base: 'r', remote: `l${SEP}r` })).toEqual({ action: 'pull', local: `l${SEP}r`, base: `l${SEP}r`, send: false });
    });
    it('文字列でない値は 空・無い として扱う', () => {
        expect(reconcilePinnedMemo({ local: null, base: 3, remote: undefined })).toEqual({ action: 'none', local: '', base: null, send: false });
    });
});

describe('保存先のファイルと端末の印の読み書き', () => {
    it('parsePinnedMemoFile: 無い・空 = none / 読める = ok / 知らない形 = unknown', () => {
        expect(parsePinnedMemoFile(null)).toEqual({ kind: 'none' });
        expect(parsePinnedMemoFile('')).toEqual({ kind: 'none' });
        expect(parsePinnedMemoFile(' \n')).toEqual({ kind: 'none' });
        expect(parsePinnedMemoFile('{"v":1,"text":"a","at":"2026-12-15T00:00:00.000Z"}')).toEqual({ kind: 'ok', text: 'a', at: '2026-12-15T00:00:00.000Z' });
        expect(parsePinnedMemoFile('{"v":1,"text":""}')).toEqual({ kind: 'ok', text: '', at: null });
        for (const bad of ['{', '"a"', 'null', '[]', '{"v":2,"text":"a"}', '{"v":1,"text":3}', '{"text":"a"}']) {
            expect(parsePinnedMemoFile(bad), bad).toEqual({ kind: 'unknown' });
        }
    });
    it('buildPinnedMemoFile: { v:1, text, at } を書き、読み戻せる', () => {
        const raw = buildPinnedMemoFile('本文\n2行目', new Date('2026-12-15T01:02:03.000Z'));
        expect(JSON.parse(raw)).toEqual({ v: 1, text: '本文\n2行目', at: '2026-12-15T01:02:03.000Z' });
        expect(parsePinnedMemoFile(raw)).toEqual({ kind: 'ok', text: '本文\n2行目', at: '2026-12-15T01:02:03.000Z' });
    });
    it('parsePinnedMemoBase: 無い・壊れている = null', () => {
        expect(parsePinnedMemoBase(null)).toBeNull();
        expect(parsePinnedMemoBase('{')).toBeNull();
        expect(parsePinnedMemoBase('{"v":1}')).toBeNull();
        expect(parsePinnedMemoBase('{"v":1,"base":""}')).toBe('');
        expect(parsePinnedMemoBase('{"v":1,"base":"a"}')).toBe('a');
    });
});

// ===== 経路を通す =====
function makeDevice(store, { layout } = {}) {
    const dev = { failWrite: 0, failRead: false, reads: 0, writes: [] };
    const adapter = {
        async readText(path) { dev.reads++; if (dev.failRead) throw new Error('HTTP 500'); return Object.prototype.hasOwnProperty.call(store, path) ? store[path] : null; },
        async writeText(path, content) { if (dev.failWrite > 0) { dev.failWrite--; throw new Error('HTTP 412'); } dev.writes.push({ path, content }); store[path] = content; },
        async writeJSON(path, data) { store[path] = JSON.stringify(data); },
        async deleteFile(path) { delete store[path]; },
    };
    const app = {
        books: [], userData: { settings: {}, notes: {}, _storage: { main: { home: layout ? { widgets: layout } : {} } } },
        saveUserData: vi.fn(async () => {}), storage: new window.BookshelfStorage(adapter), _isSyncReady: () => true,
    };
    app.dashboard = new window.BookshelfDashboard(app);
    app.dashboard.render = () => {};
    dev.app = app;
    dev.core = new window.BookshelfPluginAPI(app);
    dev.start = () => { dev.instance = activate(dev.core.forPlugin('widget-pack')); return dev; };
    dev.stop = () => { if (dev.instance) dev.instance.deactivate(); dev.core.unregisterPlugin('widget-pack'); };
    /** 本体の registry から描く (ホームがカードを描くのと同じ入口) */
    dev.render = () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        app.dashboard._registry['pinned-memo'].render(host, app, undefined);
        return host.querySelector('textarea.widget-pinned-memo');
    };
    return dev;
}
const settle = async () => { for (let i = 0; i < 30; i++) await vi.advanceTimersByTimeAsync(0); };
const type = (ta, text) => { ta.value = text; ta.dispatchEvent(new Event('input', { bubbles: true })); };
const remoteText = (store) => (store[FILE] == null ? null : JSON.parse(store[FILE]).text);
const baseOf = () => parsePinnedMemoBase(localStorage.getItem(PINNED_MEMO_BASE_KEY));

describe('ピン留めメモ: activate から保存先の模擬まで', () => {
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

    it('登録の形は本体に在った時と同じ (id・名前・icon・幅・大きさ)', () => {
        const d = device({});
        expect(d.app.dashboard._registry['pinned-memo']).toMatchObject({ label: 'ピン留めメモ', icon: 'pin', defaultSpan: 6, allowedSizes: ['md', 'lg', 'xl'] });
    });

    it('端末の古い本文 (素の文字列・印なし) をそのまま読んで出し、保存先に無ければ送る。端末の鍵は素の文字列のまま', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, '前から書いていた本文\n2行目');
        const store = {};
        const d = device(store);
        const ta = d.render();
        expect(ta.value).toBe('前から書いていた本文\n2行目'); // 保存先を読む前から出ている
        await settle();
        expect(JSON.parse(store[FILE])).toMatchObject({ v: 1, text: '前から書いていた本文\n2行目' });
        expect(typeof JSON.parse(store[FILE]).at).toBe('string');
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('前から書いていた本文\n2行目');
        expect(baseOf()).toBe('前から書いていた本文\n2行目');
        expect(d.writes).toHaveLength(1);
    });

    it('両方の端末で変わった → 両方残す (端末の本文・区切りの行・保存先の本文) を欄・端末・保存先に置く', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, 'この端末で書いた');
        localStorage.setItem(PINNED_MEMO_BASE_KEY, JSON.stringify({ v: 1, base: '元の本文' }));
        const store = { [FILE]: buildPinnedMemoFile('別の端末で書いた') };
        const d = device(store);
        const ta = d.render();
        await settle();
        const both = `この端末で書いた${SEP}別の端末で書いた`;
        expect(ta.value).toBe(both);
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe(both);
        expect(remoteText(store)).toBe(both);
        expect(baseOf()).toBe(both);
        expect(d.writes).toHaveLength(1);
    });

    it('印の無い端末の古い本文と、保存先の別の本文 → どちらも捨てずに両方残す', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, '2台目に前から在った本文');
        const store = { [FILE]: buildPinnedMemoFile('1台目が送った本文') };
        const ta = device(store).render();
        await settle();
        expect(ta.value).toBe(`2台目に前から在った本文${SEP}1台目が送った本文`);
        expect(remoteText(store)).toBe(`2台目に前から在った本文${SEP}1台目が送った本文`);
    });

    it('端末が base のまま → 保存先の本文を取る (書かない)', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, '元');
        localStorage.setItem(PINNED_MEMO_BASE_KEY, JSON.stringify({ v: 1, base: '元' }));
        const store = { [FILE]: buildPinnedMemoFile('別の端末で直した') };
        const d = device(store);
        const ta = d.render();
        await settle();
        expect(ta.value).toBe('別の端末で直した');
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('別の端末で直した');
        expect(baseOf()).toBe('別の端末で直した');
        expect(d.writes).toHaveLength(0);
    });

    it('入力 → 400ms で端末へ・保存先へは間を空けて1回だけ送る', async () => {
        const store = {};
        const d = device(store);
        const ta = d.render();
        await settle();
        expect(d.writes).toHaveLength(0); // 空どうしは書かない
        type(ta, 'あ');
        type(ta, 'あい');
        await vi.advanceTimersByTimeAsync(399);
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBeNull();
        await vi.advanceTimersByTimeAsync(1);
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('あい');
        await vi.advanceTimersByTimeAsync(PINNED_MEMO_SEND_MS - 1);
        expect(d.writes).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(1);
        await settle();
        expect(d.writes).toHaveLength(1);
        expect(remoteText(store)).toBe('あい');
        expect(baseOf()).toBe('あい');
    });

    it('入力中 (端末へ書く予約が残っている間) は欄を差し替えず、書き終えてから両方残す', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, '元');
        localStorage.setItem(PINNED_MEMO_BASE_KEY, JSON.stringify({ v: 1, base: '元' }));
        const store = { [FILE]: buildPinnedMemoFile('元') };
        const d = device(store);
        const ta = d.render();
        await settle();
        type(ta, '元1');
        await vi.advanceTimersByTimeAsync(400); // 端末へ書いた・保存先へは 5 秒後
        store[FILE] = buildPinnedMemoFile('別の端末が先に直した');
        await vi.advanceTimersByTimeAsync(PINNED_MEMO_SEND_MS - 100);
        type(ta, '元12'); // 送る直前にまた打った
        await vi.advanceTimersByTimeAsync(100); // 送る予約が来る＝入力中なので何もしない
        await settle();
        expect(ta.value).toBe('元12');
        expect(d.writes).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(300 + PINNED_MEMO_SEND_MS);
        await settle();
        expect(ta.value).toBe(`元12${SEP}別の端末が先に直した`);
        expect(remoteText(store)).toBe(`元12${SEP}別の端末が先に直した`);
    });

    it('ページを離れる時は端末へ書き切り、保存先へは送らない。次に開いた時に送る', async () => {
        const store = {};
        const d = device(store);
        const ta = d.render();
        await settle();
        type(ta, '閉じる直前に書いた');
        window.dispatchEvent(new Event('pagehide'));
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('閉じる直前に書いた'); // 同期で書けている
        await vi.advanceTimersByTimeAsync(PINNED_MEMO_SEND_MS * 3);
        await settle();
        expect(d.writes).toHaveLength(0);
        d.stop();
        const next = device(store);
        expect(next.render().value).toBe('閉じる直前に書いた');
        await settle();
        expect(remoteText(store)).toBe('閉じる直前に書いた');
    });

    it('プラグインを止める時 (無効・入れ直し) も、打った本文を端末へ書いてから外れる', async () => {
        const d = device({});
        const ta = d.render();
        await settle();
        type(ta, '止める直前');
        d.stop();
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('止める直前');
        expect(d.app.dashboard._registry['pinned-memo']).toBeUndefined();
    });

    it('書き込みに失敗 (別の端末が先に書いた等) → 読み直して1回だけやり直す。2回続けて失敗したら端末に残して次の機会へ', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, '送りたい本文');
        const store = {};
        const d = device(store);
        d.failWrite = 1;
        d.render();
        await settle();
        expect(remoteText(store)).toBe('送りたい本文');
        expect(baseOf()).toBe('送りたい本文');

        localStorage.clear();
        localStorage.setItem(PINNED_MEMO_KEY, '送れない本文');
        const store2 = {};
        const d2 = device(store2);
        d2.failWrite = 5;
        d2.render();
        await settle();
        expect(store2[FILE]).toBeUndefined();
        expect(d2.failWrite).toBe(3); // 2回だけ試した
        expect(localStorage.getItem(PINNED_MEMO_KEY)).toBe('送れない本文');
        expect(baseOf()).toBeNull();
    });

    it('保存先を読めない時・知らない形の時は書かない (端末の本文はそのまま出す)', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, '端末の本文');
        const store = { [FILE]: '{"v":2,"body":"新しい版の形"}' };
        const d = device(store);
        const ta = d.render();
        await settle();
        expect(ta.value).toBe('端末の本文');
        expect(store[FILE]).toBe('{"v":2,"body":"新しい版の形"}');
        expect(d.writes).toHaveLength(0);
        expect(warn).toHaveBeenCalledTimes(1);

        const store2 = { [FILE]: buildPinnedMemoFile('保存先の本文') };
        const d2 = makeDevice(store2);
        d2.failRead = true;
        devices.push(d2.start());
        const ta2 = d2.render();
        await settle();
        expect(ta2.value).toBe('端末の本文');
        expect(remoteText(store2)).toBe('保存先の本文');
        expect(d2.writes).toHaveLength(0);
    });

    it('置いていない (描かれない) 間は、保存先を読みも書きもしない', async () => {
        localStorage.setItem(PINNED_MEMO_KEY, '置いていない人の本文');
        const store = {};
        const d = device(store);
        await vi.advanceTimersByTimeAsync(PINNED_MEMO_SEND_MS * 2);
        await settle();
        expect(d.reads).toBe(0);
        expect(d.writes).toHaveLength(0);
    });
});

describe('配置の行: widget-pack が無い間も pinned-memo の行を残し、戻ると同じ位置に出る', () => {
    const L = (...xs) => xs.map(id => ({ id, span: 6 }));
    it('本体の registry・廃止の置き換え (MIGRATE_WIDGETS) に pinned-memo は無い', () => {
        const d = makeDevice({});
        expect(d.app.dashboard._registry['pinned-memo']).toBeUndefined();
        expect(window.BookshelfDashboard.MIGRATE_WIDGETS['pinned-memo']).toBeUndefined();
    });
    it('無い間はカードが出ないが、他のカードを外しても行は残る。widget-pack が動くと元の位置に出る', async () => {
        const d = makeDevice({}, { layout: L('counter-total', 'pinned-memo', 'today-pick', 'recent-books') });
        const dash = d.app.dashboard;
        const stored = () => d.app.userData._storage.main.home.widgets.map(w => w.id);
        expect(dash.getLayout().map(w => w.id)).toEqual(['counter-total', 'today-pick', 'recent-books']);
        await dash._removeWidget('today-pick#1');
        expect(stored()).toEqual(['counter-total', 'pinned-memo', 'recent-books']);
        d.start();
        expect(dash.getLayout().map(w => w.id)).toEqual(['counter-total', 'pinned-memo', 'recent-books']);
        d.stop();
        expect(dash.getLayout().map(w => w.id)).toEqual(['counter-total', 'recent-books']);
        expect(stored()).toEqual(['counter-total', 'pinned-memo', 'recent-books']);
    });
});
