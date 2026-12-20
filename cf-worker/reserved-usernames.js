// username 予約語 (S6・ADR-076・設計書 09 §10.3-v2)
// bookshelf-cdn.js (配信) と asayake-hub.js (POST /username) の双方から参照する共通定義。
//
// 2種に分離する (username 制約 [a-z0-9-]{3,30} に照らした違い):
//   ① RESERVED_USERNAMES: 3文字以上・制約上は取得できてしまう語 → username 登録 API でブロックする
//   ② EXCLUDED_PATHS:      3文字未満、またはドット/拡張子を含み、制約上そもそも取得できない語
//                           → 配信 Worker のルーティングで username 解決を試みず素通りする
// どちらも「bookshelf.asayake.org の第1階層パスセグメント」としては予約済み扱いにする点は同じ。
//
// なりすまし・コンプライアンス違反のおそれがある語 (部分一致・ADR-114・イシュー#269 step2) は
// RESERVED_USERNAMES (完全一致) とは別ファイルで保守する (username-blocklist.js)。
import { containsBlockedWord } from './username-blocklist.js';

export const RESERVED_USERNAMES = [
    'top', 'about', 'legal', 'help', 'api', 'username',
    'public', 'data', 'session', 'publish', 'billing', 'admin', 'usage',
    'kindle', 'community',
    // 通報専用ページ (/report・/report.js、イシュー#408)。他人が username として取得すると衝突するため予約
    'report',
    // ブックマークのページ (/bookmarks・/bookmarks.js、イシュー#914)。他人が username として取得すると衝突するため予約
    'bookmarks',
    // スキのページ (/like・/like.js、イシュー#925)。他人が username として取得すると衝突するため予約
    'like',
    // 記事のページのスキ・ブックマークの枠 (/reader-actions・/reader-actions.js、イシュー#979)
    'reader-actions',
    // 3文字以上で制約上は取得可能なため①に含める (2026-09-05 ②承認3点目の指摘を実装時に精査し訂正。
    // static/assets も同様に3文字以上のため①側)
    'www', 'css', 'img', 'static', 'assets'
];

// 'go' 'me' 'js' は2文字 = username 制約 {3,30} を満たさずそもそも取得不可のため②側
export const EXCLUDED_PATHS = [
    'go', 'me', 'js',
    'favicon.ico', 'robots.txt', 'sitemap.xml', 'ads.txt', '.well-known',
    'report.js',  // 通報専用ページ(/report)のロジック (イシュー#408)
    'bookmarks.js', // ブックマークのページ(/bookmarks)のロジック (イシュー#914)
    'like.js',      // スキのページ(/like)のロジック (イシュー#925)
    'me.js',        // 管理画面(/me)のロジック (イシュー#962)
    'reader-actions.js' // 記事のページの枠(/reader-actions)のロジック (イシュー#979)
];

// 配信 Worker のルーティング判定用: ①②をまとめた「第1階層で予約済みのセグメント」全体
export const ALL_RESERVED_TOP_LEVEL = [...RESERVED_USERNAMES, ...EXCLUDED_PATHS];

const USERNAME_RE = /^[a-z0-9-]{3,30}$/;

// username として登録可能か (制約 + 予約語 + ブロックリストチェック)。
// 配信ルーティングの除外判定には isReservedTopLevel を使う (ブロックリストは登録 API 専用・
// 配信ルーティングには影響させない。既存登録 username にブロックリスト該当語は無い)。
export function isValidUsername(u) {
    if (typeof u !== 'string') return false;
    if (!USERNAME_RE.test(u)) return false;
    if (u.startsWith('-') || u.endsWith('-')) return false;
    if (RESERVED_USERNAMES.includes(u)) return false;
    if (containsBlockedWord(u)) return false;
    return true;
}

export function isReservedTopLevel(segment) {
    return ALL_RESERVED_TOP_LEVEL.includes(segment);
}
