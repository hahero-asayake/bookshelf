// SyncFailure — 保存 (同期) の失敗の種類と、利用者に見せる文言を決める1か所 (イシュー#603)。
//
// 保存先 (ハブ/GitHub/ローカル) への書き込みが失敗した時、状態バー・設定の同期欄・記事エディタの注意帯は
// すべてここで決めた文言を使う (失敗ごとに個別の文言を書かない)。文言は「何が起きたか＋次にどうすればよいか」
// (ui-standards FB-04)。retryable=true の種類だけ、アプリが自動で再試行する (js/bookshelf.js _runPendingSync)。
//   SyncFailure.classify(error, method) → { kind, retryable, reconnect, message, actionLabel }
//     message = 状態バーの文 / detail = 設定の「保存状態」の行に出す理由 (行のボタンの名前に合わせる。無い時は message を出す)
//   SyncFailure.writeReason(error, method)      利用者が押した書き込み (拡張を足すなど) が失敗した理由の1文 (イシュー#1208)
//   SyncFailure.RETRY_DELAYS_MS                 自動の再試行の間隔 (実測前の仮の値・ADR に記録)
//   SyncFailure.RETRYING_MESSAGE                自動の再試行の途中に出す文
//   SyncFailure.holdError(reason)               保存先へ書くのを止めている間の印のエラー (イシュー#639)
//   SyncFailure.holdPublishMessage(op)          止めている間に push・削除を止めた時の文
//   SyncFailure.loadFailure(method)             起動時の保存先 (ハブ/GitHub) からの読み込みが通信で失敗した時の種類と文 (イシュー#666)
(function () {
    'use strict';

    // 自動の再試行の間隔 (1回目の失敗の5秒後・その15秒後・その45秒後の3回)。実測前の仮の値。
    const RETRY_DELAYS_MS = [5000, 15000, 45000];
    const RETRYING_MESSAGE = '保存できていない変更を、自動で保存し直しています。';
    const PAGE_MOVED_MESSAGE = '別のタブで保存先が変わったため、保存を止めています。';
    // op＝止めた操作の名前 (push 済みの記事の削除も同じ所で止まる・イシュー#1022)
    const holdPublishMessage = (op) => `保存先とこの端末の両方が変わっているため、${op}を止めました。状態バーの「選ぶ」で使う内容を選んでから、もう一度${op}してください。`;

    // 保存先へ書くのを止めている間 (利用者が3択で選ぶまで書かない) の印。失敗とは別の名前1つにまとめ、
    // 止めている理由 (reason) で種類を分ける: 'load-conflict' = 読込時の3択 (イシュー#602)・'sync-conflict' = 書き込み時の3択 (イシュー#616)
    // 'unread' = 読込がまだ通っていない・'page-moved' = 別のタブで保存先が替わった・'empty-unconfirmed' = 空の保存先 (イシュー#1166)
    function holdError(reason) {
        // 利用者には出さない (出す文は classify の message)。page-moved だけは、失敗の文をそのまま出す所 (記事・読書ノート) が在るので文にする
        const e = new Error(reason === 'page-moved' ? PAGE_MOVED_MESSAGE : `sync hold: ${reason}`);
        e.name = 'SyncHoldError';
        e.reason = reason;
        return e;
    }

    function classify(error, method) {
        const name = (error && error.name) || '';
        // 止めている間は、直らない種類と同じく再試行せず、すぐ出す。hold=true は「選ぶ」で3択を開き直す印
        if (name === 'SyncHoldError') {
            // 保存の途中で保存先が空と分かった (通信の失敗の後など)。確認なしで初期化せず、起動の読込をやり直す (イシュー#1166)
            if (error.reason === 'empty-unconfirmed') {
                return { kind: 'empty-unconfirmed', retryable: false, reconnect: false, actionLabel: '確認',
                    message: '保存先にデータが見つからないため、保存を止めています。' };
            }
            // 起動の読込が1回も通っていない。見ていない中身を上書きしないよう書かずに止め、読込をやり直す。やり直しは保存の再試行と同じ間隔 (イシュー#1166)
            if (error.reason === 'unread') {
                return { kind: 'unread', retryable: true, reconnect: false, actionLabel: '確認',
                    message: '保存先をまだ読み込めていないため、保存を止めています。' };
            }
            if (error.reason === 'page-moved') {
                return { kind: 'page-moved', retryable: false, reconnect: false, actionLabel: '確認', message: PAGE_MOVED_MESSAGE };
            }
            if (error.reason === 'sync-conflict') {
                return { kind: 'sync-conflict', retryable: false, reconnect: false, hold: true, actionLabel: '選ぶ',
                    message: '別の端末で保存先が更新され、保存を止めました。「選ぶ」から選んでください。',
                    detail: '別の端末で保存先が更新されたため、保存を停止しています。' };
            }
            return { kind: 'load-conflict', retryable: false, reconnect: false, hold: true, actionLabel: '選ぶ',
                message: '保存先とこの端末の両方が変わり、保存を止めました。「選ぶ」から選んでください。',
                detail: '保存先とこの端末の両方が変わったため、保存を停止しています。' };
        }
        if (method === 'hub' && name === 'HubAuthError') {
            return { kind: 'auth', retryable: false, reconnect: true, actionLabel: 'ログインし直す',
                message: 'Asayake アカウントのログインが切れました。ログインし直してください。' };
        }
        if (method === 'github' && name === 'GitHubAuthError') {
            return { kind: 'auth', retryable: false, reconnect: true, actionLabel: '接続し直す',
                message: 'GitHub の接続が切れ、保存できませんでした。設定から接続し直してください。' };
        }
        if (method === 'hub' && name === 'HubQuotaError') {
            return { kind: 'quota', retryable: false, reconnect: false, actionLabel: '確認',
                message: 'Asayake アカウントの容量がいっぱいです。不要なデータを消してください。' };
        }
        if (method !== 'hub' && method !== 'github') {
            if (name === 'NotFoundError' || name === 'InvalidStateError') {
                return { kind: 'folder-missing', retryable: false, reconnect: true, actionLabel: '確認',
                    message: '保存先のフォルダが見つかりません。設定からフォルダを選び直してください。' };
            }
            if (name === 'NotAllowedError' || name === 'SecurityError') {
                return { kind: 'permission', retryable: false, reconnect: true, actionLabel: '確認',
                    message: 'フォルダに書き込めません。設定の「フォルダを選択」から許可してください。',
                    detail: 'フォルダに書き込めません。「フォルダを選択」から許可してください。' };
            }
            return { kind: 'write', retryable: true, reconnect: false, actionLabel: '確認',
                message: 'フォルダに保存できませんでした。続くときは設定からフォルダを選び直してください。' };
        }
        // 通信の失敗・時間切れ (js/storage-adapter.js の「通信がタイムアウトしました」)・サーバの失敗
        return { kind: 'network', retryable: true, reconnect: false, actionLabel: '確認',
            message: method === 'github'
                ? 'GitHub に保存できません。通信が戻ったら「再試行」を押してください。'
                : 'Asayake アカウントに保存できません。通信が戻ったら再試行してください。' };
    }

    // 利用者が押した書き込み (拡張を足すなど) が失敗した理由の1文 (イシュー#1208)。「〜できませんでした。」の後に続けて出す。
    // 自動で保存し直さない操作なので、「再試行」を案内する文は使わない。英語の例外の文は出さない
    function writeReason(error, method) {
        const name = (error && error.name) || '';
        const folder = method !== 'hub' && method !== 'github';
        if (folder && name === 'QuotaExceededError') return 'フォルダの空き容量が足りません。';
        const f = classify(error, method);
        if (f.kind === 'write') return 'フォルダに書き込めません。';
        if (f.kind === 'network') return method === 'github' ? 'GitHub に保存できません。' : 'Asayake アカウントに保存できません。';
        return f.message;
    }

    // 起動時の保存先からの読み込みが、ログイン切れ以外 (通信の失敗・時間切れ・サーバの失敗) で失敗した時 (イシュー#666)。
    // 状態バーの行と設定の同期欄に、この文と「再試行」(読み直す) を出す。ログイン切れの文はここで決めない (js/bookshelf.js の catch)
    function loadFailure(method) {
        return { kind: 'load-network', retryable: true, actionLabel: '再試行',
            message: method === 'github'
                ? 'GitHub から読み込めず、この端末の内容を表示しています。'
                : 'Asayake アカウントから読み込めず、この端末の内容を表示しています。' };
    }

    // E2E だけが待ち時間を短く差し替える (localStorage 'bookshelf.flag.syncRetryDelaysMs' = JSON の数値配列)
    function retryDelays() {
        try {
            const raw = localStorage.getItem('bookshelf.flag.syncRetryDelaysMs');
            const v = raw ? JSON.parse(raw) : null;
            if (Array.isArray(v) && v.length && v.every((n) => Number.isFinite(n) && n >= 0)) return v;
        } catch (_) { /* 既定へ */ }
        return RETRY_DELAYS_MS;
    }

    const api = { classify, writeReason, loadFailure, retryDelays, holdError, RETRY_DELAYS_MS, RETRYING_MESSAGE, PAGE_MOVED_MESSAGE, holdPublishMessage };
    if (typeof window !== 'undefined') window.SyncFailure = api;
    if (typeof globalThis !== 'undefined') globalThis.SyncFailure = api;
})();
