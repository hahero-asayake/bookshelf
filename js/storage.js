// BookshelfStorage - 同期フォルダの bookshelf ファイル構造を読み書きする
//
// I/O は StorageAdapter に委譲する。デフォルトでは LocalFSAdapter
// (File System Access API) を使用するが、コンストラクタで他の adapter
// (GitHub / Asayake ハブ) を注入することで切替可能。
//
// ディレクトリ構造 (2026-05-31〜):
//   <同期フォルダ root>/
//     private/                 # アプリ編集データの正本
//       library.json
//       exclusions.json
//       notes.json
//       bookshelves.json
//       bookshelves/all.json
//       bookshelves/<slug>.json
//       books/<ASIN>__<title>.md   # 長文メモ
//       settings.json
//       main.json
//     public/                  # 公開エクスポート出力
//       (アプリが書き出す)
//     plugins/<id>/            # プラグイン (private/public 両方が参照)

// PAR (イシュー#391 R+PAR+TO): 同時実行数を上限(既定4)に制限して tasks (関数の配列、各関数は
// Promise を返す) を並列実行する。loadAll() の直列12本フェッチ(起動時タイムアウトの本線、
// step1実測)を解消するために使う。tasks の順序どおりに結果配列を返す(呼び出し順を保つ)。
async function runLimited(tasks, limit = 4) {
    const results = new Array(tasks.length);
    let idx = 0;
    async function worker() {
        while (idx < tasks.length) {
            const i = idx++;
            results[i] = await tasks[i]();
        }
    }
    const workerCount = Math.max(1, Math.min(limit, tasks.length));
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
}

const PENDING_SHELF_DELETES_KEY = 'virtualBookshelf_pendingShelfDeletes';

// 記録は1つの配列。文字列＝本棚の slug (イシュー#587 の形のまま)、オブジェクト＝長文メモの記録 (イシュー#594):
//   { kind: 'memo-delete', path, stale? }      要らなくなったメモのファイル (本の削除・移動した後に残る元のファイル)
//   { kind: 'memo-move', from, to, staleTo?, stale?, sent?, via? }  題名・ASIN の変更でファイル名が変わったメモ (保存時に中身を移す)
// stale・staleTo は「path・to の中身がこの印 (memoTextMark) なら、自分の移動で残った古い写し」(イシュー#1198)。印が同じ時だけ、消す・上書きする。
// memo-move の stale は「from の中身がこの印なら、自分が書いた字」(イシュー#1207)。この移動が「元を消す」に替わる時に、memo-delete の stale へ引き継ぐ。
// 違う時は、ほかで書かれた字として残す。印の無い記録は、中身を見ずに消す・移す先に字が在れば移さない
// sent: true は「この移動をまとめ保存に載せた」(イシュー#1212)。記録が残っている間は、届いたかどうかが分からない (送っている途中・応答が無い・読み直した)。
// その間に題がまた変わると、字は from か、前の移す先 (届いていた時) のどちらかに在る。前の移す先を via に並べて覚え、from に無ければ via から読む・移す。
//   { kind: 'memo-return', to, via, stale?, sent? }  元の題へ戻した時の形。画面の中では from と to が同じ memo-move として扱う。
// 端末に書く時だけ名前を変えるのは、前の版 (別のタブ・版を戻した時) に読み飛ばさせるため。from と to が同じ memo-move を前の版が読むと、
// 「元を消す」記録に替えて、今の題のファイルを消すことがある
// キー名は本棚の時のまま (中身に長文メモの記録も入る)。
function isPendingRecord(r) {
    if (typeof r === 'string') return !!r;
    if (!r || typeof r !== 'object') return false;
    if (r.kind === 'memo-delete') return typeof r.path === 'string' && !!r.path;
    if (r.kind === 'memo-move') return typeof r.from === 'string' && !!r.from && typeof r.to === 'string' && !!r.to;
    if (r.kind === 'memo-return') return typeof r.to === 'string' && !!r.to && Array.isArray(r.via);
    return false;
}

function readPendingRecords() {
    try {
        const v = JSON.parse(localStorage.getItem(PENDING_SHELF_DELETES_KEY) || '[]');
        return Array.isArray(v) ? v.filter(isPendingRecord) : [];
    } catch (_) {
        return [];
    }
}

// 開いた後に、別のタブで保存先が替わったページか (判定は SyncConfigManager.pageMoved の1か所・イシュー#1166)
const pageMoved = () => typeof SyncConfigManager !== 'undefined' && SyncConfigManager.pageMoved();

function writePendingRecords(records) {
    if (pageMoved()) return; // 前の保存先の削除を、新しい保存先へ残さない
    try {
        if (records.length) localStorage.setItem(PENDING_SHELF_DELETES_KEY, JSON.stringify(records));
        else localStorage.removeItem(PENDING_SHELF_DELETES_KEY);
    } catch (_) { /* 書けなくても保存そのものは止めない */ }
}

function readPendingShelfDeletes() {
    return readPendingRecords().filter(r => typeof r === 'string');
}

// 本棚の分だけを書き換える (長文メモの記録は残す)
function writePendingShelfDeletes(slugs) {
    writePendingRecords([...slugs, ...readPendingRecords().filter(r => typeof r !== 'string')]);
}

function readPendingMemoRecords() {
    return readPendingRecords().filter(r => typeof r !== 'string').map(r => {
        if (r.kind !== 'memo-return') return r;
        const { kind: _kind, to, ...rest } = r;
        return { kind: 'memo-move', from: to, to, ...rest };
    });
}

// 長文メモの分だけを書き換える (本棚の slug は残す)。同じ記録は1つにまとめる
function writePendingMemoRecords(records) {
    const seen = new Set();
    const uniq = records.filter(r => {
        const k = JSON.stringify(r);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
    });
    writePendingRecords([...readPendingShelfDeletes(), ...uniq.map(r => {
        if (r.kind !== 'memo-move' || r.from !== r.to) return r;
        const { kind: _kind, from: _from, ...rest } = r;
        return { kind: 'memo-return', ...rest };
    })]);
}

const memoRecordKey = (r) => JSON.stringify(r);

// 移動待ちのメモの字が在るかもしれない所を、読む順に並べる (from → via → to)
const memoMovePaths = (r) => [...new Set([r.from, ...(r.via || []), r.to])];

// 長文メモのファイルの全文の印 ('sha256:<16進64字>')。js/plugin-loader.js の _sha256Hex と同じ作り。
// 全文が無い・取れない環境 (crypto.subtle が無い) では null ＝ 印を付けない
async function memoTextMark(text) {
    if (typeof text !== 'string') return null;
    try {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        return `sha256:${Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('')}`;
    } catch (_) {
        return null;
    }
}

