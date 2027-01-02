// 取込画面 (js/screens/import.js)
// イシュー#543 (U8c): bookshelf.js の VirtualBookshelf が持っていた取込画面(Kindle 等の取込モーダル・
// 取込の手順画面・取込結果の表示)専用メソッド26個(モーダルの開閉/端末判定/レーン表示6 + 本選択UI6 +
// 選択本の取込実行1 + ファイル/貼付/クリップボード入力4 + ブックマークレット/ショートカットのコード
// 生成とコピー5 + Amazon連携の起動とリレー受信待ち3 + 取込結果表示1 = 26。範囲の確定は
// docs/char/u8c-step1-scope.md §1) を、ここへ移した(移動のみ・本文は1行も書き換えていない)。
//
// 取り付け方 (Plan A・U7(article-editor.js)/U8a(settings.js)/U8b(book-detail.js)と同じ形・
// docs/char/u7-step1-scope.md §7参照):
// 下の class 本体に書いたメソッドは、匿名クラスの prototype から記述子を取り出し、
// VirtualBookshelf.prototype へそのまま上書き定義する。class構文のまま(オブジェクトリテラルの
// カンマ区切りに変換しない)なので、各メソッドの見出し・本体は元のbookshelf.jsと一字一句同じ。
// 呼ばれる時の this は今までと同じ VirtualBookshelf インスタンスを指す
// (window.bookshelf.showImportModal(...) などは無変更で動く・テストの直接呼び出し・
// plugin-api.jsからの呼び出しも同様。今回はplugin-api.jsからの直接参照は0件・§4参照)。
//
// 混在メソッドについての注記(②承認2026-11-13・#543 step1 §7-2):
//  - openAmazonForBookmarklet・_startKindleRelayPoll・_stopKindleRelayPoll の3件は、通信/タイマー本体
//    (fetch・setInterval・postMessageリスナー・setTimeout)と画面DOM更新/画面遷移(#import-relay-statusの
//    表示切替・showImportModal/showBookSelectionForImport呼び出し)が1メソッド内に混在している。
//    ②承認基準「混在時は本文無変更を優先し画面側として扱ってよい」に従い、3件とも分割せず丸ごと
//    画面側(ここ)へ移した。
//  - importSelectedBooks も、実データ登録は別クラス(js/book-manager.js BookManager.importSelectedBooks、
//    65行)への1行委任(this.bookManager.importSelectedBooks(...))のみで、本体は選択UIのハンドラ+
//    取込結果表示のオーケストレーション。画面側の処理として移した(②承認)。
//
// JSDocコメントの帰属についての注記(実測・#543 step1 §1-E):
//  - _buildKindleBookmarkletPanelCode の直前には2つのJSDocブロックが連続している。1つ目
//    (「Amazon Kindle ライブラリページで実行されるブックマークレットのコードを生成...」)は実際には
//    _buildKindleBookmarkletCode(このファイルの少し下)の説明で、2つ目(「Amazon 蔵書一覧ページに
//    一意id...」)が_buildKindleBookmarkletPanelCode自身の説明(U8a/U8bで見つかった同種のJSDoc
//    帰属ズレと同じパターン)。両方とも本イシューの移動対象メソッドを説明しているため、並び替えずに
//    元のbookshelf.jsにあった連続したテキストのまま、ひと塊で移した(本文無変更の原則を優先)。
//
// 依存一覧(足場・docs/char/u8c-step1-scope.md §2/§3を参照。次の段=クラス化・注入の材料。今回はしない):
//  - 実データの登録本体(画面ではない・別クラス): js/book-manager.js BookManager.importSelectedBooks
//    (importSelectedBooks内でthis.bookManager.importSelectedBooks(...)として1行委任)
//  - VirtualBookshelf 側に残した、取込専用ではないメソッド/状態:
//    this.bookManager.getAllBooks()(蔵書一覧の正本・重複チェック用)/ this.userData(._storage.exclusions・
//    .bookOrder・.settings)/ this.books / this.applyFilters() / this.updateStats() / this.saveUserData()
//  - nav/overlay/Surfaceの共通基盤(画面ではない・bookshelf.js側に残る・今回は移さない):
//    setupEventListeners/_overlays/_surface 等。setupEventListeners内の複数バインドが、ここへ移した
//    画面メソッドをthis経由で呼ぶ(showImportModal/importFromFile/importFromPasteInput/
//    readClipboardForImport/openAmazonForBookmarklet/copyKindleBookmarklet/_cancelKindleImportWait/
//    closeImportModal)。visibilitychangeリスナー(bookshelf.js側)が_startKindleRelayPollが設定する
//    this._kindleRelayTickを読む。コマンドパレット定義・本棚一覧の空状態アクション・_navReopenマップも
//    showImportModalをthis経由で呼ぶ。いずれもPlan Aではthis.経由のため、ファイルを移しても無変更で動く
//  - 取込メソッド群の行範囲に挟まっているが取込画面ではない(今回は動かさない・別画面/別領域):
//    本棚一覧のKindle区分フィルタ(_kindleCategoriesOf/_updateKindleFilterUI)・本の詳細保存/ASIN移行
//    (saveBookChanges/migrateUserData)・一覧カードのメモ表示ヘルパー(updateMemoPreview等)・
//    プラグイン管理画面(showPluginsModal等7件、U8aの見落とし)は、U8a補完(イシュー#544)で
//    settings.jsへ移動済み(show/closePluginsModalはデッドコードとして削除)・
//    プラグイン公開可否の収集(_collectPublishablePluginIds、js/exporter.jsが使うデータ層)・
//    手動追加モーダル(showAddBookModal)。詳細はdocs/char/u8c-step1-scope.md §2
//  - 他画面からこの一覧の名前を直接読み書きする箇所(bookshelf.js側に残る・無変更で動く):
//    一覧は docs/char/u8c-step1-scope.md §3/§4 参照

// イシュー#983: Kindle の受信待ちの控え (sessionStorage)・15分・待ちの後に拾う上限・ハブにつながらない知らせの回数
const KINDLE_RELAY_KEY = 'bookshelf.kindleRelay.v1';
const KINDLE_RELAY_TTL = 15 * 60 * 1000;
const KINDLE_RELAY_PICKUP_LIMIT = 60 * 60 * 1000;
const KINDLE_RELAY_FAIL_SHOW = 5;

class _ImportMethods {
    /**
     * 届いた行から、取り込める行だけを取り出す (イシュー#1211)。渡した物は書き換えない。
     * - 番号 (ASIN) の無い行は外す。蔵書・★・本棚はどれも番号で本を見分けるので、番号なしで入れると別の本と混ざる
     * - 番号も題も同じ行は、同じ本が重なって届いた物なので、先の1行だけにする。
     *   番号が同じで題が違う行は別の本 (上巻と下巻など) なので、両方残す (イシュー#480)
     * @returns {{books: object[], noNumber: number}}
     */
    _acceptImportRows(list) {
        const books = [];
        const seen = new Set();
        let noNumber = 0;
        for (const item of (Array.isArray(list) ? list : [])) {
            if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
            const asin = (typeof item.asin === 'string' || typeof item.asin === 'number') ? String(item.asin).trim() : '';
            if (!asin) { noNumber++; continue; }
            const key = JSON.stringify([asin, String(item.title ?? '').normalize('NFKC').trim()]);
            if (seen.has(key)) continue;
            seen.add(key);
            books.push(item.asin === asin ? item : { ...item, asin });
        }
        return { books, noNumber };
    }

    /** 本を選ぶ所を出す。中継・直接・貼り付け・ファイルの全部がここを通る。並べる本が1冊も無い時は進まない */
    showBookSelectionForImport(list, source) {
        const { books, noNumber } = this._acceptImportRows(list);
        if (noNumber > 0) toast(`番号の無い本${noNumber}冊は、取り込めません。`, { type: books.length ? 'warn' : 'error' });
        else if (books.length === 0) toast('取り込みデータではありません。', { type: 'error' });
        if (books.length === 0) return;

        this.pendingImportBooks = books;
        this.importSource = source;
        // 取り込むファイルにある除外中の本の書誌は、書誌の写しへ補う (除外は外さない・取り込む本にも入れない・イシュー#675)。届いた時だけ
        if (((this.userData._storage && this.userData._storage.exclusions) || []).length > 0) this._fillExcludedBooksFrom(books);

        // 届いた時は、新しい本の全部に印を付ける。在る本と除外した本の印は、照らし直しが外す
        this._importPicked = new Set(books.keys());
        this._importBase = new Set(books.keys());
        document.getElementById('show-existing-books').checked = false;
        this._bindImportPicker();
        this._refreshImportPick();
        this._showImportPicker();
        this._scrollImportPage(0);
    }

    /** 手順の箱を隠して、本を選ぶ所だけを出す */
    _showImportPicker() {
        document.querySelector('.import-options').style.display = 'none';
        document.getElementById('import-results').style.display = 'none';
        document.getElementById('book-selection').style.display = 'block';
    }

    _scrollImportPage(top) {
        const body = document.getElementById('import-page-body');
        if (body) body.scrollTop = top;
    }

    /**
     * 選んでいる途中の一覧を、今の蔵書と除外で照らし直して描く (イシュー#1211)。
     * 一覧と印は画面の外に持つ: pendingImportBooks＝届いた行、_importPicked＝印の付いた行の番号、_importBase＝届いた時の印。
     * 新しい本でなくなった行は印を外す。後から新しい本に変わった行 (除外を戻した・消した) には印を付けない。
     * ページを出した時・蔵書が変わった時 (_onLibraryChanged)・書く直前の3か所から呼ぶ
     */
    _refreshImportPick() {
        const rows = this.pendingImportBooks;
        if (!rows) return;
        this._importPicked = this._importPicked || new Set();
        this._importBase = this._importBase || new Set();
        const inLibrary = new Set(this.bookManager.getAllBooks().map(book => book.asin));
        const excluded = new Set((this.userData._storage && this.userData._storage.exclusions) || []);
        this._importKinds = rows.map(b => (inLibrary.has(b.asin) ? 'have' : (excluded.has(b.asin) ? 'excluded' : 'new')));
        for (const marks of [this._importPicked, this._importBase]) {
            for (const i of [...marks]) if (this._importKinds[i] !== 'new') marks.delete(i);
        }
        this._importHasUpdates = this.bookManager.planImport(this._importStatusRows()).updates.length > 0;
        this._renderImportPick();
    }

