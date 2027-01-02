// イシュー#1223: ハブの保存は変えたファイルしか送らないので、別の端末がほかのファイルを変えた事に気づかない。読み直した後もそれを黙って消さないよう、
// 手元が元にしている版を、端末の控え (virtualBookshelf_syncBase の files・writing.files) と adapter に覚える。
// アプリの関数は js/bookshelf.js から切り出してそのまま流し、保存先は模擬のハブで見る。画面を通した確かめは tests/e2e/unseen-change-reload-1223.spec.js。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { makeHub } from './helpers/two-device-stores.js';

await import('../../js/note-fields.js');
await import('../../js/storage-adapter.js');
await import('../../js/hub-adapter.js');
await import('../../js/github-adapter.js');
await import('../../js/local-fs-adapter.js');
await import('../../js/storage.js');

const { HubStorageAdapter } = globalThis;
const hash = (t) => window.StorageAdapter.textHash(t);
const src = readFileSync('js/bookshelf.js', 'utf-8');
const cut = (head) => { const at = src.indexOf(`    ${head} {`); if (at < 0) throw new Error(`切り出せない: ${head}`); return src.slice(at, src.indexOf('\n    }\n', at) + 6); };
const methods = new Function('SyncConfigManager', `return { ${['_readSyncBase()', '_writeSyncBase(exportDate, stamp)',
    '_noteSyncBaseWriting(exportDate, stamp, merged = null, entries = null)', '_theirPartOfMerge(merged)', '_sameSyncVersion(v, state)',
    '_markUnseenChanges(state)', '_acceptRemoteVersion()', '_hasUnseenChanges()', '_applyLoadedState(state, opts = {})'].map(cut).join(',\n')} };`)({ pageMoved: () => false });

const KEY = 'virtualBookshelf_syncBase';
const NOTES = 'private/notes.json';
const SHELF = 'private/bookshelves/s1.json';
const MAIN = 'private/main.json';
const STAMP = 'private/sync-stamp.json';
const text = (data) => JSON.stringify(data, null, 2);
const shelf = (...books) => ({ slug: 's1', name: '棚', books });
const notes = (n) => ({ notes: n });
const N0 = { b1: { memo: '元' }, b2: { rating: 3 } };
const control = () => JSON.parse(localStorage.getItem(KEY));

let R;
/** 端末を開く (apiBase が同じなら、同じ端末を開き直した形)。控えは前のまま */
async function openDevice(apiBase) {
    const d = apiBase ? (() => { const adapter = new HubStorageAdapter({ apiBase, getKey: () => 'hk_abc123' }); return { adapter, storage: new window.BookshelfStorage(adapter) }; })() : R.device();
    d.app = { _syncBaseTarget: () => 'hub|a', storage: d.storage, ...methods };
    d.read = async (paths = [SHELF, NOTES, MAIN]) => {
        d.adapter.keepBootTexts();
        d.adapter.forgetRemoteListing();
        for (const p of paths) await d.storage.readJSON(p);
        d.storage.syncStamp = (await d.storage.readJSON(STAMP))?.stamp || null;
        return { library: { exportDate: 'd0' }, syncStamp: d.storage.syncStamp };
    };
    // アプリのまとめ保存と同じ順番 (控え → 送る → 控え)。lost = 返事を受け取れなかった
    d.save = async (data, { lost = false, deletes = [] } = {}) => {
        const entries = [...Object.entries(data).map(([path, v]) => ({ op: 'put', path, kind: 'json', data: v })), ...deletes.map((path) => ({ op: 'delete', path }))];
        const stamp = d.storage.newSyncStamp();
        d.app._noteSyncBaseWriting('d0', stamp, null, entries);
        await d.storage.syncBatch(entries, { stamp, onMerged: (m) => d.app._noteSyncBaseWriting('d0', stamp, m, entries) });
        if (!lost) d.app._writeSyncBase('d0', d.storage.syncStamp);
    };
    d.unseen = () => [...d.adapter._staleBase.keys()].sort();
    return d;
}
/** 保存先を採って開いた端末 */
async function fresh() {
    const d = await openDevice();
    const state = await d.read();
    d.app._acceptRemoteVersion();
    d.app._writeSyncBase('d0', state.syncStamp);
    return d;
}
/** 同じ端末を開き直し、手元を採ると決まった所まで */
async function reopen(d, paths) {
    const next = await openDevice(d.adapter.apiBase);
    expect(next.app._markUnseenChanges(await next.read(paths))).toBe(true);
    return next;
}
const theirs = (path, data) => R.seed(path, text(data)); // 別の端末が書いた

