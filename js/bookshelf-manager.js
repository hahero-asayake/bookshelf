// BookshelfManager - 本棚の親子継承、逆引きマップ、メモ継承解決
//
// 設計:
// - 本棚→本（順引き）が正本: bookshelf.books 配列
// - 本→本棚（逆引き）は起動時にメモリで構築: Map<ASIN, Set<internalId>>
// - 短文メモ: all.notes[asin].memo のみ (2026-06-20: 本棚ごとの override は廃止)
// - 親に本追加 → 子・孫へは「ダイアログで選んだ本棚にも追加」
// - 親から本削除 → 子・孫から自動カスケード削除（サブセット制約）

class BookshelfManager {
    constructor(app) {
        this.app = app;
        this.reverseIndex = new Map();
    }

    // ===== userData 配下の本棚配列を参照しやすくする =====
    getBookshelves() {
        return (this.app.userData && this.app.userData.bookshelves) || [];
    }

    getById(internalId) {
        if (internalId == null) return undefined;
        const shelves = this.getBookshelves();
        // 第一に internalId、無ければ id (slug) でフォールバック
        // (旧データ/手動作成データで internalId 欠落しているケースに堅牢)
        return shelves.find(b => b.internalId === internalId)
            || shelves.find(b => b.id === internalId);
    }

    getBySlug(slug) {
        return this.getBookshelves().find(b => b.id === slug);
    }

    getAllInternalId() {
        return this.app.userData && this.app.userData._storage && this.app.userData._storage.allInternalId;
    }

    // ===== 親子関係 =====
    // 本棚の安定キー。internalId があればそれ、無ければ id(slug)。
    // 実データは internalId 欠落 (parent も slug 参照) なので両対応にする。
    _keyOf(bs) {
        return bs && (bs.internalId || bs.id);
    }

    getChildren(internalId) {
        return this.getBookshelves().filter(b => b.parent === internalId);
    }

    getDescendants(internalId) {
        const result = [];
        const seen = new Set();
        const stack = [...this.getChildren(internalId)];
        while (stack.length > 0) {
            const node = stack.shift();
            const key = this._keyOf(node);
            if (seen.has(key)) continue;        // 循環ガード
            seen.add(key);
            result.push(node);
            stack.push(...this.getChildren(key)); // internalId 欠落でも key で辿る
        }
        return result;
    }

    getAncestors(internalId) {
        const result = [];
        let current = this.getById(internalId);
        while (current && current.parent) {
            const parent = this.getById(current.parent);
            if (!parent || result.includes(parent)) break;
            result.push(parent);
            current = parent;
        }
        return result;
    }

    // 別階層に同名本棚を作れる (ADR-008「子⊆親」) ため、名前だけでは区別できない。
    // 「親 / 子」のパス表記を返す (root→自身の順、区切りは sep)。ALL 等の特殊本棚は parent を持たないため自身の name のみ。
    getPathLabel(internalId, sep = ' / ') {
        const shelf = this.getById(internalId);
        if (!shelf) return '';
        // ALL (isSpecial) はルート直下の暗黙の親であり、パス表記には出さない (ドロワー等の既存表示と同じ扱い)。
        const ancestors = this.getAncestors(internalId).filter(b => !b.isSpecial); // 近い順 (親→祖父母→…)
        const chain = ancestors.slice().reverse().concat(shelf); // root→…→自身
        return chain.map(b => b.name).join(sep);
    }

    // イシュー#746: 本棚を単独で示す所 (通知・確認・選択肢・チップ等) を、親からのパスで出すかの切り替え
    // (案A・T1・題の分割を1組で戻す)。ハヘロが iPhone で使って承認するまで残す。
    // 全員を前の形 (名前だけ) に戻す時は SHELF_PATH_DEFAULT を false にする (1行)。
    // 端末ごと: localStorage 'bookshelf.flag.shelfPath' が '0' = 前の形・'1' = 新しい形・それ以外 = 既定。
    shelfPathOn() {
        const SHELF_PATH_DEFAULT = true;
        try {
            const v = window.localStorage.getItem('bookshelf.flag.shelfPath');
            if (v === '0') return false;
            if (v === '1') return true;
        } catch (_) { /* no-op: ストレージ不可時は既定 */ }
        return SHELF_PATH_DEFAULT;
    }

