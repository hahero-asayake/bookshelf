// イシュー#1218: まとめ保存を送っている途中に手元で変えた欄を、別の端末も違う値に変えていた時、手元の値を残し、食い違いの印を付ける。
// アプリの _applyMergedRemote と _holdLateConflict を js/bookshelf.js から切り出してそのまま流し、ハブ・GitHub・端末のフォルダの3つの保存先の模擬で見る。
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { makeHub, makeGitHub, makeFolder } from './helpers/two-device-stores.js';

await import('../../js/note-fields.js');
await import('../../js/ui/pending-save.js');
await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/storage.js');
const { NoteFields, PendingSave, StorageAdapter } = window;

const src = readFileSync('js/bookshelf.js', 'utf-8');
const cut = (head) => { const at = src.indexOf(`    ${head} {`); return at < 0 ? '' : src.slice(at, src.indexOf('\n    }\n', at) + 6); };
const sync = { moved: false, marked: 0, pageMoved: () => sync.moved, markConflict: () => { sync.marked += 1; } };
const methods = new Function('NoteFields', 'StorageAdapter', 'SyncConfigManager', 'DEVICE_SETTING_KEYS',
    `return { ${['_applyMergedRemote(merged)', '_holdLateConflict(at)'].map(cut).filter(Boolean).join(',\n')} };`)(NoteFields, StorageAdapter, sync, ['coverSize']);
const makeApp = (notes, settings = {}) => ({
    userData: { notes: structuredClone(notes), settings: structuredClone(settings) }, _syncedSnap: {}, scheduled: 0,
    _ensureAllShelf() {}, _storageForDevice: (x) => x, _refreshOpenDetailMemo() {}, _scheduleSync() { this.scheduled += 1; }, ...methods,
});

const NOTES = 'private/notes.json';
const SETTINGS = 'private/settings.json';
const T1 = '2026-05-05T03:00:00.000Z';
const T2 = '2027-01-02T01:00:00.000Z';
const payload = (notes) => Object.fromEntries(Object.entries(notes).map(([a, n]) => [a, NoteFields.toStored(n)]).filter(([, n]) => n));
const send = (d, path, data) => d.storage.syncBatch([{ op: 'put', path, kind: 'json', data }], { withMerged: true });

beforeEach(() => {
    try { localStorage.clear(); } catch (_) { /* 無視 */ }
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    sync.moved = false; sync.marked = 0;
});

