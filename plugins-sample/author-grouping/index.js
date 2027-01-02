// author-grouping
//
// 本詳細ペインに「この著者の他の蔵書」セクションを足す。
// 旧版は ui:book-modal-opened + #book-modal を直接いじっていたが、
// 現行は registerDetailSection で本詳細ペインに正式に差し込む。
// 13冊目からは、［ほか N冊を表示］を押すとその場に出す (0.2.3)。

const FIRST = 12;

export function activate(api, manifest) {
    api.registerDetailSection({
        id: 'author-grouping',
        render(host, book) {
            if (!book) { host.innerHTML = ''; return; }
            const myAuthors = toAuthorSet(book.authors);
            if (myAuthors.size === 0) { host.innerHTML = ''; return; }

            const related = api.getBooks().filter(b => {
                if (!b.asin || b.asin === book.asin) return false;
                const oth = toAuthorSet(b.authors);
                for (const a of myAuthors) if (oth.has(a)) return true;
                return false;
            });

            if (related.length === 0) {
                host.innerHTML = `<h3 class="pds-title">この著者の他の蔵書</h3>
                    <p class="pds-empty">同じ著者の他の本は蔵書にありません。</p>`;
                return;
            }

            const rest = related.length - FIRST;
            host.innerHTML = `
                <h3 class="pds-title">この著者の他の蔵書 (${related.length})</h3>
                <div class="ag-grid">
                    ${related.map((b, i) => `
                        <button type="button" class="ag-item"${i >= FIRST ? ' hidden' : ''} data-asin="${escapeAttr(b.asin)}" title="${escapeAttr(b.title || '')}">
                            ${b.productImage
                                ? `<img src="${escapeAttr(b.productImage)}" alt="" loading="lazy">`
                                : '<span class="ag-noimg"></span>'}
                            <span class="ag-title">${escapeHtml(truncate(b.title || '', 30))}</span>
                        </button>
                    `).join('')}
                </div>
                ${rest > 0 ? `<button type="button" class="btn btn-secondary bd-btn ag-more" aria-expanded="false">ほか ${rest}冊を表示</button>` : ''}
            `;
            host.querySelectorAll('.ag-item').forEach(btn => {
                btn.addEventListener('click', () => api.openBook(btn.dataset.asin));
            });
            const more = host.querySelector('.ag-more');
            if (more) more.addEventListener('click', () => {
                const open = more.getAttribute('aria-expanded') !== 'true';
                [...host.querySelectorAll('.ag-item')].slice(FIRST).forEach((item) => { item.hidden = !open; });
                more.setAttribute('aria-expanded', String(open));
                more.textContent = open ? '一部だけ表示' : `ほか ${rest}冊を表示`;
            });
        }
    });

    // セクションの体裁 (unload で自動除去)
    api.injectCSS('author-grouping', `
        .plugin-detail-section .ag-grid {
            display: grid; grid-template-columns: repeat(auto-fill, minmax(72px, 1fr));
            gap: 0.5rem; margin-top: 0.5rem;
        }
        .plugin-detail-section .ag-item {
            display: flex; flex-direction: column; align-items: center; gap: 4px;
            background: none; border: none; padding: 0; cursor: pointer; color: inherit;
            font-size: 0.72rem; text-align: center;
        }
        .plugin-detail-section .ag-item[hidden] { display: none; }
        .plugin-detail-section .ag-more { margin: 0.6rem 0 0; }
        .plugin-detail-section .ag-item img,
        .plugin-detail-section .ag-noimg {
            width: 60px; height: 88px; border-radius: 3px; object-fit: cover;
            box-shadow: 0 1px 3px rgba(0,0,0,0.2); background: #eef0f4;
        }
        .plugin-detail-section .ag-title {
            display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
        }
        .plugin-detail-section .ag-item:hover .ag-title { text-decoration: underline; }
        .plugin-detail-section .pds-title { font-size: 0.85rem; margin: 0 0 0.3rem; }
        .plugin-detail-section .pds-empty {
            color: var(--muted, #888); font-size: 0.78rem; margin: 0.3rem 0 0;
        }
    `);

    return { /* unregister で detailSection / CSS とも自動解除 */ };
}

function toAuthorSet(authors) {
    const set = new Set();
    if (!authors) return set;
    const list = Array.isArray(authors) ? authors : String(authors).split(/[,、；;]/);
    for (const a of list) { const t = (a || '').trim(); if (t) set.add(t); }
    return set;
}
function escapeHtml(s) { const d = document.createElement('div'); d.textContent = s ?? ''; return d.innerHTML; }
function escapeAttr(s) { return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
function truncate(s, n) { return s.length > n ? s.slice(0, n - 1) + '…' : s; }