    // イシュー#746: 根→自身の名前の配列 (ALL=isSpecial は出さない・循環は止める)。
    // 引数は internalId・slug・本棚の物のどれでもよい。名前に ' / ' が入っていても段は分けない (配列で持つ)。
    getShelfPath(keyOrShelf) {
        const key = (keyOrShelf && typeof keyOrShelf === 'object') ? this._keyOf(keyOrShelf) : keyOrShelf;
        const shelf = this.getById(key) || ((keyOrShelf && typeof keyOrShelf === 'object') ? keyOrShelf : null);
        if (!shelf) return [];
        if (shelf.isSpecial) return [shelf.name || ''];
        const ancestors = this.getAncestors(this._keyOf(shelf)).filter(b => !b.isSpecial && b !== shelf);
        return ancestors.slice().reverse().concat(shelf).map(b => b.name || '');
    }

    // イシュー#746: 本棚を単独で示す表示の文字は、この関数だけで作る (呼び元で join しない)。
    // 切り替えが off なら名前だけ (前の形)。on なら根からのパス (1階層は名前だけ)。
    // max (字数) を超える時は T1 と同じ省き方 = 根の側の段から「… / 」に替える。本棚自身の名前は必ず残す
    // (自身だけで max を超えても自身は全部出す)。記事エディタの4か所は getPathLabel を直に使う (#133・切り替えの対象外)。
    getShelfLabel(keyOrShelf, { max } = {}) {
        const key = (keyOrShelf && typeof keyOrShelf === 'object') ? this._keyOf(keyOrShelf) : keyOrShelf;
        const shelf = this.getById(key) || ((keyOrShelf && typeof keyOrShelf === 'object') ? keyOrShelf : null);
        if (!shelf) return '';
        if (!this.shelfPathOn() || shelf.isSpecial) return shelf.name || '';
        const segs = this.getShelfPath(shelf);
        const SEP = ' / ';
        let text = segs.join(SEP);
        if (!max || text.length <= max) return text;
        for (let k = 1; k < segs.length; k++) {
            text = '…' + SEP + segs.slice(k).join(SEP);
            if (text.length <= max) return text;
        }
        return text; // 「… / 自身」(1階層なら自身) = 自身は max を超えても全部出す
    }

    // イシュー#746: 「文」(通知・確認) の中の本棚。長いパスだけ根の側を省き、本文の1文を2行までに収める。
    getShelfTextLabel(keyOrShelf) {
        return this.getShelfLabel(keyOrShelf, { max: BookshelfManager.SHELF_LABEL_TEXT_MAX });
    }

    // 循環参照チェック: candidateParent が internalId の子孫でないこと
    canSetParent(internalId, candidateParentId) {
        if (internalId === candidateParentId) return false;
        if (!candidateParentId) return true;
        const descendants = this.getDescendants(internalId);
        return !descendants.some(d => this._keyOf(d) === candidateParentId);
    }

    // ===== 同じ親の下の名前の一意 (イシュー#745) =====
    // 一意なのは親を含めた階層パス。同じ親の下に、比べ方で同じになる名前の本棚を置かない。
    // 作る (create)・名前を変える (update の name)・移す (update の parent / previewReparent / reparent) の
    // 3つの口がすべてここを通る。既存データの同名は読み込みでは検査しない (そのまま読める・名前を変えない編集は通す)。

    // 比べ方: NFKC → 前後の空白を除く → 小文字化。比べる時だけ使い、保存する名前は変えない。
    static normalizeShelfName(name) {
        return String(name == null ? '' : name).normalize('NFKC').trim().toLowerCase();
    }

    // 親の参照を同じ鍵に畳む。null・''・'all'・ALL (特殊本棚) の internalId/slug は null (最上位)。
    // slug 参照と internalId 参照は getById で同じ本棚を引いて _keyOf に揃える。引けない参照はそのまま返す。
    _parentKeyOf(ref) {
        if (ref == null || ref === '' || ref === 'all') return null;
        if (ref === this.getAllInternalId()) return null;
        const p = this.getById(ref);
        if (!p) return ref;
        if (p.isSpecial) return null;
        return this._keyOf(p);
    }

