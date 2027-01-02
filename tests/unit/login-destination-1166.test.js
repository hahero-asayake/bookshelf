// ログインした時の保存先 (イシュー#1166・設計書24 の N-3) の、場合分けと箱の字の純関数。
//   SyncConfigManager.destinationMark / loginPlan / destinationPrompt / destinationNotice / destinationNoticeForVia
import { describe, it, expect, beforeEach, afterEach } from 'vitest';

// この環境の jsdom は localStorage 実体を持たないため、インメモリ shim を注入 (import 前・sync-config.test.js と同じ)。
const __lsStore = new Map();
const __ls = {
    getItem: (k) => (__lsStore.has(k) ? __lsStore.get(k) : null),
    setItem: (k, v) => { __lsStore.set(k, String(v)); },
    removeItem: (k) => { __lsStore.delete(k); },
    clear: () => { __lsStore.clear(); }
};
try { Object.defineProperty(globalThis, 'localStorage', { value: __ls, configurable: true, writable: true }); } catch (_) { globalThis.localStorage = __ls; }
if (typeof window !== 'undefined') {
    try { Object.defineProperty(window, 'localStorage', { value: __ls, configurable: true, writable: true }); } catch (_) {}
}

await import('../../js/sync-config.js');
const { SyncConfigManager } = globalThis;

const HUB = { apiBase: 'https://hub.example', uid: 'uid-b', key: 'hk_b', email: 'b@example.com' };
const MARK = 'virtualBookshelf_syncBase';
const ACCOUNT = 'Asayake アカウント（b@example.com）';

beforeEach(() => { __lsStore.clear(); });

describe('destinationMark: 端末の印と、いまのアカウントの関係', () => {
    it('印が無い・target が空なら none', () => {
        expect(SyncConfigManager.destinationMark(HUB)).toBe('none');
        localStorage.setItem(MARK, JSON.stringify({ target: '' }));
        expect(SyncConfigManager.destinationMark(HUB)).toBe('none');
        localStorage.setItem(MARK, 'null');
        expect(SyncConfigManager.destinationMark(HUB)).toBe('none');
    });
    it('target がこのアカウントなら same', () => {
        localStorage.setItem(MARK, JSON.stringify({ target: SyncConfigManager.destinationKey({ method: 'hub', hub: HUB }), exportDate: null }));
        expect(SyncConfigManager.destinationMark(HUB)).toBe('same');
        expect(SyncConfigManager.markIsAccount()).toBe(true);
    });
    it('別のアカウント・フォルダ・GitHub は other', () => {
        localStorage.setItem(MARK, JSON.stringify({ target: SyncConfigManager.destinationKey({ method: 'hub', hub: { ...HUB, uid: 'uid-a' } }) }));
        expect(SyncConfigManager.destinationMark(HUB)).toBe('other');
        expect(SyncConfigManager.markIsAccount()).toBe(true);
        for (const target of ['local:books', 'github|o|r|main|']) {
            localStorage.setItem(MARK, JSON.stringify({ target }));
            expect(SyncConfigManager.destinationMark(HUB)).toBe('other');
            expect(SyncConfigManager.markIsAccount()).toBe(false);
        }
    });
    it('読めない値は other (聞かない側)', () => {
        for (const raw of ['{broken', '"text"', '5', JSON.stringify({ target: 5 }), JSON.stringify({ target: { a: 1 } })]) {
            localStorage.setItem(MARK, raw);
            expect(SyncConfigManager.destinationMark(HUB), raw).toBe('other');
        }
    });
    it('hub を省くと、保存済みの設定のハブと比べる', () => {
        SyncConfigManager.save({ ...SyncConfigManager.defaults(), hub: HUB });
        localStorage.setItem(MARK, JSON.stringify({ target: SyncConfigManager.destinationKey({ method: 'hub', hub: HUB }) }));
        expect(SyncConfigManager.destinationMark()).toBe('same');
    });
});

