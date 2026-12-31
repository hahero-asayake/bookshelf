// HubAuth - Asayake ハブの認証 (Google Sign-In → ハブ公開キー hk_ 発行) (ADR-032 / 09 §10)
//
// フロー:
//   1. Google Identity Services の「Sign in with Google」ボタンを描画
//   2. ユーザがログイン → GIS が ID トークン (JWT, aud=HUB_GOOGLE_CLIENT_ID) を callback で返す
//   3. その ID トークンを POST /session に渡す → Worker が検証し uid を確定 → ハブ公開キー hk_ を発行
//   4. hk_ キー・siteId・plan/quota/used を bookshelf_sync.hub に保存 (HubStorageAdapter が利用)
//
// hk_ キーは長命 (KV に保存、切断まで有効)。以後の同期/公開は hk_ キーの Bearer 認証のみで動く。
// ID トークンは /session の一度きりにしか使わない (毎回の同期では不要)。401 時は再ログイン。
//
// ⚠️ HUB_GOOGLE_CLIENT_ID は Worker env の GOOGLE_CLIENT_ID と一致必須 (aud 検証)。
//    また Google Cloud Console で「承認済み JavaScript 生成元」にアプリ配信元
//    (https://hahero-asayake.github.io ・ https://asayake.org) を登録しておくこと。

const HUB_API_BASE = 'https://hub.asayake.org';
// 読む場 (Asayake Reads) のホスト。管理画面 /me と自分のページはここで配られる。API のホストに /me は無い (イシュー#1058)
const HUB_READS_ORIGIN = 'https://bookshelf.asayake.org';
// ハブ専用の Web OAuth クライアント ID (公開情報)。Worker の GOOGLE_CLIENT_ID と一致させる。
const HUB_GOOGLE_CLIENT_ID = '368547907822-r79adn6052laipf20ram49br1skhv7ru.apps.googleusercontent.com';
const HUB_GIS_SRC = 'https://accounts.google.com/gsi/client';

class HubAuth {
    static isConfigured() {
        return !!HUB_GOOGLE_CLIENT_ID && !HUB_GOOGLE_CLIENT_ID.startsWith('REPLACE_ME');
    }

    // 読む場のホスト。URL の名前が未設定の人 (bookshelfBase が null) でも同じ値になるよう、接続情報からは取らない
    static readsOrigin() {
        return HUB_READS_ORIGIN;
    }

    static isConnected() {
        const h = (SyncConfigManager.load().hub) || {};
        return !!(h.key && h.apiBase);
    }

    // ハブの失敗の応答から、そのまま見せられる文を取り出す。JSON の error が日本語の文 (「。」で終わる) の時だけ返し、
    // それ以外 (英語の符号・JSON でない本文・空) は '' を返す (イシュー#1107・#1108)
    static async errorSentence(res) {
        const body = await res.json().catch(() => null);
        const error = body && body.error;
        return typeof error === 'string' && /[ぁ-ん]/.test(error) && error.endsWith('。') ? error : '';
    }

    // GIS スクリプトを遅延ロード (ハブ選択時のみ)
    static async _loadGis() {
        if (window.google && window.google.accounts && window.google.accounts.id) return;
        if (!HubAuth._gisPromise) {
            HubAuth._gisPromise = new Promise((resolve, reject) => {
                const s = document.createElement('script');
                s.src = HUB_GIS_SRC;
                s.async = true;
                s.defer = true;
                s.onload = () => resolve();
                s.onerror = () => reject(new Error('Google ログインを読み込めませんでした'));
                document.head.appendChild(s);
            });
        }
        await HubAuth._gisPromise;
    }