    // parentRef の下の非特殊本棚から、name と比べ方で同じ名前の1件を返す (無ければ null)。excludeKey の本棚は数えない。
    findSiblingNameConflict(name, parentRef, excludeKey = null) {
        const target = BookshelfManager.normalizeShelfName(name);
        if (!target) return null;
        const parentKey = this._parentKeyOf(parentRef);
        const excluded = excludeKey != null ? this.getById(excludeKey) : null;
        return this.getBookshelves().find(b => b && !b.isSpecial && b !== excluded
            && this._parentKeyOf(b.parent) === parentKey
            && BookshelfManager.normalizeShelfName(b.name) === target) || null;
    }

    // 止めた時の文言。kind: 'name' = 作る・名前を変える / 'move' = 移す。親は階層パスで出す。
    nameConflictMessage(name, parentRef, kind = 'name') {
        const parentKey = this._parentKeyOf(parentRef);
        const where = parentKey == null ? '最上位に' : `「${this.getPathLabel(parentKey) || parentKey}」の下に`;
        if (kind === 'move') return `${where}「${name}」という本棚がすでにあり、移せません。先にどちらかの名前を変えてください。`;
        return `${where}「${name}」という本棚がすでにあります。別の名前にしてください。`;
    }

    _nameConflictError(conflict, parentRef, kind) {
        const err = new Error(this.nameConflictMessage(conflict.name, parentRef, kind));
        err.code = 'name-conflict';
        err.conflict = conflict;
        return err;
    }

    // 移す時の検査 (親が実際に変わる時だけ)。衝突する本棚か null。
    _moveConflict(bs, newParentRef) {
        if (this._parentKeyOf(newParentRef) === this._parentKeyOf(bs.parent)) return null;
        return this.findSiblingNameConflict(bs.name, newParentRef, this._keyOf(bs));
    }

    // ===== 逆引きマップ =====
    rebuildReverseIndex() {
        this.reverseIndex = new Map();
        for (const bs of this.getBookshelves()) {
            for (const asin of (bs.books || [])) {
                if (!this.reverseIndex.has(asin)) {
                    this.reverseIndex.set(asin, new Set());
                }
                this.reverseIndex.get(asin).add(bs.internalId);
            }
        }
    }

    addToReverseIndex(internalId, asin) {
        if (!this.reverseIndex.has(asin)) {
            this.reverseIndex.set(asin, new Set());
        }
        this.reverseIndex.get(asin).add(internalId);
    }

    removeFromReverseIndex(internalId, asin) {
        const set = this.reverseIndex.get(asin);
        if (set) {
            set.delete(internalId);
            if (set.size === 0) this.reverseIndex.delete(asin);
        }
    }

    getBookshelvesForBook(asin) {
        const ids = this.reverseIndex.get(asin);
        if (!ids) return [];
        return Array.from(ids).map(id => this.getById(id)).filter(Boolean);
    }

    // ===== 短文メモ解決 (2026-06-20: 本棚 override 廃止 → ALL 1段) =====
    // 短文メモは all.notes[asin].memo のみ。本棚ごとの override は撤去（拡張機能はプラグインへ）。
    // 引数 bookshelfInternalId は後方互換で受け取るが無視する。
    resolveMemo(asin) {
        return (this.app.userData.notes && this.app.userData.notes[asin] && this.app.userData.notes[asin].memo) || '';
    }

    // 評価は本棚スコープを持たない（all.notes が唯一の正本）
    resolveRating(asin) {
        return (this.app.userData.notes && this.app.userData.notes[asin] && this.app.userData.notes[asin].rating) || 0;
    }

    // ===== 本棚 CRUD =====
    create(meta) {
        if (!this.app.userData.bookshelves) this.app.userData.bookshelves = [];
        const internalId = generateInternalId();
        const slug = meta.slug || meta.id || `bookshelf_${Date.now()}`;
        if (this.getBySlug(slug)) {
            throw new Error(`同じ名前の本棚がすでにあります（${slug}）。別の名前にしてください。`);
        }
        const parentId = meta.parent || this.getAllInternalId();
        const allId = this.getAllInternalId();
        // 同じ親の下の同名は作らない (イシュー#745)
        const conflict = this.findSiblingNameConflict(meta.name || slug, parentId);
        if (conflict) throw this._nameConflictError(conflict, parentId, 'name');

        const newBookshelf = {
            id: slug,
            internalId,
            name: meta.name || slug,
            iconName: meta.iconName || 'library',
            description: meta.description || '',
            parent: parentId,
            appliedPlugins: meta.appliedPlugins || [],
            books: [],
            notes: {},
            createdAt: new Date().toISOString()
        };

        // 親が all 以外なら親の books を初期値としてコピー（子はサブセット、最大集合 = 親と同じ）
        if (parentId && parentId !== allId) {
            const parent = this.getById(parentId);
            if (parent && Array.isArray(parent.books)) {
                newBookshelf.books = [...parent.books];
                if (!this.app.userData.bookOrder) this.app.userData.bookOrder = {};
                const parentOrder = this.app.userData.bookOrder[parent.id];
                this.app.userData.bookOrder[slug] = Array.isArray(parentOrder)
                    ? [...parentOrder]
                    : [...newBookshelf.books];
                for (const asin of newBookshelf.books) {
                    this.addToReverseIndex(internalId, asin);
                }
            }
        }

        this.app.userData.bookshelves.push(newBookshelf);
        return newBookshelf;
    }

