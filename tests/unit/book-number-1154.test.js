// 本の番号を受ける口 (イシュー#1154)。13桁の番号が頭の10桁に切れて、別の本として登録されていた。
// - normalizeBookNumber の表: 通る番号は10桁に直り、直せない番号は理由つきで断る
// - 手で足す画面 (addBookManually) と本の詳細の編集 (saveBookChanges) が、その口を通る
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
            ...read('js/screens/book-detail.js').match(/<input[^\n]*class="edit-(?:original|updated)-asin"[^\n]*/g),
        ];
        expect(fields).toHaveLength(3);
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
        const body = ['_takeManualBookNumber', '_setAddBookReason', '_focusAddBookReason', '_clearAddBookReasons', 'showASINStatus', 'addBookManually', 'saveBookChanges',
            '_excludedBookByNumber', '_showAddBookExcluded', '_clearAddBookExcluded'].map((n) => methodSource(src, n)).join('\n')
            + ['_bookInfoFields', '_commitBookInfo', '_bookInfoDateValue'].map((n) => methodSource(read('js/screens/book-detail.js'), n)).join('\n');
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

    describe('本の詳細の編集', () => {
        async function save(app, asin, { title = '直した題', original, updated } = {}) {
            const book = app.books.find((b) => b.asin === asin);
            document.body.innerHTML = `<div id="book-detail-pane">${['title', 'authors', 'acquired-time', 'original-asin', 'updated-asin']
                .map((c) => `<input class="edit-${c}" data-asin="${asin}">`).join('')}</div>`;
            $('.edit-title').value = title;
            $('.edit-original-asin').value = original ?? asin;
            $('.edit-updated-asin').value = updated ?? (book.updatedAsin || '');
            await app.saveBookChanges(asin);
            return app.bookManager.library.books.map(({ asin: a, title: t, updatedAsin: u }) => [a, t, u]);
        }
        const other = { ...OWNED, asin: 'B0ABCD1234', title: '別の本' };

        it('番号を変えずに題名だけを直して保存できる', async () => {
            expect(await save(makeApp([OWNED]), '4101010137')).toEqual([['4101010137', '直した題', undefined]]);
            expect(await save(makeApp([{ ...OWNED, updatedAsin: 'B0ABCD1234' }]), '4101010137')).toEqual([['4101010137', '直した題', 'B0ABCD1234']]);
        });
        it('ISBN の検査の数字が合わない10桁・10桁でない番号の本も、題名だけの保存は止まらず、番号も変わらない', async () => {
            for (const asin of ['4101010130', '9784101010137', 'abc']) {
                expect(await save(makeApp([{ ...OWNED, asin }]), asin)).toEqual([[asin, '直した題', undefined]]);
            }
            expect(toasts).toEqual([]);
        });
        it('978 の13桁は10桁に直して付け替える。変更後の欄も同じ', async () => {
            const app = makeApp([other]);
            expect(await save(app, 'B0ABCD1234', { original: '9784101010137', updated: '978-4-10-101003-8' }))
                .toEqual([['4101010137', '直した題', '410101003X']]);
            expect(app.migrateUserData).toHaveBeenCalledWith('B0ABCD1234', '4101010137');
        });
        it('13桁を直した番号をほかの本が使っている時は、付け替えない', async () => {
            expect(await save(makeApp([OWNED, other]), 'B0ABCD1234', { original: '9784101010137' }))
                .toEqual([['4101010137', '持っている本', undefined], ['B0ABCD1234', '直した題', undefined]]); // 題は番号と別に保存する (イシュー#1212)
            expect(toasts).toEqual(['このオリジナルASINはほかの本が使っています。']);
        });
        it.each([
            ['書誌が在る', { libraryBooks: [EXCLUDED] }, '「除外した<b>本</b>」'],
            ['書誌が無い', {}, '本'],
        ])('除外した番号へは付け替えず、どの本が使っているかを知らせる（%s）', async (_name, storage, used) => {
            const app = withExcluded(makeApp([other]), storage);
            expect(await save(app, 'B0ABCD1234', { original: '9784101010137' })).toEqual([['B0ABCD1234', '直した題', undefined]]);
            expect(app.migrateUserData).not.toHaveBeenCalled();
            expect(toasts).toEqual([`このオリジナルASINは「除外した本」にある${used}が使っています。`]);
        });
        it('変更後の欄を空にすると、差し替えをやめる', async () => {
            expect(await save(makeApp([{ ...OWNED, updatedAsin: 'B0ABCD1234' }]), '4101010137', { updated: '' }))
                .toEqual([['4101010137', '直した題', undefined]]);
        });
        it.each([
            [{ original: '9791032700006' }, `オリジナルASIN: ${MESSAGE.isbn979}`],
            [{ original: '' }, `オリジナルASIN: ${MESSAGE.empty}`],
            [{ updated: '9784101010130' }, `変更後ASIN: ${MESSAGE.checksum}`],
        ])('%o は保存せず、どの欄かと理由を知らせる', async (edit, message) => {
            expect(await save(makeApp([OWNED]), '4101010137', edit)).toEqual([['4101010137', '直した題', undefined]]);
            expect(toasts).toEqual([message]);
        });
    });
});