    /**
     * 「Sign in with Google」ボタンを container に描画する。
     * ログイン完了で onConnected(session) を呼ぶ (session = 保存済み hub 設定)。
     * ログインに失敗したら onError(e) を呼ぶ。e.message は、そのまま見せる文 (「何が起きたか」と「次の手」・FB-04) = 呼び手は字を足さない。
     * ボタンの部品を読み込めない時は、container に文を出すだけ (onError は呼ばない = 同じ文を重ねない・イシュー#1108)。
     * @param {HTMLElement} container
     * @param {{onConnected?:function, onError?:function}} [handlers]
     */
    static async renderSignInButton(container, { onConnected, onError } = {}) {
        if (!container) return;
        if (!HubAuth.isConfigured()) {
            container.textContent = 'Asayake アカウントの Google クライアント ID が未設定です。';
            return;
        }
        try {
            await HubAuth._loadGis();
        } catch (_) {
            container.textContent = 'Google ログインを読み込めませんでした。通信を確かめてください。';
            return;
        }
        window.google.accounts.id.initialize({
            client_id: HUB_GOOGLE_CLIENT_ID,
            auto_select: false,
            cancel_on_tap_outside: true,
            callback: async (resp) => {
                let session;
                try {
                    session = await HubAuth._exchange(resp && resp.credential);
                } catch (e) {
                    console.error('ハブ認証エラー:', e);
                    if (onError) onError(e);
                    return;
                }
                if (onConnected) onConnected(session);   // try の外 = ログインの後の例外を「ログインできませんでした」と言わない
            }
        });
        container.innerHTML = '';
        window.google.accounts.id.renderButton(container, {
            theme: 'outline', size: 'large', type: 'standard',
            text: 'signin_with', shape: 'rectangular', logo_alignment: 'left'
        });
    }

