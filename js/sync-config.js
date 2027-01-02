// SyncConfigManager - 同期方式 (local / github / ...) の設定保管と adapter 構築
//
// 保管先: LocalStorage (`bookshelf_sync` キー)
//   - PAT を含むため vault には保存しない
//   - 端末ごとに再入力が必要 (許容)
//
// 設定形式:
//   {
//     method: 'local' | 'github' | 'hub',
//     methodChosen: true,   // 保存先 (method) を本人が決めた印 (イシュー#596)。決める操作 (setMethod) だけが立て、
//                           // 保存先だった接続の切断 (resetMethod) で外す。ログイン・GitHub の接続・公開先・
//                           // トークン更新・保存先でない接続の切断などの書き込みは触らない (イシュー#630)
//     folderTurn: 1234,     // 「この端末のフォルダ」の、どのフォルダかを分ける値 (フォルダを決めた時刻)。方式が同じまま
//                           // フォルダだけが替わった事を、別のタブが知るために使う。無い設定 (前の版で決めた) はそのまま使える (イシュー#1208)
//     github: { owner, repo, branch, basePath, token, login,
//               refreshToken,           // ghr_… (約6ヶ月有効・refresh ごとにローテーション)
//               tokenExpiresAt,         // access_token の失効時刻 (絶対時刻 ms)
//               refreshTokenExpiresAt   // refresh_token の失効時刻 (絶対時刻 ms)
//             },
//     hub: { ... }
//   }
//   refresh 系フィールドは旧接続には無い (後方互換: 無ければ refresh せず 401 時に再接続誘導)
//
// 利用方法:
//   const config = SyncConfigManager.load();
//   const adapter = SyncConfigManager.buildAdapter(config);  // null なら local + handle 未復元
//   const storage = new BookshelfStorage(adapter);

const SYNC_CONFIG_KEY = 'bookshelf_sync';
// 保存先との衝突中の印 (3択でまだ「再読込」を選んでいない。イシュー#616)
const SYNC_CONFLICT_KEY = 'virtualBookshelf_syncConflict';
// 前に開いた時の見た目の控え。書くのは js/ui/boot-look.js・保存先が替わったらここで消す (イシュー#1213)
const BOOT_LOOK_KEY = 'bookshelf_bootLook_v1';
// 保存先を切り替える前の状態の控え ({ to, prev: { method, methodChosen, github }, at })。空の保存先の確認で
// 「キャンセル」を選んだ時に戻す先。書くのは setMethod だけ・新しい保存先が決まったら消す (イシュー#1150)
const SYNC_PREV_KEY = 'bookshelf_syncPrev';
const SYNC_PREV_GITHUB_FIELDS = ['owner', 'repo', 'branch', 'basePath'];
// 控えには、切り替えの入口 (via) と、箱で「保存する」を選んだ印 (confirmed) も書く (イシュー#1166)。
//   via: 'login-auto' | 'login-restore' | 'login-ask' | 'login-save' | 'apply' (同期の［変更を適用］・イシュー#1208)
//   folder: 変える先のフォルダの名前 (「この端末のフォルダ」へ変えた時だけ)。前のフォルダの口は IndexedDB に控える (js/bookshelf.js の swapDirHandle)
// 端末がこの前に合わせた保存先の印 ({ target, exportDate, stamp })。書くのは js/bookshelf.js の _writeSyncBase
const SYNC_BASE_KEY = 'virtualBookshelf_syncBase';
// 保存先が決まった時・断った時・読めなかった時の知らせ (イシュー#1166・設計書24 の N-3 と M-4)
const DESTINATION_NOTICE = {
    decided: '保存先を Asayake アカウントにしました。',
    restored: 'ログインし、保存先を Asayake アカウントに戻しました。',
    unset: '何も送らず、保存先は未設定のままです。',
    kept: '何も送らず、保存先は変わりません。',
    unreadable: 'ログインしました。データを読み込めなかったため、保存先は未設定のままです。',
    full: '端末の空き容量が足りないため、保存先を変えませんでした。',
    switched: '別のアカウントでログインしたため、保存先を未設定に戻しました。'
};
// 同期の［変更を適用］で変えた保存先の名前。知らせは「保存先を〈名前〉に変更しました。」(イシュー#1208・設計書24 の M-4)
const DESTINATION_NAME = { hub: ' Asayake アカウント', github: ' GitHub ', local: 'この端末のフォルダ' };
// このページを開いた時の保存先 (rememberPage) と、替わったと分かった時に呼ぶ物 (onPageMoved)。イシュー#1166
let pageDestination = null;
let pageMovedHook = null;
// ハブが 401 で断った鍵と、断られた時に呼ぶ物 (イシュー#1208)。このページの間だけ覚える = 保存の形は変えない
let rejectedKey = '';
let rejectedHook = null;
const DESTINATION_VIA_NOTICE = { 'login-auto': 'decided', 'login-save': 'decided', 'login-ask': 'decided', 'login-restore': 'restored' };

