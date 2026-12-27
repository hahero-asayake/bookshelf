// PublishArticleStore - 公開v2「記事」モデルの CRUD (S1, ADR-058 / 09_公開システム設計 §11)
//
// 保存先: 同期先の private/publish/articles.json (private 配下 = 公開には出ない)
//   { articles: [ Article ] }
//
// Article = {
//   id,                      // 不変 ID
//   slug,                    // OGP/内部表示用 (一意・kebab、タイトル由来)。URL には出さない (S6・ADR-076)
//   publicId,                // 公開 URL のパス断片 (base62 10文字)。初回公開時に1回だけ発番し以後不変。
//                             //   未公開のうちは null (ensurePublicId() が発番する, S6・ADR-076・09 §11.7)
//   title,                   // 記事タイトル (公開ページの h1 はこれだけになる・§11.5)
//   tags: [ '表示表記', ... ], // 自由タグ。配列は入力表記のまま保持 (表示は初出表記)。
//                             //   同一視は normalizeTagKey() で都度判定する (§11.6)。
//   blocks: [ Block ],        // ブロック列。種類は3つだけ (§11.2)
//   theme: { layout, color }, // レイアウト(book-a-shelf-a|book-c-shelf-c|book-c-shelf-d, イシュー#251) と
//                             //   配色(10色) の直交2軸 (§11.3)。旧値(wall|count|card)は normalizeTheme() で読み替える
//   sourceShelfId,            // 由来本棚 (internalId・任意)。「本の引き出し」(S3) がこの本棚の全本を出す入口
//   published,                // 公開状態 (true=サイトに出す)
//   createdAt, updatedAt, lastBuiltAt,
//   ogHash,                  // 任意。前回公開した OGP 画像の入力ハッシュ (同じなら GitHub 公開で og.png の再アップロードを省く・ADR-098)
// }
//
// Block (3種のみ・§11.2。本の間に文章を挟みたい場合は本棚ブロックを分割 or 本ブロックを並べる。
//        グリッド内部への差し込みは非対応):
//   文章  { id, type:'text',  markdown }
//   本    { id, type:'book',  asin, show:{ shortMemo, rating, longMemo } }
//         … 単一配置なのでブロック自身が表示設定を持つ (配置レコードを別途持たない)
//   本棚  { id, type:'shelf', shelfId, items:[ Placement ] }
//         … 複数冊グリッド。items は記事保存時点のスナップショット (蔵書更新を自動反映しない・§11.1)
//
// Placement (本棚ブロック内の配置単位レコード・多重集合対応・追補1):
//   { id, blockId, asin, order, show:{ shortMemo, rating } }
//   … 長文メモは選べない (イシュー#238)。旧データの longMemo は _normalizeItemShow で読み捨てる (ADR-006)。
//   同じ asin が同一記事内 (同一ブロック内・別ブロック間とも) に何度でも出現できる。
//   表示設定の持ち主は「本」ではなく「配置」。
//
// ※ 旧 PublishPage (private/publish/pages.json, publish-page-store.js) とは別モデル・別ファイル。
//    bookshelf.js の公開ページ管理 UI は公開v2 S3 でこのストアへ配線し直した (旧ファイル自体はまだ
//    残置・撤去は別イシュー)。旧データからの移行は migrateFromPages() / migrateFromLegacyIfNeeded() で行う
//    (非破壊: pages.json 自体は書き換えない)。
//
// ※ ストアは storage ({ readJSON(path), writeJSON(path,data) }) に依存。

const PUBLISH_ARTICLES_PATH = 'private/publish/articles.json';
const PUBLISH_PAGES_LEGACY_PATH = 'private/publish/pages.json';
// サイト設定 (本棚トップ/<username>/ の配色・ADR-144・イシュー#408 案A): 記事とは別ファイル
// (記事ごとのtheme=articles.json、サイト単位の設定=site.json、で責務を分ける)。
const PUBLISH_SITE_PATH = 'private/publish/site.json';
const PUBLISH_AVATAR_PATH = 'private/publish/avatar.json';   // プロフィールのアイコン (イシュー#814)
const PUBLISH_PUBLISHED_PATH = 'private/publish/published.json';   // 公開した版の控え (イシュー#896)
const PUBLISH_PAGE_PATH = 'private/publish/page.json';   // 自分のページに最後に出した中身の指紋 (イシュー#900)
// イシュー#251: #249で確定した3テンプレ(本A×棚A・本C×棚C・本C×棚D)に総入れ替え。旧 wall/count/card は
// 廃止するが、未公開アプリのため移行コードは書かない(ADR-006)。旧データに旧値が残っていても
// normalizeTheme() が読み込み時に見た目の近い新値へ読み替える(下記 _LEGACY_LAYOUT_MAP)。
const ARTICLE_LAYOUTS = ['book-a-shelf-a', 'book-c-shelf-c', 'book-c-shelf-d'];
// イシュー#257: 9/28 ハヘロ決裁の確定12案(金/水色/ライム/ローズ × ダーク/白地/補色地)に総入れ替え。
// 旧10色(red〜white)は廃止するが、未公開アプリのため移行コードは書かない(ADR-006)。
// 系統×モード順に定義(色見本の並び順もこの順)。
const ARTICLE_COLORS = [
    'reads-white',   // イシュー#1022: Reads と同じ顔 (新しい記事の既定・先頭に置く)
    'gold-dark', 'gold-white', 'gold-comp',
    'aqua-dark', 'aqua-white', 'aqua-comp',
    'lime-dark', 'lime-white', 'lime-comp',
    'rose-dark', 'rose-white', 'rose-comp'
];
// 既定配色は仮に aqua-white(水色・白地)。ここ1か所を変えるだけで既定を差し替えられるようにする
// (②承認2026-09-29: ハヘロ確認待ちの仮既定。変更時はpush前tpでこの1行だけ差し替える想定)。
// イシュー#1022 (ハヘロ決裁2026-12-28「２ウ」): 新しい記事の既定は Reads と同じ顔 (reads-white)。
// 今ある記事の色は変えない＝配色の無い記事・知らない値・旧 'white' は前からの既定 ARTICLE_FALLBACK_COLOR (aqua-white) に読む。
const ARTICLE_DEFAULT_COLOR = 'reads-white';
const ARTICLE_FALLBACK_COLOR = 'aqua-white';
const ARTICLE_DEFAULT_THEME = { layout: 'book-a-shelf-a', color: ARTICLE_DEFAULT_COLOR };
// 旧レイアウト値→新値の読み替え(見た目の近さで対応・②承認2026-09-29 C-1案):
//   card(3列カードグリッド)  → book-a-shelf-a(表紙カード)
//   count(番号つき縦リスト)  → book-c-shelf-d(棚D=番号つき)
//   wall(書影のみタイル)     → book-c-shelf-c(消去法。wallに対応する新テンプレは無い)
const ARTICLE_LEGACY_LAYOUT_MAP = { card: 'book-a-shelf-a', count: 'book-c-shelf-d', wall: 'book-c-shelf-c' };
// 旧10色→新12色の読み替え(色相の近さで対応・②承認2026-09-29、イシュー#257):
//   red/pink   → rose-white(赤紫系はD系統ローズ/蘇芳が近い)
//   orange/yellow/brown → gold-white(暖色はA系統金/黄土が近い)
//   purple     → gold-comp(紫寄りの地を持つのはA系統補色版=藤色のみ・便宜的近似)
//   green      → lime-white(緑系はC系統ライム/苔色)
//   blue       → aqua-white(青系はB系統水色/藍)
//   black      → aqua-dark(旧blackは別軸のダークモード役だった。中立寄りのB系統ダークを代表に充てる・便宜的近似)
//   white      → ARTICLE_FALLBACK_COLOR(旧既定を維持する意図の読み替え・#1022 で新しい記事の既定と分けた)
const ARTICLE_LEGACY_COLOR_MAP = {
    red: 'rose-white', pink: 'rose-white',
    orange: 'gold-white', yellow: 'gold-white', brown: 'gold-white',
    purple: 'gold-comp',
    green: 'lime-white',
    blue: 'aqua-white',
    black: 'aqua-dark',
    white: ARTICLE_FALLBACK_COLOR
};

