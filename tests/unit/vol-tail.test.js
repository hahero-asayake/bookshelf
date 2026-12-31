// 題の終わりの巻の字を探す所 (js/ui/vol-tail.js・イシュー#1132 目7) の契約。切れた時の見え方は tests/e2e/shelf-list-row-1132.spec.js
import { describe, it, expect, beforeAll } from 'vitest';

let V;
beforeAll(async () => {
    await import('../../js/ui/escape.js');
    await import('../../js/ui/vol-tail.js');
    V = window.VolTail;
});

describe('VolTail.find', () => {
    it.each([
        ['見本の物語（上）', '（上）'], ['見本の物語(下)', '(下)'], ['見本の物語（中巻）', '（中巻）'], ['見本の物語 上', '上'], ['見本の物語 下巻', '下巻'], ['見本の物語前編', '前編'],
        ['見本の物語 3巻', '3巻'], ['見本の物語第12巻', '第12巻'], ['見本の物語 第三巻', '第三巻'], ['見本の物語（３）', '（３）'], ['見本の物語 105', '105'], ['見本の物語105', '105'],
        ['A sample story Vol.12', 'Vol.12'], ['A sample story, vol. 3', 'vol. 3'], ['見本の物語 #4', '#4'], ['見本の物語 II', 'II'], ['見本の物語Ⅲ', 'Ⅲ'],
    ])('%s → %s', (title, tail) => expect(V.find(title).text).toBe(tail));

    it.each([
        ['見本の物語（下） (見本文庫)', '（下）'], ['見本の物語 3 (見本コミックス)', '3'], ['見本の物語 (4) (見本コミックスDIGITAL)【電子版】', '(4)'],
    ])('後ろのレーベルの名前は飛ばして探す: %s → %s', (title, tail) => {
        const t = V.find(title);
        expect(t.text).toBe(tail);
        expect(title.slice(t.start, t.end)).toBe(tail);
    });

    it.each([['見本の物語'], ['地上'], ['川下'], ['1984'], ['（上）'], ['見本の物語 (見本文庫)'], ['Web 2.0'], ['ABC123'], ['2020-2024'], [''], [null], [undefined]])('巻の字と見ない: %s', (title) => expect(V.find(title)).toBeNull());
});

describe('VolTail.html', () => {
    it('題の字は1回だけ (巻の字は属性に持ち、読み上げない)', () => {
        const el = document.createElement('div');
        el.innerHTML = V.html('見本の物語（下）');
        expect(el.textContent).toBe('見本の物語（下）');
        expect(el.querySelector('.vol-tail').getAttribute('aria-hidden')).toBe('true');
        expect(el.querySelector('.vol-tail').dataset.vol).toBe('（下）');
    });

    it('題の中の記号を HTML として読ませない。巻の字が無い題には何も足さない', () => {
        const el = document.createElement('div');
        el.innerHTML = V.html('<img src=x onerror=alert(1)> & "見本" <3>');
        expect(el.querySelector('img')).toBeNull();
        expect(el.textContent).toBe('<img src=x onerror=alert(1)> & "見本" <3>');
        expect(V.html('見本の物語')).toBe('見本の物語');
    });
});
