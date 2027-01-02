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
// 保存先を切り替える前の状態の控え ({ to, prev: { method, methodChosen, github }, at })。空の保存先の確認で
// 「キャンセル」を選んだ時に戻す先。書くのは setMethod だけ・新しい保存先が決まったら消す (イシュー#1150)
const SYNC_PREV_KEY = 'bookshelf_syncPrev';
const SYNC_PREV_GITHUB_FIELDS = ['owner', 'repo', 'branch', 'basePath'];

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
        if (before !== dest) SyncConfigManager.clearConflict();
        // 控えの切り替え先と違う保存先になったら (ログアウト・切断・別のアカウント)、前の状態の控えは使わない (イシュー#1150)
        const pending = SyncConfigManager._pendingSwitch();
        if (pending && pending.to !== dest) SyncConfigManager.settlePendingSwitch();
    }

    static clear() {
        localStorage.removeItem(SYNC_CONFIG_KEY);
        SyncConfigManager.clearConflict();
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

    /** 保存先を決める操作 (保存先セレクトでの切替・ハブと GitHub の「変更を適用」・フォルダが決まった時) 専用の
     *  書き込み。method と、決めた印 (methodChosen) を一緒に保存する (イシュー#596)。
     *  GitHub につないだだけ・ハブにログインしただけでは呼ばない = つなぐ操作は保存先を決めない (イシュー#630)。
     *  base を渡すとそれを土台にする (接続情報と一緒に書く時)。渡さなければ保存済みの設定の method だけを変え、
     *  接続情報など他のフィールドはそのまま残す。
     *  保存先が変わる時は、切り替える前の状態を控える (revertPendingSwitch が戻す先・イシュー#1150)。
     * @param {'local'|'github'|'hub'} method
     * @param {object} [base] */
    static setMethod(method, base) {
        const before = SyncConfigManager.load();
        const next = { ...(base || before), method, methodChosen: true };
        SyncConfigManager.save(next);
        const to = SyncConfigManager.destinationKey(next);
        if (SyncConfigManager.destinationKey(before) === to) return;
        // トークンとハブの接続情報は控えない (接続は保存先と別・イシュー#630。トークンは更新されていることがある)
        const github = {};
        for (const k of SYNC_PREV_GITHUB_FIELDS) github[k] = (before.github || {})[k] || '';
        const prev = { method: before.method, methodChosen: before.methodChosen === true, github };
        try { localStorage.setItem(SYNC_PREV_KEY, JSON.stringify({ to, prev, at: Date.now() })); } catch (e) {}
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
        const { method, methodChosen, github } = pending.prev;
        const next = { ...cfg, method, methodChosen: true, github: { ...(cfg.github || {}), ...github } };
        if (!methodChosen) delete next.methodChosen;
        SyncConfigManager.save(next);
        return 'restored';
    }

    /** 新しい保存先を使うと決まった (初期化を選んだ・読込が通った)。控えを消す＝後の確認で古い保存先へ戻さない (イシュー#1150) */
    static settlePendingSwitch() {
        try { localStorage.removeItem(SYNC_PREV_KEY); } catch (e) {}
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
        SyncConfigManager.save(cfg);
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
    // getKey は都度 config を読み直す (再発行/更新が反映されるように)。認証は HubAuth が担う。
    static _buildHub(hub) {
        if (!hub || !hub.apiBase || !hub.key) {
            return null; // 未接続 → 呼び出し側で local フォールバック
        }
        return new HubStorageAdapter({
            apiBase: hub.apiBase,
            getKey: () => (SyncConfigManager.load().hub || {}).key || ''
        });
    }
}

window.SyncConfigManager = SyncConfigManager;
