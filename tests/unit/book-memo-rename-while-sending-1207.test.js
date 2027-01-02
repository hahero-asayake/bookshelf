// イシュー#1207: 読書ノートを送っている途中に本の題を変えると古い中身が見える・題の大文字・小文字だけを変えて元の字へ打ち直すとファイルが消える。
// 保存の層は本物・保存先は模擬の3つ (ハブ・GitHub・端末のフォルダ)。元の題 = A・送っている途中の題 = B。画面の操作は tests/e2e/book-memo-rename-while-sending-1207.spec.js
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { makeHub, makeGitHub, makeFolder } from './helpers/two-device-stores.js';

const KEY = 'virtualBookshelf_pendingShelfDeletes';
const ASIN = 'B1';
const path = (t) => `private/books/${ASIN}__${t}.md`;
const [A, B, C, D] = ['A', 'B', 'C', 'D'].map(path);
const OLD = '古い中身'; const MINE = '自分の新しい字'; const LATEST = '自分のいちばん新しい字'; const THEIRS = 'ほかの端末が書いた字';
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
    await import('../../js/ui/save-status.js');
    await import('../../js/storage-adapter.js');
    await import('../../js/hub-adapter.js');
    await import('../../js/github-adapter.js');
    await import('../../js/local-fs-adapter.js');
    await import('../../js/storage.js');
    await import('../../js/screens/book-detail.js');
});
beforeEach(() => { localStorage.clear(); document.body.innerHTML = ''; for (const m of ['warn', 'error']) vi.spyOn(console, m).mockImplementation(() => {}); });
afterEach(() => { delete globalThis.SyncConfigManager; vi.restoreAllMocks(); });

/** p への次の書き込みを止める。返る関数へ 'ok' = 届く・'fail' = 届かない・'lost' = 届いたが応答が失われる */
function holdWrite(s, p) {
    const real = s.adapter.writeText.bind(s.adapter); let end; let used = false;
    const gate = new Promise((r) => { end = r; });
    s.adapter.writeText = async (q, t) => {
        if (q !== p || used) return real(q, t);
        used = true;
        const how = await gate;
        if (how !== 'fail') await real(q, t);
        if (how !== 'ok') throw new TypeError('Failed to fetch');
    };
    return end;
}

// 途中で変えた題の順 (表1〜6)
const SHAPES = [['1 元へ戻す', ['A']], ['2 別の題', ['C']], ['3 別の題→元', ['C', 'A']], ['4 元→別の題', ['A', 'C']], ['5 別の題→送っている題', ['C', 'B']], ['5 元→送っている題', ['A', 'B']], ['6 別の題→さらに別', ['C', 'D']]];

