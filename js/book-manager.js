/**
 * BookManager - 蔵書の CRUD 管理を担当するクラス
 * kindle.json からのインポート、手動追加、削除機能を提供
 */
class BookManager {
    constructor() {
        this.library = {
            books: [],
            metadata: {
                lastImportDate: null,
                totalBooks: 0,
                manuallyAdded: 0,
                importedFromKindle: 0
            }
        };
        // イシュー#398: 蔵書の追加・削除・更新のたびに進める版数。getAllBooks() は library.books の
        // 参照をそのまま返す (push/splice は参照を保ったまま内容だけ変える・updateBook はフィールドの
        // in-place書換) ため、呼び出し側が「参照が同じなら蔵書は変わっていない」という判定をできない
        // (#397 A1 で __bibV を導入したのと同じ理由)。全蔵書の並び順キャッシュ(ホーム本棚ハイライト用)の
        // 無効化判定に使う。
        this._rev = 0;
    }

    _bumpRev() {
        this._rev++;
    }

    getRev() {
        return this._rev;
    }

    /**
     * ライブラリデータを初期化・読み込み
     */
    async initialize() {
        // まずLocalStorageから確認
        const savedLibrary = localStorage.getItem('virtualBookshelf_library');
        if (savedLibrary) {
            try {
                const parsed = JSON.parse(savedLibrary);
                if (parsed && Array.isArray(parsed.books) && parsed.metadata && typeof parsed.metadata === 'object') {
                    this.library = parsed;
                    return;
                }
                console.warn('localStorage の library 形式が不正のため破棄します', parsed);
                localStorage.removeItem('virtualBookshelf_library');
            } catch (error) {
                console.warn('localStorage の library パース失敗、破棄します', error);
                localStorage.removeItem('virtualBookshelf_library');
            }
        }
        
        // ローカル保存が無ければ空の蔵書 (初回は welcome を出す。サーバー側サンプルの自動読込はしない: ADR-053)
        this.library = {
            books: [],
            metadata: {
                totalBooks: 0,
                manuallyAdded: 0,
                importedFromKindle: 0,
                lastImportDate: null
            }
        };
    }

    /**
     * 在る本に、届いた行の4つの値 (読み放題・利用終了などの状態) を当てた時に替わる所 (イシュー#1211)。
     * ボタンの字・冊数・実際に替える時の全部がこれを使う。[[鍵, 新しい値。消す時は undefined], …] を返し、渡した物は書き換えない。
     * 対象は Amazon の生の値だけ (イシュー#41)。題・著者・読了 (readStatus) などは、利用者の記録を上書きしないため触らない。
     * 届いた行に欄そのものが無い値は、違いに数えない (形の古いデータや貼り付けで消さない・イシュー#68)
     */
    static statusChangesOf(existing, incoming) {
        const out = [];
        for (const key of ['originType', 'statusFromPlatformSearch', 'lendingType', 'lendingStatus']) {
            if (!(key in incoming)) continue;
            const value = incoming[key];
            if (value) {
                if (existing[key] !== value) out.push([key, value]);
            } else if (key in existing) {
                out.push([key, undefined]); // Amazon の側で無くなった = 未設定に戻す
            }
        }
        return out;
    }

    static _applyStatus(book, changes) {
        for (const [key, value] of changes) {
            if (value === undefined) delete book[key];
            else book[key] = value;
        }
    }

    // 同じ参照のまま中身を書き換えた本の印 (イシュー#397 A1)。カードの控え (bookshelf.js _bookCardKey) は参照で見るため、
    // 進めないと古い札のまま残る。非列挙なので library.json には出ない
    static _touchBook(book) {
        Object.defineProperty(book, '__bibV', { value: (book.__bibV || 0) + 1, enumerable: false, configurable: true, writable: true });
    }

