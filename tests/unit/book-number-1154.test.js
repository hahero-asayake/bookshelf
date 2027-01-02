// 本の番号を受ける口 (イシュー#1154)。13桁の番号が頭の10桁に切れて、別の本として登録されていた。
// - normalizeBookNumber の表: 通る番号は10桁に直り、直せない番号は理由つきで断る
// - 手で足す画面 (addBookManually) と本の詳細の編集 (_changeBookNumbers) が、その口を通る
// - 同じ2つの口は、「除外した本」に在る番号を蔵書へ入れない (イシュー#1175)
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

await import('../../js/book-manager.js');
await import('../../js/ui/escape.js');
const BookManager = window.BookManager;
const read = (f) => fs.readFileSync(path.resolve(process.cwd(), f), 'utf8');

const MESSAGE = {
    empty: 'ASIN が空です。',
    length: '10桁か、978 で始まる13桁の番号を入力してください。',
    isbn979: '979 で始まる番号は登録できません。10桁の番号を入力してください。',
    checksum: '番号が正しくありません。13桁の数字を確かめてください。',
};

describe('normalizeBookNumber', () => {
    const bm = new BookManager();

    it.each([
        ['10桁の ASIN', 'B0ABCD1234', 'B0ABCD1234'],
        ['10桁の ISBN', '4101010137', '4101010137'],
        ['10桁は検査の数字を見ない', '4101010130', '4101010130'],
        ['10桁・末尾X', '410101003X', '410101003X'],
        ['小文字の ASIN', 'b0abcd1234', 'B0ABCD1234'],
        ['小文字の x', '410101003x', '410101003X'],
        ['前後の空白', '  B0ABCD1234\n', 'B0ABCD1234'],
        ['10桁・「-」入り', '4-10-101013-7', '4101010137'],
        ['978 の13桁', '9784101010137', '4101010137'],
        ['978 の13桁・末尾が X になる', '9784101010038', '410101003X'],
        ['978 の13桁・末尾が X になる (英語の本)', '9780804429573', '080442957X'],
        ['978 の13桁・末尾が 0 になる', '9784101010052', '4101010056'],
        ['978 の13桁・「-」入り', '978-4-10-101013-7', '4101010137'],
        ['978 の13桁・空白入り', '978 4 10 101013 7', '4101010137'],
        ['978 の13桁・ダッシュと長音入り', '978–4—10−101013ー7', '4101010137'],
        ['全角の13桁', '９７８４１０１０１０１３７', '4101010137'],
        ['全角の10桁と全角の空白', '　Ｂ０ａｂｃｄ１２３４　', 'B0ABCD1234'],
    ])('%s → 通る', (_name, raw, asin) => {
        expect(bm.normalizeBookNumber(raw)).toEqual({ ok: true, asin });
    });

    it.each([
        ['空', '', 'empty'],
        ['空白と「-」だけ', ' - ', 'empty'],
        ['null', null, 'empty'],
        ['9桁', '410101013', 'length'],
        ['11桁', '41010101371', 'length'],
        ['12桁', '978410101013', 'length'],
        ['14桁', '97841010101370', 'length'],
        ['13文字の英数字', 'B0ABCD1234567', 'length'],
        ['本の2段目のバーコード (192 で始まる13桁)', '1920193004601', 'length'],
        ['日本語', 'あいうえおかきくけこ', 'length'],
        ['979 の13桁', '9791032700006', 'isbn979'],
        ['検査の数字が合わない13桁', '9784101010130', 'checksum'],
        ['途中の1桁を打ち間違えた13桁', '9784101011137', 'checksum'],
        ['検査の数字が合わない 979 の13桁', '9791032700007', 'checksum'],
    ])('%s → 断る', (_name, raw, reason) => {
        expect(bm.normalizeBookNumber(raw)).toEqual({ ok: false, reason, error: MESSAGE[reason] });
    });

    it('13桁のどの1桁を打ち間違えても、別の本として通らない', () => {
        const right = '9784101010137';
        for (let i = 0; i < 13; i++) {
            for (let d = 0; d < 10; d++) {
                if (String(d) === right[i]) continue;
                const typo = right.slice(0, i) + d + right.slice(i + 1);
                expect(bm.normalizeBookNumber(typo).ok, typo).toBe(false);
            }
        }
    });
});

