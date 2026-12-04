// memo-templates
//
// 長文メモ (private/books/<ASIN>__<title>.md) のテンプレート (雛形) を作って名前を付け、書く時に選んで入れる。
// registerBookMemoTemplate (属性プロバイダ・イシュー#818/#819):
// - forNew:true の1つ (既定・★) が、新しく作る長文メモの本文に最初から入る。
// - 全部のテンプレートが、アプリ内エディタの「テンプレート」の一覧に出て、書く途中でも選んで入れられる (コアの面・#819 step2)。
// frontmatter (asin・title・authors・created・updated) はコアが付ける。ここが返すのは本文だけ。
//
// 置き場 (イシュー#819・ADR の D1/D2): api.getConfig()/setConfig() = userData.settings.pluginConfig['memo-templates']。
// 保存先の private/settings.json に乗って端末どうしで同期する。形は { v: 1, templates: [{ id, name, body }], defaultId }。
// - templates が無い (一度も変えていない) 時は、組み込みの1つ (要点・感想・引用) を★既定とみなす。起動では書かない。
// - defaultId が null = 既定なし = 新しいメモはコアの雛形 (# 題名) で始まる。
//
// 見出しの並び (イシュー#818・ハヘロ 2026-12-01「長文メモのデフォルトテンプレートを作成するような形で残す」):
// - 旧版 (短文メモ欄への挿入ボタン5個) の中で公開に向く3つ (感想・要点・引用) を、読む人の順 (要点→感想→引用) にした。
// - `# 題名` は入れない。記事に載せると本ブロックが題名を出すため重ねない。一番浅い見出しを ## にそろえ、
//   記事側の見出しシフト (ADR-058 決定5) で記事の階層に合うようにする。

const BODY = `## 要点

## 感想

## 引用
`;

export const BUILTIN = Object.freeze({ id: 'reading-memo', name: '読書メモ（記事向け）', body: BODY });
export const LIMITS = Object.freeze({ name: 40, body: 10000, count: 30 });

const len = (s) => [...String(s)].length; // 字数はコードポイントで数える (絵文字・サロゲートを1字に)
const normBody = (s) => String(s ?? '').replace(/\r\n?/g, '\n');

/** 設定から今の状態を読む。壊れた行は捨てる。templates が無ければ組み込みの1つ (★既定)。 */
export function readState(cfg) {
    const c = cfg || {};
    if (!Array.isArray(c.templates)) {
        return { v: 1, templates: [{ ...BUILTIN }], defaultId: BUILTIN.id, stored: false };
    }
    const seen = new Set();
    const templates = [];
    for (const t of c.templates) {
        if (!t || typeof t.id !== 'string' || !t.id || seen.has(t.id)) continue;
        if (typeof t.name !== 'string' || typeof t.body !== 'string') continue;
        seen.add(t.id);
        templates.push({ id: t.id, name: t.name, body: t.body });
    }
    const defaultId = typeof c.defaultId === 'string' && seen.has(c.defaultId) ? c.defaultId : null;
    return { v: 1, templates, defaultId, stored: true };
}

/**
 * 1件を保存してよいかを見る。よければ null、だめなら理由の文。
 * @param templates 今の一覧 / draft {name, body} / editingId 直している id (新しく作る時は null)
 */
export function validateTemplate(templates, draft, editingId) {
    const name = String(draft?.name ?? '').trim();
    const body = normBody(draft?.body);
    if (!editingId && templates.length >= LIMITS.count) return `テンプレートは${LIMITS.count}個までです。使わない物を消してから作ってください。`;
    if (!name) return '名前を入れてください。';
    if (len(name) > LIMITS.name) return `名前は${LIMITS.name}字までです（いま${len(name)}字）。`;
    if (templates.some(t => t.id !== editingId && t.name.trim() === name)) return '同じ名前のテンプレートがあります。別の名前にしてください。';
    if (!body.trim()) return '本文を入れてください。';
    if (len(body) > LIMITS.body) return `本文は${LIMITS.body}字までです（いま${len(body)}字）。`;
    return null;
}