    // ID トークンを /session に渡し、ハブ公開キーを取得して設定に保存。失敗したら、そのまま見せる文を持つ Error を投げる
    static async _exchange(idToken) {
        const res = await fetch(`${HUB_API_BASE}/session`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken })
        }).catch(() => null);
        if (!res) throw new Error('ログインできませんでした。通信を確かめて、もう一度お試しください。');
        const sentence = res.ok ? '' : await HubAuth.errorSentence(res);
        if (sentence) throw new Error(sentence);
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (!data) throw new Error('ログインできませんでした。時間をおいて、もう一度お試しください。');
        const cfg = SyncConfigManager.load();
        cfg.hub = {
            ...(cfg.hub || {}),
            apiBase: data.apiBase || HUB_API_BASE,
            key: data.key,
            uid: data.uid,
            siteId: data.siteId || '',
            email: data.email || null,
            plan: data.plan || 'free',
            quotaBytes: data.quotaBytes || 0,
            usedBytes: data.usedBytes || 0,
            interval: data.interval || null,
            currentPeriodEnd: data.currentPeriodEnd || null,
            cancelAtPeriodEnd: !!data.cancelAtPeriodEnd,
            subStatus: data.subStatus || null,
            billingManaged: !!data.billingManaged,
            // comp/stale の区別 (イシュー#248)。旧 hub は未定義のまま返るため既定 null (今の comp 表示を保つ)
            planSource: data.planSource || null,
            isAdmin: !!data.isAdmin,
            publicBase: data.publicBase || '',
            // S6 (ADR-076): 未設定 (=旧siteIdのまま) なら null。公開ボタン押下時の未設定ガードに使う
            username: data.username || null,
            bookshelfBase: data.bookshelfBase || null
        };
        SyncConfigManager.save(cfg);
        return cfg.hub;
    }

    /**
     * 自分の記事の閲覧数 (イシュー#914・書いた人だけに見せる)。GET /community/me/article-stats。
     * 未接続・口が無い (404)・失敗・認証切れは全部 null (一覧には何も出さない＝エラーの知らせも出さない)。
     * @returns {Promise<Map<string,{views:number,today:number,last7:number}>|null>} publicId → 数
     */
    static async fetchArticleStats() {
        try {
            const hub = (SyncConfigManager.load().hub) || {};
            if (!hub.key || !hub.apiBase) return null;
            const res = await fetch(`${hub.apiBase}/community/me/article-stats`, {
                headers: { 'Authorization': `Bearer ${hub.key}` }
            });
            if (!res.ok) return null;
            const data = await res.json();
            if (!data || !Array.isArray(data.articles)) return null;
            const map = new Map();
            for (const a of data.articles) {
                if (a && typeof a.publicId === 'string') {
                    map.set(a.publicId, { views: Number(a.views) || 0, today: Number(a.today) || 0, last7: Number(a.last7) || 0, ...(a.bookmarks != null ? { bookmarks: Number(a.bookmarks) || 0 } : {}) });   // bookmarks は口が返す時だけ (#914 step6)
                }
            }
            return map;
        } catch (_) {
            return null;
        }
    }

    /**
     * 使用量を再取得し設定に反映 (使用量バー更新用)。未接続なら null。
     * @returns {Promise<object|null>} 更新後の hub 設定
     */
    static async refreshUsage() {
        const hub = (SyncConfigManager.load().hub) || {};
        if (!hub.key || !hub.apiBase) return null;
        const res = await fetch(`${hub.apiBase}/usage`, {
            headers: { 'Authorization': `Bearer ${hub.key}` }
        });
        if (res.status === 401) throw new HubAuthError('Asayake アカウントのログインが切れました。ログインし直してください');
        if (!res.ok) throw new Error(`使用量を読めませんでした（${res.status}）`);
        const data = await res.json();
        const cfg = SyncConfigManager.load();
        cfg.hub = {
            ...(cfg.hub || {}),
            plan: data.plan || 'free',
            quotaBytes: data.quotaBytes || 0,
            usedBytes: data.usedBytes || 0,
            interval: data.interval || null,
            currentPeriodEnd: data.currentPeriodEnd || null,
            cancelAtPeriodEnd: !!data.cancelAtPeriodEnd,
            subStatus: data.subStatus || null,
            billingManaged: !!data.billingManaged,
            // comp/stale の区別 (イシュー#248)。旧 hub は未定義のまま返るため既定 null (今の comp 表示を保つ)
            planSource: data.planSource || null,
            isAdmin: !!data.isAdmin,
            siteId: data.siteId || (cfg.hub || {}).siteId || '',
            publicBase: data.publicBase || (cfg.hub || {}).publicBase || '',
            username: data.username || (cfg.hub || {}).username || null,
            bookshelfBase: data.bookshelfBase || (cfg.hub || {}).bookshelfBase || null
        };
        SyncConfigManager.save(cfg);
        return cfg.hub;
    }

    /**
     * username を設定/変更する (S6・ADR-076)。成功したら設定に保存して返す。
     * @param {string} username
     * @returns {Promise<{username, bookshelfBase}>}
     */
    static async setUsername(username) {
        const hub = (SyncConfigManager.load().hub) || {};
        if (!hub.key || !hub.apiBase) throw new HubAuthError('Asayake アカウントのログインが要ります');
        const res = await fetch(`${hub.apiBase}/username`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${hub.key}` },
            body: JSON.stringify({ username })
        });
        if (res.status === 401) throw new HubAuthError('Asayake アカウントのログインが切れました。ログインし直してください');
        // 400 は形の間違いと、使えない言葉の2つ。使えない文字が在る時だけ、それを名指しする
        if (res.status === 400) throw new Error(/[^a-z0-9-]/i.test(username) ? 'ユーザー名に使用できない文字が含まれています。' : 'このユーザー名は使えません（半角英数字とハイフンで3〜30字）');
        if (res.status === 409) throw new Error('このユーザー名は既に使われています');
        if (!res.ok) throw new Error(`ユーザー名を設定できませんでした（${res.status}）`);
        const data = await res.json();
        const cfg = SyncConfigManager.load();
        cfg.hub = { ...(cfg.hub || {}), username: data.username, bookshelfBase: data.bookshelfBase };
        SyncConfigManager.save(cfg);
        return { username: data.username, bookshelfBase: data.bookshelfBase };
    }

    static disconnect() {
        const cfg = SyncConfigManager.load();
        if (window.google && window.google.accounts && window.google.accounts.id) {
            try { window.google.accounts.id.disableAutoSelect(); } catch (_) {}
        }
        cfg.hub = {
            apiBase: '', key: '', uid: '', siteId: '', email: null,
            plan: 'free', quotaBytes: 0, usedBytes: 0,
            interval: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, subStatus: null, billingManaged: false, planSource: null, isAdmin: false,
            publicBase: '', username: null, bookshelfBase: null
        };
        SyncConfigManager.save(cfg);
    }
}

window.HubAuth = HubAuth;
