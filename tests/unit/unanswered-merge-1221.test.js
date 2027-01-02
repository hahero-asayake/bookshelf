// イシュー#1221: 別の端末の直しと合わせた保存は、書く直前に「相手が変えた所」を端末の控え (virtualBookshelf_syncBase の writing.merged) に残す。
// 返事の前に読み直した時は、手元を採る前に、その控えで相手の直しを手元へ入れる。
// アプリの関数は js/bookshelf.js から切り出してそのまま流し、ハブ・GitHub・端末のフォルダの3つの保存先の模擬で見る。
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { makeHub, makeGitHub, makeFolder } from './helpers/two-device-stores.js';

await import('../../js/note-fields.js');
await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/storage.js');

const src = readFileSync('js/bookshelf.js', 'utf-8');
const cut = (head) => { const at = src.indexOf(`    ${head} {`); return at < 0 ? '' : src.slice(at, src.indexOf('\n    }\n', at) + 6); };
const sync = { moved: false, pageMoved: () => sync.moved };
const methods = new Function('SyncConfigManager', `return { ${['_readSyncBase()', '_writeSyncBase(exportDate, stamp)',
    '_noteSyncBaseWriting(exportDate, stamp, merged = null, entries = null)', '_theirPartOfMerge(merged)', '_resumeUnansweredMerge(state)'].map(cut).filter(Boolean).join(',\n')} };`)(sync);
const makeApp = () => ({ applied: [], _syncBaseTarget: () => 'hub|a', _applyMergedRemote(m) { this.applied.push(m); }, ...methods });

const NOTES = 'private/notes.json';
const SETTINGS = 'private/settings.json';
const KEY = 'virtualBookshelf_syncBase';
const base = () => JSON.parse(localStorage.getItem(KEY));
const notesOf = (notes) => JSON.stringify({ notes }, null, 2);
const MERGED = { [NOTES]: { local: notesOf({ b1: { memo: '元' }, b2: { rating: 3 } }), merged: notesOf({ b1: { memo: '相手' }, b2: { rating: 3 } }) } };
const PART = { [NOTES]: { local: '{"notes":{"b1":{"memo":"元"}}}', merged: '{"notes":{"b1":{"memo":"相手"}}}' } };

beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    sync.moved = false;
});

describe.each([['ハブ', makeHub, 'POST 200'], ['GitHub', makeGitHub, 'PATCH'], ['端末のフォルダ', makeFolder, 'PUT 200']])('#1221 書く直前に知らせる %s', (_name, make, WROTE) => {
    const put = (notes) => [{ op: 'put', path: NOTES, kind: 'json', data: { notes } }];
    async function two() {
        const R = make();
        await R.seed(NOTES, notesOf({ b1: { memo: '元' }, b2: { rating: 3 } }));
        const [A, B] = [R.device(), R.device()];
        for (const d of [A, B]) await d.storage.readJSON(NOTES);
        return { R, A, B };
    }
    const wrote = (R) => R.log.filter((l) => l === WROTE).length;

    it('相手の変更と合わせた時: 書く前に1回だけ、合わせた中身を渡す。終わったら口は外れる', async () => {
        const { R, A, B } = await two();
        await B.storage.syncBatch(put({ b1: { memo: '相手' }, b2: { rating: 3 } }));
        const before = wrote(R);
        const calls = [];
        const { merged } = await A.storage.syncBatch(put({ b1: { memo: '元' }, b2: { rating: 5 } }), { withMerged: true, onMerged: (m) => calls.push([wrote(R) - before, structuredClone(m)]) });
        expect(calls).toEqual([[0, merged]]);
        expect(JSON.parse(merged[NOTES].merged).notes).toEqual({ b1: { memo: '相手' }, b2: { rating: 5 } });
        expect(A.adapter.onBatchMerged).toBe(null);
    });

    it('合わせが無い時は知らせない。口を渡さない呼び手の動きは変わらない', async () => {
        const { A, B } = await two();
        const onMerged = vi.fn();
        await A.storage.syncBatch(put({ b1: { memo: '元' }, b2: { rating: 5 } }), { onMerged });
        expect(onMerged).not.toHaveBeenCalled();
        await B.storage.syncBatch(put({ b1: { memo: 'B' }, b2: { rating: 3 } })); // 口なしで合わせる
        expect(onMerged).not.toHaveBeenCalled();
    });

    it('食い違って止まった時: 知らせず、口は外れる', async () => {
        const { A, B } = await two();
        await B.storage.syncBatch(put({ b1: { memo: '相手' }, b2: { rating: 3 } }));
        const onMerged = vi.fn();
        await expect(A.storage.syncBatch(put({ b1: { memo: '手元' }, b2: { rating: 3 } }), { onMerged })).rejects.toThrow();
        expect(onMerged).not.toHaveBeenCalled();
        expect(A.adapter.onBatchMerged).toBe(null);
    });
});