/** id は作った時に決める (t + 時刻の36進 + 乱数4字)。名前を変えても変わらない。 */
export function newTemplateId(templates = []) {
    const used = new Set(templates.map(t => t.id));
    for (;;) {
        const rnd = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
        const id = `t${Date.now().toString(36)}${rnd}`;
        if (!used.has(id)) return id;
    }
}

const firstLine = (body) => (normBody(body).split('\n').find(l => l.trim()) || '').trim();

export function activate(api) {
    const newCore = !!api.bookMemoTemplateApi; // #819 のコア (forNew と一覧から選ぶ面がある)
    const state = () => readState(api.getConfig());
    let registered = [];

    // 登録は全部外して付け直す。build は呼ばれた時の設定を読む (別の端末で直した本文も、読み直した後なら効く)
    const applyRegistrations = () => {
        for (const id of registered) api.removeBookMemoTemplate(id);
        registered = [];
        const st = state();
        const bodyOf = (t) => () => (state().templates.find(x => x.id === t.id) || t).body;
        if (newCore) {
            for (const t of st.templates) {
                const e = api.registerBookMemoTemplate({ id: t.id, label: t.name, build: bodyOf(t), forNew: t.id === st.defaultId });
                if (e) registered.push(t.id);
            }
        } else {
            // 古いコア (#818) は forNew を見ず、辞書順で最初の1つを新しいメモに使う → 既定の1つだけを渡す
            const d = st.templates.find(t => t.id === st.defaultId);
            if (d && api.registerBookMemoTemplate({ id: d.id, label: d.name, build: bodyOf(d) })) registered.push(d.id);
        }
    };

    // 保存 = 形をそろえて setConfig → 登録し直す
    const save = async (templates, defaultId) => {
        await api.setConfig({
            v: 1,
            templates: templates.map(t => ({ id: t.id, name: t.name, body: t.body })),
            defaultId: defaultId ?? null
        });
        applyRegistrations();
    };

    applyRegistrations();
    // 保存先から読み直した後 (別の端末の変更) に登録をそろえる
    if (typeof api.on === 'function') {
        api.on('books:changed', applyRegistrations);
        api.on('sync:completed', applyRegistrations);
    }

    if (typeof api.registerSettings === 'function') {
        // ctx (第3引数) はコアのテンプレートの管理の面 (#book-memo-tpl-page) から開いた時だけ来る (#819 step6)。
        // 設定→プラグインの管理者向けの入口では来ないので、今までどおり中に題とキャンセルを描く。
        api.registerSettings((host, _api, ctx) => renderSettings(host, { state, save, applyRegistrations, ctx }));
    }

    if (typeof api.injectCSS === 'function') api.injectCSS('memo-templates', CSS);

    return { applyRegistrations };
}

// ===== 管理の画面 (設定→プラグイン→メモテンプレート・エディタの「テンプレートを管理」・設定→長文メモ) =====
const icon = (name, fallback) => {
    try { if (typeof window !== 'undefined' && typeof window.renderIcon === 'function') return window.renderIcon(name, { size: 16 }); } catch (_) {}
    return fallback;
};
function el(tag, attrs = {}, ...children) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') n.className = v;
        else if (k === 'html') n.innerHTML = v; // アイコンの SVG だけ (利用者の文字は入れない)
        else n.setAttribute(k, v === true ? '' : v);
    }
    for (const c of children) if (c != null) n.append(c);
    return n;
}

// 行の右端：既定の行は塗りつぶしの★と「既定」の字・他は › (行を押すと開く) (#819 step7 ②の指摘＝白抜きの☆は既定でないと読める)
const rowMark = (isDef) => isDef
    ? el('span', { class: 'mt-row-def' }, el('span', { class: 'mt-row-star', 'aria-hidden': 'true', html: icon('star', '★') }), el('span', { class: 'mt-row-def-label' }, '既定'))
    : el('span', { class: 'mt-row-go', 'aria-hidden': 'true', html: icon('chevron-right', '›') });