    _renderImportPick() {
        const rows = this.pendingImportBooks;
        const kinds = this._importKinds;
        const count = (test) => rows.filter(test).length;
        const line = (parts) => {
            const div = document.createElement('div');
            for (const text of parts) { const span = document.createElement('span'); span.textContent = text; div.appendChild(span); }
            return div;
        };
        const revoked = count(b => b.statusFromPlatformSearch === 'Revoked');
        const kuPrime = count(b => b.originType === 'Ku' || b.originType === 'Prime');
        const plans = [revoked ? `利用終了: ${revoked}冊` : '', kuPrime ? `Kindle Unlimited・Prime Reading: ${kuPrime}冊` : ''].filter(Boolean);
        document.getElementById('book-list-stats').replaceChildren(
            line([`届いた本は${rows.length}冊です。`, `まだ取り込んでいない本は${count((b, i) => kinds[i] === 'new')}冊です。`]),
            ...(plans.length ? [line([plans.join('・')])] : [])
        );

        const showAll = document.getElementById('show-existing-books').checked;
        const list = document.createDocumentFragment();
        rows.forEach((book, index) => {
            const kind = kinds[index];
            if (kind !== 'new' && !showAll) return;
            const item = document.createElement('label'); // 行のどこを押しても印が替わる
            item.className = `book-selection-item${kind === 'have' ? ' existing-book' : (kind === 'excluded' ? ' excluded-book' : '')}`;
            item.dataset.bookIndex = index;
            item.innerHTML = BookList.selectionItemInnerHtml(book, {
                index,
                isBlocked: kind !== 'new',
                isPicked: this._importPicked.has(index),
                stateLabel: kind === 'have' ? '取り込み済み' : (kind === 'excluded' ? '除外した本' : '')
            });
            list.appendChild(item);
        });
        // 描き直す間に一覧の高さが0になると、送った位置が一番上へ戻るので、同じ位置へ置き直す
        const body = document.getElementById('import-page-body');
        const top = body ? body.scrollTop : 0;
        document.getElementById('book-list').replaceChildren(list);
        if (body && body.scrollTop !== top) body.scrollTop = top;
        this._syncImportPick();
    }

    /** 印の数・まとめて選ぶボタン・下の段を、今の印に合わせる */
    _syncImportPick() {
        const picked = this._importPicked.size;
        const fresh = this._importKinds.filter(kind => kind === 'new').length;
        document.getElementById('selected-count').textContent = picked;
        const all = document.getElementById('select-all-books');
        all.textContent = fresh > 0 && picked === fresh ? 'すべて解除' : 'すべて選択';
        all.disabled = fresh === 0;

        // 在る本の状態 (4つの値) は、選ばなくても更新される (イシュー#41・#68)。印が0冊の時は、それだけをするボタンになる
        const button = document.getElementById('import-selected-books');
        const nothing = picked === 0 && !this._importHasUpdates;
        button.textContent = this._importBusy ? '取り込み中' : (picked === 0 && !nothing ? '状態だけ更新する' : '選択した本を取り込む');
        button.disabled = nothing && !this._importBusy;
        const hint = document.getElementById('import-pick-hint');
        hint.hidden = !button.disabled;
        hint.textContent = button.disabled ? (fresh > 0 ? '本を選ぶと、取り込めます。' : '新しい本はありません。') : '';
    }

    _bindImportPicker() {
        // DOM は静的・再生成しない前提の一度きり配線 (届くたびの重複登録 = 取り込みの二重発火の防止)
        if (this._bookSelectionBound) return;
        this._bookSelectionBound = true;
        // 取り込み中は、印・切り替え・戻る・2回目のどれも受けない
        document.getElementById('book-selection').addEventListener('click', (e) => {
            if (!this._importBusy || !e.target.closest('button, label, input')) return;
            e.preventDefault();
            e.stopPropagation();
            toast('取り込みが終わっていません。', { type: 'warn' });
        }, true);
        document.getElementById('show-existing-books').addEventListener('change', () => this._renderImportPick());
        document.getElementById('select-all-books').addEventListener('click', () => {
            const fresh = [...this._importKinds.keys()].filter(i => this._importKinds[i] === 'new');
            this._importPicked = new Set(this._importPicked.size === fresh.length ? [] : fresh);
            document.querySelectorAll('#book-list input[type="checkbox"]').forEach((cb) => { cb.checked = this._importPicked.has(Number(cb.value)); });
            this._syncImportPick();
        });
        document.getElementById('book-list').addEventListener('change', (e) => {
            const i = Number(e.target.value);
            if (e.target.checked) this._importPicked.add(i); else this._importPicked.delete(i);
            this._syncImportPick();
        });
        document.getElementById('import-selected-books').addEventListener('click', () => this.importSelectedBooks());
        document.getElementById('cancel-import').addEventListener('click', () => this.cancelImport());

        const place = () => this._placeImportToast();
        document.getElementById('import-page-body').addEventListener('scroll', place, { passive: true });
        window.addEventListener('resize', place);
        if (typeof ResizeObserver === 'function') {
            const ro = new ResizeObserver(place); // 出た・隠れた・一覧の長さや段の折り返しが変わった
            for (const el of document.querySelectorAll('#book-selection, #book-selection > .import-actions')) ro.observe(el);
        }
    }

    /**
     * 知らせを、下の段の2つのボタンに重ねない (イシュー#1211)。選ぶ所が一番上のページに出ている間だけ、段の上へ出す (css の body.import-picking)。
     * 段の高さは1段と2段が在り、場所は一覧の長さと送った位置で変わるので、測る。
     * 一覧が短くて段の下に空き (知らせ2つ分の240) が在る時は、元の所でも重ならないので動かさない
     */
    _placeImportToast() {
        const bar = document.querySelector('#book-selection > .import-actions');
        const r = bar && this._topPageFace() === 'import-modal' ? bar.getBoundingClientRect() : null;
        const lift = !!(r && r.height) && window.innerHeight - r.bottom < 240;
        document.body.classList.toggle('import-picking', lift);
        if (lift) document.body.style.setProperty('--ip-b', `${Math.round(window.innerHeight - r.top) + 8}px`);
    }

    /** 届いた行のうち、蔵書に在る本の行 (状態だけを更新する分)。除外した本は触らない */
    _importStatusRows() {
        const existingASINs = new Set(this.bookManager.getAllBooks().map(b => b.asin));
        const excludedASINs = new Set((this.userData._storage && this.userData._storage.exclusions) || []);
        return (this.pendingImportBooks || []).filter(b => existingASINs.has(b.asin) && !excludedASINs.has(b.asin));
    }