it('ハブ: 送る前に合わせ、断られてもう一度合わせた時は、書き込みごとに知らせ、控えには初めの手元の中身と、2回分の相手の直しが残る', async () => {
    const R = makeHub();
    await R.seed(NOTES, notesOf({ b1: { memo: '元' }, b2: { rating: 3 }, b3: { rating: 1 } }));
    const A = R.device();
    await A.storage.readJSON(NOTES);
    A.adapter._etagCache.delete(NOTES); // 版の控えだけが無い＝送る前に保存先を読んで合わせる
    await R.seed(NOTES, notesOf({ b1: { memo: '相手1' }, b2: { rating: 3 }, b3: { rating: 1 } }));
    const app = makeApp();
    const parts = [];
    const onMerged = (m) => {
        app._noteSyncBaseWriting('d1', 's1', m);
        parts.push(base().writing.merged[NOTES]);
        if (parts.length === 1) return R.seed(NOTES, notesOf({ b1: { memo: '相手1' }, b2: { rating: 4 }, b3: { rating: 1 } })); // 読んでから書くまでの間に、相手がもう一度直す
        return undefined;
    };
    await A.storage.syncBatch([{ op: 'put', path: NOTES, kind: 'json', data: { notes: { b1: { memo: '元' }, b2: { rating: 3 }, b3: { rating: 5 } } } }], { onMerged });
    expect(parts.map((p) => [JSON.parse(p.local).notes, JSON.parse(p.merged).notes])).toEqual([
        [{ b1: { memo: '元' } }, { b1: { memo: '相手1' } }],
        [{ b1: { memo: '元' }, b2: { rating: 3 } }, { b1: { memo: '相手1' }, b2: { rating: 4 } }],
    ]);
    expect(JSON.parse(R.text(NOTES)).notes).toEqual({ b1: { memo: '相手1' }, b2: { rating: 4 }, b3: { rating: 5 } });
});

