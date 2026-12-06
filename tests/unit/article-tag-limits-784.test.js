// イシュー#784: 記事のタグの上限 (5個・1個10字・合計30字) と数え方 (半角 U+0020〜U+007E は 0.5 字)。
// 数は PublishOgpImage.TAG_LIMITS の1か所。layout (絵) と付ける画面が同じ関数を呼ぶ。
import { describe, it, expect } from 'vitest';

await import('../../js/publish-ogp-image.js');
const { PublishOgpImage: P } = globalThis;

const zen = (n) => 'あ'.repeat(n);          // 全角 n 字
const han = (n) => 'a'.repeat(n);           // 半角 n 個 = n/2 字

describe('TAG_LIMITS', () => {
    it('数は1か所 (5個・1個10字・合計30字)。MAX_TAGS は TAG_LIMITS.count を返すだけ', () => {
        expect(P.TAG_LIMITS).toEqual({ count: 5, each: 10, total: 30 });
        expect(P.MAX_TAGS).toBe(P.TAG_LIMITS.count);
    });
    it('書き換えられない', () => {
        expect(Object.isFrozen(P.TAG_LIMITS)).toBe(true);
    });
});

describe('tagUnits', () => {
    it('全角は1字・半角英数は0.5字 (半角20個＝10字)', () => {
        expect(P.tagUnits(zen(10))).toBe(10);
        expect(P.tagUnits(han(20))).toBe(10);
        expect(P.tagUnits('A~ !0')).toBe(2.5);
    });
    it('全角と半角の混在', () => {
        expect(P.tagUnits('SF小説')).toBe(3);
        expect(P.tagUnits('漫画2024')).toBe(4);
    });
    it('半角カナ・絵文字・結合文字は1字 (コードポイントごと)', () => {
        expect(P.tagUnits('ｱｲｳ')).toBe(3);
        expect(P.tagUnits('📚')).toBe(1);
        expect(P.tagUnits('が')).toBe(2);   // か + 結合用濁点
    });
    it('空白は _oneLine と同じに整えてから数える (前後は捨て・続く空白は1つ)', () => {
        expect(P.tagUnits('  a   b  ')).toBe(1.5);
        expect(P.tagUnits('あ\n\tい')).toBe(2.5);
    });
    it('空文字・null・undefined は0', () => {
        expect(P.tagUnits('')).toBe(0);
        expect(P.tagUnits(null)).toBe(0);
        expect(P.tagUnits(undefined)).toBe(0);
        expect(P.tagUnits('   ')).toBe(0);
    });
});

describe('tagClip', () => {
    it('既定は1個の上限 (10字) に収まる一番長い頭', () => {
        expect(P.tagClip(zen(12))).toBe(zen(10));
        expect(P.tagClip(han(25))).toBe(han(20));
        expect(P.tagClip(zen(10))).toBe(zen(10));
    });
    it('境目: 全角9字+半角1個 (9.5字) は入り、もう1個 (10.5字の手前) まで入る', () => {
        expect(P.tagClip(zen(9) + 'ab' + 'c')).toBe(zen(9) + 'ab');
        expect(P.tagClip(zen(9) + 'aあ')).toBe(zen(9) + 'a');
    });
    it('max を渡せる', () => {
        expect(P.tagClip('abcdef', 2)).toBe('abcd');
        expect(P.tagClip('あいう', 0)).toBe('');
    });
    it('打っている途中の空白は残す', () => {
        expect(P.tagClip('漫画 ')).toBe('漫画 ');
    });
    it('null・空文字は空文字', () => {
        expect(P.tagClip(null)).toBe('');
        expect(P.tagClip('')).toBe('');
    });
});

describe('tagRoom', () => {
    it('切る前の個数・合計字数', () => {
        expect(P.tagRoom(['SF', '漫画'])).toEqual({ count: 2, total: 3, over: false });
    });
    it('境目: 5個・30字ちょうど・1個10字ちょうどは超えていない', () => {
        expect(P.tagRoom([zen(10), zen(10), zen(4), zen(3), zen(3)])).toEqual({ count: 5, total: 30, over: false });
    });
    it('6個は超えている', () => {
        expect(P.tagRoom(['a', 'b', 'c', 'd', 'e', 'f']).over).toBe(true);
    });
    it('合計30.5字は超えている', () => {
        expect(P.tagRoom([zen(10), zen(10), zen(10), 'a'])).toEqual({ count: 4, total: 30.5, over: true });
    });
    it('1個10.5字は超えている', () => {
        expect(P.tagRoom([zen(10) + 'a']).over).toBe(true);
    });
    it('空のタグは数えない・空配列・null', () => {
        expect(P.tagRoom(['', '  ', '漫画'])).toEqual({ count: 1, total: 2, over: false });
        expect(P.tagRoom([])).toEqual({ count: 0, total: 0, over: false });
        expect(P.tagRoom(null)).toEqual({ count: 0, total: 0, over: false });
    });
});