class BookshelfStorage {
    constructor(adapter) {
        this.adapter = adapter || new LocalFSAdapter();
        this._writeTail = Promise.resolve();
        this._writeHold = null; // 書くのを止めている理由 (holdWrites)。null なら止めていない
        // 書いている途中の長文メモ (writeBookMemo。移動待ちの記録を書き換え終わるまで) { path, moved }。
        // moved = 書いている間に題が変わった時の { from: 移動待ちの元, to: 今の題のパス, gone: 本を消した } (イシュー#1207)
        this._memoWriting = [];
    }

    // ===== 保存先への書き込みの待ち行列 (イシュー#667) =====
    // 保存先への書き込み (まとめ保存・1件ずつの書き込み・公開の commit) は、ここを通して1本ずつ流す。
    // GitHub は書き込みのたびに ref を楽観ロック (force:false) で進めるため、同じページから2本が重なると後の方が 422 になり、
    // 1台で使っているのに書き込み時の3択が出た (同期と標準機能の補充の重なり・#622 R3)。
    // 失敗した書き込みでも行列は止めない (後ろは流れ、失敗は呼び出し元へそのまま返る)。
    // fn の中から、この行列を通る書き込み (syncBatch・writeJSON 等) を呼ばない＝自分の番を待ち合って止まる。adapter を直接使う
    serialWrite(fn) {
        const run = this._writeTail.then(() => {
            if (this._writeHold) throw BookshelfStorage._holdError(this._writeHold);
            if (pageMoved()) throw BookshelfStorage._holdError('page-moved'); // 本・記事・読書ノート・拡張の書き込みは全部ここを通る (イシュー#1166)
            return fn();
        });
        this._writeTail = run.then(() => {}, () => {});
        return run;
    }

    // 保存先への書き込みを止める (イシュー#1150)。空の保存先を使うかの返事が出るまで、何も送らないための門。
    // 止めている間の書き込みは、保存先に触らず SyncHoldError で断る (行列は止めない・読みは通す)。
    // 下ろすのは、利用者が「初期化する」を選んだ時と、保存先が空でないと分かった時だけ。例外で抜けた時には下ろさない
    // (下ろすと、次の保存が空の保存先を確認なしで初期化する)
    holdWrites(reason) { this._writeHold = reason; }

    releaseWrites() { this._writeHold = null; }

    static _holdError(reason) {
        if (window.SyncFailure) return window.SyncFailure.holdError(reason);
        return Object.assign(new Error(`sync hold: ${reason}`), { name: 'SyncHoldError', reason });
    }

    // ===== 接続管理 (LocalFSAdapter 互換) =====

    setDirHandle(handle) {
        if (typeof this.adapter.setDirHandle === 'function') {
            this.adapter.setDirHandle(handle);
        }
    }

    hasDirHandle() {
        if (typeof this.adapter.hasDirHandle === 'function') {
            return this.adapter.hasDirHandle();
        }
        return this.adapter.isConnected();
    }

    // ===== 形式判定 =====
    // 'new'        : private/bookshelves/all.json が存在 → 新構造 (private 配下に集約)
    // 'flat'       : root に bookshelves/all.json が存在 → 旧フラット構造 (要マイグレーション)
    // 'pre-notes-split': flat 構造で notes.json が無い (all.json 内 notes 混在)
    // 'legacy'     : 旧 library.json (books が object 形式) のみ
    // 'empty'      : どれも無し → 初回
    async detectFormat() {
        const hasNewAll = await this.adapter.fileExists('private/bookshelves/all.json');
        if (hasNewAll) return 'new';
        const hasFlatAll = await this.adapter.fileExists('bookshelves/all.json');
        const hasFlatNotes = await this.adapter.fileExists('notes.json');
        if (hasFlatAll && hasFlatNotes) return 'flat';
        if (hasFlatAll && !hasFlatNotes) return 'pre-notes-split';
        const legacy = await this.adapter.readJSON('library.json');
        if (legacy && legacy.books && !Array.isArray(legacy.books) && typeof legacy.books === 'object') {
            return 'legacy';
        }
        return 'empty';
    }

    // 旧 flat 構造の notes 分離マイグレーションは廃止。
    // 新構造 (private/ 配下) では最初から notes.json が分離している前提。
    // 旧データを移行する場合は migrateFlatToNew() を使う (未公開のため最小限実装)。
    async migrateNotesSplit() {
        console.warn('migrateNotesSplit() は旧 flat 構造用、新構造では未使用');
    }

