// NavState — 「今どの画面を開いているか」の台帳 (イシュー#359 案A・段階②=影モード)
//
// 段階② (このファイルの今の役割): 旧実装 (hash / history.state / _modalHistStack / body class) は一切変えず、
// 既存の書き手をラップして「入力」だけをここへ流し、純関数 reduce で次の状態を作る。遷移のたびに
// queueMicrotask で旧実装の実際の状態と突き合わせ、ずれを window.__navShadow.diffs に積む (console.warn 1行)。
// 画面・履歴への副作用は無い。ON の条件: E2E (navigator.webdriver) か localStorage.navShadow === '1'。
// 段階③で project.history が履歴の唯一の書き手になり、段階④で project.screen が画面の差分適用の元になる。
//
// 状態:
//   { view: 'main'|'bookshelf',           // body の app-view-* (画面の土台)
//     route: {view, slug?, asin?, from?}, // URL (hash) が指す行き先 = router.parse の形
//     book: {asin, edit}|null,            // 本詳細 (右ペイン/シート) が開いているか
//     faces: [{id, extra}],               // 履歴に段を積んでいる面 (旧 _modalHistStack と同じ順序)
//     source: 'ui'|'history'|'boot' }     // 直前の入力の由来
//
// 入力 (reduce の第2引数・type で分ける):
//   boot{route,view}  route{route}  view{view}  openBook{asin,edit}  closeBook  open{id,extra}  close{id}
//   adopt (本詳細を faces の末尾へ付け替え)  rename{from,to} (記事面の段の引き継ぎ)
(function () {
    'use strict';

    const EMPTY = Object.freeze({ view: 'main', route: { view: 'main' }, book: null, faces: [], source: 'boot' });

    // route を比較できる形に正規化する (undefined を落とし、キー順を固定)
    function canonRoute(r) {
        if (!r || !r.view) return { view: 'main' };
        const o = { view: r.view };
        if (r.view === 'bookshelf' && r.slug) o.slug = r.slug;
        if (r.view === 'book') { if (r.asin) o.asin = r.asin; if (r.from) o.from = r.from; }
        if (r.view === 'publish' && r.id) o.id = r.id; // イシュー#468: #/publish/<id> (新規記事は仮id)
        return o;
    }

    function reduce(state, input) {
        const s = state || EMPTY;
        const source = input.source || s.source;
        switch (input.type) {
            case 'boot':
                return { ...s, route: canonRoute(input.route), view: input.view || s.view, source: 'boot' };
            case 'route':
                return { ...s, route: canonRoute(input.route), source };
            case 'view':
                // _setBodyView('main') は本詳細のピン留めも外す (旧実装 L5517-5519) = 旧挙動を正とする
                return { ...s, view: input.view, book: input.view === 'main' ? null : s.book, source };
            case 'openBook':
                return { ...s, book: { asin: input.asin || null, edit: !!input.edit }, source };
            case 'closeBook':
                return { ...s, book: null, source };
            case 'open':
                if (s.faces.some((f) => f.id === input.id)) return s; // 二重オープンで積み増さない (旧 L12299)
                return { ...s, faces: [...s.faces, { id: input.id, extra: input.extra || null }], source };
            case 'close': {
                const i = s.faces.findIndex((f) => f.id === input.id);
                if (i === -1) return s;
                const faces = s.faces.slice(); faces.splice(i, 1);
                return { ...s, faces, source };
            }
            case 'adopt': {
                const faces = s.faces.filter((f) => f.id !== 'book-detail');
                faces.push({ id: 'book-detail', extra: null });
                return { ...s, faces, source };
            }
            case 'rename': {
                const i = s.faces.findIndex((f) => f.id === input.from);
                if (i === -1) return s;
                const faces = s.faces.slice(); faces[i] = { ...faces[i], id: input.to };
                return { ...s, faces, source };
            }
            default:
                return s;
        }
    }

    function formatRoute(r) {
        const c = canonRoute(r);
        if (c.view === 'bookshelf' && c.slug) return `#/bookshelf/${encodeURIComponent(c.slug)}`;
        if (c.view === 'book' && c.asin) return `#book/${encodeURIComponent(c.asin)}${c.from ? `?from=${encodeURIComponent(c.from)}` : ''}`;
        // イシュー#468: 公開にURLを持たせる(#/settingsは見送り→イシュー#494で対応)
        if (c.view === 'publish') return c.id ? `#/publish/${encodeURIComponent(c.id)}` : '#/publish';
        if (c.view === 'settings') return '#/settings'; // イシュー#494: 本体設定モーダル
        if (c.view === 'shelves') return '#/shelves'; // イシュー#1114: 本棚管理のページ
        if (c.view === 'import') return '#/import'; // イシュー#1180: 本を取り込むページ
        if (c.view === 'plugins') return '#/plugins'; // イシュー#943: プラグインの専用ページ
        return '';
    }

    const project = {
        // 履歴の写し: 期待する hash と、履歴に段を積んでいる面の並び
        history(state) { return { hash: formatRoute(state.route), faces: state.faces.map((f) => f.id) }; },
        // 画面の写し: body のビュー class と本詳細のピン留め
        screen(state) { return { view: state.view, detailPinned: !!state.book }; },
    };

    // ON: E2E (navigator.webdriver) か localStorage.navShadow==='1'。navShadow==='0' は明示 OFF (E2E でも切れる=計測の対照用)
    function isEnabled() {
        try {
            const v = localStorage.getItem('navShadow');
            if (v === '0') return false;
            return navigator.webdriver === true || v === '1';
        } catch (_) { return false; }
    }

    // 旧実装の書き手をラップして入力を流す。戻り値・副作用は変えない (after は try で包み、失敗は diffs に記す)
    function install(app) {
        if (!app || app.__navShadowInstalled || !isEnabled()) return null;
        app.__navShadowInstalled = true;
        // costMs: dispatch(reduce)+compare に使った合計時間 (影モード自体の費用を直接測る・359-perf が読む)
        const shadow = window.__navShadow = { enabled: true, state: EMPTY, inputs: 0, compares: 0, costMs: 0, diffs: [], log: [], reduce, project };
        let lastPopstateAt = -1e9;
        const sourceNow = () => (performance.now() - lastPopstateAt < 50 ? 'history' : 'ui');
        let queued = false;
        const check = () => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; const t0 = performance.now(); compare(); shadow.compares++; shadow.costMs += performance.now() - t0; }); };
        const dispatch = (input) => {
            const t0 = performance.now();
            if (!input.source) input.source = sourceNow();
            shadow.state = reduce(shadow.state, input);
            shadow.inputs++;
            if (shadow.log.length < 400) shadow.log.push({ n: shadow.inputs, ...input });
            check();
            shadow.costMs += performance.now() - t0;
        };
        const wrap = (obj, name, after) => {
            const orig = obj && obj[name];
            if (typeof orig !== 'function') { shadow.diffs.push({ kind: 'missing', fn: name }); return; }
            obj[name] = function (...args) {
                const r = orig.apply(this, args);
                try { after.call(this, args, r); } catch (e) { shadow.diffs.push({ kind: 'wrap-error', fn: name, err: String(e) }); }
                return r;
            };
        };
        function compare() {
            const s = shadow.state;
            const body = document.body;
            const expected = { route: canonRoute(s.route), faces: project.history(s).faces, view: project.screen(s).view, detailPinned: project.screen(s).detailPinned };
            const actual = {
                route: canonRoute(app.router ? app.router.parse(location.hash) : { view: 'main' }),
                faces: (app._modalHistStack || []).map((e) => e.id),
                view: body.classList.contains('app-view-bookshelf') ? 'bookshelf' : 'main',
                detailPinned: body.classList.contains('book-detail-pinned'),
            };
            const fields = Object.keys(expected).filter((k) => JSON.stringify(expected[k]) !== JSON.stringify(actual[k]));
            if (!fields.length) return;
            const d = { kind: 'diff', n: shadow.inputs, t: Math.round(performance.now()), fields, expected, actual, lastInput: shadow.log[shadow.log.length - 1] || null, width: window.innerWidth };
            shadow.diffs.push(d);
            console.warn('[nav-shadow] diff ' + JSON.stringify(d));
        }

        // 起動時の URL と body を初期状態にする
        const bootView = document.body && document.body.classList.contains('app-view-bookshelf') ? 'bookshelf' : 'main';
        dispatch({ type: 'boot', route: app.router ? app.router.parse(location.hash) : { view: 'main' }, view: bootView, source: 'boot' });
        // 段階③ (nav 接続後) の自己検査: popstate で nav が段を外す/開き直す時は旧関数を通らないので継ぎ目から入力を受ける
        if (app.nav) {
            app.nav.onFaceClosedByHistory = (id) => dispatch({ type: 'close', id, source: 'history' });
            app.nav.onFaceReopenedByHistory = (id, extra) => dispatch({ type: 'open', id, extra: extra || null, source: 'history' });
            // showBookDetail は router を通らず nav.openBook で URL と段を書く → 影にも同じ入力 (route・adopt) を流す
            wrap(app.nav, 'openBook', function (args) {
                dispatch({ type: 'route', route: { view: 'book', asin: args[0], from: args[2] }, source: 'ui' });
                dispatch({ type: 'adopt' });
            });
        }

        // 履歴の由来 (popstate 直後の入力は 'history')。app 側のリスナーより先に登録される capture。
        // 戻る/進むでは、popstate の時点でブラウザが URL を既に書き換えている (hashchange は別タスクで後から来る=
        // 旧実装の2購読者 B11)。台帳は「着地した URL」をここで読む (段階③で popstate だけを購読する形の先取り)。
        window.addEventListener('popstate', () => {
            lastPopstateAt = performance.now();
            if (app.router) dispatch({ type: 'route', route: app.router.parse(location.hash), source: 'history' });
        }, true);

        // --- 履歴の段 (旧 _modalHistStack の書き手) ---
        // 戻るで着地した時、旧 _onModalHistPopstate は st.pop() で段を外してから top.close({fromHistory}) を呼ぶ
        // (_modalHistPop を通らない書き手)。段の close をラップし、同じ順 (外す→閉じる) で入力を流す。
        // close が false を返した時 (破棄確認で「続ける」・保存失敗) は旧実装が段を積み直す (旧 L12365-12368) ので、
        // 同じく open を入力に戻す。積み直しは await 再開後に起きるため、1 microtask 遅らせて順序を合わせる。
        const wrappedCloses = new WeakSet();
        const wrapEntryClose = (entry) => {
            if (!entry || typeof entry.close !== 'function' || wrappedCloses.has(entry.close)) return;
            const orig = entry.close;
            entry.close = function (...a) {
                const id = entry.id;
                const face = shadow.state.faces.find((f) => f.id === id);
                dispatch({ type: 'close', id, source: 'history' });
                const r = orig.apply(this, a);
                const keep = (res) => { if (res === false) queueMicrotask(() => dispatch({ type: 'open', id, extra: face ? face.extra : null, source: 'history' })); return res; };
                return (r && typeof r.then === 'function') ? r.then(keep) : keep(r);
            };
            wrappedCloses.add(entry.close);
        };
        const findEntry = (id) => (app._modalHistStack || []).find((e) => e.id === id);
        wrap(app, '_modalHistPush', function (args) {
            const o = args[2] || {};
            // 面ごとの判定を渡した時だけ見る・無ければいつも積む (Surface.push と同じ)
            if (!o.isMobile || o.isMobile()) { dispatch({ type: 'open', id: args[0], extra: o.extra || null }); wrapEntryClose(findEntry(args[0])); }
        });
        wrap(app, '_modalHistPop', function (args) {
            const o = args[1] || {};
            dispatch({ type: 'close', id: args[0], source: o.fromHistory ? 'history' : undefined });
        });
        wrap(app, '_closeDrawer', function () { dispatch({ type: 'close', id: 'drawer' }); });            // silent は直接 splice (旧 L5615)
        wrap(app, '_closePalette', function () { dispatch({ type: 'close', id: 'command-palette' }); });  // 同上 (旧 L1152)
        wrap(app, '_artHistHandOver', function (args, r) {
            if (r !== true) return;
            dispatch({ type: 'rename', from: args[0], to: args[1] });
            wrapEntryClose(findEntry(args[1])); // close も差し替わる (旧 _artHistHandOver) ので包み直す
        });

        // --- 画面 (body class / 本詳細) ---
        wrap(app, '_setBodyView', function (args) { dispatch({ type: 'view', view: args[0] }); });
        wrap(app, 'showBookDetail', function (args) { dispatch({ type: 'openBook', asin: args[0] && args[0].asin, edit: !!args[1] }); });
        wrap(app, '_closeBookModalDom', function () { dispatch({ type: 'closeBook' }); });

        // --- URL (hash) ---
        if (app.router) {
            const router = app.router;
            wrap(router, '_setHash', function (args) { dispatch({ type: 'route', route: router.parse(args[0] || ''), source: 'ui' }); });
            wrap(router, '_dispatch', function (args) { dispatch({ type: 'route', route: args[0] }); });
        }
        return shadow;
    }

    // ===== 段階③ (イシュー#365 step2) の核: 純関数のみ・まだ bookshelf.js からは呼ばれていない (接続は次の commit) =====
    // 設計: tmp/359/stage3/design.md §2-3・§6。
    const OVERLAY_FACES = ['drawer', 'command-palette'];
    // イシュー#1125: 本棚が見えている間だけ在る段 (本を選択している状態)。ほかの画面・別の本棚・本の詳細へ移る時は畳んで、移った先のエントリで置き換える
    const SHELF_FACES = ['bulk-bar'];
    // イシュー#568: 面としてだけ存在する route (直リンク・ブックマーク・hash 変更・起動で「着地」しうる)。
    // この route に居て面が1つも無い = ブラウザか起動処理が段の無いエントリを既に作った状態 = 着地
    const LANDING_VIEWS = ['publish', 'settings', 'plugins', 'shelves', 'import']; // hash 遷移で静かに閉じる面 (旧 _closeOverlayFacesSilently)
    // 本詳細を開いたまま UI から本棚を切り替えた時の扱い (②指示=C。A/B は定数1つで切替・ハヘロ決裁待ち)
    //   C: route は本棚・book はそのまま (現状)  A: book を閉じる  B: route を #book/asin?from=新本棚 に保つ
    const SHELF_SWITCH_WITH_BOOK = 'C';

    const sameRoute = (a, b) => JSON.stringify(canonRoute(a)) === JSON.stringify(canonRoute(b));

    // 履歴エントリに入れる写し (close 関数は入れない)
    function snapshot(state, seq) {
        return {
            v: 1, seq: seq | 0,
            route: canonRoute(state.route),
            book: state.book ? { asin: state.book.asin || null, edit: !!state.book.edit } : null,
            faces: state.faces.map((f) => (f.landed ? { id: f.id, extra: f.extra || null, landed: true, ret: f.ret || null, back: !!f.back } : { id: f.id, extra: f.extra || null })),
            view: state.view,
        };
    }
    // history.state に書く形 = 新 (nav) + 旧キー (bsModal / d / extra)。旧キーは #359 以前のエントリ (このブラウザに
    // 残っている場合) を boot() が解釈するための後方互換で、kill-switch 用途ではない (イシュー#407で kill-switch は物理撤去)
    function historyState(snap) {
        const top = snap.faces[snap.faces.length - 1] || null;
        return Object.assign({}, top && top.extra ? top.extra : {}, { bsModal: top ? top.id : null, d: snap.faces.length, nav: snap });
    }
    // スナップショットから状態へ (着地したエントリをそのまま採用する)
    function fromSnapshot(snap, closers) {
        const s = snap || {};
        return {
            view: s.view || 'main',
            route: canonRoute(s.route),
            book: s.book ? { asin: s.book.asin || null, edit: !!s.book.edit } : null,
            faces: (s.faces || []).map((f) => Object.assign({ id: f.id, extra: f.extra || null, close: closers && closers[f.id] ? closers[f.id] : null }, f.landed ? { landed: true, ret: f.ret || null, back: !!f.back } : {})),
            source: 'history',
        };
    }

    // 段階③の UI 入力 (段階②の reduce に 3 種を足す)。navigate / openBook3 / closeBook3 以外は reduce へ
    function reduce3(state, input) {
        const s = state || EMPTY;
        switch (input.type) {
            case 'navigate': { // ホーム/本棚へ (UI)。overlay を閉じ、本詳細の扱いは SHELF_SWITCH_WITH_BOOK
                let faces = s.faces.filter((f) => !OVERLAY_FACES.includes(f.id) && !SHELF_FACES.includes(f.id));
                let book = s.book;
                let route = canonRoute(input.route);
                if (book && route.view === 'main') {
                    // ホームへ戻る時は本詳細も閉じる (旧 _applyRoute('main') → _setBodyView('main') + _closeBookModalDom と同じ)
                    book = null; faces = faces.filter((f) => f.id !== 'book-detail');
                } else if (book && route.view === 'bookshelf') {
                    const mode = NavState.SHELF_SWITCH_WITH_BOOK;
                    if (mode === 'A') { book = null; faces = faces.filter((f) => f.id !== 'book-detail'); }
                    else if (mode === 'B') route = canonRoute({ view: 'book', asin: book.asin, from: input.shelfInternalId });
                    // 'C': route は本棚・book はそのまま (現状維持)
                }
                return { ...s, faces, book, route, source: 'ui' };
            }
            case 'openBook3': { // showBookDetail (UI)。book-detail を faces の末尾へ (既にあれば付け替え=旧 adopt)
                // イシュー#1125: 開いている同じ本の編集モードの切替では、上に積んだ選択の段を残す (段を外すと戻りの予約が出て、切替が消える)
                const sameBook = !!s.book && s.book.asin === input.asin && s.faces.some((f) => f.id === 'book-detail') && s.faces.some((f) => SHELF_FACES.includes(f.id));
                const faces = sameBook ? s.faces : [...s.faces.filter((f) => f.id !== 'book-detail' && !SHELF_FACES.includes(f.id)), { id: 'book-detail', extra: null, close: input.close || null }];
                return { ...s, route: canonRoute({ view: 'book', asin: input.asin, from: input.from }), book: { asin: input.asin || null, edit: !!input.edit }, faces, source: 'ui' };
            }
            case 'closeBook3': { // closeModal (× で閉じる)。route は from の本棚かホーム (旧 closeModal と同じ)
                const faces = s.faces.filter((f) => f.id !== 'book-detail');
                const route = input.route ? canonRoute(input.route) : { view: 'main' };
                return { ...s, faces, book: null, route, source: 'ui' };
            }
            // ===== イシュー#468: 公開/設定にURLを持たせる =====
            // face を1つ push しつつ route も変える (一覧を開く・記事個別を開く等)。1 apply で行うことで
            // URL の push と face の push が別々の履歴操作に分離しない (brief の核心要求)
            case 'openRoute3': {
                if (s.faces.some((f) => f.id === input.id)) return s; // 二重オープンで積み増さない (既存 'open' と同じ)
                const faces = [...s.faces, { id: input.id, extra: input.extra || null, close: input.close || null }];
                const route = canonRoute(input.route);
                return { ...s, faces, route, source: 'ui' };
            }
            // イシュー#513 S6: 「今の面(複数可)を閉じて、別の面を開く」を1回のapplyにする(Surface.switchTo)。
            // dFaces=0(n個除去+1個追加)のままrouteだけ変わる形にして、historyOp側は常にreplace(m.replaceで
            // 強制)にする=非同期go(-n)を発行しない。close(go予約)→open(push)の2回apply構成だと、closeの
            // go(-n)がmicrotaskで未消化のままopenのpushが先にreplaceへ変換されてしまい、残りのgo(-n)が
            // 後から書き換え済みの段を巻き戻す競合を起こす(#513 step3で実測・_confirmOpenSettings等)。
            case 'switchFace3': {
                const removeIds = Array.isArray(input.fromIds) ? input.fromIds : [input.fromIds];
                const faces = [...s.faces.filter((f) => !removeIds.includes(f.id)), { id: input.toId, extra: input.extra || null, close: input.close || null }];
                const route = canonRoute(input.route);
                return { ...s, faces, route, source: 'ui' };
            }
            // 単一 face を除去しつつ route を戻す (設定の × 閉じ。汎用)
            case 'closeFace3': {
                // also: 一緒に畳む、上に積んだ面 (プラグイン1件のページ・イシュー#1165)
                const faces = s.faces.filter((f) => f.id !== input.id && !(input.also || []).includes(f.id));
                const route = input.route ? canonRoute(input.route) : { view: 'main' };
                return { ...s, faces, route, source: 'ui' };
            }
            // イシュー#513 S6: 記事のサブ状態(art-publish-modal/art-edit-mode/art-viewing)だけを
            // まとめて畳む(publish-pages-modal自体は残す・_artShowList用)。closePublish3と同じ理由
            // (unwind:true)で1回のapplyにする＝実際に開いているfaceの数だけdFacesが決まるため、
            // 呼び手が個別closeを数え漏れても段数がずれない(実測・#513 step4)
            case 'closeArtSubStates3': {
                const removeIds = ['art-publish-modal', 'art-edit-mode', 'art-viewing'];
                const faces = s.faces.filter((f) => !removeIds.includes(f.id));
                return { ...s, faces, source: 'ui' };
            }
            // イシュー#529 (A-c入れ直し): art-fs(全画面)を完了/キャンセルで閉じる時、art-sheet(本棚
            // ブロックの引き出し)が一緒に積まれていれば同じ1 applyで畳む。closeArtSubStates3と同じ理由
            // (unwind:true・各faceは開いた時点でそれぞれ実エントリをpushしていたのでdFaces分だけ
            // go(-n)すれば物理的に正しい位置へ戻る。個別closeを2回呼ぶとgoが重ねがけになり画面が壊れる
            // 副作用があった・#528 step4で実測・#529 step2でも(b)単独の弱点として再確認)
            case 'closeArtFsSheet3': {
                const removeIds = ['art-fs', 'art-sheet'];
                const faces = s.faces.filter((f) => !removeIds.includes(f.id));
                return { ...s, faces, source: 'ui' };
            }
            // 公開記事モーダルの × 閉じ。記事サブ状態 (閲覧/編集/一覧) をまとめて除去し route を戻す。
            // 旧実装は _modalHistPop を複数回individually呼んでいた (= 別々の apply) のを1回に統合 (#442 step3の崩れの原因)
            case 'closePublish3': {
                const removeIds = ['art-edit-mode', 'art-viewing', 'publish-pages-modal'];
                const faces = s.faces.filter((f) => !removeIds.includes(f.id));
                const route = input.route ? canonRoute(input.route) : { view: 'main' };
                return { ...s, faces, route, source: 'ui' };
            }
            // 設定モーダルの × / Esc / 戻る閉じ (イシュー#494)。詳細段 (settings-cat) が残っていれば
            // 一緒に畳む。settings-cat だけを閉じる「‹戻る」(一覧へ戻す1段) は既存の 'close' を使う・変えない。
            // closePublish3 と同じ理由 (#442 と同形): settings-cat の close (routeChanged なし→go・遅延) と
            // settings-modal の close+route復元 (closeFace3・routeChanged あり→replace・即時) を同じ操作内で
            // 2回 individually apply すると実行タイミングが噛み合わず段が余る (#494 step2 で実測)。1回に統合する
            case 'closeSettings3': {
                // イシュー#943: 上に積んだプラグインのページ (plugins-page) も親の設定と一緒に畳む
                const faces = s.faces.filter((f) => f.id !== 'settings-cat' && f.id !== 'settings-modal' && f.id !== 'plugins-page' && f.id !== 'plugin-page');
                const route = input.route ? canonRoute(input.route) : { view: 'main' };
                return { ...s, faces, route, source: 'ui' };
            }
            default:
                return reduce(s, input);
        }
    }

    // 履歴に何をするか (書き手は apply 1 つ)。meta: {source, replace, extraChanged, unwind}
    //   面を開いた→push／×・ESC・silent で閉じた (route 不変)→go(-k)／route が変わった→push (閉じた面があるか replace 指定なら replace)
    //   イシュー#495: closePublish3/closeSettings3のように「複数faceを1回のapplyで除去し、かつ
    //   routeも戻す」close(meta.unwind:true)は、各faceが開いた時点でそれぞれ実エントリをpushして
    //   いた(dFaces>0は常にpush・本関数の最初の分岐)と分かっているため、route変更の有無に関わらず
    //   go(dFaces)で物理的に正しい段数だけ戻る。戻った先のエントリは、開く前にcloseFn呼び出し元が
    //   捉えたreturn routeを元から保持している(push時点でまだ書き換えていない)ため、追加のreplace
    //   書き込みは不要(旧実装の個別pop→_pendingGo集約→1回のgoと同じ結論)。単発close(closeFace3・
    //   closeBook3等、dFaces=-1かつm.unwind未指定)はreplaceのまま変えない(=無改修)。
    function historyOp(prev, next, meta) {
        const m = meta || {};
        if (m.source === 'history') return { op: 'none' };            // 着地は書かない
        const dFaces = next.faces.length - prev.faces.length;
        const routeChanged = !sameRoute(prev.route, next.route);
        const nextIds = new Set(next.faces.map((f) => f.id));
        // hash 遷移で overlay (ドロワー/パレット) を閉じた = その段を遷移先で置き換える (旧 _navigateFromUi の replace・①-0)。
        // 本詳細 (book-detail) が外れる遷移 (ホームへ) は旧と同じく新エントリ (戻るで本詳細に戻れる)
        const closedOverlay = prev.faces.some((f) => OVERLAY_FACES.includes(f.id) && !nextIds.has(f.id));
        const leftShelf = prev.faces.some((f) => SHELF_FACES.includes(f.id) && !nextIds.has(f.id));
        if (dFaces > 0) return { op: 'push' };
        if (dFaces < 0 && (m.unwind || !routeChanged)) return { op: 'go', n: dFaces };
        // イシュー#1125: 選択の段から移った。takeover = 直前に閉じた面の戻りの予約が残っていれば、push と同じくその段を引き継ぐ (apply が見る)
        if (routeChanged && leftShelf && !closedOverlay && !m.replace) return { op: 'replace', takeover: true };
        if (routeChanged) return { op: (closedOverlay || m.replace) ? 'replace' : 'push' };
        if (m.extraChanged || m.renamed) return { op: 'replace' };
        return { op: 'none' };
    }

    // popstate で着地したスナップショットに画面を合わせるための差分 (閉じる面は末尾から・開き直す面は reopen 表で)
    function screenDiff(current, snap) {
        const snapIds = new Set((snap.faces || []).map((f) => f.id));
        const curIds = new Set(current.faces.map((f) => f.id));
        return {
            close: current.faces.filter((f) => !snapIds.has(f.id)).reverse(),
            open: (snap.faces || []).filter((f) => !curIds.has(f.id)),
            routeChanged: !sameRoute(current.route, snap.route),
            bookChanged: JSON.stringify(current.book || null) !== JSON.stringify(snap.book || null),
            animate: false, // source:'history' は常にアニメ無し (ADR-125 の意図をここ1箇所で)
        };
    }

    // ===== 段階③ 骨組み: 履歴の唯一の書き手・popstate の唯一の聞き手 (未接続・bookshelf.js からの呼び出しは次の commit) =====
    // 設計: tmp/359/stage3/design.md §3-4。opts は単体テスト用に差し替え可:
    //   { history, location, document, parse(hash), reopeners: {id: (extra, snap) => void|Promise}, onLanded(snap, {animate:false,...}),
    //     now, setTimeout, clearTimeout }
    // 自分の go の着地を待つ上限 (ミリ秒・イシュー#1128)。着地の来ない go (履歴の端で空振り) の後に、次の go を止めたままにしない
    const GO_LANDING_MS = 3000;
    function createNav(app, opts) {
        const o = opts || {};
        const now = o.now || (() => performance.now());
        const later = o.setTimeout || ((fn, ms) => setTimeout(fn, ms));
        const cancelLater = o.clearTimeout || ((id) => clearTimeout(id));
        const H = o.history || window.history;
        const L = o.location || window.location;
        const D = o.document || (typeof document !== 'undefined' ? document : null);
        const parse = o.parse || ((h) => (app && app.router ? app.router.parse(h) : { view: 'main' }));
        const nav = {
            state: EMPTY, seq: 0, closers: {}, reopeners: o.reopeners || {}, log: [],
            // 旧 _modalHistStack 互換 (読み取りビュー): [{id, close}]
            get facesCompat() { return this.state.faces.map((f) => ({ id: f.id, close: this.closers[f.id] || null })); },
            url(route) { return `${L.pathname}${L.search}${formatRoute(route)}`; },
            _write(op, st, first) {
                // イシュー#892: 自分の go が着地する前の書き込みを控える (push が1つでもあれば push)。着地の popstate で見分ける
                if (this._goInFlight) {
                    this._goInFlight.wrote = (op === 'push' || this._goInFlight.wrote === 'push') ? 'push' : 'replace';
                    if (op === 'push') this._goInFlight.pushes++;
                }
                const snap = snapshot(st || this.state, ++this.seq);
                // 段の無いエントリ (ホーム/本棚/PC の本詳細) は旧と同じく state=null (旧 router._setHash の replaceState(null) /
                // location.hash 代入と同じ。E2E は「行き先の無い段が残らない」を history.state===null で見る)。着地時は hash から復元する
                const hs = snap.faces.length ? historyState(snap) : null;
                // イシュー#1110: アプリの最初のエントリの印 (直に開いた本・atFirstEntry が読む)。同じエントリの書き換えでは引き継ぐ
                if (hs && op !== 'push' && (first || (H.state && H.state.bsFirst))) hs.bsFirst = true;
                if (op === 'push') H.pushState(hs, '', this.url(snap.route));
                else H.replaceState(hs, '', this.url(snap.route));
            },
            // × / ESC で閉じた段の go(-k) は microtask で1回にまとめる (旧 _modalHistScheduleSync と同じ)。同じ操作の中で
            // 別の面を開いたら、閉じた段を新しい面へ引き継ぐ (push → replace・旧 _modalHistPush の excess と同じ・#259/#284 K2)
            _pendingGo: 0, _goScheduled: false, _goTimer: null,
            _scheduleGo() {
                if (this._goScheduled) return;
                this._goScheduled = true;
                const micro = (typeof queueMicrotask === 'function') ? queueMicrotask : ((fn) => Promise.resolve().then(fn));
                // イシュー#892: go の行き先はブラウザが出した時点で決める (WebKit・Chromium で実測)。着地の popstate は後から届くので、
                // 着地待ちの印に「出した時の写し」を控える (_write が着地前の書き込みを wrote に記す・onPopstate が1回で消す)
                // イシュー#1128: 前の自分の go が着地するまで次の go は出さない。着地の前に出すと、行き先が閉じる前の段から数えられて手前で
                // 止まり (WebKit)、その着地を「戻るで面が開いた」と読んで閉じた面を開き直す。続きは着地 (onPopstate) か、上限の時刻に出す
                micro(() => {
                    this._goScheduled = false;
                    if (!this._awaitingLanding()) { this._issueGo(); return; }
                    if (this._goTimer === null) this._goTimer = later(() => { this._goTimer = null; this._issueGo(); }, GO_LANDING_MS - (now() - this._goInFlight.at));
                });
            },
            _awaitingLanding() { return !!this._goInFlight && now() - this._goInFlight.at < GO_LANDING_MS; },
            _clearGoTimer() { if (this._goTimer !== null) { cancelLater(this._goTimer); this._goTimer = null; } },
            _issueGo() {
                this._clearGoTimer();
                const n = this._pendingGo;
                this._pendingGo = 0;
                if (n >= 0) return;
                this._goInFlight = { wrote: null, pushes: 0, expect: this.state, rag: !!this._replaceAfterGo, at: now() };
                try { H.go(n); } catch (_) { this._goInFlight = null; }
            },
            // UI 入力の唯一の入口: reduce3 → historyOp → pushState / replaceState / go。履歴の操作が無くても写しが変わったら
            // (編集モード・extra 等) 現在のエントリを replace = エントリは常に「今」を映す (進む/戻るで開き直しても値が保たれる・R08i)
            apply(input, meta) {
                const m = meta || {};
                const prev = this.state;
                let next = reduce3(prev, input);
                // イシュー#568 (#556 報告の5): 直リンク着地の面。着地 route (LANDING_VIEWS) に面が無い状態で面を開いた =
                // 段の無い着地エントリが既にあるので、その上に push せず、そのエントリを面の段として引き継ぐ (replace)。
                // 面に landed と ret (開く前の画面の route。hash 変更の着地ならその前の route・起動の着地ならホーム) を付ける。
                // 閉じる時は go で着地エントリへ戻らず、ret の URL へ replace する = 戻るで開き直らず、URL と画面が揃う。
                // 着地2種 (publish・settings) はみなここを通る (画面ごとの分岐は足さない)
                let landOp = null;
                const prevIds = new Set(prev.faces.map((f) => f.id));
                const nextIds = new Set(next.faces.map((f) => f.id));
                if (m.source !== 'history' && prev.faces.length === 0 && next.faces.length > 0 && LANDING_VIEWS.includes(canonRoute(prev.route).view)) {
                    const before = this._routeBeforeLanding;
                    const hasPrev = !!(before && !LANDING_VIEWS.includes(canonRoute(before).view));
                    const ret = hasPrev ? canonRoute(before) : { view: 'main' };
                    // back: hash 変更の着地 = すぐ下に開く前の画面のエントリがある。閉じたらそこへ戻す (同じ画面のエントリを2つ並べない)
                    next = { ...next, faces: next.faces.map((f) => (prevIds.has(f.id) ? f : { ...f, landed: true, ret, back: hasPrev })) };
                    landOp = { op: 'replace', landed: true };
                    this._routeBeforeLanding = null; // 使ったら捨てる
                } else {
                    const closedLanded = prev.faces.filter((f) => f.landed && !nextIds.has(f.id));
                    if (closedLanded.length && m.source !== 'history') {
                        const ret = closedLanded[0].ret || { view: 'main' };
                        // 戻し先は呼び手の route ではなく ret (着地する前の画面) に揃える。back なら go(-1) で着くエントリと同じ route
                        // (呼び手の route = 開いた時の router.current は着地 route のままのことがある・起動の着地はホーム)
                        if (closedLanded[0].back || LANDING_VIEWS.includes(canonRoute(next.route).view)) next = { ...next, route: ret };
                        const above = prev.faces.filter((f) => !f.landed && !nextIds.has(f.id)).length;
                        // 着地エントリを閉じた後の写し (ret の URL・段なし) で上書きする。back なら続けて1つ戻り、開く前の画面の
                        // エントリへ着く (上書き済みのエントリは「進む」の先に残るだけ = 進むでも面を開き直さない・#288 と同じ規則)
                        const back = !!closedLanded[0].back;
                        landOp = above > 0 ? { op: 'go', n: -above, thenReplace: true, back } : { op: 'replace', landed: true, back };
                    }
                }
                this.state = next;
                // イシュー#784: switchFace3 は開く面が toId (id は無い)。toId で控えないと、切り替えて開いた面を戻るで閉じる時に閉じ手が見つからない
                if (input.close) this.closers[input.type === 'openBook3' ? 'book-detail' : (input.type === 'rename' ? input.to : (input.type === 'switchFace3' ? input.toId : input.id))] = input.close;
                let op = landOp || historyOp(prev, next, m);
                if (op.thenReplace) this._replaceAfterGo = op.back ? 'back' : true;
                else if (op.landed && op.back) { this._write('replace'); op = { op: 'go', n: -1, landed: true }; }
                if (op.op === 'none' && m.source !== 'history' && JSON.stringify(snapshot(prev, 0)) !== JSON.stringify(snapshot(next, 0))) op = { op: 'replace' };
                if ((op.op === 'push' || op.takeover) && this._pendingGo < 0) { this._pendingGo += 1; op = { op: 'replace', reused: true }; }
                if (op.op === 'push' || op.op === 'replace') this._write(op.op);
                else if (op.op === 'go') { this._pendingGo += op.n; this._scheduleGo(); }
                if (this.log.length < 400) this.log.push({ type: input.type, id: input.id || input.asin || null, op: op.op });
                return op;
            },
            // --- 入口 (bookshelf.js の各書き手が先頭で呼ぶ)。どの幅でも履歴に積む (イシュー#1112) ---
            open(id, extra, close, meta) { return this.apply({ type: 'open', id, extra: extra || null, close }, meta || {}); },
            close(id, meta) { return this.apply({ type: 'close', id }, meta); },
            navigate(route, meta) { const m = meta || {}; return this.apply({ type: 'navigate', route, shelfInternalId: m.shelfInternalId }, m); },
            openBook(asin, edit, from, meta) {
                const m = meta || {};
                return this.apply({ type: 'openBook3', asin, edit: !!edit, from, close: m.close }, m);
            },
            closeBook(route, meta) { return this.apply({ type: 'closeBook3', route }, Object.assign({ replace: true }, meta || {})); },
            rename(from, to, close, meta) { return this.apply({ type: 'rename', from, to, close }, Object.assign({ renamed: true }, meta || {})); },
            // イシュー#468: face の push と route 変化を1 apply で行う (公開一覧・記事個別を開く用)
            openRoute(id, extra, close, route, meta) { return this.apply({ type: 'openRoute3', id, extra: extra || null, close, route }, meta || {}); },
            // イシュー#513 S6: fromIds(複数可)を閉じてtoIdを開く。1回のreplaceにまとめ、go(-n)を発行しない
            // (Surface.switchTo の中身)。戻ると「fromを開く前の場所」へ行く(fromには戻らない)
            switchTo(fromIds, toId, extra, close, route, meta) {
                return this.apply({ type: 'switchFace3', fromIds, toId, extra: extra || null, close, route }, Object.assign({ replace: true }, meta || {}));
            },
            // 単一 face の除去 + route 復元を1 apply で (設定の × 閉じ)
            closeFace(id, route, meta) { return this.apply({ type: 'closeFace3', id, route, also: (meta && meta.also) || [] }, Object.assign({ replace: true }, meta || {})); },
            // 公開記事モーダルの × 閉じ専用 (記事サブ状態を一括除去)。unwind:true (イシュー#495) =
            // 除去される各faceは開いた時点でそれぞれ実エントリをpushしていた保証があるため、
            // historyOp()にrouteChangedの有無に関わらずgo(dFaces)で物理的に正しい段数戻らせる
            closePublish(route, meta) { return this.apply({ type: 'closePublish3', route }, Object.assign({ replace: true, unwind: true }, meta || {})); },
            // イシュー#513 S6: 記事のサブ状態だけをまとめて畳む(_artShowList用・routeは変えない)
            closeArtSubStates(meta) { return this.apply({ type: 'closeArtSubStates3' }, Object.assign({ unwind: true }, meta || {})); },
            // イシュー#529: art-fs+art-sheetを1 applyで畳む(unwind:true・理由はreduce3側コメント参照)
            closeArtFsSheet(meta) { return this.apply({ type: 'closeArtFsSheet3' }, Object.assign({ unwind: true }, meta || {})); },
            // 設定モーダルの × / Esc / 戻る閉じ専用 (settings-cat が残っていれば一括除去・イシュー#494)。
            // unwind:true は closePublish と同じ理由 (イシュー#495)
            closeSettings(route, meta) { return this.apply({ type: 'closeSettings3', route }, Object.assign({ replace: true, unwind: true }, meta || {})); },
            // 面の「←」がブラウザの「戻る」と同じ所へ着く時 (イシュー#1113)。着地の後片付けは popstate の聞き手がする
            // 着地の前にもう1度呼ばれても1段だけ戻る (Esc の押しっぱなし・2度押しで前の画面まで越えない・イシュー#1147)
            _backAt: null,
            back() {
                if (this._backAt !== null && now() - this._backAt < GO_LANDING_MS) return;
                this._backAt = now();
                try { H.go(-1); } catch (_) { this._backAt = null; /* 履歴を動かせない環境 */ }
            },
            setExtra(id, extra) {
                const faces = this.state.faces.map((f) => (f.id === id ? { ...f, extra: Object.assign({}, f.extra || {}, extra || {}) } : f));
                this.state = { ...this.state, faces };
                this._write('replace');
            },
            setView(view) { if (this.state.view !== view) this.state = { ...this.state, view }; }, // body の app-view-* (履歴は書かない)
            // 自分の go がまだ着地していない = URL は閉じる前の段のまま。URL を読む所は、この間は state.route を使う (イシュー#1128)
            goPending() { return this._pendingGo < 0 || this._awaitingLanding(); },
            hasFace(id) { return this.state.faces.some((f) => f.id === id); },
            // イシュー#1110: 今のエントリがアプリの最初のエントリか (直に開いた本)。真なら1つ前はアプリの外＝history.back() で閉じない
            atFirstEntry() { return !!(H.state && H.state.bsFirst); },
            // 唯一の聞き手。着地したエントリの写しに画面を合わせ、その写しをそのまま採用する (数え合わせ無し)
            async onPopstate(ev) {
                const snapIn = ev && ev.state && ev.state.nav;
                this._backAt = null;
                // イシュー#892: 自分の go(-k) の着地が、その後の書き込み (閉じてすぐ開いた面の push 等) より遅れて届いた。
                // 着地したのは go を出した時点の行き先 (開き直した面の無いエントリ) = 画面は触らない (閉じ手も開き手も呼ばない)。
                // 今の写しを着地点に積み直す (push があれば push・replace だけなら replace) = 戻る1回で今の面が閉じ、進むで開き直す。
                // 着地点が go を出した時の写しと違えば自分の go ではない (go が端で空振りした後の利用者の戻る等) = 今までどおり扱う
                const inflight = this._goInFlight;
                this._goInFlight = null;
                this._clearGoTimer();
                const waiting = this._pendingGo < 0; // 着地を待っていた続きの go が在る (イシュー#1128)
                if (inflight && (inflight.wrote || waiting)) {
                    const exp = inflight.expect;
                    const landedRoute = canonRoute(snapIn ? snapIn.route : parse(L.hash));
                    const ids = (faces) => (faces || []).map((f) => f.id).join('+');
                    // #568 の go (rag) の着地点は着地の面のエントリ (閉じた後の写しとは違う) = 印だけで自分の go と見なす
                    const own = inflight.rag || (ids(snapIn && snapIn.faces) === ids(exp.faces) && sameRoute(landedRoute, canonRoute(exp.route)));
                    // 途中の段: 画面は触らず続きの go を出す。待つ間に積んだ段は着地点より上に在る物なので、続きの段数から引く
                    // (引かないと戻りすぎてアプリの外へ出る)。積んだ分の方が多ければ、続きは無しで下の積み直しへ進む
                    if (own && waiting) {
                        const net = inflight.pushes + this._pendingGo;
                        this._pendingGo = Math.min(net, 0);
                        if (net <= 0) {
                            if (this.log.length < 400) this.log.push({ type: 'popstate', id: null, op: 'chained-go' });
                            if (net < 0) {
                                // 待つ間に書いた物が在れば、続きの着地点も #568 と同じく今の写しで上書きする (_replaceAfterGo)
                                if (inflight.wrote || inflight.rag) { this._write('replace'); this._replaceAfterGo = this._replaceAfterGo || true; }
                                this._issueGo();
                            } else {
                                const back = this._replaceAfterGo === 'back';
                                this._replaceAfterGo = false;
                                this._write('replace');
                                if (back) { try { H.go(-1); } catch (_) {} }
                            }
                            return { landed: true, same: true, chained: true };
                        }
                    }
                    if (own && inflight.wrote) {
                        // #568 の着地の面を閉じた go (_replaceAfterGo) なら、着地点はまず閉じた後の写しで上書きする (戻るで着地の面が
                        // 開き直らない)。'back' の続けての go(-1) は出さない (もう新しい段を積むので、下に同じ画面のエントリが1つ残るだけ)
                        const rag = this._replaceAfterGo;
                        this._replaceAfterGo = false;
                        if (rag) this._write('replace', exp);
                        this._write(inflight.wrote === 'push' ? 'push' : 'replace');
                        if (this.log.length < 400) this.log.push({ type: 'popstate', id: null, op: 'stale-go' });
                        return { landed: true, same: true, staleGo: true };
                    }
                    if (waiting) this._scheduleGo(); // 自分の go の着地ではない: 待っていた go は今までどおり出す
                }
                // イシュー#568: 着地の面の上に積まれた段を go で外した着地点 = 今の写し (閉じた後) でそのエントリを上書きする
                if (this._replaceAfterGo) {
                    const back = this._replaceAfterGo === 'back';
                    this._replaceAfterGo = false;
                    this._write('replace');
                    if (back) { try { H.go(-1); } catch (_) {} }
                    return { landed: true, same: true, landedClose: true };
                }
                // hash だけのエントリ (直リンク・hash 変更) へ移る直前の route。この後の着地で開く面の ret になる
                this._routeBeforeLanding = snapIn ? null : canonRoute(this.state.route);
                const hashRoute = canonRoute(parse(L.hash));
                // イシュー#1165: 手で替えた hash の行き先が、今の面の上に積む物なら (o.landOver が面の id を返す)、面を閉じずにその1つだけを足す。
                // 閉じて開き直すと、同じ画面のエントリが2つ並び、「戻る」が1回何も起きない
                const over = !snapIn && o.landOver ? o.landOver(hashRoute, this.state.faces) : null;
                const snap = snapIn
                    ? { ...snapIn, route: canonRoute(snapIn.route), faces: snapIn.faces || [] }
                    : { v: 1, seq: 0, route: hashRoute, book: hashRoute.view === 'book' ? { asin: hashRoute.asin || null, edit: false } : null, faces: over ? [...snapshot(this.state, 0).faces, { id: over, extra: null }] : [], view: this.state.view };
                const diff = screenDiff(this.state, snap);
                const same = !diff.close.length && !diff.open.length && !diff.routeChanged && !diff.bookChanged;
                // 自分の go(-k) の着地 (写しが今と同じ) は何もしない (旧 _onModalHistPopstate の _histGoPending 分岐と同じ)。
                // それ以外で確認ダイアログ (.cfm-overlay) が出ていれば履歴に積まない (D04): ESC を送り、今の写しを積み直す (旧 L12351-12358)
                if (same) return { landed: true, diff, same: true };
                if (D && D.querySelector && D.querySelector('.cfm-overlay')) {
                    D.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
                    this._write('push');
                    return { landed: false, reason: 'confirm' };
                }
                if (o.onLeave) { try { o.onLeave(); } catch (_) {} } // 段の無い浮く物を先に片付ける (イシュー#1129)
                // 1) 閉じる (末尾から)。close が false = まだ開いている → 今の写しを積み直して終える (旧 L12365-12369)
                for (const f of diff.close) {
                    this.state = { ...this.state, faces: this.state.faces.filter((x) => x.id !== f.id), source: 'history' };
                    if (this.onFaceClosedByHistory) { try { this.onFaceClosedByHistory(f.id); } catch (_) {} } // 影モードの自己検査用の継ぎ目
                    const close = this.closers[f.id];
                    let res = true;
                    if (close) { try { res = await close({ fromHistory: true }); } catch (_) { res = true; } }
                    // イシュー#1065: 閉じる処理が自分で別の行き先へ移った (close が 'left')＝待つ前に読んだ着地先は古い。
                    // 当てると、閉じた面が開き直る (本の詳細から書き始めた記事で戻ると、記事の一覧で止まっていた)
                    if (res === 'left') return { landed: true, left: true, id: f.id };
                    if (res === false) {
                        this.state = { ...this.state, faces: [...this.state.faces, { id: f.id, extra: f.extra || null }] };
                        if (this.onFaceReopenedByHistory) { try { this.onFaceReopenedByHistory(f.id, f.extra || null); } catch (_) {} }
                        this._write('push');
                        return { landed: false, reason: 'close-refused', id: f.id };
                    }
                }
                // 2) 開き直す (reopen 表 = 関数 (id, extra, snap) → thunk|null でも表でも可)。表に無い面は開き直せない = さらに戻る (旧 D06・L12432)。
                //    book-detail は route/book 側 (onLanded) が開くので写しに足すだけ
                for (const f of diff.open) {
                    this.state = { ...this.state, faces: [...this.state.faces, { id: f.id, extra: f.extra || null }], source: 'history' };
                    if (this.onFaceReopenedByHistory) { try { this.onFaceReopenedByHistory(f.id, f.extra || null); } catch (_) {} }
                    if (f.id === 'book-detail') continue;
                    const reopen = typeof this.reopeners === 'function' ? this.reopeners(f.id, f.extra || {}, snap) : this.reopeners[f.id];
                    if (!reopen) { try { H.back(); } catch (_) {} return { landed: false, reason: 'no-reopener', id: f.id }; }
                    try { await reopen(f.extra || {}, snap); } catch (_) { /* 開けなかった面も写しには残す (旧と同じ) */ }
                }
                // 3) route / book は画面側 (bookshelf.js の _applyRoute 相当) に任せる。source:'history' = アニメ無し (ADR-125 をここ1箇所で)
                if (diff.routeChanged || diff.bookChanged) {
                    this.state = { ...this.state, route: snap.route, book: snap.book ? { ...snap.book } : null, source: 'history' };
                    if (o.onLanded) await o.onLanded(snap, { animate: false, routeChanged: diff.routeChanged, bookChanged: diff.bookChanged });
                }
                // 4) 着地した写しをそのまま採用。イシュー#568: 3) の着地 (onLanded) の中で直リンクの面を開いた (landed) 時は
                //    その面を残す (エントリは apply が既に面の段として replace 済み・写しから消すと閉じる時に着地を見失う)
                //    イシュー#1110: 着地の面の上に続けて開いた面 (設定の上のプラグイン) と、その時の route も一緒に残す
                const li = this.state.faces.findIndex((f) => f.landed && !(snap.faces || []).some((x) => x.id === f.id));
                const landedNow = li === -1 ? [] : this.state.faces.slice(li);
                const routeNow = this.state.route;
                this.state = { ...fromSnapshot(snap), source: 'history' };
                if (landedNow.length) this.state = { ...this.state, route: canonRoute(routeNow), faces: [...this.state.faces, ...landedNow] };
                this.seq = Math.max(this.seq, snap.seq | 0);
                if (over) this._write('replace'); // 段の無いエントリに、今の写しを書く
                if (o.onSettled) { try { o.onSettled(snap); } catch (_) {} } // イシュー#1125: 着地が終わった後 (選択の段を積み直す)
                return { landed: true, diff };
            },
            // 起動: URL と body から初期状態。再読込で段が残っていれば旧 _modalHistNormalizeOnBoot と同じ結果 (D06・本詳細は採用)
            boot() {
                const route = canonRoute(parse(L.hash));
                const view = D && D.body && D.body.classList && D.body.classList.contains('app-view-bookshelf') ? 'bookshelf' : 'main';
                this.state = { ...EMPTY, route, view, book: route.view === 'book' ? { asin: route.asin || null, edit: false } : null, source: 'boot' };
                const hs = H.state;
                const snapIn = hs && hs.nav;
                const depth = snapIn && snapIn.faces ? snapIn.faces.length : (hs && typeof hs.d === 'number' ? hs.d : 0);
                if (depth > 0) {
                    const top = snapIn && snapIn.faces ? snapIn.faces[snapIn.faces.length - 1] : (hs && hs.bsModal ? { id: hs.bsModal } : null);
                    if (top && top.id === 'book-detail' && route.view === 'book' && depth === 1) {
                        this.state = { ...this.state, faces: [{ id: 'book-detail', extra: null }] };
                        if (this.onFaceReopenedByHistory) { try { this.onFaceReopenedByHistory('book-detail', null); } catch (_) {} }
                        this.seq = (snapIn && snapIn.seq) | 0;
                        this._write('replace');
                        return { op: 'adopt' };
                    }
                    // イシュー#513 S6: book-detail 以外の top は、「リロードでも開き直してよい」と
                    // 登録されている面(o.canReloadReopen(id)・Surface.define の reloadReopen:true)
                    // に限り、reopen 表(o.reopeners)から開き直す thunk を得て「今の段(top)の面だけ」を
                    // 開き直す。それより深い段(faces の他エントリ)は go で戻さず捨てる(1つの規則)。
                    // これは全幅化で PC/タブレットの面も段を積むようになった結果、リロードで複数段を
                    // go(-depth) して物理的に畳むと、アプリ起動時に別途動く明示的な reopen 処理(例:
                    // report-modal の _handleReportParam)と非同期に競合する(実測・#513 step3)ことへの
                    // 対処。reloadReopen が立っていない面(長文メモ等・D06で「再読込は段を畳む」が元々の
                    // 決まり)は旧どおり go(-depth) で畳む(実測・back-nav-matrix L16で確認)。
                    // イシュー#1110: 一番下が着地の面で、前の画面がアプリの中に無い時、そのエントリがアプリの最初のエントリ＝段の数だけ戻ると外へ出る
                    const base = snapIn && snapIn.faces ? snapIn.faces[0] : null;
                    const atFirst = !!(base && base.landed && !base.back);
                    // 面を全部そのまま開き直せるなら (o.keepOnReload)、履歴を動かさず写しを採用する。画面は URL の着地 (router.start) が開く
                    if (snapIn && typeof o.keepOnReload === 'function' && o.keepOnReload(snapIn, { first: atFirst })) {
                        this.state = { ...fromSnapshot(snapIn), view, source: 'boot' };
                        this.seq = snapIn.seq | 0;
                        if (this.onFaceReopenedByHistory) { for (const f of this.state.faces) { try { this.onFaceReopenedByHistory(f.id, f.extra || null); } catch (_) {} } }
                        return { op: 'adopt', keep: true };
                    }
                    // イシュー#1114: 上に載った小さい面だけを戻せば残せる時は、下の面の写しを採用して、その段の数だけ戻る (着く写しは採用した物と同じ)
                    const trim = snapIn && snapIn.faces && typeof o.trimOnReload === 'function' ? o.trimOnReload(snapIn) : 0;
                    const rest = trim > 0 ? { ...snapIn, faces: snapIn.faces.slice(0, -trim) } : null;
                    if (rest && o.keepOnReload(rest, { first: atFirst })) {
                        this.state = { ...fromSnapshot(rest), view, source: 'boot' };
                        this.seq = snapIn.seq | 0;
                        if (this.onFaceReopenedByHistory) { for (const f of this.state.faces) { try { this.onFaceReopenedByHistory(f.id, f.extra || null); } catch (_) {} } }
                        try { H.go(-trim); } catch (_) {}
                        return { op: 'adopt', keep: true, trim };
                    }
                    const canReload = top && typeof o.canReloadReopen === 'function' && o.canReloadReopen(top.id, top.extra || {});
                    const reopen = canReload && (typeof this.reopeners === 'function'
                        ? this.reopeners(top.id, top.extra || {}, snapIn)
                        : this.reopeners[top.id]);
                    if (top && top.id !== 'book-detail' && reopen) {
                        this.state = { ...this.state, faces: [{ id: top.id, extra: top.extra || null }] };
                        this.seq = (snapIn && snapIn.seq) | 0;
                        this._write('replace');
                        if (this.onFaceReopenedByHistory) { try { this.onFaceReopenedByHistory(top.id, top.extra || null); } catch (_) {} }
                        try { reopen(top.extra || {}, snapIn); } catch (_) {}
                        return { op: 'adopt' };
                    }
                    const n = depth - (atFirst ? 1 : 0); // 最初のエントリより前へは戻らない
                    if (n > 0) { try { H.go(-n); } catch (_) {} return { op: 'go', n: -n }; }
                }
                // イシュー#1110: 直に開いた本。アプリの中で開いた時と同じ段 (book-detail) を今のエントリに書き、最初のエントリの印を付ける
                if (!(depth > 0) && route.view === 'book') {
                    this.state = { ...this.state, faces: [{ id: 'book-detail', extra: null }] };
                    if (this.onFaceReopenedByHistory) { try { this.onFaceReopenedByHistory('book-detail', null); } catch (_) {} }
                    this._write('replace', null, true);
                    return { op: 'replace', first: true };
                }
                this._write('replace');
                return { op: 'replace' };
            },
            start(win) { (win || o.window || window).addEventListener('popstate', (ev) => { this.landing = this.onPopstate(ev); }); return this; }, // landing: 着地の処理が終わるのを待つ所が使う (イシュー#1210)
        };
        return nav;
    }

    const NavState = { EMPTY, reduce, project, canonRoute, formatRoute, install,
        OVERLAY_FACES, SHELF_FACES, SHELF_SWITCH_WITH_BOOK, snapshot, historyState, fromSnapshot, reduce3, historyOp, screenDiff, createNav };
    window.NavState = NavState;
})();