describe('loginPlan: ログインした時の分け方 (全部の組)', () => {
    const rows = [];
    for (const configured of [true, false]) for (const localHas of [true, false]) for (const mark of ['none', 'same', 'other']) {
        const want = configured ? 'keep' : !localHas ? 'auto' : mark === 'same' ? 'restore' : mark === 'none' ? 'ask' : 'stay';
        rows.push([configured, localHas, mark, want]);
    }
    it.each(rows)('configured=%s localHas=%s mark=%s → %s', (configured, localHas, mark, want) => {
        expect(SyncConfigManager.loginPlan({ configured, localHas, mark })).toBe(want);
    });
    it('表のとおり: 保存先が決まっていれば変えない・端末が空なら印が別でも自動・印が別で端末に在れば未設定のまま', () => {
        expect(SyncConfigManager.loginPlan({ configured: true, localHas: false, mark: 'none' })).toBe('keep');
        expect(SyncConfigManager.loginPlan({ configured: false, localHas: false, mark: 'other' })).toBe('auto');
        expect(SyncConfigManager.loginPlan({ configured: false, localHas: true, mark: 'other' })).toBe('stay');
        expect(SyncConfigManager.loginPlan({ configured: false, localHas: true, mark: 'same' })).toBe('restore');
        expect(SyncConfigManager.loginPlan({ configured: false, localHas: true, mark: 'none' })).toBe('ask');
    });
    it('印が読めない値 (undefined) で端末に在る時は、聞かない側 (stay)', () => {
        expect(SyncConfigManager.loginPlan({ configured: false, localHas: true, mark: undefined })).toBe('stay');
    });
});

describe('destinationPrompt: (c1) の箱の字', () => {
    const c1 = (counts) => SyncConfigManager.destinationPrompt({ counts, mark: 'none', email: HUB.email });
    it('本だけ', () => {
        expect(c1({ books: 1, shelves: 0, notes: 0 })).toEqual({
            title: 'この端末の本を、Asayake アカウントに保存しますか？',
            message: `この端末の本 1冊を、${ACCOUNT}に保存します。\n保存しない時、本はこの端末の中だけに残ります。`,
            okLabel: '保存する', cancelLabel: '保存しない', boxClass: 'cfm-destination'
        });
    });
    it('本棚だけ', () => {
        const p = c1({ shelves: 2 });
        expect(p.title).toBe('この端末の本棚を、Asayake アカウントに保存しますか？');
        expect(p.message).toBe(`この端末の本棚 2個を、${ACCOUNT}に保存します。\n保存しない時、本棚はこの端末の中だけに残ります。`);
    });
    it('ひとこと・評価だけ', () => {
        const p = c1({ notes: 3 });
        expect(p.title).toBe('この端末のひとこと・評価を、Asayake アカウントに保存しますか？');
        expect(p.message).toBe(`この端末のひとこと・評価 3件を、${ACCOUNT}に保存します。\n保存しない時、ひとこと・評価はこの端末の中だけに残ります。`);
    });
    it('2種類以上は「データ」。順は 本・本棚・ひとこと・評価で、無い物は書かない', () => {
        const p = c1({ books: 12, shelves: 2, notes: 3 });
        expect(p.title).toBe('この端末のデータを、Asayake アカウントに保存しますか？');
        expect(p.message).toBe(`この端末の本 12冊、本棚 2個、ひとこと・評価 3件を、${ACCOUNT}に保存します。\n保存しない時、データはこの端末の中だけに残ります。`);
        expect(c1({ books: 5, notes: 1 }).message).toBe(`この端末の本 5冊、ひとこと・評価 1件を、${ACCOUNT}に保存します。\n保存しない時、データはこの端末の中だけに残ります。`);
    });
    it('印が同じ時も (c1) の形', () => {
        expect(SyncConfigManager.destinationPrompt({ counts: { books: 1 }, mark: 'same', email: HUB.email }).title).toBe('この端末の本を、Asayake アカウントに保存しますか？');
    });
    it('数えられる物が無い (中身が空の記録だけ) 時は、数を書かず「データ」', () => {
        const p = c1({ books: 0, shelves: 0, notes: 0, noteKeys: 2 });
        expect(p.title).toBe('この端末のデータを、Asayake アカウントに保存しますか？');
        expect(p.message).toBe(`この端末のデータを、${ACCOUNT}に保存します。\n保存しない時、データはこの端末の中だけに残ります。`);
    });
});