beforeEach(async () => {
    localStorage.clear();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    R = makeHub();
    await R.seed(SHELF, text(shelf('b1')));
    await R.seed(NOTES, text(notes(N0)));
});
afterEach(() => vi.restoreAllMocks());

describe('#1223 端末の控えの指紋の表', () => {
    it('対象は除外・ひとこと・本棚の一覧・設定・main と、本棚のファイルだけ', () => {
        const yes = ['private/exclusions.json', NOTES, 'private/bookshelves.json', 'private/settings.json', 'private/main.json', 'private/bookshelves/all.json', SHELF];
        const no = ['private/library.json', STAMP, 'private/books/B1__題.md', 'plugins/x/data/notes.json', 'public/notes.json', 'private/bookshelves/x/y.json'];
        expect([...yes, ...no].filter((p) => HubStorageAdapter.isBaseFile(p))).toEqual(yes);
    });

    it('合わせの無い保存でも writing.files が残り、送った物は送った中身・送らなかった物は元の中身の指紋になる。返事を受けたら files になる', async () => {
        const d = await fresh();
        const before = { [SHELF]: hash(text(shelf('b1'))), [NOTES]: hash(text(notes(N0))) };
        expect(control().files).toEqual(before);
        const mine = notes({ ...N0, b2: { rating: 5 } });
        await d.save({ [SHELF]: shelf('b1'), [NOTES]: mine }, { lost: true });
        expect(control().files).toEqual(before);
        expect(control().writing.files).toEqual({ ...before, [NOTES]: hash(text(mine)) });
        expect(control().writing.merged).toBeUndefined();
        await d.save({ [SHELF]: shelf('b1'), [NOTES]: mine });
        expect(control()).toEqual({ target: 'hub|a', exportDate: 'd0', stamp: d.storage.syncStamp, files: { ...before, [NOTES]: hash(text(mine)) } });
    });

    it('相手の変更と合わせた保存では、合わせた後の中身の指紋に書き直す', async () => {
        const d = await fresh();
        await theirs(NOTES, notes({ ...N0, b1: { memo: '相手' } }));
        await d.save({ [SHELF]: shelf('b1'), [NOTES]: notes({ ...N0, b2: { rating: 5 } }) }, { lost: true });
        expect(JSON.parse(R.text(NOTES)).notes).toEqual({ b1: { memo: '相手' }, b2: { rating: 5 } });
        expect(control().writing.files[NOTES]).toBe(hash(R.text(NOTES)));
        expect((await reopen(d)).unseen()).toEqual([]);
    });
});