function renderSettings(host, { state, save, applyRegistrations, ctx }) {
    const setHeader = (h) => { if (ctx && typeof ctx.setHeader === 'function') ctx.setHeader(h); };
    applyRegistrations(); // 開くたびに今の設定へそろえる
    host.textContent = '';
    const root = el('div', { class: 'mt-root' });
    host.append(root);
    let msg = '';

    const run = async (fn, okText) => {
        try { await fn(); msg = okText; } catch (e) {
            console.error('[memo-templates] 保存に失敗:', e);
            msg = '保存できませんでした。保存先の状態を確かめてから、もう一度試してください。';
        }
    };

    const showList = () => {
        const st = state();
        setHeader(null); // 面の頭は「長文メモのテンプレート」・← 戻るは面を閉じる
        root.textContent = '';
        root.append(el('p', { class: 'mt-hint' }, '★ の付いたテンプレートが、新しく作る長文メモに最初から入ります。書く途中でも、エディタの「テンプレート」から選んで入れられます。'));
        const list = el('div', { class: 'mt-list', role: 'list' });
        for (const t of st.templates) {
            const isDef = t.id === st.defaultId;
            const row = el('button', { type: 'button', class: `mt-row${isDef ? ' is-default' : ''}`, 'data-id': t.id, role: 'listitem' },
                el('span', { class: 'mt-row-main' },
                    el('span', { class: 'mt-row-name' }, t.name),
                    el('span', { class: 'mt-row-first' }, firstLine(t.body))),
                rowMark(isDef));
            row.addEventListener('click', () => showEdit(t.id));
            list.append(row);
        }
        const none = el('button', { type: 'button', class: `mt-row mt-none${st.defaultId === null ? ' is-default' : ''}`, role: 'listitem' },
            el('span', { class: 'mt-row-main' },
                el('span', { class: 'mt-row-name' }, '既定なし（題名だけ）'),
                el('span', { class: 'mt-row-first' }, '新しいメモは「# 題名」だけで始まります')),
            rowMark(st.defaultId === null));
        none.addEventListener('click', async () => {
            if (state().defaultId === null) return;
            const cur = state();
            await run(() => save(cur.templates, null), '既定なしにしました。');
            showList();
        });
        const add = el('button', { type: 'button', class: 'btn btn-secondary mt-new' },
            el('span', { class: 'mt-ico', html: icon('plus', '＋') }), '新しいテンプレート');
        add.addEventListener('click', () => {
            if (state().templates.length >= LIMITS.count) {
                msg = `テンプレートは${LIMITS.count}個までです。使わない物を消してから作ってください。`;
                showList();
                return;
            }
            showEdit(null);
        });
        root.append(list, add, none, el('p', { class: 'mt-msg', role: 'status' }, msg));
        msg = '';
    };

    const showEdit = (id) => {
        const st = state();
        const cur = id ? st.templates.find(t => t.id === id) : null;
        if (id && !cur) { showList(); return; }
        setHeader({ title: cur ? 'テンプレートを直す' : '新しいテンプレート', back: () => showList() }); // ← 戻るは一覧へ
        root.textContent = '';
        const name = el('input', { type: 'text', class: 'mt-name', autocomplete: 'off', 'aria-label': '名前' });
        name.value = cur ? cur.name : '';
        const body = el('textarea', { class: 'mt-body', rows: '10', 'aria-label': '本文', spellcheck: 'false' });
        body.value = cur ? cur.body : '';
        const def = el('input', { type: 'checkbox', class: 'mt-default' });
        def.checked = cur ? cur.id === st.defaultId : false;
        const err = el('p', { class: 'mt-msg mt-err', role: 'alert' });
        const actions = el('div', { class: 'mt-actions' });
        let delArmed = false;
        if (cur) {
            const del = el('button', { type: 'button', class: 'btn btn-danger mt-del' }, '消す');
            del.addEventListener('click', async () => {
                if (!delArmed) {
                    delArmed = true;
                    del.textContent = '本当に消す';
                    err.textContent = 'もう一度押すと消します。書いたメモは変わりません。';
                    return;
                }
                const now = state();
                const rest = now.templates.filter(t => t.id !== cur.id);
                await run(() => save(rest, now.defaultId === cur.id ? null : now.defaultId), `「${cur.name}」を消しました。`);
                showList();
            });
            actions.append(del);
        }
        const cancel = el('button', { type: 'button', class: 'btn btn-secondary mt-cancel' }, 'キャンセル');
        cancel.addEventListener('click', () => showList());
        const ok = el('button', { type: 'button', class: 'btn btn-primary mt-save' }, '保存');
        ok.addEventListener('click', async () => {
            const now = state();
            const draft = { name: name.value, body: body.value };
            const e = validateTemplate(now.templates, draft, cur ? cur.id : null);
            if (e) { err.textContent = e; return; }
            const item = { id: cur ? cur.id : newTemplateId(now.templates), name: draft.name.trim(), body: normBody(draft.body) };
            const templates = cur ? now.templates.map(t => (t.id === cur.id ? item : t)) : [...now.templates, item];
            let defaultId = now.defaultId;
            if (def.checked) defaultId = item.id;
            else if (defaultId === item.id) defaultId = null;
            await run(() => save(templates, defaultId), '保存しました。');
            showList();
        });
        actions.append(el('span', { class: 'mt-spacer' }), cancel, ok);
        if (!ctx) root.append(el('div', { class: 'mt-title' }, cur ? 'テンプレートを直す' : '新しいテンプレート'));
        root.append(
            el('label', { class: 'mt-field' }, el('span', { class: 'mt-label' }, '名前'), name),
            el('label', { class: 'mt-field' }, el('span', { class: 'mt-label' }, '本文（Markdown）'), body),
            el('label', { class: 'mt-check' }, def, el('span', {}, '既定にする（新しく作る長文メモに最初から入れる）')),
            err, actions);
        name.focus();
    };

    showList();
}