describe('destinationPrompt: (c2) の箱の字', () => {
    const c2 = (counts, otherIsAccount = true) => SyncConfigManager.destinationPrompt({ counts, mark: 'other', otherIsAccount, email: HUB.email });
    it('本だけ: 冊数を題・本文・ボタンに書く', () => {
        expect(c2({ books: 61 })).toEqual({
            title: '別のアカウントで使っていた本を、このアカウントに入れますか？',
            message: `この端末には、別のアカウントで使っていた本が 61冊あります。\n進むと、61冊を ${ACCOUNT}に保存します。\nキャンセルすると何も送らず、保存先は未設定のままです。`,
            okLabel: '61冊を保存する', cancelLabel: 'キャンセル', boxClass: 'cfm-destination'
        });
    });
    it('本だけでない時は、題が「データ」・ボタンが［保存する］', () => {
        const p = c2({ books: 5, shelves: 1, notes: 3 });
        expect(p.title).toBe('別のアカウントで使っていたデータを、このアカウントに入れますか？');
        expect(p.okLabel).toBe('保存する');
        expect(p.message).toBe(`この端末には、別のアカウントで使っていた本 5冊、本棚 1個、ひとこと・評価 3件があります。\n進むと、${ACCOUNT}に保存します。\nキャンセルすると何も送らず、保存先は未設定のままです。`);
        expect(c2({ shelves: 2 }).title).toBe('別のアカウントで使っていたデータを、このアカウントに入れますか？');
    });
    it('印がフォルダ・GitHub の時は「別の保存先で」「保存先は変わりません」', () => {
        const p = c2({ books: 5 }, false);
        expect(p.title).toBe('別の保存先で使っていた本を、このアカウントに入れますか？');
        expect(p.message).toBe(`この端末には、別の保存先で使っていた本が 5冊あります。\n進むと、5冊を ${ACCOUNT}に保存します。\nキャンセルすると何も送らず、保存先は変わりません。`);
    });
});

describe('deviceIsAnotherPersons (端末の設定・下書きを渡さない時)', () => {
    const put = (raw) => localStorage.setItem('virtualBookshelf_syncBase', raw);
    beforeEach(() => { SyncConfigManager.save({ ...SyncConfigManager.defaults(), hub: HUB }); });
    afterEach(() => localStorage.removeItem('virtualBookshelf_syncBase'));
    it('印が無い・同じ時は、本人の物', () => {
        localStorage.removeItem('virtualBookshelf_syncBase');
        expect(SyncConfigManager.deviceIsAnotherPersons()).toBe(false);
        put(JSON.stringify({ target: SyncConfigManager.destinationKey({ method: 'hub', hub: HUB }) }));
        expect(SyncConfigManager.deviceIsAnotherPersons()).toBe(false);
    });
    it('別のアカウントの印は、箱で「入れる」と答えても別の人', () => {
        put(JSON.stringify({ target: 'hub|https://x.test|someone' }));
        expect(SyncConfigManager.deviceIsAnotherPersons()).toBe(true);
        expect(SyncConfigManager.deviceIsAnotherPersons({ accepted: true })).toBe(true);
    });
    it('GitHub・フォルダの印は、箱で「入れる」と答えた時だけ本人の引っ越し', () => {
        for (const target of ['github|o|r|main|', 'local:本']) {
            put(JSON.stringify({ target }));
            expect(SyncConfigManager.deviceIsAnotherPersons()).toBe(true);
            expect(SyncConfigManager.deviceIsAnotherPersons({ accepted: true })).toBe(false);
        }
    });
    it('読めない印は、別の人の側に倒す', () => {
        put('{壊れた');
        expect(SyncConfigManager.deviceIsAnotherPersons({ accepted: true })).toBe(true);
    });
});