class PublishArticleStore {
    // エディタが編集する項目 (イシュー#778・applyEdit が3方向で当てる範囲)
    static get EDIT_FIELDS() { return ['title', 'tags', 'blocks', 'theme', 'sourceShelfId', 'adTag']; }

    constructor(storage) {
        this.storage = storage;
        this._articles = null; // 未ロード (読込成功まで null。読込失敗時も null のまま = 空リストと区別する)
        this.lastLoadError = null;   // 直近の load() 失敗 (成功時は null)
        this.lastPersistError = null; // 直近の _persist() 失敗 (成功時は null)
        this._dirty = false; // true = メモリ上の変更が同期先へ未反映 (persist 失敗時に立つ)
        // 送信の列 (イシュー#776 A2)。_deliveredSnap＝保存先に届いていると分かっている中身 (読んだ・送って成功した時の写し)。
        // _sendLoop＝送っている途中の1本。その間に来た依頼は _sendAgain を立てて、終わったら最新を1回だけ送る
        this._deliveredSnap = null;
        this._sendLoop = null;
        this._sendAgain = false;
        // true＝保存先とぶつかって止めた＝次の送信の前に保存先を読んで合わせる (イシュー#778)
        this._mergeBeforeSend = false;
        // 前の形 (合わせが off) で保存先とぶつかって止めた時のエラー。立っている間は送らない＝相手の変更を黙って上書きしない。
        // 下ろすのは、上書きを選んだ送り直し (retryPersist({overwrite:true}))・送信の成功・読み直しで手元を置き換えた時
        this._overwriteHold = null;
        // まだ読めていない間の読み (イシュー#939)。済んだら null
        this._firstLoad = null;
    }