    /**
     * 渡した行を取り込むと何が起きるかを、書かずに出す (イシュー#1211)。
     * added: 蔵書に無い番号の行 / updates: 値が替わる本 [{book, changes}] (1冊に1つ) / same: 替わる所の無い行。
     * 同じ番号の行が2つ在る時は、上から順に当てた後の値で比べる
     */
    planImport(rows) {
        const byAsin = new Map(this.library.books.map(book => [book.asin, book]));
        const added = [];
        const hits = new Map(); // 在る本 → {next: 当てた後の写し, changes, rows}
        for (const row of rows) {
            const book = byAsin.get(row.asin);
            if (!book) { added.push(row); continue; }
            if (!hits.has(book)) hits.set(book, { next: { ...book }, changes: new Map(), rows: [] });
            const hit = hits.get(book);
            const changes = BookManager.statusChangesOf(hit.next, row);
            BookManager._applyStatus(hit.next, changes);
            changes.forEach(([key, value]) => hit.changes.set(key, value));
            hit.rows.push(row);
        }
        const updates = [];
        const same = [];
        for (const [book, hit] of hits) {
            const changes = [...hit.changes].filter(([key, value]) => (value === undefined ? key in book : book[key] !== value));
            if (changes.length) updates.push({ book, changes });
            else same.push(...hit.rows);
        }
        return { added, updates, same };
    }

    /**
     * 選んだ本を蔵書に入れる。全部入るか、何も変わらないか (イシュー#1211)。
     * 端末に書けなかった時は、メモリを押す前に戻してから投げる。返り値の undo() は、この後の保存 (並びなど) が
     * 失敗した時に呼ぶ口で、メモリと端末の蔵書を押す前に戻す
     */
    async importSelectedBooks(selectedBooks) {
        const plan = this.planImport(selectedBooks);
        const importedBooks = plan.added.map(book => ({ ...book, source: 'kindle_import', addedDate: Date.now() }));
        const updatedBooks = plan.updates.map(u => u.book);

        const books = this.library.books;
        const metadata = this.library.metadata;
        const stored = localStorage.getItem('virtualBookshelf_library');
        const copies = updatedBooks.map(book => ({ ...book }));
        const changed = importedBooks.length > 0 || updatedBooks.length > 0;
        const undo = () => {
            // 配列も本も同じ物のまま中身を戻す (this.books などが同じ参照を持っている)
            for (const book of importedBooks) {
                const i = books.lastIndexOf(book);
                if (i >= 0) books.splice(i, 1);
            }
            updatedBooks.forEach((book, i) => {
                Object.keys(book).forEach(key => { delete book[key]; }); // 鍵の順も戻す
                Object.assign(book, copies[i]);
                BookManager._touchBook(book);
            });
            this.library.metadata = metadata;
            if (changed) this._bumpRev();
            if (localStorage.getItem('virtualBookshelf_library') === stored) return;
            try {
                if (stored === null) localStorage.removeItem('virtualBookshelf_library');
                else localStorage.setItem('virtualBookshelf_library', stored);
            } catch (e) { console.error('端末の蔵書を、取り込む前に戻せません', e); }
        };

        try {
            importedBooks.forEach(book => books.push(book));
            for (const { book, changes } of plan.updates) {
                BookManager._applyStatus(book, changes);
                BookManager._touchBook(book);
            }
            this.library.metadata = {
                totalBooks: books.length,
                manuallyAdded: books.filter(b => b.source === 'manual_add').length,
                importedFromKindle: books.filter(b => b.source === 'kindle_import').length,
                lastImportDate: Date.now()
            };
            if (changed) this._bumpRev();
            await this.saveLibrary();
        } catch (error) {
            undo();
            throw error;
        }

        console.log(`選択インポート完了: ${importedBooks.length}件追加, ${updatedBooks.length}件ステータス更新`);

        return {
            success: true,
            total: selectedBooks.length,
            added: importedBooks.length,
            updated: updatedBooks.length,
            skipped: plan.same.length,
            imported: importedBooks,
            statusUpdated: updatedBooks,
            duplicates: plan.same.map(book => ({ title: book.title, asin: book.asin, reason: '既に存在' })),
            errors: [],
            undo
        };
    }


    /**
     * AmazonリンクからASINを抽出
     */
    extractASINFromUrl(url) {
        const patterns = [
            /amazon\.co\.jp\/dp\/([A-Z0-9]{10})/,
            /amazon\.co\.jp\/.*\/dp\/([A-Z0-9]{10})/,
            /amazon\.com\/dp\/([A-Z0-9]{10})/,
            /amazon\.com\/.*\/dp\/([A-Z0-9]{10})/,
            /\/([A-Z0-9]{10})(?:\/|\?|$)/
        ];

        for (const pattern of patterns) {
            const match = url.match(pattern);
            if (match) return match[1];
        }
        return null;
    }