    // ===== マイグレーション =====
    // 旧 library.json（単一ファイル統合形式）→ 新構造へ分解
    async migrateFromLegacy() {
        const legacy = await this.adapter.readJSON('library.json');
        if (!legacy || !legacy.books || Array.isArray(legacy.books)) {
            throw new Error('旧形式の library.json が見つかりません');
        }

        const libraryBooks = [];
        const allBooks = [];
        const allNotes = {};

        Object.entries(legacy.books).forEach(([asin, b]) => {
            libraryBooks.push({
                asin,
                title: b.title || '',
                authors: b.authors || '',
                acquiredTime: b.acquiredTime || Date.now(),
                readStatus: b.readStatus || 'UNKNOWN',
                productImage: b.productImage || '',
                source: b.source || 'unknown',
                addedDate: b.addedDate || Date.now(),
                ...(b.updatedAsin ? { updatedAsin: b.updatedAsin } : {}),
                ...(b.originType ? { originType: b.originType } : {}),
                ...(b.statusFromPlatformSearch ? { statusFromPlatformSearch: b.statusFromPlatformSearch } : {}),
                ...(b.lendingType ? { lendingType: b.lendingType } : {}),
                ...(b.lendingStatus ? { lendingStatus: b.lendingStatus } : {})
            });
            allBooks.push(asin);
            // 手で入れた読了の日は、形の合う時だけ戻す (★・READ に依らない・イシュー#899)
            const readDate = window.NoteFields ? window.NoteFields.calendarDay(b.readDate) : null;
            // 手で選んだ読了の印も、'none'・'unknown' の時だけ戻す (イシュー#903)
            const readMark = window.NoteFields ? window.NoteFields.readMarkValue(b.readMark) : null;
            if (b.memo || b.rating || readDate || readMark) {
                allNotes[asin] = {
                    memo: b.memo || '',
                    rating: b.rating || 0,
                    hasDetailMemo: false,
                    // 書き出しに載せた★・短文メモの日付を戻す (イシュー#853)
                    ...(b.rating && b.ratedAt ? { ratedAt: b.ratedAt } : {}),
                    ...(b.memo && b.memoAt ? { memoAt: b.memoAt } : {}),
                    ...(readDate ? { readDate } : {}),
                    ...(readMark ? { readMark } : {})
                };
            }
        });

        const newLibrary = {
            exportDate: legacy.exportDate || new Date().toISOString(),
            books: libraryBooks
        };

        const allInternalId = generateInternalId();
        const allBookshelf = {
            internalId: allInternalId,
            slug: 'all',
            name: 'すべての本',
            isSpecial: true,
            parent: null,
            defaultBookOrder: 'addedDate-desc',
            appliedPlugins: [],
            books: allBooks
        };
        const notesFile = { notes: allNotes };

        // 旧 bookshelves 配列を新形式に変換（all 以外）
        const userBookshelvesLegacy = (legacy.bookshelves || []).filter(b => b.id !== 'all');
        const bookshelvesMetaEntries = [];
        const bookshelfFilesToWrite = [];
        const usedSlugs = new Set();

        for (const bs of userBookshelvesLegacy) {
            const internalId = generateInternalId();
            let slug = (bs.id || bs.name || internalId)
                .toString()
                .toLowerCase()
                .replace(/[^a-z0-9-_]+/g, '-')
                .replace(/^-+|-+$/g, '');
            if (!slug) slug = internalId;
            // 衝突回避
            let candidateSlug = slug;
            let i = 2;
            while (usedSlugs.has(candidateSlug)) {
                candidateSlug = `${slug}-${i++}`;
            }
            slug = candidateSlug;
            usedSlugs.add(slug);

            bookshelvesMetaEntries.push({
                internalId,
                slug,
                name: bs.name || slug,
                parent: allInternalId,
                appliedPlugins: []
            });

            const bookList = (legacy.bookOrder && legacy.bookOrder[bs.id])
                ? legacy.bookOrder[bs.id]
                : (bs.books || []);

            bookshelfFilesToWrite.push({
                slug,
                data: {
                    internalId,
                    books: bookList,
                    notes: {}
                }
            });
        }

        // bookshelves.json に all を最初のエントリとして含める
        const bookshelvesMeta = {
            bookshelves: [
                {
                    internalId: allInternalId,
                    slug: 'all',
                    name: 'すべての本',
                    isSpecial: true,
                    parent: null,
                    appliedPlugins: []
                },
                ...bookshelvesMetaEntries
            ]
        };

        const settings = legacy.settings || {};
        const privateSettings = {
            version: '2.0',
            affiliateId: settings.affiliateId || '',
            theme: settings.theme || 'light',
            language: 'ja',
            defaultView: settings.defaultView || 'covers',
            booksPerPage: settings.booksPerPage || 50,
            coverSize: settings.coverSize || 'medium',
            showHighlights: settings.showHighlights !== false,
            showImagesInOverview: settings.showImagesInOverview !== false,
            enabledPlugins: [],
            memoOverrideDefault: 'this-bookshelf-only',
            publishExportPath: null,
            extensionImportOrigins: ['http://localhost:*', 'https://hahero-asayake.github.io']
        };

        const privateMain = {
            enabledPlugins: [],
            appliedPlugins: [],
            bookshelves: [allInternalId, ...bookshelvesMetaEntries.map(e => e.internalId)],
            defaultSort: 'addedDate-desc'
        };

        // 一斉書き込み (新構造: 全部 private/ 配下)。まとめて1回の順番で書く (イシュー#667)
        await this.serialWrite(async () => {
            await this.adapter.writeJSON('private/library.json', newLibrary);
            await this.adapter.writeJSON('private/exclusions.json', { excludedASINs: [] });
            await this.adapter.writeJSON('private/notes.json', notesFile);
            await this.adapter.writeJSON('private/bookshelves.json', bookshelvesMeta);
            await this.adapter.writeJSON('private/bookshelves/all.json', allBookshelf);
            for (const { slug, data } of bookshelfFilesToWrite) {
                await this.adapter.writeJSON(`private/bookshelves/${slug}.json`, data);
            }
            await this.adapter.writeJSON('private/settings.json', privateSettings);
            await this.adapter.writeJSON('private/main.json', privateMain);
        });

        return { migrated: true, allInternalId };
    }

    // ===== 空状態の初期化 (新構造: 全部 private/ 配下) =====
    // まとめて1回の順番で書く (イシュー#667・本体は adapter を直接使う)
    initEmpty() {
        return this.serialWrite(() => this._initEmptyNow());
    }

    async _initEmptyNow() {
        const allInternalId = generateInternalId();
        await this.adapter.writeJSON('private/library.json', { exportDate: new Date().toISOString(), books: [] });
        await this.adapter.writeJSON('private/exclusions.json', { excludedASINs: [] });
        await this.adapter.writeJSON('private/notes.json', { notes: {} });
        await this.adapter.writeJSON('private/bookshelves.json', {
            bookshelves: [{
                internalId: allInternalId,
                slug: 'all',
                name: 'すべての本',
                iconName: 'library',
                isSpecial: true,
                parent: null,
                appliedPlugins: []
            }]
        });
        await this.adapter.writeJSON('private/bookshelves/all.json', {
            internalId: allInternalId,
            slug: 'all',
            name: 'すべての本',
            iconName: 'library',
            isSpecial: true,
            parent: null,
            defaultBookOrder: 'addedDate-desc',
            appliedPlugins: [],
            books: []
        });
        await this.adapter.writeJSON('private/settings.json', {
            version: '2.0',
            affiliateId: '',
            theme: 'light',
            language: 'ja',
            defaultView: 'covers',
            booksPerPage: 50,
            coverSize: 'medium',
            showHighlights: true,
            showImagesInOverview: true,
            enabledPlugins: [],
            memoOverrideDefault: 'this-bookshelf-only',
            bookMemoOpenWith: 'app-editor',
            extensionImportOrigins: ['http://localhost:*', 'https://hahero-asayake.github.io']
        });
        await this.adapter.writeJSON('private/main.json', {
            enabledPlugins: [],
            appliedPlugins: [],
            bookshelves: [allInternalId],
            defaultSort: 'addedDate-desc'
        });
        return { allInternalId };
    }