describe.each([['ハブ', makeHub], ['GitHub', makeGitHub], ['端末のフォルダ', makeFolder]])('#1218 %s', (_name, make) => {
    // first = 2台が読んだ中身・sent = A が送る中身・other = その前に B が書いた中身・later = 送っている途中に A で変える操作 (app を渡す)
    async function run(path, { first, sent, other }, app, later) {
        const R = make();
        await R.seed(path, JSON.stringify(first, null, 2));
        const A = R.device(); const B = R.device();
        for (const d of [A, B]) await d.storage.readJSON(path);
        await send(B, path, other);
        const sending = send(A, path, sent);
        later(app);
        app._applyMergedRemote((await sending).merged);
        return { saved: JSON.parse(R.text(path)) };
    }
    const base = { memo: '元', rating: 3, ratedAt: T1, readDate: '2026-05-01' };
    // 送る中身は、ほかの欄 (読書ノートの有無) だけを変える。相手は change、手元は later で同じ本を変える
    async function note(change, later) {
        const sent = { b1: { ...base, hasDetailMemo: true } };
        const app = makeApp(sent);
        const { saved } = await run(NOTES, { first: { notes: payload({ b1: base }) }, sent: { notes: payload(sent) }, other: { notes: payload({ b1: { ...base, ...change } }) } }, app, later);
        return { app, local: app.userData.notes.b1, saved: saved.notes.b1 };
    }

    it.each([
        ['ひとこと', 'memo', { memo: 'Bの直し', memoAt: T2 }, { memo: '打った字', memoAt: T1 }, '打った字', 'Bの直し'],
        ['★を別の数', 'rating', { rating: 1 }, { rating: 5 }, 5, 1],
        ['★を外す', 'rating', { rating: 1 }, { rating: 0, ratedAt: undefined }, 0, 1],
        ['読了日', 'readDate', { readDate: '2026-03-03' }, { readDate: '2026-04-04' }, '2026-04-04', '2026-03-03'],
        ['読了の印', 'readMark', { readMark: 'none' }, { readMark: 'unknown' }, 'unknown', 'none'],
    ])('%s: 手元の値が残り、食い違いの印が付いて、次の保存が箱を出す', async (_n, field, change, later, my, their) => {
        const r = await note(change, (app) => Object.assign(app.userData.notes.b1, later));
        expect(r.local[field]).toBe(my);
        expect(r.saved[field]).toBe(their);
        expect(r.local.hasDetailMemo).toBe(true);
        expect(r.app._syncConflictAt).toEqual({ path: NOTES, conflicts: [{ asin: 'b1', field }] });
        expect([sync.marked, r.app.scheduled]).toEqual([1, 1]);
        expect(JSON.parse(localStorage.getItem('virtualBookshelf_userData')).notes.b1[field]).toBe(my);
    });

    it('同じ値に変えた・相手だけが変えた・手元だけが変えた: 印は付かず、値は今までどおり', async () => {
        const same = await note({ memo: '同じ字', memoAt: T2 }, (app) => Object.assign(app.userData.notes.b1, { memo: '同じ字', memoAt: T1 }));
        expect(same.local).toMatchObject({ memo: '同じ字', memoAt: T2 });
        const theirs = await note({ memo: 'Bの直し' }, () => {});
        expect(theirs.local).toMatchObject({ memo: 'Bの直し', rating: 3 });
        const mine = await note({ rating: 1 }, (app) => { app.userData.notes.b1.memo = '打った字'; });
        expect(mine.local).toMatchObject({ memo: '打った字', rating: 1 });
        expect(sync.marked).toBe(0);
    });

    it('ぶつかった欄だけが手元の値で、相手のほかの欄の直しは入る', async () => {
        const r = await note({ memo: 'Bの直し', rating: 1 }, (app) => { app.userData.notes.b1.memo = '打った字'; });
        expect(r.local).toMatchObject({ memo: '打った字', rating: 1 });
        expect(r.app._syncConflictAt.conflicts).toEqual([{ asin: 'b1', field: 'memo' }]);
    });

    it('打った直後 (手元へ書く予約が在るだけ) の字も、手元へ書いてから比べる', async () => {
        const r = await note({ memo: 'Bの直し' }, (app) => PendingSave.schedule('book-note:b1::all', () => { app.userData.notes.b1.memo = '打った直後'; }, 60_000));
        expect(PendingSave.has('book-note:b1::all')).toBe(false);
        expect(r.local.memo).toBe('打った直後');
        expect(sync.marked).toBe(1);
    });

    it('別のタブで保存先が替わったページ: 新しい保存先に印を付けない', async () => {
        sync.moved = true;
        const r = await note({ memo: 'Bの直し' }, (app) => { app.userData.notes.b1.memo = '打った字'; });
        expect([sync.marked, r.app.scheduled, r.app._syncConflictAt]).toEqual([0, 0, undefined]);
    });

    async function settings({ first, sent, other, later }) {
        const app = makeApp({}, sent);
        const { saved } = await run(SETTINGS, { first, sent, other }, app, (a) => { a.userData.settings = structuredClone(later); });
        return { app, local: app.userData.settings, saved };
    }

    it('共通の設定の同じ項目: 手元の値が残り、印が付く', async () => {
        const r = await settings({
            first: { ogpSiteName: '元', _updatedAt: { ogpSiteName: 1 } },
            sent: { ogpSiteName: '元', affiliateId: 'a-22', _updatedAt: { ogpSiteName: 1, affiliateId: 5 } },
            other: { ogpSiteName: 'B', _updatedAt: { ogpSiteName: 4 } },
            later: { ogpSiteName: '手元', affiliateId: 'a-22', coverSize: 'l', _updatedAt: { ogpSiteName: 6, affiliateId: 5 } },
        });
        expect(r.local).toEqual({ ogpSiteName: '手元', affiliateId: 'a-22', coverSize: 'l', _updatedAt: { ogpSiteName: 6, affiliateId: 5 } });
        expect(r.saved).toMatchObject({ ogpSiteName: 'B', affiliateId: 'a-22' });
        expect(r.app._syncConflictAt).toEqual({ path: SETTINGS, conflicts: [{ key: 'ogpSiteName' }] });
        expect(sync.marked).toBe(1);
    });

    it('共通の設定の別の項目・別々のプラグインの設定: 両方が残り、更新時刻は新しい方・印は付かない', async () => {
        const r = await settings({
            first: { pluginConfig: { p: 1, q: 1 }, _updatedAt: {} },
            sent: { pluginConfig: { p: 1, q: 1 }, affiliateId: 'a-22', _updatedAt: { affiliateId: 5 } },
            other: { pluginConfig: { p: 2, q: 1 }, vault: 'B', _updatedAt: { pluginConfig: 4, vault: 4 } },
            later: { pluginConfig: { p: 1, q: 2 }, affiliateId: 'a-22', ogpSiteName: '手元', _updatedAt: { affiliateId: 5, pluginConfig: 6, ogpSiteName: 7 } },
        });
        expect(r.local).toEqual({ pluginConfig: { p: 2, q: 2 }, vault: 'B', affiliateId: 'a-22', ogpSiteName: '手元', _updatedAt: { affiliateId: 5, pluginConfig: 6, vault: 4, ogpSiteName: 7 } });
        expect(sync.marked).toBe(0);
    });
});