    update(internalId, meta) {
        const bs = this.getById(internalId);
        if (!bs) throw new Error('本棚が見つかりません。');
        // 同じ親の下の同名を、どの欄を書く前にも止める (イシュー#745)。名前を変えない編集 (アイコン・説明) は
        // 既存の同名でも通す。名前が比べ方で今と同じなら、変えていないと見る。
        if (!bs.isSpecial) {
            const nextParent = typeof meta.parent === 'string' ? meta.parent : bs.parent;
            const nameChanged = typeof meta.name === 'string'
                && BookshelfManager.normalizeShelfName(meta.name) !== BookshelfManager.normalizeShelfName(bs.name);
            const parentChanged = this._parentKeyOf(nextParent) !== this._parentKeyOf(bs.parent);
            if (nameChanged || parentChanged) {
                const nextName = typeof meta.name === 'string' ? meta.name : bs.name;
                const conflict = this.findSiblingNameConflict(nextName, nextParent, this._keyOf(bs));
                if (conflict) throw this._nameConflictError(conflict, nextParent, nameChanged ? 'name' : 'move');
            }
        }
        if (typeof meta.name === 'string') bs.name = meta.name;
        if (typeof meta.iconName === 'string') bs.iconName = meta.iconName;
        if (typeof meta.description === 'string') bs.description = meta.description;
        if (Array.isArray(meta.appliedPlugins)) bs.appliedPlugins = meta.appliedPlugins;
        if (typeof meta.parent === 'string') {
            if (bs.isSpecial) {
                // all 等の特殊本棚は親を持てない
            } else {
                if (!this.canSetParent(internalId, meta.parent)) {
                    throw new Error('本棚を自分の中の本棚の下へは移せません。');
                }
                bs.parent = meta.parent;
            }
        }
        bs.lastUpdated = new Date().toISOString();
        return bs;
    }

    // ===== 親変更 (reparent) — サブセット制約を維持 =====
    // 部分木 (bs + 子孫) が持つ本を、新しい親とその祖先へ補充して「子 ⊆ 親」を保つ。
    // 既存の一括追加 (_bulkAddToShelf) の「祖先へ自動追加」と同じ思想。

    // 部分木が持つ本の和集合 (子孫 ⊆ bs なので実質 bs.books だが堅牢に union)
    _subtreeBookSet(internalId) {
        const set = new Set();
        const targets = [this.getById(internalId), ...this.getDescendants(internalId)];
        for (const bs of targets) {
            for (const asin of (bs?.books || [])) set.add(asin);
        }
        return set;
    }

    // 新しい親チェーン (新親 + その祖先) の非特殊本棚
    _parentChainShelves(parentInternalId) {
        const parent = this.getById(parentInternalId);
        if (!parent) return [];
        return [parent, ...this.getAncestors(parentInternalId)].filter(p => p && !p.isSpecial);
    }