describe.each(STORES)('#1207 %s: 送っている途中に題を変える', (store, make) => {
    let R; let s; let title;
    const reset = async () => { localStorage.clear(); R = make(); await R.seed(A, OLD); s = R.device().storage; title = 'A'; };
    beforeEach(reset);
    const rename = (to) => { s.queueBookMemoMove(path(title), path(to)); title = to; };
    const write = async (text, seen) => s.writeBookMemo(ASIN, title, text, { seen: seen === undefined ? await s.readBookMemo(ASIN, title) : seen });
    const take = () => s.takeBookMemoOps([path(title)], { caseInsensitiveDeletes: store === '端末のフォルダ' });
    const send = async (ops) => { if (ops.entries.length) await s.syncBatch(ops.entries, { message: 'x' }); s.clearBookMemoOps(ops.records); };
    const save = async () => send(await take());
    const files = () => Object.fromEntries([['A', A], ['B', B], ['C', C], ['D', D]].map(([k, p]) => [k, R.text(p)]).filter(([, v]) => v !== undefined));
    /** 今の題へ送っている途中に during を行い、how で終わる。返り値は書けたか */
    const inflight = async (text, how, during) => {
        const seen = await s.readBookMemo(ASIN, title);
        const end = holdWrite(s, path(title));
        const p = s.writeBookMemo(ASIN, title, text, { seen }).then(() => true, () => false);
        await Promise.resolve();
        await during();
        end(how);
        return p;
    };
    const settled = (want) => { expect(files()).toEqual(want); expect(records()).toEqual([]); };

    describe.each(SHAPES)('%s', (_n, seq) => {
        const go = () => seq.forEach(rename);
        it('届いた: 今の題に新しい字が見え、ほかの題のファイルは残らない', async () => {
            rename('B');
            expect(await inflight(MINE, 'ok', go)).toBe(true);
            expect(await s.readBookMemo(ASIN, title)).toBe(MINE);
            await save(); settled({ [title]: MINE });
            expect(await R.device().storage.readBookMemo(ASIN, title)).toBe(MINE);
        });
        it('届かなかった: 元の中身が見え、送り直すと今の題に入る', async () => {
            rename('B');
            expect(await inflight(MINE, 'fail', go)).toBe(false);
            expect(await s.readBookMemo(ASIN, title)).toBe(OLD);
            await write(MINE); await save(); settled({ [title]: MINE });
        });
        it('届かなかった: 送り直す前にまとめ保存が走っても、元の中身を失わない', async () => {
            rename('B'); await inflight(MINE, 'fail', go);
            await save(); settled({ [title]: OLD });
        });
        it('13 応答だけが失われた: 字は残り、送り直すと今の題に入る (途中の題に同じ字の写しが残る)', async () => {
            rename('B'); await inflight(MINE, 'lost', go);
            expect(files().B).toBe(MINE);
            if (title === 'B') return;
            await write(LATEST); await save();
            expect(files()[title]).toBe(LATEST); expect(files().B).toBe(MINE);
        });
        it('7 送っている途中にまとめ保存が走る: 届いた後の保存で同じ形になる', async () => {
            rename('B'); let ops;
            expect(await inflight(MINE, 'ok', async () => { go(); ops = await take(); })).toBe(true);
            await send(ops); await save(); settled({ [title]: MINE });
        });
        if (seq.at(-1) !== 'B') it('8 届く前に開き直し、届いた後にまた書いた: いちばん新しい字だけ', async () => {
            rename('B'); let seen;
            await inflight(MINE, 'ok', async () => { go(); seen = await s.readBookMemo(ASIN, title); });
            await write(LATEST, seen); await save(); settled({ [title]: LATEST });
        });
    });

    it('9 元へ戻した間に、ほかの端末が元の題に書いていた: 両方残る', async () => {
        rename('B'); await inflight(MINE, 'ok', async () => { rename('A'); await R.seed(A, THEIRS); });
        await save(); settled({ A: THEIRS, B: MINE });
    });
    it('10 元の題に古い写しが在る間に元の題へ送り、途中で別の題へ変えてまとめ保存: いちばん新しい字が残る', async () => {
        rename('B'); await write(MINE); rename('A');
        expect(await s.readBookMemo(ASIN, 'A')).toBe(MINE);
        let ops; await inflight(LATEST, 'ok', async () => { rename('C'); ops = await take(); });
        await send(ops); await save(); await save(); settled({ C: LATEST });
    });
    it('11 題を変えていない本へ送っている途中に題を変え、届く前に開き直してまた書いた: 今の題だけ', async () => {
        let seen; await inflight(MINE, 'ok', async () => { rename('B'); seen = await s.readBookMemo(ASIN, 'B'); });
        await write(LATEST, seen); await save(); settled({ B: LATEST });
    });
    it('11 の後、書く前に題をもう1回変えた: 元の題のファイルを自分の字と見分けて、今の題だけが残る', async () => {
        let seen; await inflight(MINE, 'ok', async () => { rename('B'); seen = await s.readBookMemo(ASIN, 'B'); });
        rename('C'); await write(LATEST, seen); await save(); settled({ C: LATEST });
    });
    it('同じファイルへの書き込みが2つ続けて待っている間に題を変えた: 記録は1回だけ替わる', async () => {
        rename('B'); let second;
        // 印の計算は、通信より先に終わる。ここでは通信をすぐ通すので、計算を待ってから通す (待たないと、2つの「届いた」の順が入れ替わる)
        const marks = []; const real = crypto.subtle.digest.bind(crypto.subtle);
        vi.spyOn(crypto.subtle, 'digest').mockImplementation((...args) => { const p = real(...args); marks.push(p); return p; });
        await inflight(MINE, 'ok', async () => { second = s.writeBookMemo(ASIN, 'B', LATEST, { seen: MINE }); rename('A'); await Promise.all(marks); });
        await second;
        expect(records()).toEqual([expect.objectContaining({ kind: 'memo-move', from: B, to: A })]);
        await save(); settled({ A: LATEST });
    });
    it.each(['A', 'C'])('12 途中で題を %s に変えて、その本を消した: どのファイルも残らない', async (to) => {
        rename('B'); await inflight(MINE, 'ok', () => { rename(to); s.queueBookMemoDelete(path(title)); });
        title = 'Z'; await save(); settled({});
    });
    it.each(['ok', 'fail'])('14 書いている途中に、ほかのタブで保存先が替わった (%s): 記録を書き換えない', async (how) => {
        let moved = false; globalThis.SyncConfigManager = { pageMoved: () => moved };
        rename('B'); let before;
        await inflight(MINE, how, () => { rename('C'); before = localStorage.getItem(KEY); moved = true; });
        expect(localStorage.getItem(KEY)).toBe(before);
        expect(records()).toEqual([{ kind: 'memo-move', from: A, to: C }]);
    });
    it('書けなかった時は、元を消す記録を作らない', async () => {
        rename('B'); await inflight(MINE, 'fail', () => rename('C'));
        expect(records()).toEqual([{ kind: 'memo-move', from: A, to: C }]);
    });

    // 送る側 (js/screens/book-detail.js)。#1173 の K5 (まとめ保存の予約は、読書ノートの印が変わる時だけ) の例外は、題が途中で変わった時だけ
    describe('届いた後のまとめ保存の予約', () => {
        let app; const book = { asin: ASIN, title: 'A', authors: '' };
        const draftKey = () => Object.keys(localStorage).filter((k) => k.startsWith('bookshelf_memo_draft_'));
        beforeEach(() => {
            book.title = 'A';
            app = Object.assign(Object.create(globalThis.VirtualBookshelf.prototype), {
                userData: { notes: { [ASIN]: { hasDetailMemo: true } } }, books: [book], storage: s, saves: 0, shown: [],
                saveUserData: async () => { app.saves++; if (app.saveFails) throw new Error('書けない'); },
                _bookMemoDest: () => 'hub|x|u1', _applyDetailMemoEverywhere() {}, _watchSyncRecovery() {}, _bookMemoStatus: (_st, kind) => app.shown.push(kind)
            });
        });
        const change = (to) => { rename(to); book.title = to; };
        /** 閉じた後の読書ノート (送る物が残っている) を、送り始める */
        const closed = () => {
            localStorage.setItem(`bookshelf_memo_draft_${ASIN}@hub|x|u1`, JSON.stringify({ asin: ASIN, title: 'A', dest: 'hub|x|u1', body: MINE, base: OLD, baseKind: 'delivered', wasNew: false, updatedAt: 1 }));
            return { asin: ASIN, title: 'A', dest: 'hub|x|u1', body: MINE, base: OLD, clean: OLD, seen: OLD, frontmatter: '', baseKind: 'delivered', stopped: false, failed: false, sending: null, again: false, timer: null };
        };
        const started = async (run) => { await vi.waitFor(() => expect(run.held).toBe(true)); };
        const flush = async (how, during) => {
            change('B'); const st = closed(); const run = { held: false };
            const end = holdWrite(s, B); const real = s.adapter.writeText;
            s.adapter.writeText = (q, t) => { if (q === B) run.held = true; return real(q, t); };
            const p = app._bookMemoFlush(st); await started(run); during(); end(how); return p;
        };
        it('題が変わらない送信では増えない', async () => {
            expect(await flush('ok', () => {})).toBe('sent'); expect(app.saves).toBe(0);
        });
        it.each(['A', 'C'])('途中で題を %s に変えた送信では1回だけ予約する', async (to) => {
            expect(await flush('ok', () => change(to))).toBe('sent'); expect(app.saves).toBe(1);
        });
        it('その予約が失敗しても、届いた読書ノートは「保存済み」で、書きかけは消えている', async () => {
            app.saveFails = true;
            expect(await flush('ok', () => change('C'))).toBe('sent');
            expect(app.saves).toBe(1); expect(app.shown.at(-1)).toBe('saved'); expect(app.shown).not.toContain('failed');
            expect(draftKey()).toEqual([]);
        });
        it.each([false, true])('端末の書きかけからの送り直しでも同じ (予約の失敗: %s)', async (fails) => {
            app.saveFails = fails; app._bookMemoDropFailToast = vi.fn();
            change('B'); closed(); const key = draftKey()[0]; const run = { held: false };
            const end = holdWrite(s, B); const real = s.adapter.writeText;
            s.adapter.writeText = (q, t) => { if (q === B) run.held = true; return real(q, t); };
            const p = app._bookMemoRecoverOne(key, JSON.parse(localStorage.getItem(key)), book);
            await started(run); change('C'); end('ok'); await p;
            expect(app.saves).toBe(1); expect(draftKey()).toEqual([]); expect(app._bookMemoDropFailToast).toHaveBeenCalled();
        });
    });
});

