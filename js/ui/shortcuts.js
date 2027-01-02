// キーの割り当ての1か所の定義 (表 DEFS)。キーの一覧はこの表から作る。
// キーを足す・変える時は、先にこの表に行を足す (tests/unit/shortcut-defs.test.js が js の中のキーの判定と表を両方向に突き合わせる)。
// 決まりの正本は docs/ui-standards/KB.md の KB-08、書き方は docs/ui-standards/implementation.md の「キーの割り当て」。
//
// 行の形: { id, keys, screens, label, inInput, src, context?, easymde? }
//   keys    … 'Mod+K' の書き方。Mod は Mac なら ⌘ (metaKey)・ほかは Ctrl (ctrlKey)。Mac の判定はこのファイルの isMac だけ
//   screens … 'global' (どの画面でも) か 'home' 'book-list' 'book-detail' 'memo' 'article-editor' 'publish' 'settings' 'palette' 'confirm'
//   inInput … 入力欄 (input・textarea・CodeMirror 等) にフォーカスがある時も効くか
//   src     … そのキーを実際に判定しているファイル (EasyMDE の行は割り当てを渡しているファイル)
//   context … 画面の中の一部にフォーカスがある時だけ効く物 (つまみ・星・欄 等)。同じ画面で同じキーが重なってよいのは context が違う時だけ
//   easymde … 長文メモ・文章ブロックの EasyMDE の操作の名前 (shortcuts の名前)。キーは EasyMDE の書き方へ直して渡す
// 口:
//   Shortcuts.match(id, e)      … e がその行のキーか
//   Shortcuts.on(id, fn)        … どの画面でも効くキーの動きを登録する (document の keydown 1つで動かす)
//   Shortcuts.onKeyUp(fn)       … 離した時 (keyup・窓から外れた時) に呼ぶ。押している間だけ出す物 (キーの一覧) が使う
//   Shortcuts.attach(doc)       … 別の文書 (記事エディタの iframe) にも同じ keydown・keyup を付ける
//   Shortcuts.list(screens)     … その画面の行 (どの画面でもの行は別に 'global' で引く)
//   Shortcuts.currentScreens()  … 今の画面 (一番上の面→無ければ本文の画面)
//   Shortcuts.keyText(keys)     … 表示の字 (Mac は ⌘・ほかは Ctrl)
//   Shortcuts.hint(id)          … 画面に添えるキーの字。幅900以下では空 (キーを出さない)
//   Shortcuts.paintHints(root)  … data-key-hint="行の id" の要素へキーの字を書く。data-key-title が在れば title に「名前（キー）」を書く
//   Shortcuts.SCREEN_NAMES       … 画面の名前 (一覧の見出し)
//   Shortcuts.easymdeShortcuts() … EasyMDE の shortcuts に渡す値
(function () {
    'use strict';

    const DEFS = [
        // どの画面でも
        { id: 'palette.toggle', keys: ['Mod+K'], screens: ['global'], label: '検索とコマンドを開く・閉じる', inInput: true, src: 'js/ui/shortcuts.js' },
        { id: 'pane.left', keys: ['Mod+['], screens: ['global'], label: '左の列を開く・畳む', inInput: true, src: 'js/ui/shortcuts.js' },
        { id: 'pane.right', keys: ['Mod+]'], screens: ['global'], label: '右の列を開く・畳む', inInput: true, src: 'js/ui/shortcuts.js' },
        { id: 'pane.both', keys: ['Mod+\\'], screens: ['global'], label: '左右の列を開く・畳む', inInput: true, src: 'js/ui/shortcuts.js' },
        { id: 'surface.close', keys: ['Escape'], screens: ['global'], label: '一番上の画面・窓を閉じる', inInput: true, src: 'js/ui/surface.js' },
        { id: 'help.open', keys: ['?'], screens: ['global'], label: '押している間、キーの一覧を出す', inInput: false, src: 'js/ui/shortcuts.js' },
        { id: 'help.openMod', keys: ['Mod+/'], screens: ['global'], label: '押している間、キーの一覧を出す（文字の欄の中でも）', inInput: true, src: 'js/ui/shortcuts.js' },
        { id: 'help.scroll', keys: ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'], screens: ['global'], label: 'キーの一覧の中を動かす', context: 'キーの一覧を出したまま', inInput: true, src: 'js/bookshelf.js' },
        { id: 'focus.next', keys: ['Tab', 'Shift+Tab'], screens: ['global'], label: '次・前の操作へ移る', inInput: true, src: null },

        // メニュー (role=menu・重なり管理役の menuKeys・イシュー#935。APG の menu の型)
        { id: 'menu.move', keys: ['ArrowUp', 'ArrowDown'], screens: ['global'], context: 'メニュー', label: 'メニューの項目を移る', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'menu.ends', keys: ['Home', 'End'], screens: ['global'], context: 'メニュー', label: 'メニューの先頭・末尾の項目へ', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'menu.leave', keys: ['Tab', 'Shift+Tab'], screens: ['global'], context: 'メニュー', label: 'メニューを閉じて開いたボタンへ戻る', inInput: false, src: 'js/overlay-manager.js' },

        // 左の列の本棚の木 (イシュー#1129。APG の Tree View の型)
        { id: 'tree.move', keys: ['ArrowUp', 'ArrowDown'], screens: ['global'], context: '左の列の本棚', label: '本棚を移る', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'tree.fold', keys: ['ArrowRight', 'ArrowLeft'], screens: ['global'], context: '左の列の本棚', label: '子の本棚を開く・閉じる', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'tree.ends', keys: ['Home', 'End'], screens: ['global'], context: '左の列の本棚', label: '先頭・末尾の本棚へ', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'tree.open', keys: ['Enter', 'Space'], screens: ['global'], context: '左の列の本棚', label: '本棚を開く', inInput: false, src: 'js/ui/key-nav.js' },

        // ⌘K
        { id: 'palette.move', keys: ['ArrowUp', 'ArrowDown'], screens: ['palette'], label: '行を移る', inInput: true, src: 'js/bookshelf.js' },
        { id: 'palette.run', keys: ['Enter'], screens: ['palette'], label: '選んだ行を実行する', inInput: true, src: 'js/bookshelf.js' },

        // ホーム
        { id: 'card.open', keys: ['Enter', 'Space'], screens: ['home'], label: '本棚のカードを開く', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'homeRow.move', keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], screens: ['home'], context: '表紙・本棚の並び', label: '並びの中の本・本棚を移る', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'homeRow.ends', keys: ['Home', 'End'], screens: ['home'], context: '表紙・本棚の並び', label: '並びの先頭・末尾の本・本棚へ', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'widget.move', keys: ['ArrowUp', 'ArrowDown'], screens: ['home'], context: 'ウィジェットのつまみ', label: 'ウィジェットを上下へ動かす（編集中）', inInput: false, src: 'js/dashboard.js' },

        // 本の一覧
        { id: 'list.move', keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], screens: ['book-list'], label: '本を移る', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'list.ends', keys: ['Home', 'End'], screens: ['book-list'], label: '先頭・末尾の本へ', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'list.open', keys: ['Enter'], screens: ['book-list'], label: '本の詳細を開く（選択中は無効）', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'list.space', keys: ['Space'], screens: ['book-list'], label: '本の詳細を開く（選択中は本を選択）', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'reorder.cancel', keys: ['Escape'], screens: ['book-list'], context: 'ドラッグ中', label: '並べ替えを取り消す', inInput: false, src: 'js/ui/reorder.js' },

        // 本の詳細
        { id: 'rating.step', keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], screens: ['book-detail'], context: '星', label: '評価を1つ下げる・上げる', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'rating.ends', keys: ['Home', 'End'], screens: ['book-detail'], context: '星', label: '評価をなし・最大にする', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'detail.readDate', keys: ['Enter'], screens: ['book-detail'], context: '読了日の欄', label: '読了日を決める', inInput: true, src: 'js/screens/book-detail.js' },

        // 本を手動で追加・アイコンの選択
        { id: 'addBook.asin', keys: ['Enter'], screens: ['add-book'], context: 'ASIN の欄', label: '本の情報を取得する', inInput: true, src: 'js/bookshelf.js' },
        { id: 'addBook.submit', keys: ['Enter'], screens: ['add-book'], context: 'タイトル・著者・表紙画像の URL の欄', label: '本を追加する', inInput: true, src: 'js/bookshelf.js' },
        { id: 'icon.use', keys: ['Enter'], screens: ['icon-picker'], context: 'アイコンの欄', label: '入力したアイコンを選択', inInput: true, src: 'js/bookshelf.js' },

        // 長文メモ・文章ブロック (EasyMDE)。リンクの Mod+K は割り当てない (どの画面でも Mod+K は検索)
        { id: 'md.bold', keys: ['Mod+B'], screens: ['memo'], label: '太字', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleBold' },
        { id: 'md.italic', keys: ['Mod+I'], screens: ['memo'], label: '斜体', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleItalic' },
        { id: 'md.headingSmaller', keys: ['Mod+H'], screens: ['memo'], label: '見出し（一段小さく）', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleHeadingSmaller' },
        { id: 'md.headingBigger', keys: ['Shift+Mod+H'], screens: ['memo'], label: '見出し（一段大きく）', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleHeadingBigger' },
        { id: 'md.ul', keys: ['Mod+L'], screens: ['memo'], label: '箇条書き', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleUnorderedList' },
        { id: 'md.ol', keys: ['Mod+Alt+L'], screens: ['memo'], label: '番号付きの箇条書き', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleOrderedList' },
        { id: 'md.check', keys: ['Shift+Mod+L'], screens: ['memo'], label: 'チェックリスト', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleCheckList' },
        { id: 'md.quote', keys: ["Mod+'"], screens: ['memo'], label: '引用', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleBlockquote' },
        { id: 'md.code', keys: ['Mod+Alt+C'], screens: ['memo'], label: 'コード', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleCodeBlock' },
        { id: 'md.image', keys: ['Mod+Alt+I'], screens: ['memo'], label: '画像', inInput: true, src: 'js/bookshelf.js', easymde: 'drawImage' },
        { id: 'md.clean', keys: ['Mod+E'], screens: ['memo'], label: '書式を外す', inInput: true, src: 'js/bookshelf.js', easymde: 'cleanBlock' },
        { id: 'md.preview', keys: ['Mod+P'], screens: ['memo'], label: 'プレビュー', inInput: true, src: 'js/bookshelf.js', easymde: 'togglePreview' },
        { id: 'md.side', keys: ['F9'], screens: ['memo'], label: '横に並べてプレビュー', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleSideBySide' },
        { id: 'md.full', keys: ['F11'], screens: ['memo'], label: '全画面', inInput: true, src: 'js/bookshelf.js', easymde: 'toggleFullScreen' },

        // 記事の一覧
        { id: 'artList.move', keys: ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'], screens: ['publish'], context: '記事の一覧', label: '記事を移る', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'artList.ends', keys: ['Home', 'End'], screens: ['publish'], context: '記事の一覧', label: '先頭・末尾の記事へ', inInput: false, src: 'js/ui/key-nav.js' },
        { id: 'artList.open', keys: ['Enter', 'Space'], screens: ['publish'], context: '記事の一覧', label: '記事を開く（選択中は記事を選択）', inInput: false, src: 'js/ui/key-nav.js' },

        // 記事エディタ
        { id: 'art.blockMove', keys: ['ArrowUp', 'ArrowDown', 'Alt+ArrowUp', 'Alt+ArrowDown'], screens: ['article-editor'], context: 'ブロックのつまみ', label: 'ブロックを上下へ動かす', inInput: false, src: 'js/screens/article-editor.js' },
        { id: 'art.itemMove', keys: ['ArrowUp', 'ArrowDown', 'Alt+ArrowUp', 'Alt+ArrowDown'], screens: ['article-editor'], context: '本棚ブロックの本のつまみ', label: '本を上下へ動かす', inInput: false, src: 'js/screens/article-editor.js' },
        { id: 'art.tagAdd', keys: ['Enter'], screens: ['article-editor'], context: 'タグの欄', label: 'タグを足す', inInput: true, src: 'js/screens/article-editor.js' },

        // 本棚管理 (イシュー#1114)
        { id: 'shelves.name', keys: ['Enter'], screens: ['shelves'], context: '本棚の名前の欄', label: '本棚の名前を保存する', inInput: true, src: 'js/screens/shelves-page.js' },

        // 設定
        { id: 'settings.username', keys: ['Enter'], screens: ['settings'], context: 'ユーザー名の欄', label: 'ユーザー名を保存する', inInput: true, src: 'js/screens/settings.js' },

        // 確認の窓
        { id: 'confirm.yes', keys: ['Enter'], screens: ['confirm'], label: 'はい', inInput: true, src: 'js/ui-feedback.js' },
    ];

    // 一番上の面の id → 画面。表に無い面は 'other' (この画面だけのキーは無い)
    const SURFACE_SCREENS = {
        'command-palette': 'palette',
        'book-memo-modal': 'memo',
        'art-fs': 'memo',
        'publish-pages-modal': 'publish', // 記事エディタは .art-editing で分ける (currentScreens)
        'art-publish-modal': 'publish',
        'settings-modal': 'settings',
        'shelves-page': 'shelves',
        'plugins-modal': 'settings',
        'add-book-modal': 'add-book',
        'icon-picker-modal': 'icon-picker',
    };

    // 画面の名前 (一覧の「この画面」の見出し)
    const SCREEN_NAMES = {
        'home': 'ホーム', 'book-list': '本の一覧', 'book-detail': '本の詳細', 'memo': '読書ノート',
        'article-editor': '記事エディタ', 'publish': '記事エディタ', 'settings': '設定', 'shelves': '本棚管理', get 'palette'() { return '検索' + hintParen('palette.toggle'); },
        'add-book': '本を手動で追加', 'icon-picker': 'アイコンの選択', 'confirm': '確認', 'other': 'この画面',
    };

    const isMac = () => /Mac/.test((typeof navigator !== 'undefined' && navigator.platform) || '');

    // 'Shift+Mod+H' → { mod, shift, alt, key }。'+' のキー自体は無い (表に足す時はここを直す)
    function parse(combo) {
        const parts = combo.split('+');
        const key = parts.pop();
        const m = new Set(parts);
        return { mod: m.has('Mod'), shift: m.has('Shift'), alt: m.has('Alt'), key };
    }

    function keyName(e) {
        if (e.key === ' ' || e.key === 'Spacebar') return 'Space';
        return e.key;
    }

    function matchCombo(combo, e) {
        const c = parse(combo);
        const mac = isMac();
        const modOn = mac ? (e.metaKey && !e.ctrlKey) : (e.ctrlKey && !e.metaKey);
        const modOff = !e.metaKey && !e.ctrlKey;
        if (c.mod ? !modOn : !modOff) return false;
        if (!!e.altKey !== c.alt) return false;
        const k = keyName(e);
        if (c.key.length === 1 && /[a-z]/i.test(c.key)) {
            if (!!e.shiftKey !== c.shift) return false;
            return k.toLowerCase() === c.key.toLowerCase();
        }
        if (c.shift && !e.shiftKey) return false;
        return k === c.key;
    }

    const byId = new Map(DEFS.map((d) => [d.id, d]));

    function match(id, e) {
        const d = byId.get(id);
        if (!d || !e) return false;
        return d.keys.some((k) => matchCombo(k, e));
    }

    function isTyping(e) {
        const t = e && e.target;
        if (!t || t.nodeType !== 1) return false;
        if (t.isContentEditable) return true;
        const tag = t.tagName;
        if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
        if (tag === 'INPUT') return !/^(button|checkbox|radio|range|submit|reset|color|file|image)$/i.test(t.type || '');
        return !!(t.closest && t.closest('.CodeMirror'));
    }

    const handlers = new Map(); // id → fn
    function dispatch(e) {
        if (window.Surface.isComposing(e)) return; // IME の変換中は何もしない (判定は js/ui/surface.js の1か所)
        for (const [id, fn] of handlers) {
            const d = byId.get(id);
            if (!d.inInput && isTyping(e)) continue;
            if (!match(id, e)) continue;
            e.preventDefault();
            fn(e);
            return;
        }
    }

    // 離した時 (押している間だけ出す物・キーの一覧) の受け手。keyup と、窓から外れた時 (blur) に呼ぶ
    const upHandlers = new Set();
    function dispatchUp(e) { for (const fn of upHandlers) fn(e); }
    function onKeyUp(fn) {
        upHandlers.add(fn);
        if (typeof document !== 'undefined') attach(document);
    }

    const attached = new WeakSet();
    function attach(doc) {
        if (!doc || attached.has(doc)) return;
        attached.add(doc);
        doc.addEventListener('keydown', dispatch);
        doc.addEventListener('keyup', dispatchUp);
        const win = doc.defaultView;
        if (win) win.addEventListener('blur', () => dispatchUp({ type: 'blur' }));
    }

    function on(id, fn) {
        if (!byId.has(id)) throw new Error('Shortcuts: 表に無い id ' + id);
        handlers.set(id, fn);
        if (typeof document !== 'undefined') attach(document);
    }

    function list(screens) {
        const want = new Set(Array.isArray(screens) ? screens : [screens]);
        return DEFS.filter((d) => d.screens.some((s) => want.has(s)));
    }

    function currentScreens() {
        const out = [];
        const ov = window.overlays;
        const top = ov && ov.top ? ov.top() : null;
        if (top) {
            let s = SURFACE_SCREENS[top.id] || 'other';
            if (top.id === 'publish-pages-modal' && document.querySelector('.art-modal-content.art-editing')) s = 'article-editor';
            out.push(s);
            return out;
        }
        const body = document.body.classList;
        const detail = body.contains('book-detail-pinned');
        const page = body.contains('app-view-bookshelf') ? 'book-list' : 'home';
        const a = document.activeElement;
        const inDetail = detail && a && a.closest && a.closest('#app-detail');
        if (inDetail) out.push('book-detail', page);
        else { out.push(page); if (detail) out.push('book-detail'); }
        return out;
    }

    const MAC_TEXT = { Mod: '⌘', Shift: '⇧', Alt: '⌥' };
    const PC_TEXT = { Mod: 'Ctrl', Shift: 'Shift', Alt: 'Alt' };
    const KEY_TEXT = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Escape: 'Esc', Space: 'Space', Enter: 'Enter' };
    function keyText(keys) {
        const mac = isMac();
        const t = mac ? MAC_TEXT : PC_TEXT;
        return (Array.isArray(keys) ? keys : [keys]).map((combo) => {
            const parts = combo.split('+');
            const key = parts.pop();
            const k = KEY_TEXT[key] || (key.length === 1 ? key.toUpperCase() : key);
            return parts.map((p) => t[p] || p).concat(k).join(mac ? '' : '+');
        });
    }

    // 画面に添えるキーの字 (イシュー#1129)。キーの字を画面に書く所は、直に書かずここを通す
    function hint(id) {
        const narrow = typeof window !== 'undefined' && window.viewport && window.viewport.isNarrow();
        return narrow || !byId.has(id) ? '' : keyText(byId.get(id).keys[0])[0];
    }
    function hintParen(id) { const t = hint(id); return t ? '（' + t + '）' : ''; }
    function paintHints(root) {
        (root || document).querySelectorAll('[data-key-hint]').forEach((el) => {
            const id = el.dataset.keyHint;
            if (el.dataset.keyTitle) el.title = el.dataset.keyTitle + hintParen(id);
            else { el.textContent = hint(id); el.hidden = !el.textContent; }
        });
    }

    // EasyMDE の書き方 ('Shift-Cmd-H')。Cmd は EasyMDE が Mac 以外で Ctrl に直す
    function easymdeShortcuts() {
        const out = { drawLink: null }; // Mod+K はどの画面でも検索 (リンクはツールバーのボタン)
        for (const d of DEFS) {
            if (!d.easymde) continue;
            out[d.easymde] = d.keys[0].split('+').map((p) => (p === 'Mod' ? 'Cmd' : p)).join('-');
        }
        return out;
    }

    const Shortcuts = { DEFS, SURFACE_SCREENS, SCREEN_NAMES, isMac, match, on, onKeyUp, attach, list, currentScreens, keyText, hint, hintParen, paintHints, easymdeShortcuts, isTyping };
    if (typeof window !== 'undefined') window.Shortcuts = Shortcuts;
    if (typeof module !== 'undefined' && module.exports) module.exports = Shortcuts;
})();
