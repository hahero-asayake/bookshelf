// DeviceKeys - 端末 (localStorage) に置く鍵の台帳と、前の人の控えをよける・戻す仕組み (イシュー#1166)
//
// 同じ端末で別の Asayake アカウントに決まる時、まだ届いていない下書きや拡張の控えは前の人の物なので、消さず・渡さずに、前の保存先の印ごとの
// 1つの鍵 (bookshelf_shelved_v1:<印>) へ移す。同じ保存先に決まった時に戻す。いつ呼ぶかは js/bookshelf.js の _claimDevice の1か所。
//
// 台帳: 本体が localStorage に置く鍵は、全部ここに書く (漏れは tests/unit/device-keys-1166.test.js が落とす)。
//   content = 人の中身・まだ届いていない物 (よける) / device = 端末の好み / sync = 保存先・印・接続 / cache = 取り直せる写し /
//   addressed = 人の中身だが、鍵に保存先の印が入っていて、その保存先の時だけ読む物 (よけずに置いたままで、ほかの人に渡らない) /
//   data = 本・本棚・ひとこと・設定 (読込の場合分けが決める)
// 台帳に無い鍵 (拡張の鍵) は、中身も拡張の名前も知らずに、名前の頭 (決まった3つか、この端末で動かした拡張の id) と値の形だけで見分ける (kindOf)。
(function () {
    const SHELF_PREFIX = 'bookshelf_shelved_v1:';
    // 端末の content の鍵が、今どの保存先の人の物か。よけてから、端末の印 (virtualBookshelf_syncBase) が新しい保存先に替わるまでの間だけ在る
    const OWNER_KEY = 'bookshelf_keysOwner_v1';
    // この端末で動かした事の在る拡張の id。手引きの見本の鍵「<拡張の id>:<名前>」を見分けるのに使う
    const PLUGIN_IDS_KEY = 'bookshelf_pluginIds_v1';

    const LEDGER = [
        { prefix: 'bookshelf_art_draft_', kind: 'content' },
        { prefix: 'bookshelf_memo_draft_', kind: 'addressed' }, // 読書ノートの書きかけ: <本の番号>@<保存先の印>
        // 届いていない削除は、前の保存先あての命令。戻す時は捨てる (どの版を消すつもりだったかが残っていないので、作り直された物を消し得る)
        { key: 'virtualBookshelf_pendingShelfDeletes', kind: 'content', order: true },
        { key: 'virtualBookshelf_userData', kind: 'data' },
        { key: 'virtualBookshelf_library', kind: 'data' },
        { key: 'bookshelf_sync', kind: 'sync' },
        { key: 'bookshelf_syncPrev', kind: 'sync' },
        { key: 'virtualBookshelf_syncBase', kind: 'sync' },
        { key: 'virtualBookshelf_syncConflict', kind: 'sync' },
        { key: 'virtualBookshelf_pendingSync', kind: 'sync' },
        { prefix: SHELF_PREFIX, kind: 'sync' },
        { key: OWNER_KEY, kind: 'sync' },
        { key: 'bookshelf_deviceWipe_v1', kind: 'sync' }, // 「この端末のデータを消す」の印と、消した代 (js/device-wipe.js)
        { prefix: 'virtualBookshelf_hubEtagCache_', kind: 'cache' },
        { prefix: 'virtualBookshelf_ghShaCache_', kind: 'cache' },
        { key: 'bookshelf_iconCacheV2_lucide1720', kind: 'cache' },
        { key: 'pluginContribCacheV1', kind: 'cache' },
        { key: 'bookshelf_homeReserve_v1', kind: 'cache' },
        { key: 'bookshelf_bootLook_v1', kind: 'cache' },
        { key: 'bookshelf_errReport_v1', kind: 'cache' },
        { key: 'virtualBookshelf_deviceSettings', kind: 'device' },
        { key: 'bookshelf.palette.recent', kind: 'device' },
        { key: 'bookshelf_iconPickerRecent_v1', kind: 'device' },
        { key: 'bookshelf_treeExpanded_v1', kind: 'device' },
        { key: 'bookshelf_art_list_sort', kind: 'device' },
        { key: 'bookshelf_art_list_sort_dirs', kind: 'device' },
        { key: 'bookshelf_art_drawer_collapsed', kind: 'device' },
        { key: 'bookshelf_headerIconOverrides_v1', kind: 'device' },
        { key: 'headerLayoutV8', kind: 'device' },
        { key: 'pluginOrderV1', kind: 'device' },
        { key: PLUGIN_IDS_KEY, kind: 'device' },
        { key: 'bookshelf_import_setup', kind: 'device' },
        { key: 'bookshelf_errReportOff', kind: 'device' },
        { key: 'bookshelf_usageAlertClosed_v1', kind: 'device' }, // 使用量の帯を閉じた段階 (js/usage-alert-closed.js)
        { prefix: 'bookshelf.flag.', kind: 'device' },
        { key: 'navShadow', kind: 'device' }
    ];
    const OTHERS = /^(virtualBookshelf|bookshelf|plugin-)/; // この頭で始まらない鍵は、同じ配信元のほかのアプリの物かもしれないので触らない
    const SWITCH = /^(0|1|true|false|)$/;                    // 値が切り替えだけの物は、端末の好み (配色など)

    const entryOf = (key) => LEDGER.find((e) => e.key === key) || LEDGER.find((e) => e.prefix && key.startsWith(e.prefix)) || null;
    const read = (key) => { try { return localStorage.getItem(key); } catch (e) { return null; } };
    const remove = (key) => { try { localStorage.removeItem(key); } catch (e) { /* 無効 */ } };
    /** 書いて読み返す。同じに読めた時だけ true (書けなければ前の値のまま) */
    const write = (key, value) => { try { localStorage.setItem(key, value); return localStorage.getItem(key) === value; } catch (e) { return false; } };
    const allKeys = () => { try { return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)); } catch (e) { return []; } };
    const pluginIds = () => { try { const v = JSON.parse(read(PLUGIN_IDS_KEY) || '[]'); return Array.isArray(v) ? v.filter((id) => typeof id === 'string' && id) : []; } catch (e) { return []; } };
    // 鍵が「<拡張の id><区切り>…」か。区切りまで見る (id が別の名前の頭と重なる時に取り違えない)
    const isPluginKey = (key) => pluginIds().some((id) => key.startsWith(id) && /^[:._-]/.test(key.slice(id.length)));
    // この本体か拡張の鍵か (kindOf と違い、値が切り替えだけの拡張の鍵も含む)
    const isOwn = (key) => !!entryOf(key) || OTHERS.test(key) || isPluginKey(key);
    const ART_DRAFT = 'bookshelf_art_draft_', MEMO_DRAFT = 'bookshelf_memo_draft_';
    const isOrder = (key) => !!(entryOf(key) || {}).order;

    class DeviceKeys {
        /** 鍵の分け。本体の鍵でも拡張の中身でもない物は null (触らない)
         * @returns {'content'|'addressed'|'data'|'sync'|'cache'|'device'|null} */
        static kindOf(key, value) {
            const e = entryOf(key);
            if (e) return e.kind;
            return (OTHERS.test(key) || isPluginKey(key)) && !SWITCH.test(String(value == null ? '' : value)) ? 'content' : null;
        }

        /** この端末で動かした拡張の id を覚える (js/plugin-loader.js が、拡張を動かす直前に呼ぶ)。外した後も控えが残り得るので消さない */
        static rememberPlugin(id) {
            const ids = pluginIds();
            if (typeof id === 'string' && id && !ids.includes(id)) write(PLUGIN_IDS_KEY, JSON.stringify([...ids, id]));
        }

        static contentKeys() { return allKeys().filter((k) => DeviceKeys.kindOf(k, read(k)) === 'content'); }

        // これからよける鍵と、その持ち主の印。無ければ null。
        //   to = 決まる保存先の印 / mark = 端末の印 (無ければ null) / shelve = よける保存先か (Asayake アカウントだけ) /
        //   accepted = 中身の無いアカウントに入れると本人が箱で答えた。前が GitHub・フォルダなら本人の引っ越しなので、届いていない削除だけをよける
        //   keep = このページで書いた鍵 (保存先を切り替えた後に書いた物なので、前の人の物ではない)
        static _toShelve({ to, mark, shelve, accepted = false, keep = [] }) {
            const from = read(OWNER_KEY) || mark;
            if (!shelve || !from || from === to) return null;
            const moves = accepted && !from.startsWith('hub|');
            return { from, keys: DeviceKeys.contentKeys().filter((k) => !keep.includes(k) && (!moves || isOrder(k))) };
        }

        /** よける物がまだ端末に残っているか (前の人の控えを、読んだり送ったりしてはいけない間) */
        static unclaimed(a) {
            const s = DeviceKeys._toShelve(a);
            return !!s && s.keys.length > 0;
        }

        /** 保存先が to に決まった: 前の人の控えをよけ、to の人の控えが在れば戻す。
         *  よけられなかった時 (容量がいっぱいなど) は、1つも動かさずに false を返す
         * @param {{ to: string, mark: string|null, shelve: boolean, accepted?: boolean, keep?: string[] }} a
         * @returns {boolean} */
        static claim(a) {
            const s = DeviceKeys._toShelve(a);
            if (s) {
                if (s.keys.length && !DeviceKeys._putAway(s.from, s.keys)) return false;
                s.keys.forEach(remove);
            }
            if (s || (read(OWNER_KEY) !== null && read(OWNER_KEY) !== a.to)) write(OWNER_KEY, a.to);
            DeviceKeys._bringBack(a.to);
            if (a.mark === a.to && read(OWNER_KEY) === a.to) remove(OWNER_KEY); // 端末の印が追いついた
            return true;
        }

        /** 印 target の人のよけた控えを消す (アカウントを削除した時) */
        static discard(target) { remove(SHELF_PREFIX + target); }

        // ===== この端末のデータを消す (イシュー#1228・js/device-wipe.js) =====

        static isOwn(key) { return isOwn(key); }

        /** 端末に在る、この本体と拡張の鍵の全部。同じ配信元のほかのアプリの鍵は入らない */
        static ownKeys() { return allKeys().filter(isOwn); }

        /** この本体と拡張の鍵を、keep を除いて全部外す。外せない鍵が在れば例外のまま返す (途中で止まる)。
         *  接続の設定を最初に外す = 途中で止まっても、残りの物がどこへも送られない。拡張の id の控えは最後 = それまで拡張の鍵を見分けられる */
        static wipe(keep) {
            const order = (k) => (k === 'bookshelf_sync' ? 0 : k === PLUGIN_IDS_KEY ? 3 : (entryOf(k) || {}).kind === 'sync' ? 1 : 2);
            DeviceKeys.ownKeys().filter((k) => k !== keep).sort((a, b) => order(a) - order(b)).forEach((key) => localStorage.removeItem(key));
        }

        /** 取り直せる保存先の写しだけを外して、空きを作る */
        static dropCopies() { allKeys().filter((k) => /^virtualBookshelf_(hubEtagCache|ghShaCache)_/.test(k)).forEach(remove); }

        /** 保存先に届いていない物の数。本・本棚・ひとことは印が1つだけなので、在るかどうかだけ。
         *  here = この人の物とみなす保存先の印 (読書ノートの書きかけは、鍵に保存先の印が入っている)。others = それ以外の保存先の人の下書きの数
         * @param {string[]} here @returns {{ changed: boolean, memos: number, articles: number, others: number }} */
        static unsent(here) {
            const keys = allKeys();
            const mine = (k) => here.includes(k.slice(k.indexOf('@') + 1));
            const memos = keys.filter((k) => k.startsWith(MEMO_DRAFT));
            const shelved = keys.filter((k) => k.startsWith(SHELF_PREFIX)).map((k) => DeviceKeys._shelf(k.slice(SHELF_PREFIX.length)))
                .reduce((n, s) => n + Object.keys(s.items).concat(s.more.map((m) => m.key)).filter((k) => k === '' || k.startsWith(ART_DRAFT)).length, 0);
            return {
                changed: ['virtualBookshelf_pendingSync', 'virtualBookshelf_syncConflict', 'virtualBookshelf_pendingShelfDeletes'].some((k) => read(k) !== null),
                memos: memos.filter(mine).length,
                articles: keys.filter((k) => k.startsWith(ART_DRAFT)).length,
                others: shelved + memos.filter((k) => !mine(k)).length
            };
        }

        // よけた控え: { v: 1, at, items: { <元の鍵>: <元の値> }, more: [{ key, value, at }] }。
        // more は、同じ鍵の違う中身が先に在った時の、前の中身 (捨てない)
        static _shelf(target) {
            const raw = read(SHELF_PREFIX + target);
            if (raw === null) return null;
            let s = null;
            try { s = JSON.parse(raw); } catch (e) { s = null; }
            if (!s || typeof s !== 'object' || !s.items || typeof s.items !== 'object') return { v: 1, at: 0, items: {}, more: [{ key: '', value: raw, at: 0 }] };
            return { v: 1, at: s.at || 0, items: { ...s.items }, more: Array.isArray(s.more) ? [...s.more] : [] };
        }

        static _putAway(target, keys) {
            const s = DeviceKeys._shelf(target) || { v: 1, at: 0, items: {}, more: [] };
            for (const k of keys) {
                const value = read(k);
                if (Object.hasOwn(s.items, k) && s.items[k] !== value) s.more.push({ key: k, value: s.items[k], at: s.at });
                s.items[k] = value;
            }
            s.at = Date.now();
            return write(SHELF_PREFIX + target, JSON.stringify(s));
        }

        // 元の鍵が空いている物だけを戻す。違う中身が在る物は、上書きせずに控えに残す
        static _bringBack(target) {
            const s = DeviceKeys._shelf(target);
            if (!s) return;
            for (const [k, value] of Object.entries(s.items)) {
                const now = read(k);
                if (isOrder(k) || now === value || (now === null && write(k, value))) delete s.items[k];
            }
            s.more = s.more.filter((m) => !isOrder(m.key));
            if (!Object.keys(s.items).length && !s.more.length) remove(SHELF_PREFIX + target);
            else write(SHELF_PREFIX + target, JSON.stringify(s));
        }
    }

    DeviceKeys.LEDGER = LEDGER;
    DeviceKeys.SHELF_PREFIX = SHELF_PREFIX;
    DeviceKeys.OWNER_KEY = OWNER_KEY;
    window.DeviceKeys = DeviceKeys;
})();