    // ===== 一括読み込み (新構造: 全部 private/ 配下) =====
    async loadAll() {
        // 読み直しのたびに、保存先の一覧の控え (GitHub の tree の sha・ハブの ETag の表) を捨てて取り直す (イシュー#645・#679)。
        // 持ち続けると、同じページのまま読み直しても前に読んだ時の中身が返る。ハブの3秒の期限 (ETAG_MAP_TTL_MS) だけでは足りない
        // (前の一覧から3秒以内の読み直しは前の一覧のまま・#679)。口を持つ adapter だけ呼ぶ (ローカルは一覧の控えを持たない)
        if (typeof this.adapter.forgetRemoteListing === 'function') this.adapter.forgetRemoteListing();
        // PAR (イシュー#391): 固定7本は同時数4で並列取得 (直列だと起動時タイムアウトの本線になる・
        // step1実測)。bookshelvesMeta が確定してから本棚ごとのファイル(本数は蔵書構成に依存)を
        // 同じく同時数4で並列取得する2段構成 (本棚一覧はbookshelvesMetaの中身が無いと分からないため)。
        const [library, exclusionsRaw, notesFileRaw, bookshelvesMetaRaw, allBookshelf, privateSettingsRaw, privateMainRaw, syncStampRaw] =
            await runLimited([
                () => this.adapter.readJSON('private/library.json'),
                () => this.adapter.readJSON('private/exclusions.json'),
                () => this.adapter.readJSON('private/notes.json'),
                () => this.adapter.readJSON('private/bookshelves.json'),
                () => this.adapter.readJSON('private/bookshelves/all.json'),
                () => this.adapter.readJSON('private/settings.json'),
                () => this.adapter.readJSON('private/main.json'),
                // 版の印 (イシュー#612)。中身が壊れていても読み込みは止めない (無いものとして扱う)。通信の失敗は他と同じく投げる
                () => this.adapter.readJSON(BookshelfStorage.SYNC_STAMP_PATH).catch((e) => { if (e instanceof SyntaxError) return null; throw e; })
            ], 4);
        this.syncStamp = (syncStampRaw && typeof syncStampRaw.stamp === 'string') ? syncStampRaw.stamp : null;
        const exclusions = exclusionsRaw || { excludedASINs: [] };
        const notesFile = notesFileRaw || { notes: {} };
        const bookshelvesMeta = bookshelvesMetaRaw || { bookshelves: [] };
        const privateSettings = privateSettingsRaw || {};
        const privateMain = privateMainRaw || {};

        const targets = bookshelvesMeta.bookshelves.filter((meta) => !meta.isSpecial);
        const bookshelfResults = await runLimited(
            targets.map((meta) => async () => ({ meta, data: await this.adapter.readJSON(`private/bookshelves/${meta.slug}.json`) })),
            4
        );
        const bookshelfFiles = {};
        for (const { meta, data } of bookshelfResults) {
            if (data) bookshelfFiles[meta.internalId] = data;
        }

        return {
            library,
            exclusions,
            notes: notesFile.notes || {},
            bookshelvesMeta,
            allBookshelf,
            bookshelfFiles,
            privateSettings,
            privateMain,
            syncStamp: this.syncStamp
        };
    }

    // ===== 個別書き出し (新構造: 全部 private/ 配下) =====
    // 1件ずつの書き込みも待ち行列を通す (イシュー#667。GitHub は1件ごとに commit を作り ref を進める)
    writeLibrary(data) { return this.writeJSON('private/library.json', data); }
    writeExclusions(data) { return this.writeJSON('private/exclusions.json', data); }
    writeBookshelvesMeta(data) { return this.writeJSON('private/bookshelves.json', data); }
    writeAllBookshelf(data) { return this.writeJSON('private/bookshelves/all.json', data); }
    writeBookshelfFile(slug, data) { return this.writeJSON(`private/bookshelves/${slug}.json`, data); }
    writePrivateSettings(data) { return this.writeJSON('private/settings.json', data); }
    writePrivateMain(data) { return this.writeJSON('private/main.json', data); }

    readPublicMain() { return this.adapter.readJSON('public/main.json'); }
    readPublicSettings() { return this.adapter.readJSON('public/settings.json'); }
    writePublicMain(data) { return this.writeJSON('public/main.json', data); }
    writePublicSettings(data) { return this.writeJSON('public/settings.json', data); }

    readNotes() { return this.adapter.readJSON('private/notes.json'); }
    writeNotes(data) { return this.writeJSON('private/notes.json', data); }

    deleteBookshelfFile(slug) {
        return this.serialWrite(() => this.adapter.deleteFile(`private/bookshelves/${slug}.json`));
    }

    // ===== 本棚ファイルの削除待ち (イシュー#587) =====
    // 本棚の削除・slug 変更で要らなくなった private/bookshelves/<slug>.json は、その場では消さず、
    // 次の保存 (syncToObsidianFolder のまとめ保存) に削除として載せる＝保存先 (ローカル/GitHub/ハブ) を
    // 問わず同じ経路で消える。保存が成功するまで localStorage に覚えておくので、通信失敗・未接続・
    // 再読込をまたいでも次の保存で再試行される。
    queueBookshelfFileDelete(slug) {
        if (!slug || slug === 'all') return;
        const pending = readPendingShelfDeletes();
        if (!pending.includes(slug)) writePendingShelfDeletes([...pending, slug]);
    }

    // 次の保存で消す本棚ファイル。keepSlugs (いまの本棚一覧の slug) は削除待ちから外す＝同じ slug で
    // 作り直した本棚・読み込み直しで戻った本棚のファイルは消さない。
    takeBookshelfFileDeletes(keepSlugs = []) {
        const keep = new Set(keepSlugs);
        const pending = readPendingShelfDeletes();
        const slugs = pending.filter(s => !keep.has(s));
        if (slugs.length !== pending.length) writePendingShelfDeletes(slugs);
        return { slugs, entries: slugs.map(s => ({ op: 'delete', path: `private/bookshelves/${s}.json` })) };
    }

    // 保存が成功した分を削除待ちから外す (保存中に新しく積まれた分は残る)
    clearBookshelfFileDeletes(slugs) {
        const done = new Set(slugs);
        writePendingShelfDeletes(readPendingShelfDeletes().filter(s => !done.has(s)));
    }

    // ===== 汎用 (プラグインスキャン・公開ページ等の二次利用向け) =====
    listDirs(dirPath) { return this.adapter.listDirs(dirPath); }
    listFiles(dirPath) { return this.adapter.listFiles(dirPath); }
    readText(path) { return this.adapter.readText(path); }
    readJSON(path) { return this.adapter.readJSON(path); }
    writeJSON(path, data) {
        const run = this.serialWrite(() => this.adapter.writeJSON(path, data));
        // イシュー#771 H2: パスごとに「送っている途中 (行列に入れた〜終わる) の書き込み」を控える (waitPathWrite で待つ)
        if (!this._pathWrites) this._pathWrites = new Map();
        const done = run.then(() => {}, () => {});
        this._pathWrites.set(path, done);
        done.then(() => { if (this._pathWrites.get(path) === done) this._pathWrites.delete(path); });
        return run;
    }
    // イシュー#771 H2: そのパスに送っている途中の書き込みがある時だけ、終わるのを待つ (無ければすぐ返る)。
    // 行列全体は待たない＝最初の保存の前 (書くのを止めている間・#639) 等、他の書き込みの番待ちで止まらない
    waitPathWrite(path) {
        const p = this._pathWrites && this._pathWrites.get(path);
        return p || Promise.resolve();
    }