    // reparent 適用前のプレビュー (mutate しない)。確認ダイアログ用。
    // { valid, reason, addedToNewParent, targetShelves:[{name, key, addCount}] }
    previewReparent(internalId, newParentId) {
        const bs = this.getById(internalId);
        if (!bs) return { valid: false, reason: '本棚が見つかりません。' };
        if (bs.isSpecial) return { valid: false, reason: '「すべての本」は移せません。' };
        const targetParent = newParentId || this.getAllInternalId();
        if (!this.canSetParent(internalId, targetParent)) {
            return { valid: false, reason: '本棚を自分の中の本棚へは移せません。' };
        }
        const conflict = this._moveConflict(bs, targetParent);
        if (conflict) {
            return { valid: false, code: 'name-conflict', reason: this.nameConflictMessage(conflict.name, targetParent, 'move') };
        }
        const subtree = this._subtreeBookSet(internalId);
        const chain = this._parentChainShelves(targetParent);
        const targetShelves = [];
        let addedToNewParent = 0;
        for (const shelf of chain) {
            const have = new Set(shelf.books || []);
            let addCount = 0;
            for (const asin of subtree) if (!have.has(asin)) addCount++;
            if (addCount > 0) targetShelves.push({ name: shelf.name, key: this._keyOf(shelf), addCount }); // key はイシュー#746 (確認の文をパスで出す)
            if (this._keyOf(shelf) === targetParent) addedToNewParent = addCount;
        }
        return { valid: true, addedToNewParent, targetShelves };
    }

    // reparent 適用。親を差し替え、部分木の本を新親チェーンへ補充。
    reparent(internalId, newParentId) {
        const bs = this.getById(internalId);
        if (!bs) throw new Error('本棚が見つかりません。');
        if (bs.isSpecial) throw new Error('「すべての本」は移せません。');
        const targetParent = newParentId || this.getAllInternalId();
        if (!this.canSetParent(internalId, targetParent)) {
            throw new Error('本棚を自分の中の本棚へは移せません。');
        }
        const conflict = this._moveConflict(bs, targetParent);
        if (conflict) throw this._nameConflictError(conflict, targetParent, 'move');
        bs.parent = targetParent;
        bs.lastUpdated = new Date().toISOString();

        const subtree = this._subtreeBookSet(internalId);
        const chain = this._parentChainShelves(targetParent);
        for (const shelf of chain) {
            for (const asin of subtree) {
                if (!(shelf.books || []).includes(asin)) {
                    this.addBookToBookshelf(this._keyOf(shelf), asin);
                }
            }
        }
        return bs;
    }

    // ===== 並びと移動 (イシュー#1114) =====
    // 並べる時の親の鍵。親が無い・「すべての本」・もう無い本棚を指す時は、どれも null (一番上)
    placeKeyOf(bs) {
        const k = this._parentKeyOf(bs && bs.parent);
        return k != null && this.getById(k) ? k : null;
    }

    // 同じ親の中の並び (自分も入る・bookshelves の順)。「すべての本」は入れない
    siblingsOf(key) {
        const bs = this.getById(key);
        if (!bs || bs.isSpecial) return [];
        const p = this.placeKeyOf(bs);
        return this.getBookshelves().filter(b => !b.isSpecial && this.placeKeyOf(b) === p);
    }

    // 動かす前に取る控え。restore() は、この移動で変わった所だけを戻す (後から足した本や、ほかの本棚の変更は消さない)
    snapshotMove(key, newParent) {
        const bs = this.getById(key), oldParent = bs.parent, sib = this.siblingsOf(key);
        const next = sib[sib.indexOf(bs) + 1], nextKey = next ? this._keyOf(next) : null;
        const chain = newParent === undefined ? [] : this._parentChainShelves(newParent || this.getAllInternalId());
        const had = new Map(chain.map(s => [s, new Set(s.books || [])]));
        const added = () => chain.map(s => [s, (s.books || []).filter(a => !had.get(s).has(a))]);
        let moved = null;
        return {
            changed: () => { moved = added(); const now = this.siblingsOf(key); return bs.parent !== oldParent || now.some((b, i) => b !== sib[i]); },
            restore: () => {
                if (!this.getBookshelves().includes(bs)) return false; // もう削除した
                bs.parent = oldParent; bs.lastUpdated = new Date().toISOString();
                for (const [s, asins] of moved || []) for (const a of asins) {
                    s.books = (s.books || []).filter(x => x !== a);
                    const o = this.app.userData.bookOrder && this.app.userData.bookOrder[s.id];
                    if (Array.isArray(o)) this.app.userData.bookOrder[s.id] = o.filter(x => x !== a);
                    this.removeFromReverseIndex(s.internalId, a);
                }
                this.reorderSibling(key, nextKey);
                return true;
            },
        };
    }

