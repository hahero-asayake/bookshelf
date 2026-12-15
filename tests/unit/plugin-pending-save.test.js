// プラグインの保存の予約 (schedulePendingSave / flushPendingSave / hasPendingSave) の契約。
// forPlugin(id) が返す口を通して、本体の PendingSave (js/ui/pending-save.js) に載る動きを見る。
// 本体の予約 (book-note:* 等) と他のプラグインの予約には触れない・止める時は 'unload' で実行してから外す。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

await import('../../js/ui/pending-save.js');
await import('../../js/plugin-api.js');
const BookshelfPluginAPI = window.BookshelfPluginAPI;
const PendingSave = window.PendingSave;

const makeApp = () => ({ books: [], userData: { settings: {}, notes: {} } });

describe('プラグインの保存の予約', () => {
    let core;
    let warn;
    beforeEach(() => {
        vi.useFakeTimers();
        core = new BookshelfPluginAPI(makeApp());
        warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
        PendingSave.flushAll('test-cleanup');
        warn.mockRestore();
        vi.useRealTimers();
    });

    it('時間が来たら reason=timer で1回だけ実行する (同じ name は前の予約を置き換える)', () => {
        const api = core.forPlugin('p1');
        const a = vi.fn();
        const b = vi.fn();
        expect(api.schedulePendingSave('memo', a, 400)).toBe(true);
        expect(api.schedulePendingSave('memo', b, 400)).toBe(true);
        expect(api.hasPendingSave('memo')).toBe(true);
        vi.advanceTimersByTime(399);
        expect(b).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(a).not.toHaveBeenCalled();
        expect(b).toHaveBeenCalledTimes(1);
        expect(b).toHaveBeenCalledWith({ reason: 'timer' });
        expect(api.hasPendingSave('memo')).toBe(false);
    });

    it('本体の PendingSave に plugin:<id>:<name> の key で載る', () => {
        core.forPlugin('p1').schedulePendingSave('memo', () => {}, 400);
        expect(PendingSave.has('plugin:p1:memo')).toBe(true);
    });

    it('flushPendingSave は今すぐ reason=flush で実行し true・予約が無ければ false', () => {
        const api = core.forPlugin('p1');
        const fn = vi.fn();
        api.schedulePendingSave('memo', fn);
        expect(api.flushPendingSave('memo')).toBe(true);
        expect(fn).toHaveBeenCalledWith({ reason: 'flush' });
        expect(api.flushPendingSave('memo')).toBe(false);
        vi.advanceTimersByTime(1000);
        expect(fn).toHaveBeenCalledTimes(1);
    });

    it('ページを離れる時 (本体の flushAll) は reason=leave で実行される', () => {
        const fn = vi.fn();
        core.forPlugin('p1').schedulePendingSave('memo', fn);
        window.dispatchEvent(new Event('pagehide'));
        expect(fn).toHaveBeenCalledWith({ reason: 'leave' });
    });

    it('止める時 (unregisterPlugin) は残りの予約を reason=unload で実行してから外す・他のプラグインの予約は残す', () => {
        const p1 = core.forPlugin('p1');
        const p2 = core.forPlugin('p2');
        const a = vi.fn();
        const b = vi.fn();
        const other = vi.fn();
        p1.schedulePendingSave('memo', a);
        p1.schedulePendingSave('draft', b);
        p2.schedulePendingSave('memo', other);
        core.unregisterPlugin('p1');
        expect(a).toHaveBeenCalledWith({ reason: 'unload' });
        expect(b).toHaveBeenCalledWith({ reason: 'unload' });
        expect(other).not.toHaveBeenCalled();
        expect(PendingSave.has('plugin:p1:memo')).toBe(false);
        expect(PendingSave.has('plugin:p2:memo')).toBe(true);
        vi.advanceTimersByTime(1000);
        expect(a).toHaveBeenCalledTimes(1);
        expect(other).toHaveBeenCalledWith({ reason: 'timer' });
    });

    it('別のプラグインの同じ name とは混ざらない', () => {
        const p1 = core.forPlugin('p1');
        const p2 = core.forPlugin('p2');
        const a = vi.fn();
        const b = vi.fn();
        p1.schedulePendingSave('memo', a);
        p2.schedulePendingSave('memo', b);
        expect(p1.flushPendingSave('memo')).toBe(true);
        expect(a).toHaveBeenCalledTimes(1);
        expect(b).not.toHaveBeenCalled();
        expect(p2.hasPendingSave('memo')).toBe(true);
        expect(p1.hasPendingSave('memo')).toBe(false);
    });

    it('本体の予約 (book-note:* 等) は口から実行・確認できない', () => {
        const coreFn = vi.fn();
        PendingSave.schedule('book-note:B000000001::all', coreFn, 400);
        const api = core.forPlugin('p1');
        expect(api.flushPendingSave('book-note:B000000001::all')).toBe(false); // ':' は name に使えない
        expect(api.hasPendingSave('book-note:B000000001::all')).toBe(false);
        core.unregisterPlugin('p1');
        expect(coreFn).not.toHaveBeenCalled();
        expect(PendingSave.has('book-note:B000000001::all')).toBe(true);
        expect(Object.keys(api)).not.toContain('flushAllPendingSave');
    });

    it('name は英数字と _ . - の1〜64字だけ・合わなければ console.warn して false', () => {
        const api = core.forPlugin('p1');
        const fn = vi.fn();
        expect(api.schedulePendingSave('a'.repeat(64), fn)).toBe(true);
        expect(api.schedulePendingSave('A_b.c-1', fn)).toBe(true);
        for (const bad of ['', 'a'.repeat(65), 'a:b', 'a/b', 'メモ', 'a b', null, undefined, 3]) {
            warn.mockClear();
            expect(api.schedulePendingSave(bad, fn)).toBe(false);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(api.flushPendingSave(bad)).toBe(false);
            expect(api.hasPendingSave(bad)).toBe(false);
        }
        expect(api.schedulePendingSave('memo', 'not a function')).toBe(false);
        expect(api.hasPendingSave('memo')).toBe(false);
    });

    it('ms は 0〜60000 に丸める・数でなければ 400', () => {
        const api = core.forPlugin('p1');
        const cases = [[undefined, 400], ['100', 400], [NaN, 400], [Infinity, 400], [-5, 0], [0, 0], [120000, 60000], [1500, 1500]];
        for (const [ms, expected] of cases) {
            const fn = vi.fn();
            api.schedulePendingSave('m', fn, ms);
            if (expected > 0) {
                vi.advanceTimersByTime(expected - 1);
                expect(fn, `ms=${String(ms)}`).not.toHaveBeenCalled();
            }
            vi.advanceTimersByTime(1);
            expect(fn, `ms=${String(ms)}`).toHaveBeenCalledTimes(1);
        }
    });
});