    // ===== バッチ書き込み =====
    //
    // entries: [
    //   { op: 'put',    path: '...', data: object,        kind: 'json' },  // JSON.stringify される
    //   { op: 'put',    path: '...', data: 'raw text',    kind: 'text' },
    //   { op: 'delete', path: '...' }
    // ]
    // GitHubAdapter なら Trees API で 1 commit にまとめる。LocalFS では順次書く。
    //
    // stamp (任意・イシュー#612): 保存先の版の印。渡すと、同じ書き込みで private/sync-stamp.json に書く。
    //   保存先の種類を問わず、照合を付けずに書く (印なので、後から書いた方が勝ちでよい)。
    //   変えたファイルだけ送る adapter (ハブ) は、他に送る物が無ければ印も書かない (addBatchStamp)。
    //   保存先に今ある印は this.syncStamp に覚える (読んだ時は loadAll・書けた時はここ)。
    // 待ち行列を通す (イシュー#667)。withMerged=true の時は { result, merged } を返す＝相手の変更と合わせた分は呼び出しごとに受け取る
    // (this.lastMerged は互換のため残すが、後ろに並んだまとめ保存に上書きされうる)
    // onMerged (任意・イシュー#1221): 相手の変更と合わせた中身を書く直前に、合わせの結果 { path: { local, merged } } を渡す (断られて送り直す時はもう一度)
    async syncBatch(entries, opts = {}) {
        if (!Array.isArray(entries) || entries.length === 0) return opts.withMerged ? { result: undefined, merged: null } : undefined;
        const out = await this.serialWrite(() => this._syncBatchNow(entries, opts));
        return opts.withMerged ? out : out.result;
    }

    // 互いに独立したまとまりを1回で送る (イシュー#812・案B)。groups: [{ key, entries }]。戻り値 { ok: [key], failed: [{ key, error }] }。
    // まず全部をつなげて syncBatch を1回 (通常時の要求数・commit 数は syncBatch と同じ)。
    // 1件の失敗で全部が落ちた時だけ、まとまりごとに syncBatch を順に呼び直す＝落ちた件のまとまり以外は保存先に入る。
    // 流し直さない (1回目の例外をそのまま throw): まとまりが1つ・衝突・認証・容量・ハブの 409 partial・
    //   書くのを止めている間・フォルダが無い/許可が無い・時間切れ・通信が無い (小分けにしても同じく落ちる＝scripts/verify/812-results.md 3-3)。
    // 1件ずつの syncBatch が行列 (serialWrite) を1回ずつ通る＝ここは行列の外で呼ぶ (行列の中から呼ぶと止まる)。
    // 1回目の書きかけは _syncBatchNow の catch で discardBatch 済み＝次のまとまりに混ざらない。
    // stamp・withMerged は受けない (蔵書のまとめ保存は1まとまりの syncBatch のまま・全部か無しか ADR-133)。
    async syncGroups(groups, { message } = {}) {
        const list = (Array.isArray(groups) ? groups : []).filter(g => g && Array.isArray(g.entries) && g.entries.length > 0);
        if (list.length === 0) return { ok: [], failed: [] };
        try {
            await this.syncBatch(list.flatMap(g => g.entries), { message });
            return { ok: list.map(g => g.key), failed: [] };
        } catch (err) {
            if (list.length === 1 || !BookshelfStorage.isGroupRetryable(err)) throw err;
        }
        const ok = [];
        const failed = [];
        for (const g of list) {
            try {
                await this.syncBatch(g.entries, { message });
                ok.push(g.key);
            } catch (error) {
                failed.push({ key: g.key, error });
            }
        }
        return { ok, failed };
    }

    // syncGroups が「まとまりごとに流し直す」失敗か (SyncFailure.classify の種類と合わせる・812-results.md 3-3)。
    // 流し直すのは、1件だけで起こりうるサーバの失敗・書き込みの失敗 (kind network/write のうち下の除外以外) だけ。
    static isGroupRetryable(err) {
        const SA = (typeof window !== 'undefined' && window.StorageAdapter) || globalThis.StorageAdapter;
        if (SA && typeof SA.isRemoteConflict === 'function' && SA.isRemoteConflict(err)) return false;
        const name = (err && err.name) || '';
        if (BookshelfStorage.NO_GROUP_RETRY_NAMES.includes(name)) return false;
        if (/タイムアウトしました/.test(String((err && err.message) || ''))) return false;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
        return true;
    }

    // 本体。adapter を直接使う (行列の中から行列を通る書き込みを呼ぶと止まるため)
    async _syncBatchNow(entries, { message, stamp, onMerged } = {}) {
        const a = this.adapter;
        const stampContent = stamp ? JSON.stringify({ stamp }, null, 2) : null;
        if (typeof a.beginBatch === 'function' && typeof a.commitBatch === 'function') {
            a.beginBatch();
            try {
                for (const e of entries) {
                    if (e.op === 'delete') {
                        a.addBatchDelete(e.path);
                    } else {
                        const content = e.kind === 'text'
                            ? String(e.data == null ? '' : e.data)
                            : JSON.stringify(e.data, null, 2);
                        a.addBatchEntry(e.path, content);
                    }
                }
                if (stampContent) {
                    if (typeof a.addBatchStamp === 'function') a.addBatchStamp(BookshelfStorage.SYNC_STAMP_PATH, stampContent);
                    else a.addBatchEntry(BookshelfStorage.SYNC_STAMP_PATH, stampContent);
                }
                this.lastMerged = null;
                a.onBatchMerged = onMerged || null;
                const res = await a.commitBatch(message);
                // 送る物が無くて印も書かなかった時 (adapter が lastBatchWroteStamp=false と言う) は、覚えている印を進めない
                if (stampContent && a.lastBatchWroteStamp !== false) this.syncStamp = stamp;
                // 相手の変更と項目ごとに合わせて書いたファイル { path: { local, merged } } (イシュー#612)。呼び出し元が手元へ入れる
                // 行列の中なので、adapter の lastBatch* は他のまとめ保存に上書きされていない (イシュー#667)
                const merged = a.lastBatchMerged || null;
                this.lastMerged = merged;
                return { result: res, merged };
            } catch (err) {
                if (typeof a.discardBatch === 'function') a.discardBatch();
                throw err;
            } finally {
                a.onBatchMerged = null;
            }
        }
        // バッチ未対応 adapter: 順次書く
        for (const e of entries) {
            if (e.op === 'delete') {
                await a.deleteFile(e.path);
            } else if (e.kind === 'text') {
                await a.writeText(e.path, String(e.data == null ? '' : e.data));
            } else {
                await a.writeJSON(e.path, e.data);
            }
        }
        if (stampContent) {
            await a.writeText(BookshelfStorage.SYNC_STAMP_PATH, stampContent);
            this.syncStamp = stamp;
        }
        return { result: null, merged: null };
    }

    // 保存ごとに変わる値 (時刻と乱数)。保存先がこの端末と最後に揃えた後に変わったかを見分ける印に使う (イシュー#612・#602)
    newSyncStamp() {
        return `${new Date().toISOString()}-${Math.random().toString(36).slice(2, 10)}`;
    }

