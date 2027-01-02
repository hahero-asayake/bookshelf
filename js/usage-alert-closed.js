// UsageAlertClosed - 使用量の帯 (80%・95%・超過) を閉じた段階の控え (イシュー#1216・設計書24 の M-6 の U044b)。
// 端末にだけ持ち、保存先には送らない。同じ人で、閉じた段階以下なら出さない。80%を下回ったら忘れる。
// who は保存先の印 (SyncConfigManager.destinationKey)。利用者の名前とメールは入れない。ログアウトしても残す
(function () {
    const KEY = 'bookshelf_usageAlertClosed_v1';
    let memory = null; // 端末に書けない時だけ使う (このページの間だけ)

    const read = () => {
        if (memory) return memory;
        try {
            const v = JSON.parse(localStorage.getItem(KEY) || 'null');
            if (v && typeof v.who === 'string' && typeof v.rank === 'number') return v;
        } catch (e) { /* 壊れている・読めない */ }
        return null;
    };

    window.UsageAlertClosed = {
        KEY,
        /** 今の段階の帯を出すか。known = 使用量が分かっている (ログイン中で上限が0より大きい) */
        shows({ who, rank, known }) {
            const kept = read();
            const mine = !!kept && kept.who === who;
            if (rank > 0) return !(mine && rank <= kept.rank);
            if (known && mine) this.forget();
            return false;
        },
        close({ who, rank }) {
            memory = null;
            try { localStorage.setItem(KEY, JSON.stringify({ who, rank })); } catch (e) { memory = { who, rank }; }
        },
        forget() {
            memory = null;
            try { localStorage.removeItem(KEY); } catch (e) { /* 無効 */ }
        }
    };
})();
