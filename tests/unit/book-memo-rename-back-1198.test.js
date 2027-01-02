// イシュー#1198: 本の題を A→B に変えて読書ノートを書き (B のファイルへ入る)、まとめ保存の前に題を A へ戻すと、A の古い中身が見えていた。
// 自分の移動で残った古い写しだけを上書き・削除し、ほかの端末が書いた字は上書きも削除もしない (見分けられない時は両方残す) 事を、
// 題の変え方と相手の有無の組ごとに、保存先のファイルの中身と、本から読める字で見る。
// ハブ・GitHub・端末のフォルダの3つの保存先で、本物の adapter と保存の層を通す。まとめ保存は、同じ起動の中で走る時と、
// 読み直した後 (移動待ちの記録は端末に残り、読んだ中身の控えは無い) に走る時の2通り。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { makeHub, makeGitHub, makeFolder } from './helpers/two-device-stores.js';

await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/storage.js');

const KEY = 'virtualBookshelf_pendingShelfDeletes';
const ASIN = 'B1';
const path = (title) => `private/books/${ASIN}__${title}.md`;
const [A, B, C, D] = ['A', 'B', 'C', 'D'].map(path);
const OLD = '古い中身';
const MINE = '自分の新しい字';
const LATEST = '自分のいちばん新しい字';
const THEIRS = 'ほかの端末が書いた字';
const records = () => JSON.parse(localStorage.getItem(KEY) || '[]');

const STORES = [['ハブ', makeHub], ['GitHub', makeGitHub], ['端末のフォルダ', makeFolder]];
const WHEN = [['同じ起動の中でまとめ保存', false], ['読み直した後にまとめ保存', true]];