    /**
     * ASIN から書籍情報を自動取得（複数APIの組み合わせ）
     */
    async fetchBookDataFromAmazon(asin) {
        console.log(`書籍情報取得開始: ${asin}`);

        try {
            // Google Books APIで検索（実際に動作）
            const googleBooksData = await this.fetchFromGoogleBooks(asin);
            if (googleBooksData && googleBooksData.title && googleBooksData.title !== 'タイトル未取得') {
                console.log('Google Books で取得成功:', googleBooksData);
                return googleBooksData;
            }
        } catch (error) {
            console.log('Google Books 検索失敗:', error.message);
        }

        // Google Books で見つからない場合はテンプレートを返す
        console.log('自動取得失敗、テンプレートで代替');
        return this.generateSmartBookData(asin);
    }

    /**
     * Google Books APIから書籍情報を取得
     */
    async fetchFromGoogleBooks(asin) {
        try {
            console.log(`Google Books API検索: ${asin}`);

            // ISBNとして検索
            let url = `https://www.googleapis.com/books/v1/volumes?q=isbn:${asin}`;
            let response = await fetch(url);
            let data = await response.json();

            console.log('Google Books ISBN検索結果:', data);

            if (data.items && data.items.length > 0) {
                const book = data.items[0].volumeInfo;
                console.log('見つかった書籍:', book);

                return {
                    asin: asin,
                    title: book.title || 'タイトル未取得',
                    authors: book.authors ? book.authors.join(', ') : '著者未取得',
                    acquiredTime: Date.now(),
                    readStatus: 'UNKNOWN',
                    productImage: book.imageLinks ?
                        (book.imageLinks.large || book.imageLinks.medium || book.imageLinks.thumbnail) :
                        `https://images-na.ssl-images-amazon.com/images/P/${asin}.01.L.jpg`
                };
            }

            // ISBNで見つからない場合、一般検索を試行
            url = `https://www.googleapis.com/books/v1/volumes?q=${asin}`;
            response = await fetch(url);
            data = await response.json();

            console.log('Google Books 一般検索結果:', data);

            if (data.items && data.items.length > 0) {
                const book = data.items[0].volumeInfo;
                console.log('一般検索で見つかった書籍:', book);

                return {
                    asin: asin,
                    title: book.title || 'タイトル未取得',
                    authors: book.authors ? book.authors.join(', ') : '著者未取得',
                    acquiredTime: Date.now(),
                    readStatus: 'UNKNOWN',
                    productImage: book.imageLinks ?
                        (book.imageLinks.large || book.imageLinks.medium || book.imageLinks.thumbnail) :
                        `https://images-na.ssl-images-amazon.com/images/P/${asin}.01.L.jpg`
                };
            }

            throw new Error('書籍が見つかりませんでした');

        } catch (error) {
            console.warn('Google Books API エラー:', error);
            throw error;
        }
    }


    /**
     * スマートな書籍データを生成（実用的なアプローチ）
     */
    generateSmartBookData(asin) {
        // ASIN形式で本の種類を推測し、より実用的な情報を提供
        let title, authors;

        if (asin.startsWith('B') && asin.length === 10) {
            // Kindle本の場合
            title = '';  // 空にして手動入力を促す
            authors = '';
        } else if (/^\d{9}[\dX]$/.test(asin)) {
            // ISBN-10の場合
            title = '';
            authors = '';
        } else {
            // その他
            title = '';
            authors = '';
        }

        return {
            asin: asin,
            title: title,
            authors: authors,
            acquiredTime: Date.now(),
            readStatus: 'UNKNOWN',
            productImage: `https://images-na.ssl-images-amazon.com/images/P/${asin}.01.L.jpg`
        };
    }



    /**
     * 表示・リンク用の有効なASINを取得
     */
    getEffectiveASIN(book) {
        return book.updatedAsin || book.asin;
    }

    /**
     * Amazon商品画像URLを取得。
     * Kindle 取込が保存した恒久 CDN URL (m.media-amazon.com/images/I/…) を最優先で使う。
     * /images/P/<ASIN> の組み立ては旧エンドポイントで、Kindle の B0… ASIN だと画像を
     * 持たないことがある (200 で 1x1 GIF が返る) ため、保存 URL が無い本のフォールバック。
     * updatedAsin (版差し替え) があるときは差し替え先の表紙を出すため組み立てを優先する。
     */
    getProductImageUrl(book) {
        if (!book.updatedAsin && typeof book.productImage === 'string' && /^https:\/\//.test(book.productImage)) {
            return book.productImage;
        }
        const effectiveAsin = this.getEffectiveASIN(book);
        return `https://images-na.ssl-images-amazon.com/images/P/${effectiveAsin}.01.L.jpg`;
    }