describe('除外した本が在る時の箱の字', () => {
    const at = (counts, mark) => SyncConfigManager.destinationPrompt({ counts, mark, email: HUB.email });
    it('除外した本だけ: ほかの内訳と同じ形で、冊数を書く', () => {
        const none = at({ excluded: 3 }, 'none');
        expect(none.title).toBe('この端末の除外した本を、Asayake アカウントに保存しますか？');
        expect(none.message).toBe(`この端末の除外した本 3冊を、${ACCOUNT}に保存します。\n保存しない時、除外した本はこの端末の中だけに残ります。`);
        const other = at({ excluded: 3 }, 'other');
        expect(other.title).toBe('別のアカウントで使っていたデータを、このアカウントに入れますか？');
        expect(other.message).toBe(`この端末には、別のアカウントで使っていた除外した本 3冊があります。\n進むと、${ACCOUNT}に保存します。\nキャンセルすると何も送らず、保存先は未設定のままです。`);
        expect(other.okLabel).toBe('保存する');
    });
    it('本・本棚・ひとことと一緒の時は、内訳の終わりに並べる', () => {
        const counts = { books: 5, shelves: 1, notes: 2, excluded: 3 };
        const list = '本 5冊、本棚 1個、ひとこと・評価 2件、除外した本 3冊';
        expect(at(counts, 'none').title).toBe('この端末のデータを、Asayake アカウントに保存しますか？');
        expect(at(counts, 'none').message).toContain(`この端末の${list}を、`);
        expect(at(counts, 'other').title).toBe('別のアカウントで使っていたデータを、このアカウントに入れますか？');
        expect(at(counts, 'other').message).toContain(`別のアカウントで使っていた${list}があります。`);
        expect(at({ books: 5, excluded: 3 }, 'other').okLabel, '本だけの字にしない').toBe('保存する');
    });
});

describe('知らせの字', () => {
    it('入口ごとの、決まった時の知らせ', () => {
        for (const via of ['login-auto', 'login-save', 'login-ask']) expect(SyncConfigManager.destinationNoticeForVia(via)).toBe('保存先を Asayake アカウントにしました。');
        expect(SyncConfigManager.destinationNoticeForVia('login-restore')).toBe('ログインし、保存先を Asayake アカウントに戻しました。');
    });
    it('入口の印が無い (同期の［変更を適用］) 時は、出さない', () => {
        expect(SyncConfigManager.destinationNoticeForVia(null)).toBe('');
        expect(SyncConfigManager.destinationNoticeForVia('unknown')).toBe('');
    });
    it('断った時・読めなかった時', () => {
        expect(SyncConfigManager.destinationNotice('unset')).toBe('何も送らず、保存先は未設定のままです。');
        expect(SyncConfigManager.destinationNotice('kept')).toBe('何も送らず、保存先は変わりません。');
        expect(SyncConfigManager.destinationNotice('unreadable')).toBe('ログインしました。データを読み込めなかったため、保存先は未設定のままです。');
    });
});

describe('setMethod の控えに書く入口と、settlePendingSwitch の返り', () => {
    beforeEach(() => { SyncConfigManager.save({ ...SyncConfigManager.defaults(), hub: HUB }); });
    it('via と confirmed を控えに書き、pendingSwitch で読める', () => {
        SyncConfigManager.setMethod('hub', undefined, { via: 'login-save', confirmed: true });
        const p = SyncConfigManager.pendingSwitch();
        expect(p.via).toBe('login-save');
        expect(p.confirmed).toBe(true);
        expect(p.prev.methodChosen).toBe(false);
    });
    it('第3引数が無ければ、via も confirmed も書かない (同期の［変更を適用］)', () => {
        SyncConfigManager.setMethod('hub');
        const p = SyncConfigManager.pendingSwitch();
        expect(p).not.toBeNull();
        expect('via' in p).toBe(false);
        expect('confirmed' in p).toBe(false);
    });
    it('settlePendingSwitch は、消す前の入口を返し、控えを消す', () => {
        SyncConfigManager.setMethod('hub', undefined, { via: 'login-auto' });
        expect(SyncConfigManager.settlePendingSwitch()).toBe('login-auto');
        expect(SyncConfigManager.pendingSwitch()).toBeNull();
        expect(SyncConfigManager.settlePendingSwitch()).toBeNull();
    });
    it('入口の無い控えを消した時は null を返す', () => {
        SyncConfigManager.setMethod('hub');
        expect(SyncConfigManager.settlePendingSwitch()).toBeNull();
    });
    it('断ると、未設定に戻り、控えが消える', () => {
        SyncConfigManager.setMethod('hub', undefined, { via: 'login-ask' });
        SyncConfigManager.revertPendingSwitch();
        expect(SyncConfigManager.isConfigured()).toBe(false);
        expect(SyncConfigManager.pendingSwitch()).toBeNull();
        expect(SyncConfigManager.load().hub.key).toBe('hk_b');
    });
});
