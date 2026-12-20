// PublishMode - 「push の道」か「今の道」かを決める1か所 (イシュー#966・GitHub型の分担 ADR-230)
//
// push の道 = アプリは記事だけを送り、公開する/しない・一覧のページ・名前・アイコンはハブ (または自前 GitHub の
// 利用者) の側で決める。今の道 = これまでどおりアプリが一覧のページ・profile.json・アイコンも書き出して公開する。
// 画面 (札の字・外すボタン) と送る中身 (記事だけ／一覧・profile.json・アイコンも) の両方がここを読む
// ＝呼び手に判定を直書きしない。
//
// 判定:
//   - 送り先がハブ: GET /publish/articles (HubStorageAdapter.readPublishArticles) が 200 なら push の道・404 なら今の道。
//     切り替えはハブの PUSH_SPLIT (＋PUSH_SPLIT_UIDS) の1本＝アプリ側に別の切り替えを持たない。
//     読むのは公開の一覧を開く時とログインの後 (refreshHub)。結果は端末のメモリだけに持つ。
//     読めなかった時 (401・5xx・電波なし) は前に読めた値のまま。一度も読めていなければ今の道。
//   - 送り先が自前 GitHub: 切り替え bookshelf.flag.pushGithub ('1' で入・'0' で切) と既定値 GITHUB_PUSH_DEFAULT
//     (⑧の切り替えの日に true にする)。
//   - それ以外 (この端末のフォルダ・未接続): 今の道。
//
//   PublishMode.isPush(method)        → true/false   method = 'hub' | 'github' | それ以外
//   PublishMode.refreshHub(adapter)   → Promise<true/false>  (読んだ後の判定を返す・例外を投げない)
//   PublishMode.hubArticles()         → 最後に 200 で読めた { autoPublish, gate, articles } | null
//   PublishMode._resetForTest()       → メモリの控えを捨てる (単体テスト用)
(function () {
    'use strict';

    // 自前 GitHub の push の道の既定値。⑧ の切り替えの日 (#973・2026-12-20) に true にした。戻す時は false (急ぐ人は bookshelf.flag.pushGithub='0')。
    const GITHUB_PUSH_DEFAULT = true;
    const FLAG_GITHUB = 'bookshelf.flag.pushGithub';

    // ハブの判定の控え: null = 一度も読めていない / true = push の道 / false = 今の道
    let hubPush = null;
    let hubData = null;
    // 同時に何度呼ばれても GET は1本にまとめる
    let inflight = null;

    function githubPush() {
        try {
            const v = globalThis.localStorage && globalThis.localStorage.getItem(FLAG_GITHUB);
            if (v === '1') return true;
            if (v === '0') return false;
        } catch (_) { /* localStorage が使えない環境は既定値 */ }
        return GITHUB_PUSH_DEFAULT;
    }

    function isPush(method) {
        if (method === 'hub') return hubPush === true;
        if (method === 'github') return githubPush();
        return false;
    }

    function refreshHub(adapter) {
        if (!adapter || typeof adapter.readPublishArticles !== 'function') return Promise.resolve(isPush('hub'));
        if (inflight) return inflight;
        inflight = (async () => {
            try {
                const r = await adapter.readPublishArticles();
                if (r && r.status === 'ok') { hubPush = true; hubData = r.data; }
                else if (r && r.status === 'off') { hubPush = false; hubData = null; }
                else if (r && r.error) console.warn('[PublishMode] 公開の状態が読めません (前の判定のまま):', r.error && r.error.message);
            } catch (e) {
                console.warn('[PublishMode] 公開の状態が読めません (前の判定のまま):', e && e.message);
            }
            return isPush('hub');
        })().finally(() => { inflight = null; });
        return inflight;
    }

    function hubArticles() {
        return hubPush === true ? hubData : null;
    }

    function _resetForTest() {
        hubPush = null; hubData = null; inflight = null;
    }

    const api = { isPush, refreshHub, hubArticles, GITHUB_PUSH_DEFAULT, FLAG_GITHUB, _resetForTest };
    if (typeof window !== 'undefined') window.PublishMode = api;
    if (typeof globalThis !== 'undefined') globalThis.PublishMode = api;
})();
