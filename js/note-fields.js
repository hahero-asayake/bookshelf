// notes[asin] (notes.json の1冊分) の欄の扱いを1か所に置く (イシュー#853)。
//
// - 読み込みと保存は「知らない欄はそのまま通す」: 欄を知らない版が1回保存しただけで全冊分の欄が消える事を防ぐ
//   (hideMemo・hideDetailMemo もこれで保存先に残る)。
// - 日付の欄 ratedAt (★を付けた時刻)・memoAt (短文メモを最後に書いた時刻) は ISO 8601・UTC の文字列。
//   無い＝日付不明。持ち主 (rating／memo) が空の note に日付の欄は無い。既にある★・メモへ日付を入れない。
// - 日付を付ける・消すのは stamp() だけ (★・短文メモ・長文メモ・プラグインの updateNote の口はすべてここを通る)。
//   ★の付け直しでは動かさない・★を外すと消す (同じ起動の間に付け直したら元の時刻へ戻す)。
//   短文メモは本文が変わった時に付け直し、空にすると消す。プラグインは日付の欄を書けない (stripDates)。
// - 他の端末の中身を受ける時 (読み直し・合わせの反映) は keepLocalDates()、ハブの3方向の合わせは
//   日付を外して合わせてから attachMergedDates() で付け直す。日付だけが違う時は ratedAt は早い方・memoAt は遅い方。
// - readDate (利用者が手で入れた読了の日・イシュー#866) は暦の日 'YYYY-MM-DD'。合わせでは短文メモと同じ「利用者が入れた値」
//   (DATE_KEYS に入れない＝2台で別の日なら3択)。書く口は checkReadDate で検査し、★を外す・付ける時の扱いは stamp で決める。
//   readState は見る端末のその日の正午の時刻で返す (UTC より西の端末で前の日・前の年に数わらない)。プラグインは書けない。
(function () {
    const DATE_KEYS = ['ratedAt', 'memoAt'];
    // プラグインの updateNote が書けない欄 (合わせで付け直す DATE_KEYS とは別の並び)
    const PLUGIN_READONLY_KEYS = ['ratedAt', 'memoAt', 'readDate'];
    const READ_DATE_MIN = '1900-01-01';
    const OWNER = { ratedAt: 'rating', memoAt: 'memo' };
    // ★を外した時刻を同じ起動の間だけ覚える (asin → ratedAt)。保存しない
    const removedRatedAt = new Map();
    // READ でない本の★を外した時の readDate を同じ起動の間だけ覚える (asin → readDate)。保存しない
    const removedReadDate = new Map();
    // 暦の日の欄と値の行き来は BookManager の2つが唯一の正 (イシュー#631)。呼ぶ時に引く (読み込みの順に依らない)
    const bm = () => (typeof window !== 'undefined' && window.BookManager) ? window.BookManager.prototype : null;
    /** 'YYYY-MM-DD' の形で暦に在る日なら、その日の端末の0時 (ミリ秒)。違えば null */
    const dayMs = (v) => {
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !bm()) return null;
        return bm().dateInputToAcquiredTime(v);
    };

    const has = (n, k) => !!n && Object.prototype.hasOwnProperty.call(n, k);
    const ownerSet = (n, dk) => {
        const v = n ? n[OWNER[dk]] : undefined;
        return dk === 'ratedAt' ? (Number(v) || 0) > 0 : (typeof v === 'string' && v !== '');
    };
    // 日付を引き継げるか: ratedAt は「★を初めて付けた時刻」なので両方に★が在れば (付け直しでも) 引き継ぐ。
    // memoAt は「その本文を書いた時刻」なので本文が同じ時だけ引き継ぐ
    const sameOwner = (dk, a, b) => (dk === 'ratedAt'
        ? ownerSet(a, dk) && ownerSet(b, dk)
        : JSON.stringify(a ? a.memo : undefined) === JSON.stringify(b ? b.memo : undefined));
    const pickDate = (dk, a, b) => {
        if (!a) return b;
        if (!b) return a;
        // ratedAt は早い方・memoAt は遅い方 (ISO の UTC 文字列は字の並びで比べられる)
        return dk === 'ratedAt' ? (a <= b ? a : b) : (a >= b ? a : b);
    };

    const NoteFields = {
        DATE_KEYS,

        /** 読み込みの整形: 欄はすべて通し、memo・rating だけ既定値を入れる (hasDetailMemo は真の時だけ) */
        fromStored(n) {
            const src = (n && typeof n === 'object') ? n : {};
            const out = { ...src, memo: src.memo || '', rating: src.rating || 0 };
            if (!out.hasDetailMemo) delete out.hasDetailMemo;
            return out;
        },

        /** 保存の整形: 空の値 (''・0・false・null・undefined) を書かず、他の欄は並びも含めてそのまま通す。空なら null */
        toStored(n) {
            if (!n || typeof n !== 'object') return null;
            const out = {};
            Object.keys(n).forEach((k) => {
                const v = n[k];
                if (v === undefined || v === null || v === '' || v === false) return;
                if (v === 0 && (k === 'rating')) return;
                out[k] = v;
            });
            return Object.keys(out).length > 0 ? out : null;
        },

        /** プラグインから来た部分の更新から日付の欄を外す (本体だけが付ける) */
        stripDates(partial) {
            const p = { ...(partial || {}) };
            PLUGIN_READONLY_KEYS.forEach((k) => delete p[k]);
            return p;
        },

        /** readDate として読める値 ('YYYY-MM-DD' の形で暦に在る日) ならその字、違えば null。今日より後かは見ない */
        calendarDay(v) {
            return dayMs(v) !== null ? v : null;
        },

        /** 端末の暦の今日 'YYYY-MM-DD' (opt.now で固定できる) */
        today(opt = {}) {
            const b = bm();
            return b ? b.acquiredTimeToDateInput(opt.now !== undefined ? new Date(opt.now).getTime() : Date.now()) : '';
        },

        /**
         * 手で入れる読了の日を書く前の検査 (書く口はアプリの saveReadDate の1か所)。
         * null・'' は「消す」(読了の日は★を付けた日 → 不明の決まりへ戻る)。
         * @param {*} value 'YYYY-MM-DD' か null・''
         * @param {{read: boolean, now?: *}} opt read＝その本が読了か (readState で決める)
         * @returns {{ok: true, value: string|null} | {ok: false, reason: 'notRead'|'format'|'range'}}
         */
        checkReadDate(value, opt = {}) {
            if (value === null || value === undefined || value === '') return { ok: true, value: null };
            if (!opt.read) return { ok: false, reason: 'notRead' };
            if (NoteFields.calendarDay(value) === null) return { ok: false, reason: 'format' };
            if (value < READ_DATE_MIN || value > NoteFields.today(opt)) return { ok: false, reason: 'range' };
            return { ok: true, value };
        },

        /**
         * 手で入れる読了の日を notes に書く (検査つき・アプリの口 saveReadDate はこれを呼んで保存するだけ)。
         * 通らなければ notes を変えずに { ok:false, reason }。null・'' は欄ごと消す。消す物が無ければ note を作らない。
         * @param {object} notes userData.notes (書き換える)
         * @param {string} asin
         * @param {object|null} book 蔵書の1冊 (無ければ読了でない扱い＝書けない)
         * @param {*} value 'YYYY-MM-DD' か null・''
         * @param {{now?: *}} [opt]
         * @returns {{ok: true, readDate: string|null, changed: boolean} | {ok: false, reason: string}}
         */
        applyReadDate(notes, asin, book, value, opt = {}) {
            const note = (notes && notes[asin]) || null;
            const read = !!book && NoteFields.readState(book, note).read;
            const r = NoteFields.checkReadDate(value, { read, now: opt.now });
            if (!r.ok) return r;
            if (!note) {
                if (r.value === null) return { ok: true, readDate: null, changed: false };
                notes[asin] = { memo: '', rating: 0 };
            }
            const n = notes[asin];
            const before = n.readDate;
            if (r.value === null) delete n.readDate; else n.readDate = r.value;
            return { ok: true, readDate: r.value, changed: before !== n.readDate };
        },

        /**
         * 書き換える前の note と書き換えた後の note から、日付の欄を決めて next に書く (next を返す)。
         * @param {string} asin
         * @param {object|null} prev 書き換える前 (無ければ null)
         * @param {object} next 書き換えた後 (この中の ratedAt・memoAt を決め直す)
         * @param {{now?: Date|string|number}} [opt] 時刻 (試験で固定するため渡せる。既定は今)
         */
        stamp(asin, prev, next, opt = {}) {
            if (!next) return next;
            const nowIso = new Date(opt.now !== undefined ? opt.now : Date.now()).toISOString();
            const p = prev || {};
            // ★
            const pr = Number(p.rating) || 0;
            const nr = Number(next.rating) || 0;
            if (nr > 0) {
                if (pr > 0) {
                    if (p.ratedAt) next.ratedAt = p.ratedAt; else delete next.ratedAt; // 付け直しでは動かさない・不明は不明のまま
                } else {
                    next.ratedAt = removedRatedAt.get(asin) || nowIso;
                    removedRatedAt.delete(asin);
                }
            } else {
                if (pr > 0 && p.ratedAt) removedRatedAt.set(asin, p.ratedAt);
                delete next.ratedAt;
            }
            // 手で入れた読了の日 (イシュー#866)。READ の本は★を外しても読了のまま＝触らない。★の付け直しでも触らない
            if (opt.kindleRead === false) {
                if (pr > 0 && nr === 0) {
                    if (typeof p.readDate === 'string' && p.readDate !== '') removedReadDate.set(asin, p.readDate);
                    delete next.readDate;
                } else if (pr === 0 && nr > 0) {
                    const back = removedReadDate.get(asin);
                    removedReadDate.delete(asin);
                    if (back) next.readDate = back; else delete next.readDate; // 読了でない間に残っていた日は持ち越さない
                }
            }
            // 短文メモ
            const pm = typeof p.memo === 'string' ? p.memo : '';
            const nm = typeof next.memo === 'string' ? next.memo : '';
            if (nm === '') delete next.memoAt;
            else if (nm !== pm) next.memoAt = nowIso;
            else if (p.memoAt) next.memoAt = p.memoAt;
            else delete next.memoAt;
            return next;
        },

        /**
         * 他の端末の中身 (incoming) を受ける時に、手元 (local) の日付を残す。
         * 相手に日付が無く、両方に★が在る (ratedAt)・短文メモが同じ (memoAt) なら手元の日付を残す。
         * 両方に在れば ratedAt は早い方・memoAt は遅い方。当たらなければ相手の日付 (無ければ不明) のまま。incoming を書き換えて返す。
         */
        keepLocalDates(local, incoming) {
            if (!incoming || !local) return incoming;
            DATE_KEYS.forEach((dk) => {
                if (!ownerSet(incoming, dk)) { delete incoming[dk]; return; }
                if (!sameOwner(dk, local, incoming)) return;
                const d = pickDate(dk, incoming[dk], local[dk]);
                if (d) incoming[dk] = d;
            });
            return incoming;
        },

        /** notes.json の中身 ({notes:{...}}) から日付の欄を外した写しを返す (ハブの3方向の合わせ用) */
        withoutDates(doc) {
            if (!doc || typeof doc !== 'object' || !doc.notes || typeof doc.notes !== 'object') return doc;
            const notes = {};
            Object.keys(doc.notes).forEach((asin) => {
                const n = doc.notes[asin];
                if (n && typeof n === 'object' && !Array.isArray(n)) {
                    const c = { ...n };
                    DATE_KEYS.forEach((k) => delete c[k]);
                    notes[asin] = c;
                } else notes[asin] = n;
            });
            return { ...doc, notes };
        },

        /**
         * 日付を外して合わせた notes.json (merged) に、日付を付け直す。
         * 持ち主の値が合わせた値と同じ側 (手元・相手) の日付を採り、両方なら ratedAt は早い方・memoAt は遅い方。
         */
        attachMergedDates(merged, local, remote) {
            if (!merged || !merged.notes) return merged;
            const ln = (local && local.notes) || {};
            const rn = (remote && remote.notes) || {};
            Object.keys(merged.notes).forEach((asin) => {
                const m = merged.notes[asin];
                if (!m || typeof m !== 'object') return;
                DATE_KEYS.forEach((dk) => {
                    if (!ownerSet(m, dk)) return;
                    const from = (n) => (n && has(n, dk) && sameOwner(dk, n, m)) ? n[dk] : undefined;
                    const d = pickDate(dk, from(ln[asin]), from(rn[asin]));
                    if (d) m[dk] = d;
                });
            });
            return merged;
        },

        /**
         * 「読了」の決まり (1か所だけ)。読了＝★が1以上 または Kindle の readStatus が 'READ'。
         * 読了の日の優先: notes の readDate (手で入れた暦の日・形の合わない値は無い物) → ratedAt (★を初めて付けた時刻) → 不明。
         * Kindle の取込の acquiredTime (手に入れた日) は読了の日に使わない。読了でない本の日付は常に不明。
         * @param {object|null} book 蔵書の1冊 (readStatus を見る)
         * @param {object|null} note notes[asin]
         * @returns {{read: boolean, readAt: string|null, source: 'readDate'|'ratedAt'|null}}
         *   readAt は ISO 8601 の文字列 (無い＝不明)。readDate は見る端末のその日の正午の時刻で返す
         *   (new Date(readAt) の年・月・日が入れた日と合う)。source は readAt の出どころ (不明なら null)
         */
        readState(book, note) {
            const n = (note && typeof note === 'object') ? note : {};
            const b = (book && typeof book === 'object') ? book : {};
            const read = (Number(n.rating) || 0) > 0 || b.readStatus === 'READ';
            if (!read) return { read: false, readAt: null, source: null };
            const valid = (v) => typeof v === 'string' && v !== '' && !Number.isNaN(Date.parse(v));
            const ms = dayMs(n.readDate);
            if (ms !== null) {
                const noon = new Date(ms);
                noon.setHours(12, 0, 0, 0);
                return { read: true, readAt: noon.toISOString(), source: 'readDate' };
            }
            if ((Number(n.rating) || 0) > 0 && valid(n.ratedAt)) return { read: true, readAt: n.ratedAt, source: 'ratedAt' };
            return { read: true, readAt: null, source: null };
        },

        /**
         * ★を変えた時に「読了日も変わった」と知らせるか (イシュー#866・ハヘロ決裁 W2＝外した後に元に戻す付きで知らせる)。
         * 出すのは★の操作で読了日が無くなる時だけ:
         *   (a) 読了でなくなる (READ でない本の★を外す) → kind 'removed' (読了日も消えた)
         *   (b) 読了のまま日付が不明に戻る (READ の本で★を付けた日しか無い) → kind 'unknown'
         * 付け直し (★3→★5)・READ で手で入れた日が在る・日付不明の★を外す は読了日が変わらないので null。
         * @param {object|null} book 蔵書の1冊
         * @param {object|null} prevNote 書き換える前の note
         * @param {object|null} nextNote 書き換えた後の note
         * @returns {{kind: 'removed'|'unknown', day: string, label: string}|null}
         *   day は消えた読了日の端末の暦の日 'YYYY-MM-DD'、label は「2026年12月6日」
         */
        ratingChangeNotice(book, prevNote, nextNote) {
            const before = NoteFields.readState(book, prevNote);
            if (!before.readAt) return null;
            const after = NoteFields.readState(book, nextNote);
            if (after.read && after.readAt) return null;
            const d = new Date(before.readAt);
            const y = d.getFullYear(), m = d.getMonth() + 1, dd = d.getDate();
            const day = `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
            return { kind: after.read ? 'unknown' : 'removed', day, label: `${y}年${m}月${dd}日` };
        },

        /** 試験用: 同じ起動の間の覚えを消す */
        _resetSession() { removedRatedAt.clear(); removedReadDate.clear(); }
    };

    if (typeof window !== 'undefined') window.NoteFields = NoteFields;
})();