describe('#1223 手元を採る時に、見ていない変更へ印を付ける', () => {
    const mine = notes({ ...N0, b2: { rating: 5 } });
    for (const lost of [true, false]) {
        it(`${lost ? '返事の前' : '返事を受けた後'}に読み直す: 相手が変えた本棚だけに印が付き、次の保存で消えない`, async () => {
            const d = await fresh();
            await theirs(SHELF, shelf('b1', '相手の本'));
            await d.save({ [SHELF]: shelf('b1'), [NOTES]: mine }, { lost });
            const e = await reopen(d);
            expect(e.unseen()).toEqual([SHELF]);
            await e.save({ [SHELF]: shelf('b1'), [NOTES]: notes({ ...mine.notes, b3: { memo: '次' } }) });
            expect([JSON.parse(R.text(SHELF)).books, JSON.parse(R.text(NOTES)).notes.b3]).toEqual([['b1', '相手の本'], { memo: '次' }]);
            expect(e.app._hasUnseenChanges()).toBe(true); // 手元はまだ見ていない＝控えも前の版のまま
            expect(control().files[SHELF]).toBe(hash(text(shelf('b1'))));
        });
    }

    it('相手が変えていなければ、印は付かない', async () => {
        const d = await fresh();
        await d.save({ [SHELF]: shelf('b1'), [NOTES]: mine }, { lost: true });
        expect((await reopen(d)).unseen()).toEqual([]);
    });

    it('相手が新しく作ったファイルにも印が付き、同じ名前で作った手元の物で上書きしない', async () => {
        const NEW = 'private/bookshelves/new.json';
        const d = await fresh();
        await theirs(NEW, shelf('相手の本'));
        await d.save({ [SHELF]: shelf('b1'), [NOTES]: mine });
        const e = await reopen(d, [SHELF, NOTES, NEW]);
        expect(e.unseen()).toEqual([NEW]);
        await expect(e.save({ [NEW]: shelf('手元の本') })).rejects.toThrow('他の場所で更新');
        expect(JSON.parse(R.text(NEW)).books).toEqual(['相手の本']);
    });

    it('送った物の一部だけが届いていた時: 自分が書いた中身には印を付けない', async () => {
        const d = await fresh();
        const entries = [{ op: 'put', path: NOTES, kind: 'json', data: mine }];
        d.app._noteSyncBaseWriting('d0', '届かなかった印', null, entries);
        await theirs(NOTES, mine);
        await theirs(SHELF, shelf('b1', '相手の本'));
        expect((await reopen(d)).unseen()).toEqual([SHELF]);
    });

    it('同じ画面の読み直し: 読んでいる間に自分が書いた物には付けず、相手が変えた物にだけ付ける', async () => {
        const d = await fresh();
        await theirs(SHELF, shelf('b1', '相手の本'));
        const state = await d.read([SHELF]);
        await d.save({ [NOTES]: mine });
        expect(d.app._markUnseenChanges(state)).toBe(true);
        expect(d.unseen()).toEqual([SHELF]);
    });

    it('読み直しが途中で落ちた時: 読めていた分に印が付き、次の保存で消えない', async () => {
        const d = await fresh();
        await theirs(SHELF, shelf('b1', '相手の本'));
        await d.read([SHELF]); // ここまで読めて落ちた
        d.app._markUnseenChanges({});
        await d.save({ [SHELF]: shelf('b1'), [NOTES]: mine });
        expect(JSON.parse(R.text(SHELF)).books).toEqual(['b1', '相手の本']);
        expect(d.unseen()).toEqual([SHELF]);
    });

    it('控えに files が無い (この仕組みの前の版が書いた): 印は付かず、前と同じ。次からは控えに残る', async () => {
        const d = await fresh();
        await theirs(SHELF, shelf('b1', '相手の本'));
        localStorage.setItem(KEY, JSON.stringify({ target: 'hub|a', exportDate: 'd0', stamp: null }));
        const e = await reopen(d);
        expect(e.unseen()).toEqual([]);
        expect(Object.keys(e.adapter.knownFileMap()).sort()).toEqual([SHELF, NOTES].sort());
    });
});