class SyncConfigManager {
    static load() {
        const raw = localStorage.getItem(SYNC_CONFIG_KEY);
        if (!raw) return SyncConfigManager.defaults();
        try {
            const parsed = JSON.parse(raw);
            return { ...SyncConfigManager.defaults(), ...parsed };
        } catch (e) {
            console.warn('SyncConfigManager: failed to parse config, using defaults', e);
            return SyncConfigManager.defaults();
        }
    }

    static save(config) {
        const before = SyncConfigManager.isConfigured() ? SyncConfigManager.destinationKey(SyncConfigManager.load()) : null;
        localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(config));
        // 保存先を切り替えたら、前の保存先との衝突中の印は外す (端末内の編集と pendingSync はそのまま新しい保存先へ送る・イシュー#616)
        const dest = SyncConfigManager.destinationKey(config);
        if (before !== dest) { SyncConfigManager.clearConflict(); SyncConfigManager.clearBootLook(); }
        // 控えの切り替え先と違う保存先になったら (ログアウト・切断・別のアカウント)、前の状態の控えは使わない (イシュー#1150)
        const pending = SyncConfigManager._pendingSwitch();
        if (pending && pending.to !== dest) SyncConfigManager.settlePendingSwitch();
    }

    static clear() {
        localStorage.removeItem(SYNC_CONFIG_KEY);
        SyncConfigManager.clearConflict();
        SyncConfigManager.clearBootLook();
        SyncConfigManager.settlePendingSwitch();
    }

    /** 保存先を見分ける鍵 (方式＋つなぎ先)。トークンの更新などでは変わらない (イシュー#616) */
    static destinationKey(config) {
        const c = config || {};
        if (c.method === 'github') { const g = c.github || {}; return ['github', g.owner, g.repo, g.branch, g.basePath].join('|'); }
        if (c.method === 'hub') { const h = c.hub || {}; return ['hub', h.apiBase, h.uid].join('|'); }
        return String(c.method || 'local');
    }

    /** 保存先との衝突中の印を残す。3択で「再読込」を選ぶまで (または保存先を切り替えるまで) 送らない (イシュー#616) */
    static markConflict() {
        try { localStorage.setItem(SYNC_CONFLICT_KEY, JSON.stringify({ dest: SyncConfigManager.destinationKey(SyncConfigManager.load()), at: Date.now() })); } catch (e) {}
    }

    /** いまの保存先との衝突中の印 ({dest, at})。無い・別の保存先 (切り替えた・退会して作り直した) なら null */
    static conflict() {
        let mark = null;
        try { mark = JSON.parse(localStorage.getItem(SYNC_CONFLICT_KEY) || 'null'); } catch (e) { mark = null; }
        if (!mark) return null;
        if (mark.dest !== SyncConfigManager.destinationKey(SyncConfigManager.load())) { SyncConfigManager.clearConflict(); return null; }
        return mark;
    }

    static clearConflict() {
        try { localStorage.removeItem(SYNC_CONFLICT_KEY); } catch (e) {}
    }

    /** 前に開いた時の見た目の控え (js/ui/boot-look.js) を消す。別の保存先の人の画面に、前の人の配色を先に当てない (イシュー#1213) */
    static clearBootLook() {
        try { localStorage.removeItem(BOOT_LOOK_KEY); } catch (e) {}
    }

    /** 保存先を自分で決めたか。未設定なら UI はハブ推し表示にする (ADR-056 追補2)。
     *  決めた印 (methodChosen) があるか、method が hub/github なら決めた扱い。hub/github は決める操作 (setMethod)
     *  でしか書かれない (既定は local) ので、印が入る前に保存した人もそのまま決めた扱いになる。
     *  local は印だけで判定する = ハブへのログイン・公開先の選択などで method:'local' のキーが作られただけでは
     *  未設定のまま (キーの有無では判定しない・イシュー#596)。印の無い local でも、保存済みのフォルダがあれば
     *  起動時に _recordLocalSyncChoice が印を立てる (イシュー#592 の補正と同じ場所) */
    static isConfigured() {
        const raw = localStorage.getItem(SYNC_CONFIG_KEY);
        if (!raw) return false;
        try {
            const c = JSON.parse(raw);
            return !!c && (c.methodChosen === true || c.method === 'hub' || c.method === 'github');
        } catch (_) {
            return false;
        }
    }

    // ===== ログインが切れた時 (イシュー#1208・設計書24 の M-4) =====

    /** ハブが 401 で断った鍵を覚える。鍵が替われば (ログインし直せば)、切れていない扱いに戻る */
    static noteRejectedKey(key) {
        if (!key || key === rejectedKey || key !== (SyncConfigManager.load().hub || {}).key) return; // 前の鍵の遅れて届いた返事は数えない
        rejectedKey = key;
        if (rejectedHook) rejectedHook();
    }

    /** 断られたと分かった時に呼ぶ物を1つ登録する (画面を描き直す) */
    static onKeyRejected(fn) { rejectedHook = typeof fn === 'function' ? fn : null; }

    /** 保存先にしている Asayake アカウントのログインが切れているか */
    static loginExpired() {
        const cfg = SyncConfigManager.load();
        const key = (cfg.hub || {}).key;
        return cfg.method === 'hub' && !!key && key === rejectedKey;
    }

    /** 利用者 uid の、今の鍵。別の人に替わっていたら空 = 前の人の中身を、後の人の鍵で送らない */
    static hubKeyOf(uid) {
        const h = SyncConfigManager.load().hub || {};
        return (h.uid || '') === (uid || '') ? (h.key || '') : '';
    }

    /** ログインの応答 (hub) を書く。保存先がアカウントで、前と違う人なら、同じ1回の書き込みで保存先を未設定に戻す
     *  (2回に分けると、間に「別の人のアカウントが保存先」の時ができる)。uid の無い古い設定は端末の印で比べ、印も無ければ別の人とみなす。
     *  _saveOwn を通さない = 未設定に戻した後のこのページは「保存先が替わった」扱いになり、読み直すまで何も書かない
     * @returns {boolean} 保存先にしていたアカウントと違う人か */
    static saveLogin(hub) {
        const cfg = SyncConfigManager.load();
        const before = cfg.hub || {};
        const same = before.uid ? before.uid === hub.uid : SyncConfigManager.destinationMark({ ...before, ...hub }) === 'same';
        const changed = cfg.method === 'hub' && !same;
        cfg.hub = { ...before, ...hub };
        if (changed) { cfg.method = 'local'; delete cfg.methodChosen; }
        SyncConfigManager.save(cfg);
        return changed;
    }

    /** 保存先を決める操作 (保存先セレクトでの切替・ハブと GitHub の「変更を適用」・フォルダが決まった時) 専用の
     *  書き込み。method と、決めた印 (methodChosen) を一緒に保存する (イシュー#596)。
     *  GitHub につないだだけ・ハブにログインしただけでは呼ばない = つなぐ操作は保存先を決めない (イシュー#630)。
     *  base を渡すとそれを土台にする (接続情報と一緒に書く時)。渡さなければ保存済みの設定の method だけを変え、
     *  接続情報など他のフィールドはそのまま残す。
     *  保存先が変わる時は、切り替える前の状態を控える (revertPendingSwitch が戻す先・イシュー#1150)。
     * opts.via は切り替えの入口、opts.confirmed は「端末の物をこの保存先に保存する」と箱で答えた印。控えに一緒に書く (イシュー#1166)。
     * opts.folder は変える先のフォルダの名前。フォルダからフォルダへの時は方式が同じなので、これが在れば必ず控える。前の切り替えが
     * まだ決まっていない時は、その前の状態を引き継ぐ (戻す先を、決まっていないフォルダにしない・イシュー#1208)
     * @param {'local'|'github'|'hub'} method
     * @param {object} [base]
     * @param {{ via?: string, confirmed?: boolean, folder?: string }} [opts] */
    static setMethod(method, base, opts) {
        const before = SyncConfigManager.load();
        const folder = (opts && opts.folder) || '';
        const undecided = folder ? SyncConfigManager.pendingSwitch() : null;
        const next = { ...(base || before), method, methodChosen: true };
        if (folder) next.folderTurn = Date.now();
        SyncConfigManager._saveOwn(next);
        const to = SyncConfigManager.destinationKey(next);
        if (!folder && SyncConfigManager.destinationKey(before) === to) return;
        // トークンとハブの接続情報は控えない (接続は保存先と別・イシュー#630。トークンは更新されていることがある)
        const github = {};
        for (const k of SYNC_PREV_GITHUB_FIELDS) github[k] = (before.github || {})[k] || '';
        const prev = undecided && undecided.folder ? undecided.prev : { method: before.method, methodChosen: before.methodChosen === true, folderTurn: before.folderTurn, github };
        const pending = { to, prev, at: Date.now() };
        if (folder) pending.folder = String(folder);
        if (opts && opts.via) pending.via = String(opts.via);
        if (opts && opts.confirmed === true) pending.confirmed = true;
        try { localStorage.setItem(SYNC_PREV_KEY, JSON.stringify(pending)); } catch (e) {}
    }

    /** 切り替えの途中の控え ({ to, prev, at, via?, confirmed? })。いまの保存先への切り替えでなければ null (イシュー#1166) */
    static pendingSwitch() {
        const p = SyncConfigManager._pendingSwitch();
        return p && p.to === SyncConfigManager.destinationKey(SyncConfigManager.load()) ? p : null;
    }

    static _pendingSwitch() {
        try {
            const p = JSON.parse(localStorage.getItem(SYNC_PREV_KEY) || 'null');
            return p && p.prev ? p : null;
        } catch (e) { return null; }
    }

    /** 空の保存先の確認で「キャンセル」を選んだ時: いまの保存先を使わず、切り替える前の状態に戻す。
     *  控えが無い時 (起動の時に出た確認など) は未設定に戻す (イシュー#1150)
     * @returns {'restored'|'reset'} */
    static revertPendingSwitch() {
        const cfg = SyncConfigManager.load();
        const pending = SyncConfigManager._pendingSwitch();
        SyncConfigManager.settlePendingSwitch();
        if (!pending || pending.to !== SyncConfigManager.destinationKey(cfg)) {
            SyncConfigManager.resetMethod(cfg);
            return 'reset';
        }
        const { method, methodChosen, folderTurn, github } = pending.prev;
        const next = { ...cfg, method, methodChosen: true, folderTurn, github: { ...(cfg.github || {}), ...github } };
        if (!methodChosen) delete next.methodChosen;
        SyncConfigManager._saveOwn(next);
        return 'restored';
    }

    /** 新しい保存先を使うと決まった (初期化を選んだ・読込が通った)。控えを消す＝後の確認で古い保存先へ戻さない (イシュー#1150)。
     *  消す前の控えに書いてあった入口 (via) を返す。無ければ null (イシュー#1166)
     * @returns {string|null} */
    static settlePendingSwitch() {
        const p = SyncConfigManager._pendingSwitch();
        try { localStorage.removeItem(SYNC_PREV_KEY); } catch (e) {}
        return (p && p.via) || null;
    }

    // ===== ログインした時の保存先 (イシュー#1166・設計書24 の N-3) =====

    /** 端末の印 (この前に合わせた保存先) と、ハブのアカウント hub の関係。
     *  'none' = 印が無い / 'same' = このアカウント / 'other' = 別のアカウント・フォルダ・GitHub (読めない値も 'other' = 聞かない側)
     * @param {object} [hub] 省くと、保存済みの設定のハブ
     * @returns {'none'|'same'|'other'} */
    static destinationMark(hub) {
        const target = SyncConfigManager._markTarget();
        if (target === null) return 'none';
        if (typeof target !== 'string') return 'other';
        const h = hub || SyncConfigManager.load().hub;
        return target === SyncConfigManager.destinationKey({ method: 'hub', hub: h }) ? 'same' : 'other';
    }

    /** 印がハブのアカウントの物か (箱の字の「別のアカウント」と「別の保存先」を分ける) */
    static markIsAccount() {
        const target = SyncConfigManager._markTarget();
        return typeof target === 'string' && target.startsWith('hub|');
    }

    /** 端末に残る物を、これから使う Asayake アカウントの人とは別の人の物として扱うか (設定・下書きなどを渡さない)。
     *  印が別の時はそう扱う。ただし、印が GitHub かフォルダで、中身の無いアカウントに入れると本人が箱で答えた時は、本人の引っ越し
     *  とみなす。読めない印は、別の人の側に倒す
     * @param {{ accepted?: boolean }} [a] accepted = 箱で「入れる」と答えた
     * @returns {boolean} */
    static deviceIsAnotherPersons({ accepted = false } = {}) {
        if (SyncConfigManager.destinationMark() !== 'other') return false;
        const target = SyncConfigManager._markTarget();
        return !(accepted && typeof target === 'string' && !target.startsWith('hub|'));
    }

    /** 端末の印の字 (js/device-keys.js へ渡す)。無ければ null、読めない値は 'unknown'
     * @returns {string|null} */
    static deviceMark() {
        const target = SyncConfigManager._markTarget();
        return target === true ? 'unknown' : target;
    }

    // 印の target。印が無い・target が空なら null、読めない値は true (文字列でない = 'other' の側)
    static _markTarget() {
        let b = null;
        try { b = JSON.parse(localStorage.getItem(SYNC_BASE_KEY) || 'null'); } catch (e) { return true; }
        if (b === null || b === undefined) return null;
        if (typeof b !== 'object') return true;
        if (b.target === undefined || b.target === null || b.target === '') return null;
        return typeof b.target === 'string' ? b.target : true;
    }

    /** ログインした時に、保存先をどうするか。
     *  keep = 保存先が決まっている (変えない) / stay = 未設定のまま (端末に別の保存先の物が在る) /
     *  auto = 聞かずにアカウントにする / restore = 前と同じアカウントに戻す / ask = 聞く (空なら箱・在れば選ぶ窓)
     * @param {{ configured: boolean, localHas: boolean, mark: 'none'|'same'|'other' }} a
     * @returns {'keep'|'stay'|'auto'|'restore'|'ask'} */
    static loginPlan({ configured, localHas, mark } = {}) {
        if (configured) return 'keep';
        if (!localHas) return 'auto';
        if (mark === 'same') return 'restore';
        if (mark === 'none') return 'ask';
        return 'stay';
    }

    /** 端末の物を Asayake アカウントに保存するかを聞く箱の字 (confirmDialog にそのまま渡す)。
     *  counts = 端末に在る物の数 { books, shelves, notes, excluded }。無い物は書かない。順は 本・本棚・ひとこと・評価・除外した本
     *  (除外した本は画面に見えないので、入る事を必ず書く)。
     *  mark が 'other' の時は「別のアカウントで使っていた」の形 (otherIsAccount が偽なら「別の保存先で」の言い換え)。
     *  place = GitHub の空のリポジトリ・空のフォルダの時の { name: 題に出す名前, full: 本文に出す名前, unset: 前の保存先が未設定か } (イシュー#1208)。
     * @param {{ counts: {books?: number, shelves?: number, notes?: number, excluded?: number}, mark?: string, otherIsAccount?: boolean, email?: string, place?: { name: string, full: string, unset: boolean } }} a
     * @returns {{ title: string, message: string, okLabel: string, cancelLabel: string, boxClass: string }} */
    static destinationPrompt({ counts, mark, otherIsAccount = true, email, place } = {}) {
        const c = counts || {};
        const parts = [];
        if (c.books > 0) parts.push({ name: '本', amount: `${c.books}冊` });
        if (c.shelves > 0) parts.push({ name: '本棚', amount: `${c.shelves}個` });
        if (c.notes > 0) parts.push({ name: 'ひとこと・評価', amount: `${c.notes}件` });
        if (c.excluded > 0) parts.push({ name: '除外した本', amount: `${c.excluded}冊` });
        const account = `Asayake アカウント${email ? `（${email}）` : ''}`;
        const name = parts.length === 1 ? parts[0].name : 'データ';
        const list = parts.length ? parts.map((p) => `${p.name} ${p.amount}`).join('、') : 'データ';
        if (place) {
            return {
                title: `この端末の${name}を、${place.name}に保存しますか？`,
                message: `この端末の${list}を、${place.full}に保存します。\n${place.unset ? `保存しない時、${name}はこの端末の中だけに残ります。` : '保存しない時は何も送らず、保存先は変わりません。'}`,
                okLabel: '保存する', cancelLabel: '保存しない', boxClass: 'cfm-destination'
            };
        }
        if (mark !== 'other') {
            return {
                title: `この端末の${name}を、Asayake アカウントに保存しますか？`,
                message: `この端末の${list}を、${account}に保存します。\n保存しない時、${name}はこの端末の中だけに残ります。`,
                okLabel: '保存する', cancelLabel: '保存しない', boxClass: 'cfm-destination'
            };
        }
        const from = otherIsAccount ? '別のアカウントで' : '別の保存先で';
        const after = otherIsAccount ? '保存先は未設定のままです。' : '保存先は変わりません。';
        const booksOnly = parts.length === 1 && parts[0].name === '本';
        const kind = booksOnly ? '本' : 'データ';
        const have = booksOnly ? `本が ${parts[0].amount}あります。` : (parts.length ? `${list}があります。` : 'データがあります。');
        const go = booksOnly ? `進むと、${parts[0].amount}を ${account}に保存します。` : `進むと、${account}に保存します。`;
        return {
            title: `${from}使っていた${kind}を、このアカウントに入れますか？`,
            message: `この端末には、${from}使っていた${have}\n${go}\nキャンセルすると何も送らず、${after}`,
            okLabel: booksOnly ? `${parts[0].amount}を保存する` : '保存する', cancelLabel: 'キャンセル', boxClass: 'cfm-destination'
        };
    }

    /** 保存先が決まった時・断った時・読めなかった時の知らせの字。kind は 'decided'|'restored'|'unset'|'kept'|'unreadable'|'full' */
    static destinationNotice(kind) {
        return DESTINATION_NOTICE[kind] || '';
    }

    /** 切り替えの途中 (または起動の時に空だった保存先) を断ると、保存先が未設定になるか (箱の2文目を分ける・イシュー#1208) */
    static revertsToUnset() {
        const p = SyncConfigManager.pendingSwitch();
        return !p || !(p.prev.methodChosen || p.prev.method === 'hub' || p.prev.method === 'github');
    }

    /** 控えの入口 (via) から、決まった時の知らせの字を出す。［変更を適用］は、今の保存先の名前を入れる。入口の印が無ければ出さない = '' */
    static destinationNoticeForVia(via) {
        if (via === 'apply') return `保存先を${DESTINATION_NAME[SyncConfigManager.load().method] || DESTINATION_NAME.local}に変更しました。`;
        return DESTINATION_NOTICE[DESTINATION_VIA_NOTICE[via]] || '';
    }

    /** 保存先だった接続を切断した時 (GitHub が保存先の時の GitHub の切断・ハブが保存先の時のハブのログアウト) の
     *  書き込み。method を local にし、決めた印を外す
     *  = 保存先を決めていない扱いに戻す (設定の保存先セレクトはハブを最初に見せる・イシュー#596)。
     *  保存先でない接続の切断では呼ばない = method も印も変えない (イシュー#630)。
     *  base を渡すとそれを土台にする (接続情報を消した設定と一緒に書く時)。
     * @param {object} [base] */
    static resetMethod(base) {
        const cfg = { ...(base || SyncConfigManager.load()), method: 'local' };
        delete cfg.methodChosen;
        SyncConfigManager._saveOwn(cfg);
    }

    // ===== 開いた後に保存先が替わったページ (イシュー#1166) =====
    // 保存先の設定と端末の控えは、同じ端末のタブで共通。別のタブで保存先 (方式・アカウント) が替わると、開いたままのページの中身は
    // 前の保存先の物なのに、書く先は新しい保存先になる。書く直前に pageMoved() で比べ、替わっていたら端末にも保存先にも書かない。

    // フォルダどうしの変更は destinationKey に出ないので、folderTurn を足して比べる (鍵の形を変えると、今の人の端末の印が全部「別の保存先」になる・イシュー#1208)
    // 端末のデータが消された時 (イシュー#1228) は、保存先の設定が同じ「未設定」のままでも替わったとみなす＝端末の代を足して比べる
    static _destinationNow() {
        const turn = window.DeviceWipe ? window.DeviceWipe.turn() : '';
        return `${turn}#${SyncConfigManager._destinationOnly()}`;
    }

    static _destinationOnly() {
        if (!SyncConfigManager.isConfigured()) return 'unset';
        const c = SyncConfigManager.load();
        const key = SyncConfigManager.destinationKey(c);
        return c.method === 'local' ? `${key}|${c.folderTurn || ''}` : key;
    }

    /** このページの保存先を覚える (アプリが起動で1回呼ぶ)。覚えていない間の pageMoved() は false */
    static rememberPage() { pageDestination = SyncConfigManager._destinationNow(); }

    /** 替わったと分かった時に呼ぶ物を1つ登録する (知らせを出す) */
    static onPageMoved(fn) { pageMovedHook = typeof fn === 'function' ? fn : null; }

    /** このページを開いた後に、保存先が替わったか。書く前に必ずこれを通す (判定はここの1か所)。
     *  quiet: 知らせを出さない (ページを離れる時)
     * @param {{ quiet?: boolean }} [opts] @returns {boolean} */
    static pageMoved({ quiet = false } = {}) {
        if (pageDestination === null || pageDestination === SyncConfigManager._destinationNow()) return false;
        if (!quiet && pageMovedHook) pageMovedHook();
        return true;
    }

    // このページの操作で保存先を決めた・戻した・外した時の書き込み。自分で替えた分は「替わった」に数えない。
    // 既に別のタブで替わっていた時は覚え直さない (前の保存先の中身のまま、書けるようにしない)
    static _saveOwn(config) {
        const own = pageDestination !== null && !SyncConfigManager.pageMoved({ quiet: true });
        SyncConfigManager.save(config);
        if (own) SyncConfigManager.rememberPage();
    }

    static defaults() {
        return {
            method: 'local',
            github: { owner: '', repo: '', branch: 'main', basePath: '', token: '' },
            // Asayake ハブ (hahero 運営・平文私的同期 + 共有公開, ADR-032/033)。
            // key=ハブ公開キー hk_ / siteId=公開サイト ID / plan=free|plus / quota・used はバイト (使用量バー用キャッシュ)
            hub: { apiBase: '', key: '', uid: '', siteId: '', handle: '', email: null,
                   plan: 'free', quotaBytes: 0, usedBytes: 0, publicBase: '' },
            // 公開先 (T09 / ADR-033)。target='github'(自分の repo) | 'hub'(共有ハブ)。
            // owner 未設定なら GitHub login にフォールバック。既定=ハブ (かんたん公開・ADR-056)
            publish: { target: 'hub', owner: '', repo: 'bookshelf-public', branch: 'main' }
        };
    }

    /**
     * 設定から adapter を構築。
     * - method='local'  → LocalFSAdapter (handle は別途 setDirHandle で渡す)
     * - method='github' → GitHubAdapter (config 不正なら null)
     * @param {object} config
     * @returns {StorageAdapter|null}
     */
    static buildAdapter(config) {
        if (!config) config = SyncConfigManager.load();
        switch (config.method) {
            case 'github':
                return SyncConfigManager._buildGitHub(config.github);
            case 'hub':
                return SyncConfigManager._buildHub(config.hub);
            case 'local':
            default:
                return new LocalFSAdapter();
        }
    }

    static _buildGitHub(github) {
        if (!github || !github.owner || !github.repo || !github.token) {
            return null;
        }
        return new GitHubAdapter({
            owner: github.owner,
            repo: github.repo,
            branch: github.branch || 'main',
            basePath: github.basePath || '',
            token: github.token
        });
    }

    // Asayake ハブ (ADR-032/033)。apiBase + ハブ公開キーが揃って初めて構築。
    // getKey は都度 config を読み直す (再発行/更新が反映されるように)。ただし、作った時の利用者の鍵だけを返す (イシュー#1208)。認証は HubAuth が担う。
    static _buildHub(hub) {
        if (!hub || !hub.apiBase || !hub.key) {
            return null; // 未接続 → 呼び出し側で local フォールバック
        }
        return new HubStorageAdapter({
            apiBase: hub.apiBase,
            getKey: () => SyncConfigManager.hubKeyOf(hub.uid),
            onUnauthorized: (key) => SyncConfigManager.noteRejectedKey(key)
        });
    }
}

window.SyncConfigManager = SyncConfigManager;