describe.each([['区別しない', true], ['区別する', false]])('#1207 大文字・小文字を%sフォルダ', (_n, caseInsensitive) => {
    const [Abc, ABC, Z] = ['Abc', 'ABC', 'Z'].map(path);
    let F; let s;
    beforeEach(async () => { F = makeFolder({ caseInsensitive }); await F.seed(Abc, OLD); s = F.device().storage; });
    const write = async (text, { marked = true } = {}) => { const seen = await s.readBookMemo(ASIN, 'ABC'); await s.writeBookMemo(ASIN, 'ABC', text, marked ? { seen } : {}); };
    const save = async (keep) => {
        const ops = await s.takeBookMemoOps([keep], { caseInsensitiveDeletes: true });
        await s.syncBatch(ops.entries, { message: 'x' }); s.clearBookMemoOps(ops.records);
        expect(records()).toEqual([]);
        return ops;
    };
    const texts = () => Object.values(F.all());

    it('イ 別の字を書いた後、元と同じ字へ打ち直した: 字が残り、古い写しは残らない', async () => {
        s.queueBookMemoMove(Abc, ABC); await write(MINE); await write(OLD); await save(ABC);
        expect(F.text(ABC)).toBe(OLD); expect(texts()).toEqual([OLD]);
    });
    it('ロ 別の字を書いた: 新しい字だけ残る', async () => {
        s.queueBookMemoMove(Abc, ABC); await write(MINE); await save(ABC);
        expect(F.text(ABC)).toBe(MINE); expect(texts()).toEqual([MINE]);
    });
    it('ハ 印の無い「消す」記録 (前の版が積んだ物): 字が残る', async () => {
        s.queueBookMemoMove(Abc, ABC); await write(MINE, { marked: false });
        expect(records()).toEqual([{ kind: 'memo-delete', path: Abc }]);
        await save(ABC); expect(F.text(ABC)).toBe(MINE); expect(texts()).toEqual([MINE]);
    });
    it('ニ 打ち直した後、別の題へ変えた: 字が残り、移す元を先に消さない', async () => {
        s.queueBookMemoMove(Abc, ABC); await write(MINE); await write(OLD); s.queueBookMemoMove(ABC, Z);
        const { entries } = await save(Z);
        expect(F.text(Z)).toBe(OLD); expect(texts()).toEqual([OLD]);
        if (caseInsensitive) expect(entries.map((e) => e.op)).toEqual(['put', 'delete']);
    });
    it('ホ 打ち直した後、題を戻した: 字が残る', async () => {
        s.queueBookMemoMove(Abc, ABC); await write(MINE); await write(OLD); s.queueBookMemoMove(ABC, Abc); await save(Abc);
        expect(F.text(Abc)).toBe(OLD);
    });
    it('ヘ 一覧が読めない: 消さない', async () => {
        s.queueBookMemoMove(Abc, ABC); await write(MINE); await write(OLD);
        s.adapter.listFiles = async () => { throw new Error('読めない'); };
        const { entries } = await save(ABC);
        expect(entries).toEqual([]); expect(F.text(ABC)).toBe(OLD);
    });
    it('消す記録のパスが移動の元と同じで、今の本のファイルとも大文字・小文字だけ違う: 比べる相手を取り違えて消さない', async () => {
        // 同じ小文字の名前が2つ在る (今の本 = Abc・移動の元 = ABC)。相手を1つしか覚えないと、自分自身と比べて消す側へ進む
        localStorage.setItem(KEY, JSON.stringify([{ kind: 'memo-delete', path: ABC }, { kind: 'memo-move', from: ABC, to: Z }]));
        const ops = await s.takeBookMemoOps([Abc, Z], { caseInsensitiveDeletes: true });
        expect(ops.records.some((r) => r.kind === 'memo-delete')).toBe(false);
    });
});