    /**
     * 表紙の <img> を出すべきか (出し分け条件の唯一の正)。
     * productImage が空でも ASIN があれば組み立て URL で表示を試みる。
     * 読み込みに失敗した場合は共通フォールバック (_setupCoverFallback) が生成表紙に差し替える。
     */
    hasCoverImage(book) {
        return !!(book.productImage || this.getEffectiveASIN(book));
    }

    /**
     * AmazonアフィリエイトリンクURLを生成
     */
    getAmazonUrl(book, affiliateId = null) {
        const effectiveAsin = this.getEffectiveASIN(book);
        let url = `https://www.amazon.co.jp/dp/${effectiveAsin}`;

        if (affiliateId) {
            url += `?tag=${affiliateId}`;
        }

        return url;
    }

    /**
     * Kindle 電子書籍か (ASIN が B 始まりの 10 桁)。ISBN ベース (紙書籍) は false。
     * 取込元が Kindle ライブラリなのでほぼ true だが、手動追加の紙書籍を除外する。
     */
    isKindleBook(book) {
        const asin = this.getEffectiveASIN(book) || '';
        return /^B[0-9A-Z]{9}$/.test(asin);
    }

    /**
     * 本を開く Kindle URL。method で開き方を切替 (設定 settings.kindleOpenWith):
     *  - 'web' (既定): Kindle Cloud Reader (ブラウザ)。`https://read.amazon.co.jp/?asin=<ASIN>`。
     *    Amazon ログイン済み＋所有でその本のリーダーが開く。未所有/未ログインはライブラリ/ログインに着地。
     *    全環境で動作 (モバイル含む)。
     *  - 'app': Kindle ネイティブアプリの URL スキーム。`kindle://book?action=open&asin=<ASIN>`。
     *    端末に Kindle アプリが入っていれば直接開く。未対応プラットフォーム/未インストールでは効かない。
     */
    getKindleReadUrl(book, method = 'web') {
        const effectiveAsin = this.getEffectiveASIN(book);
        if (method === 'app') {
            return `kindle://book?action=open&asin=${effectiveAsin}`;
        }
        return `https://read.amazon.co.jp/?asin=${effectiveAsin}`;
    }

    /**
     * 手動で書籍を追加
     */
    async addBookManually(bookData) {
        const asin = bookData.asin;

        if (!asin || !this.isValidASIN(asin)) {
            throw new Error('ASIN が正しくありません');
        }

        // 重複チェック
        if (this.library.books.find(book => book.asin === asin)) {
            throw new Error('この本はすでに蔵書にあります');
        }

        const newBook = {
            asin: asin,
            title: bookData.title || 'タイトル未設定',
            authors: bookData.authors || '著者未設定',
            acquiredTime: bookData.acquiredTime || Date.now(),
            readStatus: bookData.readStatus || 'UNKNOWN',
            productImage: bookData.productImage || `https://images-na.ssl-images-amazon.com/images/P/${asin}.01.L.jpg`,
            source: 'manual_add',
            addedDate: Date.now(),
            ...(bookData.originType ? { originType: bookData.originType } : {}),
            ...(bookData.statusFromPlatformSearch ? { statusFromPlatformSearch: bookData.statusFromPlatformSearch } : {}),
            ...(bookData.lendingType ? { lendingType: bookData.lendingType } : {}),
            ...(bookData.lendingStatus ? { lendingStatus: bookData.lendingStatus } : {})
        };

        this.library.books.push(newBook);
        this.library.metadata.totalBooks = this.library.books.length;
        this.library.metadata.manuallyAdded = this.library.books.filter(book => book.source === 'manual_add').length;
        this._bumpRev();

        await this.saveLibrary();
        return newBook;
    }

    /**
     * Amazonリンクから書籍を追加
     */
    async addBookFromAmazonUrl(url) {
        const asin = this.extractASINFromUrl(url);
        if (!asin) {
            throw new Error('有効なAmazonリンクではありません');
        }

        // Amazon APIから書籍情報を取得（簡易版）
        const bookData = await this.fetchBookDataFromAmazon(asin);
        return await this.addBookManually(bookData);
    }

