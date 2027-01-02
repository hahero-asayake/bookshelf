// 使用量の帯を閉じた段階の控え (イシュー#1216・設計書24 の M-6 の U044b)。
// 端末にだけ持つ。同じ人で、閉じた段階以下なら出さない。上の段階なら出す。80%を下回ったら忘れる (使用量が分かっている時だけ)。
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = (p) => readFileSync(join(process.cwd(), 'js', p), 'utf8');
const KEY = 'bookshelf_usageAlertClosed_v1';
const A = 'hub|https://hub.test|uid-a', B = 'hub|https://hub.test|uid-b';
const WARN = 1, STRONG = 2, OVER = 3;

/** 新しいページを開いた形にする (メモリの控えは消え、端末の控えだけが残る) */
function openPage(store, { full = false } = {}) {
    const localStorage = {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { if (full) throw new Error('full'); store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }
    };
    const window = {};
    new Function('window', 'localStorage', src('usage-alert-closed.js'))(window, localStorage);
    return window.UsageAlertClosed;
}

describe('使用量の帯を閉じた段階', () => {
    let store, page;
    beforeEach(() => { store = new Map(); page = openPage(store); });

    it('閉じていなければ、どの段階でも出す。0 (80%より下) は出さない', () => {
        expect([WARN, STRONG, OVER].map((rank) => page.shows({ who: A, rank, known: true }))).toEqual([true, true, true]);
        expect(page.shows({ who: A, rank: 0, known: true })).toBe(false);
        expect(store.size, '見ただけでは書かない').toBe(0);
    });
    it('閉じた段階は、読み直しても出さない。上の段階は出す', () => {
        page.close({ who: A, rank: WARN });
        const again = openPage(store);
        expect(again.shows({ who: A, rank: WARN, known: true })).toBe(false);
        expect(again.shows({ who: A, rank: STRONG, known: true })).toBe(true);
        again.close({ who: A, rank: STRONG });
        expect(openPage(store).shows({ who: A, rank: WARN, known: true })).toBe(false);
        expect(openPage(store).shows({ who: A, rank: OVER, known: true })).toBe(true);
    });
    it('80%を下回ったら忘れる。使用量が分からない時と、別の人の使用量では忘れない', () => {
        page.close({ who: A, rank: WARN });
        page.shows({ who: A, rank: 0, known: false });
        page.shows({ who: null, rank: 0, known: false });
        page.shows({ who: B, rank: 0, known: true });
        expect(page.shows({ who: A, rank: WARN, known: true })).toBe(false);
        page.shows({ who: A, rank: 0, known: true });
        expect(store.has(KEY)).toBe(false);
        expect(page.shows({ who: A, rank: WARN, known: true })).toBe(true);
    });
    it('別の人には出す。別の人が閉じると上書きになり、前の人にはもう1回出る', () => {
        page.close({ who: A, rank: OVER });
        expect(page.shows({ who: B, rank: WARN, known: true })).toBe(true);
        page.close({ who: B, rank: WARN });
        expect(page.shows({ who: A, rank: WARN, known: true })).toBe(true);
        expect(JSON.parse(store.get(KEY))).toEqual({ who: B, rank: WARN });
    });
    it('別のタブで閉じた事も効く (描くたびに端末の控えを読む)', () => {
        const other = openPage(store);
        expect(page.shows({ who: A, rank: WARN, known: true })).toBe(true);
        other.close({ who: A, rank: WARN });
        expect(page.shows({ who: A, rank: WARN, known: true })).toBe(false);
    });
    it('端末に書けない時は、このページの間だけ覚える', () => {
        const p = openPage(store, { full: true });
        p.close({ who: A, rank: WARN });
        expect(p.shows({ who: A, rank: WARN, known: true })).toBe(false);
        expect(openPage(store).shows({ who: A, rank: WARN, known: true })).toBe(true);
    });
    it('壊れた控えは、無い物として扱う', () => {
        for (const bad of ['{', 'null', '[]', '"x"', '{"who":5,"rank":"x"}']) {
            store.set(KEY, bad);
            expect(page.shows({ who: A, rank: WARN, known: true }), bad).toBe(true);
        }
    });
    it('forget で消える (アカウントの削除)', () => {
        page.close({ who: A, rank: WARN });
        page.forget();
        expect(store.has(KEY)).toBe(false);
    });
    it('端末の鍵の台帳に、端末の好みとして在る', () => {
        expect(src('device-keys.js')).toMatch(/\{ key: 'bookshelf_usageAlertClosed_v1', kind: 'device' \}/);
    });
});
