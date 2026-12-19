// イシュー#990: 外したピン留めメモの判定 (純関数)。並びのどの行の鍵でもなく本文が空でない物だけ・主は出さない。
import { describe, it, expect } from 'vitest';
import { findRemovedPinnedMemos } from '../../plugins-sample/widget-pack/index.js';

describe('findRemovedPinnedMemos', () => {
    it('並びに無く本文の在るファイルだけ・主と並びの鍵と本文が空の物は出さない', () => {
        const r = findRemovedPinnedMemos({
            fileNames: ['pinned-memo.json', 'pinned-memo-m2.json', 'pinned-memo-m3.json', 'pinned-memo-m4.json', 'other.json', 'pinned-memo-BAD.json'],
            remote: { m2: { text: '二枚目', at: '2026-12-19T00:00:00.000Z' }, m3: { text: '  \n' }, m4: { text: '使っている' } },
            local: {},
            inUse: ['main', 'm4'],
        });
        expect(r).toEqual([{ memo: 'm2', text: '二枚目', at: '2026-12-19T00:00:00.000Z', file: 'pinned-memo-m2.json' }]);
    });
    it('端末にだけ本文が残る鍵も出す (ファイルは無い)・主の端末の本文は出さない', () => {
        const r = findRemovedPinnedMemos({ fileNames: [], remote: {}, local: { m5: '端末だけ', main: '主' }, inUse: [] });
        expect(r).toEqual([{ memo: 'm5', text: '端末だけ', at: null, file: null }]);
    });
    it('保存先の本文が空で端末に本文が在る時は端末の本文 (ファイルは消す対象にしない)', () => {
        const r = findRemovedPinnedMemos({ fileNames: ['pinned-memo-m6.json'], remote: { m6: { text: '' } }, local: { m6: '打った字' }, inUse: [] });
        expect(r).toEqual([{ memo: 'm6', text: '打った字', at: null, file: null }]);
    });
    it('書いた時刻の新しい順・時刻の無い物は後ろ', () => {
        const r = findRemovedPinnedMemos({
            fileNames: ['pinned-memo-a.json', 'pinned-memo-b.json'],
            remote: { a: { text: 'A', at: '2026-12-01T00:00:00.000Z' }, b: { text: 'B', at: '2026-12-10T00:00:00.000Z' } },
            local: { c: 'C' }, inUse: [],
        });
        expect(r.map((x) => x.memo)).toEqual(['b', 'a', 'c']);
    });
});
