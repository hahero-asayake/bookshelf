// キーだけで操作する E2E の道具。フォーカスの在りかを読み、Tab で目当ての要素まで進める。
// 操作は page.keyboard だけで行う (ここの evaluate は状態を読むだけ)。
import { expect } from '@playwright/test';

// 今フォーカスのある要素を1行で表す。iframe の中に入っていれば中の要素も続けて書く。
// 例: 'button#art-new「新規作成」' / 'BODY' / 'input#cmdk-input(隠れ)'
export function focusDesc(page) {
    return page.evaluate(() => {
        const d = (el) => {
            if (!el) return 'null';
            if (el === document.body || (el.ownerDocument && el === el.ownerDocument.body)) return 'BODY';
            let s = el.tagName.toLowerCase();
            if (el.id) s += '#' + el.id;
            const cls = (typeof el.className === 'string') ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.') : '';
            if (cls) s += '.' + cls;
            const t = (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || el.getAttribute('placeholder') || '')
                .trim().replace(/\s+/g, ' ').slice(0, 16);
            if (t) s += '「' + t + '」';
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) s += '(隠れ)';
            return s;
        };
        const a = document.activeElement;
        let s = d(a);
        if (a && a.tagName === 'IFRAME') { try { s += ' > ' + d(a.contentDocument.activeElement); } catch (_) { s += ' > ?'; } }
        return s;
    });
}

// フォーカスのある要素が selector に合うか (自分か祖先が合えば真)。隠れた要素 (大きさ0) は合わないとみなす。
// exact=true なら要素そのものが合う時だけ真 (行の中の ⋯ ボタン等を行と取り違えない)。
export function focusIn(page, selector, { exact = false } = {}) {
    return page.evaluate(([sel, exact]) => {
        const a = document.activeElement;
        if (!a || a === document.body) return false;
        const r = a.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return false;
        return exact ? a.matches(sel) : !!a.closest(sel);
    }, [selector, exact]);
}

// フォーカスが selector に合うまで key (既定 Tab) を押す。max 回で届かなければ、止まった順を添えて落とす。
export async function tabTo(page, selector, { max = 30, key = 'Tab', label = selector, exact = false } = {}) {
    const seen = [await focusDesc(page)];
    for (let i = 0; i <= max; i++) {
        if (await focusIn(page, selector, { exact })) return i;
        if (i === max) break;
        await page.keyboard.press(key);
        seen.push(await focusDesc(page));
    }
    expect(false, `${label} に ${key} ${max} 回で届かない。止まった順:\n  ${seen.map((s, i) => i + ':' + s).join('\n  ')}`).toBe(true);
    return -1;
}

// 左の列の本棚の木へ Tab で入り (木は Tab で1回だけ止まる)、矢印だけで id の本棚の行へ行く。畳まれた親は → で開く
export async function treeKeysTo(page, id) {
    const at = () => page.evaluate(() => { const n = document.activeElement?.closest('#sidebar-bookshelf-tree .tree-node'); return n && { id: n.dataset.bookshelfId, closed: n.getAttribute('aria-expanded') === 'false' }; });
    await tabTo(page, '#sidebar-bookshelf-tree .tree-node', { max: 40, label: '左の列の本棚の木' });
    await page.keyboard.press('Home');
    for (let i = 0; i < 40; i++) {
        const cur = await at();
        if (cur && cur.id === id) return;
        if (cur && cur.closed) {
            await page.keyboard.press('ArrowRight');
            await expect.poll(async () => { const c = await at(); return c && c.id === cur.id && !c.closed; }).toBe(true);
        }
        await page.keyboard.press('ArrowDown');
    }
    expect(false, `矢印で本棚 ${id} の行に届かない`).toBe(true);
}

// フォーカスが selector の中に来るまで待つ (面を開いた直後のフォーカスを見る)
export async function expectFocusIn(page, selector, label = selector) {
    await expect.poll(async () => (await focusIn(page, selector)) ? 'ok' : await focusDesc(page), { message: `フォーカスが ${label} に無い`, timeout: 3000 }).toBe('ok');
}
