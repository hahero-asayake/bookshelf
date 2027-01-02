// 重なり管理役 (OverlayManager・イシュー#367・設計案 19_重なる画面の共通化 案①)
//
// アプリ内で画面に重なる「面」(モーダル・シート・ポップオーバー・メニュー・確認ダイアログ) を、
// 開いた順のスタック 1 か所で持つ。面の root に data-layer="n" (スタック内の位置) を書き、
// z-index は CSS の帯 (--ov-z-base / --ov-z-dialog・css/bookshelf.css 「重なりの帯」) から
// calc(帯 + n) で払い出す = 決め打ちの z-index (99999 !important 等) を持たない。
// 新しく開く面は常にスタックの末尾 = 最前面になるので、「リンクを押すと今の画面の裏に出る」
// (同じ .modal の z-index で DOM 順に負ける) は構造的に起きない。
//
// 境界 (tmp/367/design.md §0・②決裁 2026-10-26):
//   - 履歴 (戻る/進む・段の深さ・pushState/popstate) は NavState (js/nav-state.js・_modalHistPush/Pop) が持つ。
//     管理役は history.* を呼ばず、hooks.onOpen / hooks.onClose で「開いた/閉じた」を知らせ、
//     requestClose(id, reason) で「閉じてよいか」を面に聞くだけ。
//   - 見た目 (大きさの段階 .ov-sm/.ov-md/.ov-lg/.ov-full・×/戻る・ヘッダ/フッタの型) は共通部品 = ここ。
//
// 使い方:
//   const h = window.overlays.open(el, { kind: 'modal', size: 'sm' });   // .show を付け data-layer を振る
//   h.close('button');  /  window.overlays.close(id, { reason: 'esc' });
//   await window.overlays.requestClose(id, 'history');   // onRequestClose(reason) が false を返せば閉じない
//   window.overlays.top() / isTop(id) / has(id) / stackInfo()
//   window.overlays.closeAll({ kinds: ['popover', 'menu'] });            // 遷移前の掃除
//
// 単体テスト: tests/unit/overlay-manager.test.js (jsdom)。経路の打鍵: tests/e2e/standard-ops.spec.js・overlay-front.spec.js
(function () {
    'use strict';

    const SIZES = ['sm', 'md', 'lg', 'full'];
    const KINDS = ['modal', 'sheet', 'popover', 'menu', 'dialog'];
    // 一時的な面 (別の面を開く前に自動で閉じる側・§6-4)
    const TRANSIENT = ['popover', 'menu'];
    // 操作要素 (フォーカスの移し先・イシュー#565)
    const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    // 見えているか (hidden・display:none の祖先が無い)。position:fixed の要素は offsetParent が null なので矩形でも見る
    const _visible = (el) => !!(el && el.isConnected && (el.offsetParent !== null || el.getClientRects().length > 0) && !el.closest('[hidden],[inert]'));
    // 中の見えている最初の操作要素 (先頭が隠れていても諦めず、見えている先頭へ)
    const _firstVisible = (root) => {
        if (!root) return null;
        for (const el of root.querySelectorAll(FOCUSABLE)) { if (_visible(el)) return el; }
        return null;
    };

    class OverlayManager {
        constructor() {
            this.stack = [];          // [{ id, el, content, kind, size, hist, esc, backdrop, onRequestClose, onClose, owner, showClass, handle }]
            this.hooks = { onOpen: null, onClose: null, beforeFace: null, onStack: null };   // 前の2つは NavState (履歴) 側が結ぶ。beforeFace は、どの面でも開く直前に呼ぶ (イシュー#1205)
            this._seq = 0;
        }

        /**
         * 面を開く。既に開いている id なら積み増さず既存のハンドルを返す (二重オープン)。
         * @param {HTMLElement|string} elOrId root 要素か id
         * @param {object} [spec]
         *   id         … 省略時は root の id (無ければ自動採番)
         *   kind       … 'modal'|'sheet'|'popover'|'menu'|'dialog' (既定 'modal')
         *   size       … 'sm'|'md'|'lg'|'full' (既定: root の data-ov-size か 'md')
         *   onOpen     … 'stack'|'closeOthers' (既定: popover/menu は 'closeOthers'、それ以外 'stack')
         *   esc        … ESC で閉じる面か (既定 true)。backdrop … 'close'|'ignore' (既定: modal/sheet は 'ignore'、他は 'close')
         *   hist       … 履歴に段を積む面か (既定: dialog/popover/menu は false、それ以外 true)。true なら hooks.onOpen を呼ぶ
         *   route      … 開いた時に URL (NavState route) を変える面か (イシュー#468・省略時は従来どおり route 不変)
         *   returnRoute… 閉じた時に戻す route (route 指定時のみ意味を持つ。省略時は main)
         *   onRequestClose(reason) → boolean|Promise<boolean> … 閉じる前の確認 (変更ありフォームの破棄確認の置き場)
         *   onClose(reason)       … 閉じた後片付け
         *   owner      … 'core'|'plugin:<id>'
         *   showClass  … root に付けるクラス (既定 'show'。null で付けない = 動的生成の .cfm-overlay 等)
         *   layer      … false なら data-layer/--layer を書かない (既定 true・イシュー#509)
         *   belowNotice… 保存の失敗・未保存の帯 (#app-status-bar .status-urgent) が出ている間、帯の下から始める全画面の面か。
         *                true なら data-layer と一緒に data-ov-below-notice を書く (css が top を帯の高さだけ下げる・イシュー#671)。
         *                既定: modal/sheet で layer≠false の面。全画面の popover (ホームのウィジェット選択) は true を明示する
         *   sizeTarget … .ov-* を付ける要素 (既定: root 内の .modal-content / .cfm-box、無ければ root)
         *   narrow     … 狭幅 (<=900px) の出し方 (イシュー#742)。'fit' = 中身の高さのシートとして下から出す (root に data-ov-narrow="fit")。
         *                PC 幅は size の段階のまま。省略 = 今の媒体ルール (全画面シート)。開くたびに書き直す (切り替えの値を反映)
         */
        open(elOrId, spec) {
            const s = spec || {};
            const el = typeof elOrId === 'string' ? document.getElementById(elOrId) : elOrId;
            if (!el) return null;
            const id = s.id || el.id || ('ov-' + (++this._seq));
            const existing = this.stack.find((f) => f.id === id);
            if (existing) { this._applyLayers(); return existing.handle; }
            if (typeof this.hooks.beforeFace === 'function') { try { this.hooks.beforeFace(id); } catch (e) { console.error('[overlays] hooks.beforeFace', e); } }

            const kind = KINDS.includes(s.kind) ? s.kind : 'modal';
            // size:'none' = 段階を付けない (アンカー付きの popover/menu・自前の寸法を持つ面)。重なり順だけ管理役が決める
            const noSize = s.size === 'none';
            const size = SIZES.includes(s.size) ? s.size : (SIZES.includes(el.dataset.ovSize) ? el.dataset.ovSize : 'md');
            const onOpen = s.onOpen || (TRANSIENT.includes(kind) ? 'closeOthers' : 'stack');
            if (onOpen === 'closeOthers') this.closeAll({ kinds: TRANSIENT, reason: 'closeOthers' });

            const transientOrDialog = TRANSIENT.includes(kind) || kind === 'dialog';
            const face = {
                id, el, kind, size,
                hist: typeof s.hist === 'boolean' ? s.hist : !transientOrDialog,
                route: s.route || null, // イシュー#468: 開いた時に変える NavState route (省略時は従来どおり不変)
                returnRoute: s.returnRoute || null, // 閉じた時に戻す route
                esc: s.esc !== false,
                backdrop: s.backdrop || ((kind === 'modal' || kind === 'sheet') ? 'ignore' : 'close'),
                onRequestClose: typeof s.onRequestClose === 'function' ? s.onRequestClose : null,
                onClose: typeof s.onClose === 'function' ? s.onClose : null,
                owner: s.owner || 'core',
                showClass: s.showClass === undefined ? 'show' : s.showClass,
                // layer:false = data-layer/--layer を書かない (自前の z-index を持つ面をスタックに載せるだけ・イシュー#509 U3 で記事の面の重なり順を変えないため)
                layer: s.layer !== false,
                // イシュー#671: 帯の下から始める面か (data-ov-below-notice)。既定は #660 の対象 (modal/sheet) と同じ。layer:false の面には書かない
                belowNotice: s.layer !== false && (typeof s.belowNotice === 'boolean' ? s.belowNotice : (kind === 'modal' || kind === 'sheet')),
                // イシュー#568: 開いている間、背後を inert にする面か (Tab が背後へ漏れない)。既定 = modal/dialog。
                // sheet (引き出し・記事エディタの引き出し/メニュー) と popover/menu は対象外 = 背後のスクリムのタップで閉じる今の操作を変えない
                trap: typeof s.trap === 'boolean' ? s.trap : (kind === 'modal' || kind === 'dialog'),
                // 開いた時の最初の行き先 (セレクタか、要素を返す関数)。無ければ中の見えている最初の操作要素。
                // 中身を後から描く面は、描いた後に overlays.focusInto(id) を呼ぶ (同じ決め方でもう一度入れる)
                focus: s.focus || null,
                // イシュー#935: kind:'menu' の面のキー (APG の menu)。true なら中の [role=menuitem] を ↑↓・Home/End で移り (KeyNav.rove)、
                // 開いた時は先頭の項目へ入り、Tab・Shift+Tab はメニューを閉じて開いた元へ戻す (メニューごとに keydown を書かない)
                // イシュー#952: kind を問わず、宣言した面だけ (記事のブロックの⋯ = kind:'sheet' も載せられる)
                menuKeys: s.menuKeys === true,
                content: null, handle: null,
                // イシュー#565: 開いた元 (フォーカスの戻し先)。閉じた時にここへ戻す
                // イシュー#952: 面が宣言すればそれ (iframe の中の⋯ 等・開く前に項目へ入れた面)。無ければ開いた時の activeElement
                // 関数なら閉じる時に引く (開く途中で描き直して元のボタンが入れ替わる面・本の引き出し等)
                opener: typeof s.opener === 'function' ? null : (s.opener || ((document.activeElement && document.activeElement !== document.body) ? document.activeElement : null)),
                openerFn: typeof s.opener === 'function' ? s.opener : null,
                openerRove: null, openerKey: null,
            };
            // 開いた元が矢印で動く一覧 (KeyNav.rove) の項目なら、識別子も控える (面の中の操作で一覧が描き直され、元の要素が消えても同じ項目へ戻す)
            for (let p = face.opener && face.opener.parentElement; p; p = p.parentElement) {
                if (p._kbRove) { face.openerRove = p._kbRove; face.openerKey = p._kbRove.keyOf(face.opener); break; }
            }
            const target = typeof s.sizeTarget === 'string' ? el.querySelector(s.sizeTarget)
                : (s.sizeTarget || el.querySelector('.modal-content, .cfm-box') || el);
            face.content = target;
            if (!noSize) {
                SIZES.forEach((x) => target.classList.remove('ov-' + x));
                target.classList.add('ov-' + size);
                el.dataset.ovSize = size;
            }
            el.dataset.ovKind = kind;
            if (s.narrow === 'fit') el.dataset.ovNarrow = 'fit'; else delete el.dataset.ovNarrow;
            if (face.showClass) el.classList.add(face.showClass);

            this.stack.push(face);
            this._applyLayers();
            if (face.menuKeys) this._wireMenu(face);
            this._focusInto(face);

            face.handle = {
                id, el,
                close: (reason) => this.close(id, { reason: reason || 'program' }),
                requestClose: (reason) => this.requestClose(id, reason || 'program'),
                isTop: () => this.isTop(id),
            };
            if (face.hist && typeof this.hooks.onOpen === 'function') {
                try {
                    this.hooks.onOpen(id, {
                        hist: true, el,
                        route: face.route, // イシュー#468
                        // 履歴側が「戻る」で閉じる時に呼ぶ。契約: {fromHistory} を受け取り、閉じなかった時だけ false
                        closeFn: (o) => this.close(id, { reason: 'history', fromHistory: !!(o && o.fromHistory) }),
                    });
                } catch (e) { console.error('[overlays] hooks.onOpen', e); }
            }
            return face.handle;
        }

        /** 面を閉じる (確認は通さない)。閉じたら true、開いていなければ false */
        close(id, opts) {
            const o = opts || {};
            const reason = o.reason || 'program';
            const i = this.stack.findIndex((f) => f.id === id);
            if (i === -1) return false;
            const face = this.stack[i];
            this.stack.splice(i, 1);
            // 隠す前に、面の中のフォーカスを外す。フォーカスを持ったまま要素が隠れると、
            // WebKit は Tab の起点を失い、次の Tab が動かなくなる (戻し先は _restoreFocus が決める)
            this._blurInside(face.el);
            if (face.showClass) face.el.classList.remove(face.showClass);
            delete face.el.dataset.layer;
            delete face.el.dataset.ovBelowNotice;
            face.el.style.removeProperty('--layer');
            this._applyLayers();
            if (face.onClose) { try { face.onClose(reason); } catch (e) { console.error('[overlays] onClose', e); } }
            this._restoreFocus(face);
            if (face.hist && typeof this.hooks.onClose === 'function') {
                try { this.hooks.onClose(id, { reason, fromHistory: !!o.fromHistory || reason === 'history', route: face.route ? (face.returnRoute || { view: 'main' }) : null }); }
                catch (e) { console.error('[overlays] hooks.onClose', e); }
            }
            return true;
        }

// フォーカスの戻し先 (イシュー#565)。全部の面がここを通るので、面ごとに書かない:
        //   開いた時: 面の中にフォーカスが無ければ、中の最初の操作要素へ移す (面が自前で入れる場合は邪魔しない=次のtickで確認)
        //   閉じた時: フォーカスが面の中か body に落ちていれば、開いた元へ戻す (元が消えていれば下の面の中・無ければ何もしない)
        _focusInto(face) {
            // popover/menu は既定では入れない (浮く吹き出し等)。メニューのキー (menuKeys)・背後を止める面 (trap)・行き先の宣言 (focus) があれば入れる (#935)
            if (TRANSIENT.includes(face.kind) && !face.menuKeys && !face.trap && !face.focus) return;
            setTimeout(() => {
                if (!this.stack.includes(face)) return;
                const ae = document.activeElement;
                if (ae && ae !== document.body && face.el.contains(ae)) return;
                if (ae && ae !== document.body && ae !== face.opener && _visible(ae)) return; // 面が別の場所へ入れた
                const t = this._firstTarget(face);
                if (t) { try { t.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
            }, 0);
        }

        /** 中身を後から描いた面が、描き終えた後に呼ぶ。開いた時と同じ決め方で、面の中へフォーカスを入れ直す */
        focusInto(id) {
            const face = this.stack.find((f) => f.id === id);
            if (face) this._focusInto(face);
        }

        // 最初の行き先: 面が宣言した物 (見えていれば) → 中の見えている最初の操作要素
        _firstTarget(face) {
            let t = null;
            if (typeof face.focus === 'function') { try { t = face.focus(face.el); } catch (e) { t = null; } }
            else if (typeof face.focus === 'string') t = face.el.querySelector(face.focus);
            if (t && _visible(t)) {
                if (t.tabIndex < 0 && !t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1');
                return t;
            }
            return _firstVisible(face.el);
        }

        /**
         * 押したボタンが消える時 (一覧⇄エディタ・編集⇄完了 等、面の中で見せる物を入れ替える時) の行き先。
         * 入れ替える「前」に呼ぶ: フォーカスが hideRoot の中にあれば外し (WebKit で Tab が止まらないように)、
         * 入れ替えの後に to (要素・セレクタ・要素を返す関数) が見えていればそこへ移す。
         * フォーカスが hideRoot の外にある時は何もしない (人が別の所へ移した)
         * opts.after: 入れ替えが済んだ後 (描き直しの後) に呼ぶ形。押した元は既に消えている＝フォーカスの今の場所は問わずに to へ入れる (#935)。
         * to が iframe の中の要素なら、先に枠 (frameElement) へ入ってから中の要素へ入れる (WebKit は枠を経ないと中へ入らない)
         */
        handoffFocus(hideRoot, to, { after = false } = {}) {
            // 押した元に輪が出ていなかった (マウス・指で押した) か。先に外してから移すと、ブラウザは「キーで来た」と見て
            // 行き先に輪を出す＝元の姿を引き継ぐ。輪を消す印は、キーを押すか、フォーカスが外れたら取る (イシュー#1065)
            let quiet = false;
            if (!after) {
                const root = typeof hideRoot === 'string' ? document.querySelector(hideRoot) : hideRoot;
                const ae = document.activeElement;
                if (!root || !ae || ae === document.body || !root.contains(ae)) return;
                quiet = !ae.matches(':focus-visible');
                this._blurInside(root);
            }
            // 入れ替えが描画の後になる面もあるので、行き先が見えるまで少しだけ待つ (約0.5秒で諦める)
            const tryFocus = (left) => {
                const cur = document.activeElement;
                if (!after && cur && cur !== document.body && _visible(cur)) return; // 入れ替えの中で別の所へ入った
                const t = typeof to === 'function' ? to() : (typeof to === 'string' ? document.querySelector(to) : to);
                if (!t || !_visible(t)) { if (left > 0) setTimeout(() => tryFocus(left - 1), 50); return; }
                if (t.tabIndex < 0 && !t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1');
                const fr = t.ownerDocument !== document ? t.ownerDocument.defaultView?.frameElement : null;
                // 行き先が一番上の面の外 (後から開いた面＝プレビュー等の下) なら移さない。描き直しが面を開いた後に来ても、
                // 上の面からフォーカスを奪わない (奪うと Esc が上の面へ届かない・#935 step4)。閉じかけの面なら少し待つ
                const top = this.top();
                if (top && top.el && !top.el.contains(fr || t)) { if (left > 0) setTimeout(() => tryFocus(left - 1), 50); return; }
                if (fr && document.activeElement !== fr) { try { fr.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
                if (quiet && !fr) this._quietFocus(t);
                try { t.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
            };
            // 入れ替えは同じ処理の中で済むことが多い＝その処理が終わった直後 (microtask) に先ず試す。
            // setTimeout まで待つと、その間に BODY を見た別の口 (下の面の先頭へ入れる等) が先に入れてしまう
            queueMicrotask(() => tryFocus(10));
        }

        // 移したフォーカスに輪を出さない印 (css の [data-focus-quiet])。次にキーを押すか、フォーカスが外れるまで
        _quietFocus(t) {
            t.setAttribute('data-focus-quiet', '');
            const off = () => {
                t.removeAttribute('data-focus-quiet');
                document.removeEventListener('keydown', off, true);
                t.removeEventListener('blur', off);
            };
            document.addEventListener('keydown', off, true);
            t.addEventListener('blur', off);
        }

        // イシュー#935: メニューのキー。項目は role が menuitem・menuitemradio・menuitemcheckbox の、見えている物。Tab で外へ出る代わりに閉じて開いた元へ戻す
        _wireMenu(face) {
            const el = face.el;
            if (window.KeyNav && !el._kbRove) {
                // イシュー#952: 押せない項目 (disabled) は飛ばす (フォーカスが入らず止まるため)。隠れた項目は rove が飛ばす
                window.KeyNav.rove(el, { item: '[role^="menuitem"]:not([disabled])', key: (it) => it.id || it.getAttribute('aria-label') || it.textContent.trim() });
            }
            if (el._ovMenuTab) return;
            el._ovMenuTab = true;
            el.addEventListener('keydown', (e) => {
                // 聞き手は要素に1回だけ付くので、今開いている面を要素から引く (最初に開いた時の face を覚えると、2回目から効かない)
                const now = this.stack.find((f) => f.el === el);
                if (e.key !== 'Tab' || e.defaultPrevented || !now) return;
                e.preventDefault();
                this.requestClose(now.id, 'tab');
            });
        }

        _blurInside(el) {
            const ae = document.activeElement;
            if (ae && ae !== document.body && el.contains(ae) && typeof ae.blur === 'function') { try { ae.blur(); } catch (e) { /* ignore */ } }
        }

        _restoreFocus(face) {
            const ae = document.activeElement;
            if (ae && ae !== document.body && !face.el.contains(ae) && _visible(ae)) return; // 既に別の場所へ移っている
            // 開いた元が消えている・隠れている時は、下の面の中の見えている最初の操作要素へ (無ければ何もしない＝blur 済み)
            let t = face.opener && face.opener.isConnected && _visible(face.opener) ? face.opener : null;
            if (!t && face.openerFn) { let x = null; try { x = face.openerFn(); } catch (e) { x = null; } if (x && x.isConnected && _visible(x)) t = x; }
            if (!t && face.openerRove && face.openerKey != null && face.openerRove.focusKey(face.openerKey)) return;
            if (!t) {
                const under = this.stack[this.stack.length - 1];
                t = under ? _firstVisible(under.el) : null;
            }
            if (t) { try { t.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
        }

                /** 閉じる要求 (ESC・×・戻る)。面の onRequestClose が false を返せば閉じない (false を返す) */
        async requestClose(id, reason) {
            const face = this.stack.find((f) => f.id === id);
            if (!face) return false;
            if (face.onRequestClose) {
                let ok;
                try { ok = await face.onRequestClose(reason || 'program'); } catch (e) { console.error('[overlays] onRequestClose', e); ok = false; }
                if (ok === false) return false;
            }
            return this.close(id, { reason: reason || 'program' });
        }

        /** まとめて閉じる (上から順)。kinds を渡せばその種類だけ。閉じた数を返す */
        closeAll(opts) {
            const o = opts || {};
            const targets = this.stack.filter((f) => !o.kinds || o.kinds.includes(f.kind)).reverse();
            targets.forEach((f) => this.close(f.id, { reason: o.reason || 'program' }));
            return targets.length;
        }

        /** 開いたまま大きさの段階を変える (公開記事モーダル: 一覧=lg → 編集=full 等) */
        setSize(id, size) {
            const face = this.get(id);
            if (!face || !SIZES.includes(size) || !face.content) return false;
            SIZES.forEach((x) => face.content.classList.remove('ov-' + x));
            face.content.classList.add('ov-' + size);
            face.size = size;
            face.el.dataset.ovSize = size;
            return true;
        }

        top() { return this.stack.length ? this.stack[this.stack.length - 1] : null; }
        isTop(id) { const t = this.top(); return !!t && t.id === id; }
        has(id) { return this.stack.some((f) => f.id === id); }
        get(id) { return this.stack.find((f) => f.id === id) || null; }
        stackInfo() { return this.stack.map((f, n) => ({ id: f.id, kind: f.kind, size: f.size, layer: n, owner: f.owner })); }
        // 背後の inert を今の DOM で付け直す。面より前に出す帯 ([data-ov-above]) を出し入れ・作り直した時に呼ぶ (イシュー#660)
        refreshInert() { this._applyEdge(); this._applyInert(); }

        // スタック内の位置 n を data-layer と --layer (CSS 変数) に書く。z-index は CSS 側が calc(帯 + n) で決める。
        // 帯の下から始める面には data-ov-below-notice も書く (data-layer と同じ時に書き、close で一緒に消す・イシュー#671)
        _applyLayers() {
            let n = 0; // layer:false の面は数えない = 他の面の data-layer を載せ替え前と同じ値に保つ (イシュー#509)
            this.stack.forEach((f) => {
                if (f.layer === false) return;
                f.el.dataset.layer = String(n);
                f.el.style.setProperty('--layer', String(n));
                if (f.belowNotice) f.el.dataset.ovBelowNotice = '';
                n++;
            });
            this._applyEdge();
            this._applyInert();
            // 面の重なりが変わった後 (開いた・閉じた) に呼ぶ。履歴の段を積まない面でも呼ばれる (イシュー#1210)
            if (typeof this.hooks.onStack === 'function') { try { this.hooks.onStack(this.stack); } catch (e) { console.error('[overlays] hooks.onStack', e); } }
        }

        // 左の列を残すページ (hooks.inertKeep が返す要素に入っている) の縁にかかる部品 (HTML の [data-ov-edge]・左の列のつまみ) を、
        // そのページのすぐ上に出す。ページが無い時は元の重なりに戻す (イシュー#1147)
        _applyEdge() {
            if (typeof document === 'undefined') return;
            document.querySelectorAll('[data-ov-edge]').forEach((el) => {
                const page = this.stack.filter((f) => f.layer !== false && this._inertKeep(f.id).includes(el)).pop();
                el.dataset.ovEdge = page ? 'on' : '';
                if (page) el.style.setProperty('--layer', String(Number(page.el.dataset.layer) + 1));
                else el.style.removeProperty('--layer');
            });
        }

        // 面を開いている間も押せるまま残す要素
        _inertKeep(id) {
            if (typeof this.hooks.inertKeep !== 'function') return [];
            try { return this.hooks.inertKeep(id) || []; } catch (e) { console.error('[overlays] hooks.inertKeep', e); return []; }
        }

        // 背後の inert (イシュー#568・#556 報告の4)。全部の面がここを通るので、面ごとに書かない:
        //   最前面の trap 面の外側 (body から面までの道筋の兄弟) に inert を付ける。面より上の popover/menu・toast・
        //   hooks.inertKeep(id) が返す要素 (PC の「行き先」の面ではサイドバー) は残す。
        //   自分が付けた inert だけを外す = 元から inert の要素 (ホーム表示中の本棚 #bookshelf-view 等) は触らない
        _applyInert() {
            if (typeof document === 'undefined' || !document.body) return;
            const prev = this._inerted || [];
            prev.forEach((el) => { if (el.isConnected) el.inert = false; });
            this._inerted = [];
            let ti = -1;
            for (let i = this.stack.length - 1; i >= 0; i--) { if (this.stack[i].trap) { ti = i; break; } }
            if (ti === -1) return;
            const top = this.stack[ti];
            if (!top.el || !top.el.isConnected) return;
            const keep = [top.el, document.getElementById('toast-container'), document.getElementById('shortcut-peek')]; // shortcut-peek: 押している間のキーの一覧 (面の上でも読み上げに乗せる)
            // 面より前に出す帯 ([data-ov-above]・保存の失敗/未保存の行・イシュー#660) も残す。最前面が確認ダイアログの時は残さない
            // (ダイアログの背後は全部押せない = ダイアログで選ぶのが先)
            if (top.kind !== 'dialog') document.querySelectorAll('[data-ov-above]').forEach((el) => keep.push(el));
            this.stack.slice(ti + 1).forEach((f) => keep.push(f.el));
            this._inertKeep(top.id).forEach((el) => keep.push(el));
            const keepSet = new Set(keep.filter((el) => el && el.isConnected));
            const path = new Set();
            keepSet.forEach((el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) path.add(p); });
            const walk = (parent) => {
                Array.from(parent.children).forEach((c) => {
                    if (keepSet.has(c)) return;
                    if (path.has(c)) { walk(c); return; }
                    if (/^(SCRIPT|STYLE|TEMPLATE|LINK|META)$/.test(c.tagName) || c.inert) return;
                    c.inert = true;
                    this._inerted.push(c);
                });
            };
            walk(document.body);
        }

        // 移行期の橋渡し (イシュー#367 step3〜5): まだ管理役経由に書き換えていない .modal が .show を付け外ししたら、
        // スタックに載せ外しする = 「開いた順 = 重なり順」を全モーダルで即時に成立させる (同じ z-index の DOM 順に依存しない)。
        // 管理役経由で開いた面は has(id) で弾くので二重には載らない。全面が移行したら撤去する
    }

    window.OverlayManager = OverlayManager;
    if (!window.overlays) window.overlays = new OverlayManager();
})();