describe('#1221 端末の控え', () => {
    it('相手が変えた本と項目だけに縮める (足した・消した物も)。相手の直しが無ければ null', () => {
        const app = makeApp();
        const part = app._theirPartOfMerge({
            [NOTES]: { local: notesOf({ a: { rating: 1 }, b: { rating: 2 }, c: { rating: 3 } }), merged: notesOf({ a: { rating: 1 }, b: { rating: 5 }, d: { memo: '足した' } }) },
            [SETTINGS]: { local: '{"version":"2.0","x":1,"y":1}', merged: '{"version":"2.0","x":2,"z":3}' },
        });
        expect(Object.fromEntries(Object.entries(part).map(([p, m]) => [p, [JSON.parse(m.local), JSON.parse(m.merged)]]))).toEqual({
            [NOTES]: [{ notes: { b: { rating: 2 }, c: { rating: 3 } } }, { notes: { b: { rating: 5 }, d: { memo: '足した' } } }],
            [SETTINGS]: [{ x: 1, y: 1 }, { x: 2, z: 3 }],
        });
        expect(app._theirPartOfMerge({ [NOTES]: { local: notesOf({ a: 1 }), merged: notesOf({ a: 1 }) } })).toBe(null);
    });

    it('書きかけの印に足し、保存に成功したら消える。合わせが無ければ前と同じ形', () => {
        const app = makeApp();
        app._writeSyncBase('d0', 's0');
        app._noteSyncBaseWriting('d1', 's1');
        expect(base()).toEqual({ target: 'hub|a', exportDate: 'd0', stamp: 's0', writing: { exportDate: 'd1', stamp: 's1' } });
        app._noteSyncBaseWriting('d1', 's1', MERGED);
        expect(base()).toEqual({ target: 'hub|a', exportDate: 'd0', stamp: 's0', writing: { exportDate: 'd1', stamp: 's1', merged: PART } });
        app._writeSyncBase('d1', 's1');
        expect(base()).toEqual({ target: 'hub|a', exportDate: 'd1', stamp: 's1' });
    });

    it('端末の容量が一杯で控えられない: 書きかけの印ごと外す (次に開いた時に、どちらを使うかを聞く)', () => {
        const app = makeApp();
        app._writeSyncBase('d0', 's0');
        app._noteSyncBaseWriting('d1', 's1');
        const real = localStorage.setItem.bind(localStorage);
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation((k, v) => { if (v.includes('merged')) throw new DOMException('full', 'QuotaExceededError'); real(k, v); });
        app._noteSyncBaseWriting('d1', 's1', MERGED);
        expect(base()).toEqual({ target: 'hub|a', exportDate: 'd0', stamp: 's0' });
    });

    it('控えを作る所で例外が出ても保存は止まらず、書きかけの印ごと外す', () => {
        const app = makeApp();
        app._writeSyncBase('d0', 's0');
        app._noteSyncBaseWriting('d1', 's1');
        expect(() => app._noteSyncBaseWriting('d1', 's1', { [NOTES]: { local: '壊れた', merged: '{' } })).not.toThrow();
        expect(base()).toEqual({ target: 'hub|a', exportDate: 'd0', stamp: 's0' });
    });

    it('別のタブで保存先が替わったページ: 新しい保存先の印に書かない', () => {
        const app = makeApp();
        app._writeSyncBase('d0', 's0');
        sync.moved = true;
        app._noteSyncBaseWriting('d1', 's1', MERGED);
        expect(base()).toEqual({ target: 'hub|a', exportDate: 'd0', stamp: 's0' });
    });
});

describe('#1221 読み直した後の続き', () => {
    const state = { library: { exportDate: 'd1' }, syncStamp: 's1' };
    it('控えをそのまま渡して1回だけ当て、読んだ版を控える', () => {
        const app = makeApp();
        app._noteSyncBaseWriting('d1', 's1', MERGED);
        app._resumeUnansweredMerge(state);
        app._resumeUnansweredMerge(state);
        expect(app.applied).toEqual([PART]);
        expect(base()).toEqual({ target: 'hub|a', exportDate: 'd1', stamp: 's1' });
    });

    it('合わせの控えが無い・別の保存先の控え・このページが送っている途中: 何もしない', () => {
        const app = makeApp();
        app._noteSyncBaseWriting('d1', 's1');
        app._resumeUnansweredMerge(state);
        app._noteSyncBaseWriting('d1', 's1', MERGED);
        const before = localStorage.getItem(KEY);
        app._resumeUnansweredMerge.call({ ...app, _syncBaseTarget: () => 'hub|b' }, state);
        app._resumeUnansweredMerge.call({ ...app, _syncInProgress: true }, state);
        expect(app.applied).toEqual([]);
        expect(localStorage.getItem(KEY)).toBe(before);
    });
});