    /**
     * 書籍を削除
     */
    async deleteBook(asin, hardDelete = false) {
        const bookIndex = this.library.books.findIndex(book => book.asin === asin);
        
        if (bookIndex === -1) {
            throw new Error('指定された書籍が見つかりません');
        }

        if (hardDelete) {
            // 完全削除
            this.library.books.splice(bookIndex, 1);
            this.library.metadata.totalBooks = this.library.books.length;

            // ソース別カウント更新
            this.library.metadata.manuallyAdded = this.library.books.filter(book => book.source === 'manual_add').length;
            this.library.metadata.importedFromKindle = this.library.books.filter(book => book.source === 'kindle_import').length;
            this._bumpRev();
        }

        await this.saveLibrary();
        return true;
    }

    /**
     * 蔵書を全てクリア
     */
    async clearAllBooks() {
        this.library.books = [];
        this.library.metadata = {
            totalBooks: 0,
            manuallyAdded: 0,
            importedFromKindle: 0,
            lastImportDate: null
        };
        this._bumpRev();

        await this.saveLibrary();
        return true;
    }

    /**
     * 書籍情報を更新
     */
    async updateBook(asin, updates) {
        const bookIndex = this.library.books.findIndex(book => book.asin === asin);
        if (bookIndex === -1) {
            throw new Error('指定された書籍が見つかりません');
        }

        const book = this.library.books[bookIndex];

        // undefinedの場合はプロパティを削除
        Object.keys(updates).forEach(key => {
            if (updates[key] === undefined) {
                delete book[key];
            } else {
                book[key] = updates[key];
            }
        });

        // メタデータを更新
        this.library.metadata.totalBooks = this.library.books.length;
        this.library.metadata.manuallyAdded = this.library.books.filter(b => b.source === 'manual_add').length;
        this.library.metadata.importedFromKindle = this.library.books.filter(b => b.source === 'kindle_import').length;
        this._bumpRev();

        await this.saveLibrary();
        return book;
    }

    /**
     * ASINの妥当性チェック
     */
    isValidASIN(asin) {
        return /^[A-Z0-9]{10}$/.test(asin);
    }

    /**
     * 利用者が打った本の番号を、蔵書で使う10桁の番号にする。番号を打つ欄は全部ここを通す (イシュー#1154)。
     * 切り詰めて別の本として通さないため、直せない番号は理由 (reason) と画面に出す字 (error) を返す。
     * - 10桁の英数字はそのまま通す。ASIN には検査の数字が無いので、ISBN の検査の数字が合うかは見ない
     * - 978 で始まる13桁の ISBN は10桁に計算し直す。979 で始まる ISBN には10桁の形が無い
     * @returns {{ok: true, asin: string} | {ok: false, reason: 'empty'|'length'|'isbn979'|'checksum', error: string}}
     */
    normalizeBookNumber(raw) {
        // 「-」の類: ハイフン・ダッシュ・マイナス・長音 (日本語の入力のまま打つと「ー」になる)。幅の無い空白も除く
        const number = String(raw ?? '').normalize('NFKC')
            .replace(/[\s\u00AD\u200B-\u200D\u2010-\u2015\u2212\u30FC-]/g, '')
            .toUpperCase();

        if (!number) return { ok: false, reason: 'empty', error: 'ASIN が空です。' };
        if (this.isValidASIN(number)) return { ok: true, asin: number };

        if (/^[0-9]{13}$/.test(number)) {
            const sum13 = [...number].reduce((sum, d, i) => sum + Number(d) * (i % 2 ? 3 : 1), 0);
            if (sum13 % 10 !== 0) return { ok: false, reason: 'checksum', error: '番号が正しくありません。13桁の数字を確かめてください。' };
            if (number.startsWith('979')) return { ok: false, reason: 'isbn979', error: '979 で始まる番号は登録できません。10桁の番号を入力してください。' };
            if (number.startsWith('978')) {
                const body = number.slice(3, 12);
                const sum10 = [...body].reduce((sum, d, i) => sum + Number(d) * (10 - i), 0);
                const check = (11 - (sum10 % 11)) % 11;
                return { ok: true, asin: body + (check === 10 ? 'X' : check) };
            }
        }
        return { ok: false, reason: 'length', error: '10桁か、978 で始まる13桁の番号を入力してください。' };
    }

