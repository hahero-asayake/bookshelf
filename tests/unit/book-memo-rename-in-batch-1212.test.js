// イシュー#1212: 題の移動をまとめ保存で送っている途中に題をもう一度変えると、読書ノートが今の題で読めなくなり、字が途中の題のファイルに残っていた。
// 保存の層は本物・保存先は模擬の3つ (ハブ・GitHub・端末のフォルダ)。元の題 = A・送っている途中の題 = B。画面の操作は tests/e2e/book-memo-rename-in-batch-1212.spec.js
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { makeHub, makeGitHub, makeFolder } from './helpers/two-device-stores.js';

const KEY = 'virtualBookshelf_pendingShelfDeletes';
const ASIN = 'B1';
const path = (t) => `private/books/${ASIN}__${t}.md`;
const TEXT = '読書ノートの字'; const NEW = '後から書いた字'; const THEIRS = 'ほかの端末が書いた字';
const records = () => JSON.parse(localStorage.getItem(KEY) || '[]');
const STORES = [['ハブ', makeHub], ['GitHub', makeGitHub], ['端末のフォルダ', makeFolder]];

beforeAll(async () => {
    globalThis.VirtualBookshelf = class VirtualBookshelf {};
    globalThis.ART_REMOTE_FLUSH_DEBOUNCE_MS = 10000;
    globalThis.CONFLICT_DIALOG = { title: '両方が変わっています' };
    await import('../../js/note-fields.js');
    await import('../../js/ui/escape.js');
    await import('../../js/icons.js');
    await import('../../js/ui-feedback.js');
    await import('../../js/storage-adapter.js');
    await import('../../js/hub-adapter.js');
    await import('../../js/github-adapter.js');
    await import('../../js/local-fs-adapter.js');
    await import('../../js/storage.js');
    await import('../../js/screens/book-detail.js');
});
beforeEach(() => { localStorage.clear(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

// まとめ保存の途中で変えた題の順
const SHAPES = [['別の題', ['C']], ['元の題', ['A']], ['2回続けて', ['C', 'D']], ['別の題から送っている題へ', ['C', 'B']], ['元の題から別の題へ', ['A', 'C']]];

describe.each(STORES)('#1212 %s: まとめ保存の途中に題を変える', (store, make) => {
    let R; let s; let title;
    beforeEach(async () => { R = make(); await R.seed(path('A'), TEXT); s = R.device().storage; title = 'A'; });
    const local = store === '端末のフォルダ';
    const rename = (to) => { s.queueBookMemoMove(path(title), path(to)); title = to; };
    const take = (opts) => s.takeBookMemoOps([path(title)], { caseInsensitiveDeletes: local, ...opts });
    const read = () => s.readBookMemo(ASIN, title);
    const reload = () => { s = R.device().storage; };
    const files = () => Object.fromEntries(['A', 'B', 'C', 'D'].map((k) => [k, R.text(path(k))]).filter(([, v]) => v !== undefined));
    /** まとめ保存を送り、送っている途中に during を行う。how: 'ok'・'lost' = 届いたが応答が無い・'fail' = 届かない・'half' = 書いた後、元を消す前に切れた (フォルダだけ) */
    const send = async (ops, { how = 'ok', during } = {}) => {
        if (how !== 'ok') {
            const a = s.adapter; const at = how === 'half' ? '_deleteRaw' : 'commitBatch'; const real = a[at].bind(a);
            a[at] = async (...args) => { a[at] = real; if (how === 'lost') await real(...args); throw new TypeError('Failed to fetch'); };
        }
        const p = ops.entries.length ? s.syncBatch(ops.entries, { message: 'x' }) : Promise.resolve();
        if (during) during();
        if (how === 'ok') { await p; s.clearBookMemoOps(ops.records); } else await expect(p).rejects.toThrow('Failed to fetch');
    };
    /** 今の題で字が読め、次の保存の後は今の題のファイルだけに在り、記録が残らない */
    const settled = async (text = TEXT) => {
        expect(await read(), '次の保存の前に読む').toBe(text);
        await send(await take());
        expect(files()).toEqual({ [title]: text });
        expect(await read(), '次の保存の後に読む').toBe(text);
        await send(await take());
        expect(records()).toEqual([]);
        expect(files()).toEqual({ [title]: text });
    };

    for (const [shape, seq] of SHAPES) {
        it(`${shape}・届いた`, async () => {
            rename('B');
            await send(await take(), { during: () => seq.forEach(rename) });
            await settled();
        });
        for (const [how, what] of [['lost', '届いたが応答が無い'], ['fail', '届かなかった'], ...(local ? [['half', '半分だけ書けた']] : [])]) {
            for (const again of [false, true]) {
                it(`${shape}・${what}${again ? '・その後に読み直した' : ''}`, async () => {
                    rename('B');
                    await send(await take(), { how, during: () => seq.forEach(rename) });
                    if (again) reload();
                    await settled();
                });
                // 印が画面の中にしか無いと、読み直した後の題の変更で、届いた先を忘れる
                it(`${shape}・${what}・${again ? '読み直した後に' : '失敗が分かった後に'}題を変えた`, async () => {
                    rename('B');
                    await send(await take(), { how });
                    if (again) reload();
                    expect(await read(), '題を変える前に読む').toBe(TEXT);
                    seq.forEach(rename);
                    await settled();
                });
            }
        }
    }

    it('応答が無いまま読み直し、題は変えない: 今の題で読め、次の保存で記録が片付く', async () => {
        rename('B');
        await send(await take(), { how: 'lost' });
        reload();
        await settled();
    });
    it('2回のまとめ保存が続けて応答なし: 2つ前の移す先からも移る', async () => {
        rename('B'); await send(await take(), { how: 'lost', during: () => rename('C') });
        await send(await take(), { how: 'fail', during: () => rename('D') });
        await settled();
    });
    it('途中に題を変え、その本を消した: どの題のファイルも残らない', async () => {
        rename('B');
        await send(await take(), { during: () => { rename('C'); s.queueBookMemoDelete(path('C')); } });
        await send(await s.takeBookMemoOps([], { caseInsensitiveDeletes: local }));
        expect(files()).toEqual({});
        expect(records()).toEqual([]);
    });
    it('途中に元の題へ戻し、その本を消した', async () => {
        rename('B');
        await send(await take(), { during: () => { rename('A'); s.queueBookMemoDelete(path('A')); } });
        await send(await s.takeBookMemoOps([], { caseInsensitiveDeletes: local }));
        expect(files()).toEqual({});
    });
    for (const [shape, seq] of SHAPES) {
        it(`${shape}・読書ノートを書いた: 新しい字だけが今の題に在る`, async () => {
            rename('B');
            await send(await take(), { during: () => seq.forEach(rename) });
            await s.writeBookMemo(ASIN, title, NEW, { seen: await read() });
            await settled(NEW);
        });
        it(`${shape}・読書ノートを送っている途中にも変えた`, async () => {
            rename('B');
            const seen = await read();
            const ops = await take();
            let w;
            await send(ops, { during: () => { w = s.writeBookMemo(ASIN, 'B', NEW, { seen }); seq.forEach(rename); } });
            await w;
            await settled(NEW);
        });
    }
    it('アプリ内のエディタで開いている間は移さず、字の在るファイルも消さない', async () => {
        await R.seed(path('B'), TEXT); // B にも前の移動の古い写し (中身が同じ) が在る
        s.queueBookMemoDelete(path('B'));
        const mark = `sha256:${Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(TEXT))).toString('hex')}`;
        localStorage.setItem(KEY, JSON.stringify([{ kind: 'memo-delete', path: path('B'), stale: mark }]));
        rename('B');
        await send(await take(), { during: () => rename('C') });
        await send(await take({ openPath: path('C') }));
        expect(await read()).toBe(TEXT);
        await settled();
    });
    it('途中の題のファイルに、ほかの端末が別の字を書いていた: 消さずに残す', async () => {
        rename('B');
        await send(await take(), { how: 'fail', during: () => rename('C') });
        await R.seed(path('B'), THEIRS);
        reload();
        await send(await take());
        expect(files()).toEqual({ B: THEIRS, C: TEXT });
    });
    it('見るだけの読み (peek) と在るかの確かめは、移動の記録も、書き込みの照合の版も動かさない', async () => {
        rename('B');
        await send(await take(), { how: 'lost', during: () => rename('C') });
        reload();
        const known = () => ['_shaCache', '_etagCache', '_lastKnownContent'].map((k) => s.adapter[k] && [...s.adapter[k].entries()]);
        const before = [records(), known()];
        expect(await s.readBookMemo(ASIN, 'C', { peek: true })).toBe(TEXT);
        expect([records(), known()]).toEqual(before);
        expect(await s.bookMemoExists(ASIN, 'C')).toBe(true);
        expect(await s.findBookMemoPath(ASIN, 'C')).toBe(path('B'));
        expect(records()).toEqual(before[0]);
    });
});

describe('#1212 記録の形', () => {
    it('まとめ保存に載せていない移動は今までどおり畳む・取り消す (via を付けない)', async () => {
        const s = makeFolder().device().storage;
        s.queueBookMemoMove(path('A'), path('B')); s.queueBookMemoMove(path('B'), path('C'));
        expect(records()).toEqual([{ kind: 'memo-move', from: path('A'), to: path('C') }]);
        s.queueBookMemoMove(path('C'), path('A'));
        expect(records()).toEqual([]);
    });
    it('元の題へ戻した時は、前の版が読み飛ばす名前で端末に残す (from と to が同じ移動を前の版が読むと、今の題のファイルを消すことがある)', async () => {
        const R = makeFolder(); await R.seed(path('A'), TEXT); const s = R.device().storage;
        s.queueBookMemoMove(path('A'), path('B'));
        await s.takeBookMemoOps([path('B')]);
        expect(records()).toEqual([{ kind: 'memo-move', from: path('A'), to: path('B'), sent: true }]);
        s.queueBookMemoMove(path('B'), path('A'));
        expect(records()).toEqual([{ kind: 'memo-return', to: path('A'), via: [path('B')] }]);
        expect((await s.takeBookMemoOps([path('A')])).entries).toEqual([]); // 届いていなかった: 記録だけ片付く
        expect(records()).toEqual([]);
    });
    it('大文字・小文字を区別しないフォルダ: 途中の題が今の題と字の大きさだけ違う時、字の在るファイルを消さない', async () => {
        for (const how of ['ok', 'fail']) {
            localStorage.clear();
            const R = makeFolder({ caseInsensitive: true }); await R.seed(path('A'), TEXT);
            const s = R.device().storage;
            s.queueBookMemoMove(path('A'), path('abc'));
            const ops = await s.takeBookMemoOps([path('abc')], { caseInsensitiveDeletes: true });
            if (how === 'ok') await s.syncBatch(ops.entries, { message: 'x' });
            else await s.adapter.writeText(path('abc'), TEXT); // 書いた後、元を消す前に切れた
            s.queueBookMemoMove(path('abc'), path('ABC'));
            for (let i = 0; i < 2; i++) {
                const next = await s.takeBookMemoOps([path('ABC')], { caseInsensitiveDeletes: true });
                if (next.entries.length) await s.syncBatch(next.entries, { message: 'x' });
                s.clearBookMemoOps(next.records);
            }
            expect(R.text(path('ABC')), how).toBe(TEXT);
            expect(await s.readBookMemo(ASIN, 'ABC')).toBe(TEXT);
        }
    });
    it('読書ノートを送っている間に外した移動は、途中の題のファイルを消す分も載せない', () => {
        const proto = globalThis.VirtualBookshelf.prototype;
        const r = { kind: 'memo-move', from: path('A'), to: path('C'), via: [path('B')], sent: true };
        const app = { books: [{ asin: ASIN, title: 'C' }], _bookMemoSends: new Map([[1, ASIN]]), storage: { bookMemoPath: (a, t) => path(t), bookMemoFullPath: () => path('A') } };
        const entries = [{ op: 'put', path: path('C') }, { op: 'delete', path: path('A') }, { op: 'delete', path: path('B') }, { op: 'put', path: 'private/notes.json' }];
        expect(proto._bookMemoHoldMoves.call(app, { entries, records: [r] })).toEqual({ entries: [entries[3]], records: [] });
    });
});