describe('番号を打つ欄は、切らずに受ける', () => {
    it('番号の3つの欄に maxlength と pattern が無い', () => {
        const fields = [
            read('index.html').match(/<input[^>]*id="manual-asin"[^>]*>/)[0],
            read('js/screens/book-detail.js').match(/<input type="\$\{f\.type\}"[^\n]*/)[0], // 本の情報の欄はこの1か所で描く (ASIN の2つの欄も・イシュー#1212)
        ];
        for (const f of fields) expect(f).not.toMatch(/maxlength|pattern=/);
    });
});

/** クラスの中のメソッド1つ分のソース (4字下げの名前から、4字下げの「}」まで) */
function methodSource(src, name) {
    const m = src.match(new RegExp(`\\n {4}(?:async )?${name}\\([\\s\\S]*?\\n {4}\\}\\n`));
    if (!m) throw new Error(`${name} が見つからない`);
    return m[0];
}

describe('画面の口', () => {
    let App;
    let toasts;
    let pageMoved = false; // 別のタブで保存先が替わったページか (イシュー#1166)
    beforeAll(() => {
        const src = read('js/bookshelf.js');
        const body = ['_takeManualBookNumber', '_setAddBookReason', '_focusAddBookReason', '_clearAddBookReasons', 'showASINStatus', 'addBookManually', 'saveBookChanges', '_readBookNumbers', '_changeBookNumbers', '_applyBookNumbers',
            '_excludedBookByNumber', '_showAddBookExcluded', '_clearAddBookExcluded'].map((n) => methodSource(src, n)).join('\n')
            + ['_bookInfoFields', '_bookNumberFields', '_commitBookInfo', '_bookInfoDateValue', '_moveBookEditsTo'].map((n) => methodSource(read('js/screens/book-detail.js'), n)).join('\n');
        App = new Function('toast', 'SyncConfigManager', `return class { ${body} }`)((m) => toasts.push(m), { pageMoved: () => pageMoved });
    });

    const OWNED = { asin: '4101010137', title: '持っている本', authors: '著者', acquiredTime: 1, source: 'manual_add' };
    const $ = (sel) => document.querySelector(sel);

    function makeApp(books) {
        const bm = new BookManager();
        bm.library = { books: books.map((b) => ({ ...b })), metadata: {} };
        bm.saveLibrary = async () => {};
        const noop = () => {};
        return Object.assign(new App(), {
            bookManager: bm,
            books: bm.library.books,
            userData: {},
            storage: { queueBookMemoMove: noop, bookMemoPath: (a, t) => `${a}__${t}` },
            migrateUserData: vi.fn(),
            saveUserData: noop, applyFilters: noop, updateStats: noop, closeModal: noop, showBookDetail: noop,
            _readyForNextBook: vi.fn(), _onLibraryChanged: noop, _showBookInfo: noop, _renderBookInfoState: noop,
            _renderDetailNoteState: noop, _bookMemoSettled: async () => {}, _bookMemoUnsent: () => null, _bookMemoDest: () => 'local',
        });
    }
    beforeEach(() => { toasts = []; });
    const EXCLUDED = { asin: '4101010137', title: '除外した<b>本</b>', authors: '元の著者' };
    const withExcluded = (app, storage = { libraryBooks: [EXCLUDED] }) =>
        Object.assign(app, { userData: { _storage: { exclusions: [EXCLUDED.asin], ...storage } } });

    describe('手で足す', () => {
        async function add(app, number) {
            document.body.innerHTML = '<div id="add-book-modal"><input id="manual-asin" data-reason-box="asin-status"><div id="asin-status" style="display:none"></div>'
                + '<input id="manual-title" data-reason-box="manual-title-reason" value="新しい本"><p id="manual-title-reason" style="display:none"></p>'
                + '<input id="manual-authors" value=""><button id="add-manually">追加する</button>'
                + '<div id="add-book-results" style="display:none"></div></div>';
            $('#manual-asin').value = number;
            await app.addBookManually();
            return app.bookManager.library.books.map((b) => b.asin);
        }

        it('978 の13桁は、直した10桁で登録され、欄も10桁になる', async () => {
            expect(await add(makeApp([]), '978-4-10-101003-8')).toEqual(['410101003X']);
            expect($('#manual-asin').value).toBe('410101003X');
        });
        it('978 の13桁の本が10桁で既に在る時は、2冊にならない', async () => {
            expect(await add(makeApp([OWNED]), '9784101010137')).toEqual(['4101010137']);
            expect($('#asin-status').textContent).toBe('この本はすでに蔵書にあります。');
            expect($('#asin-status').style.display).toBe('block');
            expect(toasts).toEqual([]);
        });
        it.each([['', 'empty'], ['410101013', 'length'], ['9791032700006', 'isbn979'], ['9784101010130', 'checksum']])(
            '「%s」は登録せず、理由を欄の下に出す', async (number, reason) => {
                expect(await add(makeApp([]), number)).toEqual([]);
                expect($('#asin-status').textContent).toBe(MESSAGE[reason]);
                expect($('#asin-status').style.display).toBe('block');
                expect($('#manual-asin').value).toBe(number);
                expect(document.activeElement).toBe($('#manual-asin'));
                expect(toasts).toEqual([]);
            });
        it.each([
            ['書誌が在る', { libraryBooks: [EXCLUDED] }, ['除外した<b>本</b>', '元の著者']],
            ['書誌が控えの側に在る', { excludedBooks: [EXCLUDED] }, ['除外した<b>本</b>', '元の著者']],
            ['書誌が無い', {}, []],
        ])('除外した番号は登録せず、断りの箱を出す（%s）', async (_name, storage, lines) => {
            const app = withExcluded(makeApp([]), storage);
            const before = JSON.stringify(app.userData);
            expect(await add(app, '9784101010137')).toEqual([]);
            expect(JSON.stringify(app.userData)).toBe(before);
            expect($('#add-book-results').style.display).toBe('block');
            expect([...document.querySelectorAll('.add-excluded[role="alert"] p')].map((p) => p.textContent))
                .toEqual(['この本は「除外した本」にあります。', ...lines]);
            expect($('#add-excluded-restore').textContent).toBe('元に戻す');
            expect(toasts).toEqual([]);
        });
        it.each([
            ['足す先なし', null, '「新しい本」を追加しました。'],
            ['自分の本棚', { shelfKey: 'novel' }, '「新しい本」を「小説」と親の本棚（文芸）に追加しました。'],
            ['開いている間に消えた本棚', { shelfKey: 'gone' }, '「新しい本」を追加しました。'],
            ['自動の本棚', { smartKey: '~favorites' }, '「新しい本」を追加しました。「お気に入り」には条件に合う本だけが入ります。'],
            ['開いている間に消えた自動の本棚', { smartKey: '~gone' }, '「新しい本」を追加しました。'],
        ])('足した後の知らせは足す先のとおりに出る（%s）', async (_name, dest, text) => {
            const app = Object.assign(makeApp([]), {
                _addBookDest: dest,
                bookshelfManager: { getById: (id) => (id === 'novel' ? { id } : null) },
                _addToShelfWithParents: () => '「小説」と親の本棚（文芸）',
                _smartShelfOf: (key) => (key === '~favorites' ? { label: 'お気に入り' } : null),
            });
            await add(app, 'B0ABCD1234');
            expect(toasts).toEqual([text]);
            expect(app._readyForNextBook).toHaveBeenCalledOnce();
        });
        it('［元に戻す］で戻せた時は、断りの箱を消して欄を空にする。知らせは戻す側に任せる', async () => {
            const app = withExcluded(makeApp([]));
            app.unexcludeBook = vi.fn(async () => { app.userData._storage.exclusions = []; });
            await add(app, EXCLUDED.asin);
            $('#add-excluded-restore').click();
            await vi.waitFor(() => expect(app._readyForNextBook).toHaveBeenCalledOnce());
            expect($('#add-book-results').style.display).toBe('none');
            expect($('#add-book-results').innerHTML).toBe('');
            expect(toasts).toEqual([]);
        });
        it('［元に戻す］で戻せなかった時は、断りの箱を残してもう一度押せる', async () => {
            const app = withExcluded(makeApp([]), {});
            app.unexcludeBook = vi.fn(async () => {});
            await add(app, EXCLUDED.asin);
            $('#add-excluded-restore').click();
            expect($('#add-excluded-restore').disabled).toBe(true);
            await vi.waitFor(() => expect($('#add-excluded-restore').disabled).toBe(false));
            expect(app.unexcludeBook).toHaveBeenCalledExactlyOnceWith(EXCLUDED.asin);
            expect($('.add-excluded')).not.toBeNull();
            expect(app._readyForNextBook).not.toHaveBeenCalled();
            expect(toasts).toEqual([]);
        });
    });

    describe('本の詳細の編集 (番号は［変更］を押した時だけ替える・イシュー#1212)', () => {
        const other = { ...OWNED, asin: 'B0ABCD1234', title: '別の本' };
        const books = (app) => app.bookManager.library.books.map(({ asin, title, updatedAsin }) => [asin, title, updatedAsin]);
        beforeEach(() => { document.body.innerHTML = ''; window.PendingSave = { flush: vi.fn() }; });
        /** 番号を替える。返すのは [理由 (替えたら null), 蔵書] */
        const change = async (app, asin, typed) => [await app._changeBookNumbers(asin, typed), books(app)];

        it('［編集を終える］は、題だけを保存して読む形へ戻す。10桁でない番号の本も止まらない', () => {
            for (const asin of ['4101010130', '9784101010137', 'abc']) {
                const app = makeApp([{ ...OWNED, asin }]);
                app.showBookDetail = vi.fn();
                document.body.innerHTML = `<div id="book-detail-pane">${['title', 'authors', 'acquired-time', 'original-asin', 'updated-asin'].map((c) => `<input class="edit-${c}" data-asin="${asin}">`).join('')}</div>`;
                $('.edit-title').value = '直した題';
                $('.edit-original-asin').value = 'B0ZZZZZZZZ';
                app.saveBookChanges(asin);
                expect(books(app)).toEqual([[asin, '直した題', undefined]]);
                expect(app.showBookDetail).toHaveBeenCalledExactlyOnceWith(app.books[0], false);
            }
            expect(toasts).toEqual([]);
        });
        it('978 の13桁は10桁に直して替える。2つ目の欄も同じ', async () => {
            const app = makeApp([other]);
            expect(await change(app, 'B0ABCD1234', { asin: '9784101010137', updatedAsin: '978-4-10-101003-8' })).toEqual([null, [['4101010137', '別の本', '410101003X']]]);
            expect(app.migrateUserData).toHaveBeenCalledExactlyOnceWith('B0ABCD1234', '4101010137');
            expect(window.PendingSave.flush).toHaveBeenCalledWith('book-note:B0ABCD1234::all');
        });
        it('2つ目の欄だけを替える時は、読書ノートを待たず、本のデータも移さない。空にすると差し替えをやめる', async () => {
            const app = makeApp([OWNED]);
            app._bookMemoSettled = vi.fn();
            app._bookMemoUnsent = () => ({ body: '届いていない字' });
            expect(await change(app, OWNED.asin, { updatedAsin: 'b0abcd1234' })).toEqual([null, [[OWNED.asin, OWNED.title, 'B0ABCD1234']]]);
            expect(app.books[0].productImage).toBe(app.bookManager.getProductImageUrl({ asin: 'B0ABCD1234' }));
            expect(await change(app, OWNED.asin, { updatedAsin: '' })).toEqual([null, [[OWNED.asin, OWNED.title, undefined]]]);
            expect(app.books[0].productImage).toBe(app.bookManager.getProductImageUrl({ asin: OWNED.asin }));
            expect(app._bookMemoSettled).not.toHaveBeenCalled();
            expect(app.migrateUserData).not.toHaveBeenCalled();
        });
        it('ほかの本が使っている番号へは替えない', async () => {
            expect(await change(makeApp([OWNED, other]), 'B0ABCD1234', { asin: '9784101010137' }))
                .toEqual([{ asin: 'この ASIN はほかの本が使っています。' }, [['4101010137', '持っている本', undefined], ['B0ABCD1234', '別の本', undefined]]]);
        });
        it.each([
            ['書誌が在る', { libraryBooks: [EXCLUDED] }, '「除外した<b>本</b>」'],
            ['書誌が無い', {}, '本'],
        ])('除外した番号へは替えず、どの本が使っているかを返す（%s）', async (_name, storage, used) => {
            const app = withExcluded(makeApp([other]), storage);
            expect(await change(app, 'B0ABCD1234', { asin: '9784101010137' })).toEqual([{ asin: `この ASIN は「除外した本」にある${used}が使っています。` }, [['B0ABCD1234', '別の本', undefined]]]);
            expect(app.migrateUserData).not.toHaveBeenCalled();
        });
        it.each([
            [{ asin: '' }, { asin: 'ASIN は10桁の英数字です。' }],
            [{ asin: 'B0ABC' }, { asin: 'ASIN は10桁の英数字です。' }],
            [{ updatedAsin: 'B0ABC' }, { updatedAsin: 'ASIN は10桁の英数字です。' }],
            [{ asin: '9791032700006' }, { asin: MESSAGE.isbn979 }],
            [{ updatedAsin: '9784101010130' }, { updatedAsin: MESSAGE.checksum }],
            [{ asin: 'B0ABCD1234', updatedAsin: 'B0ABC' }, { updatedAsin: 'ASIN は10桁の英数字です。' }], // 片方が直せない時は、もう片方も替えない
        ])('%o は替えず、欄ごとの理由を返す', async (typed, error) => {
            expect(await change(makeApp([OWNED]), OWNED.asin, typed)).toEqual([error, [[OWNED.asin, OWNED.title, undefined]]]);
        });
        it.each([
            ['届いていない', (app) => { app._bookMemoUnsent = (asin) => (asin === OWNED.asin ? { body: '字' } : null); }, true],
            ['まだ送っている', (app) => { app._bookMemoSends = new Map([[Promise.resolve(), OWNED.asin]]); }, true],
            ['ほかの本の分だけが残っている', (app) => { app._bookMemoSends = new Map([[Promise.resolve(), 'B0ZZZZZZZZ']]); }, false],
        ])('読書ノートが%s時', async (_name, set, held) => {
            const app = makeApp([OWNED]);
            set(app);
            const [error, now] = await change(app, OWNED.asin, { asin: 'B0ABCD1234' });
            expect(error).toEqual(held ? { asin: '読書ノートをまだ保存できていないため、変更できません。' } : null);
            expect(now[0][0]).toBe(held ? OWNED.asin : 'B0ABCD1234');
        });
        it('読書ノートを待っている間に、ほかの端末の本がその番号で入った時は替えない', async () => {
            const app = makeApp([OWNED]);
            app._bookMemoSettled = async () => { app.books.push({ ...other }); };
            expect((await change(app, OWNED.asin, { asin: other.asin }))[0]).toEqual({ asin: 'この ASIN はほかの本が使っています。' });
            expect(app.books[0].asin).toBe(OWNED.asin);
        });
        it('保存の状態の控えは、新しい番号へ移る', async () => {
            const app = makeApp([OWNED]);
            app._detailNoteEdits = new Map([[OWNED.asin, { value: 'ひとこと' }]]);
            app._bookInfoEdits = new Map([[`${OWNED.asin}:title`, { value: OWNED.title }]]);
            await change(app, OWNED.asin, { asin: 'B0ABCD1234' });
            expect([...app._detailNoteEdits.keys()]).toEqual(['B0ABCD1234']);
            expect([...app._bookInfoEdits.keys()]).toEqual(['B0ABCD1234:title', 'B0ABCD1234:asin']);
        });
    });
});
