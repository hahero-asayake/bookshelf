// 食い違いの箱の「両方で変えた所」の行 (イシュー#1197)。止めたエラーの path と conflicts (StorageAdapter.mergeConflicts) から、
// 画面の字と同じ語で何の事かを言う (_conflictPlace)。分からない時は行ごと出さない。題は字のまま入れる (HTML として読まない)。
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

await import('../../js/ui/surface.js');
const src = fs.readFileSync(path.resolve(process.cwd(), 'js/bookshelf.js'), 'utf8');
/** クラスの中のメソッド1つ分のソース (4字下げの「名前(」から、4字下げの「}」まで) */
const methodSource = (name) => src.match(new RegExp(`\\n {4}${name}\\([\\s\\S]*?\\n {4}\\}\\n`))[0];
const constSource = (name) => { const at = src.indexOf(`const ${name} = `); return src.slice(at, src.indexOf('\n});', at) + 4); };
const P = new Function(`${['CONFLICT_DIALOG', 'CONFLICT_NOTE_FIELDS', 'CONFLICT_FILES'].map(constSource).join('\n')}
return class { ${['_conflictPlace', '_showConflictChoiceDialog'].map(methodSource).join('\n')} };`)().prototype;
const NOTES = 'private/notes.json';
const app = {
    books: [{ asin: 'A1', title: '本の一' }, { asin: 'A2', title: '本の二' }],
    userData: { _storage: { libraryBooks: [{ asin: 'X1', title: '除外した一冊' }] } },
    bookshelfManager: { getBySlug: (s) => (s === 'novel' ? { name: '小説' } : null) },
};
const place = (at) => P._conflictPlace.call(app, at);
const notes = (...list) => place({ path: NOTES, conflicts: list.map(([asin, field]) => ({ asin, field })) });

describe('_conflictPlace (何がぶつかったかの字)', () => {
    it('1冊の1つの項目は「題」の項目', () => {
        expect(notes(['A1', 'memo'])).toBe('「本の一」のひとこと');
        expect(notes(['A1', 'rating'])).toBe('「本の一」の評価');
        expect(notes(['A1', 'hasDetailMemo'])).toBe('「本の一」の読書ノート');
    });
    it('項目が2つ以上は・でつなぎ、読了日と読了の印は1つにまとめる', () => {
        expect(notes(['A1', 'memo'], ['A1', 'rating'])).toBe('「本の一」のひとこと・評価');
        expect(notes(['A1', 'rating'], ['A1', 'memo'])).toBe('「本の一」のひとこと・評価'); // 保存の並びによらない
        expect(notes(['A1', 'readDate'], ['A1', 'readMark'])).toBe('「本の一」の読了日');
    });
    it('2冊以上は先頭の1冊と残りの冊数', () => {
        expect(notes(['A1', 'memo'], ['A2', 'rating'], ['A2', 'memo'], ['X1', 'memo'])).toBe('「本の一」のひとこと、ほか2冊');
    });
    it('除外した本の題も出す。タイトルの分からない本・名前の無い欄でも壊れない', () => {
        expect(notes(['X1', 'memo'])).toBe('「除外した一冊」のひとこと');
        expect(notes(['ZZ', 'memo'])).toBe('タイトルの分からない本のひとこと');
        expect(notes(['A1', null])).toBe('「本の一」');
        expect(notes(['A1', 'futureField'])).toBe('「本の一」');
    });
    it('項目の分からないファイルは、そのファイルが持つ物の名前', () => {
        expect(place({ path: 'private/library.json', conflicts: [] })).toBe('蔵書');
        expect(place({ path: 'private/bookshelves.json' })).toBe('本棚の一覧');
        expect(place({ path: 'private/bookshelves/novel.json' })).toBe('本棚「小説」');
        expect(place({ path: 'private/bookshelves/gone.json' })).toBe('本棚');
        expect(place({ path: 'private/settings.json', conflicts: [{ key: 'theme' }] })).toBe('設定');
        expect(place({ path: 'private/main.json' })).toBe('ホーム');
        expect(place({ path: 'private/books/A1__本の一.md' })).toBe('「本の一」の読書ノート');
    });
    it('何も分からない時は空', () => {
        expect(place(undefined)).toBe('');
        expect(place({})).toBe('');
        expect(place({ path: null, conflicts: undefined })).toBe(''); // ハブが、ぶつかったファイルを言わない時 (HubConflictError)
        expect(place({ path: 'main', conflicts: undefined })).toBe(''); // GitHub の枝が進んでいた時 (path は枝の名前)
        expect(place({ path: 'private/unknown.json', conflicts: undefined })).toBe('');
    });
});

describe('箱への出し方', () => {
    afterEach(() => { document.body.innerHTML = ''; });
    const openAs = (id, ...args) => {
        P._showConflictChoiceDialog.call(app, id, '', ['remote', 'local', 'export'], ...args);
        return document.getElementById(id);
    };
    const open = (...args) => openAs('sync-conflict-dialog', ...args);
    it('題と本文の間に1行で出し、題の記号は字のまま入る', () => {
        const box = open('「<b>太い</b>&」のひとこと');
        expect([...box.children].map((e) => e.className)).toEqual(['cfm-title', 'cfm-place', 'cfm-message', 'cfm-actions']);
        expect(box.querySelector('.cfm-place').textContent).toBe('両方で変えた所：「<b>太い</b>&」のひとこと');
        expect(box.querySelector('b')).toBe(null);
    });
    it('分からない時 (読込時の箱も) は行を出さない', () => {
        expect(open().querySelector('.cfm-place')).toBe(null);
    });
    it.each([
        ['まとめ保存の箱で行が出る時', 'sync-conflict-dialog', '「本の一」のひとこと', '選ばなかった方は、ほかの変更も消えます。'],
        ['まとめ保存の箱で行が出ない時', 'sync-conflict-dialog', '', '選ばなかった方の変更は消えます。'],
        ['読書ノートの箱', 'memo-conflict-dialog', '「本の一」の読書ノート', '選ばなかった方の変更は消えます。'],
        ['読込時の箱', 'load-conflict-dialog', '', '選ばなかった方の変更は消えます。'],
    ])('本文: %s', (_n, id, what, message) => {
        expect(openAs(id, what).querySelector('.cfm-message').textContent).toBe(message);
    });
});
