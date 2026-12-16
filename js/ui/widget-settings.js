// ホームのウィジェットの設定の宣言を整え、値を検める純関数 (イシュー#911)。DOM に触らない。
// 宣言の形: settings: { fields: [{ key, type, label, help?, ... }] }
//   type は3つだけ: 'number' (min・max・allowEmpty・emptyLabel・unit) ／ 'text' (maxLength) ／ 'shelves'
// 値は置いたウィジェットごとの config (home.widgets[i].config[key]) に持つ (ハヘロの決裁 Q2=案ア)。
// 本体の registry (js/dashboard.js) とプラグインの registerWidget (js/plugin-api.js) が同じ形を使う。
(function () {
    'use strict';

    const TYPES = ['number', 'text', 'shelves'];
    const KEY_RE = /^[A-Za-z0-9_]{1,40}$/;
    const TEXT_MAX_DEFAULT = 40;
    // 「すべての本」(isSpecial) は保存先ごとに internalId が違うので、固定の値で持つ
    const ALL_SHELF_KEY = 'all';

    const num = (v) => (typeof v === 'number' && Number.isFinite(v)) ? v : undefined;

    // 宣言を整える。知らない type・key の無い/不正な項目・同じ key の2つ目・label の無い項目は warn して落とす。
    // 全部落ちた・settings が無い → [] (＝設定なし。「…」に「設定」を出さない)
    function normalizeFields(settings, warn = (m) => console.warn(m), where = '') {
        if (!settings || typeof settings !== 'object') return [];
        const raw = Array.isArray(settings.fields) ? settings.fields : [];
        const out = [];
        const seen = new Set();
        const tag = where ? `[widget-settings ${where}]` : '[widget-settings]';
        for (const f of raw) {
            if (!f || typeof f !== 'object') { warn(`${tag} 項目が object ではないので落とします`); continue; }
            if (typeof f.key !== 'string' || !KEY_RE.test(f.key)) { warn(`${tag} key が無い・英数字と _ でない項目を落とします`); continue; }
            if (!TYPES.includes(f.type)) { warn(`${tag} "${f.key}": 知らない type "${f.type}" なので落とします`); continue; }
            if (seen.has(f.key)) { warn(`${tag} "${f.key}": 同じ key の2つ目を落とします`); continue; }
            if (typeof f.label !== 'string' || !f.label.trim()) { warn(`${tag} "${f.key}": label が無いので落とします`); continue; }
            seen.add(f.key);
            const n = { key: f.key, type: f.type, label: f.label.trim() };
            if (typeof f.help === 'string' && f.help.trim()) n.help = f.help.trim();
            if (f.type === 'number') {
                n.min = num(f.min); n.max = num(f.max);
                n.allowEmpty = f.allowEmpty === true;
                if (typeof f.emptyLabel === 'string') n.emptyLabel = f.emptyLabel;
                if (typeof f.unit === 'string') n.unit = f.unit;
            } else if (f.type === 'text') {
                const m = num(f.maxLength);
                n.maxLength = (m && m > 0) ? Math.floor(m) : TEXT_MAX_DEFAULT;
            }
            out.push(n);
        }
        return out;
    }

    // 値を検める。返り値 { ok, value, error }。ok=false の時は保存しない (error は画面に出す文)。
    // ctx.shelfKeys: 今ある本棚のキーの配列 (shelves の時だけ使う)
    function checkValue(field, raw, ctx = {}) {
        if (!field) return { ok: false, error: '項目がありません。' };
        if (field.type === 'number') {
            const s = (raw === null || raw === undefined) ? '' : String(raw).trim();
            if (s === '') {
                return field.allowEmpty ? { ok: true, value: null } : { ok: false, error: '数を入れてください。' };
            }
            if (!/^-?\d+$/.test(s)) return { ok: false, error: '整数で入れてください。' };
            const v = Number(s);
            if (field.min !== undefined && v < field.min) return { ok: false, error: `${field.min}以上で入れてください。` };
            if (field.max !== undefined && v > field.max) return { ok: false, error: `${field.max}以下で入れてください。` };
            return { ok: true, value: v };
        }
        if (field.type === 'text') {
            const s = (raw === null || raw === undefined) ? '' : String(raw).trim();
            const max = field.maxLength || TEXT_MAX_DEFAULT;
            if ([...s].length > max) return { ok: false, error: `${max}字までにしてください。` };
            return { ok: true, value: s };
        }
        if (field.type === 'shelves') {
            const list = Array.isArray(raw) ? raw : [];
            const have = Array.isArray(ctx.shelfKeys) ? new Set(ctx.shelfKeys) : null;
            const out = [];
            for (const k of list) {
                if (typeof k !== 'string' || !k) continue;
                if (have && !have.has(k)) continue;   // 今ある本棚に絞る (消えた本棚のキーは書く時に落とす)
                if (!out.includes(k)) out.push(k);
            }
            return { ok: true, value: out };
        }
        return { ok: false, error: '知らない種類の項目です。' };
    }

    // 本棚の安定キー。「すべての本」は固定の 'all'、他は internalId (無ければ id)
    function shelfKey(bs) {
        if (!bs) return '';
        if (bs.isSpecial) return ALL_SHELF_KEY;
        return bs.internalId || bs.id || '';
    }

    // 出す本棚を決める (本棚ハイライト)。ordered は木の順の本棚。selected が無い・空 → 全部。
    // 返り値 { list, missing }: missing=true は「選んだ本棚が1つも残っていない」(黙って全部に戻さない)
    function pickShelves(selected, ordered) {
        const all = Array.isArray(ordered) ? ordered : [];
        if (!Array.isArray(selected) || selected.length === 0) return { list: all, missing: false };
        const want = new Set(selected);
        const list = all.filter(bs => want.has(shelfKey(bs)));
        return { list, missing: list.length === 0 };
    }

    const api = { TYPES, ALL_SHELF_KEY, TEXT_MAX_DEFAULT, normalizeFields, checkValue, shelfKey, pickShelves };
    if (typeof window !== 'undefined') window.WidgetSettings = api;
    if (typeof globalThis !== 'undefined') globalThis.WidgetSettings = api;
})();