    /**
     * 取得日時 (acquiredTime・ミリ秒) を、日付だけの欄 (type="date") の値 'YYYY-MM-DD' にする。
     * 閲覧の表示 (toLocaleDateString) と同じ、端末のタイムゾーンの日付で作る
     * (toISOString は UTC の日付になり、閲覧と1日ずれることがある・イシュー#631)。
     * 数として読めない値は '' (空の欄) を返す。
     * 欄と取得日時の変換は、これと dateInputToAcquiredTime が唯一の正。
     */
    acquiredTimeToDateInput(acquiredTime) {
        const date = new Date(Number(acquiredTime));
        if (Number.isNaN(date.getTime())) return '';
        const pad = (n, width) => String(n).padStart(width, '0');
        return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
    }

    /**
     * 日付だけの欄の値 'YYYY-MM-DD' を、取得日時 (ミリ秒) にする。その日の、端末のタイムゾーンの0時。
     * new Date('YYYY-MM-DD') は UTC の0時になり、UTC より西では前の日として表示されるので使わない (イシュー#631)。
     * 形式が違う値・実在しない日付は null を返す。
     */
    dateInputToAcquiredTime(value) {
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value ?? ''));
        if (!m) return null;
        const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
        const date = new Date(year, month - 1, day);
        if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
        return date.getTime();
    }

    /**
     * ライブラリデータをファイルに保存（エクスポート用）
     */
    async saveLibrary() {
        // LocalStorage に保存。別のタブで保存先が替わったページは、端末にも書かない (イシュー#1166)
        if (typeof SyncConfigManager !== 'undefined' && SyncConfigManager.pageMoved()) return this.library;
        localStorage.setItem('virtualBookshelf_library', JSON.stringify(this.library));
        
        // ダウンロード可能な形でエクスポート
        return this.library;
    }


    /**
     * 統計情報を取得
     */
    getStatistics() {
        const books = this.library.books;
        return {
            total: books.length,
            read: books.filter(book => book.readStatus === 'READ').length,
            unread: books.filter(book => book.readStatus === 'UNKNOWN').length,
            manuallyAdded: books.filter(book => book.source === 'manual_add').length,
            importedFromKindle: books.filter(book => book.source === 'kindle_import').length,
            lastImportDate: this.library.metadata.lastImportDate
        };
    }

    /**
     * 全ての書籍を取得
     */
    getAllBooks() {
        return this.library.books;
    }

    /**
     * ASIN で書籍を検索
     */
    findBookByASIN(asin) {
        return this.library.books.find(book => book.asin === asin);
    }

    /**
     * 同じ ASIN を持つ本をグループ化して返す (イシュー#484)。
     * notes/bookOrder/exclusions 等が asin をキーにしているため、別の本に同じ ASIN が
     * 付いていると設定を共有してしまう問題の検出に使う。データは変更しない(検出のみ)。
     * 戻り値: [{ asin, books, sameTitle }]。sameTitle=true は同じ本の二重登録
     * (B0F2TC5B79型・実害小)、false は別の本に同じASINが付いた状態 (B00I8AT186型・対処対象)。
     * 重複が無ければ空配列。
     */
    findDuplicateAsinGroups() {
        const byAsin = new Map();
        for (const book of this.library.books) {
            if (!byAsin.has(book.asin)) byAsin.set(book.asin, []);
            byAsin.get(book.asin).push(book);
        }
        const groups = [];
        for (const [asin, books] of byAsin) {
            if (books.length < 2) continue;
            const sameTitle = books.every(b => b.title === books[0].title);
            groups.push({ asin, books, sameTitle });
        }
        return groups;
    }

    /**
     * タイトルまたは著者で書籍を検索
     */
    searchBooks(query) {
        const lowercaseQuery = query.toLowerCase();
        return this.library.books.filter(book => 
            book.title.toLowerCase().includes(lowercaseQuery) ||
            book.authors.toLowerCase().includes(lowercaseQuery)
        );
    }
}

// BookManager の自動エクスポート処理（定期保存）
class AutoSaveManager {
    constructor(bookManager) {
        this.bookManager = bookManager;
        this.setupAutoSave();
    }

    setupAutoSave() {
        // 5分ごとに自動保存
        setInterval(() => {
            this.bookManager.saveLibrary();
        }, 5 * 60 * 1000);

        // ページ離脱時の保存
        window.addEventListener('beforeunload', () => {
            this.bookManager.saveLibrary();
        });
    }
}
// クラスは window.<ClassName> 公開 (プロジェクト流儀 / テストの jsdom import 用)
window.BookManager = BookManager;
window.AutoSaveManager = AutoSaveManager;