const CSS = `
.mt-root { display: flex; flex-direction: column; gap: 0.6rem; min-width: 0; }
.mt-root .mt-hint { margin: 0; font-size: 0.78rem; color: var(--muted); line-height: 1.5; }
.mt-root .mt-list { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
.mt-root .mt-row { display: flex; align-items: center; gap: 0.5rem; width: 100%; min-height: 56px; box-sizing: border-box;
    padding: 0.45rem 0.8rem; border: 0; border-top: 1px solid var(--line); background: var(--panel); text-align: left; cursor: pointer; font: inherit; color: var(--fg); }
.mt-root .mt-list .mt-row:first-child { border-top: 0; }
.mt-root .mt-none { border: 1px solid var(--line); border-radius: 10px; }
.mt-root .mt-row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.mt-root .mt-row-name, .mt-root .mt-row-first { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mt-root .mt-row-first { font-size: 0.76rem; color: var(--muted); }
.mt-root .mt-row-def { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 0.2rem; color: var(--accent); font-size: 0.78rem; font-weight: 600; }
.mt-root .mt-row-star { display: inline-flex; }
.mt-root .mt-row-star svg { fill: currentColor; }
.mt-root .mt-row-go { flex: 0 0 auto; display: inline-flex; color: var(--muted); }
.mt-root .mt-new { align-self: flex-start; min-height: 44px; display: inline-flex; align-items: center; gap: 0.3rem; }
.mt-root .mt-ico { display: inline-flex; }
.mt-root .mt-msg { margin: 0; font-size: 0.8rem; color: var(--fg2); min-height: 1em; }
.mt-root .mt-err { color: var(--danger); }
.mt-root .mt-title { font-weight: 600; }
.mt-root .mt-field { display: flex; flex-direction: column; gap: 0.25rem; min-width: 0; }
.mt-root .mt-label { font-size: 0.8rem; color: var(--fg2); }
.mt-root .mt-name, .mt-root .mt-body { width: 100%; box-sizing: border-box; font-size: 16px; padding: 0.5rem 0.6rem;
    border: 1px solid var(--line); border-radius: 8px; background: var(--panel); color: var(--fg); }
.mt-root .mt-name { min-height: 44px; }
.mt-root .mt-body { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; line-height: 1.5; resize: vertical; }
.mt-root .mt-check { display: flex; align-items: center; gap: 0.5rem; min-height: 44px; cursor: pointer; }
.mt-root .mt-check input { width: 20px; height: 20px; flex: 0 0 auto; }
.mt-root .mt-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
.mt-root .mt-actions .btn { min-height: 44px; }
.mt-root .mt-spacer { flex: 1; }
`;