beforeEach(() => { localStorage.clear(); for (const m of ['warn', 'error']) vi.spyOn(console, m).mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe.each(STORES)('#1198 %s', (store, make) => describe.each(WHEN)('%s', (_when, reload) => {
    let R; let s; let title;
    beforeEach(async () => { R = make(); await R.seed(A, OLD); s = R.device().storage; title = 'A'; });

    // 本の編集の保存 (js/bookshelf.js) が積む記録
    const rename = (to) => { s.queueBookMemoMove(path(title), path(to)); title = to; };
    // 読書ノートを書く側 (js/screens/book-detail.js) と同じく、読んでから書く。seen = 書く前に読んだファイルの全文
    const write = async (text, { withSeen = true } = {}) => {
        const seen = await s.readBookMemo(ASIN, title);
        await s.writeBookMemo(ASIN, title, text, withSeen ? { seen } : undefined);
    };
    // まとめ保存 (js/bookshelf.js の _syncToRemote) と同じ順。between = 記録を読んだ後・書く前に起きる事。whileReading = A を読んでいる間に起きる事。
    // 保存先の照合で止まったら 'conflict' (記録は残る)。ほかの失敗は投げる
    const save = async (between = async () => {}, whileReading = null) => {
        if (reload) s = R.device().storage;
        if (whileReading) {
            const read = s.adapter.readText.bind(s.adapter);
            s.adapter.readText = async (p, hooks) => {
                const text = await read(p, hooks);
                if (p === A && whileReading) { const run = whileReading; whileReading = null; await run(); }
                return text;
            };
        }
        const ops = await s.takeBookMemoOps([path(title)]);
        const deletes = ops.entries.filter((e) => e.op === 'delete').map((e) => e.path);
        expect(deletes, '同じファイルを消す指示を2つ載せない').toEqual([...new Set(deletes)]);
        await between();
        try {
            if (ops.entries.length) await s.syncBatch(ops.entries, { message: 'x' });
        } catch (e) {
            if (window.StorageAdapter.isRemoteConflict(e)) return 'conflict';
            throw e;
        }
        s.clearBookMemoOps(ops.records);
        return 'ok';
    };
    const files = () => Object.fromEntries([['A', A], ['B', B], ['C', C], ['D', D]].map(([k, p]) => [k, R.text(p)]).filter(([, v]) => v !== undefined));
    // まとめ保存が止まらずに終わり、ファイルが want だけになり、記録が残らない。もう一度保存しても、読み直しても同じ
    // GitHub は、開いている間はほかの端末の変更を読み直さない (前からの動き) ので、相手が書いた A を読む時 (rereadOnly) は読み直した後だけを見る
    const expectSaved = async (want, shown, { rereadOnly = false } = {}) => {
        expect(await save()).toBe('ok');
        expect(files()).toEqual(want);
        expect(records()).toEqual([]);
        if (!rereadOnly) expect(await s.readBookMemo(ASIN, title)).toBe(shown);
        expect(await save()).toBe('ok');
        expect(files()).toEqual(want);
        expect(await R.device().storage.readBookMemo(ASIN, title)).toBe(shown);
    };

    it('1: A→B・書く・B→A → 本から新しい字が読め、B は残らない', async () => {
        rename('B'); await write(MINE); rename('A');
        await expectSaved({ A: MINE }, MINE);
    });
    it('2: A→B・空を書く・B→A → 空のまま。古い中身が戻らない', async () => {
        rename('B'); await write(''); rename('A');
        await expectSaved({ A: '' }, '');
    });
    it('3: A→B・書かない・B→A → 元のまま', async () => {
        rename('B'); rename('A');
        await expectSaved({ A: OLD }, OLD);
    });
    it('4: A→B・書く・B→C・C→A → 本から新しい字が読め、ほかは残らない', async () => {
        rename('B'); await write(MINE); rename('C'); rename('A');
        await expectSaved({ A: MINE }, MINE);
    });
    it('5: A→B・書く・B→C・また書く・C→A → 本からいちばん新しい字が読め、ほかは残らない', async () => {
        rename('B'); await write(MINE); rename('C'); await write(LATEST); rename('A');
        await expectSaved({ A: LATEST }, LATEST);
    });
    it('6: A→B・書く・B→A・A→B → B に新しい字が在り、A の古い写しは残らない', async () => {
        rename('B'); await write(MINE); rename('A'); rename('B');
        await expectSaved({ B: MINE }, MINE);
    });
    it('7: 1 の間に、ほかの端末が A に書いていた → どちらの字も残る', async () => {
        rename('B'); await write(MINE); await R.seed(A, THEIRS); rename('A');
        await expectSaved({ A: THEIRS, B: MINE }, THEIRS, { rereadOnly: true });
    });
    it('8: 1 で、書く前に読んだ中身が渡らなかった (見分けられない) → 両方残る', async () => {
        rename('B'); await write(MINE, { withSeen: false }); rename('A');
        await expectSaved({ A: OLD, B: MINE }, OLD);
    });
    it('9: 1 で、移す先を読んだ後・書く前に、ほかの端末が A に書いた → どちらの字も残る。もう一度保存しても同じ', async () => {
        rename('B'); await write(MINE); rename('A');
        await save(() => R.seed(A, THEIRS));
        expect(files()).toEqual({ A: THEIRS, B: MINE });
        await save(); await save();
        expect(files()).toEqual({ A: THEIRS, B: MINE });
    });
    it('ア: A→B・書く・B→A・A→D で、ほかの端末が A に書いていた → A の相手の字と D の自分の字が残る', async () => {
        rename('B'); await write(MINE); await R.seed(A, THEIRS); rename('A'); rename('D');
        await expectSaved({ A: THEIRS, D: MINE }, MINE);
    });
    it('イ: アで、ほかの端末が書いていない → D だけが残る', async () => {
        rename('B'); await write(MINE); rename('A'); rename('D');
        await expectSaved({ D: MINE }, MINE);
    });
    it('ウ: A→B・書く・題を戻さない で、ほかの端末が A に書いていた → どちらの字も残る', async () => {
        rename('B'); await write(MINE); await R.seed(A, THEIRS);
        await expectSaved({ A: THEIRS, B: MINE }, MINE);
    });
    // GitHub は外す: まとめ保存の照合 (GitHubAdapter._assertBatchNotStale) は書く指示だけを見て消す指示は見ないので、この短い間の字は守れない (残る事・#1198)
    if (store !== 'GitHub') it('ウ-2: 題を戻さない時に、A を読んだ後・消す前に、ほかの端末が A に書いた → どちらの字も残る', async () => {
        rename('B'); await write(MINE);
        await save(() => R.seed(A, THEIRS));
        expect(files()).toEqual({ A: THEIRS, B: MINE });
    });
    it('エ: ウで、ほかの端末が書いていない → B だけが残る', async () => {
        rename('B'); await write(MINE);
        await expectSaved({ B: MINE }, MINE);
    });
    it('カ: ウで、A がもう無い → B だけが残り、記録も残らない', async () => {
        rename('B'); await write(MINE); await R.remove(A);
        await expectSaved({ B: MINE }, MINE);
    });
    it('キ: 消すかを決めるために A を読んでいる間に、題を A へ戻して書いた → 書いた字が消えない', async () => {
        rename('B'); await write(MINE);
        await save(undefined, async () => { rename('A'); await write(LATEST); });
        expect(files().A).toBe(LATEST);
        await expectSaved({ A: LATEST }, LATEST);
    });
    it('ク: エで、同じ番号・同じ題の別の本も消していた (A を消す記録が印の有無で2つ) → B だけが残る', async () => {
        rename('B'); await write(MINE); s.queueBookMemoDelete(A);
        await expectSaved({ B: MINE }, MINE);
    });
}));

// takeBookMemoOps は、印の付いた記録が在る時だけ GitHub の一覧の控えを捨ててから読む (前の一覧のままだと、相手が後から書いた字を見落とす)。
// 捨てても、ほかのファイルの照合が弱くならない事と、取り直せない時も相手の字を消さない・上書きしない事を見る
describe.each([['題を戻さない (A を消す記録)', 'B'], ['題を戻した (A へ移す記録)', 'A']])('#1198 GitHub の一覧の控えを捨てた後・%s', (_n, last) => {
    let R; let s;
    const start = async () => {
        R = makeGitHub(); await R.seed(A, OLD);
        for (const f of ['private/library.json', 'private/bookshelves/all.json']) await R.seed(f, '{"v":"前"}');
        s = R.device().storage;
        for (const f of ['private/library.json', 'private/bookshelves/all.json']) await s.adapter.readJSON(f); // 起動の読み込み
        s.queueBookMemoMove(A, B);
        await s.writeBookMemo(ASIN, 'B', MINE, { seen: await s.readBookMemo(ASIN, 'B') });
        if (last === 'A') s.queueBookMemoMove(B, A);
        expect(records()).toEqual([last === 'A' ? { kind: 'memo-move', from: B, to: A, staleTo: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) }
            : { kind: 'memo-delete', path: A, stale: expect.stringMatching(/^sha256:[0-9a-f]{64}$/) }]);
    };

    it.each(['private/library.json', 'private/bookshelves/all.json'])('ほかの端末が %s を書き換えていたら、まとめ保存は食い違いで止まり、何も書かない', async (file) => {
        await start();
        await R.seed(file, '{"v":"相手"}');
        const before = records();
        const ops = await s.takeBookMemoOps([path(last)]);
        expect(ops.entries.length).toBeGreaterThan(0);
        const err = await s.syncBatch([{ op: 'put', path: file, data: { v: '自分' } }, ...ops.entries], { message: 'x' }).then(() => null, (e) => e);
        expect(window.StorageAdapter.isRemoteConflict(err)).toBe(true);
        expect([R.text(file), R.text(A), R.text(B)]).toEqual(['{"v":"相手"}', OLD, MINE]);
        expect(records(), '記録は残る (移動には、載せた印が付く・#1212)').toEqual(before.map((r) => (r.kind === 'memo-move' ? { ...r, sent: true } : r)));
    });
    it('一覧の取り直しに失敗しても (ref の GET が失敗)、ほかの端末が A に書いた字を消さない・上書きしない', async () => {
        await start();
        await R.seed(A, THEIRS);
        const real = globalThis.fetch; let failed = 0;
        globalThis.fetch = async (url, init = {}) => {
            if (String(url).includes('/git/refs/') && (init.method || 'GET') === 'GET') { failed++; throw new TypeError('Failed to fetch'); }
            return real(url, init);
        };
        const ops = await s.takeBookMemoOps([path(last)]);
        globalThis.fetch = real;
        expect(failed).toBeGreaterThan(0);
        if (ops.entries.length) await s.syncBatch(ops.entries, { message: 'x' });
        s.clearBookMemoOps(ops.records);
        expect([R.text(A), R.text(B)]).toEqual([THEIRS, MINE]);
        expect(records()).toEqual([]);
    });
});

// 在ると出たのに読めない形は本物の adapter では作りにくいので、この1本だけ素の模擬を渡す (#1176 の単体と同じ)
describe('#1198 元のファイルが在るのに読めない時', () => {
    it('オ: A→B・書く の後、A が読めなければ消さず、記録は外す', async () => {
        let readable = true;
        const s = new window.BookshelfStorage({
            readText: async (p) => (p === A && readable ? OLD : null),
            fileExists: async () => true,
            writeText: async () => {}
        });
        s.queueBookMemoMove(A, B);
        await s.writeBookMemo(ASIN, 'B', MINE, { seen: await s.readBookMemo(ASIN, 'B') });
        readable = false;
        const ops = await s.takeBookMemoOps([B]);
        expect(ops.entries).toEqual([]);
        expect(records()).toEqual([]);
    });
});