describe('#1223 印の付いたファイルの保存', () => {
    /** 相手が change をし、手元は別のファイルを保存した後に開き直した端末 */
    async function unseen(path, data) {
        const d = await fresh();
        if (data === null) await R.remove(path); else await theirs(path, data);
        await d.save({ [MAIN]: { x: 1 } });
        const e = await reopen(d);
        expect(e.unseen()).toEqual([path]);
        return e;
    }

    it('ひとこと: 手元も別の本を変えていれば、項目ごとに合わさる。印は消える', async () => {
        const e = await unseen(NOTES, notes({ ...N0, b1: { memo: '相手' } }));
        await e.save({ [NOTES]: notes({ ...N0, b2: { rating: 5 } }) });
        expect(JSON.parse(R.text(NOTES)).notes).toEqual({ b1: { memo: '相手' }, b2: { rating: 5 } });
        expect(e.unseen()).toEqual([]);
    });

    it('ひとこと: 元の中身が端末に残っていない時は、合わせず止める (黙って消さない)', async () => {
        const d = await fresh();
        await theirs(NOTES, notes({ ...N0, b1: { memo: '相手' } }));
        await d.save({ [MAIN]: { x: 1 } });
        localStorage.removeItem(d.adapter._versionCache.ns);
        const e = await reopen(d);
        await expect(e.save({ [NOTES]: notes({ ...N0, b2: { rating: 5 } }) })).rejects.toThrow('他の場所で更新');
        await expect(e.save({ [NOTES]: notes(N0) })).resolves.toBeUndefined(); // 手元が変えていなければ、指紋だけで分かる
        expect(JSON.parse(R.text(NOTES)).notes.b1).toEqual({ memo: '相手' });
    });

    it('本棚: 手元も変えていれば、送らずに止める。相手の中身と、印は残る', async () => {
        const e = await unseen(SHELF, shelf('b1', '相手の本'));
        await expect(e.save({ [SHELF]: shelf('b1', '手元の本') })).rejects.toThrow('他の場所で更新');
        expect(JSON.parse(R.text(SHELF)).books).toEqual(['b1', '相手の本']);
        expect(e.unseen()).toEqual([SHELF]);
    });

    it('本棚: 手元で消した・相手が変えた時も止める', async () => {
        const e = await unseen(SHELF, shelf('b1', '相手の本'));
        await expect(e.save({}, { deletes: [SHELF] })).rejects.toThrow('他の場所で更新');
        expect(JSON.parse(R.text(SHELF)).books).toEqual(['b1', '相手の本']);
    });

    it('本棚: 相手が消した物は、手元が変えていなければ作り直さず、変えていれば止める', async () => {
        const e = await unseen(SHELF, null);
        await e.save({ [SHELF]: shelf('b1'), [NOTES]: notes({}) });
        expect(R.text(SHELF)).toBeUndefined();
        await expect(e.save({ [SHELF]: shelf('b1', '手元の本') })).rejects.toThrow('他の場所で更新');
        expect(R.text(SHELF)).toBeUndefined();
    });

    it('手元が相手と同じ中身になっていれば、送らずに印が消える', async () => {
        const e = await unseen(SHELF, shelf('b1', '同じ本'));
        await e.save({ [SHELF]: shelf('b1', '同じ本') });
        expect(e.unseen()).toEqual([]);
    });

    it('手元が変えていない本棚は、書き出した字の並び (キーの順・空白) が元と違うだけでは止めない', async () => {
        await R.seed(SHELF, '{"books":["b1"],"name":"棚","slug":"s1"}'); // 別の書き方で書いた元
        const e = await unseen(SHELF, shelf('b1', '相手の本'));
        await e.save({ [SHELF]: shelf('b1') });
        expect(JSON.parse(R.text(SHELF)).books).toEqual(['b1', '相手の本']);
    });

    it('「この端末の内容で保存先を上書き」・保存先を採った時: 印が消え、選んだとおりに書ける', async () => {
        const e = await unseen(SHELF, shelf('b1', '相手の本'));
        e.app._acceptRemoteVersion();
        expect(e.app._hasUnseenChanges()).toBe(false);
        await e.save({ [SHELF]: shelf('b1') });
        expect(JSON.parse(R.text(SHELF)).books).toEqual(['b1']);
    });
});

describe('#1223 控えや印を作る所で例外が出た時', () => {
    it('保存は止まらず、書きかけの印を残さない (次に開いた時に、どちらを使うかを聞く)', async () => {
        const d = await fresh();
        const before = control();
        vi.spyOn(d.adapter, 'knownFileMap').mockImplementation(() => { throw new Error('壊れた'); });
        await d.save({ [NOTES]: notes({ b1: { memo: '手元' } }) });
        expect(JSON.parse(R.text(NOTES)).notes).toEqual({ b1: { memo: '手元' } });
        expect(control()).toEqual(before); // 版の印が保存先と合わない＝'ask' になる
    });

    const applied = (rebase) => {
        const log = [];
        const note = (name, v) => () => { log.push(name); return v; };
        const app = { ...methods, _syncBaseTarget: () => 'hub|a', storage: { adapter: { rebaseKnown: () => { log.push('印'); rebase(); } } }, _usesAccountSettingsOnly: () => false, _loadedIsBlank: () => false,
            _decideLoadedState: () => 'local', _claimDevice: () => true, _resumeUnansweredMerge: note('合わせの続き'), _keepLocalOverLoaded: note('手元を採る', true), _holdForLoadConflict: note('どちらを使うかを聞く') };
        return { app, log, ret: app._applyLoadedState({ allBookshelf: {} }) };
    };
    it('読み込みは止まらず、手元を採らずに、どちらを使うかを聞く', () => {
        const { app, log, ret } = applied(() => { throw new Error('壊れた'); });
        expect([ret, log, app._lastLoadDecision]).toEqual([true, ['印', 'どちらを使うかを聞く'], 'ask']);
    });
    it('ふだんは、合わせの続きと手元を採る前に、印を付ける', () => {
        expect(applied(() => {}).log).toEqual(['印', '合わせの続き', '手元を採る']);
    });
});