    static slugify(s) {
        const base = String(s || '')
            .trim().toLowerCase()
            .replace(/[^\w぀-ヿ一-龯-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 60);
        return base || 'article';
    }

    static _newId(prefix) {
        if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
        return (prefix || 'a') + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    }

    // 公開 URL のパスセグメント用 ID (base62 10文字、S6・ADR-076・09 §11.7)。
    // crypto.getRandomValues ベース。剰余バイアスを避けるため 256 を 62 で割り切れる範囲 (248) に棄却する。
    static _newPublicId() {
        const chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
        const n = chars.length;
        const maxUnbiased = 256 - (256 % n);
        const buf = new Uint8Array(1);
        let s = '';
        while (s.length < 10) {
            crypto.getRandomValues(buf);
            if (buf[0] < maxUnbiased) s += chars[buf[0] % n];
        }
        return s;
    }

    // タグの同一視キー: 小文字化 + NFKC 正規化 (全角英数→半角・半角カナ→全角 等の統一で表記ゆれを吸収, §11.6)
    static normalizeTagKey(tag) {
        const s = String(tag == null ? '' : tag).trim();
        const nfkc = typeof s.normalize === 'function' ? s.normalize('NFKC') : s;
        return nfkc.toLowerCase();
    }

    static normalizeTheme(theme) {
        const t = theme || {};
        // 旧値(wall/count/card)が来たら新3値へ読み替える(イシュー#251・ARTICLE_LEGACY_LAYOUT_MAP参照)。
        // 保存データ自体は書き換えない(次回保存時に新値で自然に上書きされる、移行コードはADR-006で書かない)。
        const mappedLayout = ARTICLE_LEGACY_LAYOUT_MAP[t.layout] || t.layout;
        const layout = ARTICLE_LAYOUTS.includes(mappedLayout) ? mappedLayout : ARTICLE_DEFAULT_THEME.layout;
        // 旧10色(red〜white)が来たら新12色へ読み替える(イシュー#257・ARTICLE_LEGACY_COLOR_MAP参照)。
        // 保存データ自体は書き換えない(次回保存時に新値で自然に上書きされる、移行コードはADR-006で書かない)。
        const mappedColor = ARTICLE_LEGACY_COLOR_MAP[t.color] || t.color;
        const color = ARTICLE_COLORS.includes(mappedColor) ? mappedColor : ARTICLE_FALLBACK_COLOR;
        return { layout, color };
    }

    static _normalizeShow(show) {
        const s = show || {};
        return { shortMemo: !!s.shortMemo, longMemo: !!s.longMemo, rating: !!s.rating };
    }

    // 本棚ブロックの配置 (Placement) は長文メモを選べない (イシュー#238・count/card レイアウトで
    // .bk-memo と .bk-detail が同じ grid-area:memo に重なる問題の解消)。旧データに longMemo が
    // 残っていても読み込み時に落とすだけで移行コードは書かない (ADR-006 の方針を踏襲)。
    static _normalizeItemShow(show) {
        const s = show || {};
        return { shortMemo: !!s.shortMemo, rating: !!s.rating };
    }

    // 記事ごとの広告タグの選択 (イシュー#230): 'own'=自分のタグ / 'none'=付けない / null=未選択 (設定から既定を導く)。
    // 運営のタグは記事単位では選ばない (Free×ハブは常に運営・Plus が運営を選ぶ経路は 07)。
    static normalizeAdTag(v) {
        return (v === 'own' || v === 'none') ? v : null;
    }

    // ブロック列を検証・正規化する (未知 type は落とす・id や配置単位レコードの id/blockId/order を補完)
    static normalizeBlocks(blocks) {
        const list = Array.isArray(blocks) ? blocks : [];
        return list.map(b => PublishArticleStore._normalizeBlock(b)).filter(Boolean);
    }

    static _normalizeBlock(b) {
        if (!b || typeof b !== 'object') return null;
        const id = b.id || PublishArticleStore._newId('blk');
        if (b.type === 'text') {
            return { id, type: 'text', markdown: String(b.markdown || '') };
        }
        if (b.type === 'book') {
            if (!b.asin) return null;
            return { id, type: 'book', asin: b.asin, show: PublishArticleStore._normalizeShow(b.show) };
        }
        if (b.type === 'shelf') {
            const items = Array.isArray(b.items) ? b.items : [];
            return {
                id, type: 'shelf',
                shelfId: b.shelfId || null,
                items: items.filter(it => it && it.asin).map((it, i) => ({
                    id: it.id || PublishArticleStore._newId('pl'),
                    blockId: id,
                    asin: it.asin,
                    order: Number.isFinite(it.order) ? it.order : i,
                    show: PublishArticleStore._normalizeItemShow(it.show),
                    // 追加順の並べ替え (added) が読む。以前はここで落ちて保存のたびに消えていた (イシュー#230)
                    ...(Number.isFinite(it.addedAt) ? { addedAt: it.addedAt } : {})
                }))
            };
        }
        return null; // 未知の種別は捨てる (文章/本/本棚の3種のみ・§11.2)
    }

    // storage.readJSON の規約 (StorageAdapter): 「ファイルが無い」は null を返し、通信/認証/権限等の
    // 実失敗は例外を投げる。ここではその区別をそのまま保つ ("まだ articles.json が無い" = null → [] /
    // "読めなかった" = 例外 → 握り潰さず rethrow、this._articles は前の状態のまま更新しない)。
    //
    // イシュー#939: まだ読めていない (this._articles が null の) 間の読みは1本にする＝2本目以降の呼び出しは同じ Promise を
    // 受け取る (成功でも失敗でも済んだら控えを捨てる＝失敗の後は次の呼び出しで読み直す)。再読込の直後に一覧を開いた時の読みと
    // 起動の後半 (_runStartupTail → migrateFromLegacyIfNeeded → _ensure) の読みが並び、保存先の応答が数 ms 遅いと、後から
    // 返った読み (届く前の空の中身) が、その間に端末の下書きから作り直して送った記事を手元から消し、空の一覧が送られて
    // 保存先からも消えていた。既に読めている時の道 (下の _loadOnce の guard) は変えない
    load() {
        if (this._articles) return this._loadOnce();
        if (this._firstLoad) return this._firstLoad;
        const p = this._loadOnce().finally(() => { if (this._firstLoad === p) this._firstLoad = null; });
        this._firstLoad = p;
        return p;
    }

    async _loadOnce() {
        // 読み直しが手元を置き換えるのは、送信が空の時だけ (イシュー#776 A4)
        const guard = PublishArticleStore._saveQueueOn() && !!this._articles;
        const wasUnloaded = !this._articles;
        if (guard) {
            // 送っている途中なら終わるのを待ってから読む
            while (this._sendLoop) { try { await this._sendLoop; } catch (_) { break; } }
            // 未送信の変更がある間は読まない (手元の方が新しい)。読むと照合の控えが保存先の最新へ進み、他の端末が
            // 書いていた時に、その上へ手元の一覧を黙って上書きできてしまう。控えを進めなければ次の送信が 409/412 で気づく
            if (this._dirty) return this._articles;
        }
        let data;
        try {
            data = await this.storage.readJSON(PUBLISH_ARTICLES_PATH);
        } catch (e) {
            this.lastLoadError = e;
            throw e;
        }
        this.lastLoadError = null;
        const next = (data && Array.isArray(data.articles)) ? data.articles : [];
        const readSnap = JSON.stringify({ articles: next });
        // イシュー#939 (保険): 呼んだ時は未読込だったのに、読んでいる間に別の読みが済んで手元が埋まった (上の1本にまとめる道を
        // 通らない並行)。この応答は手元を埋めた読みや、その後に送って届いた中身より古いことがある＝置き換えも合わせもしない
        // (古い中身は「他の端末で消した」に見え、合わせても記事が落ちる)。最新は次の読み直しで取る
        if (wasUnloaded && this._articles) return this._articles;
        // 読んでいる間に送信が始まった (その送信が手元を運ぶ)、または読んでいる間に手元が変わり、保存先は前に届いた中身のまま
        // ＝手元の方が新しい。読んだ中身で置き換えると、まだ送っていない変更が手元から消える。
        // 保存先が他の端末の変更で変わっていた時は、今までどおり読んだ中身で置き換える (その上へ黙って上書きしない)
        if (guard && (this._sendLoop || (this._dirty && readSnap === this._deliveredSnap))) return this._articles;
        // 読んでいる間に手元が変わり、保存先も他の端末の変更で変わっていた (イシュー#778 入口②)。置き換えると読んでいる間の
        // 入力が消える＝3方向で合わせる。送るのは呼び手が予約済みの送信 (ここでは送らない)
        if (guard && this._dirty && PublishArticleStore._mergeOn()) {
            this._applyMerge(next, readSnap, 'load');
            return this._articles;
        }
        this._articles = next;
        this._deliveredSnap = readSnap;
        this._overwriteHold = null;
        return this._articles;
    }

    // 切り替え bookshelf.flag.saveQueue (イシュー#776)。値を読む所は StorageAdapter.saveQueueOn の1か所。
    // StorageAdapter が無い環境 (この store だけを読み込んだ単体テスト) は前の形
    static _saveQueueOn() {
        const SA = globalThis.StorageAdapter;
        return !!(SA && typeof SA.saveQueueOn === 'function' && SA.saveQueueOn());
    }

    // 切り替え bookshelf.flag.artMerge (イシュー#778・案C)。値を読む所は StorageAdapter.artMergeOn の1か所。
    // 合わせの関数 (PublishArticleMerge) か StorageAdapter が無い環境 (store だけを読む単体) は前の形
    static _mergeOn() {
        const SA = globalThis.StorageAdapter;
        return !!(globalThis.PublishArticleMerge && SA && typeof SA.artMergeOn === 'function' && SA.artMergeOn());
    }

    // 保存先に届いていると分かっている中身の、その記事の写し (無ければ null)。端末の下書きの「どの中身の上に書いたか」に使う
    deliveredArticle(id) {
        if (!this._deliveredSnap) return null;
        try {
            const list = JSON.parse(this._deliveredSnap).articles || [];
            return list.find((a) => a && a.id === id) || null;
        } catch (_) { return null; }
    }

    // 保存先の中身 remote (記事の配列) と手元を、届いた中身を共通の元に3方向で合わせる (イシュー#778)。
    // 計算と反映の間に await を挟まない (挟むと、その間の入力の上に古い計算を置いてしまう)。
    // 合わせられない所が残った記事は、ぶつかった所だけこの端末の文の「別の版」を元の記事の直後に残す (案ア・ハヘロ決裁)。
    // 結果は lastMerge と onMerge (呼び手が設定する口・store は UI を知らない) で渡す:
    //   { via:'send'|'load', changedIds:[手元と中身が変わった記事の id], copies:[{from,to}], conflicts, notes }
    _applyMerge(remote, readSnap, via) {
        const M = globalThis.PublishArticleMerge;
        let base = null;
        try { base = this._deliveredSnap ? (JSON.parse(this._deliveredSnap).articles || []) : null; } catch (_) { base = null; }
        const r = M.merge(base, this._articles || [], remote);
        let articles = r.articles;
        let copies = [];
        if (r.conflicts.length) {
            const now = Date.now();
            const d = new Date(now);
            const stamp = `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;
            const k = M.keepLocalVersions(r, { newId: () => PublishArticleStore._newId('art'), now, stamp });
            articles = k.articles;
            copies = k.copies;
        }
        const changedIds = [...new Set([...r.changed, ...copies.map((c) => c.to)])].filter(Boolean);
        this._articles = articles;
        this._deliveredSnap = readSnap;
        this._dirty = JSON.stringify({ articles }) !== readSnap;
        const info = { via, changedIds, copies, conflicts: r.conflicts, notes: r.notes };
        this.lastMerge = info;
        if (typeof this.onMerge === 'function') {
            try { this.onMerge(info); } catch (e) { console.warn('[PublishArticleStore] onMerge failed', e); }
        }
        return info;
    }

    async _ensure() { if (!this._articles) await this.load(); }

    // ===== サイト設定 (本棚トップの配色・ADR-144・イシュー#408 案A) =====
    // 記事と同じ _artThemeItems('color')/ARTICLE_COLORS を流用するため、保存形式も記事のtheme.colorと
    // 同じ値域(ARTICLE_COLORS)にする。layoutは対象外(本棚トップは一覧ページで記事のレイアウト概念を持たない)。
    // 「公開すると反映」(即時反映ではない・案A)なので、ここでは保存のみ行い、反映は次回のexport()が
    // generator.build()へ渡すタイミングで起きる。
    async loadSiteTheme() {
        let data;
        try { data = await this.storage.readJSON(PUBLISH_SITE_PATH); }
        catch (e) { this.lastSiteThemeLoadError = e; throw e; }
        this.lastSiteThemeLoadError = null;
        const color = data && data.theme && data.theme.color;
        return PublishArticleStore.normalizeTheme({ color }).color;
    }

    async saveSiteTheme(color) {
        const normalized = PublishArticleStore.normalizeTheme({ color });
        await this.storage.writeJSON(PUBLISH_SITE_PATH, { theme: { color: normalized.color } });
        return normalized.color;
    }

    // ===== プロフィールのアイコン (イシュー#814): private/publish/avatar.json = { v, size:256, png(base64), updatedAt } =====
    // 「次に公開すると反映」(配色と同じ)。読むは「無い→null／読めない→例外」に分ける (storage.readJSON の規約どおり)。
    async loadAvatar() {
        const data = await this.storage.readJSON(PUBLISH_AVATAR_PATH);
        if (!data || typeof data !== 'object') return null;
        return data;
    }

    // 書く前に PublicProfile.normalizeAvatar を通す (Worker が 400 で落とす物は保存しない)。書き込みは storage の行列 (writeJSON) を通る。
    async saveAvatar({ v, png } = {}) {
        const a = (typeof PublicProfile !== 'undefined') ? PublicProfile.normalizeAvatar({ v, png }) : null;
        if (!a) throw new Error('アイコンの画像が 256×256・300KB 以下の PNG ではありません');
        const data = { v: a.v, size: 256, png: a.png, updatedAt: Date.now() };
        await this.storage.writeJSON(PUBLISH_AVATAR_PATH, data);
        return data;
    }

    // ===== 自分のページに最後に出した中身の指紋 (イシュー#900): private/publish/page.json = { v:1, key, at } =====
    // key は PublicProfile.pageKey の値 (自己紹介の平文は入らない)。公開の設定の「まだ出ていない変更」を端末に依らず決める。
    // 読むは avatar.json と同じ「無い→null／読めない→例外」。形の合わない物は null (＝時刻の判定に落ちる)。
    async loadPagePublished() {
        const data = await this.storage.readJSON(PUBLISH_PAGE_PATH);
        return PublishArticleStore.normalizePagePublished(data);
    }

    // 書くのは公開先へ出せた後だけ (呼び手の約束・js/exporter.js _recordPagePublished)。storage の行列 (writeJSON→serialWrite) を通る。
    async savePagePublished(rec) {
        const data = PublishArticleStore.normalizePagePublished(rec);
        if (!data) throw new Error('page.json の形が違います');
        await this.storage.writeJSON(PUBLISH_PAGE_PATH, data);
        return data;
    }

    static normalizePagePublished(raw) {
        if (!raw || typeof raw !== 'object' || raw.v !== 1 || typeof raw.key !== 'string' || !raw.key) return null;
        return { v: 1, key: raw.key, at: Number.isFinite(raw.at) ? raw.at : 0 };
    }

    // ===== 公開した版の控え (イシュー#896): private/publish/published.json = { v:1, items: { <記事id>: { publicId, title, builtAt, publishedAt, description?, tags?, ogHash? } } } =====
    // description・tags・ogHash は一覧のカード用の任意の欄 (イシュー#909 B・公開した時の値)。
    // 一覧 (自分のページの index.html) を、今回公開しない記事も「公開した時の題」で組むために持つ。
    // 読むは avatar.json と同じ「無い→null／読めない→例外」。形の合わない項目は捨てる。
    async loadPublished() {
        const data = await this.storage.readJSON(PUBLISH_PUBLISHED_PATH);
        if (!data || typeof data !== 'object') return null;
        return PublishArticleStore.normalizePublished(data);
    }

    // 書くのは公開先へ出せた後だけ (呼び手の約束)。書き込みは storage の行列 (writeJSON→serialWrite) を通る。
    async savePublished(published) {
        const data = PublishArticleStore.normalizePublished(published);
        await this.storage.writeJSON(PUBLISH_PUBLISHED_PATH, data);
        return data;
    }

    static normalizePublished(raw) {
        const items = {};
        const src = raw && typeof raw === 'object' && raw.items && typeof raw.items === 'object' ? raw.items : {};
        for (const [id, it] of Object.entries(src)) {
            if (!it || typeof it !== 'object' || typeof it.publicId !== 'string' || !it.publicId) continue;
            const out = {
                publicId: it.publicId,
                title: typeof it.title === 'string' ? it.title : '',
                builtAt: Number.isFinite(it.builtAt) ? it.builtAt : 0,
                publishedAt: Number.isFinite(it.publishedAt) ? it.publishedAt : 0
            };
            // 一覧のカード用の任意の欄 (イシュー#909 B)。無い項目は欄なしのまま (題だけのカード)。
            if (typeof it.description === 'string') out.description = it.description.slice(0, 1000);
            if (Array.isArray(it.tags)) out.tags = it.tags.filter(t => typeof t === 'string' && t).slice(0, 10);
            if (typeof it.ogHash === 'string' && it.ogHash) out.ogHash = it.ogHash;
            else if (it.ogHash === null) out.ogHash = null;
            items[id] = out;
        }
        // 自前 GitHub の push の道で前の一覧 index.html とアイコンを消した時刻 (イシュー#966・知らせを1回だけ出す印。保存先に持つ＝別の端末で2回出さない)
        const ghTop = raw && Number.isFinite(raw.ghTopRemovedAt) && raw.ghTopRemovedAt > 0 ? { ghTopRemovedAt: raw.ghTopRemovedAt } : {};
        return { v: 1, items, ...ghTop };
    }

    // 消す: storage の待ち行列 serialWrite を通して adapter の deleteFile を呼ぶ (イシュー#667・行列の外から直接消さない)。
    async deleteAvatar() {
        const st = this.storage;
        if (typeof st.deleteFile === 'function') return st.deleteFile(PUBLISH_AVATAR_PATH);
        const del = () => st.adapter.deleteFile(PUBLISH_AVATAR_PATH);
        return typeof st.serialWrite === 'function' ? st.serialWrite(del) : del();
    }

    articles() { return this._articles || []; }
    get(id) { return (this._articles || []).find(a => a.id === id) || null; }

    // 未読込 (=一度も load() に成功していない。読込失敗直後も含む) のまま書き込むと、
    // 実データが存在するのに空リストで上書きしてしまう恐れがあるため拒否する。
    async _persist() {
        if (!this._articles) {
            throw new Error('記事データが未読込のため保存できません (読込に失敗している可能性があります)');
        }
        if (!PublishArticleStore._saveQueueOn()) return this._persistOnce(false);
        // 送信は同時に1本 (イシュー#776 A2)。送っている間に来た依頼は「終わったら最新を1回送る」に畳む＝
        // 10秒待ちの送信の途中に ←・裏回し・「もう一度保存」が重なっても、同じ中身をもう1本送らない
        if (this._sendLoop) { this._sendAgain = true; return this._sendLoop; }
        const loop = (async () => {
            try {
                do { this._sendAgain = false; await this._persistOnce(true); } while (this._sendAgain);
            } finally { this._sendLoop = null; }
        })();
        this._sendLoop = loop;
        return loop;
    }

    // 1回分の送信。queueOn (新しい形) では、送る中身を今の写しで固定し、届いている中身と同じなら送らない
    async _persistOnce(queueOn) {
        // 保存先が他の端末の変更で変わっていた (409/412・*ConflictError) 時は、読む→合わせる→送り直す (イシュー#778 入口①⑤)。
        // 続けて割り込まれたら合わせは最大 MERGE_MAX 回。超えた・通信や認証の失敗は今までどおり止めて知らせる
        const MERGE_MAX = 3;
        const mergeOn = queueOn && PublishArticleStore._mergeOn();
        for (let merges = 0; ; merges++) {
            // ぶつかって止めた後の送り直し (「もう一度保存」等)。アダプタの照合の控えは、止めた時の取り直しで保存先の最新へ
            // 進んでいる＝そのまま送ると相手の変更を黙って上書きする。先に読んで合わせる
            if (mergeOn && this._mergeBeforeSend) await this._readAndMerge();
            const snap = queueOn ? JSON.stringify({ articles: this._articles }) : null;
            if (queueOn && snap === this._deliveredSnap) {
                this.lastPersistError = null;
                this._dirty = false;
                return;
            }
            // 前の形でぶつかって止めた後は送らない (アダプタの照合の控えは止めた時の取り直しで最新へ進んでいる＝送ると通ってしまう)
            if (!mergeOn && this._overwriteHold) {
                this.lastPersistError = this._overwriteHold;
                this._dirty = true;
                throw this._overwriteHold;
            }
            try {
                // 列で待つ間に手元が変わっても「送った中身＝届いたと控える中身」になるよう、写しを渡す
                await this.storage.writeJSON(PUBLISH_ARTICLES_PATH, queueOn ? JSON.parse(snap) : { articles: this._articles });
            } catch (e) {
                const SA = globalThis.StorageAdapter;
                if (mergeOn && SA.isRemoteConflict(e)) {
                    this._mergeBeforeSend = true;
                    if (merges < MERGE_MAX) { await this._readAndMerge(); continue; }
                }
                if (!mergeOn && SA && SA.isRemoteConflict(e)) this._overwriteHold = e;
                this.lastPersistError = e;
                this._dirty = true;
                throw e;
            }
            this.lastPersistError = null;
            this._overwriteHold = null;
            if (!queueOn) { this._dirty = false; return; }
            this._deliveredSnap = snap;
            // 送っている間に手元が変わっていたら、まだ未送信 (畳んだ依頼か、次の送信が送る)
            this._dirty = JSON.stringify({ articles: this._articles }) !== snap;
            return;
        }
    }

    // 保存先の最新を読んで手元と合わせる (イシュー#778 入口①⑤)。読むとアダプタの照合の控えも保存先の最新へ進む＝
    // 続く送り直しは、その間に誰も書かなければ通る。読みの失敗は読みの失敗 (通信・認証) として出す (合わせの待ちは残す)
    async _readAndMerge() {
        let data;
        try {
            data = await this.storage.readJSON(PUBLISH_ARTICLES_PATH);
        } catch (re) {
            this.lastPersistError = re;
            this._dirty = true;
            throw re;
        }
        const remote = (data && Array.isArray(data.articles)) ? data.articles : [];
        this._applyMerge(remote, JSON.stringify({ articles: remote }), 'send');
        this._mergeBeforeSend = false;
    }

    // 直近の persist が失敗し、メモリ上の変更が同期先へ未反映か
    hasUnsavedChanges() { return this._dirty; }

    // 前の形でぶつかって止めている＝送ると保存先の別の端末の変更を上書きする (呼び手は確認を出してから overwrite で送る)
    overwriteHeld() { return !!this._overwriteHold; }

    // 直近の失敗を、メモリ上の状態 (変更済み) のまま保存し直す。overwrite＝止めた印を下ろして送る (上書きを選んだ時だけ)
    async retryPersist({ overwrite = false } = {}) {
        if (overwrite) this._overwriteHold = null;
        return this._persist();
    }

    _uniqueSlug(base, exceptId) {
        const slug = PublishArticleStore.slugify(base);
        const taken = new Set((this._articles || []).filter(a => a.id !== exceptId).map(a => a.slug));
        if (!taken.has(slug)) return slug;
        let i = 2;
        while (taken.has(`${slug}-${i}`)) i++;
        return `${slug}-${i}`;
    }

    // 同一 uid (= this._articles 全体) 内で衝突しない publicId を生成する (再試行3回まで)
    _uniquePublicId(exceptId) {
        const taken = new Set((this._articles || []).filter(a => a.id !== exceptId).map(a => a.publicId).filter(Boolean));
        for (let i = 0; i < 3; i++) {
            const id = PublishArticleStore._newPublicId();
            if (!taken.has(id)) return id;
        }
        throw new Error('公開IDの生成に失敗しました (衝突が続きました)');
    }

    // 記事の publicId を発番する (初回公開時に1回だけ・以後不変)。既に発番済みなら何もせずそのまま返す。
    async ensurePublicId(id) {
        await this._ensure();
        const article = this.get(id);
        if (!article) throw new Error('記事が見つかりません: ' + id);
        if (article.publicId) return article.publicId;
        article.publicId = this._uniquePublicId(id);
        await this._persist();
        return article.publicId;
    }

    // 既存タグの一覧 (入力サジェスト用)。正規化キーで集約し、表示は初出表記・使用数つき (§11.6)
    allTags() {
        const map = new Map(); // key -> { key, label, count }
        for (const a of (this._articles || [])) {
            for (const tag of (a.tags || [])) {
                const key = PublishArticleStore.normalizeTagKey(tag);
                if (!key) continue;
                if (!map.has(key)) map.set(key, { key, label: tag, count: 0 });
                map.get(key).count++;
            }
        }
        return [...map.values()].sort((x, y) => y.count - x.count);
    }

    // persist:false はメモリ更新のみ (リモートへの反映を呼び出し元がデバウンスする、イシュー#142)。
    // 省略時は従来どおり即座に persist する。
    // id: 指定時はそのidで作成する(イシュー#468・新規記事の仮id=URLの#/publish/<id>と実idを一致させる)。
    // 省略時は従来どおりストア側で新規発行する(既存呼び出しの挙動は変えない)。
    async create(partial = {}, { persist = true, id } = {}) {
        await this._ensure();
        const now = Date.now();
        const title = partial.title || '無題の記事';
        const article = {
            id: id || PublishArticleStore._newId('art'),
            slug: this._uniqueSlug(partial.slug || title),
            publicId: null,
            title,
            tags: Array.isArray(partial.tags) ? partial.tags.slice() : [],
            blocks: PublishArticleStore.normalizeBlocks(partial.blocks),
            // イシュー#1022: 配色を持たずに作る記事は新しい記事＝新しい既定 (読み込んだ記事の欠けは normalizeTheme が前からの既定に読む)
            theme: partial.theme == null ? { ...ARTICLE_DEFAULT_THEME } : PublishArticleStore.normalizeTheme(partial.theme),
            sourceShelfId: partial.sourceShelfId || null,
            adTag: PublishArticleStore.normalizeAdTag(partial.adTag),
            published: !!partial.published,
            createdAt: now,
            updatedAt: now,
            lastBuiltAt: null
        };
        this._articles.push(article);
        this._dirty = true;
        if (persist) await this._persist();
        return article;
    }

    async update(id, patch = {}, { persist = true } = {}) {
        await this._ensure();
        const article = this.get(id);
        if (!article) throw new Error('記事が見つかりません: ' + id);
        this._applyPatch(article, patch, id);
        this._dirty = true;
        if (persist) await this._persist();
        return article;
    }

    // update() の中身 (項目を写す・updatedAt を進める)。await を挟まない (applyEdit と共通)
    _applyPatch(article, patch, id) {
        if (patch.title !== undefined) article.title = patch.title;
        if (patch.tags !== undefined) article.tags = Array.isArray(patch.tags) ? patch.tags.slice() : article.tags;
        if (patch.blocks !== undefined) article.blocks = PublishArticleStore.normalizeBlocks(patch.blocks);
        if (patch.theme !== undefined) article.theme = PublishArticleStore.normalizeTheme(patch.theme);
        if (patch.sourceShelfId !== undefined) article.sourceShelfId = patch.sourceShelfId;
        if (patch.adTag !== undefined) article.adTag = PublishArticleStore.normalizeAdTag(patch.adTag);
        if (patch.slug !== undefined) article.slug = this._uniqueSlug(patch.slug, id);
        if (patch.published !== undefined) article.published = !!patch.published;
        if (patch.lastBuiltAt !== undefined) article.lastBuiltAt = patch.lastBuiltAt;
        if (patch.ogHash !== undefined) article.ogHash = patch.ogHash;
        // イシュー#384 (②実機確認): lastBuiltAt・ogHash は公開処理の記録用フィールドで、ユーザーの
        // 編集ではない。exporter.js は公開コミット後に now=Date.now() を1回だけ取り、各記事へ
        // update(id, { lastBuiltAt: now, ogHash }) をループで呼ぶ (記事が複数あるほど後の記事ほど
        // 時間が経つ)。ここで無条件に updatedAt=Date.now() を書き換えると、その取得時点のほうが
        // now よりわずかに後になり updatedAt > lastBuiltAt (stale=true・「公開中・未反映の変更あり」)
        // に先回りして化ける (負荷が無くても起き得る決定的なバグ・実機で確認済み)。記録用フィールド
        // だけの更新では updatedAt を進めない。
        const RECORD_ONLY_KEYS = new Set(['lastBuiltAt', 'ogHash']);
        const touchesUserField = Object.keys(patch).some((k) => !RECORD_ONLY_KEYS.has(k));
        if (touchesUserField) article.updatedAt = Date.now();
    }

    // エディタの保存の口 (イシュー#778 入口⑥)。エディタの下書きの編集項目 patch を、エディタが最後に store と揃えた
    // 中身 base から見た変更分として、store の今の記事へ3方向で当てる。store の記事が base のままなら今までどおり
    // patch をそのまま置く。合わせ (送信・読み直し) で相手の変更が入っていたら、それを残したまま下書きの変更を足す
    // ＝古い下書きで相手の文を上書きしない。計算と反映の間に await を挟まない (挟むとその間の合わせの上に古い計算を置く)。
    // エディタの層のぶつかり (相手が変えた所を、揃え直す前にこの端末でも打った) は、この端末の文を採る。
    // 切り替え artMerge が off・合わせの関数が無い・base が無い時は update() と同じ (丸ごと置く)。persist はしない
    applyEdit(id, base, patch) {
        if (!this._articles) throw new Error('記事データが未読込のため保存できません (読込に失敗している可能性があります)');
        const article = this.get(id);
        if (!article) throw new Error('記事が見つかりません: ' + id);
        const M = globalThis.PublishArticleMerge;
        let next = patch;
        if (base && M && PublishArticleStore._mergeOn()) {
            const pick = (a) => {
                const o = {};
                for (const k of PublishArticleStore.EDIT_FIELDS) if (a && a[k] !== undefined) o[k] = JSON.parse(JSON.stringify(a[k]));
                return o;
            };
            const cur = pick(article);
            const b = pick(base);
            if (!M.same(b, cur)) {
                const r = M.mergeArticle(b, pick(patch), cur);
                next = r.conflicts.length ? M.applyLocal(r.article, r.conflicts) : r.article;
            }
        }
        this._applyPatch(article, next, id);
        this._dirty = true;
        return article;
    }

    async remove(id) {
        await this._ensure();
        const i = this._articles.findIndex(a => a.id === id);
        if (i < 0) return false;
        this._articles.splice(i, 1);
        // 別の版の片方を消したら、残った方の印 (mergeNote) も消す (イシュー#778・一覧の「別の版あり」)
        for (const a of this._articles) if (a && a.mergeNote && a.mergeNote.pair === id) delete a.mergeNote;
        await this._persist();
        return true;
    }

    // 複数の記事をまとめて消す (イシュー#785)。保存先への書き込みは1回 (記事の数だけ送らない)。
    // 返り値 { removed:[消えた id], kept:[消したのに残った id] }。無い id・空は書き込まずに返す。
    // 失敗したら何も消さない＝手元を戻して投げ直す (remove(1件) は失敗しても手元から消したまま＝動きを変えていない)。
    //  - 戻すのは「消した記事」と「消した印 (mergeNote)」だけ。配列を丸ごと差し替えない＝送信の途中で、合わせ (#778・_applyMerge) や
    //    他の入力 (#776・畳まれた送信) が入れた変更を消さない。消した記事は、元の順で1つ前に在った記事の直後へ戻す
    //  - 送信が畳まれていた時 (_sendLoop に乗った時) は、先に送っていた1本の失敗でもここへ失敗が伝わる＝その時も戻す (まだ送っていないので何も消えていない)
    //  - 戻した後の _dirty は、届いている中身 (_deliveredSnap) と比べ直す。他の変更が残っていれば未送信のまま、無ければ未送信なしに戻す
    //  - 成功した後に消した記事が手元に在る (送る時の合わせで、他の端末が直していた記事が保存先から戻って来た) 場合は消し直さず kept で返す
    //    (合わせの決まり＝#778「消した端末と直した端末がぶつかったら直した方を残す」を曲げない。もう一度消すかは呼び手が決める)
    async removeMany(ids) {
        await this._ensure();
        const want = new Set((Array.isArray(ids) ? ids : []).map(String));
        const order = this._articles.map((a) => a && a.id);
        const taken = this._articles.filter((a) => a && want.has(String(a.id)));
        if (!taken.length) return { removed: [], kept: [] };
        const takenIds = new Set(taken.map((a) => a.id));
        const wasDirty = this._dirty;
        this._articles = this._articles.filter((a) => !(a && takenIds.has(a.id)));
        // 別の版の片方を消したら、残った方の印 (mergeNote) も消す (remove と同じ)
        const notes = [];
        for (const a of this._articles) {
            if (a && a.mergeNote && takenIds.has(a.mergeNote.pair)) { notes.push({ id: a.id, note: a.mergeNote }); delete a.mergeNote; }
        }
        this._dirty = true;
        try {
            await this._persist();
        } catch (e) {
            this._restoreRemoved(order, taken, notes, wasDirty);
            throw e;
        }
        const left = new Set((this._articles || []).map((a) => a && a.id));
        return { removed: taken.map((a) => a.id).filter((id) => !left.has(id)), kept: taken.map((a) => a.id).filter((id) => left.has(id)) };
    }

    // 複数の記事のタグをまとめて書き換える (イシュー#784・一覧でまとめて付ける)。保存先への書き込みは1回。
    // changes=[{id, tags}]。updatedAt は update() と同じく進む (公開中の記事は「変更を公開」になる)。
    // 失敗したら何も付けない＝書き換えた記事のタグと updatedAt だけを戻して投げ直す (removeMany と同じ作り・配列は差し替えない)。
    // 返り値 [書き換えた id]
    async updateTagsMany(changes) {
        await this._ensure();
        const list = (Array.isArray(changes) ? changes : []).filter((c) => c && Array.isArray(c.tags));
        const before = [];
        for (const c of list) {
            const art = this.get(c.id);
            if (!art) continue;
            before.push({ art, tags: art.tags, updatedAt: art.updatedAt });
            this._applyPatch(art, { tags: c.tags }, art.id);
        }
        if (!before.length) return [];
        const wasDirty = this._dirty;
        this._dirty = true;
        try {
            await this._persist();
        } catch (e) {
            for (const b of before) {
                // 合わせ (#778) で記事が差し替わっていれば、差し替わった方を残す (同じ物の時だけ戻す)
                if (this.get(b.art.id) === b.art) { b.art.tags = b.tags; b.art.updatedAt = b.updatedAt; }
            }
            // 戻した後の _dirty は removeMany と同じく、届いている中身と比べ直す
            if (typeof this._deliveredSnap === 'string') this._dirty = JSON.stringify({ articles: this._articles || [] }) !== this._deliveredSnap;
            else this._dirty = wasDirty;
            if (!this._dirty) this.lastPersistError = null;
            throw e;
        }
        return before.map((b) => b.art.id);
    }

    // removeMany の失敗の後始末。消した記事を id で見て元の順の近くへ戻し、消した印だけ戻す
    _restoreRemoved(order, taken, notes, wasDirty) {
        const list = this._articles || (this._articles = []);
        const byId = new Map(taken.map((a) => [a.id, a]));
        for (let i = 0; i < order.length; i++) {
            const art = byId.get(order[i]);
            if (!art || list.some((a) => a && a.id === art.id)) continue; // 合わせで既に戻っていれば、そちらを残す
            let at = 0;
            for (let k = i - 1; k >= 0; k--) {
                const j = list.findIndex((a) => a && a.id === order[k]);
                if (j >= 0) { at = j + 1; break; }
            }
            list.splice(at, 0, art);
        }
        for (const n of notes) {
            const a = list.find((x) => x && x.id === n.id);
            if (a && !a.mergeNote && list.some((x) => x && x.id === n.note.pair)) a.mergeNote = n.note;
        }
        if (typeof this._deliveredSnap === 'string') {
            this._dirty = JSON.stringify({ articles: list }) !== this._deliveredSnap;
        } else this._dirty = wasDirty;
        if (!this._dirty) this.lastPersistError = null; // 未送信の物は残っていない (失敗は投げ直して呼び手が知らせる)
    }

    async duplicate(id) {
        await this._ensure();
        const src = this.get(id);
        if (!src) throw new Error('複製元が見つかりません: ' + id);
        const copy = JSON.parse(JSON.stringify(src));
        return this.create({
            title: src.title + ' のコピー',
            slug: src.slug,
            tags: copy.tags,
            blocks: copy.blocks,
            theme: copy.theme,
            sourceShelfId: copy.sourceShelfId,
            adTag: PublishArticleStore.normalizeAdTag(copy.adTag)
        });
    }

    // ===== 移行 (旧 pages.json → 記事モデル, 非破壊) =====
    //
    // 1 ページ = 1 記事へ機械変換する (素直な 1:1)。旧モデルにはタグ・テーマ2軸の概念が無いため、
    // タグは空・テーマは既定値にフォールバックする (ユーザは記事として引き継いだ上で作り直せる)。
    //   - intro (紹介文) があれば先頭に文章ブロックとして追加
    //   - select.shelves の各本棚 → 本棚ブロック。呼び出し時点の本棚の中身を items にスナップショット展開する
    //     (記事は蔵書更新を自動反映しない、という記事モデルの不変条件・§11.1 に最初から合わせるため)
    //   - select.books の各本 → 本ブロック
    //
    // resolveShelfBooks(internalIdOrSlug) => [asin, ...] を呼び出し側 (蔵書 state を知っている側) から渡す。
    // ストア自身は蔵書データを持たないため注入する形にする。
    static migrateFromPages(pages, resolveShelfBooks) {
        const list = Array.isArray(pages) ? pages : [];
        const resolve = typeof resolveShelfBooks === 'function' ? resolveShelfBooks : () => [];
        return list.map(page => PublishArticleStore._migrateOnePage(page, resolve));
    }

    static _migrateOnePage(page, resolve) {
        const blocks = [];
        if (page.intro && String(page.intro).trim()) {
            blocks.push({ id: PublishArticleStore._newId('blk'), type: 'text', markdown: String(page.intro).trim() });
        }
        const sel = page.select || {};
        for (const shelfKey of (sel.shelves || [])) {
            const blockId = PublishArticleStore._newId('blk');
            const asins = resolve(shelfKey) || [];
            blocks.push({
                id: blockId, type: 'shelf', shelfId: shelfKey,
                items: asins.map((asin, i) => ({
                    id: PublishArticleStore._newId('pl'), blockId, asin, order: i,
                    show: { shortMemo: false, rating: false }
                }))
            });
        }
        for (const asin of (sel.books || [])) {
            blocks.push({ id: PublishArticleStore._newId('blk'), type: 'book', asin, show: { shortMemo: false, longMemo: false, rating: false } });
        }
        return {
            id: PublishArticleStore._newId('art'),
            slug: page.slug || PublishArticleStore.slugify(page.title),
            publicId: null,
            title: page.title || '無題の記事',
            tags: [],
            blocks,
            theme: { ...ARTICLE_DEFAULT_THEME },
            sourceShelfId: (sel.shelves && sel.shelves[0]) || null,
            published: !!page.published,
            createdAt: page.createdAt || Date.now(),
            updatedAt: page.updatedAt || Date.now(),
            lastBuiltAt: page.lastBuiltAt || null,
            _migratedFrom: page.id // 由来ページの追跡 (デバッグ用。生成器の出力には使わない)
        };
    }

    // 旧 pages.json を読み、記事モデルへ変換して articles.json へ書き込む (非破壊: pages.json 自体は消さない)。
    // 既に articles.json に記事が1件以上あるなら二重移行を避けるため何もしない (idempotent)。
    async migrateFromLegacyIfNeeded(resolveShelfBooks) {
        // _ensure() が失敗 (読込エラー) すればここで throw する。articles.json を「0件」と
        // 誤認して legacy から再移行し、読めなかっただけの既存記事を上書きする事故を防ぐ。
        await this._ensure();
        if (this._articles.length > 0) return { migrated: 0, skipped: true };
        const legacy = await this.storage.readJSON(PUBLISH_PAGES_LEGACY_PATH);
        const pages = (legacy && Array.isArray(legacy.pages)) ? legacy.pages : [];
        if (!pages.length) return { migrated: 0, skipped: false };
        const migrated = PublishArticleStore.migrateFromPages(pages, resolveShelfBooks);
        this._articles = migrated;
        await this._persist();
        return { migrated: migrated.length, skipped: false };
    }
}

if (typeof window !== 'undefined') {
    window.PublishArticleStore = PublishArticleStore;
    window.ARTICLE_LAYOUTS = ARTICLE_LAYOUTS;
    window.ARTICLE_COLORS = ARTICLE_COLORS;
    window.ARTICLE_DEFAULT_COLOR = ARTICLE_DEFAULT_COLOR;
    window.ARTICLE_FALLBACK_COLOR = ARTICLE_FALLBACK_COLOR;
    window.PUBLISH_ARTICLES_PATH = PUBLISH_ARTICLES_PATH;
}
if (typeof globalThis !== 'undefined') {
    globalThis.PublishArticleStore = PublishArticleStore;
    globalThis.ARTICLE_LAYOUTS = ARTICLE_LAYOUTS;
    globalThis.ARTICLE_COLORS = ARTICLE_COLORS;
    globalThis.ARTICLE_DEFAULT_COLOR = ARTICLE_DEFAULT_COLOR;
    globalThis.ARTICLE_FALLBACK_COLOR = ARTICLE_FALLBACK_COLOR;
    globalThis.PUBLISH_ARTICLES_PATH = PUBLISH_ARTICLES_PATH;
}