describe('tagFit (絵に出す分)', () => {
    it('上限の中なら全部そのまま', () => {
        const tags = [zen(10), zen(10), zen(4), zen(3), zen(3)];
        expect(P.tagFit(tags)).toEqual({ shown: tags, over: false });
    });
    it('10字ちょうどは切らない・10.5字は「9字ぶん＋…」', () => {
        expect(P.tagFit([zen(10)]).shown).toEqual([zen(10)]);
        expect(P.tagFit([zen(10) + 'a'])).toEqual({ shown: [zen(9) + '…'], over: true });
    });
    it('11字以上の切り方: 全角は9字＋…・半角は18個＋…・混在は9字に収まる頭＋…', () => {
        expect(P.tagFit([zen(15)]).shown).toEqual([zen(9) + '…']);
        expect(P.tagFit([han(30)]).shown).toEqual([han(18) + '…']);
        expect(P.tagFit(['a' + zen(12)]).shown).toEqual(['a' + zen(8) + '…']);   // 0.5+8=8.5 字 (次の全角は 9.5)
        expect(P.tagUnits(P.tagFit([zen(15)]).shown[0])).toBe(10);
    });
    it('切った頭の末尾の空白は捨ててから「…」を付ける', () => {
        expect(P.tagFit([zen(8) + ' ' + zen(5)]).shown).toEqual([zen(8) + '…']);
    });
    it('6個は先頭5個まで', () => {
        expect(P.tagFit(['a', 'b', 'c', 'd', 'e', 'f'])).toEqual({ shown: ['a', 'b', 'c', 'd', 'e'], over: true });
    });
    it('合計30字ちょうどまで出し、30.5字になる所で止める', () => {
        expect(P.tagFit([zen(10), zen(10), zen(10), 'a'])).toEqual({ shown: [zen(10), zen(10), zen(10)], over: true });
    });
    it('止まった所より後ろは短いタグでも出さない (飛ばして拾わない)', () => {
        const r = P.tagFit([zen(10), zen(10), zen(9), zen(2), 'a']);
        expect(r.shown).toEqual([zen(10), zen(10), zen(9)]);
        expect(r.over).toBe(true);
    });
    it('切ったタグ (10字) も合計に数える', () => {
        // 9字+… (10字) ×3 = 30字 → 4個目は入らない
        const r = P.tagFit([zen(12), zen(12), zen(12), 'a']);
        expect(r.shown).toEqual([zen(9) + '…', zen(9) + '…', zen(9) + '…']);
    });
    it('空白を整えて空のタグは落とす', () => {
        expect(P.tagFit(['  漫画  ', '', ' ', 'S  F'])).toEqual({ shown: ['漫画', 'S F'], over: false });
    });
    it('空配列・null', () => {
        expect(P.tagFit([])).toEqual({ shown: [], over: false });
        expect(P.tagFit(null)).toEqual({ shown: [], over: false });
        expect(P.tagFit(undefined)).toEqual({ shown: [], over: false });
    });
});

describe('tagCanAdd', () => {
    it('足せる', () => {
        expect(P.tagCanAdd(['漫画'], 'SF')).toEqual({ ok: true, reason: null });
        expect(P.tagCanAdd(null, '漫画')).toEqual({ ok: true, reason: null });
    });
    it('空は empty', () => {
        expect(P.tagCanAdd([], '')).toEqual({ ok: false, reason: 'empty' });
        expect(P.tagCanAdd([], '   ')).toEqual({ ok: false, reason: 'empty' });
        expect(P.tagCanAdd([], null)).toEqual({ ok: false, reason: 'empty' });
    });
    it('1個: 10字ちょうどは足せる・10.5字は each', () => {
        expect(P.tagCanAdd([], zen(10)).ok).toBe(true);
        expect(P.tagCanAdd([], han(20)).ok).toBe(true);
        expect(P.tagCanAdd([], zen(10) + 'a')).toEqual({ ok: false, reason: 'each' });
        expect(P.tagCanAdd([], han(21))).toEqual({ ok: false, reason: 'each' });
    });
    it('個数: 4個に足して5個は足せる・5個に足して6個は count', () => {
        expect(P.tagCanAdd(['a', 'b', 'c', 'd'], 'e').ok).toBe(true);
        expect(P.tagCanAdd(['a', 'b', 'c', 'd', 'e'], 'f')).toEqual({ ok: false, reason: 'count' });
    });
    it('合計: 30字ちょうどは足せる・30.5字は total', () => {
        expect(P.tagCanAdd([zen(10), zen(10)], zen(10)).ok).toBe(true);
        expect(P.tagCanAdd([zen(10), zen(10), zen(9)], 'ab').ok).toBe(true);    // 29+1 = 30
        expect(P.tagCanAdd([zen(10), zen(10), zen(9)], 'abc')).toEqual({ ok: false, reason: 'total' });   // 29+1.5
    });
    it('理由の順: each が count・total より先', () => {
        expect(P.tagCanAdd(['a', 'b', 'c', 'd', 'e'], zen(11)).reason).toBe('each');
        expect(P.tagCanAdd([zen(10), zen(10), zen(10), 'a', 'b'], 'c').reason).toBe('count');
    });
});

describe('引数を書き換えない', () => {
    it('tagFit・tagRoom・tagCanAdd は配列も中身も変えない', () => {
        const tags = ['  漫画  ', zen(15), '', 'a', 'b', 'c', 'd'];
        const copy = JSON.parse(JSON.stringify(tags));
        P.tagFit(tags);
        P.tagRoom(tags);
        P.tagCanAdd(tags, 'SF');
        expect(tags).toEqual(copy);
    });
    it('凍った配列でも投げない', () => {
        const tags = Object.freeze(['漫画', zen(12)]);
        expect(() => { P.tagFit(tags); P.tagRoom(tags); P.tagCanAdd(tags, 'x'); }).not.toThrow();
    });
});

describe('layout の入力キーは tagFit を通したタグ (版2・step2)', () => {
    it('LAYOUT_VERSION は 3 (#896 で名前を外した)・入力キーのタグは先頭から上限の内の5個', () => {
        expect(P.LAYOUT_VERSION).toBe(3);
        const plan = P.layout({ title: 't', tags: ['a', 'b', 'c', 'd', 'e', 'f'] }, {}, { tokens: {} });
        expect(JSON.parse(plan.inputKey)[2]).toEqual(['a', 'b', 'c', 'd', 'e']);
    });
});