    // 取り込み中の2回目は受けない (イシュー#1211)。disabled にすると押した事が届かず知らせを出せないので、aria-disabled にする
    async importSelectedBooks() {
        if (this._importBusy) { toast('取り込みが終わっていません。', { type: 'warn' }); return; }
        if (SyncConfigManager.pageMoved()) return; // 書けないので何もせず、一覧と印を残す。知らせは pageMoved が出す (イシュー#1166)
        const button = document.getElementById('import-selected-books');
        this._importBusy = true;
        if (button) { button.setAttribute('aria-disabled', 'true'); button.textContent = '取り込み中'; }
        try {
            // ［取り込み中］を1回描いてから書く。裏のタブでは描画が来ないので、待つのは長くても0.2秒
            await new Promise((resolve) => {
                setTimeout(resolve, 200);
                if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => setTimeout(resolve));
            });
            if (!SyncConfigManager.pageMoved()) await this._runImport();
        } finally {
            this._importBusy = false;
            if (button) button.removeAttribute('aria-disabled');
            this._refreshImportPick(); // 失敗した時。終わった後は一覧が無いので何もしない
        }
    }

    async _runImport() {
        const rows = this.pendingImportBooks;
        if (!rows) return; // 待つ間に、別の一覧 (ハイライト) が届いて消えた
        const source = this.importSource;
        // 一覧を出した後に蔵書が変わっていても2冊にしない。ここから書き終わりまで、間に待ちを挟まない
        this._refreshImportPick();
        const selectedBooks = rows.filter((b, i) => this._importPicked.has(i)); // 行の順 (並びは今までと同じになる)
        const statusRows = this._importStatusRows();
        if (selectedBooks.length === 0 && !this._importHasUpdates) return; // 押す間に全部が在る本になった。ボタンの横に出る

        // 番号が同じで題が違う本は、両方取り込んで知らせる (本を失わせない・イシュー#480。番号は本の詳細で付け直せる・イシュー#484)
        const counts = new Map();
        for (const b of selectedBooks) counts.set(b.asin, (counts.get(b.asin) || 0) + 1);
        const sameNumber = [...counts.values()].filter((c) => c > 1).length;

        let results;
        try {
            results = await this._writeImport([...selectedBooks, ...statusRows]);
        } catch (error) {
            console.error('選択インポートエラー:', error);
            toast(error && error.name === 'QuotaExceededError'
                ? '端末の空き容量が足りないため、取り込めませんでした。'
                : '取り込めませんでした。蔵書と選んだ印は、押す前のままです。', { type: 'error' });
            return;
        }

        // ここから先は書けた後。表示を更新する
        if (sameNumber > 0) toast(`番号が同じ別の本が${sameNumber}組在ります。本の詳細で番号を付け直せます。`, { type: 'warn' });
        if (this.pendingImportBooks === rows) {
            this._dropImportList();
            this.showImportResults(results);
        } else toast(this._importResultLines(results).join(''), { type: 'success' }); // 書く間に別の一覧が届いた時は、そちらを残す
        this.applyFilters();
        this.updateStats();
        // 左ツリーの冊数・ホームの蔵書数を描き直す (新規分も再取込のマージも・イシュー#605)
        this._onLibraryChanged();

        // 実取込の成功 = 初回準備 (PC 拡張) が済んでいる証拠として自動フラグ (PC 専用化 C-248)
        if (source === 'bookmarklet' || source === 'relay') {
            const setup = this._importSetupFlags();
            if (!setup.pc) {
                setup.pc = true;
                try { localStorage.setItem('bookshelf_import_setup', JSON.stringify(setup)); } catch (_) {}
            }
        }
    }

    /**
     * 取り込む行を、蔵書と並びの両方に書く。全部書けるか、何も変わらないか (イシュー#1211)。書けなければ、戻してから投げる。
     * saveUserData は端末への書き込みの失敗を投げずに _deviceSaveFailed を立てる。保存先が在る人は保存先に残るので、
     * 保存先が無い時だけ失敗に数える。保存先へ送る所の失敗は、ここでは見ない (再試行と状態の帯が受け持つ)
     */
    async _writeImport(rows) {
        const ud = this.userData;
        if (!ud.bookOrder) ud.bookOrder = {};
        if (!Array.isArray(ud.bookOrder.all)) ud.bookOrder.all = [];
        const order = ud.bookOrder.all; // 「すべての本」の books と同じ配列の事があるので、戻す時も置き換えない
        const before = {
            order: [...order],
            stamps: ud.settings && ud.settings._updatedAt,
            snap: this._syncedSnap,
            deviceFailed: this._deviceSaveFailed,
            pending: localStorage.getItem('virtualBookshelf_pendingSync')
        };
        const results = await this.bookManager.importSelectedBooks(rows);
        try {
            this.books = this.bookManager.getAllBooks();
            // bookOrder.all の先頭に新規追加分を反映
            const allOrderSet = new Set(order);
            for (const imported of results.imported) {
                if (!allOrderSet.has(imported.asin)) {
                    this.userData.bookOrder.all.unshift(imported.asin);
                }
            }
            await this.saveUserData();
            if (this._deviceSaveFailed && !this._isSyncReady()) throw new DOMException('userData', 'QuotaExceededError');
        } catch (error) {
            results.undo();
            order.length = 0;
            before.order.forEach(asin => order.push(asin));
            ud.bookOrder.all = order;
            // 更新の時刻と比べる元も戻す。残すと、変わっていない並びが「今替えた」事になり、ほかの端末の新しい並びに勝つ
            if (ud.settings) {
                if (before.stamps === undefined) delete ud.settings._updatedAt;
                else ud.settings._updatedAt = before.stamps;
            }
            this._syncedSnap = before.snap;
            this._deviceSaveFailed = before.deviceFailed;
            try {
                if (before.pending === null) localStorage.removeItem('virtualBookshelf_pendingSync');
                else localStorage.setItem('virtualBookshelf_pendingSync', before.pending);
            } catch (_) { /* 読めない端末では印も無い */ }
            throw error;
        }
        return results;
    }

    /** ［取り込み方の一覧へ戻る］。届いた時の印から変えていたら確かめる */
    async cancelImport() {
        const rows = this.pendingImportBooks;
        const changed = this._importPicked.size !== this._importBase.size || [...this._importPicked].some(i => !this._importBase.has(i));
        if (changed && !(await confirmDialog({
            title: '取り込み方の一覧へ戻りますか？',
            message: '選んだ印と、届いた本の一覧が消えます。',
            okLabel: '戻る',
            danger: true
        }))) return;
        if (this.pendingImportBooks !== rows) return; // 確かめる間に別の一覧が届いた
        this._dropImportList();
        document.querySelector('.import-options').style.display = '';
        this._scrollImportPage(0);
    }

    /** 届いた一覧と印を捨てて、選ぶ所を隠す。捨てるのは、取り込み終えた・別の一覧が届いた・［取り込み方の一覧へ戻る］の時だけ */
    _dropImportList() {
        document.getElementById('book-selection').style.display = 'none';
        document.getElementById('book-list').replaceChildren();
        this.pendingImportBooks = null;
        this._importPicked = this._importBase = this._importKinds = null;
        this.importSource = null;
    }

    /**
     * 本を取り込むページ (#/import・面は import-modal・イシュー#1180) を開く。開き方は本棚管理のページ (showBookshelfManager) と同じ。
     * 選んでいる途中の一覧が在れば、どの入口・「進む」・URL から来ても、選ぶ所をそのまま出す (イシュー#1211)。
     * keep: 利用者が入口を押した時。もう開いているページなら、終わった後の字などを消さない
     * fresh: ハイライトの一覧が届いた時。本の一覧を捨てて、手順の所から始める
     */
    showImportModal({ keep = false, fresh = false } = {}) {
        const modal = document.getElementById('import-modal');
        this._bindImportPage();
        const opened = this._overlays().has('import-modal');
        if (fresh && this.pendingImportBooks) this._dropImportList();
        const picking = !!this.pendingImportBooks;
        if (picking) { this._refreshImportPick(); this._showImportPicker(); }
        else if (!(keep && opened)) this._resetImportPage();
        if (!opened) {
            const close = (o) => this.closeImportModal(o);
            const nav = this.nav;
            const from = nav ? ['drawer', 'command-palette'].filter((id) => nav.hasFace(id)) : [];
            this._closeOverlayFacesSilently();
            this._overlays().open(modal, { kind: 'modal', size: 'lg', hist: false });
            // 引き出し・検索の窓から来た時は、その段をこのページの段で置き換える (「←」で引き出しに戻らない)
            if (from.length) this._surface().switchTo(from, 'import-modal', { close, route: { view: 'import' } });
            else this._surface().open('import-modal', { close, route: { view: 'import' } });
            if (picking) this._scrollImportPage(this._importScrollTop || 0); // 離れた時に見ていた所から
        } else if (this._topPageFace() !== 'import-modal') {
            // もう下に在る = 上に載っているページ (設定・本棚管理) の段の数だけ戻る
            const f = this.nav.state.faces, i = f.findIndex((x) => x.id === 'import-modal');
            if (i >= 0 && i < f.length - 1) history.go(i - (f.length - 1));
        } else if (this.nav && this.nav.hasFace('drawer')) this._closeDrawer(); // もう開いているページの上の引き出しから来た
        this._updateSidebarActive();
        // イシュー#983: 待ちが終わった後に Amazon 側で押された分があれば拾う (走っている間は1本)
        this._pickUpKindleRelay();
    }

    _bindImportPage() {
        const back = document.getElementById('import-page-back');
        if (!back || back.dataset.bound) return;
        back.dataset.bound = '1';
        back.addEventListener('click', () => this.closeImportModal());
    }

    // 中身を初めの姿 (手順の所) へ戻す
    _resetImportPage() {
        // 毎回リセット: 選択画面のまま閉じても次回は必ず方式一覧から（旧: closeImportModal が
        // #import-results しか戻さず .import-options が display:none のまま残るバグの根治）
        const opts = document.querySelector('.import-options');
        if (opts) opts.style.display = '';
        const sel = document.getElementById('book-selection');
        if (sel) sel.style.display = 'none';
        const res = document.getElementById('import-results');
        if (res) { res.style.display = 'none'; res.innerHTML = ''; }
        this._renderImportLanes();
        // 受信待ち中でなければステータスを隠す（ポーリング / PC 待機の in-flight が正）
        const st = document.getElementById('import-relay-status');
        if (st && !this._kindleImportInFlight) st.hidden = true;
    }

    /**
     * 本を取り込むページを閉じる (「←」・Esc・「戻る」・ほかの画面へ移る時)。道は本棚管理のページと同じ
     * @param {{fromHistory?: boolean}} [opts] popstate 起点なら履歴を消費済みのため back しない
     */
    closeImportModal({ fromHistory = false } = {}) {
        const body = document.getElementById('import-page-body');
        if (this.pendingImportBooks && body) this._importScrollTop = body.scrollTop; // 隠すと一番上へ戻るので控える
        this._overlays().close('import-modal', { reason: fromHistory ? 'history' : 'button' });
        // 結果表示をリセット
        const resultsDiv = document.getElementById('import-results');
        resultsDiv.style.display = 'none';
        resultsDiv.innerHTML = '';
        if (!fromHistory) this._surface().close('import-modal', { route: this._surface().parent('import-modal') || { view: 'main' } });
        this._updateSidebarActive();
    }

    /** 取込モーダルの端末レーンを UA から自動判定 ('pc' | 'ios' | 'android') */
    _detectImportDevice() {
        const ua = navigator.userAgent || '';
        if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios'; // iPadOS の Mac 偽装対策
        if (/Android/.test(ua)) return 'android';
        return 'pc';
    }

    /** レーン別の初回準備完了フラグ ({pc:true,...})。端末固有のため localStorage (userData 同期に載せない) */
    _importSetupFlags() {
        try { return JSON.parse(localStorage.getItem('bookshelf_import_setup')) || {}; } catch (_) { return {}; }
    }

    /**
     * 取込モーダルの端末タブ・レーン表示・初回準備の開閉・接続状態別文言を一括反映。
     * 「取り込みデータを渡す」(#import-method-data) は、パソコンではいつも畳み、スマホでは開く (ADR-280)。
     */
    _renderImportLanes() {
        // PC 専用 (C-248)。レーンは import-lane-pc の 1 本のみ・端末タブなし。
        // 主経路は取込ブックマーク (ADR-054・拡張機能は配布しない)。スマホは案内文のみ表示。
        const isPc = this._detectImportDevice() === 'pc';
        const laneEl = document.getElementById('import-lane-pc');
        if (laneEl) laneEl.hidden = !isPc;
        const mobileNote = document.getElementById('import-mobile-note');
        if (mobileNote) mobileNote.hidden = isPc;
        const setup = this._importSetupFlags();
        const setupEl = document.getElementById('import-setup-pc');
        if (setupEl) {
            const done = !!setup.pc;
            setupEl.open = !done;
            // 手順1の注記: 未登録=「最初の1回だけ」/ 登録済み (実取込成功で自動記録)=「登録済み」
            const state = setupEl.querySelector('.import-setup-state');
            if (state) state.textContent = done ? '登録済' : '最初の1回だけ';
        }
        const dataEl = document.getElementById('import-method-data');
        if (dataEl) dataEl.open = !isPc;
        // ハイライトの行は畳んで始める。確かめ待ち・届くのを待つ間は、中の物が見えるように開けておく
        const hlLane = document.getElementById('import-hl-lane');
        if (hlLane) hlLane.open = !!this._pendingHighlights || (this._kindleImportInFlight && this._kindleWaitKind === 'highlights');
        // 取込ブックマーク: ドラッグ登録用に href へ javascript: コードを注入
        const bml = document.getElementById('kindle-bookmarklet-link');
        if (bml) bml.href = this._buildKindleBookmarkletCode();
        this._renderHighlightsLane(isPc);
        // GIF スロット: media URL が非空のレーンだけ <img> を描画 (空なら空箱を出さない)
        document.querySelectorAll('#import-modal [data-import-media]').forEach((slot) => {
            const src = (KINDLE_IMPORT_MEDIA && KINDLE_IMPORT_MEDIA[slot.dataset.importMedia]) || '';
            if (src) {
                slot.hidden = false;
                if (slot.dataset.mediaSrc !== src) {
                    slot.dataset.mediaSrc = src;
                    slot.innerHTML = '';
                    const img = document.createElement('img');
                    img.src = src; img.alt = ''; img.loading = 'lazy'; img.className = 'import-media-gif';
                    slot.appendChild(img);
                }
            } else {
                slot.hidden = true;
                if (slot.firstChild) { slot.innerHTML = ''; delete slot.dataset.mediaSrc; }
            }
        });
    }

    /** 「準備完了にする」: レーンの初回準備を完了として記録し、以後は初回準備を畳む */
    // 旧「準備完了にする」ボタンは C-281 で廃止 (ステップ形式化)。フラグは実取込成功時に自動で立つ

    /** 受信待ち（PC postMessage 待機 / リレーポーリング）を手動で中止する */
    _cancelKindleImportWait() {
        if (this._kindleImportCleanup) {
            this._kindleImportCleanup('cancel');
        } else {
            this._stopKindleRelayPoll();
            this._kindleImportInFlight = false;
        }
        toast('受信待ちを中止しました。', { type: 'info' });
    }

    /**
     * ファイルからKindleデータをインポート
     */
    async importFromFile() {
        const fileInput = document.getElementById('kindle-file-input');
        if (!fileInput.files || fileInput.files.length === 0) {
            toast('ファイルを選択してください。');
            return;
        }

        let text;
        try {
            text = await fileInput.files[0].text();
        } catch (error) {
            console.error('ファイル読み込みエラー:', error);
            toast('ファイルを読み込めませんでした。', { type: 'error' });
            return;
        }
        this._importFromText(text, 'file');
    }

    /** 貼り付け / クリップボードの字から取込 (拡張の無いスマホでブックマークレット経路を完結させる) */
    importFromPastedText(text) {
        const raw = String(text || '').trim();
        if (!raw) { toast('取り込みデータを貼り付けてください。'); return; }
        this._importFromText(raw, 'paste');
    }

    /**
     * 渡された字を読んで、本を選ぶ所 (ハイライトなら確かめの欄) へ進む。貼り付けとファイルの両方がここを通る (イシュー#1211)。
     * 受理形: 配列 `[..]` (ブックマークレット/ファイル) / `{items:[..]}` / `{books:[..]}`。受け取れない時は知らせだけ出して進まない
     */
    _importFromText(text, source) {
        let parsed;
        try {
            parsed = JSON.parse(text);
        } catch (e) {
            toast(source === 'paste'
                ? '取り込みデータではありません。「コピーしました」と出た内容を全部貼ってください。'
                : '取り込みデータではありません。', { type: 'error' });
            return;
        }
        // ハイライト用の取込ブックマークがコピーした物 (イシュー#934) は type で見分ける
        if (this._isHighlightsPayload(parsed)) { this._showHighlightsConfirm(parsed.items); return; }
        const books = [parsed, parsed && parsed.items, parsed && parsed.books].find(Array.isArray);
        if (!books) { toast('取り込みデータではありません。', { type: 'error' }); return; }
        if (books.length === 0) { toast('取り込みデータに本がありません。', { type: 'error' }); return; }
        this.showBookSelectionForImport(books, source);
    }

    /** テキストエリアに貼り付けられた内容から取込 */
    importFromPasteInput() {
        const ta = document.getElementById('kindle-paste-input');
        this.importFromPastedText(ta ? ta.value : '');
    }

    /** クリップボードを読み取り、テキストエリアに反映して取込 (権限が無ければ手動貼り付けへ誘導) */
    async readClipboardForImport() {
        try {
            const text = await navigator.clipboard.readText();
            const ta = document.getElementById('kindle-paste-input');
            if (ta) ta.value = text;
            this.importFromPastedText(text);
        } catch (e) {
            toast('クリップボードを読めませんでした。欄に手で貼り付けてください。', { type: 'warn' });
            // 「取り込みデータを渡す」を開いて貼り付け先へフォーカス
            const d = document.getElementById('import-method-data');
            if (d) { d.open = true; d.scrollIntoView({ block: 'nearest' }); }
            const ta = document.getElementById('kindle-paste-input');
            if (ta) ta.focus();
        }
    }

    /**
     * Amazon Kindle ライブラリページで実行されるブックマークレットのコードを生成
     * - window.csrfToken と認証 cookie を使って Amazon の内部 API を叩く
     * - ?bs_relay=UUID&bs_hub=URL があれば hub リレー経由で送信（iOS/Android 対応）
     * - window.opener がある場合は postMessage（PC 拡張フロー）
     * - どちらもなければクリップボードにコピー（フォールバック）
     */
    /**
     * Amazon 蔵書一覧ページに一意 id (bs-import-progress) の表示を出し、
     * 起動→取得中(n/total)→送信中→完了/失敗 を表示する (イシュー#89)。
     * <style> 注入・setAttribute('style',…) は使わず style.cssText で当てる (CSP の style-src-attr 対象外)。
     * 呼び直すたびに同 id の古い表示を除去する = 進捗表示は最終結果パネルに置き換わって残らない。
     * 完了/失敗のうちユーザーが読む必要のある内容 (clipboard 完了・失敗理由・csrfToken 不在) だけ閉じるボタン付き
     * 全画面パネルにする。進捗中 (closable=false) は全画面暗幕にすると fetch が詰まった時に操作不能になる
     * (fetch はタイムアウトしないため中止手段が無くなる) ため、ページ操作を奪わない画面上部の固定バナーにする
     * (ADR-071 追記・②レビュー指摘の是正)。
     */
    _buildKindleBookmarkletPanelCode() {
        return `var bp=function(msg,isErr,closable){var o=document.getElementById('bs-import-progress');if(o)o.remove();var v=document.createElement('div');v.id='bs-import-progress';if(closable){v.style.cssText='position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,.9);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;font-family:sans-serif';}else{v.style.cssText='position:fixed;top:0;left:0;right:0;z-index:2147483647;background:rgba(15,23,42,.92);display:flex;align-items:center;justify-content:center;padding:10px 16px;font-family:sans-serif;box-shadow:0 2px 10px rgba(0,0,0,.35);pointer-events:none';}var p=document.createElement('div');p.style.cssText='color:'+(isErr?'#fca5a5':'#fff')+';font-size:'+(closable?'17px':'14px')+';line-height:1.6;text-align:center;max-width:'+(closable?'520px':'90%')+';word-break:break-word';p.textContent=msg;v.appendChild(p);if(closable){var x=document.createElement('button');x.textContent='閉じる';x.style.cssText='font-size:14px;padding:10px 24px;border:0;border-radius:8px;background:#475569;color:#fff;cursor:pointer';x.onclick=function(){v.remove();};v.appendChild(x);}document.body.appendChild(v);return p;};var bu=function(el,msg){if(el&&el.isConnected)el.textContent=msg;};`;
    }

    _buildKindleBookmarkletCode() {
        // 2026-08-18 実測(イシュー#41): itemStatusList は "Active"/"Expired" の2値のみ意味を持ち、
        // それ以外は無視される。明示指定では最大846件までしか取れず取りこぼしが出るため、
        // itemStatusList を渡さず全件取得する(kindle_bookshelf_exporter content.js と同じ方針)。
        // 安全弁: Active のみの件数(ao)を基準に、全件取得(items)がそれを下回ったら失敗させる。
        const panelSrc = this._buildKindleBookmarkletPanelCode();
        const fetchSrc = `var fp=async function(st,isl){var body={contentType:"Ebook",contentCategoryReference:"booksAll",showSharedContent:true,fetchCriteria:{sortOrder:"DESCENDING",sortIndex:"DATE",startIndex:st,batchSize:100,totalContentCount:-1},surfaceType:"Desktop"};if(isl)body.itemStatusList=isl;var p=JSON.stringify(body);var r=await fetch("https://www.amazon.co.jp/hz/mycd/digital-console/ajax",{headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({activity:"GetContentOwnershipData",activityInput:p,csrfToken:c}),method:"POST",credentials:"include"});var j=await r.json();if(j.success===false)throw new Error(JSON.stringify(j.error));return j.GetContentOwnershipData;};`;
        const code = `(async()=>{${panelSrc}var m=bp('bookshelf: 蔵書を取得しています…',false,false);try{var c=window.csrfToken;if(!c){for(var si=0;si<document.scripts.length;si++){var mm=(document.scripts[si].textContent||"").match(/csrfToken['"]?\\s*[:=]\\s*['"]([^'"]{8,})['"]/);if(mm){c=mm[1];break;}}}if(!c){var te=document.querySelector('input[name="csrfToken"], meta[name="csrfToken"]');c=te?(te.value||te.content||null):null;}if(!c){bp('Amazon の蔵書一覧のページで押してください。URL: digital-console/contentlist/booksAll',true,true);return;}${fetchSrc}var ao=await fp(0,["Active"]);var aoc=ao.numberOfItems||0;var f0=await fp(0);var t=f0.numberOfItems||0;var fc=f0.items.length;bu(m,'bookshelf: 蔵書を取得しています…（'+fc+'/'+t+'件）');var ss=[];for(var s2=100;s2<t;s2+=100)ss.push(s2);var rest=await Promise.all(ss.map(function(s3){return fp(s3).then(function(d){fc+=d.items.length;bu(m,'bookshelf: 蔵書を取得しています…（'+fc+'/'+t+'件）');return d;});}));var items=f0.items;for(var ri=0;ri<rest.length;ri++)items=items.concat(rest[ri].items);if(items.length===0)throw new Error('本が0冊でした。Amazon のページの作りが変わったかもしれません。');if(items.length<aoc)throw new Error('取得件数('+items.length+'件)が「Active」のみの件数('+aoc+'件)を下回りました。');var pl=items.map(function(i){return{title:i.title,authors:i.authors,acquiredTime:i.acquiredTime,readStatus:i.readStatus,asin:i.asin,productImage:i.productImage,originType:i.originType,statusFromPlatformSearch:i.statusFromPlatformSearch,lendingType:i.lendingType,lendingStatus:i.lendingStatus};});bu(m,'bookshelf: '+pl.length+'件を送信しています…');var u=new URLSearchParams(location.search);var rid=u.get('bs_relay');var hub=u.get('bs_hub');if(rid&&hub){try{await fetch(hub+'/kindle/relay',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:rid,items:pl})});bp(pl.length+'冊をアプリに送りました。アプリのタブに戻ってください。',false,true);return;}catch(re){console.warn('relay failed:',re);}}if(window.opener&&!window.opener.closed){window.opener.postMessage({type:'kindleBookshelfExport',ok:true,items:pl},'*');bp(pl.length+'冊をアプリに送りました。',false,false);try{window.close();}catch(_){}setTimeout(function(){bp(pl.length+'冊をアプリに送りました。このタブを閉じてください。',false,true);},1000);return;}await navigator.clipboard.writeText(JSON.stringify(pl));bp(pl.length+'冊をコピーしました。アプリの「取り込みデータを渡す」に貼り付けてください。',false,true);}catch(e){console.error(e);var msg=e.message||String(e);if(window.opener&&!window.opener.closed){window.opener.postMessage({type:'kindleBookshelfExport',ok:false,error:msg},'*');}bp('失敗: '+msg,true,true);}})();`;
        return 'javascript:' + encodeURIComponent(code);
    }

    /**
     * ハイライト用の取込ブックマーク (イシュー#934)。Amazon のノートブック (read.amazon.co.jp/notebook) で押す。
     * 読み方は js/kindle-notebook-scraper.js の factory をそのまま埋め込む (中身を二重に持たない)。
     * 本の一覧を下へ送って揃え → 1冊ずつ (同時3本・本ごとに2回やり直し) 読む → 1冊でも駄目なら何も送らない。
     * 送る順は蔵書の取込ブックマークと同じ: bs_relay が在ればハブの /kindle/relay (items = 本ごとの配列)
     * → opener へ postMessage {type:'kindleHighlightsExport', ok, items} → クリップボード
     * (クリップボードは {type:'kindleHighlightsExport', items} の JSON = 貼り付けの側で蔵書と見分ける)。
     */
    _buildKindleHighlightsBookmarkletCode() {
        const S = (typeof window !== 'undefined' && window.KindleNotebookScraper) || globalThis.KindleNotebookScraper;
        if (!S || typeof S.factory !== 'function') throw new Error('KindleNotebookScraper が読み込まれていません');
        const panelSrc = this._buildKindleBookmarkletPanelCode();
        const factorySrc = S.factory.toString();
        const sendSrc = `var u=new URLSearchParams(location.search);var rid=u.get('bs_relay');var hub=u.get('bs_hub');var sum=st.books+'冊・'+st.items+'件';if(rid&&hub){try{var rr=await fetch(hub+'/kindle/relay',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:rid,items:pl})});if(!rr.ok)throw new Error('HTTP '+rr.status);bp('ハイライト（'+sum+'）をアプリに送りました。アプリのタブに戻ってください。',false,true);return;}catch(re){console.warn('relay failed:',re);}}if(window.opener&&!window.opener.closed){window.opener.postMessage({type:'kindleHighlightsExport',ok:true,items:pl},'*');bp('ハイライト（'+sum+'）をアプリに送りました。',false,false);try{window.close();}catch(_){}setTimeout(function(){bp('ハイライト（'+sum+'）をアプリに送りました。このタブを閉じてください。',false,true);},1000);return;}await navigator.clipboard.writeText(JSON.stringify({type:'kindleHighlightsExport',items:pl}));bp('ハイライト（'+sum+'）をコピーしました。アプリの「取り込みデータを渡す」に貼り付けてください。',false,true);`;
        const code = `(async()=>{${panelSrc}var K=(${factorySrc})();if(!K.isNotebookPage(location,document)){bp('Amazon のノートブックのページで押してください。URL: read.amazon.co.jp/notebook',true,true);return;}var m=bp('bookshelf: 本の一覧を読んでいます…',false,false);try{var lib=document.getElementById('kp-notebook-library');var books=await K.collectBookList(document,{scroll:function(){var el=lib||document.scrollingElement;if(el)el.scrollTop=el.scrollHeight;},wait:function(ms){return new Promise(function(r){setTimeout(r,ms);});},onProgress:function(n){bu(m,'bookshelf: 本の一覧を読んでいます…（'+n+'冊）');}});if(books.length===0)throw new Error('ハイライトのある本が見つかりませんでした（段: 本の一覧・形: '+K.summarizeShape(document)+'）');bu(m,'bookshelf: ハイライトを読んでいます…（0/'+books.length+'冊）');var pl=await K.scrapeAll(books,{base:location.origin+'/notebook',fetchHtml:async function(url){var r=await fetch(url,{credentials:'include'});if(!r.ok)throw new Error('HTTP '+r.status);return r.text();},parseHtml:function(h){return new DOMParser().parseFromString(h,'text/html');},onProgress:function(d,t){bu(m,'bookshelf: ハイライトを読んでいます…（'+d+'/'+t+'冊）');}});var st=K.countItems(pl);bu(m,'bookshelf: '+st.books+'冊・'+st.items+'件を送信しています…');${sendSrc}}catch(e){console.error(e);var msg=(e&&e.message)||String(e);if(window.opener&&!window.opener.closed){window.opener.postMessage({type:'kindleHighlightsExport',ok:false,error:msg},'*');}bp('失敗: '+msg,true,true);}})();`;
        return 'javascript:' + encodeURIComponent(code);
    }

    async copyKindleBookmarklet() {
        const bm = this._buildKindleBookmarkletCode();
        try {
            await navigator.clipboard.writeText(bm);
            toast('ブックマークのコードをコピーしました。', { type: 'success' });
        } catch (e) {
            // clipboard 失敗時は prompt で表示
            prompt('コピーできませんでした。下の字を全部コピーして、URL 欄に貼ってください。', bm);
        }
    }

    /**
     * iOS ショートカット「WebページでJavaScriptを実行」アクションに貼り付けるコードを生成。
     * docs/ios-shortcut-import.md 第1章のコードと機能一致が正。
     * 結果の表示もクリップボードへのコピーも Amazon ページ上のパネルで完結する (v4)。
     * ショートカット側は本アクション 1 個だけでよく、completion() には短い状態文字列しか返さない
     * （大きな JSON を Shortcuts ブリッジに渡さない・分岐/通知アクション不要。ADR-049 追記参照）。
     * パネルのボタンは inline onclick 属性で配線する: Shortcuts の JS コンテキストは completion()
     * 後に破棄され得るため、クロージャのハンドラはタップ時に死んでいる (v3 実機で無反応を確認)。
     * ※ スクレイパ本体は _buildKindleBookmarkletCode と重複 (一本化は 07_残検討事項)。
     */
    _buildKindleShortcutCode() {
        return `// Amazon Kindle 一覧ページ (mycd/digital-console/contentlist/booksAll) を Safari で開き、共有シートから実行する。
// 結果表示もコピーもこのスクリプトがページ上に出すパネルで完結する。ショートカット側はこのアクション1個だけでよい。
// 注意: Shortcuts の JS コンテキストは completion() 後に破棄され得るため、パネルのボタンは
// クロージャでなく inline onclick 属性（ページ本体のコンテキストで実行される）で配線する。
(async () => {
  // ページ上に結果パネルを出す（ショートカット側の通知・分岐に依存しない）
  const panel = (msg, isError) => {
    const old = document.getElementById("bs-import-panel");
    if (old) old.remove();
    const ov = document.createElement("div");
    ov.id = "bs-import-panel";
    ov.style.cssText = "position:fixed;inset:0;z-index:2147483647;background:rgba(15,23,42,0.9);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:24px;font-family:sans-serif";
    const p = document.createElement("div");
    p.id = "bs-import-msg";
    p.style.cssText = "color:" + (isError ? "#fca5a5" : "#fff") + ";font-size:17px;line-height:1.7;text-align:center;max-width:520px;word-break:break-word";
    p.textContent = msg;
    ov.appendChild(p);
    const x = document.createElement("button");
    x.textContent = "閉じる";
    x.style.cssText = "font-size:14px;padding:10px 24px;border:0;border-radius:8px;background:#475569;color:#fff";
    x.setAttribute("onclick", "document.getElementById('bs-import-panel').remove()");
    ov.appendChild(x);
    document.body.appendChild(ov);
    return { ov: ov, p: p, x: x };
  };
  try {
    // csrfToken はページのグローバル変数に無いレイアウト（モバイル表示等）があるため、
    // inline script と input/meta もフォールバック探索する
    const findToken = () => {
      if (window.csrfToken) return window.csrfToken;
      for (const s of document.scripts) {
        const m = (s.textContent || "").match(/csrfToken['"]?\\s*[:=]\\s*['"]([^'"]{8,})['"]/);
        if (m) return m[1];
      }
      const el = document.querySelector('input[name="csrfToken"], meta[name="csrfToken"]');
      return el ? (el.value || el.content || null) : null;
    };
    const c = findToken();
    if (!c) {
      const msg = "Amazonの蔵書一覧ページで実行してください（今のページ: " + location.hostname + location.pathname + "）。蔵書一覧を開いているのにこれが出る場合は、Safariのアドレスバー左の「ぁあ」→「デスクトップ用Webサイトを表示」に切り替えてからもう一度実行してください。";
      panel(msg, true);
      completion("ERROR:" + msg);
      return;
    }
    // 2026-08-18 実測(イシュー#41): itemStatusList は "Active"/"Expired" の2値のみ意味を持ち、
    // それ以外は無視される。明示指定では最大846件までしか取れず取りこぼしが出るため、
    // itemStatusList を渡さず全件取得する(kindle_bookshelf_exporter content.js と同じ方針)。
    const fetchPage = async (start, itemStatusList) => {
      const body = {
        contentType: "Ebook", contentCategoryReference: "booksAll", showSharedContent: true,
        fetchCriteria: { sortOrder: "DESCENDING", sortIndex: "DATE", startIndex: start, batchSize: 100, totalContentCount: -1 },
        surfaceType: "Desktop"
      };
      if (itemStatusList) body.itemStatusList = itemStatusList;
      const input = JSON.stringify(body);
      const r = await fetch("https://www.amazon.co.jp/hz/mycd/digital-console/ajax", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ activity: "GetContentOwnershipData", activityInput: input, csrfToken: c })
      });
      const j = await r.json();
      if (j.success === false) throw new Error(JSON.stringify(j.error));
      return j.GetContentOwnershipData;
    };
    // 安全弁: Active のみの件数を基準に、全件取得がそれを下回ったら失敗させる(黙って取りこぼさない)
    const activeOnly = await fetchPage(0, ["Active"]);
    const activeOnlyCount = activeOnly.numberOfItems || 0;
    // ショートカットのJS実行には時間制限があるため、1ページ目で総数を得て残りは並列取得
    // （2,000冊超でも直列25回→並列1波で数秒に収まる）
    const first = await fetchPage(0);
    const total = first.numberOfItems || 0;
    const starts = [];
    for (let s = 100; s < total; s += 100) starts.push(s);
    const rest = await Promise.all(starts.map(s => fetchPage(s)));
    const items = first.items.concat(...rest.map(d => d.items));
    if (items.length === 0) {
      throw new Error("取得件数が0件でした。Amazon側の仕様が変わった可能性があります。");
    }
    if (items.length < activeOnlyCount) {
      throw new Error("取得件数(" + items.length + "件)が「Active」のみの件数(" + activeOnlyCount + "件)を下回りました。");
    }
    const out = items.map(i => ({
      title: i.title, authors: i.authors, acquiredTime: i.acquiredTime,
      readStatus: i.readStatus, asin: i.asin, productImage: i.productImage,
      originType: i.originType, statusFromPlatformSearch: i.statusFromPlatformSearch,
      lendingType: i.lendingType, lendingStatus: i.lendingStatus
    }));
    const json = JSON.stringify(out);

    // 自動受け渡し対応: ?bs_relay=UUID&bs_hub=URL があれば直接送信（クリップボード不要）
    const p = new URLSearchParams(location.search);
    const rid = p.get('bs_relay');
    const hub = p.get('bs_hub');
    if (rid && hub) {
      try {
        await fetch(hub + '/kindle/relay', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: rid, items: out })
        });
        panel(out.length + "冊を bookshelf に自動送信しました。bookshelf のタブに戻ってください。", false);
        completion("OK:" + out.length);
        return;
      } catch (_) {
        // Amazon のページが外部送信をブロックした場合はページ上コピーへフォールバック
      }
    }

    // ページ上のボタンからコピーする（fetch 完了後はユーザー操作なしのクリップボード書込が
    // 許可されないことがあるため、ボタンのタップを新しいユーザー操作として使う）。
    // JSON は常時表示の textarea にも置く: ボタン系が全滅しても長押しコピーで必ず取れる。
    const ui = panel(out.length + "冊の一覧を取得しました。ボタンを押してコピーしてください。", false);
    const btn = document.createElement("button");
    btn.textContent = "クリップボードにコピー";
    btn.style.cssText = "font-size:18px;padding:14px 32px;border:0;border-radius:10px;background:#2563eb;color:#fff";
    btn.setAttribute("onclick", "(function(){var t=document.getElementById('bs-import-json');var m=document.getElementById('bs-import-msg');var okmsg='コピーしました。「本を取り込む」の「取り込みデータを渡す」に貼り付けてください。';var fin=false;var ok=function(){if(fin)return;fin=true;m.textContent=okmsg;};var ng=function(){if(fin)return;fin=true;var c=false;try{t.focus();t.select();c=document.execCommand('copy');}catch(e){}m.textContent=c?okmsg:'自動コピーできませんでした。下の欄を長押し →「すべてを選択」→ コピーしてください。';};try{navigator.clipboard.writeText(t.value).then(ok,ng);setTimeout(ng,2000);}catch(e){ng();}})()");
    const hint = document.createElement("div");
    hint.style.cssText = "color:#cbd5e1;font-size:12px;line-height:1.6;text-align:center;max-width:520px";
    hint.textContent = "ボタンで何も起きない場合は、下の欄を長押し →「すべてを選択」→ コピーしてください。";
    const ta = document.createElement("textarea");
    ta.id = "bs-import-json";
    ta.textContent = json;
    ta.setAttribute("readonly", "readonly");
    ta.setAttribute("onclick", "this.select()");
    ta.style.cssText = "width:92%;max-width:520px;height:110px;font-size:11px;background:#fff;color:#111;border-radius:8px;padding:8px;border:0";
    ui.ov.insertBefore(btn, ui.x);
    ui.ov.insertBefore(hint, ui.x);
    ui.ov.insertBefore(ta, ui.x);
    completion("OK:" + out.length + "冊");
  } catch (e) {
    const msg = (e && e.message ? e.message : String(e));
    panel("取得に失敗しました: " + msg, true);
    completion("ERROR:" + msg);
  }
})();`;
    }

    /** iOS ショートカット用コードをクリップボードへコピー */
    async copyKindleShortcutCode() {
        const code = this._buildKindleShortcutCode();
        try {
            await navigator.clipboard.writeText(code);
            toast('取り込み用のコードをコピーしました。ショートカットAppの「WebページでJavaScriptを実行」に貼り付けてください。', { type: 'success' });
        } catch (e) {
            prompt('自動コピーできませんでした。以下を全選択してコピーしてください:', code);
        }
    }

    openAmazonForBookmarklet({ mobile = false } = {}) {
        if (this._kindleImportInFlight) {
            toast('すでに受信を待っています。', { type: 'warn' });
            return;
        }

        const hub = SyncConfigManager.load().hub || {};
        const apiBase = hub.apiBase || '';

        // hub が設定済みならリレー ID を生成し URL に埋め込む。ブックマークレットがリレー経由で返送する。
        let relayId = null;
        if (apiBase) {
            relayId = crypto.randomUUID();
        }

        const baseUrl = 'https://www.amazon.co.jp/hz/mycd/digital-console/contentlist/booksAll/';
        const params = new URLSearchParams({ bookshelfImport: '1' });
        if (relayId) {
            params.set('bs_relay', relayId);
            params.set('bs_hub', apiBase);
        }
        const url = baseUrl + '?' + params.toString();

        this._kindleImportInFlight = true;

        if (mobile) {
            // スマホ向け: window.open は試みず「リンクをコピー + 画面に表示」で受け渡す
            const statusEl = document.getElementById('import-relay-status');
            this._setRelayWaitText('books');
            const showStatus = (waiting) => {
                if (!statusEl) return;
                statusEl.hidden = false;
                statusEl.querySelectorAll('[data-relay-waiting]').forEach((n) => { n.hidden = !waiting; });
                const row = statusEl.querySelector('.relay-url-row');
                if (row) row.hidden = false;
                const a = statusEl.querySelector('.relay-url-copy');
                if (a) { a.textContent = url; a.href = url; } // タップでも開ける <a>
            };
            navigator.clipboard.writeText(url)
                .then(() => toast('取り込みリンクをコピーしました。下のリンクからも開けます。', { type: 'success' }))
                .catch(() => toast('リンクを自動コピーできませんでした。下のリンクをタップして開くか、長押しでコピーしてください。', { type: 'warn' }));
            if (!relayId) {
                // 接続未設定: 自動受信なし (エラー扱いしない。経路はレーン内の [data-nohub-only] 文言で案内済み)
                this._kindleImportInFlight = false; // フラグ解放 (commit 40ef855 踏襲)
                showStatus(false);
                return;
            }
            // スマホは opener が無いので中継だけを待つ (15分の打ち切りはポーリングが持つ)
            this._armKindleRelayWait({ kind: 'books', relayId, apiBase, listen: false });
            showStatus(true);
            return;
        }

        // PC 向け: 新規タブで開く
        const win = window.open(url, '_blank');
        if (!win) {
            this._kindleImportInFlight = false;
            toast('ポップアップが止められました。ポップアップを許可して、もう一度押してください。', { type: 'error' });
            return;
        }

        // リレーポーリング（hub 接続時）と window.opener 待機を並走させる (イシュー#983: 待ちの仕組みはハイライトと共用)
        this._armKindleRelayWait({ kind: 'books', relayId, apiBase, listen: true });
        // PC 側でも「受信待ち」を可視化する (リンク行は不要なので隠す)
        this._showRelayWaitStatus('books');
    }

    // ===== Kindle のハイライトの取込 (イシュー#934・U-8) =====
    // 受信待ち (_kindleImportInFlight・cleanup・15分・中継のポーリング) は蔵書の取込と共用する。
    // 届いた物は確認 (#hl-import-confirm) を出し、「取り込む」で HighlightsStore.replaceAll (全置換)。

    _isHighlightsPayload(v) {
        return !!(v && !Array.isArray(v) && typeof v === 'object' && v.type === 'kindleHighlightsExport' && Array.isArray(v.items));
    }

    /** 保存先に書ける状態か (保存先が未設定だとハイライトを置けない・D7) */
    _highlightsReady() {
        return !!(this.highlights && this.storage && typeof this._isSyncReady === 'function' && this._isSyncReady());
    }

    _fmtHighlightsDate(iso) {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        const p = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    }

    _setLines(el, lines) {
        if (!el) return;
        el.innerHTML = '';
        for (const line of lines) {
            if (!line) continue;
            const p = document.createElement('p');
            p.className = 'pp-hint';
            p.textContent = line;
            el.appendChild(p);
        }
    }

    /** ハイライトの欄を描く: 前回の取込・保存先の案内・ブックマーク */
    async _renderHighlightsLane(isPc = this._detectImportDevice() === 'pc') {
        const lane = document.getElementById('import-hl-lane');
        if (!lane) return;
        lane.hidden = !isPc;
        if (!isPc) return;
        const bml = document.getElementById('kindle-hl-bookmarklet-link');
        if (bml) {
            try { bml.href = this._buildKindleHighlightsBookmarkletCode(); } catch (e) { console.warn('[highlights] ブックマークを作れません', e); }
        }
        const ready = this._highlightsReady();
        const notice = document.getElementById('hl-import-notice');
        if (notice) {
            notice.hidden = ready;
            notice.textContent = ready ? '' : 'ハイライトの取り込みには保存先が要ります。設定の「同期」で、保存先を選んでください。';
        }
        const openBtn = document.getElementById('open-notebook-for-highlights');
        if (openBtn) openBtn.disabled = !ready;
        if (!this._pendingHighlights) this._toggleHighlightsConfirm(false);
        const last = document.getElementById('hl-import-last');
        if (!last) return;
        if (!ready) { last.textContent = 'まだ取り込んでいません。'; return; }
        try {
            const info = await this.highlights.info();
            last.textContent = info
                ? `前回の取り込み：${this._fmtHighlightsDate(info.importedAt)}（${info.stats.books}冊・${info.stats.items}件）`
                : 'まだ取り込んでいません。';
        } catch (e) {
            last.textContent = `前回の取り込みを読めませんでした（${e.message}）`;
        }
    }

    /** 「Amazon のノートブックを開く」。蔵書の openAmazonForBookmarklet と同じ受信待ち (_armKindleRelayWait) を使う */
    openNotebookForHighlights() {
        if (!this._highlightsReady()) {
            this._renderHighlightsLane();
            toast('ハイライトの取り込みには保存先が要ります。設定の「同期」で、保存先を選んでください。', { type: 'warn' });
            return;
        }
        if (this._kindleImportInFlight) {
            toast('すでに受信を待っています。', { type: 'warn' });
            return;
        }
        const hub = SyncConfigManager.load().hub || {};
        const apiBase = hub.apiBase || '';
        const relayId = apiBase ? crypto.randomUUID() : null;
        const params = new URLSearchParams();
        if (relayId) { params.set('bs_relay', relayId); params.set('bs_hub', apiBase); }
        const qs = params.toString();
        const url = 'https://read.amazon.co.jp/notebook' + (qs ? '?' + qs : '');

        this._kindleImportInFlight = true;
        const win = window.open(url, '_blank');
        if (!win) {
            this._kindleImportInFlight = false;
            toast('ポップアップが止められました。ポップアップを許可して、もう一度押してください。', { type: 'error' });
            return;
        }
        this._armKindleRelayWait({ kind: 'highlights', relayId, apiBase, listen: true });
        this._showRelayWaitStatus('highlights');
    }

    // ===== Kindle の受信待ち (蔵書・ハイライト共用・イシュー#983) =====
    // 待ちの控えを sessionStorage (KINDLE_RELAY_KEY) に置く: {id, apiBase, kind, openedAt, state:'waiting'|'idle', delivered?}
    //  - Amazon を開いた時 (中継の id が在る時) に waiting で書く。新しく開いたら置き換える
    //  - 届いた・「待機をやめる」・15分で idle (届いた時は delivered も立てる)
    //  - 再読み込みの後は、waiting かつ15分以内なら同じ id で待ちを続ける (_resumeKindleRelayWait)
    //  - idle の間は、タブへ戻った時と取込の画面を開いた時に1回だけ読む (_pickUpKindleRelay・届いた後の押し直しも拾う)

    _kindleRelayLoad() {
        try {
            const v = JSON.parse(sessionStorage.getItem(KINDLE_RELAY_KEY) || 'null');
            return (v && typeof v.id === 'string' && typeof v.apiBase === 'string' && typeof v.openedAt === 'number') ? v : null;
        } catch (_) { return null; }
    }

    _kindleRelaySave(rec) {
        try {
            if (rec) sessionStorage.setItem(KINDLE_RELAY_KEY, JSON.stringify(rec));
            else sessionStorage.removeItem(KINDLE_RELAY_KEY);
        } catch (_) { /* sessionStorage が使えない時は控えずに待つ (今までどおり) */ }
    }

    /** 控えを idle にする (id が違う＝新しく開き直した後の古い待ちの片付けでは触らない) */
    _kindleRelayIdle(id, delivered = false) {
        const rec = this._kindleRelayLoad();
        if (!rec || rec.id !== id) return;
        rec.state = 'idle';
        if (delivered) rec.delivered = true;
        this._kindleRelaySave(rec);
    }

    /** 待つ物ごとの違い (postMessage の出どころ・型・受け取り手・打ち切りの字) */
    _kindleWaitSpec(kind) {
        const ext = (this.userData && this.userData.settings && this.userData.settings.extensionImportOrigins) || [];
        if (kind === 'highlights') {
            return {
                origins: new Set(['https://read.amazon.co.jp', ...ext]),
                msgType: 'kindleHighlightsExport',
                onMessage: (data) => {
                    if (!data.ok) { this._openHighlightsLane(); toast(`ハイライトを取り込めませんでした（${data.error || '不明なエラー'}）。`, { type: 'error' }); return; }
                    this._showHighlightsConfirm(Array.isArray(data.items) ? data.items : []);
                },
                timeoutMsg: '15分たっても届きませんでした。ノートブックを開き直してください。'
            };
        }
        return {
            origins: new Set(['https://www.amazon.co.jp', 'https://read.amazon.co.jp', ...ext]),
            msgType: 'kindleBookshelfExport',
            onMessage: (data) => {
                if (!data.ok) { toast(`Kindle の本を取り込めませんでした（${data.error || '不明なエラー'}）。`, { type: 'error' }); return; }
                const items = Array.isArray(data.items) ? data.items : [];
                if (items.length === 0) { toast('取り込む本がありませんでした。'); return; }
                this.showImportModal();
                this.showBookSelectionForImport(items, 'bookmarklet');
            },
            timeoutMsg: '15分たっても届きませんでした。Amazon の蔵書一覧を開き直してください。'
        };
    }

    /**
     * 中継で届いた物の受け取り手 (待っている間に届いた時も、待ちの後に拾った時も同じ)。
     * 渡している間は拾いの印を立てる＝受け取り手が呼ぶ showImportModal から、もう1回拾いに行かない (1本にする)
     */
    async _deliverKindleRelay(kind, items) {
        const prev = this._kindleRelayPicking;
        this._kindleRelayPicking = true;
        try {
            if (kind === 'highlights') { await this._showHighlightsConfirm(items); return; }
            if (items.length === 0) { toast('取り込む本がありませんでした。', { type: 'warn' }); return; }
            const n = this._acceptImportRows(items).books.length; // 選ぶ所の「届いた本」と同じ数
            if (n > 0) toast(`${n}冊の一覧が届きました。`, { type: 'success' });
            this.showImportModal();
            this.showBookSelectionForImport(items, 'relay');
        } finally {
            this._kindleRelayPicking = prev;
        }
    }

    /**
     * 待ちを張る: 控えを書き、中継のポーリング・opener の message の聞き手 (listen)・15分のタイマーを立てる。
     * openedAt は Amazon を開いた時刻 (再開の時は控えの値＝残り時間で打ち切る)
     */
    _armKindleRelayWait({ kind, relayId, apiBase, listen = true, openedAt = Date.now() }) {
        this._kindleImportInFlight = true;
        this._kindleWaitKind = kind;
        if (relayId && apiBase) this._kindleRelaySave({ id: relayId, apiBase, kind, openedAt, state: 'waiting' });
        const spec = this._kindleWaitSpec(kind);
        let timer = null;
        let handler = null;
        const cleanup = (reason = 'cancel') => {
            if (handler) window.removeEventListener('message', handler);
            if (timer) clearTimeout(timer);
            this._stopKindleRelayPoll();
            this._kindleImportInFlight = false;
            this._kindleImportCleanup = null;
            if (relayId) this._kindleRelayIdle(relayId, reason === 'got');
        };
        this._kindleImportCleanup = cleanup;
        if (relayId && apiBase) this._startKindleRelayPoll(relayId, apiBase, kind, openedAt);
        if (!listen) return;
        handler = (event) => {
            if (!spec.origins.has(event.origin)) return;
            const data = event.data;
            if (!data || data.type !== spec.msgType) return;
            cleanup('got');
            const prev = this._kindleRelayPicking;
            this._kindleRelayPicking = true; // 受け取り手の showImportModal から拾いに行かない
            try { spec.onMessage(data); } finally { this._kindleRelayPicking = prev; }
        };
        window.addEventListener('message', handler);
        const left = Math.max(0, KINDLE_RELAY_TTL - (Date.now() - openedAt));
        timer = setTimeout(() => {
            cleanup('timeout');
            toast(spec.timeoutMsg, { type: 'warn' });
        }, left);
    }

    /** 届くのを待つ箱を、押したボタンのすぐ下に出す (PC・リンク行は隠す)。箱は1つで、本とハイライトの間を移す */
    _showRelayWaitStatus(kind) {
        this._setRelayWaitText(kind);
        const statusEl = document.getElementById('import-relay-status');
        const btn = document.getElementById(kind === 'highlights' ? 'open-notebook-for-highlights' : 'open-amazon-for-import');
        if (kind === 'highlights') this._openHighlightsLane();
        if (statusEl) {
            if (btn) btn.closest('.import-option-actions').after(statusEl);
            statusEl.hidden = false;
            statusEl.querySelectorAll('[data-relay-waiting]').forEach((n) => { n.hidden = false; });
            const row = statusEl.querySelector('.relay-url-row');
            if (row) row.hidden = true;
        }
    }

    /** 起動の読込が済んだ所で呼ぶ: 再読み込みの前に待っていたなら、同じ id で待ちを続ける */
    _resumeKindleRelayWait() {
        if (this._kindleImportInFlight) return false;
        const rec = this._kindleRelayLoad();
        if (!rec || rec.state !== 'waiting') return false;
        const elapsed = Date.now() - rec.openedAt;
        if (!(elapsed >= 0 && elapsed < KINDLE_RELAY_TTL)) { this._kindleRelayIdle(rec.id); return false; }
        const kind = rec.kind === 'highlights' ? 'highlights' : 'books';
        this._armKindleRelayWait({ kind, relayId: rec.id, apiBase: rec.apiBase, listen: true, openedAt: rec.openedAt });
        this._showRelayWaitStatus(kind);
        const min = Math.max(1, Math.ceil((KINDLE_RELAY_TTL - elapsed) / 60000));
        toast(`Amazon から届くのを続けて待っています（あと${min}分）。`, { type: 'info' });
        return true;
    }

    /**
     * 待ちが終わった後に Amazon 側で押された分を拾う (idle の控えの id を1回だけ読む)。
     * タブへ戻った時と取込の画面を開いた時に呼ぶ。受け取り手が showImportModal を呼んでも、走っている間の印で1本にする
     */
    async _pickUpKindleRelay() {
        if (this._kindleRelayPicking || this._kindleImportInFlight) return false;
        const rec = this._kindleRelayLoad();
        // 届いた後 (delivered) も読む＝Amazon 側で押し直した分を拾う (ハブは1回限りなので、同じ物は2度届かない)
        if (!rec || rec.state !== 'idle') return false;
        if (Date.now() - rec.openedAt > KINDLE_RELAY_PICKUP_LIMIT) { this._kindleRelaySave(null); return false; }
        this._kindleRelayPicking = true;
        try {
            const r = await fetch(`${rec.apiBase}/kindle/relay/${rec.id}`);
            if (!r.ok) return false;
            const d = await r.json();
            if (!d || !Array.isArray(d.items)) return false;
            const now = this._kindleRelayLoad();
            if (!now || now.id !== rec.id || now.state !== 'idle') return false; // 読む間に開き直した
            this._kindleRelayIdle(rec.id, true);
            await this._deliverKindleRelay(rec.kind === 'highlights' ? 'highlights' : 'books', d.items);
            return true;
        } catch (e) {
            console.warn('[kindle-relay] 待ちの後の受け取りを読めません', e);
            return false;
        } finally {
            this._kindleRelayPicking = false;
        }
    }

    /** 届いた本ごとの配列を確かめる画面に出す (まだ書かない) */
    async _showHighlightsConfirm(items) {
        // スマホには確かめの欄が無い。保存先を選んでも取り込めないので、保存先の案内より先に見る (イシュー#1211)
        if (this._detectImportDevice() !== 'pc') { toast('ハイライトの取り込みは、パソコンで行います。', { type: 'warn' }); return; }
        if (!this._highlightsReady()) {
            this.showImportModal();
            this._openHighlightsLane();
            toast('ハイライトの取り込みには保存先が要ります。設定の「同期」で、保存先を選んでください。', { type: 'warn' });
            return;
        }
        const { books, skipped } = this._splitHighlightsItems(items);
        const stats = HighlightsStore.statsOf(books);
        if (stats.books === 0) { this._openHighlightsLane(); toast('ハイライトのある本が見つかりませんでした。', { type: 'warn' }); return; }
        this._pendingHighlights = books;
        this.showImportModal({ fresh: true });
        const res = document.getElementById('hl-import-result');
        if (res) res.hidden = true;
        let prev = null;
        try { prev = await this.highlights.info(); } catch (_) { /* 前回が読めなくても取り込める */ }
        if (this._pendingHighlights !== books) return; // 待つ間に取り消された
        this._setLines(document.getElementById('hl-import-confirm-text'), [
            `${stats.books}冊・${stats.items}件のハイライトを取り込みます。`,
            prev ? `前回（${this._fmtHighlightsDate(prev.importedAt)}）の取り込みは置き換わります。` : '',
            skipped > 0 ? `ASIN の無い本（${skipped}冊）は取り込みません。` : '',
            this._highlightsLimitedLine(stats)
        ]);
        const c = document.getElementById('hl-import-confirm');
        this._toggleHighlightsConfirm(true);
        if (c) c.scrollIntoView({ block: 'nearest' });
        const apply = document.getElementById('hl-import-apply');
        if (apply) { apply.disabled = false; apply.focus(); }
    }

    /**
     * 届いた本の配列を、保存先に書ける形 (ASIN が英数10桁) とそれ以外に分ける (イシュー#983)。
     * HighlightsStore.validate は1冊でも ASIN の形が違うと全体を例外にするので、個人の文書などはここで外す
     */
    _splitHighlightsItems(items) {
        const books = {};
        let skipped = 0;
        for (const b of (Array.isArray(items) ? items : [])) {
            if (!b || typeof b.asin !== 'string' || !b.asin) continue;
            if (!/^[A-Za-z0-9]{10}$/.test(b.asin)) { skipped++; continue; }
            const o = { title: String(b.title || ''), author: String(b.author || ''), items: Array.isArray(b.items) ? b.items : [] };
            if (b.declared) o.declared = b.declared;
            if (b.limited) o.limited = true;
            if (b.limitedNote) o.limitedNote = String(b.limitedNote);
            books[b.asin] = o;
        }
        return { books, skipped };
    }

    _highlightsLimitedLine(stats) {
        return stats.limitedBooks > 0
            ? `出版社の設定で一部が欠ける本：${stats.limitedBooks}冊（本の詳細に出ます）`
            : '出版社の設定により、Amazon のノートブックに全部は出ない本があります。';
    }

    cancelHighlightsImport() {
        this._pendingHighlights = null;
        this._toggleHighlightsConfirm(false);
    }

    /** ハイライトの行を開ける (待ち・確かめ・結果・止まった知らせを出す時)。畳んだままだと中の物が見えない */
    _openHighlightsLane() {
        const lane = document.getElementById('import-hl-lane');
        if (lane) lane.open = true;
    }

    /** ハイライトの確かめの欄を出す・しまう */
    _toggleHighlightsConfirm(show) {
        const c = document.getElementById('hl-import-confirm');
        if (c) c.hidden = !show;
        if (show) this._openHighlightsLane();
        this._syncImportPrimary();
    }

    /** 青いボタンは「今押す物」1つだけ: 確かめの欄が見えている間は欄の［取り込む］、ほかは［Amazon の蔵書一覧を開く］ */
    _syncImportPrimary() {
        const c = document.getElementById('hl-import-confirm'), lane = document.getElementById('import-hl-lane');
        const btn = document.getElementById('open-amazon-for-import');
        if (!c || !lane || !btn) return;
        const confirming = !c.hidden && lane.open;
        btn.classList.toggle('btn-primary', !confirming);
        btn.classList.toggle('btn-secondary', confirming);
    }

    /** 確認の「取り込む」: ファイルごと置き換える。書けたら highlights:updated で開いている本の詳細が描き直る */
    async applyHighlightsImport() {
        const books = this._pendingHighlights;
        if (!books) return;
        const apply = document.getElementById('hl-import-apply');
        if (apply) apply.disabled = true;
        try {
            const r = await this.highlights.replaceAll({ books, source: 'kindle-notebook' });
            this._pendingHighlights = null;
            this._toggleHighlightsConfirm(false);
            this._openHighlightsLane();
            const listeners = (this.pluginAPI && typeof this.pluginAPI.listenerCount === 'function')
                ? this.pluginAPI.listenerCount('highlights:updated') : 0;
            const res = document.getElementById('hl-import-result');
            this._setLines(res, [
                `${this._fmtHighlightsDate(r.importedAt)} 時点のハイライトを取り込みました（${r.stats.books}冊・${r.stats.items}件）。`,
                r.stats.limitedBooks > 0 ? this._highlightsLimitedLine(r.stats) : '',
                listeners === 0 ? 'ハイライトのプラグインが無いか古い版です。プラグインの画面で更新してください。' : ''
            ]);
            if (res) res.hidden = false;
            toast(`ハイライトを取り込みました（${r.stats.books}冊・${r.stats.items}件）。`, { type: 'success' });
            this._renderHighlightsLane();
        } catch (e) {
            if (apply) apply.disabled = false;
            this._openHighlightsLane();
            toast(`ハイライトを取り込めませんでした（${e.message}）。`, { type: 'error' });
        }
    }

    /** 受信待ちの文を、待っている物 (蔵書の一覧 'books' / ハイライト 'highlights') に合わせる (イシュー#934)。'offline' はハブに続けてつながらない時 (#983) */
    _setRelayWaitText(kind) {
        const t = document.querySelector('#import-relay-status [data-relay-wait-text]');
        if (!t) return;
        if (t.dataset.booksText === undefined) t.dataset.booksText = t.textContent;
        t.textContent = kind === 'highlights'
            ? 'Amazon のページで押すのを待っています（15分まで）。届くと取り込む前の確認が出ます。'
            : kind === 'offline'
                ? 'サーバーにつながりません。つながると続けて待ちます。'
                : t.dataset.booksText;
    }

    _startKindleRelayPoll(relayId, apiBase, kind = 'books', startedAt = Date.now()) {
        this._stopKindleRelayPoll();
        if (!relayId || !apiBase) return;

        const el = document.getElementById('import-relay-status');
        if (el) {
            el.hidden = false;
            el.querySelectorAll('[data-relay-waiting]').forEach((n) => { n.hidden = false; });
        }

        const INTERVAL = 3000;
        const TIMEOUT = KINDLE_RELAY_TTL;
        // startedAt は実時刻基準 (visibilitychange の追加呼び出しでタイムアウトが縮まないように・再開の時は開いた時刻)
        let fails = 0; // 続けて読めなかった回数 (イシュー#983: 5回続いたら待ちの文で知らせ、通ったら戻す)
        const failed = () => {
            fails++;
            if (fails === KINDLE_RELAY_FAIL_SHOW) this._setRelayWaitText('offline');
        };

        const tick = async () => {
            if (Date.now() - startedAt > TIMEOUT) {
                // 共有 cleanup があれば postMessage handler と 15分 setTimeout も畳む
                // (PC でリレーと postMessage を並走させた場合の二重トースト/誤タイムアウト防止)
                if (this._kindleImportCleanup) { this._kindleImportCleanup('timeout'); }
                else { this._stopKindleRelayPoll(); this._kindleImportInFlight = false; }
                // ポーリングタイムアウトは必ず通知する (旧: 無通知で停止していた)
                toast('15分たっても届きませんでした。「取り込みデータを渡す」から取り込んでください。', { type: 'warn' });
                return;
            }
            let d;
            try {
                const r = await fetch(`${apiBase}/kindle/relay/${relayId}`);
                if (!r.ok) { failed(); return; }
                d = await r.json();
            } catch (_) { failed(); return; } // 失敗は数えて次の回に読み直す
            if (this._kindleRelayTick !== tick) return; // 読む間に止めた・開き直した
            if (fails >= KINDLE_RELAY_FAIL_SHOW) this._setRelayWaitText(kind);
            fails = 0;
            if (!d || !Array.isArray(d.items)) return; // まだ届いていない
            // 共有 cleanup があれば postMessage handler と 15分 setTimeout も畳む
            // (受信成功後に PC 側の 15分 setTimeout が誤タイムアウトを出さないように)
            if (this._kindleImportCleanup) { this._kindleImportCleanup('got'); }
            else { this._stopKindleRelayPoll(); this._kindleImportInFlight = false; }
            this._deliverKindleRelay(kind, d.items);
        };
        this._kindleRelayTick = tick;
        this._kindleRelayPollId = setInterval(tick, INTERVAL);
    }

    _stopKindleRelayPoll() {
        if (this._kindleRelayPollId) {
            clearInterval(this._kindleRelayPollId);
            this._kindleRelayPollId = null;
        }
        this._kindleRelayTick = null;
        const el = document.getElementById('import-relay-status');
        if (el) el.hidden = true;
    }

    /** 取り込み終えた後の字。変わった本と変わらなかった本が混ざる時は、変わった本の文だけ。除外した本は数えない */
    _importResultLines({ added, updated, skipped }) {
        return [
            added > 0 ? `${added}冊を取り込みました。` : '',
            updated > 0 ? `取り込み済みの本${updated}冊の、読み放題・利用終了などの状態を更新しました。`
                : (skipped > 0 ? `取り込み済みの本${skipped}冊は、そのままです。` : '')
        ].filter(Boolean);
    }

    /** 取り込み終えた後の箱を出す */
    showImportResults(results) {
        const box = document.getElementById('import-results');
        const lines = this._importResultLines(results).map((text) => {
            const p = document.createElement('p');
            p.textContent = text;
            return p;
        });
        const actions = document.createElement('div');
        actions.className = 'import-actions';
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'btn btn-primary';
        open.textContent = 'すべての本を見る';
        open.addEventListener('click', () => { this._noteRecent('shelf', 'all'); this.switchBookshelf('all'); });
        actions.appendChild(open);
        box.replaceChildren(...lines, actions);
        box.style.display = 'block';
        this._scrollImportPage(0);
        box.focus({ preventScroll: true }); // ボタンへは移さない (押しっぱなしの Enter で画面が替わる)
    }
}

const _importDescriptors = Object.getOwnPropertyDescriptors(_ImportMethods.prototype);
delete _importDescriptors.constructor;
Object.defineProperties(VirtualBookshelf.prototype, _importDescriptors);
