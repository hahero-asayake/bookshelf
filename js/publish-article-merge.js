// PublishArticleMerge - 記事の3方向の合わせ (イシュー#778 案C)
//
// 2台で同じ記事を書いてぶつかった時に、保存を止めずに両方の書いた分を残すための純関数。
// 共通の元 (base)・この端末 (local)・保存先 (remote) の3つの記事の配列を受け、
//   段1 記事の一覧 (id ごと) → 段2 記事の中 (項目ごと) → 段3 文章ブロックの中 (段落ごと)
// の順に合わせる。合わせられなかった所 (同じ項目・同じ段落・同じ本/本棚を両方が別の値にした) は
// 結果には保存先の値を置き、conflicts に「この端末の中身」と「保存先の中身」を残す。
// 残し方 (案ア＝この端末の文を別の記事として残す・2026-11-29 ハヘロ決裁) は keepLocalVersions。
//
// 決まり:
// - DOM・storage・時刻・乱数に触らない。新しい id・時刻・題の時刻表記は呼び手が渡す。
// - 知らない項目は落とさない (片方だけが変えた→その値／両方→保存先)。
// - 「同じか」はキーの並びに依らない比較で見る。結果のキーの並びは保存先を土台にする。
// - 時刻 (updatedAt) は判定に使わない。
(function () {
    'use strict';

    const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

    // キーの並びに依らない文字列化 (undefined の項目は無いものと同じ)
    function canon(v) {
        if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
        if (isObj(v)) {
            return '{' + Object.keys(v).filter((k) => v[k] !== undefined).sort()
                .map((k) => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
        }
        return v === undefined ? 'null' : JSON.stringify(v);
    }
    const same = (a, b) => canon(a) === canon(b);
    const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

    // 項目1つの3方向。conflict=true は「両方が別の値に変えた」(値は保存先)
    function pick3(b, l, r) {
        if (same(l, r)) return { v: r, conflict: false };
        if (same(b, l)) return { v: r, conflict: false };
        if (same(b, r)) return { v: l, conflict: false };
        return { v: r, conflict: true };
    }

    // ぶつかりにする項目 (段2)。ほかは片方だけ→その値／両方→保存先 (ぶつかりにしない)
    const CONFLICT_FIELDS = new Set(['title', 'sourceShelfId', 'adTag', 'slug']);
    const CONFLICT_THEME = new Set(['layout', 'color']);
    // 公開の記録用の項目。updatedAt を決める時に中身の比較から外す
    const RECORD_FIELDS = ['publicId', 'lastBuiltAt', 'ogHash', 'updatedAt', 'mergeNote'];
    const PARA_LIMIT = 40000;

    function tagKey(tag) {
        const S = globalThis.PublishArticleStore;
        if (S && typeof S.normalizeTagKey === 'function') return S.normalizeTagKey(tag);
        const s = String(tag == null ? '' : tag).trim();
        return (typeof s.normalize === 'function' ? s.normalize('NFKC') : s).toLowerCase();
    }

    // 列の要素に照合のキーを付ける。id が無い・重なった古いデータでも例外にしない
    // (無い→位置で '\u0000noid:<i>'・重なり→2つ目から '<id>#<n>')
    function keyed(list) {
        const out = [];
        const seen = new Map();
        (Array.isArray(list) ? list : []).forEach((item, i) => {
            if (!item || typeof item !== 'object') return;
            const id = item.id;
            let key;
            if (id === undefined || id === null || id === '') key = '\u0000noid:' + i;
            else {
                const n = seen.get(id) || 0;
                seen.set(id, n + 1);
                key = n === 0 ? String(id) : String(id) + '#' + n;
            }
            out.push({ key, item });
        });
        return out;
    }

    // id の列の合わせ (§3-4)。keep＝結果に入るキーの集合
    function mergeOrder(bKeys, lKeys, rKeys, keep) {
        const inBase = new Set(bKeys);
        const inAll = new Set(bKeys.filter((k) => lKeys.includes(k) && rKeys.includes(k)));
        const ob = bKeys.filter((k) => inAll.has(k));
        const ol = lKeys.filter((k) => inAll.has(k));
        const or = rKeys.filter((k) => inAll.has(k));
        const localMoved = !same(ol, ob);
        const remoteMoved = !same(or, ob);
        const base = (localMoved && !remoteMoved) ? lKeys : rKeys;
        const bothMoved = localMoved && remoteMoved && !same(ol, or);
        const result = base.filter((k) => keep.has(k));
        const placed = new Set(result);
        const insertFrom = (owner) => {
            owner.forEach((k, idx) => {
                if (placed.has(k) || !keep.has(k)) return;
                let pos = 0;
                for (let j = idx - 1; j >= 0; j--) {
                    const at = result.indexOf(owner[j]);
                    if (at >= 0) { pos = at + 1; break; }
                }
                // 同じ位置に他方が足した分の後ろへ (保存先の分→手元の分)
                while (pos < result.length && !inBase.has(result[pos]) && !owner.includes(result[pos])) pos++;
                result.splice(pos, 0, k);
                placed.add(k);
            });
        };
        insertFrom(rKeys);
        insertFrom(lKeys);
        return { order: result, bothMoved };
    }

    // ---- 段3 文章ブロックの中 (段落ごと) ----
    const SEP_RE = /(\r?\n[ \t]*\r?\n(?:[ \t]*\r?\n)*)/;
    function splitParas(md) {
        if (md === null || md === undefined || md === '') return [];
        const parts = String(md == null ? '' : md).split(SEP_RE);
        const paras = [];
        for (let i = 0; i < parts.length; i += 2) paras.push({ text: parts[i], sep: parts[i + 1] || '' });
        return paras;
    }
    function joinParas(paras) {
        return paras.map((p, i) => p.text + (i < paras.length - 1 ? (p.sep || '\n\n') : p.sep)).join('');
    }
    // ぶつかりの記録用: 区間の文 (最後の区切りは付けない)
    function joinBare(paras) {
        return joinParas(paras.map((p, i) => (i === paras.length - 1 ? { text: p.text, sep: '' } : p)));
    }
    // 最長共通部分列の対 (a の位置→b の位置)
    function lcsMap(a, b) {
        const n = a.length; const m = b.length;
        const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
        for (let i = n - 1; i >= 0; i--) {
            for (let j = m - 1; j >= 0; j--) {
                dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
            }
        }
        const map = new Map();
        let i = 0; let j = 0;
        while (i < n && j < m) {
            if (a[i] === b[j]) { map.set(i, j); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) i++; else j++;
        }
        return map;
    }

    // mergeText(baseMd, localMd, remoteMd) → { text, conflicts:[{index,count,local,remote}], whole }
    // whole=true は段落へ降りずに文全体でぶつかった (大きすぎる文章)
    function mergeText(baseMd, localMd, remoteMd) {
        const b = baseMd == null ? '' : String(baseMd);
        const l = localMd == null ? '' : String(localMd);
        const r = remoteMd == null ? '' : String(remoteMd);
        if (l === r || b === l) return { text: r, conflicts: [], whole: false };
        if (b === r) return { text: l, conflicts: [], whole: false };
        const B = splitParas(b); const L = splitParas(l); const R = splitParas(r);
        if (B.length * L.length > PARA_LIMIT || B.length * R.length > PARA_LIMIT) {
            return { text: r, conflicts: [{ index: 0, count: R.length, local: l, remote: r }], whole: true };
        }
        const bt = B.map((p) => p.text); const lt = L.map((p) => p.text); const rt = R.map((p) => p.text);
        const mL = lcsMap(bt, lt); const mR = lcsMap(bt, rt);
        const anchors = [];
        let lastL = -1; let lastR = -1;
        for (let i = 0; i < bt.length; i++) {
            if (mL.has(i) && mR.has(i) && mL.get(i) > lastL && mR.get(i) > lastR) {
                anchors.push([i, mL.get(i), mR.get(i)]);
                lastL = mL.get(i); lastR = mR.get(i);
            }
        }
        anchors.push([bt.length, lt.length, rt.length]);
        const out = []; const conflicts = [];
        const texts = (arr) => arr.map((p) => p.text);
        let pb = -1; let pl = -1; let pr = -1;
        for (const [ib, il, ir] of anchors) {
            const bR = B.slice(pb + 1, ib); const lR = L.slice(pl + 1, il); const rR = R.slice(pr + 1, ir);
            const bs = texts(bR); const ls = texts(lR); const rs = texts(rR);
            if (same(ls, rs) || same(ls, bs)) out.push(...rR);
            else if (same(rs, bs)) out.push(...lR);
            else if (bR.length === 0) out.push(...rR, ...lR); // 同じ位置に両方が足した
            else if (lR.length === 0) out.push(...rR); // この端末が消し、保存先が直した→直した方
            else if (rR.length === 0) out.push(...lR); // 保存先が消し、この端末が直した→直した方
            else if (bR.length === lR.length && lR.length === rR.length) {
                // 段落の数が3者で同じ区間は位置ごとに合わせる (隣り合う段落を別々に直した時にぶつけない)
                for (let j = 0; j < rR.length; j++) {
                    const bj = bR[j].text; const lj = lR[j].text; const rj = rR[j].text;
                    if (lj === rj || lj === bj) out.push(rR[j]);
                    else if (rj === bj) out.push({ text: lj, sep: rR[j].sep });
                    else {
                        conflicts.push({ index: out.length, count: 1, local: lj, remote: rj });
                        out.push(rR[j]);
                    }
                }
            } else {
                conflicts.push({ index: out.length, count: rR.length, local: joinBare(lR), remote: joinBare(rR) });
                out.push(...rR);
            }
            if (ir < R.length) out.push(R[ir]);
            pb = ib; pl = il; pr = ir;
        }
        return { text: joinParas(out), conflicts, whole: false };
    }

    // ---- ブロック・配置 ----
    // 汎用: オブジェクトの項目ごとの3方向 (skip のキーは呼び手が決める)
    function mergeObj(b, l, r, { skip = new Set(), onConflict } = {}) {
        const bo = isObj(b) ? b : {}; const lo = isObj(l) ? l : {}; const ro = isObj(r) ? r : {};
        const keys = [...Object.keys(ro)];
        for (const k of Object.keys(lo)) if (!keys.includes(k)) keys.push(k);
        for (const k of Object.keys(bo)) if (!keys.includes(k)) keys.push(k);
        const out = {};
        for (const k of keys) {
            if (skip.has(k)) continue;
            const p = pick3(bo[k], lo[k], ro[k]);
            if (p.conflict && onConflict) onConflict(k, lo[k], ro[k]);
            if (p.v !== undefined) out[k] = clone(p.v);
        }
        return out;
    }

    // 削除×変更は変更を残す・片方だけが足した物は採る、の id ごとの表 (§3-1・§3-3 共通)
    function mergeKeyedList(bList, lList, rList, mergeOne, onKept) {
        const B = keyed(bList); const L = keyed(lList); const R = keyed(rList);
        const bm = new Map(B.map((e) => [e.key, e.item]));
        const lm = new Map(L.map((e) => [e.key, e.item]));
        const rm = new Map(R.map((e) => [e.key, e.item]));
        const keys = [];
        for (const e of [...R, ...L, ...B]) if (!keys.includes(e.key)) keys.push(e.key);
        const picked = new Map();
        for (const k of keys) {
            const b = bm.get(k); const l = lm.get(k); const r = rm.get(k);
            if (b === undefined) {
                if (l !== undefined && r !== undefined) picked.set(k, same(l, r) ? clone(r) : mergeOne(null, l, r, k));
                else if (l !== undefined) picked.set(k, clone(l));
                else if (r !== undefined) picked.set(k, clone(r));
            } else if (l !== undefined && r !== undefined) {
                picked.set(k, mergeOne(b, l, r, k));
            } else if (l !== undefined) {
                if (!same(b, l)) { picked.set(k, clone(l)); if (onKept) onKept('keptLocalEdit', l); }
            } else if (r !== undefined) {
                if (!same(b, r)) { picked.set(k, clone(r)); if (onKept) onKept('keptRemoteEdit', r); }
            }
        }
        const keep = new Set(picked.keys());
        const { order, bothMoved } = mergeOrder(B.map((e) => e.key), L.map((e) => e.key), R.map((e) => e.key), keep);
        return { list: order.map((k) => picked.get(k)), keys: order, bothMoved, rKeys: R.map((e) => e.key) };
    }

    function mergeItems(b, l, r, blockId, push) {
        const res = mergeKeyedList(b, l, r, (bi, li, ri) => {
            const out = mergeObj(bi, li, ri, {
                skip: new Set(['show', 'order']),
                onConflict: (k) => { if (k === 'asin') push({ kind: 'item', blockId, itemId: ri.id }, clone(li), clone(ri)); },
            });
            const show = mergeObj(bi && bi.show, li && li.show, ri && ri.show);
            if ((bi && bi.show) || (li && li.show) || (ri && ri.show)) out.show = show;
            if (ri && ri.order !== undefined) out.order = ri.order;
            return out;
        });
        // 並びが保存先と同じなら order は保存先のまま。変わったら並びの順で 0 から振り直す
        if (!same(res.keys, res.rKeys)) res.list.forEach((it, i) => { it.order = i; });
        return res.list;
    }

    function mergeBlock(b, l, r, push) {
        if (same(l, r)) return clone(r);
        if (b && same(b, l)) return clone(r);
        if (b && same(b, r)) return clone(l);
        const types = [b && b.type, l.type, r.type].filter((t) => t !== undefined && t !== null);
        if (new Set(types).size > 1) {
            push({ kind: 'block', blockId: r.id }, clone(l), clone(r));
            return clone(r);
        }
        if (r.type === 'text') {
            const out = mergeObj(b, l, r, { skip: new Set(['markdown']) });
            const t = mergeText(b ? b.markdown : '', l.markdown, r.markdown);
            if (t.whole) push({ kind: 'block', blockId: r.id }, clone(l), clone(r));
            else for (const c of t.conflicts) push({ kind: 'paragraph', blockId: r.id, index: c.index, count: c.count }, c.local, c.remote);
            out.markdown = t.text;
            return out;
        }
        if (r.type === 'book') {
            const out = mergeObj(b, l, r, {
                skip: new Set(['show']),
                onConflict: (k) => { if (k === 'asin') push({ kind: 'block', blockId: r.id }, clone(l), clone(r)); },
            });
            if ((b && b.show) || l.show || r.show) out.show = mergeObj(b && b.show, l.show, r.show);
            return out;
        }
        if (r.type === 'shelf') {
            const out = mergeObj(b, l, r, {
                skip: new Set(['items']),
                onConflict: (k) => { if (k === 'shelfId') push({ kind: 'block', blockId: r.id }, clone(l), clone(r)); },
            });
            out.items = mergeItems(b && b.items, l.items, r.items, r.id, push);
            return out;
        }
        // 知らない種類: ブロック全体を1つの値として比べる (ここに来るのは両方が別の中身にした時)
        push({ kind: 'block', blockId: r.id }, clone(l), clone(r));
        return clone(r);
    }

    function mergeTags(b, l, r) {
        const bk = new Set((Array.isArray(b) ? b : []).map(tagKey));
        const lk = new Set((Array.isArray(l) ? l : []).map(tagKey));
        const rk = new Set((Array.isArray(r) ? r : []).map(tagKey));
        const out = []; const seen = new Set();
        for (const t of (Array.isArray(r) ? r : [])) {
            const k = tagKey(t);
            if (seen.has(k) || (bk.has(k) && !lk.has(k))) continue; // この端末が消した
            seen.add(k); out.push(t);
        }
        for (const t of (Array.isArray(l) ? l : [])) {
            const k = tagKey(t);
            if (seen.has(k) || rk.has(k) || bk.has(k)) continue; // 保存先が消した・既に在る
            seen.add(k); out.push(t);
        }
        return out;
    }

    const toMs = (v) => (typeof v === 'number' ? v : (typeof v === 'string' ? (Date.parse(v) || 0) : 0));
    function contentOf(a) {
        const o = { ...(a || {}) };
        for (const k of RECORD_FIELDS) delete o[k];
        return o;
    }

    // mergeArticle(base, local, remote, { fields }) → { article, conflicts, notes }
    // fields＝比べる項目を絞る (エディタの層は編集項目だけ。ほかは保存先の値)
    function mergeArticle(base, local, remote, { fields } = {}) {
        const conflicts = []; const notes = [];
        const articleId = (remote && remote.id) || (local && local.id);
        if (same(local, remote)) return { article: clone(remote), conflicts, notes };
        if (base && same(base, local)) return { article: clone(remote), conflicts, notes };
        if (base && same(base, remote)) return { article: clone(local), conflicts, notes };
        const push = (where, l, r) => conflicts.push({ articleId, where, local: l, remote: r });
        const b = base || {};
        const only = Array.isArray(fields) ? new Set(fields) : null;
        const keys = [...Object.keys(remote)];
        for (const k of Object.keys(local)) if (!keys.includes(k)) keys.push(k);
        for (const k of Object.keys(b)) if (!keys.includes(k)) keys.push(k);
        const out = {};
        for (const k of keys) {
            if (k === 'updatedAt') { out.updatedAt = undefined; continue; } // 位置だけ取っておく
            if (only && !only.has(k)) { if (remote[k] !== undefined) out[k] = clone(remote[k]); continue; }
            if (k === 'id') { out.id = remote.id !== undefined ? remote.id : local.id; continue; }
            if (k === 'blocks') {
                const lists = [b.blocks, local.blocks, remote.blocks];
                const bad = lists.some((x) => x !== undefined && x !== null && !Array.isArray(x));
                if (bad) {
                    const p = pick3(b.blocks, local.blocks, remote.blocks);
                    if (p.conflict) push({ kind: 'field', field: 'blocks' }, clone(local.blocks), clone(remote.blocks));
                    if (p.v !== undefined) out.blocks = clone(p.v);
                    continue;
                }
                const res = mergeKeyedList(b.blocks, local.blocks, remote.blocks, (bb, lb, rb) => mergeBlock(bb, lb, rb, push));
                if (res.bothMoved) notes.push({ kind: 'orderRemote', articleId, where: 'blocks' });
                out.blocks = res.list;
                continue;
            }
            if (k === 'tags') { out.tags = mergeTags(b.tags, local.tags, remote.tags); continue; }
            if (k === 'theme' && (isObj(remote.theme) || isObj(local.theme))) {
                out.theme = mergeObj(b.theme, local.theme, remote.theme, {
                    onConflict: (tk, lv, rv) => { if (CONFLICT_THEME.has(tk)) push({ kind: 'field', field: 'theme.' + tk }, clone(lv), clone(rv)); },
                });
                continue;
            }
            const p = pick3(b[k], local[k], remote[k]);
            if (p.conflict && CONFLICT_FIELDS.has(k)) push({ kind: 'field', field: k }, clone(local[k]), clone(remote[k]));
            if (p.v !== undefined) out[k] = clone(p.v);
        }
        // updatedAt (§3-2): 中身が保存先と同じ→保存先の値／違う→公開の後になる値
        if (same(contentOf(out), contentOf(remote))) out.updatedAt = remote.updatedAt;
        else out.updatedAt = Math.max(toMs(local.updatedAt), toMs(remote.updatedAt), toMs(out.lastBuiltAt) + 1);
        if (out.updatedAt === undefined) delete out.updatedAt;
        return { article: out, conflicts, notes };
    }

    function defaultUniqueSlug(slug, taken) {
        if (!taken.has(slug)) return slug;
        let i = 2;
        while (taken.has(`${slug}-${i}`)) i++;
        return `${slug}-${i}`;
    }

    // merge(base, local, remote, { uniqueSlug }) → { articles, conflicts, notes, changed }
    // どれも記事の配列 (base は null 可＝共通の元が無い時は「両方が足した」として合わせる)
    function merge(baseList, localList, remoteList, opts = {}) {
        const uniqueSlug = typeof opts.uniqueSlug === 'function' ? opts.uniqueSlug : defaultUniqueSlug;
        const conflicts = []; const notes = [];
        const localOnly = new Set();
        const bKeys = new Set(keyed(baseList).map((e) => e.key));
        const rKeys = new Set(keyed(remoteList).map((e) => e.key));
        const res = mergeKeyedList(baseList, localList, remoteList, (b, l, r) => {
            const m = mergeArticle(b, l, r);
            conflicts.push(...m.conflicts); notes.push(...m.notes);
            return m.article;
        }, (kind, a) => notes.push({ kind, articleId: a && a.id }));
        res.keys.forEach((k, i) => { if (!bKeys.has(k) && !rKeys.has(k)) localOnly.add(i); });
        if (res.bothMoved) notes.push({ kind: 'orderRemote', articleId: null, where: 'articles' });
        const articles = res.list;
        // slug が重なったら、この端末だけの記事の方を振り直す (slug は URL に出ない・S6)
        const taken = new Set(articles.filter((a, i) => !localOnly.has(i) && a && a.slug).map((a) => a.slug));
        articles.forEach((a, i) => {
            if (!localOnly.has(i) || !a || !a.slug) return;
            if (taken.has(a.slug)) a.slug = uniqueSlug(a.slug, taken);
            taken.add(a.slug);
        });
        // 手元と中身が変わった記事 (エディタが揃え直す相手)
        const lm = new Map(keyed(localList).map((e) => [e.key, e.item]));
        const changed = [];
        res.keys.forEach((k, i) => { if (!lm.has(k) || !same(lm.get(k), articles[i])) changed.push(articles[i] && articles[i].id); });
        for (const [k, a] of lm) if (!res.keys.includes(k)) changed.push(a.id);
        return { articles, conflicts, notes, changed };
    }

    // paragraph の差し替え: 合わせた文の [index, index+count) を手元の文に置く
    function replaceParas(md, index, count, localText) {
        const P = splitParas(md);
        const ins = localText === '' ? [] : splitParas(localText);
        const lastSep = index + count - 1 >= 0 && P[index + count - 1] ? P[index + count - 1].sep : '';
        if (ins.length && (index + count) < P.length) ins[ins.length - 1].sep = ins[ins.length - 1].sep || lastSep || '\n\n';
        P.splice(index, count, ...ins);
        return joinParas(P);
    }

    // applyLocal(article, conflicts) → ぶつかった所だけ手元の値にした写し (別の版の中身)
    function applyLocal(article, conflicts) {
        const a = clone(article);
        const mine = (conflicts || []).filter((c) => c.articleId === undefined || c.articleId === a.id);
        // 段落は後ろから (前の位置がずれないように)
        const paras = mine.filter((c) => c.where.kind === 'paragraph').sort((x, y) => y.where.index - x.where.index);
        for (const c of mine) {
            const w = c.where;
            if (w.kind === 'field') {
                if (w.field.startsWith('theme.')) { a.theme = a.theme || {}; a.theme[w.field.slice(6)] = clone(c.local); } else if (c.local === undefined) delete a[w.field];
                else a[w.field] = clone(c.local);
            } else if (w.kind === 'block') {
                const i = (a.blocks || []).findIndex((x) => x && x.id === w.blockId);
                if (i >= 0) a.blocks[i] = clone(c.local);
            } else if (w.kind === 'item') {
                const blk = (a.blocks || []).find((x) => x && x.id === w.blockId);
                const j = blk && Array.isArray(blk.items) ? blk.items.findIndex((x) => x && x.id === w.itemId) : -1;
                if (j >= 0) blk.items[j] = { ...clone(c.local), order: blk.items[j].order };
            }
        }
        for (const c of paras) {
            const blk = (a.blocks || []).find((x) => x && x.id === c.where.blockId);
            if (blk) blk.markdown = replaceParas(blk.markdown, c.where.index, c.where.count, c.local);
        }
        return a;
    }

    // 残し方 (案ア): ぶつかった記事ごとに「ぶつかった所だけこの端末の文」の別の版を作り、元の記事の直後に置く。
    // 元の記事と別の版の両方に mergeNote を付ける (別の版＝role:'copy'・pair＝元の記事の id。後で一覧の絞り込みに使う)。
    // opts: { newId(oldId) → 新しい id, now → 時刻 (ms), stamp → 題に入れる時刻表記 (例 '11/29 16:05'), uniqueSlug }
    function keepLocalVersions(result, opts = {}) {
        const { newId, now, stamp } = opts;
        if (typeof newId !== 'function') throw new Error('keepLocalVersions: newId が要る');
        const uniqueSlug = typeof opts.uniqueSlug === 'function' ? opts.uniqueSlug : defaultUniqueSlug;
        const byArticle = new Map();
        for (const c of result.conflicts || []) {
            if (!byArticle.has(c.articleId)) byArticle.set(c.articleId, []);
            byArticle.get(c.articleId).push(c);
        }
        const articles = [];
        const copies = [];
        const taken = new Set((result.articles || []).map((a) => a && a.slug).filter(Boolean));
        for (const a of result.articles || []) {
            const cs = a && byArticle.get(a.id);
            if (!cs || !cs.length) { articles.push(a); continue; }
            const copy = applyLocal(a, cs);
            const id = newId(a.id);
            copy.id = id;
            copy.title = `${copy.title || ''}（別の版${stamp ? ' ' + stamp : ''}）`;
            copy.slug = uniqueSlug(copy.slug || String(id), taken);
            taken.add(copy.slug);
            copy.publicId = null;
            copy.published = false;
            copy.lastBuiltAt = null;
            delete copy.ogHash;
            if (now !== undefined) { copy.createdAt = now; copy.updatedAt = now; }
            copy.mergeNote = { role: 'copy', pair: a.id, at: now === undefined ? null : now };
            const kept = { ...a, mergeNote: { role: 'kept', pair: id, at: now === undefined ? null : now } };
            articles.push(kept, copy);
            copies.push({ from: a.id, to: id });
        }
        return { articles, copies };
    }

    const PublishArticleMerge = { merge, mergeArticle, mergeText, applyLocal, keepLocalVersions, canon, same };
    if (typeof window !== 'undefined') window.PublishArticleMerge = PublishArticleMerge;
    globalThis.PublishArticleMerge = PublishArticleMerge;
})();
