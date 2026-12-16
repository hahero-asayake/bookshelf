// イシュー#962 (②承認 2026-12-17): 丸の中の頭の1字を1か所 (top-page.js の hubInitial) にそろえる。
// 名前の頭の1字 → 無ければ URL の名前の頭の1字 → 無ければ '' (呼び手が人の印)。
// /top の札・/top.js の頭のアイコン・/me.js (頭と設定の丸) が同じ関数の字を使うことまで確かめる。
import { describe, it, expect } from 'vitest';
import { hubInitial, HUB_INITIAL_JS, TOP_SCRIPT } from '../../cf-worker/top-page.js';
import { renderMeScript } from '../../cf-worker/me-page.js';

describe('hubInitial (イシュー#962)', () => {
    it('名前があれば名前の頭の1字 (URL の名前より先)', () => {
        expect(hubInitial('アリス', 'alice')).toBe('ア');
        expect(hubInitial('bob', 'alice')).toBe('B');
    });
    it('名前が空・空白だけなら URL の名前の頭の1字', () => {
        expect(hubInitial('', 'alice')).toBe('A');
        expect(hubInitial('  ', 'alice')).toBe('A');
        expect(hubInitial(null, 'alice')).toBe('A');
        expect(hubInitial(undefined, 'alice')).toBe('A');
    });
    it('どちらも無ければ空 (呼び手が人の印を出す)', () => {
        expect(hubInitial('', '')).toBe('');
        expect(hubInitial(null, null)).toBe('');
    });
    it('サロゲートペアの字も1字で切る', () => {
        expect(hubInitial('𠮷野', 'x')).toBe('𠮷');
    });
    it('/top.js と /me.js は同じ関数の字を持ち、頭の1字を自前で切らない', () => {
        const top = TOP_SCRIPT;
        const me = renderMeScript('https://hub.example');
        for (const js of [top, me]) {
            expect(js).toContain(HUB_INITIAL_JS);
            expect(js.split(HUB_INITIAL_JS).join('')).not.toMatch(/\[0\]\.toUpperCase\(\)/);
        }
        // /me.js は頭 (HUB_LOGIN_SCRIPT) と設定の丸の2か所で同じ関数を持つ
        expect(me.split(HUB_INITIAL_JS).length - 1).toBe(2);
        // 配る字のまま動かしても同じ答え
        const f = new Function(`${HUB_INITIAL_JS}; return hubInitial;`)();
        expect(f('アリス', 'alice')).toBe('ア');
        expect(f('', 'alice')).toBe('A');
        expect(f('', '')).toBe('');
    });
});
