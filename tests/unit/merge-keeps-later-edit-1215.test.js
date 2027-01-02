// イシュー#1215: まとめ保存を送っている途中に手元で変えた欄 (［元に戻す］で戻した★・読了日、打ったひとこと) が、その保存で別の端末の
// 直しと合わさっても消えず、次のまとめ保存で保存先へ届く。アプリの _applyMergedRemote を js/bookshelf.js から切り出してそのまま流し、
// ハブ・GitHub・端末のフォルダの3つの保存先の模擬で、送る前 → 送っている途中の操作 → 合わせ → 次の保存までを見る。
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
const { NoteFields } = window;

const src = readFileSync('js/bookshelf.js', 'utf-8');
const at = src.indexOf('    _applyMergedRemote(merged) {');
const { _applyMergedRemote } = new Function('NoteFields', 'DEVICE_SETTING_KEYS', `return { ${src.slice(at, src.indexOf('\n    }\n', at) + 6)} };`)(NoteFields, []);
const makeApp = (notes) => ({
    userData: { notes: structuredClone(notes), settings: {} }, _ensureAllShelf() {}, _storageForDevice: (x) => x, _refreshOpenDetailMemo() {}, _applyMergedRemote,
    held: [], _holdLateConflict(a) { this.held.push(a); },
});

const NOTES = 'private/notes.json';
const T1 = '2026-05-05T03:00:00.000Z';
const T2 = '2027-01-02T01:00:00.000Z';
const payload = (notes) => Object.fromEntries(Object.entries(notes).map(([a, n]) => [a, NoteFields.toStored(n)]).filter(([, n]) => n));
const send = (d, notes) => d.storage.syncBatch([{ op: 'put', path: NOTES, kind: 'json', data: { notes: payload(notes) } }], { withMerged: true });

beforeEach(() => {
    try { localStorage.clear(); } catch (_) { /* 無視 */ }
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe.each([['ハブ', makeHub], ['GitHub', makeGitHub], ['端末のフォルダ', makeFolder]])('#1215 %s: 送っている途中の操作と合わせ', (_name, make) => {
    // first = 2台が読んだ中身・sent = A が送る中身・other = その前に B が書いた中身・later = 送っている途中に A で変えた後の中身
    async function run({ first, sent, other, later }) {
        const R = make();
        await R.seed(NOTES, JSON.stringify({ notes: payload(first) }, null, 2));
        const A = R.device(); const B = R.device();
        for (const d of [A, B]) await d.storage.readJSON(NOTES);
        await send(B, other);
        const app = makeApp(sent);
        const sending = send(A, app.userData.notes);
        app.userData.notes = structuredClone(later);
        app._applyMergedRemote((await sending).merged);
        const local = structuredClone(app.userData.notes);
        await send(A, app.userData.notes); // 次のまとめ保存
        return { held: app.held, local: payload(local), saved: JSON.parse(R.text(NOTES)).notes };
    }
    const both = async (c, want) => { const r = await run(c); expect(r.held).toEqual([]); expect(r.local).toEqual(want); expect(r.saved).toEqual(want); };

    it('★を外して送っている途中に戻す・相手はひとことを直した: 両方が残り、保存先へ届く', () => both({
        first: { b1: { memo: '元', rating: 5, ratedAt: T1 } },
        sent: { b1: { memo: '元', rating: 0 } },
        other: { b1: { memo: 'Bの直し', memoAt: T2, rating: 5, ratedAt: T1 } },
        later: { b1: { memo: '元', rating: 5, ratedAt: T1 } },
    }, { b1: { memo: 'Bの直し', memoAt: T2, rating: 5, ratedAt: T1 } }));

    it('読了日を消して送っている途中に戻す・相手はひとことを直した: 両方が残り、保存先へ届く', () => both({
        first: { b1: { memo: '元', rating: 4, readDate: '2026-05-01' } },
        sent: { b1: { memo: '元', rating: 4 } },
        other: { b1: { memo: 'Bの直し', rating: 4, readDate: '2026-05-01' } },
        later: { b1: { memo: '元', rating: 4, readDate: '2026-05-01' } },
    }, { b1: { memo: 'Bの直し', rating: 4, readDate: '2026-05-01' } }));

    it('送っている途中にひとことを打つ・相手は★を付けた: 両方が残り、保存先へ届く', () => both({
        first: { b1: { memo: '元' } },
        sent: { b1: { memo: '元', hasDetailMemo: true } },
        other: { b1: { memo: '元', rating: 3, ratedAt: T2 } },
        later: { b1: { memo: '打った字', memoAt: T2, hasDetailMemo: true } },
    }, { b1: { memo: '打った字', memoAt: T2, hasDetailMemo: true, rating: 3, ratedAt: T2 } }));

    it('送っている途中に★を外す・相手はひとことを直した: 外したまま (★が生き返らない)', () => both({
        first: { b1: { memo: '元', rating: 4, ratedAt: T1 } },
        sent: { b1: { memo: '元', rating: 4, ratedAt: T1, hasDetailMemo: true } },
        other: { b1: { memo: 'Bの直し', rating: 4, ratedAt: T1 } },
        later: { b1: { memo: '元', rating: 0, hasDetailMemo: true } },
    }, { b1: { memo: 'Bの直し', hasDetailMemo: true } }));

    it('相手が記録の行ごと消していた: 送った後に手元で変えた★とひとことは残り、触っていない欄は消える', () => both({
        first: { b1: { memo: '元', readDate: '2026-05-01' }, b2: { memo: '二冊目' } },
        sent: { b1: { memo: '元', readDate: '2026-05-01' }, b2: { memo: '二冊目を直した' } },
        other: { b2: { memo: '二冊目' } },
        later: { b1: { memo: '打った字', memoAt: T2, rating: 5, ratedAt: T1, readDate: '2026-05-01' }, b2: { memo: '二冊目を直した' } },
    }, { b1: { memo: '打った字', memoAt: T2, rating: 5, ratedAt: T1 }, b2: { memo: '二冊目を直した' } }));

    it('相手が記録の行ごと消していて、手元で何も変えていない: 行は消える', () => both({
        first: { b1: { memo: '元', rating: 3 }, b2: { memo: '二冊目' } },
        sent: { b1: { memo: '元', rating: 3 }, b2: { memo: '二冊目を直した' } },
        other: { b2: { memo: '二冊目' } },
        later: { b1: { memo: '元', rating: 3 }, b2: { memo: '二冊目を直した' } },
    }, { b2: { memo: '二冊目を直した' } }));

    // イシュー#1218 で替えた動き (前は相手の値が残り、手元の値が黙って消えた)。アプリは食い違いの印を付け、次の保存の前に選ぶ箱を出す
    it('送った後に手元で変えた欄と相手が変えた欄が同じ: 手元の値が残り、食い違いとして止める', async () => {
        const r = await run({
            first: { b1: { memo: '元', rating: 3 } },
            sent: { b1: { memo: '元', rating: 3, hasDetailMemo: true } },
            other: { b1: { memo: 'Bの直し', rating: 3 } },
            later: { b1: { memo: '打った字', memoAt: T2, rating: 3, hasDetailMemo: true } },
        });
        expect(r.local).toEqual({ b1: { memo: '打った字', memoAt: T2, rating: 3, hasDetailMemo: true } });
        expect(r.held).toEqual([{ path: NOTES, conflicts: [{ asin: 'b1', field: 'memo' }] }]);
    });
});