    // 作っている途中の本棚の親を替える。本は、新しい親の本で始め直す (create で親を選んだ時と同じ中身)
    restartUnder(key, parentRef) {
        const bs = this.getById(key);
        for (const a of (bs.books || [])) this.removeFromReverseIndex(bs.internalId, a);
        const parent = this._parentKeyOf(parentRef) == null ? null : this.getById(parentRef);
        bs.parent = parent ? this._keyOf(parent) : this.getAllInternalId();
        bs.books = parent ? [...(parent.books || [])] : [];
        if (!this.app.userData.bookOrder) this.app.userData.bookOrder = {};
        const order = parent && this.app.userData.bookOrder[parent.id];
        this.app.userData.bookOrder[bs.id] = Array.isArray(order) ? [...order] : [...bs.books];
        for (const a of bs.books) this.addToReverseIndex(bs.internalId, a);
        return bs;
    }

    // ===== 同階層の並び替え =====
    // userData.bookshelves 配列の順序が表示順 (byParent が配列順を保持)。
    // internalId を beforeInternalId の直前へ移動 (beforeInternalId が null なら末尾)。
    reorderSibling(internalId, beforeInternalId = null) {
        const arr = this.getBookshelves();
        const fromIdx = arr.findIndex(b => this._keyOf(b) === internalId);
        if (fromIdx < 0) return false;
        const moving = arr.splice(fromIdx, 1)[0];
        let toIdx;
        if (beforeInternalId == null) {
            toIdx = arr.length;
        } else {
            toIdx = arr.findIndex(b => this._keyOf(b) === beforeInternalId);
            if (toIdx < 0) toIdx = arr.length;
        }
        arr.splice(toIdx, 0, moving);
        return true;
    }

    // slug リネーム: ファイル名変更（旧ファイル削除 + 新ファイル書込）。internalId は不変。
    async rename(internalId, newSlug) {
        const bs = this.getById(internalId);
        if (!bs) throw new Error('本棚が見つかりません。');
        if (bs.isSpecial) throw new Error('「すべての本」の名前は変えられません。');
        if (bs.id === newSlug) return bs;
        if (this.getBySlug(newSlug)) {
            throw new Error(`同じ名前の本棚がすでにあります（${newSlug}）。別の名前にしてください。`);
        }
        const oldSlug = bs.id;
        bs.id = newSlug;

        // 子の parent 参照が slug の場合は付け替え (internalId 参照は不変なので影響なし)
        for (const child of this.getBookshelves()) {
            if (child.parent === oldSlug) child.parent = newSlug;
        }

        // 表示順序の bookOrder キーも置き換え
        if (this.app.userData.bookOrder && this.app.userData.bookOrder[oldSlug]) {
            this.app.userData.bookOrder[newSlug] = this.app.userData.bookOrder[oldSlug];
            delete this.app.userData.bookOrder[oldSlug];
        }

        // 保存先の旧ファイルは次の保存で消す（書き込みも削除も syncToObsidianFolder 側・保存先を問わない。イシュー#587）
        if (this.app.storage) this.app.storage.queueBookshelfFileDelete(oldSlug);
        return bs;
    }

    // 削除: 子孫もカスケード削除（サブセット制約のため）
    async remove(internalId, { confirmCallback } = {}) {
        const bs = this.getById(internalId);
        if (!bs) return false;
        if (bs.isSpecial) throw new Error('「すべての本」は削除できません。');
        const descendants = this.getDescendants(internalId);
        const allTargets = [bs, ...descendants];

        if (confirmCallback) {
            const ok = await confirmCallback(allTargets);
            if (!ok) return false;
        }

        const slugsToDelete = allTargets.map(b => b.id);
        const idsToDelete = new Set(allTargets.map(b => b.internalId));
        this.app.userData.bookshelves = this.getBookshelves().filter(b => !idsToDelete.has(b.internalId));

        // bookOrder からも削除
        for (const slug of slugsToDelete) {
            if (this.app.userData.bookOrder && this.app.userData.bookOrder[slug]) {
                delete this.app.userData.bookOrder[slug];
            }
        }

        // 逆引きから削除
        for (const bookshelf of allTargets) {
            for (const asin of (bookshelf.books || [])) {
                this.removeFromReverseIndex(bookshelf.internalId, asin);
            }
        }

        // 保存先の slug.json は次の保存で消す（保存先を問わない。失敗しても次の保存で再試行。イシュー#587）
        if (this.app.storage) {
            for (const slug of slugsToDelete) this.app.storage.queueBookshelfFileDelete(slug);
        }
        return allTargets;
    }

