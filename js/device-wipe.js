// DeviceWipe - この端末に残る物を全部消す (設定「同期」の「この端末のデータを消す」・イシュー#1228)。保存先の中身には触らない。
//
// 消すのは、印を書いて読み直した後の、アプリも拡張も動いていないページ (js/bookshelf.js の起動の入口)。動いているアプリの中で消すと、
// 裏の保存が空の蔵書を保存先へ送ったり、消した控えを書き戻したりする。途中で閉じても印が run のまま残り、次に開いた時に続きから消す。
// 印の at (端末の代) は、消した後も残す (人の中身ではない)。開いたままのほかのタブは、これが替わった事で「端末の物が消えた」と知り、
// 端末にも保存先にも書かなくなる (SyncConfigManager.pageMoved)。
// localStorage の鍵を選ぶのは js/device-keys.js の台帳。ここで直に触る鍵は、自分の印だけ
(function () {
    const DEVICE_WIPE_KEY = 'bookshelf_deviceWipe_v1';   // { v: 1, at: ミリ秒, state: 'run' | 'done' | 'failed', from?: 消す前の保存先の種類 }
    const WIPED_NOTICE_KEY = 'bookshelf_deviceWiped';    // sessionStorage: 読み直した後に1回だけ出す知らせ ('done' | 'failed')
    const LOCK = 'bookshelf-device-wipe';
    const COVER_CACHE = 'bookshelf-covers-v1';           // sw.js の COVER_CACHE
    const DATABASES = { 'bookshelf-art-ogp': 'art', 'bookshelf-sync': 'config' };
    const STEP_LIMIT_MS = 15000;                         // 1つの置き場の返事を待つ上限。超えたら失敗とみなす
    const HOME = '#/home';

    const read = () => { try { const v = JSON.parse(localStorage.getItem(DEVICE_WIPE_KEY) || 'null'); return v && v.at ? v : null; } catch (e) { return null; } };
    /** 書いて読み返す。同じに読めた時だけ true */
    const write = (v) => {
        try { localStorage.setItem(DEVICE_WIPE_KEY, JSON.stringify(v)); } catch (e) { return false; }
        const now = read();
        return !!now && now.at === v.at && now.state === v.state;
    };
    const sessionKeys = () => Object.keys(sessionStorage).filter((k) => k.startsWith('bookshelf'));
    const limit = (promise, ms, name) => {
        let timer;
        return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${name}: 返事が無い`)), ms); })]).finally(() => clearTimeout(timer));
    };

    // IndexedDB は、データベースごとでなく中身を空にする (ほかのタブが口を開いていると、データベースは消せずに待たされる)。
    // 無いデータベースは作らない: 中身の入れ物が無いまま作ると、次に使う時に壊れる
    const openIfExists = (name) => new Promise((resolve, reject) => {
        const req = indexedDB.open(name);
        let missing = false;
        req.onupgradeneeded = () => { missing = true; req.transaction.abort(); };
        req.onerror = (e) => { if (missing) { e.preventDefault(); resolve(null); } else reject(req.error); };
        req.onsuccess = () => resolve(req.result);
    });
    // run が返した要求の答えを返す。データベースか入れ物が無ければ 0
    async function inStore(name, mode, run) {
        const db = await openIfExists(name);
        if (!db) return 0;
        try {
            const store = DATABASES[name];
            if (!db.objectStoreNames.contains(store)) return 0;
            return await new Promise((resolve, reject) => {
                const tx = db.transaction(store, mode);
                const req = run(tx.objectStore(store));
                tx.oncomplete = () => resolve(req.result);
                tx.onerror = tx.onabort = () => reject(tx.error);
            });
        } finally { db.close(); }
    }
    const hasCaches = () => typeof caches !== 'undefined';
    const databases = () => (typeof indexedDB !== 'undefined' && indexedDB ? Object.keys(DATABASES) : []);

    // 表紙と IndexedDB を先に消す。ここで失敗したら例外で抜け、本や下書き (localStorage) には触らない
    async function sweep() {
        if (hasCaches()) await limit(caches.delete(COVER_CACHE), STEP_LIMIT_MS, COVER_CACHE);
        for (const name of databases()) await limit(inStore(name, 'readwrite', (s) => s.clear()), STEP_LIMIT_MS, name);
        window.DeviceKeys.wipe(DEVICE_WIPE_KEY);
        sessionKeys().forEach((k) => sessionStorage.removeItem(k));
    }
    // 残った物の名前。4つの置き場の全部を数え直す
    async function leftovers() {
        const left = window.DeviceKeys.ownKeys().filter((k) => k !== DEVICE_WIPE_KEY).concat(sessionKeys());
        if (hasCaches() && await limit(caches.has(COVER_CACHE), STEP_LIMIT_MS, COVER_CACHE)) left.push(COVER_CACHE);
        for (const name of databases()) if (await limit(inStore(name, 'readonly', (s) => s.count()), STEP_LIMIT_MS, name)) left.push(name);
        return left;
    }
    async function sweepUntilEmpty() {
        for (let i = 0; i < 2; i += 1) {
            try {
                await sweep();
                const left = await leftovers();
                if (!left.length) return true;
                console.warn('端末のデータが残りました:', left.length);
            } catch (e) { console.warn('端末のデータを消せませんでした:', e); }
        }
        return false;
    }

    const join = (parts) => parts.filter(Boolean).join('、');
    let leaving = false;

    window.DeviceWipe = {
        KEY: DEVICE_WIPE_KEY,

        /** 今の端末の代。消すたびに替わる。1回も消していなければ '' @returns {string} */
        turn() { const v = read(); return v ? String(v.at) : ''; },

        /** 消している途中か (起動の入口が、アプリを作る前に見る) */
        pending() { const v = read(); return !!v && v.state === 'run'; },

        /** 消すと決めた: 印だけを書く。書けなければ false (本や下書きは1つも消していない)。mark = 消す前の保存先の印 (種類だけを控える) */
        request(mark = null) {
            const v = { v: 1, at: Date.now(), state: 'run' };
            if (mark) v.from = `${mark.split(/[|:]/)[0]}|`;
            if (write(v)) return true;
            window.DeviceKeys.dropCopies(); // 空きが無い時: 取り直せる写しを先に外して、もう1回だけ書く
            return write(v);
        },

        /** 途中で止まった時の、消す前の保存先の種類。接続と端末の印だけが先に外れた端末でも、もう一度の箱で「元に戻せません」と言い切らないため */
        stoppedFrom() { const v = read(); return v && v.state === 'failed' && v.from ? v.from : null; },

        /** 消してから読み直す。印が run の時だけ、アプリを作る前のページで呼ぶ。2つのタブが同時に開いても、消すのは1つ */
        async resume() {
            const go = async () => {
                const v = read();
                if (!v || v.state !== 'run') return; // 待っている間に、ほかのタブが消し終えた
                const state = await sweepUntilEmpty() ? 'done' : 'failed';
                if (!write(state === 'done' ? { v: 1, at: v.at, state } : { ...v, state })) localStorage.removeItem(DEVICE_WIPE_KEY); // run を残さない (開くたびに消し続けるため)
                try { sessionStorage.setItem(WIPED_NOTICE_KEY, state); } catch (e) { /* 知らせが出ないだけ */ }
            };
            if (navigator.locks) await navigator.locks.request(LOCK, go); else await go();
            location.reload();
        },

        /** ほかのタブで消された: このページの書き込みを止めて読み直す (前の人の本が画面に残り続けないように)。
         *  writing = 保存先へ送っている途中の1本。切ると保存先に半端に残り得るので、終わるのを待つ
         * @param {{ writing?: Promise<any>, waitMs?: number }} [a] */
        async leave({ writing, waitMs = 10000 } = {}) {
            if (leaving) return;
            leaving = true;
            // 保存先の写し (VersionCache) と拡張は pageMoved を通らずに書くので、端末への書き込みそのものを塞ぐ
            const set = Storage.prototype.setItem;
            Storage.prototype.setItem = function (key, value) {
                if (this === localStorage && key !== DEVICE_WIPE_KEY && window.DeviceKeys.isOwn(String(key))) return;
                set.call(this, key, value);
            };
            await limit(Promise.resolve(writing), waitMs, '送っている途中の保存').catch((e) => console.warn(e));
            this.reloadHome();
        },

        /** ホームで開き直す (前の人の本や記事の番号が入った URL を残さない) */
        reloadHome() {
            history.replaceState(null, '', location.pathname + HOME);
            // 離れる時の保存と、ブラウザの「離れますか」を出さない (残す物が無い。断られると、前の人の画面が残る)
            window.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), true);
            location.reload();
        },

        /** 読み直した後に1回だけ出す知らせ @returns {'done'|'failed'|null} */
        takeNotice() {
            try { const s = sessionStorage.getItem(WIPED_NOTICE_KEY); sessionStorage.removeItem(WIPED_NOTICE_KEY); return s; } catch (e) { return null; }
        },

        /** 確かめる箱の字 (confirmDialog にそのまま渡す)。端末の状態で3つに分ける。
         *  method = つないでいる保存先 ('hub'|'github'|'local')。未設定は null / folder = フォルダの名前 / login・github = ログイン・GitHub の接続が在る /
         *  mark = 未設定の時の、前の保存先の印 (SyncConfigManager.deviceMark()。1回もつないでいなければ null) /
         *  counts = 端末に在る物の数 (_localCounts) / unsent = 届いていない物の数 (DeviceKeys.unsent)
         * @returns {{ title: string, message: string, okLabel: string, danger: boolean, boxClass: string }} */
        prompt({ method = null, folder = '', login = false, github = false, mark = null, counts = {}, unsent = {} } = {}) {
            const lines = [];
            const from = method || (!mark ? null : mark.startsWith('hub|') ? 'hub' : mark.startsWith('github|') ? 'github' : mark.startsWith('local') ? 'local' : 'unknown');
            const drafts = [unsent.memos > 0 && `読書ノート ${unsent.memos}件`, unsent.articles > 0 && `記事 ${unsent.articles}件`];
            if (method) {
                lines.push({ hub: 'Asayake アカウントのデータは残ります。', github: 'GitHub のデータは残ります。', local: folder ? `フォルダ「${folder}」のファイルは残ります。` : 'フォルダのファイルは残ります。' }[method]);
                const git = github || method === 'github';
                const link = method === 'local' ? (git ? ' GitHub とフォルダとの接続' : 'フォルダとの接続') : (git ? ' GitHub との接続' : '');
                const off = !link ? 'ログアウトし' : login ? `ログアウトして${link}も外し` : `${link.trim()}を外し`;
                lines.push(`${off}、初めて開いた時の状態に戻します。`);
            } else {
                const own = [counts.books > 0 && `本 ${counts.books}冊`, counts.shelves > 0 && `本棚 ${counts.shelves}個`, counts.notes > 0 && `ひとこと・評価 ${counts.notes}件`];
                const list = join(from ? own : own.concat(drafts));
                lines.push(list ? `${list}などを消します。` : '初めて開いた時の状態に戻します。');
                lines.push({
                    hub: 'ログアウトした Asayake アカウントのデータは残ります。\nアカウントを削除した時は、元に戻せません。',
                    github: 'GitHub のデータは残ります。', local: 'フォルダのファイルは残ります。', unknown: '前の保存先のデータは残ります。'
                }[from] || '保存先が未設定のため、元に戻せません。');
            }
            const waiting = from ? join([unsent.changed && '本や本棚の変更', ...drafts]) : '';
            if (waiting) lines.push(`まだ保存先に届いていない物は、元に戻せません：${waiting}`);
            if (!method && (counts.books > 0 || counts.shelves > 0 || counts.notes > 0)) lines.push('残す時は、先に「全データを書き出す」を使います。\n書き出しに入るのは、本・本棚・ひとこと・評価です。');
            if (unsent.others > 0) lines.push(`別のアカウントの、届いていない下書き ${unsent.others}件も消えます。`);
            if (!method && login) lines.push('ログアウトもします。');
            return { title: 'この端末のデータを消しますか？', message: lines.join('\n'), danger: true, okLabel: '消す', boxClass: 'cfm-destination' };
        }
    };
})();
