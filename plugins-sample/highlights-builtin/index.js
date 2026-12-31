// highlights-builtin
//
// 本詳細ペインに Kindle のハイライトを表示する (registerDetailSection)。
// データはアプリが取り込んだコアのデータ (private/highlights.json) を api.getHighlights(asin) で読む (イシュー#934)。
// 自前の控えは持たない。取り込んだ時・保存先から読み直した時は highlights:updated が出るので、開いている節を描き直す。
// api.getHighlights が無い古い本体では何も描かない。
//
// 旧版 (0.2.x) は plugins/highlights-builtin/data/ の index.json と Obsidian Kindle Plugin 形式のテキストを読んでいた。
// その形式はもう読まない (ファイルは消さない)。旧 index.json にその本が在り、新しいデータがまだ無い時だけ、
// 「取り込み直すと出ます」の1行を出す (黙って消えたように見せない)。

export function activate(api) {
    if (typeof api.getHighlights !== 'function') return { deactivate() {} };

    const shown = new Map(); // host -> book (描き直す相手)
    const turns = new WeakMap(); // host -> 最後に始めた描画の印 (古い描画が後から上書きしないため)
    let legacyIndex = null;   // 旧 index.json の有無 (Promise<object|null>)

    function loadLegacyIndex() {
        if (!legacyIndex) {
            legacyIndex = api.readPluginFile('index.json')
                .then(text => { try { return text ? JSON.parse(text) : null; } catch { return null; } })
                .catch(() => null);
        }
        return legacyIndex;
    }

    async function draw(host, book) {
        const turn = {};
        turns.set(host, turn);
        const stale = () => turns.get(host) !== turn;
        host.innerHTML = '';
        if (!book || !book.asin) return;
        let h;
        try { h = await api.getHighlights(book.asin); }
        catch (e) {
            // 読めない時もデータの無い本と同じく節を出さない (イシュー#818)
            console.warn('[highlights-builtin] ハイライトを読めませんでした:', e);
            return;
        }
        if (stale()) return;
        if (!h || !h.items.length) {
            if (h) return;
            // 新しいデータが無い時だけ、旧形式に在る本へ1行の案内を出す
            const info = await api.getHighlightsInfo().catch(() => null);
            if (info || stale()) return;
            const idx = await loadLegacyIndex();
            if (stale()) return;
            if (idx && typeof idx === 'object' && idx[book.asin]) {
                host.innerHTML = `<h3 class="pds-title">ハイライト</h3>
                    <p class="hl-meta hl-legacy">取り込みの画面で Kindle のハイライトを取り込み直すと出ます。</p>`;
            }
            return;
        }
        const list = h.items;
        const first = list.slice(0, 3), rest = list.slice(3);
        host.innerHTML = `
            <h3 class="pds-title">ハイライト (${list.length})</h3>
            <p class="hl-meta hl-imported">${escapeHtml(formatDate(h.importedAt))} 時点の取り込み</p>
            ${h.limited ? `<p class="hl-meta hl-limited">${escapeHtml(limitedText(h))}</p>` : ''}
            <div class="hl-list">${first.map(item).join('')}</div>
            ${rest.length ? `<div class="hl-list hl-rest" hidden>${rest.map(item).join('')}</div>
                <button type="button" class="hl-toggle">他 ${rest.length} 件を表示</button>` : ''}
        `;
        const toggle = host.querySelector('.hl-toggle');
        if (toggle) toggle.addEventListener('click', () => {
            const r = host.querySelector('.hl-rest');
            const open = !r.hidden; r.hidden = open;
            toggle.textContent = open ? `他 ${rest.length} 件を表示` : '一部だけ表示';
        });
    }

    api.registerDetailSection({
        id: 'highlights',
        render(host, book) {
            // データの無い本では何も描かない (host が空なら .plugin-detail-section:empty で枠ごと消える・イシュー#818)。
            // 読み込み中の表示も出さない (データ0件の保存先で、全部の本で出ては消えるのを避ける)。
            shown.set(host, book);
            draw(host, book);
        }
    });

    // しぼり込みの項目「ハイライト (あり／なし)」(イシュー#982)。この機能を切ると unloadPlugin が外す＝
    // ポップオーバーにも設定の行にも出ず、残っていた選びも効かなくなる (ADR-041/042)。
    // 材料はポップオーバーを開いた時に読む (state: 'unloaded'|'loading'|'ok'|'none'|'error')
    let hl = { state: 'unloaded', asins: null };
    let filter = null;
    async function loadFilterSet() {
        if (hl.state !== 'unloaded' || typeof api.getHighlightAsins !== 'function') return;
        const token = {};
        hl = { state: 'loading', asins: null, token }; // 読む間は選びを外さない (match は効かせない＝本を消さない)
        let next;
        try {
            const asins = await api.getHighlightAsins();
            next = asins ? { state: 'ok', asins } : { state: 'none', asins: null };
        } catch (_) {
            next = { state: 'error', asins: null };
        }
        if (hl.token !== token) return; // 読む間に読み直しが入った
        hl = next;
        if (filter) filter.refilter();
    }
    if (typeof api.registerFilterItem === 'function') {
        filter = api.registerFilterItem({
            id: 'highlight',
            label: 'ハイライト',
            options: [{ value: 'yes', label: 'あり' }, { value: 'no', label: 'なし' }],
            // Kindle から入った本が在る蔵書だけ既定で出す (Kindle区分と同じ)
            defaultShown: (ctx) => !!ctx.hasNonManual,
            // 選べない時の理由は見出しの右に短く出る (空なら選べる)
            disabledReason: () => hl.state === 'ok' ? '' : hl.state === 'none' ? '取り込み後に選択できます'
                : hl.state === 'error' ? '読めませんでした' : '読み込み中',
            onOpen: () => { loadFilterSet(); },
            match: (book, sel) => sel.has(hl.asins && hl.asins.has(book.asin) ? 'yes' : 'no'),
        });
    }

    api.on('highlights:updated', () => {
        legacyIndex = null;
        // 一度読んだ後だけ読み直す (ポップオーバーを開いていなければ、開いた時に読む)
        if (filter && hl.state !== 'unloaded') { hl = { state: 'unloaded', asins: null }; loadFilterSet(); }
        for (const [host, book] of shown) {
            if (!host.isConnected) { shown.delete(host); continue; }
            draw(host, book);
        }
    });

    function limitedText(h) {
        const d = h.declared && Number(h.declared.highlights);
        const base = 'Amazon 側の上限で、一部を取り込めていないかもしれません';
        return d && d > h.items.length ? `${base}（Amazon の表示は ${d} 件）。` : `${base}。${h.limitedNote ? ' ' + h.limitedNote : ''}`;
    }

    function item(it) {
        const where = [it.location ? `位置: ${it.location}` : '', it.page ? `ページ: ${it.page}` : ''].filter(Boolean).join('・');
        return `<div class="hl-item"><div class="hl-text">${escapeHtml(it.text)}</div>
            ${it.note ? `<div class="hl-note">メモ: ${escapeHtml(it.note)}</div>` : ''}
            ${where ? `<div class="hl-loc">${escapeHtml(where)}</div>` : ''}</div>`;
    }

    api.injectCSS('highlights', `
        .plugin-detail-section .pds-title { font-size: 0.85rem; margin: 0 0 0.4rem; }
        .plugin-detail-section .hl-meta { font-size: 0.72rem; color: var(--muted, #888); margin: 0 0 0.4rem; }
        .plugin-detail-section .hl-item {
            border-left: 3px solid var(--accent, #3d52ff); padding: 0.25rem 0 0.25rem 0.6rem; margin-bottom: 0.5rem;
        }
        .plugin-detail-section .hl-text { font-size: 0.82rem; line-height: 1.5; }
        .plugin-detail-section .hl-note { font-size: 0.76rem; line-height: 1.5; margin-top: 2px; }
        .plugin-detail-section .hl-loc { font-size: 0.68rem; color: var(--muted, #888); margin-top: 2px; }
        .plugin-detail-section .hl-toggle {
            font-size: 0.72rem; background: none; border: none; color: var(--accent, #3d52ff);
            cursor: pointer; padding: 0;
        }
    `);

    return { deactivate() { shown.clear(); legacyIndex = null; } };
}

function formatDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function escapeHtml(s) { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; }