    // ===== 本の追加・削除（継承伝播） =====
    // addBookToBookshelf(internalId, asin, { propagateTo })
    //   propagateTo: 追加で含める子孫 internalId の配列（明示的に選んだ本棚にのみ伝播）
    addBookToBookshelf(internalId, asin, { propagateTo = [] } = {}) {
        const targets = [internalId, ...propagateTo];
        const added = [];
        for (const id of targets) {
            const bs = this.getById(id);
            if (!bs) continue;
            if (!bs.books) bs.books = [];
            if (!bs.books.includes(asin)) {
                bs.books.push(asin);
                this.addToReverseIndex(id, asin);
                added.push(bs);

                // bookOrder にも反映
                if (!this.app.userData.bookOrder) this.app.userData.bookOrder = {};
                if (!Array.isArray(this.app.userData.bookOrder[bs.id])) {
                    this.app.userData.bookOrder[bs.id] = [];
                }
                if (!this.app.userData.bookOrder[bs.id].includes(asin)) {
                    this.app.userData.bookOrder[bs.id].unshift(asin);
                }
            }
        }
        return added;
    }

    // removeBookFromBookshelf(internalId, asin)
    // 親から削除すると子孫からも自動カスケード（子はサブセット制約のため）
    removeBookFromBookshelf(internalId, asin) {
        const root = this.getById(internalId);
        if (!root) return [];
        const removed = [];
        const targets = [root, ...this.getDescendants(internalId)];
        for (const bs of targets) {
            if (!bs.books) continue;
            if (bs.books.includes(asin)) {
                bs.books = bs.books.filter(a => a !== asin);
                this.removeFromReverseIndex(bs.internalId, asin);
                if (this.app.userData.bookOrder && Array.isArray(this.app.userData.bookOrder[bs.id])) {
                    this.app.userData.bookOrder[bs.id] = this.app.userData.bookOrder[bs.id].filter(a => a !== asin);
                }
                removed.push(bs);
            }
        }
        return removed;
    }

    // ===== 短文メモ・評価の編集 =====
    // setMemo(asin, memo) — ALL.notes に保存 (2026-06-20: 本棚 override 廃止、scope 引数を撤去)
    setMemo(asin, memo, opt = {}) {
        if (!this.app.userData.notes) this.app.userData.notes = {};
        if (!this.app.userData.notes[asin]) this.app.userData.notes[asin] = {};
        const prev = { ...this.app.userData.notes[asin] };
        this.app.userData.notes[asin].memo = memo;
        // 短文メモを書いた時刻 (イシュー#853・付ける所は NoteFields.stamp の1か所)
        if (window.NoteFields) window.NoteFields.stamp(asin, prev, this.app.userData.notes[asin], opt);
        // 保存する物が1つも残らない時だけエントリ自体削除 (保存の整形と同じ決まり＝readDate・知らない欄が在れば残す・イシュー#866)
        const n = this.app.userData.notes[asin];
        const empty = window.NoteFields
            ? !window.NoteFields.toStored(n)
            : (!n.memo && !n.rating && !n.hasDetailMemo && !n.hideMemo && !n.hideDetailMemo);
        if (empty) {
            delete this.app.userData.notes[asin];
        }
    }

    setRating(asin, rating) {
        if (!this.app.userData.notes) this.app.userData.notes = {};
        if (!this.app.userData.notes[asin]) this.app.userData.notes[asin] = {};
        this.app.userData.notes[asin].rating = rating;
    }
}

// イシュー#746: 通知・確認の文の中で本棚のパスを省かずに出す字数の上限 (getShelfTextLabel)。
// 出どころ: スマホ 390 幅の toast は max-width min(92vw,460px)=359px・左右の余白 0.95rem・アイコンと間で約 25px・
// 字の大きさ 0.88rem (css/bookshelf.css #toast-container/.toast) → 本文の幅は約 290px ≒ 全角 20 字/行。
// パスの区切り ' / ' は半角なので、24 字のパスに「」と「に追加しました」等を足しても本文の1文は2行までに収まる。
BookshelfManager.SHELF_LABEL_TEXT_MAX = 24;

window.BookshelfManager = BookshelfManager;