    // ===== 長文メモ.md =====
    sanitizeFileName(title) {
        if (!title) return 'untitled';
        return title
            .replace(/[\\/:*?"<>|]/g, '_')
            .replace(/\s+/g, '_')
            .slice(0, 50)
            || 'untitled';
    }

    bookMemoFileName(asin, title) {
        return `${asin}__${this.sanitizeFileName(title)}.md`;
    }

    // 本の (asin, 題名) から作る長文メモのパス (移動待ちを読み替えない素のパス)
    bookMemoPath(asin, title) {
        return `private/books/${this.bookMemoFileName(asin, title)}`;
    }

    // まだ済んでいない移動 (memo-move) の to なら from を返す＝題名・ASIN を変えた直後、次の保存で
    // ファイルが移るまでの間も、新しい題名のまま元のメモを読める (イシュー#594)
    _resolveBookMemoPath(path) {
        const mv = this._bookMemoMove(path);
        return mv ? mv.from : path;
    }

    _bookMemoMove(path) {
        return readPendingMemoRecords().find(r => r.kind === 'memo-move' && r.to === path) || null;
    }

    // この本の読書ノートに、まだ済んでいない移動が在るか。元の題へ戻した移動は from と to が同じなので、パスの違いでは見分けられない (イシュー#1212)
    hasBookMemoMove(asin, title) {
        return !!this._bookMemoMove(this.bookMemoPath(asin, title));
    }

    // 移動待ちなら、字が在るかもしれない所を順に読む (イシュー#1212)。届いたか分からない移動がある時は、先に一覧の控えを捨てる
    // (GitHub は控えの版で、もう無いファイルの写しを返す)。書き込みの照合の版は動かさないので、見るだけの読み (hooks.peek) でも同じでよい
    async readBookMemo(asin, title, hooks) {
        const path = this.bookMemoPath(asin, title);
        const mv = this._bookMemoMove(path);
        if (!mv) return this.adapter.readText(path, hooks);
        if ((mv.sent || mv.via) && typeof this.adapter.forgetRemoteListing === 'function') this.adapter.forgetRemoteListing();
        for (const p of memoMovePaths(mv)) {
            const text = await this.adapter.readText(p, hooks);
            if (text != null) return text;
        }
        return null;
    }

    // seen: 書く側が、書く前に読んで元のままだと確かめたファイルの全文 (イシュー#1198)。移動待ちの from に残る古い写しの印にする。
    //       確かめていない時は渡さない (渡すと、ほかの端末が書いた字を古い写しと取り違えて消す)
    async writeBookMemo(asin, title, content, { seen } = {}) {
        const fileName = this.bookMemoFileName(asin, title);
        const path = `private/books/${fileName}`;
        const w = { path, moved: null };
        this._memoWriting.push(w);
        try {
            const marks = Promise.all([memoTextMark(seen), memoTextMark(content)]); // 待たずに書き始める (画面を離れる時の送信は、待つと届かない)
            await this.serialWrite(() => this.adapter.writeText(path, content));
            const [stale, sent] = await marks;
            this._memoWriting.splice(this._memoWriting.indexOf(w), 1);
            this._memoArrived(w, stale, sent);
        } finally {
            const i = this._memoWriting.indexOf(w);
            if (i >= 0) this._memoWriting.splice(i, 1);
        }
        return fileName;
    }

    // path に書けた: 移動待ちの記録を、書けた中身が新しい正になる形へ替える。stale = 書く前に読んだ中身の印・sent = 書いた中身の印。
    // 書けなかった時は呼ばない＝記録は題を変えた時のまま (元の中身を指す) で、字は端末の書きかけから今の題へ送り直される
    _memoArrived({ path, moved }, stale, sent) {
        const del = (r, mark) => ({ kind: 'memo-delete', path: r, ...(mark ? { stale: mark } : {}) });
        let recs = readPendingMemoRecords();
        if (moved && moved.to !== path) {
            // 書いている間に題が変わった: 書けた後に変えた時と同じ記録にする (イシュー#1207)
            for (const o of this._memoWriting) if (o.path === path) o.moved = null; // 同じファイルへの次の書き込みには、替えた後の記録がそのまま合う
            const mine = (r) => r.kind === 'memo-move' && r.from === moved.from && r.to === moved.to;
            const vias = recs.filter(mine).flatMap(r => r.via || []);
            recs = recs.filter(r => !mine(r));
            if (moved.gone) { writePendingMemoRecords([...recs, del(path)]); return; }
            writePendingMemoRecords([...recs, ...vias.filter(p => p !== path && p !== moved.to).map(p => del(p, stale)), del(moved.from, stale)]);
            this.queueBookMemoMove(path, moved.to);
            recs = readPendingMemoRecords();
        }
        // 移動待ちの to に書いた＝その移動は from を消すだけに変える。from から移す記録には、今書いた中身の印を付ける
        // (届く前に開き直した側は、古い中身を読んだまま書く。その時も from を自分の古い写しと見分ける)
        const next = recs.flatMap(r => r.kind !== 'memo-move' ? [r]
            : r.to === path ? memoMovePaths(r).filter(p => p !== path).map(p => del(p, r.stale || stale))
                : [r.from === path && sent ? { ...r, stale: sent } : r]);
        if (next.length !== recs.length || next.some((r, i) => r !== recs[i])) writePendingMemoRecords(next);
    }

    async bookMemoExists(asin, title) {
        return (await this.findBookMemoPath(asin, title)) !== null;
    }

    // 今、字が在るファイルのパス (移動待ちなら from → via → to の順に見る)。無ければ null
    async findBookMemoPath(asin, title) {
        const path = this.bookMemoPath(asin, title);
        const mv = this._bookMemoMove(path);
        for (const p of mv ? memoMovePaths(mv) : [path]) if (await this.adapter.fileExists(p)) return p;
        return null;
    }

    bookMemoFullPath(asin, title) {
        return this._resolveBookMemoPath(this.bookMemoPath(asin, title));
    }

    // ===== 長文メモのファイルの削除・移動待ち (イシュー#594) =====
    // 本棚ファイルの削除待ち (イシュー#587) と同じ記録に積み、次の保存のまとめ保存に載せる。
    // 保存が成功するまで残るので、未接続・通信失敗・再読込をまたいでも次の保存で再試行される。

    // 本の削除: そのメモのファイルを消す。移動待ちの to を消すなら、元の from と via も消す
    queueBookMemoDelete(path) {
        if (!path) return;
        for (const w of this._memoWriting) if (w.moved && w.moved.to === path) w.moved.gone = true;
        const out = readPendingMemoRecords().flatMap(r => (r.kind === 'memo-move' && r.to === path)
            ? memoMovePaths(r).filter(p => p !== path).map(p => ({ kind: 'memo-delete', path: p })) : [r]);
        out.push({ kind: 'memo-delete', path });
        writePendingMemoRecords(out);
    }

    // 題名・ASIN の変更: from のメモを to へ移す。続けて変えた分はまとめる (A→B→C は A→C、A→B→A は取り消し)。
    // A→B をもうまとめ保存に載せていた時は、字が B に在るかもしれないので via に残す (A→C・via B、A→A・via B。イシュー#1212)
    queueBookMemoMove(from, to) {
        if (!from || !to || from === to) return;
        let src = from;
        let staleTo = null;
        let stale = null;
        let via = [];
        const out = [];
        for (const r of readPendingMemoRecords()) {
            if (r.kind === 'memo-move' && r.to === from) {
                src = r.from;
                stale = r.stale;
                via = [...(r.sent ? [from] : []), ...(r.via || [])];
                // まとめて無くなる移動が印を持っていた＝移す先だったファイルには古い写しが残っている。消す記録へ戻す
                if (r.staleTo) out.push({ kind: 'memo-delete', path: r.to, stale: r.staleTo });
                continue;
            }
            // これから to へ書くので、to を消す記録は外す。印は、移す時に上書きしてよい中身を見分けるために引き継ぐ (イシュー#1198)
            if (r.kind === 'memo-delete' && r.path === to) { staleTo = r.stale; continue; }
            out.push(r);
        }
        via = [...new Set(via)].filter(p => p !== src && p !== to);
        if (src === to) staleTo = null; // 元の題へ戻した: to は字の在る所で、上書きしてよい古い写しではない
        if (src !== to || via.length) out.push({ kind: 'memo-move', from: src, to, ...(staleTo ? { staleTo } : {}), ...(stale ? { stale } : {}), ...(via.length ? { via } : {}) });
        // 今書いている途中のファイルの題が変わった。届いたかどうかで記録が変わるので、届くまで覚えておく (_memoArrived)
        for (const w of this._memoWriting) {
            if (w.moved ? w.moved.to === from : w.path === from && src !== from) w.moved = { from: w.moved ? w.moved.from : src, to };
        }
        writePendingMemoRecords(out);
    }

    // 次の保存で載せる長文メモの書き込み・削除を作る。
    //   keepPaths: 保存の時点で一覧にある本の今のメモのパス。ここにあるファイルは消さない (同じ ASIN・同じ題名の
    //              別の本 (#484)・題名を元に戻した本のメモを守る)。移動の to がここに無い移動は捨てる
    //              (変更が取り消された・読み込み直しで戻った＝どの本のものでもないファイルを作らない)
    //   openPath:  アプリ内エディタで開いているメモのパス。その移動は次の保存へ回す (エディタの直接の書き込みと上書きし合わない)
    //   caseInsensitiveDeletes: true (ローカル) の時、大文字・小文字だけ違う移動では from を消さない
    //              (大文字小文字を区別しないファイルシステムでは同じファイルを指すため)
    // 移す先に字がある時・読めない時は、上書きも元の削除もしない (他の端末で書いた内容を失わない)。移すのは、0文字の時 (イシュー#1176) と、
    // 中身が記録の印と同じ＝自分の移動で残った古い写しの時 (イシュー#1198)。印の付いた「消す」記録も、中身が印と同じ時だけ消す
    async takeBookMemoOps(keepPaths = [], { openPath = null, caseInsensitiveDeletes = false } = {}) {
        const keep = new Set(keepPaths);
        const taken = []; // { r: 記録, entries: その記録の書き込み・削除 }
        const dropped = [];
        const pending = readPendingMemoRecords();
        // 印と比べるのは、保存先の今の中身。GitHub の読みは前に取った一覧の版で端末の写しを返すため、その後にほかの端末が書いた字を
        // 見落として消してしまう。先に一覧の控えを捨てる (loadAll の入口と同じ口)
        if (pending.some(r => r.stale || r.staleTo || r.sent || r.via) && typeof this.adapter.forgetRemoteListing === 'function') this.adapter.forgetRemoteListing();
        // 書いている途中のファイルに関わる記録は、届いた後で決まる。次の保存へ回す (イシュー#1207)
        const writing = (path) => this._memoWriting.some(w => w.path === path);
        const moving = (r) => this._memoWriting.some(w => w.moved && w.moved.from === r.from && w.moved.to === r.to);
        const later = (r) => (openPath && r.to === openPath) || writing(r.from) || (r.via || []).some(writing) || moving(r);
        // 次の保存へ回す移動の via は、字の在る所かもしれない。同じファイルを消す記録も一緒に回す (イシュー#1212)
        const laterVia = new Set(pending.filter(r => r.kind === 'memo-move' && r.via && later(r)).flatMap(r => r.via));
        const sameFile = (a, b) => a === b || (caseInsensitiveDeletes && a.toLowerCase() === b.toLowerCase());
        // 大文字・小文字だけ違う名前で、今の本の (か、これから移す) ファイルが在る: 区別しないフォルダでは同じファイルを指す。
        // 一覧に2つとも在る時だけ、別のファイルと見て消す。1つしか無い・一覧を読めない時は残す (イシュー#1207)
        const inUse = caseInsensitiveDeletes ? [...keep, ...pending.filter(r => r.kind === 'memo-move').flatMap(r => [r.from, ...(r.via || [])])] : [];
        const baseName = (p) => p.slice(p.lastIndexOf('/') + 1);
        const maybeSameFile = async (path) => {
            const twins = inUse.filter(p => p !== path && p.toLowerCase() === path.toLowerCase());
            if (!twins.length) return false;
            let names = [];
            try { names = await this.adapter.listFiles(path.slice(0, path.lastIndexOf('/'))); } catch (_) { /* 読めない時は残す */ }
            return !(names.includes(baseName(path)) && twins.some(p => names.includes(baseName(p))));
        };
        for (const r of pending) {
            if (r.kind === 'memo-delete') {
                if (keep.has(r.path)) { dropped.push(r); continue; }
                if ((r.stale && writing(r.path)) || laterVia.has(r.path)) continue;
                if (await maybeSameFile(r.path)) { dropped.push(r); continue; }
                if (r.stale) {
                    // readText は、無い時も読めない時も null。もう無い時だけ、そのまま済みにする
                    const now = await this.adapter.readText(r.path);
                    if (now == null ? await this.adapter.fileExists(r.path) : await memoTextMark(now) !== r.stale) {
                        console.warn(`長文メモの元のファイル ${r.path} は、ほかで書かれた中身か読めない中身のため、消さずに残します`);
                        dropped.push(r);
                        continue;
                    }
                }
                taken.push({ r, entries: [{ op: 'delete', path: r.path }] });
                continue;
            }
            if (!keep.has(r.to)) { dropped.push(r); continue; }
            if (later(r)) continue;
            // 字の在る所: 元、無ければ途中で移した先 (前のまとめ保存が届いていた時・イシュー#1212)
            let src = null;
            let content = null;
            for (const p of memoMovePaths(r).filter(p => p !== r.to || p === r.from)) {
                content = await this.adapter.readText(p);
                if (content != null) { src = p; break; }
            }
            if (content == null) { dropped.push(r); continue; }
            // 途中で切れて両方に在る写し。中身が同じ物と、作った直後で切れた0文字の物だけを消す
            const copies = [];
            for (const p of r.via || []) {
                if (keep.has(p) || sameFile(p, src) || sameFile(p, r.to)) continue;
                const text = await this.adapter.readText(p);
                if (text === content || text === '') copies.push({ op: 'delete', path: p });
            }
            if (src === r.to) { // 元の題へ戻した・前の移動は届いていなかった
                if (copies.length) taken.push({ r, entries: copies });
                else dropped.push(r);
                continue;
            }
            // 移す先が0文字なら、前の移動が「作った直後・中身を書く前」で切れた跡と見て移動を続ける (失う字が無い・イシュー#1176)。
            // 字があっても、印と同じなら上書きして移す。それ以外の字がある時・在るのに読めない時 (null) は、上書きも元の削除もしない
            const there = await this.adapter.fileExists(r.to) ? await this.adapter.readText(r.to) : '';
            // 書いた後・元を消す前に切れた跡 (中身が同じ)。もう移っているので、元を消すだけにする (イシュー#1212)
            if (there === content && content !== '' && !keep.has(src) && !sameFile(src, r.to)) {
                taken.push({ r, entries: [{ op: 'delete', path: src }, ...copies] });
                continue;
            }
            if (there !== '' && !(r.staleTo && await memoTextMark(there) === r.staleTo)) {
                // 今ちょうど書いている途中なら、移す先の字は自分の物。記録は捨てず、書き終わった側 (writeBookMemo) が「元を消す」に替えるのに任せる
                if (writing(r.to)) continue;
                console.warn(`長文メモの移動先 ${r.to} が既にあるため、${r.from} から移さずに残します`);
                dropped.push(r);
                continue;
            }
            const entries = [{ op: 'put', kind: 'text', path: r.to, data: content }];
            if (!keep.has(src) && !sameFile(src, r.to)) entries.push({ op: 'delete', path: src });
            taken.push({ r, entries: [...entries, ...copies] });
        }
        if (dropped.length) this.clearBookMemoOps(dropped);
        // 読んでいる間に題がまた変わった・読書ノートが書かれた記録は、もう在るとは限らない。その分は載せない (今の題のファイルに
        // 書いた字を、前に決めた「消す」で消さない)。変わった後の記録は次の保存で片付く (イシュー#1198)
        const left = new Set(readPendingMemoRecords().map(memoRecordKey));
        const live = taken.filter(t => left.has(memoRecordKey(t.r)));
        // 同じファイルを消す記録は、印の有無で2つになることがある。載せるのは1つ
        const deletes = new Set();
        const entries = live.flatMap(t => t.entries).filter(e => e.op !== 'delete' || (!deletes.has(e.path) && !!deletes.add(e.path)));
        // 載せた移動に印を付ける。届いた後に外れるまで残る (端末にも書くので、応答を待つ間に読み直しても分かる・イシュー#1212)
        const marked = new Map(live.filter(t => t.r.kind === 'memo-move').map(t => [memoRecordKey(t.r), { ...t.r, sent: true }]));
        if (marked.size) writePendingMemoRecords(readPendingMemoRecords().map(r => marked.get(memoRecordKey(r)) || r));
        return { entries, records: live.map(t => marked.get(memoRecordKey(t.r)) || t.r) };
    }

    // 保存が成功した分を外す (保存中に新しく積まれた分は残る)
    clearBookMemoOps(records) {
        const done = new Set(records.map(memoRecordKey));
        writePendingMemoRecords(readPendingMemoRecords().filter(r => !done.has(memoRecordKey(r))));
    }

    /**
     * 新しい長文メモの中身を組む。frontmatter (ADR-024) は常にコアが持つ。
     * @param {object} book
     * @param {string|null} [body] プラグインの雛形の本文 (pluginAPI.getBookMemoTemplateBody・イシュー#818)。
     *   空でない文字列なら `# 題名` の行の代わりに使う。無ければ今までどおりの雛形。
     */
    buildBookMemoTemplate(book, body) {
        const now = new Date().toISOString();
        const title = (book.title || '').replace(/"/g, '\\"');
        const authors = (book.authors || '').replace(/"/g, '\\"');
        const head = `---
asin: ${book.asin}
title: "${title}"
authors: "${authors}"
created: ${now}
updated: ${now}
---

`;
        if (typeof body === 'string' && body.trim()) {
            return head + (body.endsWith('\n') ? body : body + '\n');
        }
        return head + `# ${book.title || book.asin}

`;
    }

    // ===== frontmatter ヘルパ (ADR-024: アプリ内では隠し、ファイルには維持) =====

    /**
     * YAML frontmatter と本文を分離する。
     * 先頭が `---` 行のときだけ、最初の終端 `---` 行までを frontmatter とみなす
     * (本文中の `---` 水平線を誤検出しない)。先頭に無ければ frontmatter: null。
     * @param {string} text
     * @returns {{frontmatter: string|null, body: string}}
     *   frontmatter は区切り行を含む生テキスト (joinFrontmatter にそのまま渡す)
     */
    static splitFrontmatter(text) {
        const t = String(text ?? '');
        // 先頭一致 + 最小マッチ。終端は「行頭の --- + 改行 or 文字列末尾」
        const m = t.match(/^---\r?\n[\s\S]*?\r?\n---(\r?\n|$)/);
        if (!m) return { frontmatter: null, body: t };
        return { frontmatter: m[0], body: t.slice(m[0].length) };
    }

    /**
     * frontmatter と本文を結合する。frontmatter が null なら body をそのまま返す
     * (frontmatter を勝手に追加しない)。frontmatter 内の `updated:` 行のみ現在時刻に
     * 置換し (無ければ閉じ --- の直前に追加)、他の行は一切変更しない。
     * @param {string|null} frontmatter splitFrontmatter が返した生テキスト
     * @param {string} body
     * @returns {string}
     */
    static joinFrontmatter(frontmatter, body) {
        if (!frontmatter) return body;
        const now = new Date().toISOString();
        let fm = frontmatter;
        if (/^updated:.*$/m.test(fm)) {
            fm = fm.replace(/^updated:.*$/m, `updated: ${now}`);
        } else {
            // 閉じ --- 行の直前に updated 行を追加
            fm = fm.replace(/(\r?\n)---(\r?\n|$)/, `$1updated: ${now}$1---$2`);
        }
        return fm + body;
    }
}

function generateInternalId() {
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let id = '';
    for (let i = 0; i < 8; i++) {
        id += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    return id;
}

// 保存先の版の印のファイル (イシュー#612)。中身は { stamp: '<時刻>-<乱数>' }
BookshelfStorage.SYNC_STAMP_PATH = 'private/sync-stamp.json';
// syncGroups で流し直さない失敗の名前 (イシュー#812)。衝突は StorageAdapter.isRemoteConflict で別に見る
//   認証 (auth)・容量 (quota)・ハブの 409 partial (サーバが戻せなかった＝盲目的に再送しない)・書くのを止めている間 (SyncHoldError)・
//   ローカルのフォルダが無い/許可が無い (folder-missing/permission)
BookshelfStorage.NO_GROUP_RETRY_NAMES = ['HubAuthError', 'GitHubAuthError', 'HubQuotaError', 'HubBatchPartialError', 'SyncHoldError',
    'NotFoundError', 'InvalidStateError', 'NotAllowedError', 'SecurityError'];
window.BookshelfStorage = BookshelfStorage;
window.generateInternalId = generateInternalId;
