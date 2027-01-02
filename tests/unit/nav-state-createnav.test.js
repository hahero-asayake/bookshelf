// イシュー#365 step2: createNav (段階③の骨組み・履歴の唯一の書き手と popstate の唯一の聞き手) を偽の history/location で検証
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

let N;
beforeAll(() => {
    const ctx = { window: {}, navigator: {}, localStorage: { getItem: () => null }, performance: { now: () => 0 }, document: null, console };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(readFileSync('js/nav-state.js', 'utf-8'), ctx);
    N = ctx.NavState;
});

const parse = (h) => {
    if (!h || h === '#' || h === '#/') return { view: 'main' };
    const s = h.replace(/^#/, '');
    let m = s.match(/^\/bookshelf\/([^/?#]+)/); if (m) return { view: 'bookshelf', slug: decodeURIComponent(m[1]) };
    m = s.match(/^book\/([^/?#]+)(\?(.*))?$/); if (m) { const q = new URLSearchParams(m[3] || ''); const r = { view: 'book', asin: m[1] }; if (q.get('from')) r.from = q.get('from'); return r; }
    return { view: 'main' };
};
function env(hash = '', state = null) {
    const H = { state, calls: [],
        pushState(s, _t, u) { this.calls.push(['push', s, u]); this.state = s; if (u) L.hash = u.includes('#') ? '#' + u.split('#')[1] : ''; },
        replaceState(s, _t, u) { this.calls.push(['replace', s, u]); this.state = s; if (u) L.hash = u.includes('#') ? '#' + u.split('#')[1] : ''; },
        go(n) { this.calls.push(['go', n]); }, back() { this.calls.push(['back']); } };
    const L = { pathname: '/index.html', search: '', hash };
    const D = { querySelector: () => null, body: { classList: { contains: () => false } } };
    return { H, L, D };
}
const last = (H) => H.calls[H.calls.length - 1];

describe('createNav: 書き手 (UI 入力 → 履歴)', () => {
    it('boot: 新しいセッションは現在のエントリに写しを replace で書く', () => {
        const { H, L, D } = env('#/bookshelf/all');
        const nav = N.createNav(null, { history: H, location: L, document: D, parse });
        expect(nav.boot()).toEqual({ op: 'replace' });
        expect(last(H)[0]).toBe('replace');
        expect(H.state).toBeNull(); // 段の無いエントリは旧と同じく state=null (E2E「行き先の無い段が残らない」の判定)
        expect(nav.state.route).toEqual({ view: 'bookshelf', slug: 'all' });
    });
    it('× で閉じた直後に別の面を開く: 閉じた段を新しい面へ引き継ぐ (push→replace・go は出ない)', async () => {
        const { H, L, D } = env('');
        const nav = N.createNav(null, { history: H, location: L, document: D, parse });
        nav.boot(); nav.open('drawer', null, () => true); H.calls.length = 0;
        nav.close('drawer');
        expect(nav.open('settings-modal', null, () => true)).toEqual({ op: 'replace', reused: true });
        await Promise.resolve();
        expect(H.calls.map((c) => c[0])).toEqual(['replace']); expect(H.state.bsModal).toBe('settings-modal'); expect(H.state.d).toBe(1);
    });
    it('面を開く: push (旧キー bsModal/d/extra も書く)', () => {
        const { H, L, D } = env('');
        const nav = N.createNav(null, { history: H, location: L, document: D, parse });
        nav.boot(); H.calls.length = 0;
        const close = () => true;
        expect(nav.open('settings-modal', { cat: 'sync' }, close).op).toBe('push');
        expect(last(H)[0]).toBe('push'); expect(H.state.bsModal).toBe('settings-modal'); expect(H.state.d).toBe(1); expect(H.state.cat).toBe('sync');
        expect(H.state.nav.faces).toEqual([{ id: 'settings-modal', extra: { cat: 'sync' } }]);
        expect(nav.facesCompat[0].close).toBe(close);
    });
    it('× で閉じる (route 不変) は go(-1)。着地の popstate は写しが同じなので何もしない', async () => {
        const { H, L, D } = env('');
        const nav = N.createNav(null, { history: H, location: L, document: D, parse });
        nav.boot(); const baseState = H.state;
        nav.open('drawer', null, () => true);
        H.calls.length = 0;
        expect(nav.close('drawer').op).toBe('go');
        await Promise.resolve(); // go は microtask でまとめて1回
        expect(last(H)).toEqual(['go', -1]);
        H.calls.length = 0;
        const r = await nav.onPopstate({ state: baseState });
        expect(r.landed).toBe(true); expect(r.diff.close).toEqual([]); expect(r.diff.open).toEqual([]);
        expect(H.calls).toEqual([]); expect(nav.state.faces).toEqual([]);
    });
    it('本を開く: push 1回で URL は #book/asin?from=・faces に book-detail。編集モードの切替は replace で写しを更新', () => {
        const { H, L, D } = env('#/bookshelf/all');
        const nav = N.createNav(null, { history: H, location: L, document: D, parse });
        nav.boot(); H.calls.length = 0;
        expect(nav.openBook('B01', false, 'all', { close: () => true }).op).toBe('push');
        expect(last(H)[2]).toBe('/index.html#book/B01?from=all'); expect(H.state.nav.faces.map((f) => f.id)).toEqual(['book-detail']);
        H.calls.length = 0;
        expect(nav.openBook('B01', true, 'all').op).toBe('replace');
        expect(H.state.nav.book).toEqual({ asin: 'B01', edit: true });
        H.calls.length = 0;
        expect(nav.closeBook({ view: 'bookshelf', slug: 'all' }).op).toBe('replace');
        expect(last(H)[2]).toBe('/index.html#/bookshelf/all'); expect(H.state).toBeNull(); expect(nav.state.book).toBeNull();
    });
    it('ドロワーを開いたままホームへ: overlay を外して replace (深さ不変)', () => {
        const { H, L, D } = env('#/bookshelf/all');
        const nav = N.createNav(null, { history: H, location: L, document: D, parse });
        nav.boot(); nav.open('drawer', null, () => true); H.calls.length = 0;
        expect(nav.navigate({ view: 'main' }).op).toBe('replace');
        expect(last(H)[2]).toBe('/index.html'); expect(H.state).toBeNull(); expect(nav.state.faces).toEqual([]);
    });
});

describe('createNav: 本を選択している状態の段 (イシュー#1125)', () => {
    const mk = (o = {}) => { const e = env('#/bookshelf/all'); const nav = N.createNav(null, { history: e.H, location: e.L, document: e.D, parse, ...o }); nav.boot(); return { ...e, nav }; };
    it('引き出しを閉じた直後に別の本棚へ移る: 戻りの予約を打ち消し、go は出ない', async () => {
        const { H, nav } = mk();
        nav.open('bulk-bar', null, () => true); nav.open('drawer', null, () => true);
        H.calls.length = 0;
        nav.close('drawer');
        expect(nav.navigate({ view: 'bookshelf', slug: 'novel' })).toEqual({ op: 'replace', reused: true });
        expect(nav.open('bulk-bar', null, () => true).op).toBe('push');
        await Promise.resolve();
        expect(H.calls.map((c) => c[0])).toEqual(['replace', 'push']);
        expect(H.state.nav.route).toEqual({ view: 'bookshelf', slug: 'novel' });
        expect(H.state.nav.faces).toEqual([{ id: 'bulk-bar', extra: null }]);
    });
    it('着地が終わってから1回だけ知らせる (写しを採用した後に呼ぶ)', async () => {
        const seen = [];
        const { H, nav } = mk({ onSettled: () => seen.push(nav.state.faces.map((f) => f.id)) });
        const base = H.state;
        nav.open('bulk-bar', null, () => true);
        await nav.onPopstate({ state: base });
        expect(seen).toEqual([[]]);
    });
});

describe('createNav: 聞き手 (popstate → 着地した写しに合わせる)', () => {
    it('戻るで面を閉じる: closer が fromHistory で呼ばれ、写しをそのまま採用', async () => {
        const { H, L, D } = env('');
        const calls = [];
        const nav = N.createNav(null, { history: H, location: L, document: D, parse });
        nav.boot(); const base = H.state;
        nav.open('settings-modal', null, (o) => { calls.push(o); return true; });
        nav.open('settings-cat', { cat: 'x' }, (o) => { calls.push(o); return true; });
        H.calls.length = 0;
        const r = await nav.onPopstate({ state: base });
        expect(r.landed).toBe(true);
        expect(calls).toEqual([{ fromHistory: true }, { fromHistory: true }]);
        expect(nav.state.faces).toEqual([]); expect(H.calls).toEqual([]);
    });
    it('閉じるのを拒んだ (close が false) ら、今の写しを積み直して「まだ開いている」に揃える', async () => {
        const { H, L, D } = env('');
        const nav = N.createNav(null, { history: H, location: L, document: D, parse });
        nav.boot(); const base = H.state;
        nav.open('report-modal', { bsKey: 'k' }, () => false);
        H.calls.length = 0;
        const r = await nav.onPopstate({ state: base });
        expect(r).toMatchObject({ landed: false, reason: 'close-refused', id: 'report-modal' });
        expect(last(H)[0]).toBe('push'); expect(H.state.nav.faces.map((f) => f.id)).toEqual(['report-modal']); expect(H.state.bsKey).toBe('k');
        expect(nav.state.faces.map((f) => f.id)).toEqual(['report-modal']);
    });
    it('進むで面を開き直す: reopen 表を extra 付きで呼ぶ。表に無い面は back()', async () => {
        const { H, L, D } = env('');
        const reopened = [];
        const nav = N.createNav(null, { history: H, location: L, document: D, parse, reopeners: { 'book-memo-modal': (extra) => { reopened.push(extra); } } });
        nav.boot();
        const snap = N.snapshot({ view: 'main', route: { view: 'main' }, book: null, faces: [{ id: 'book-memo-modal', extra: { asin: 'A' } }], source: 'ui' }, 5);
        const r = await nav.onPopstate({ state: N.historyState(snap) });
        expect(r.landed).toBe(true); expect(reopened).toEqual([{ asin: 'A' }]);
        expect(nav.state.faces).toEqual([{ id: 'book-memo-modal', extra: { asin: 'A' }, close: null }]); expect(nav.seq).toBe(5);
        const snap2 = N.snapshot({ view: 'main', route: { view: 'main' }, book: null, faces: [{ id: 'book-memo-modal', extra: { asin: 'A' } }, { id: 'unknown-face' }], source: 'ui' }, 6);
        H.calls.length = 0;
        const r2 = await nav.onPopstate({ state: N.historyState(snap2) });
        expect(r2).toMatchObject({ landed: false, reason: 'no-reopener' }); expect(last(H)).toEqual(['back']);
    });
    it('route/book が違えば onLanded(写し, {animate:false}) に画面を任せる。state 無し (アドレスバー編集) は hash から', async () => {
        const { H, L, D } = env('#/bookshelf/all');
        const landed = [];
        const nav = N.createNav(null, { history: H, location: L, document: D, parse, onLanded: (snap, m) => { landed.push([snap.route, m.animate]); } });
        nav.boot();
        L.hash = '#book/B02';
        const r = await nav.onPopstate({ state: null });
        expect(r.landed).toBe(true); expect(landed).toEqual([[{ view: 'book', asin: 'B02' }, false]]);
        expect(nav.state.route).toEqual({ view: 'book', asin: 'B02' }); expect(nav.state.book).toEqual({ asin: 'B02', edit: false });
    });
});

describe('createNav: boot と再読込 (D06 互換)', () => {
    it('再読込で段が残っていれば go(-段数)・本詳細1段+#book は採用', () => {
        const s1 = N.historyState(N.snapshot({ view: 'main', route: { view: 'main' }, book: null, faces: [{ id: 'drawer' }, { id: 'settings-modal' }], source: 'ui' }, 3));
        let e = env('', s1);
        let nav = N.createNav(null, { history: e.H, location: e.L, document: e.D, parse });
        expect(nav.boot()).toEqual({ op: 'go', n: -2 });
        const s2 = N.historyState(N.snapshot({ view: 'bookshelf', route: { view: 'book', asin: 'B01' }, book: { asin: 'B01', edit: true }, faces: [{ id: 'book-detail' }], source: 'ui' }, 4));
        e = env('#book/B01', s2);
        nav = N.createNav(null, { history: e.H, location: e.L, document: e.D, parse });
        expect(nav.boot()).toEqual({ op: 'adopt' });
        expect(nav.state.faces.map((f) => f.id)).toEqual(['book-detail']); expect(last(e.H)[0]).toBe('replace');
    });
    it('旧形式のエントリ (nav 無し・d あり) でも段を畳む', () => {
        const e = env('', { bsModal: 'settings-modal', d: 1 });
        const nav = N.createNav(null, { history: e.H, location: e.L, document: e.D, parse });
        expect(nav.boot()).toEqual({ op: 'go', n: -1 });
    });
});

// イシュー#892: go の行き先を出した時点で決め、着地の popstate は後から届く history (WebKit・Chromium で実測した形)。
// land() で着地させ、届いた state で nav.onPopstate を呼ぶ = 経路は apply → _scheduleGo → H.go → onPopstate
function lateEnv(hash = '') {
    const L = { pathname: '/index.html', search: '', hash };
    const H = { entries: [{ state: null, hash }], idx: 0, pending: null, calls: [],
        get state() { return this.entries[this.idx].state; },
        pushState(s, _t, u) { this.calls.push(['push', s, u]); this.entries.splice(this.idx + 1); this.entries.push({ state: s, hash: u.includes('#') ? '#' + u.split('#')[1] : '' }); this.idx++; L.hash = this.entries[this.idx].hash; },
        replaceState(s, _t, u) { this.calls.push(['replace', s, u]); this.entries[this.idx] = { state: s, hash: u.includes('#') ? '#' + u.split('#')[1] : '' }; L.hash = this.entries[this.idx].hash; },
        go(n) { this.calls.push(['go', n]); this.pending = this.idx + n; },
        back() { this.go(-1); }, forward() { this.go(1); },
        land() { this.idx = this.pending; this.pending = null; L.hash = this.entries[this.idx].hash; return { state: this.entries[this.idx].state }; } };
    const D = { querySelector: () => null, body: { classList: { contains: () => false } } };
    return { H, L, D };
}
const parse892 = (h) => (h === '#/publish' ? { view: 'publish' } : parse(h));
const tick = () => new Promise((r) => setTimeout(r, 0));

describe('createNav: 遅れて届く自分の go の着地 (イシュー#892)', () => {
    function setup(hash = '') {
        const { H, L, D } = lateEnv(hash);
        const closed = [], reopened = [];
        const nav = N.createNav(null, { history: H, location: L, document: D, parse: parse892, reopeners: { 'publish-pages-modal': () => { reopened.push(1); nav.openRoute('publish-pages-modal', null, closer, { view: 'publish' }, { source: 'history' }); } } });
        const closer = (o) => { closed.push(o); return true; };
        nav.boot();
        return { H, L, nav, closed, reopened, closer };
    }
    it('(i) 閉じる→go→(着地の前に) 開き直す push→着地: 面を閉じず、今の写しを着地点に積み直す', async () => {
        const { H, L, nav, closed, closer } = setup();
        nav.openRoute('publish-pages-modal', null, closer, { view: 'publish' });
        expect(H.idx).toBe(1);
        expect(nav.closePublish({ view: 'main' }).op).toBe('go');
        await tick(); // go は microtask で出る (行き先 = ホームの idx 0 はここで決まる)
        expect(nav.openRoute('publish-pages-modal', null, closer, { view: 'publish' }).op).toBe('push');
        expect(H.idx).toBe(2);
        const r = await nav.onPopstate(H.land()); // ホーム (state null) へ遅れて着地
        expect(r).toMatchObject({ landed: true, staleGo: true });
        expect(closed).toEqual([]);
        expect(nav.state.faces.map((f) => f.id)).toEqual(['publish-pages-modal']);
        expect(H.idx).toBe(1); expect(H.entries.length).toBe(2); // ホームの上に今の一覧の段が1つだけ (二重にならない)
        expect(H.state.nav.faces.map((f) => f.id)).toEqual(['publish-pages-modal']); expect(L.hash).toBe('#/publish');
        expect(nav.log[nav.log.length - 1]).toMatchObject({ type: 'popstate', op: 'stale-go' });
    });
    it('(ii) 着地が push より前 (今の普通の順) は今までどおり: 着地は何もしない・開き直しは push', async () => {
        const { H, nav, closed, closer } = setup();
        nav.openRoute('publish-pages-modal', null, closer, { view: 'publish' });
        nav.closePublish({ view: 'main' });
        await tick();
        const r = await nav.onPopstate(H.land());
        expect(r.staleGo).toBeUndefined(); expect(r.same).toBe(true);
        expect(closed).toEqual([]);
        expect(nav.openRoute('publish-pages-modal', null, closer, { view: 'publish' }).op).toBe('push');
        expect(H.idx).toBe(1); expect(nav._goInFlight).toBeNull();
    });
    it('(iii) 印は1回で消える: 積み直した後の利用者の戻るは普通に面を閉じ、進むで開き直す', async () => {
        const { H, L, nav, closed, reopened, closer } = setup();
        nav.openRoute('publish-pages-modal', null, closer, { view: 'publish' });
        nav.closePublish({ view: 'main' });
        await tick();
        nav.openRoute('publish-pages-modal', null, closer, { view: 'publish' });
        await nav.onPopstate(H.land());
        expect(nav._goInFlight).toBeNull();
        H.back();
        const r = await nav.onPopstate(H.land());
        expect(r.staleGo).toBeUndefined();
        expect(closed).toEqual([{ fromHistory: true }]); expect(nav.state.faces).toEqual([]); expect(L.hash).toBe('');
        H.forward();
        await nav.onPopstate(H.land());
        expect(reopened).toEqual([1]); expect(nav.state.faces.map((f) => f.id)).toEqual(['publish-pages-modal']);
    });
    it('(iv) #568 の着地の面を閉じた go (_replaceAfterGo) に開き直しが割り込んだ: 着地点を閉じた後の写しで上書きしてから積む', async () => {
        const { H, L, nav, closed, closer } = setup('#/publish'); // 直リンクの着地 (#/publish・段なし)
        expect(nav.openRoute('publish-pages-modal', null, closer, { view: 'publish' }).op).toBe('replace'); // 着地エントリを面の段にする
        nav.open('art-viewing', null, closer); // その上に1段
        expect(H.idx).toBe(1);
        expect(nav.closePublish({ view: 'publish' }).op).toBe('go');
        expect(nav._replaceAfterGo).toBe(true);
        await tick();
        nav.openRoute('publish-pages-modal', null, closer, { view: 'publish' });
        const r = await nav.onPopstate(H.land()); // 着地の面のエントリ (idx 0) へ遅れて着地
        expect(r).toMatchObject({ staleGo: true });
        expect(closed).toEqual([]); expect(nav._replaceAfterGo).toBe(false);
        expect(H.entries[0].state).toBeNull(); expect(H.entries[0].hash).toBe(''); // 閉じた後の写し (ret = ホーム) で上書き = 戻るで着地の面が開き直らない
        expect(H.idx).toBe(1); expect(H.entries.length).toBe(2);
        expect(H.state.nav.faces.map((f) => f.id)).toEqual(['publish-pages-modal']); expect(L.hash).toBe('#/publish');
        expect(H.calls.filter((c) => c[0] === 'go').length).toBe(1); // 'back' の続けての go(-1) は出さない
    });
    it('着地点が go を出した時の写しと違えば自分の go ではない = 今までどおり差分で閉じる', async () => {
        const { H, nav, closed, closer } = setup();
        nav.open('settings-modal', null, closer);
        nav.open('settings-cat', { cat: 'x' }, closer);
        nav.close('settings-cat');
        await tick();
        nav.open('icon-picker-modal', null, closer);
        H.pending = 0; // 行き先が別のエントリ (ホーム) だった
        await nav.onPopstate(H.land());
        expect(closed.length).toBe(2); expect(nav.state.faces).toEqual([]);
    });
});

// イシュー#1165: 今の面の上に積む行き先 (landOver) へ hash を手で替えた時
describe('createNav: hash を替えて、今の面の上に1つだけ積む (landOver)', () => {
    for (const over of [null, 'plugins-page']) {
        it(over ? '面を閉じずに1つ足し、着いたエントリに写しを書く' : 'landOver が null なら今までどおり面を閉じる', async () => {
            const { H, L, D } = env('');
            const closed = [], opened = [];
            const nav = N.createNav(null, { history: H, location: L, document: D, parse, landOver: () => over, reopeners: (id) => () => { opened.push(id); } });
            nav.boot();
            nav.open('settings-modal', null, () => { closed.push('settings-modal'); return true; });
            H.state = null; L.hash = '#/bookshelf/all'; H.calls.length = 0; // 手で替えた hash = 段の無い新しいエントリ
            await nav.onPopstate({ state: null });
            expect(closed).toEqual(over ? [] : ['settings-modal']);
            expect(opened).toEqual(over ? [over] : []);
            expect(nav.state.faces.map((f) => f.id)).toEqual(over ? ['settings-modal', over] : []);
            expect(H.calls.map((c) => c[0])).toEqual(over ? ['replace'] : []);
            if (over) expect(H.state.nav.faces.map((f) => f.id)).toEqual(['settings-modal', over]);
        });
    }
});

// イシュー#1110: アプリの最初のエントリより前 (アプリの外) へ戻らない
const parse1110 = (h) => (h === '#/settings' ? { view: 'settings' } : h === '#/plugins' ? { view: 'plugins' } : parse892(h));
const landedState = (view, faces, seq = 3) => N.historyState(N.snapshot({ view: 'main', route: { view }, book: null, faces, source: 'ui' }, seq));
describe('createNav: 直に開いた本と、着地の面の読み直し (イシュー#1110)', () => {
    it('直に開いた本: 今のエントリに book-detail の段と最初のエントリの印を書く。閉じる・積むと印は付いていない', () => {
        const { H, L, D } = env('#book/B01?from=x');
        const nav = N.createNav(null, { history: H, location: L, document: D, parse: parse1110 });
        expect(nav.boot()).toEqual({ op: 'replace', first: true });
        expect(H.calls.map((c) => c[0])).toEqual(['replace']);
        expect(H.state.nav.faces.map((f) => f.id)).toEqual(['book-detail']);
        expect(nav.atFirstEntry()).toBe(true);
        nav.openBook('B01', true, 'x'); // 編集への切り替えは同じエントリの書き換え = 印を引き継ぐ
        expect(last(H)[0]).toBe('replace'); expect(nav.atFirstEntry()).toBe(true);
        nav.open('book-memo-modal', null, () => true); // 上に積んだエントリは最初ではない
        expect(last(H)[0]).toBe('push'); expect(nav.atFirstEntry()).toBe(false);
        const e = env('#/bookshelf/all');
        const nav2 = N.createNav(null, { history: e.H, location: e.L, document: e.D, parse: parse1110 });
        nav2.boot(); nav2.openBook('B01', false, 'all', { close: () => true });
        expect(nav2.atFirstEntry()).toBe(false); // アプリの中で開いた本
    });
    it('着地の面が最初のエントリの時は、読み直しで段の数より1つ少なく戻る。前の画面が在る時とふつうの段は段の数だけ', () => {
        const boot = (faces) => {
            const e = env('#/publish', landedState('publish', faces));
            return N.createNav(null, { history: e.H, location: e.L, document: e.D, parse: parse1110 }).boot();
        };
        const land = { id: 'publish-pages-modal', landed: true, ret: { view: 'main' } };
        expect(boot([{ ...land, back: false }])).toEqual({ op: 'replace' });                              // go を出さない
        expect(boot([{ ...land, back: false }, { id: 'art-viewing' }])).toEqual({ op: 'go', n: -1 });      // 最初のエントリで止まる
        expect(boot([{ ...land, back: true }])).toEqual({ op: 'go', n: -1 });
        expect(boot([{ id: 'publish-pages-modal' }, { id: 'art-viewing' }])).toEqual({ op: 'go', n: -2 });
    });
    it('keepOnReload が真なら、履歴に触らず写しの面をそのまま採用する。偽なら今までどおり', () => {
        const faces = [{ id: 'settings-modal', landed: true, ret: { view: 'main' }, back: false }, { id: 'settings-cat', extra: { cat: 'account-section' } }];
        const asked = [];
        const run = (keep) => {
            const e = env('#/settings', landedState('settings', faces, 7));
            const nav = N.createNav(null, { history: e.H, location: e.L, document: e.D, parse: parse1110, keepOnReload: (snap, m) => { asked.push([snap.faces.length, m.first]); return keep; } });
            return { r: nav.boot(), nav, H: e.H };
        };
        const a = run(true);
        expect(a.r).toEqual({ op: 'adopt', keep: true }); expect(a.H.calls).toEqual([]);
        expect(a.nav.state.faces.map((f) => [f.id, !!f.landed])).toEqual([['settings-modal', true], ['settings-cat', false]]);
        expect(a.nav.state.faces[1].extra).toEqual({ cat: 'account-section' }); expect(a.nav.seq).toBe(7);
        expect(run(false).r).toEqual({ op: 'go', n: -1 });
        expect(asked).toEqual([[2, true], [2, true]]);
    });
    it('URL を替えて入ったプラグイン: 着地の中で開いた設定とプラグインの2つの段が残り、戻るで1つずつ閉じる', async () => {
        const { H, L, D } = lateEnv('#/bookshelf/all');
        const closed = [];
        const nav = N.createNav(null, { history: H, location: L, document: D, parse: parse1110, onLanded: (snap) => {
            if (snap.route.view !== 'plugins') return;
            nav.openRoute('settings-modal', null, () => { closed.push('settings-modal'); return true; }, { view: 'settings' });
            nav.openRoute('plugins-page', null, () => { closed.push('plugins-page'); return true; }, { view: 'plugins' });
        } });
        nav.boot();
        H.entries.push({ state: null, hash: '#/plugins' }); H.idx = 1; L.hash = '#/plugins'; // アドレスバーで URL を替えた形
        await nav.onPopstate({ state: null });
        expect(nav.state.faces.map((f) => f.id)).toEqual(['settings-modal', 'plugins-page']);
        expect(nav.state.route).toEqual({ view: 'plugins' }); expect(L.hash).toBe('#/plugins');
        H.back(); await nav.onPopstate(H.land());
        expect(closed).toEqual(['plugins-page']); expect(nav.state.faces.map((f) => f.id)).toEqual(['settings-modal']); expect(L.hash).toBe('#/settings');
        H.back(); await nav.onPopstate(H.land());
        expect(closed).toEqual(['plugins-page', 'settings-modal']); expect(nav.state.faces).toEqual([]); expect(L.hash).toBe('#/bookshelf/all');
    });
    it('イシュー#1165: プラグイン1件の段は、親のページ・設定を閉じる時に一緒に畳む。写しに旧い窓の段が在っても例外にならない', async () => {
        const open3 = () => {
            const { H, L, D } = lateEnv('#/bookshelf/all');
            const nav = N.createNav(null, { history: H, location: L, document: D, parse: parse1110, reopeners: () => null });
            nav.boot();
            nav.openRoute('settings-modal', null, () => true, { view: 'settings' });
            nav.openRoute('plugins-page', null, () => true, { view: 'plugins' });
            nav.open('plugin-page', { pluginId: 'x' }, () => true);
            return { nav, H };
        };
        const ids = (nav) => nav.state.faces.map((f) => f.id);
        const a = open3();
        expect(ids(a.nav)).toEqual(['settings-modal', 'plugins-page', 'plugin-page']);
        a.nav.closeFace('plugins-page', { view: 'settings' }, { unwind: true, also: ['plugin-page'] });
        expect(ids(a.nav)).toEqual(['settings-modal']);
        const b = open3();
        b.nav.closeSettings({ view: 'main' });
        expect(ids(b.nav)).toEqual([]);
        // 旧い窓の id の段へ「進む」で着いた形: 開き手が無い id は飛ばす
        const c = open3();
        const old = { nav: { v: 1, seq: 9, route: { view: 'plugins' }, book: null, view: 'main', faces: [{ id: 'settings-modal' }, { id: 'plugins-page' }, { id: 'plugin-settings-modal', extra: { pluginId: 'x' } }] } };
        await expect(c.nav.onPopstate({ state: old })).resolves.toBeTruthy();
    });
});

// イシュー#1128: 前の自分の go が着地するまで、次の go を出さない (js/nav-state.js の _awaitingLanding・GO_LANDING_MS)
describe('createNav: 閉じた戻るの着地の前に、続けて閉じる (イシュー#1128)', () => {
    // 時計は偽物: advance(ms) で進めた分だけ、時刻の来たタイマーが動く
    function fakeClock() {
        let t = 0, seq = 0; const timers = new Map();
        return {
            now: () => t,
            setTimeout: (fn, ms) => { timers.set(++seq, { at: t + ms, fn }); return seq; },
            clearTimeout: (id) => { timers.delete(id); },
            advance(ms) { t += ms; for (const [id, x] of [...timers]) if (x.at <= t) { timers.delete(id); x.fn(); } },
            get size() { return timers.size; }
        };
    }
    function setup() {
        const { H, L, D } = lateEnv('');
        const clock = fakeClock(), closed = [], reopened = [];
        const nav = N.createNav(null, { history: H, location: L, document: D, parse: parse1110, reopeners: (id) => () => { reopened.push(id); }, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
        const closer = (id) => () => { closed.push(id); return true; };
        nav.boot();
        nav.openRoute('settings-modal', null, closer('settings-modal'), { view: 'settings' });
        nav.open('settings-cat', { cat: 'library-section' }, closer('settings-cat'));
        nav.open('add-book-modal', null, closer('add-book-modal'));
        expect(H.idx).toBe(3);
        return { H, L, nav, clock, closed, reopened, closer };
    }
    const gos = (H) => H.calls.filter((c) => c[0] === 'go').map((c) => c[1]);
    const ids = (nav) => nav.state.faces.map((f) => f.id);
    const landAll = async (H, nav) => { for (let i = 0; i < 6 && H.pending !== null; i++) { await nav.onPopstate(H.land()); await tick(); } };

    it('上の面を閉じ、着地の前に親ごと閉じる: 2つ目の go は着地してから出て、設定を開き直さない', async () => {
        const { H, L, nav, clock, closed, reopened } = setup();
        nav.close('add-book-modal'); await tick();
        nav.closeSettings({ view: 'main' }); await tick();
        expect(gos(H)).toEqual([-1]); // まだ1つ目だけ
        await nav.onPopstate(H.land());
        expect(gos(H)).toEqual([-1, -2]);
        await nav.onPopstate(H.land());
        expect(H.idx).toBe(0); expect(L.hash).toBe(''); expect(ids(nav)).toEqual([]);
        expect(closed).toEqual([]); expect(reopened).toEqual([]); // 閉じ手・開き手を呼ばない = 画面を触らない
        clock.advance(10_000); await tick();
        expect(gos(H)).toEqual([-1, -2]); expect(clock.size).toBe(0); // 着地が来たので、上限のタイマーは残らない
    });
    it('着地の前に別の面を開く・開いて閉じる: 今の面だけが残り、戻りすぎない', async () => {
        const a = setup();
        a.nav.close('add-book-modal'); await tick(); a.nav.closeSettings({ view: 'main' }); await tick();
        a.nav.open('command-palette', null, a.closer('command-palette')); await tick();
        await landAll(a.H, a.nav);
        expect(ids(a.nav)).toEqual(['command-palette']); expect(a.closed).toEqual([]); expect(a.reopened).toEqual([]);
        expect(a.H.idx).toBe(1); expect(a.H.entries[0].state).toBeNull(); expect(a.H.state.nav.faces.map((f) => f.id)).toEqual(['command-palette']);
        a.H.back(); await a.nav.onPopstate(a.H.land()); // 戻る1回で閉じてホーム
        expect(a.closed).toEqual(['command-palette']); expect(ids(a.nav)).toEqual([]); expect(a.H.idx).toBe(0);
        // 1つ目の go の着地の前に、別の面を開いて閉じる: 積んだ段は着地で消えているので、続きの go は出さない
        const b = setup();
        b.nav.close('add-book-modal'); await tick();
        b.nav.open('command-palette', null, b.closer('command-palette')); b.nav.close('command-palette'); await tick();
        await landAll(b.H, b.nav);
        expect(gos(b.H)).toEqual([-1]); expect(b.H.idx).toBe(2); expect(ids(b.nav)).toEqual(['settings-modal', 'settings-cat']);
        expect(b.closed).toEqual([]); expect(b.reopened).toEqual([]); expect(b.nav.goPending()).toBe(false);
        // 開く方が1つ多い時は、着地点の上に今の面を1段だけ積み直す
        const c = setup();
        c.nav.close('add-book-modal'); await tick();
        c.nav.open('command-palette', null, c.closer('command-palette')); c.nav.open('icon-picker', null, c.closer('icon-picker')); c.nav.close('icon-picker'); await tick();
        await landAll(c.H, c.nav);
        expect(gos(c.H)).toEqual([-1]); expect(c.H.idx).toBe(3); expect(c.H.entries.length).toBe(4);
        expect(ids(c.nav)).toEqual(['settings-modal', 'settings-cat', 'command-palette']); expect(c.closed).toEqual([]);
    });
    it('着地が来ないまま上限を過ぎたら、次の操作をしなくても続きの go が1回だけ出る。その後 goPending は偽になる', async () => {
        const { H, nav, clock } = setup();
        nav.close('add-book-modal'); await tick();
        clock.advance(1000);
        nav.closeSettings({ view: 'main' }); await tick();
        clock.advance(1999); expect(gos(H)).toEqual([-1]); expect(nav.goPending()).toBe(true);
        clock.advance(1); expect(gos(H)).toEqual([-1, -2]); expect(nav.goPending()).toBe(true); // 上限の時刻に出る (続きの着地待ち)
        clock.advance(2999); expect(nav.goPending()).toBe(true);
        clock.advance(1); expect(nav.goPending()).toBe(false);
        clock.advance(10_000); await tick();
        expect(gos(H)).toEqual([-1, -2]); expect(clock.size).toBe(0);
    });
    it('goPending: 閉じた時から着地までが真。閉じていない時・着地の後・着地が来ないまま上限を過ぎた後は偽', async () => {
        const { H, nav, clock } = setup();
        expect(nav.goPending()).toBe(false);
        nav.close('add-book-modal'); expect(nav.goPending()).toBe(true); // go を出す前 (microtask の前) から
        await tick(); expect(nav.goPending()).toBe(true);
        await nav.onPopstate(H.land()); expect(nav.goPending()).toBe(false);
        nav.close('settings-cat'); await tick(); expect(nav.goPending()).toBe(true);
        clock.advance(2999); expect(nav.goPending()).toBe(true);
        clock.advance(1); expect(nav.goPending()).toBe(false);
    });
});
